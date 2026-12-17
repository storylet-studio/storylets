// Saves against the bundle now loaded: reading a save's keys back to this build's entities, and planning a
// load or a single flow's restore. Planning is pure. It returns the report and the cleaned state, and the
// engine applies that, so a preview and a load can't disagree.
//
// A save names cards, hands and boxes by gameId, as its play log always has: a card deleted and made again
// under the same gameId is the same card to a game, so it keeps its cooldown and its place as well as its
// play count. Older saves name them by internal id, so a saved key is read as a gameId first and an internal
// id second; ids are generated, so the two never collide.

import { SAVE_SCHEMA, SAVE_SCHEMA_V1, SAVE_SCHEMA_V2, effectiveGameId } from "@storylet-studio/model";
import type { Box, Expression, FlowSave, LoadReport, PropsPartition, SaveEnvelope, SaveEnvelopeV1 } from "@storylet-studio/model";
import { cardIsShared, sharedCap } from "./dealing.js";
import type { CardEntry, HandEntry, Internals } from "./internals.js";
import { emptyPartitionValues, flowKey, partitionsFromSections, sectionsOf, sharedKey } from "./keys.js";
import type { Sections } from "./keys.js";
import { emptyDraft, finishReport, walkPartition } from "./load-report.js";
import type { ReportDraft } from "./load-report.js";
import { StoryletError } from "./types.js";

const savedCard = (internals: Internals, key: string): CardEntry | undefined =>
  internals.cardsByGameId.get(key) ?? internals.cardsById.get(key);
const savedHand = (internals: Internals, key: string): HandEntry | undefined =>
  internals.handsByGameId.get(key) ?? internals.handsById.get(key);
const savedBox = (internals: Internals, key: string): Box<Expression> | undefined =>
  internals.boxesByGameId.get(key) ?? internals.boxesById.get(key);

/** The gameId a save names a card by, or the id itself for a card the build
 *  no longer has, which is all there is to name it by. */
export const cardKey = (internals: Internals, id: string): string => {
  const entry = internals.cardsById.get(id);
  return entry !== undefined ? effectiveGameId(entry.card) : id;
};

/** A whole envelope's plan: the report, and what the load writes. */
export interface LoadPlan {
  report: LoadReport;
  /** The cleaned property values to move into the registry, when the
   *  envelope carries any. */
  sections?: Sections;
  /** Internal ids of the shared one-shots to take out of the world. */
  spent: string[];
  /** Each flow's cleaned blob, in the order the envelope lists them. */
  flows: [string, FlowSave][];
}

/** Plan a whole-envelope load. Nothing here touches the engine. */
export function planLoad(internals: Internals, envelope: SaveEnvelope | SaveEnvelopeV1): LoadPlan {
  const schema = (envelope as { schema?: unknown }).schema;
  if (schema !== SAVE_SCHEMA && schema !== SAVE_SCHEMA_V2 && schema !== SAVE_SCHEMA_V1) throw new StoryletError(`unsupported save schema: ${String(schema)}`);
  const draft = emptyDraft();
  const moved = carriedValues(envelope);
  const shared = moved !== undefined
    ? walkPartition(internals, internals.sharedDecls, moved.shared, undefined, draft)
    : undefined;
  const spent: string[] = [];
  for (const key of envelope.shared?.spent ?? []) {
    const entry = savedCard(internals, key);
    if (entry !== undefined) spent.push(entry.card.id);
    else draft.droppedSpent.push(key);
  }
  const sections: Sections | undefined = moved !== undefined ? { ...moved.rest } : undefined;
  if (sections !== undefined && shared !== undefined) {
    sectionsOf(shared, (kind, id) => (kind === "story" ? "story" : sharedKey(kind, id!)), sections);
  }
  const flows: [string, FlowSave][] = [];
  for (const [id, saved] of Object.entries(envelope.flows ?? {})) {
    const withProps: FlowSave = moved !== undefined
      ? { ...saved, props: moved.flows.get(id) ?? emptyPartitionValues() }
      : { ...saved };
    const clean = planFlowRestore(internals, id, withProps, undefined, draft);
    if (sections !== undefined && clean.props !== undefined) {
      // The flow's values go into the registry, where its bags claim them;
      // the restored flow itself carries none.
      sectionsOf(clean.props, (kind, owner) => flowKey(id, kind, owner), sections);
      delete clean.props;
    }
    flows.push([id, clean]);
  }
  return {
    report: finishReport(internals.bundle.content, envelope.content, flows.map(([id]) => id), draft),
    ...(sections !== undefined ? { sections } : {}),
    spent, flows,
  };
}

/** The property values an envelope carries, if it has any: a version 1
 *  envelope's per-side values, or a standalone engine's registry sections.
 *  A game that saves its own registry leaves them out. */
function carriedValues(envelope: SaveEnvelope | SaveEnvelopeV1):
  { shared: PropsPartition; flows: Map<string, PropsPartition>; rest: Sections } | undefined {
  if (envelope.schema === SAVE_SCHEMA_V1) {
    return {
      shared: envelope.shared?.props ?? emptyPartitionValues(),
      flows: new Map(Object.entries(envelope.flows ?? {}).map(([id, f]) => [id, f.props ?? emptyPartitionValues()])),
      rest: {},
    };
  }
  if (envelope.registry !== undefined) return partitionsFromSections(envelope.registry, new Set(Object.keys(envelope.flows ?? {})));
  return undefined;
}

/** Plan one flow's restore, filing what doesn't fit in `draft`. Every key the
 *  blob carries resolves to this build's internal id. `otherClaims` is the
 *  rest of the world's shared ledger, given only for a SINGLE-flow restore
 *  into a live engine: a whole-envelope load rebuilds every flow from one
 *  moment, so there's nobody else to compete with. */
export function planFlowRestore(
  internals: Internals,
  id: string,
  saved: FlowSave,
  otherClaims: Map<string, number> | undefined,
  draft: ReportDraft,
): FlowSave {
  // A flow blob without properties (the registry has them) has nothing to walk.
  const props = saved.props !== undefined ? walkPartition(internals, internals.flowDecls, saved.props, id, draft) : undefined;
  return {
    ...(props !== undefined ? { props } : {}),
    turns: restoredTurns(internals, saved),
    prng: saved.prng,
    cooldowns: restoredCooldowns(internals, id, saved, draft),
    board: restoredBoard(internals, id, saved, otherClaims, draft),
    playLog: saved.playLog ?? [],
  };
}

function restoredCooldowns(internals: Internals, flow: string, saved: FlowSave, draft: ReportDraft): Record<string, number> {
  const cooldowns: Record<string, number> = {};
  for (const [key, turn] of Object.entries(saved.cooldowns ?? {})) {
    const entry = savedCard(internals, key);
    if (entry !== undefined) cooldowns[entry.card.id] = turn;
    else draft.droppedCooldowns.push({ flow, card: key });
  }
  return cooldowns;
}

/** The board, hand by hand. A card or hand the build no longer has is
 *  evicted, named by the key the save carries, since it has no gameId left;
 *  everything the build still knows is named by its gameId. A shared card
 *  whose world copies the other flows already hold is evicted as
 *  `claimed-elsewhere`. */
function restoredBoard(
  internals: Internals, flow: string, saved: FlowSave, otherClaims: Map<string, number> | undefined, draft: ReportDraft,
): Record<string, string[]> {
  const cardName = (key: string): string => {
    const entry = savedCard(internals, key);
    return entry ? effectiveGameId(entry.card) : key;
  };
  const board: Record<string, string[]> = {};
  const restored = new Map<string, number>();
  for (const [handKey, keys] of Object.entries(saved.board ?? {})) {
    const known = savedHand(internals, handKey);
    if (known === undefined) {
      for (const key of keys) draft.evicted.push({ flow, hand: handKey, card: cardName(key), reason: "hand-vanished" });
      continue;
    }
    const hand = effectiveGameId(known.hand);
    const kept: string[] = [];
    for (const key of keys) {
      const entry = savedCard(internals, key);
      if (entry === undefined) {
        draft.evicted.push({ flow, hand, card: key, reason: "vanished" });
        continue;
      }
      const cardId = entry.card.id;
      if (otherClaims !== undefined && cardIsShared(entry.card, entry.deck.shared ?? false)) {
        const held = (otherClaims.get(cardId) ?? 0) + (restored.get(cardId) ?? 0);
        if (held >= sharedCap(entry.card)) {
          draft.evicted.push({ flow, hand, card: effectiveGameId(entry.card), reason: "claimed-elsewhere" });
          continue;
        }
        restored.set(cardId, (restored.get(cardId) ?? 0) + 1);
      }
      kept.push(cardId);
    }
    board[known.hand.id] = kept;
  }
  return board;
}

function restoredTurns(internals: Internals, saved: FlowSave): Record<string, number> {
  const turns: Record<string, number> = {};
  for (const [key, turn] of Object.entries(saved.turns ?? {})) {
    const box = savedBox(internals, key);
    if (box !== undefined) turns[box.id] = turn;
  }
  return turns;
}
