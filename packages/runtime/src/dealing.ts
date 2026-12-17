// The rules of dealing that need no flow: how many copies of a card may be out, whether a card matches an
// ask's tags, how equally ranked cards are ordered, and which cards a hand keeps. The Flow runs the ask itself
// (flow.ts); this is what it asks.

import type { ScalarValue } from "@wildwinter/expr";
import { PLACE_GROUP } from "@storylet-studio/model";
import type { Box, Card, Deck, Expression, Hand, PropertyBag } from "@storylet-studio/model";
import type { CardEntry } from "./internals.js";
import { shuffleInPlace } from "./prng.js";
import type { Prng } from "./prng.js";

/** Where one composed @hand name came from, so a write to it goes back there. */
export type HandSource = { kind: "value"; id: string } | { kind: "hand"; id: string } | { kind: "criteria" };

/** The composed @hand for one ask: the bag a card reads, where each name
 *  routes on write, and the tags the ask binds. */
export interface HandEnv {
  bag: PropertyBag;
  sources: Map<string, HandSource>;
  /** tag group id -> bound tag id (the home group's "tag" is a hand id). */
  boundTags: Map<string, string>;
}

/** One ask, resolved: a deal (a hand, and its template's or rule's
 *  condition) or a peek (criteria only, with no condition). */
export interface AskDescriptor {
  box: Box<Expression>;
  hand?: Hand<Expression>;
  condition?: Expression;
  /** tag group id -> tag id: everything the ask binds (fixed, chosen and
   *  criteria; a deal also binds home to the hand's own id). */
  boundTags: Map<string, string>;
  /** Chosen tags and criteria, surfaced into @hand by group gameId with the
   *  tag's gameId as the value. */
  askNames: Record<string, string>;
}

/** One card that passed every check, with its rank. */
export interface ScoredCard {
  entry: CardEntry;
  priority: number;
  spec: number;
}

/** Is a bare condition's value true? Booleans and numbers as you'd expect; a
 *  string passes when it isn't empty, and so does a flag list. Patterplay's
 *  `truthy` is the same rule, so a value read from the shared registry answers
 *  a condition the same way whichever engine asks. */
export function conditionPasses(v: ScalarValue): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return v !== "";
  return v.length > 0; // string[] (flags)
}

/** Is this card scarce across flows? The deck says what the pile is for and
 *  the card may override it, as a property's flag overrides its scope's
 *  default. Pass the deck's flag in once: an ask asks this of every card. */
export const cardIsShared = (card: Card<Expression>, deckShared: boolean): boolean =>
  card.shared ?? deckShared;

/** A card whose spend outlives the run: `redraw: "never"`, with `durable` on
 *  the card or, failing that, its deck. Only "never" can cross a run: a finite
 *  cooldown is a turn of a clock that starts again with the run. */
export const cardIsDurable = (card: Card<Expression>, deck: Deck<Expression>): boolean =>
  card.redraw === "never" && (card.durable ?? deck.durable ?? false) === true;

/** How many hands of one flow may hold a card at once: one, or any number
 *  (`acrossHands`), or, in a bundle from before that setting, its `copies`. */
const acrossLimit = (card: Card<Expression>): number =>
  card.acrossHands === "any" ? Infinity : card.acrossHands === "one" ? 1 : card.copies ?? 1;

/** How many hands ACROSS EVERY FLOW may hold a shared card at once. It
 *  defaults to the per-flow limit, so the common case writes one number and
 *  only "five in the world, one to a customer" needs both. The compiler warns
 *  when an unshared card sets it. */
export const sharedCap = (card: Card<Expression>): number => card.sharedCopies ?? acrossLimit(card);

/** How many slots of one hand a card may fill (`inOneHand`, default 1). */
const inOneHandOf = (card: Card<Expression>): number => card.inOneHand ?? 1;

/**
 * The claims check for one card: a verdict, or null when there's a copy free.
 * The two limits get different verdicts because they mean different things:
 * "claimed" is this flow's own board filling up, and "claimed-elsewhere" is
 * somebody else already holding the world's copies. `mine` counts this flow's
 * holdings, `world` every live flow's, and `own` what the hand being dealt
 * holds already, which are the hand's to keep or give up as it re-ranks, so
 * they claim nothing against it.
 */
export function claimVerdict(
  card: Card<Expression>,
  shared: boolean,
  mine: Map<string, number>,
  world: Map<string, number>,
  own = 0,
): "claimed" | "claimed-elsewhere" | null {
  const id = card.id;
  if ((mine.get(id) ?? 0) - own >= acrossLimit(card)) return "claimed";
  if (shared && (world.get(id) ?? 0) - own >= sharedCap(card)) return "claimed-elsewhere";
  return null;
}

/** Does a card match the ask's tags? For every bound group the card lists the
 *  bound tag or omits the group, which is a wildcard unless the group is
 *  required. The home group works the other way round: a card homed to hands
 *  is available only to an ask that binds one of them. */
export function tagsMatch(card: Card<Expression>, boundTags: Map<string, string>, requiredGroups: Set<string>): boolean {
  const home = card.tags?.[PLACE_GROUP];
  if (home !== undefined && home.length > 0) {
    const bound = boundTags.get(PLACE_GROUP);
    if (bound === undefined || !home.includes(bound)) return false;
  }
  for (const [groupId, tagId] of boundTags) {
    if (groupId === PLACE_GROUP) continue;
    const tags = card.tags?.[groupId];
    if (tags === undefined) {
      if (requiredGroups.has(groupId)) return false;
      continue;
    }
    if (!tags.includes(tagId)) return false;
  }
  return true;
}

/**
 * Rank the cards an ask found: priority, highest first, then specificity
 * (when the box ranks by it), then each run of equals in the order `orderRun`
 * gives. A run of one consumes no draws. In place.
 */
export function rankScored(scored: ScoredCard[], held: ReadonlyMap<string, number> | undefined, prng: Prng): void {
  scored.sort((a, b) => b.priority - a.priority || b.spec - a.spec);   // stable
  let i = 0;
  while (i < scored.length) {
    let j = i + 1;
    while (j < scored.length
      && scored[j]!.priority === scored[i]!.priority
      && scored[j]!.spec === scored[i]!.spec) j++;
    if (j - i > 1) {
      const run = orderRun(scored.slice(i, j), held, prng);
      // Written back one by one: spreading a run into `splice` passes one
      // argument per card, and a box of tens of thousands of equal cards
      // would overflow the call stack.
      for (let k = 0; k < run.length; k++) scored[i + k] = run[k]!;
    }
    i = j;
  }
}

/**
 * One run of equally ranked cards, in the order a deal takes them. Cards the
 * hand already holds come first, in the order they were scored, so a
 * re-ranking deal never swaps one for an equal. The rest are shuffled when
 * their weights are all equal; otherwise they're drawn by weight, one draw
 * per place but the last: each place takes the card whose share of the
 * remaining weight the draw falls in, walking the remaining cards in scored
 * order. Both ways draw one number fewer than there are cards left to order,
 * and held cards draw none, so unweighted content deals the same either way.
 */
function orderRun<T extends { entry: CardEntry }>(run: T[], held: ReadonlyMap<string, number> | undefined, prng: Prng): T[] {
  const first = held === undefined ? [] : run.filter((s) => held.has(s.entry.card.id));
  const rest = held === undefined ? run : run.filter((s) => !held.has(s.entry.card.id));
  const weight = (s: T): number => s.entry.card.weight ?? 1;
  if (rest.length > 1 && rest.some((s) => weight(s) !== weight(rest[0]!))) {
    const drawn: T[] = [];
    const left = [...rest];
    while (left.length > 1) {
      let total = 0;
      for (const s of left) total += weight(s);
      let r = prng.next() * total;
      let k = 0;
      while (k < left.length - 1 && r >= weight(left[k]!)) { r -= weight(left[k]!); k++; }
      drawn.push(left.splice(k, 1)[0]!);
    }
    drawn.push(left[0]!);
    return [...first, ...drawn];
  }
  if (rest.length > 1) shuffleInPlace(rest, prng);
  return [...first, ...rest];
}

/**
 * The hand a deal makes from a ranking: the top of it, each card as many times
 * as one hand may hold it, up to the hand's capacity. Held cards keep their
 * places and newcomers follow in rank order. A held card the ranking no longer
 * wants is `outranked`, and goes back to the stock.
 */
export function topOfRanking(held: readonly string[], ordered: readonly CardEntry[], capacity: number): { next: string[]; outranked: string[] } {
  const want = new Map<string, number>();
  let room = capacity;
  for (const e of ordered) {
    if (room <= 0) break;
    const n = Math.min(inOneHandOf(e.card), room);
    want.set(e.card.id, n);
    room -= n;
  }
  const next: string[] = [];
  const outranked: string[] = [];
  for (const id of held) {
    const n = want.get(id) ?? 0;
    if (n > 0) { next.push(id); want.set(id, n - 1); } else outranked.push(id);
  }
  for (const e of ordered) {
    for (let n = want.get(e.card.id) ?? 0; n > 0; n--) next.push(e.card.id);
    want.delete(e.card.id);
  }
  return { next, outranked };
}
