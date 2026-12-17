// Durable halves: what outlives a run. The engine's half is the installation's memory (the shared `durable`
// properties and shared one-shots spent), and a flow's half is the player's pocket (its own). Both are keyed
// by address and gameId, so a person can read them and they cross builds.

import { valueFits } from "@wildwinter/expr";
import type { ScalarValue } from "@wildwinter/expr";
import type { PropertyBag as StateBag } from "@wildwinter/scoperegistry";
import type { LoadProperty, PropertyDecl } from "@storylet-studio/model";
import { addressOf } from "./addresses.js";
import type { CardEntry, DeclSet, Internals, Partition } from "./internals.js";
import { byKey } from "./load-report.js";
import type { ReportDraft } from "./load-report.js";
import { OWNED_SCOPES, ownValue } from "./properties.js";
import type { FlaggedScope } from "./properties.js";
import { DURABLE_SCHEMA, StoryletError } from "./types.js";
import type { DurableSave } from "./types.js";

/** One durable declaration on one side of the sharing flag, with the address
 *  a durable half keys it by, and where its bag is. */
export interface DurableProp {
  address: string;
  kind: FlaggedScope;
  /** The owner's internal id; absent for `story`. */
  owner?: string;
  decl: PropertyDecl;
}

/** What a durable half will write, decided before anything is written. */
export interface DurablePlan {
  values: Map<DurableProp, ScalarValue>;
  /** Internal card ids to spend. */
  cards: string[];
}

/** Every durable declaration in one side's DeclSet, in bundle order. Where two
 *  owners print the same address (two groups in one box naming a tag alike)
 *  the first answers, which is the rule an address lookup keeps too. */
export const durableProps = (internals: Internals, decls: DeclSet): DurableProp[] => {
  const out: DurableProp[] = [];
  const seen = new Set<string>();
  const push = (p: DurableProp): void => {
    if (seen.has(p.address)) return;
    seen.add(p.address);
    out.push(p);
  };
  for (const decl of decls.story) if (decl.durable === true) push({ address: `story.${decl.name}`, kind: "story", decl });
  for (const kind of OWNED_SCOPES) {
    for (const [owner, list] of decls[kind]) {
      for (const decl of list) {
        if (decl.durable === true) push({ address: `${addressOf(internals, kind, owner)}.${decl.name}`, kind, owner, decl });
      }
    }
  }
  return out;
};

export const durableBag = (p: Partition, prop: DurableProp): StateBag | undefined =>
  prop.kind === "story" ? p.story : p[prop.kind].get(prop.owner!);

/** One half's values, keys in byte order so the same state writes the same
 *  text. An address never looks like an integer (it has a dot in it), so a
 *  JavaScript object keeps that order. */
export const durableValues = (p: Partition, props: DurableProp[]): Record<string, ScalarValue> => {
  const entries: [string, ScalarValue][] = [];
  for (const prop of props) {
    const value = ownValue(durableBag(p, prop), prop.decl.name);
    if (value !== undefined) entries.push([prop.address, value]);
  }
  return Object.fromEntries(byKey(entries, ([address]) => address));
};

/**
 * Walk one durable half against this build's durable declarations and durable
 * cards on one side (`flow` names the flow for a pocket; absent, it's the
 * engine's memory), filing what doesn't fit in the load report. Pure: the
 * caller writes the plan.
 *
 * A value lands only at an address this build declares DURABLE ON THIS SIDE:
 * a renamed property, one no longer durable, and one that moved to the other
 * side of `shared` are all dropped, since this half would never have carried
 * them. A value its declaration no longer takes is retyped and takes the
 * default, and a durable declaration the half doesn't carry is defaulted. A
 * spend lands only on a card that's still a durable one-shot on this side.
 * Otherwise it's a dropped cooldown (a pocket's spends are cooldowns) or a
 * dropped spent card (a memory's are the engine's spent set), named by the
 * gameId the half carried.
 */
export function planDurable(
  internals: Internals, props: DurableProp[], cards: CardEntry[],
  save: DurableSave, flow: string | undefined, draft: ReportDraft,
): DurablePlan {
  const at = (path: string): LoadProperty => ({ ...(flow !== undefined ? { flow } : {}), path });
  const byAddress = new Map(props.map((p) => [p.address, p]));
  const values = new Map<DurableProp, ScalarValue>();
  const carried = save.values ?? {};
  for (const [address, value] of Object.entries(carried)) {
    const prop = byAddress.get(address);
    if (prop === undefined) { draft.droppedProperties.push(at(address)); continue; }
    if (!valueFits(prop.decl, value)) { draft.retypedProperties.push(at(address)); continue; }
    values.set(prop, value);
  }
  for (const prop of props) {
    if (!Object.prototype.hasOwnProperty.call(carried, prop.address)) draft.defaultedProperties.push(at(prop.address));
  }
  const eligible = new Set(cards.map((e) => e.card.id));
  const spend: string[] = [];
  for (const gameId of save.spent ?? []) {
    const entry = internals.cardsByGameId.get(gameId);
    if (entry !== undefined && eligible.has(entry.card.id)) spend.push(entry.card.id);
    else if (flow !== undefined) draft.droppedCooldowns.push({ flow, card: gameId });
    else draft.droppedSpent.push(gameId);
  }
  return { values, cards: spend };
}

/** The two refusals every durable load makes before anything moves: a shape
 *  this runtime doesn't know, and another project's state. */
export const assertDurable = (internals: Internals, save: DurableSave): void => {
  const schema = (save as { schema?: unknown } | null | undefined)?.schema;
  if (schema !== DURABLE_SCHEMA) throw new StoryletError(`unsupported durable schema: ${String(schema)}`);
  const project = internals.bundle.content.project;
  if (save.content?.project !== project) {
    throw new StoryletError(`durable state is for project "${String(save.content?.project)}", bundle is "${project}"`);
  }
};

/** Write one durable value as the host: silently, as every host write is, and
 *  past a `writable: false`, which is the story's promise and not the game's. */
export const putDurable = (bag: StateBag | undefined, name: string, value: ScalarValue): void => {
  bag?.set(name, structuredClone(value), { silent: true, reason: "host durable", host: true });
};
