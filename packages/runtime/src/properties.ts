// Properties: which side of the sharing flag a declaration falls on, the bags each side is built from, and
// checking a game's own write. Every scope but `@story` has owners (a box, a deck, a hand, a tag), and each
// owner has a bag on each side; addresses.ts names those owners.

import { valueFits } from "@wildwinter/expr";
import type { ScalarValue } from "@wildwinter/expr";
import { PropertyBag as StateBag } from "@wildwinter/scoperegistry";
import { allTagGroups } from "@storylet-studio/model";
import type { Expression, Hand, HostScopeDecl, PropertyBag, PropertyDecl, PropsPartition } from "@storylet-studio/model";
import { addressOf, ownerOrThrow } from "./addresses.js";
import { identity } from "./internals.js";
import type { DeclSet, Internals, Partition } from "./internals.js";
import { StoryletError } from "./types.js";

/** The sharing default per scope. `@story` holds the playthrough family's
 *  globals, so it's shared; the narrower scopes are about places, so they're
 *  per flow, and "this flow's danger in the docks" stays expressible. A
 *  declaration's `shared` flag overrides the default. */
const SCOPE_DEFAULT_SHARED = { story: true, box: false, deck: false, hand: false, value: false } as const;
export type FlaggedScope = keyof typeof SCOPE_DEFAULT_SHARED;

const isShared = (scope: FlaggedScope, d: PropertyDecl): boolean => d.shared ?? SCOPE_DEFAULT_SHARED[scope];
export const sharedHalf = (scope: FlaggedScope, decls: PropertyDecl[]): PropertyDecl[] =>
  decls.filter((d) => isShared(scope, d));
export const flowHalf = (scope: FlaggedScope, decls: PropertyDecl[]): PropertyDecl[] =>
  decls.filter((d) => !isShared(scope, d));

/** The four owned property scopes: the ones whose address carries an owner
 *  segment. `story` has no owner, and `world` is the host's. */
export type OwnedScope = "box" | "deck" | "hand" | "value";
export const OWNED_SCOPES = ["box", "deck", "hand", "value"] as const;
export const isOwnedScope = (kind: string | undefined): kind is OwnedScope =>
  (OWNED_SCOPES as readonly string[]).includes(kind ?? "");

/** A property path as the game may write it, Patterplay's form as well as
 *  this engine's: `story.gold` and `@story.gold` are the same path, as are
 *  `world.time` and `@world.time`, and a bare `@gold` is the story's, as it is
 *  in an expression. Anything else passes through unchanged. */
export function propertyPath(path: string): string {
  if (!path.startsWith("@")) return path;
  const rest = path.slice(1);
  return rest.includes(".") ? rest : `story.${rest}`;
}

/** A bag over one owner's declarations. `pathPrefix` carries its own
 *  separator, so the bag addresses its own rows (`story.gold`,
 *  `deck.tavern.drawn`). */
export const bagFromDecls = (decls: PropertyDecl[], pathPrefix: string): StateBag =>
  new StateBag(decls, { normalise: identity, pathPrefix });

/** One name read from a bag as an OWN value. A bag's `values` is an ordinary
 *  object, so a plain index would answer `constructor`, `toString` and the
 *  rest of Object.prototype with a function: an expression reading
 *  `@deck.constructor` must find nothing there, as it does in every other
 *  runtime. The bags normalise nothing, so the authored name IS the key. */
export const ownValue = (bag: StateBag | undefined, name: string): ScalarValue | undefined =>
  bag !== undefined && Object.prototype.hasOwnProperty.call(bag.values, name) ? bag.values[name] : undefined;

/** The scope an expression sees where there's nothing to read (@deck in a
 *  hand condition, a box or deck with no reader): empty, and with no
 *  prototype, so no built-in property answers either. */
export const EMPTY_SCOPE: PropertyBag = Object.freeze(Object.create(null) as PropertyBag);

/** A template instance inherits the template's property declarations; a
 *  standalone hand declares its own. `templatesById` is complete before
 *  anything asks, since the bundle is indexed first. */
export const handDeclsOf = (internals: Internals, hand: Hand<Expression>): PropertyDecl[] =>
  hand.template !== undefined
    ? internals.templatesById.get(hand.template)?.properties ?? []
    : hand.properties ?? [];

/** One side's declarations, in bundle order. A bundle's declarations never
 *  change, so the engine builds both sides once. */
export const buildDeclSet = (internals: Internals, half: (scope: FlaggedScope, decls: PropertyDecl[]) => PropertyDecl[]): DeclSet => {
  const bundle = internals.bundle;
  return {
    story: half("story", bundle.story.properties),
    box: new Map(bundle.boxes.map((box) => [box.id, half("box", box.properties)])),
    deck: new Map(bundle.boxes.flatMap((box) => box.decks.map(
      (deck): [string, PropertyDecl[]] => [deck.id, half("deck", deck.properties)]))),
    hand: new Map(bundle.boxes.flatMap((box) => box.hands.map(
      (hand): [string, PropertyDecl[]] => [hand.id, half("hand", handDeclsOf(internals, hand))]))),
    value: new Map(allTagGroups(bundle).flatMap((group) => group.tags.map(
      (tag): [string, PropertyDecl[]] => [tag.id, half("value", tag.properties ?? [])]))),
  };
};

/** Build one side's bags from that side's declarations. The bags are KEYED
 *  by internal id and ADDRESSED by gameId (see addressOf). */
export const buildPartition = (internals: Internals, decls: DeclSet): Partition => {
  const bags = (kind: OwnedScope): Map<string, StateBag> => new Map([...decls[kind]].map(
    ([id, list]): [string, StateBag] => [id, bagFromDecls(list, `${addressOf(internals, kind, id)}.`)]));
  return {
    story: bagFromDecls(decls.story, "story."),
    box: bags("box"), deck: bags("deck"), hand: bags("hand"), value: bags("value"),
  };
};

export const partitionValues = (p: Partition): PropsPartition => ({
  story: p.story.values,
  box: Object.fromEntries([...p.box].map(([id, bag]) => [id, bag.values])),
  deck: Object.fromEntries([...p.deck].map(([id, bag]) => [id, bag.values])),
  hand: Object.fromEntries([...p.hand].map(([id, bag]) => [id, bag.values])),
  value: Object.fromEntries([...p.value].map(([id, bag]) => [id, bag.values])),
});

/** Lay saved values over a side's fresh defaults. A key whose owner or
 *  declaration has gone is dropped, and a newly declared property keeps its
 *  default. */
export const loadPartition = (p: Partition, values: PropsPartition | undefined): void => {
  p.story.load(values?.story ?? {});
  for (const kind of OWNED_SCOPES) {
    for (const [id, bag] of Object.entries(values?.[kind] ?? {})) {
      p[kind].get(id)?.load(bag);
    }
  }
};

/** What a declared property takes, in words, for a refused host write. */
const takes = (decl: PropertyDecl | HostScopeDecl): string => {
  const quoted = (xs: readonly string[] | undefined): string => (xs ?? []).map((x) => JSON.stringify(x)).join(", ");
  switch (decl.type) {
    case "number": return "a number";
    case "boolean": return "true or false";
    case "enum": return `one of ${quoted(decl.values)}`;
    case "flags": return decl.values !== undefined && decl.values.length > 0 ? `a list of flags from ${quoted(decl.values)}` : "a list of flags";
    case "quality": return `one of its stages ${quoted(decl.stages)}`;
    default: return "text";
  }
};

/**
 * Refuse a host write that doesn't fit what the content declared: a string
 * for a number, a value an enum or a quality doesn't list, a flag a flags
 * property doesn't, or a name the content never declared in a host scope it
 * declares. The rule is the kernel's `valueFits`, the one a load checks saved
 * values with, so a value the game may set is exactly one a save may carry.
 * An opaque host scope declares no names, so any name and value in it is the
 * game's. Another engine's scope (`patter.x`) is that engine's to check.
 */
export const checkHostWrite = (internals: Internals, path: string, value: ScalarValue): void => {
  const parts = path.split(".");
  let decl: PropertyDecl | HostScopeDecl | undefined;
  const host = parts.length === 2 ? internals.hostScopes.get(parts[0]!) : undefined;
  if (host !== undefined) {
    const decls = host.spec.declarations;
    if (decls === undefined) return;
    const name = parts[1]!;
    decl = decls.find((d) => d.name === name) ?? decls.find((d) => d.name.toLowerCase() === name.toLowerCase());
    if (decl === undefined) throw new StoryletError(`no property at "${path}": the content declares no @${host.spec.token}.${name}`);
  } else if (parts.length === 2 && parts[0] === "story") {
    const name = parts[1]!;
    decl = internals.sharedDecls.story.find((d) => d.name === name) ?? internals.flowDecls.story.find((d) => d.name === name);
  } else if (parts.length === 3 && isOwnedScope(parts[0])) {
    const kind = parts[0];
    const [, segment, name] = parts as unknown as [string, string, string];
    const id = ownerOrThrow(internals, kind, segment, name).id;
    decl = internals.sharedDecls[kind].get(id)?.find((d) => d.name === name)
      ?? internals.flowDecls[kind].get(id)?.find((d) => d.name === name);
  }
  // An enum whose own default is "" (none chosen, what an editor writes for
  // "(none)") takes "" back, so a game can put its default back.
  if (decl !== undefined && !valueFits(decl, value, { noneChosen: decl.type === "enum" && decl.default === "" })) {
    throw new StoryletError(`"${path}" takes ${takes(decl)}; ${JSON.stringify(value)} doesn't fit`);
  }
};
