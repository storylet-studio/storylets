// A Flow: one playthrough. It has its own random number generator, its own clock per box, cooldowns, board
// and play history, and its own half of every property (the declarations not marked shared). It reaches
// everything else through the engine's Internals. All play happens here: peek, deal, play, discard, and
// reading and writing properties. docs/architecture.md describes how the pieces fit together.

import { deserialiseAst, evaluate } from "@wildwinter/expr";
import type { EvalContext, ExprNode, ScalarValue, ScopeResolver } from "@wildwinter/expr";
import { matchedSpecificity } from "@wildwinter/expr/specificity";
import type { PropertyBag as StateBag, PropertyRow } from "@wildwinter/scoperegistry";
import { PLACE_GROUP, effectiveGameId, groupsOfBox, isHoleRef, parseHoleRef, storyletsDialect } from "@storylet-studio/model";
import type {
  Box, Card, Deck, Expression, FlowSave, Hand, Outcome, PlayRecord, PropertyBag, StoryletsHost, TagGroup,
} from "@storylet-studio/model";
import { addressOf, legacyAddressMessage, ownerOrThrow } from "./addresses.js";
import {
  cardIsShared, claimVerdict, conditionPasses, rankScored, tagsMatch, topOfRanking,
} from "./dealing.js";
import type { AskDescriptor, HandEnv, HandSource, ScoredCard } from "./dealing.js";
import { DURABLE_SCHEMA, StoryletError } from "./types.js";
import type {
  BagMount, BoxView, CheckReason, DealtCard, DurableSave, LogEntry, OutcomeView, PlayOptions, RankedList,
  TraceCard, TraceEvent, TraceHandler, TraceVerdict,
} from "./types.js";
import { durableBag, durableValues, putDurable } from "./durable.js";
import type { DurablePlan } from "./durable.js";
import type { Engine } from "./engine.js";
import { OWNER } from "./internals.js";
import type { CardEntry, HandEntry, HostScopeState, Internals, Partition, PartitionKind } from "./internals.js";
import { flowKey } from "./keys.js";
import { PlayHistory } from "./play-history.js";
import { makePrng, shuffleInPlace } from "./prng.js";
import type { Prng } from "./prng.js";
import {
  EMPTY_SCOPE, OWNED_SCOPES, buildPartition, checkHostWrite, isOwnedScope, loadPartition, ownValue, partitionValues, propertyPath,
} from "./properties.js";
import type { OwnedScope } from "./properties.js";
import { cardKey } from "./save-state.js";
import { hostRows } from "./scopes.js";
import { landWrite, planWrite, undoWrite } from "./writes.js";
import type { WritePlan } from "./writes.js";

/** The checks every card makes, before the claims, in the order they're made. */
type Unavailable = "deck-gate" | "taken" | "cooldown" | "tags" | "condition";

/** A `redraw: "never"` card that's been played or discarded sits on this
 *  cooldown, a turn no clock reaches. */
const NEVER_AGAIN = Number.MAX_SAFE_INTEGER;

export class Flow {
  readonly id: string;
  private readonly engine: Engine;
  private readonly internals: Internals;
  private closed = false;

  private prng: Prng;
  /** Each box's turn on this flow's clock, by box id. */
  private turnCounts = new Map<string, number>();
  /** The turn each resting card is next available on, by card id. */
  private cooldowns: Record<string, number> = {};
  /** The board: each hand's cards, in dealt order, by hand id. */
  private boardContents = new Map<string, string[]>();
  /** Every play, the record a save keeps. */
  private playLog: PlayRecord[] = [];
  private readonly history: PlayHistory;
  /** The evaluator's host for each box, built the first time the box is asked. */
  private readonly hostsByBox = new Map<string, StoryletsHost>();

  /** This flow's half of every property (the declarations not marked shared). */
  private readonly stores: Partition;
  /** This flow's bags that declare something, under their registry keys. */
  private readonly bagKeys: Array<[string, StateBag]> = [];
  /** The registry keys this flow holds right now. */
  private readonly registered: string[] = [];

  private readonly traceHandlers = new Set<TraceHandler>();
  private logEntries: LogEntry[] = [];
  private logSeq = 0;

  /** A merged read view per scope: the flow's own bag, with the shared bag
   *  behind it. A name is shared or per flow, never both, so "first" only
   *  routes the read. The shared bags last the engine's life and are reseeded
   *  in place, so these never go stale. */
  private readonly storyReader: ScopeResolver;
  private readonly boxReaders = new Map<string, ScopeResolver>();
  private readonly deckReaders = new Map<string, ScopeResolver>();

  /** @internal - built by Engine.openFlow and Engine.loadGame only. */
  constructor(engine: Engine, internals: Internals, id: string, seed: number) {
    this.engine = engine;
    this.internals = internals;
    this.id = id;
    this.prng = makePrng(seed);
    this.history = new PlayHistory(internals.cardsByGameId);
    this.stores = buildPartition(internals, internals.flowDecls);
    // Each bag that declares something claims what the registry holds for
    // its key (a load); openFlow cleared that first for a fresh flow.
    const put = (key: string, bag: StateBag): void => {
      if (bag.declarations().length > 0) this.bagKeys.push([key, bag]);
    };
    put(flowKey(id, "story"), this.stores.story);
    for (const kind of OWNED_SCOPES) for (const [owner, bag] of this.stores[kind]) put(flowKey(id, kind, owner), bag);
    this.mountBags();
    // A bag that claimed values a refitting load parked says what it put back.
    internals.reportRefits();
    for (const box of internals.bundle.boxes) {
      this.turnCounts.set(box.id, 0);
      for (const hand of box.hands) this.boardContents.set(hand.id, []);
    }
    const pair = (own: StateBag | undefined, shared: StateBag | undefined): ScopeResolver => ({
      get: (n) => ownValue(own, n) ?? ownValue(shared, n),
    });
    this.storyReader = pair(this.stores.story, internals.shared.story);
    for (const box of internals.bundle.boxes) {
      this.boxReaders.set(box.id, pair(this.stores.box.get(box.id), internals.shared.box.get(box.id)));
      for (const deck of box.decks) {
        this.deckReaders.set(deck.id, pair(this.stores.deck.get(deck.id), internals.shared.deck.get(deck.id)));
      }
    }
  }

  // --- lifetime ----------------------------------------------------------------

  get isClosed(): boolean {
    return this.closed;
  }

  /** Close this flow: the handle goes inert, and every verb throws. */
  close(): void {
    if (this.closed) return;
    this.engine.dropFlow(this.id, this);
    this.markClosed();
  }

  /** @internal - the handle goes inert, its bags leave the registry, and it
   *  lets go of its trace handlers. A closed flow never emits again, and a
   *  handler that holds the flow would otherwise hold it for good on a
   *  runtime that counts references (Godot, C++). */
  markClosed(): void {
    this.releaseBags(false);
    this.traceHandlers.clear();
    this.closed = true;
  }

  /** @internal - take this flow's bags out of the registry. With `keep`,
   *  their values wait there for the flow that replaces this one (a load into
   *  the game's registry). Safe to call twice. */
  releaseBags(keep: boolean): void {
    for (const key of this.registered) this.internals.registry.remove(key, { keep });
    this.registered.length = 0;
  }

  /** @internal - the registry keys this flow holds right now. */
  registeredKeys(): string[] {
    return [...this.registered];
  }

  /** @internal - register this flow's bags (again): at construction, and when
   *  a failed hot swap hands them back. Each claims what the registry holds
   *  for it. */
  mountBags(): void {
    for (const [key, bag] of this.bagKeys) {
      this.internals.registry.mountOwned(key, bag, { owner: OWNER });
      this.registered.push(key);
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new StoryletError(`flow "${this.id}" is closed`);
  }

  /** A box by gameId or id, or the refusal every verb that takes one gives. */
  private resolveBox(boxRef: string): Box<Expression> {
    const box = this.internals.boxesByGameId.get(boxRef) ?? this.internals.boxesById.get(boxRef);
    if (!box) throw new StoryletError(`unknown box "${boxRef}"`);
    return box;
  }

  private resolveHand(ref: string): HandEntry {
    const found = this.internals.handsByGameId.get(ref) ?? this.internals.handsById.get(ref);
    if (!found) throw new StoryletError(`unknown hand "${ref}"`);
    return found;
  }

  private turnOf(boxId: string): number {
    return this.turnCounts.get(boxId) ?? 0;
  }

  /** A box's current turn, on THIS flow's clock. */
  turn(boxRef: string): number {
    this.assertOpen();
    return this.turnOf(this.resolveBox(boxRef).id);
  }

  // --- the trace and the log ---------------------------------------------------

  /** Subscribe to this flow's deal and play trace. Returns the unsubscribe.
   *  With no subscribers anywhere, the flow does no trace work. A handler
   *  subscribed twice is registered once. */
  subscribeTrace(handler: TraceHandler): () => void {
    this.traceHandlers.add(handler);
    return () => { this.traceHandlers.delete(handler); };
  }

  private get tracing(): boolean {
    return this.traceHandlers.size > 0 || this.internals.logCap !== undefined || this.internals.engineTracing();
  }

  private emit(event: TraceEvent, turn?: number): void {
    if (this.internals.logCap !== undefined) {
      this.logEntries.push({ ...event, seq: this.logSeq++, ...(turn !== undefined ? { turn } : {}) });
      if (this.logEntries.length > this.internals.logCap) this.logEntries.splice(0, this.logEntries.length - this.internals.logCap);
    }
    // From a copy: a handler that subscribes or unsubscribes during an event
    // changes who hears the NEXT one, never this one.
    for (const handler of [...this.traceHandlers]) handler(event);
    this.internals.emitEngine(this.id, event, turn);
  }

  /** The kept flow log (opt in with the engine's `log` option), oldest first,
   *  capped. The play history a save keeps is the play log; this log is for
   *  tools while the flow lives, and isn't saved. */
  log(): readonly LogEntry[] {
    return this.logEntries;
  }

  /** Empty the kept log. `seq` keeps counting, so order across a clear holds. */
  clearLog(): void {
    this.logEntries = [];
  }

  // --- evaluating expressions ----------------------------------------------------

  private node(expr: Expression): ExprNode {
    let node = this.internals.nodeCache.get(expr);
    if (!node) {
      node = deserialiseAst(expr.ast);
      this.internals.nodeCache.set(expr, node);
    }
    return node;
  }

  /** A tag group by gameId or id, among the groups a box can name. Group names
   *  belong to their box, so two boxes may name a group the same way and a
   *  name only ever resolves inside the box being asked. A box on the project
   *  map sees one namespace, its own groups then the map's group; a box not on
   *  the map doesn't see the map's name at all. A bundle that loads never has
   *  the two share a name, so "own groups first" only fixes the order. */
  private groupInBox(box: Box<Expression>, ref: string): TagGroup | undefined {
    const groups = groupsOfBox(this.internals.bundle, box);
    return groups.find((g) => effectiveGameId(g) === ref)
      ?? groups.find((g) => g.id === ref);
  }

  /** The evaluator's host for a box, built once and kept: its history
   *  functions read the flow's state as it is when they're called. */
  private host(box: Box<Expression>): StoryletsHost {
    let host = this.hostsByBox.get(box.id);
    if (host === undefined) {
      host = this.history.hostFor(box, (b, ref) => this.groupInBox(b, ref), (id) => this.turnOf(id), () => this.prng.next());
      this.hostsByBox.set(box.id, host);
    }
    return host;
  }

  /** What an expression sees: @box and @deck are the card's own (in a hand's
   *  condition there's no deck, so @deck is empty and reading it fails), @hand
   *  is the ask's composed bag, every scope is the flow's merged view, and each
   *  host scope reads through the engine's resolver. */
  private evalCtx(box: Box<Expression>, deck: Deck<Expression> | undefined, handEnv: HandEnv): EvalContext {
    const others = this.internals.registryView();
    return {
      scopes: {
        // Every other engine's game-wide scope first; this engine's own tokens
        // are its merged views, over the top.
        ...others.scopes,
        ...this.internals.hostResolvers,
        story: this.storyReader,
        box: this.boxReaders.get(box.id) ?? EMPTY_SCOPE,
        deck: deck ? this.deckReaders.get(deck.id) ?? EMPTY_SCOPE : EMPTY_SCOPE,
        hand: handEnv.bag,
      },
      host: this.host(box) as unknown as Record<string, unknown>,
      // The quality channel, answering for THIS ask's box and deck. Wired only
      // when a quality exists somewhere, so a bundle without one evaluates
      // exactly as it would with no quality support at all.
      ...(this.internals.hasQualities || others.qualities !== undefined ? {
        qualities: (scope: string, name: string): readonly string[] | undefined =>
          scope === "story" ? this.internals.ladders.story.get(name)
          : scope === "box" ? this.internals.ladders.box.get(box.id)?.get(name)
          : scope === "deck" && deck ? this.internals.ladders.deck.get(deck.id)?.get(name)
          : scope === "hand" ? this.handLadder(handEnv, name)
          : this.internals.ladders.host.get(scope)?.get(name) ?? others.qualities?.(scope, name),
      } : {}),
    };
  }

  /** The ladder behind one composed @hand name: the bound tag's or the asking
   *  hand's, whichever supplied the value. Undefined when the name isn't a
   *  quality, or came from a criterion (a tag's name, never state). */
  private handLadder(handEnv: HandEnv, name: string): readonly string[] | undefined {
    const source = handEnv.sources.get(name);
    if (!source) return undefined;
    return source.kind === "value" ? this.internals.ladders.value.get(source.id)?.get(name)
      : source.kind === "hand" ? this.internals.ladders.hand.get(source.id)?.get(name)
      : undefined;
  }

  private eval(expr: Expression, ctx: EvalContext): ScalarValue {
    return evaluate(this.node(expr), ctx, storyletsDialect);
  }

  /** Does a condition hold? No condition holds. A condition that fails to
   *  evaluate doesn't, and the game hears of it through `onError` (and the
   *  trace), tracing or not. `node` names whose condition it is, and is a
   *  function so the label is built only when something fails. */
  private passes(expr: Expression | undefined, ctx: EvalContext, node: () => string): boolean {
    if (!expr) return true;
    try {
      return conditionPasses(this.eval(expr, ctx));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const at = node();
      const source = (expr as { src?: unknown }).src;
      this.internals.onError({ flow: this.id, kind: "condition", node: at, ...(typeof source === "string" && source !== "" ? { source } : {}), message });
      if (this.tracing) {
        this.emit({ type: "diagnostic", where: at.startsWith("deck ") ? `${at} gate` : `${at} condition`, message });
      }
      return false;
    }
  }

  // --- resolving an ask --------------------------------------------------------

  /** A deal's ask: the hand's template bindings and chosen tags, or its
   *  rule's bindings, then the home binding, then any group bound from state. */
  private askForHand(hand: Hand<Expression>, box: Box<Expression>): AskDescriptor {
    const boundTags = new Map<string, string>();
    const askNames: Record<string, string> = {};
    // A template instance's `chosen` and a standalone hand's rule `bindings`
    // bind the same way, so a card reading @hand.<group> never has to care
    // how the group was bound.
    const bindAll = (bindings: Record<string, string> | undefined): void => {
      for (const [groupId, tagId] of Object.entries(bindings ?? {})) {
        if (isHoleRef(tagId)) {
          this.fillHoleFromProperty(hand, groupId, tagId, boundTags, askNames);
          continue;
        }
        boundTags.set(groupId, tagId);
        const found = this.internals.groupsById.get(groupId);
        const tag = found?.group.tags.find((t) => t.id === tagId);
        if (found && tag) askNames[effectiveGameId(found.group)] = effectiveGameId(tag);
      }
    };
    let condition: Expression | undefined;
    if (hand.template !== undefined) {
      const template = this.internals.templatesById.get(hand.template);
      if (!template) throw new StoryletError(`hand "${effectiveGameId(hand)}": unknown template "${hand.template}"`);
      // A template's FIXED bindings bind, but aren't named in @hand.
      for (const [groupId, tagId] of Object.entries(template.bindings ?? {})) {
        boundTags.set(groupId, tagId);
      }
      bindAll(hand.chosen);
      condition = template.condition;
    } else {
      bindAll(hand.rule?.bindings);
      condition = hand.rule?.condition;
    }
    boundTags.set(PLACE_GROUP, hand.id);
    this.bindStateGroups(box, boundTags, askNames);
    return { box, hand, ...(condition !== undefined ? { condition } : {}), boundTags, askNames };
  }

  /** A peek's ask: raw criteria ({group gameId: tag gameId}), bindings only,
   *  with no condition. */
  private askForPeek(box: Box<Expression>, criteria: Record<string, string>): AskDescriptor {
    const boundTags = new Map<string, string>();
    const askNames: Record<string, string> = {};
    for (const [groupRef, tagRef] of Object.entries(criteria)) {
      if (groupRef === PLACE_GROUP) {
        const hand = this.internals.handsByGameId.get(tagRef) ?? this.internals.handsById.get(tagRef);
        if (!hand) throw new StoryletError(`peek: unknown hand "${tagRef}" in home criteria`);
        boundTags.set(PLACE_GROUP, hand.hand.id);
        continue;
      }
      const found = this.groupInBox(box, groupRef);
      if (!found) {
        throw new StoryletError(`peek: unknown tag group "${groupRef}" in box "${effectiveGameId(box)}"`);
      }
      const tag = found.tags.find((t) => t.gameId === tagRef) ?? found.tags.find((t) => t.id === tagRef);
      if (!tag) throw new StoryletError(`peek: unknown tag "${tagRef}" in group "${effectiveGameId(found)}"`);
      boundTags.set(found.id, tag.id);
      askNames[effectiveGameId(found)] = effectiveGameId(tag);
    }
    this.bindStateGroups(box, boundTags, askNames);
    return { box, boundTags, askNames };
  }

  /**
   * Fill one hole from the property its value names: the hand that moves.
   *
   * It works as `bindStateGroups` does, for one hole instead of one group:
   * resolved at ask time, and a value naming no tag leaves the hole UNBOUND
   * (a wildcard) with a diagnostic, never a silently empty hand. It can also
   * read `@hand`, the asking hand's OWN declared state, from the flow's
   * merged view: a shared declaration moves the hole for every flow, and a
   * per-flow one for this flow alone.
   *
   * It reads before the tags are composed, which is what makes it safe: the
   * @hand bag a card sees is built from the bound tags, so filling a hole from
   * that would be circular. A hand's own declarations aren't.
   */
  private fillHoleFromProperty(
    hand: Hand<Expression>, groupId: string, ref: string,
    boundTags: Map<string, string>, askNames: Record<string, string>,
  ): void {
    const found = this.internals.groupsById.get(groupId);
    const groupName = found ? effectiveGameId(found.group) : groupId;
    const where = `hand ${effectiveGameId(hand)}, tag group ${groupName}`;
    const parsed = parseHoleRef(ref);
    if (!parsed) {
      this.emit({ type: "diagnostic", where, message: `"${ref}" is not a @hand, @world or @story property reference` });
      return;
    }
    if (!found) {
      this.emit({ type: "diagnostic", where, message: `"${ref}" fills a tag group that is not in this box` });
      return;
    }
    let value: ScalarValue | undefined;
    if (parsed.scope === "hand") {
      value = this.valuesOf("hand", hand.id)[parsed.name];
    } else {
      try {
        value = this.getProperty(`${parsed.scope}.${parsed.name}`);
      } catch {
        value = undefined;
      }
    }
    if (value === undefined) {
      this.emit({ type: "diagnostic", where, message: `"${ref}" names a property that is not declared` });
      return;
    }
    const wanted = typeof value === "string" ? value : String(value);
    const tag = found.group.tags.find((t) => effectiveGameId(t) === wanted);
    if (!tag) {
      this.emit({ type: "diagnostic", where, message: `${ref} is "${wanted}", which is not one of the tags of "${groupName}"` });
      return;
    }
    boundTags.set(groupId, tag.id);
    askNames[groupName] = effectiveGameId(tag);
  }

  /**
   * Bind every `boundBy` group in the box from the property it names, so an
   * axis driven by state (an act, a chapter) can gate a deal, which takes no
   * criteria. It runs after the hand's own bindings and never overwrites one:
   * an explicit binding beats a default. A map group's `boundBy` binds in
   * every box on the map.
   *
   * A value naming no tag in the group leaves the group UNBOUND, a wildcard,
   * so the ask still deals. A silently empty hand would look like content that
   * doesn't exist; the diagnostic says what happened.
   */
  private bindStateGroups(box: Box<Expression>, boundTags: Map<string, string>, askNames: Record<string, string>): void {
    for (const group of groupsOfBox(this.internals.bundle, box)) {
      if (group.boundBy === undefined || boundTags.has(group.id)) continue;
      const ref = /^@(world|story)\.([a-z][a-z0-9_-]*)$/.exec(group.boundBy);
      if (!ref) {
        this.emit({ type: "diagnostic", where: `tag group ${effectiveGameId(group)}`, message: `boundBy "${group.boundBy}" is not a @world or @story property reference` });
        continue;
      }
      let value: ScalarValue | undefined;
      try {
        value = this.getProperty(`${ref[1]}.${ref[2]}`);
      } catch {
        this.emit({ type: "diagnostic", where: `tag group ${effectiveGameId(group)}`, message: `boundBy "${group.boundBy}" names a property that is not declared` });
        continue;
      }
      const wanted = typeof value === "string" ? value : String(value);
      const tag = group.tags.find((t) => effectiveGameId(t) === wanted);
      if (!tag) {
        this.emit({ type: "diagnostic", where: `tag group ${effectiveGameId(group)}`, message: `${group.boundBy} is "${wanted}", which is not one of its tags` });
        continue;
      }
      boundTags.set(group.id, tag.id);
      askNames[effectiveGameId(group)] = effectiveGameId(tag);
    }
  }

  /** One owner's values, the shared half under the flow's half. A name is
   *  one or the other, so the merge only routes. No prototype, so
   *  `@hand.constructor` finds nothing. */
  private valuesOf(kind: Exclude<PartitionKind, "story">, id: string): PropertyBag {
    return Object.assign(Object.create(null) as PropertyBag,
      this.internals.shared[kind].get(id)?.values ?? {},
      this.stores[kind].get(id)?.values ?? {});
  }

  /** The @hand an ask's cards read, built in three layers, each over the
   *  last: every bound tag's properties, then the asking hand's own (for a
   *  deal), then the chosen tags and criteria by group name. Each name
   *  remembers where it came from, so a write to it goes back there. */
  private buildHandEnv(ask: AskDescriptor): HandEnv {
    // No prototype: the composed @hand is read by plain index.
    const bag: PropertyBag = Object.create(null) as PropertyBag;
    const sources = new Map<string, HandSource>();
    for (const [groupId, tagId] of ask.boundTags) {
      if (groupId === PLACE_GROUP) continue;   // home binds a hand, not a tag
      for (const [name, value] of Object.entries(this.valuesOf("value", tagId))) {
        bag[name] = value;
        sources.set(name, { kind: "value", id: tagId });
      }
    }
    if (ask.hand) {
      for (const [name, value] of Object.entries(this.valuesOf("hand", ask.hand.id))) {
        bag[name] = value;
        sources.set(name, { kind: "hand", id: ask.hand.id });
      }
    }
    for (const [name, value] of Object.entries(ask.askNames)) {
      bag[name] = value;
      sources.set(name, { kind: "criteria" });
    }
    return { bag, sources, boundTags: ask.boundTags };
  }

  // --- running an ask ----------------------------------------------------------

  /** The claims ledger from THIS flow's board: card id -> holding hands.
   *  Claims are per flow: another flow holding the card is another
   *  playthrough, not a rival hand. */
  private claims(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const contents of this.boardContents.values()) {
      for (const id of contents) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }

  /** The world's claims, for a bundle that shares any card. Most share none,
   *  and then an empty map answers every question as a counted one would,
   *  without walking every flow's board. */
  private worldClaims(): Map<string, number> {
    return this.internals.hasShared ? this.engine.sharedClaims() : new Map<string, number>();
  }

  /** @internal - every card id on THIS flow's board, once per holding hand.
   *  The engine adds these up across live flows for the shared ledger. */
  heldCardIds(): string[] {
    return [...this.boardContents.values()].flat();
  }

  /**
   * Run one ask: the hand's condition, each deck's gate, every card's checks,
   * then the ranking. `claimed` makes the claims check for a card, last,
   * returning the verdict that refused it or null. `trace`, when something is
   * tracing, collects each card's verdict. `held` is what the hand being dealt
   * holds already: those cards win ties, so a re-ranking deal never swaps one
   * for an equal.
   */
  private runAsk(
    ask: AskDescriptor,
    claimed: (card: Card<Expression>, shared: boolean) => "claimed" | "claimed-elsewhere" | null,
    trace?: TraceCard[],
    held?: ReadonlyMap<string, number>,
  ): { ordered: CardEntry[]; handEnv: HandEnv } {
    const { box } = ask;
    const handEnv = this.buildHandEnv(ask);
    if (!this.passes(ask.condition, this.evalCtx(box, undefined, handEnv), () => `hand ${ask.hand ? effectiveGameId(ask.hand) : ""}`)) {
      return { ordered: [], handEnv };
    }
    const gateOk = new Map<string, boolean>();
    for (const deck of box.decks) {
      gateOk.set(deck.id, this.passes(deck.condition, this.evalCtx(box, deck, handEnv), () => `deck ${deck.gameId}`));
    }
    const scored = this.scoreCards(box, handEnv, gateOk, claimed, trace);
    rankScored(scored, held, this.prng);
    for (const s of scored) {
      trace?.push({ id: effectiveGameId(s.entry.card), verdict: "dealt", priority: s.priority, specificity: s.spec });
    }
    return { ordered: scored.map((s) => s.entry), handEnv };
  }

  /** Every card in the box that passes its checks and its claims, with its
   *  priority and specificity. A card that fails one gets that verdict on
   *  the trace. */
  private scoreCards(
    box: Box<Expression>, handEnv: HandEnv, gateOk: Map<string, boolean>,
    claimed: (card: Card<Expression>, shared: boolean) => "claimed" | "claimed-elsewhere" | null,
    trace: TraceCard[] | undefined,
  ): ScoredCard[] {
    // The trace names cards by gameId, so the helper takes the card, never an id.
    const verdict = (card: Card<Expression>, v: TraceVerdict): void => {
      trace?.push({ id: effectiveGameId(card), verdict: v });
    };
    const turn = this.turnOf(box.id);
    const scored: ScoredCard[] = [];
    for (const deck of box.decks) {
      // One context per deck, not per card: nothing in it changes inside the
      // deck, and a condition only reads, so sharing it can't show.
      const deckCtx = this.evalCtx(box, deck, handEnv);
      const deckShared = deck.shared ?? false;
      for (const card of deck.cards) {
        const shared = cardIsShared(card, deckShared);
        const reason = this.unavailable(card, shared, gateOk.get(deck.id) === true, turn, handEnv.boundTags, deckCtx);
        if (reason !== null) { verdict(card, reason); continue; }
        const refused = claimed(card, shared);
        if (refused) { verdict(card, refused); continue; }
        const priority = this.priorityOf(card, deckCtx);
        if (priority === undefined) { verdict(card, "priority"); continue; }
        scored.push({ entry: { card, deck, box }, priority, spec: this.specificityOf(box, card, deckCtx) });
      }
    }
    return scored;
  }

  /**
   * The first check a card fails, or null when it passes them all. Every ask,
   * and the eviction a deal and a load make, checks in this order: its deck's
   * gate, whether a shared one-shot has been taken (before the flow's own
   * clock, since "cooldown" would point at a turn counter that has nothing to
   * do with it), its cooldown, its tags, and its condition.
   */
  private unavailable(
    card: Card<Expression>, shared: boolean, gateOk: boolean, turn: number,
    boundTags: Map<string, string>, ctx: EvalContext,
  ): Unavailable | null {
    if (!gateOk) return "deck-gate";
    if (shared && this.engine.isTaken(card.id)) return "taken";
    if ((this.cooldowns[card.id] ?? 0) > turn) return "cooldown";
    if (!tagsMatch(card, boundTags, this.internals.requiredGroups)) return "tags";
    if (!this.passes(card.condition, ctx, () => `card ${card.gameId}`)) return "condition";
    return null;
  }

  /** A card's priority, or undefined when its expression fails or isn't a
   *  number. NaN is a number to `typeof` and no rank to a sort, so it's
   *  refused too. */
  private priorityOf(card: Card<Expression>, ctx: EvalContext): number | undefined {
    if (typeof card.priority === "number") return card.priority;
    try {
      const v = this.eval(card.priority, ctx);
      return typeof v !== "number" || Number.isNaN(v) ? undefined : v;
    } catch (e) {
      if (this.tracing) {
        this.emit({ type: "diagnostic", where: `card ${card.gameId} priority`, message: e instanceof Error ? e.message : String(e) });
      }
      return undefined;
    }
  }

  /** How many parts of a card's condition hold it true now, when its box
   *  ranks by specificity; otherwise 0. */
  private specificityOf(box: Box<Expression>, card: Card<Expression>, ctx: EvalContext): number {
    if (!box.ranking.specificity || !card.condition) return 0;
    return matchedSpecificity(this.node(card.condition), (n) => {
      try {
        return conditionPasses(evaluate(n, ctx, storyletsDialect));
      } catch {
        return false;
      }
    });
  }

  /** Mark the trace's available cards that didn't make it as "capped". `taken`
   *  holds gameIds, as the trace does. */
  private capTrace(trace: TraceCard[], taken: ReadonlySet<string>): void {
    for (const entry of trace) {
      if (entry.verdict === "dealt" && !taken.has(entry.id)) entry.verdict = "capped";
    }
  }

  private view(entry: CardEntry): DealtCard {
    const { card } = entry;
    return {
      id: card.id,
      gameId: effectiveGameId(card),
      ...(card.title !== undefined ? { title: card.title } : {}),
      ...(card.purpose !== undefined ? { purpose: card.purpose } : {}),
      // Fields are copied: the game may change what it's handed, and the
      // bundle's own maps serve every later deal, in every engine on it.
      // Extension values aren't: they're read-only by contract and can be
      // large, so copying them on every deal would make every game pay for a
      // mistake careful readers don't make. Patterplay does the same.
      ...(card.fields !== undefined ? { fields: structuredClone(card.fields) } : {}),
      ...(card.extensions !== undefined ? { extensions: card.extensions } : {}),
    };
  }

  private viewOf(cardId: string): DealtCard {
    return this.view(this.internals.cardsById.get(cardId)!);
  }

  /** A hand's capacity: its own override, else its template's or rule's. Each
   *  is a count or "unbounded", and no cap at all is unbounded too. */
  private handCapacity(hand: Hand<Expression>): number {
    const declared = hand.slots ?? (hand.template !== undefined
      ? this.internals.templatesById.get(hand.template)?.slots
      : hand.rule?.slots);
    return declared === undefined || declared === "unbounded" ? Infinity : declared;
  }

  /** Run `fn` on a copy of the flow's generator, so whatever it draws leaves
   *  the next deal exactly as it would have been. The evaluator's host reads
   *  `this.prng` at each call, which is what the swap relies on. */
  private withScratchPrng<T>(fn: () => T): T {
    const own = this.prng;
    this.prng = makePrng(own.state());
    try {
      return fn();
    } finally {
      this.prng = own;
    }
  }

  // --- the host surface ----------------------------------------------------------

  /** Look at the top of the stock through raw tag criteria: claims respected,
   *  nothing claimed, and nothing left behind but the trace line. You can
   *  never play a card you only peeked. A peek draws nothing: its tie shuffle
   *  and any random() in a condition run on a copy of the flow's generator, so
   *  looking any number of times leaves the next deal as it was, while the
   *  peek still answers as a deal would now. A negative `n` lists nothing. */
  peek(boxRef: string, criteria: Record<string, string> = {}, n?: number): RankedList {
    this.assertOpen();
    const box = this.resolveBox(boxRef);
    const ask = this.askForPeek(box, criteria);
    const claimCounts = this.claims();
    const worldClaims = this.worldClaims();
    const trace = this.tracing ? [] : undefined;
    const { ordered } = this.withScratchPrng(() =>
      this.runAsk(ask, (card, shared) => claimVerdict(card, shared, claimCounts, worldClaims), trace));
    const listed = n === undefined ? ordered : ordered.slice(0, Math.max(n, 0));
    if (trace) {
      this.capTrace(trace, new Set(listed.map((e) => effectiveGameId(e.card))));
      this.emit({ type: "peek", box: effectiveGameId(box), criteria, cards: trace }, this.turnOf(box.id));
    }
    return { box: effectiveGameId(box), cards: listed.map((e) => this.view(e)) };
  }

  /** Deal one hand, and return its new contents. */
  deal(handRef: string): DealtCard[] {
    this.assertOpen();
    const { hand } = this.resolveHand(handRef);
    return this.dealMany([handRef])[effectiveGameId(hand)] ?? [];
  }

  /**
   * Deal several hands, or all of them. The hands are shuffled first, so no
   * hand always deals first. Then each hand drops the cards no longer available
   * to it, and then each is filled in turn, the claims ledger kept up to date
   * as it goes. Returns the new contents of exactly the hands this call dealt,
   * keyed by hand gameId; `board()` reads the whole board.
   *
   * Each hand's condition and deck gates are evaluated twice, once to evict
   * and once to fill. That's part of how many numbers a deal draws, which the
   * conformance corpus holds every runtime to, so the two passes stay apart.
   */
  dealMany(handRefs?: string[]): Record<string, DealtCard[]> {
    this.assertOpen();
    const dealt = (handRefs ?? [...this.internals.handsById.keys()].sort())
      .map((ref) => this.resolveHand(ref));
    shuffleInPlace(dealt, this.prng);
    for (const { hand, box } of dealt) {
      const evicted = this.evictUnavailable(hand, box);
      // Trace events fire after the state they report has landed.
      if (this.tracing) {
        const turn = this.turnOf(box.id);
        for (const e of evicted) this.emit({ type: "evict", hand: effectiveGameId(hand), card: e.card, reason: e.reason }, turn);
      }
    }
    // The world ledger is taken once for the batch and kept in step with this
    // flow's below, so two hands in the SAME deal can't both take the last
    // shared copy.
    const claimCounts = this.claims();
    const worldClaims = this.worldClaims();
    for (const { hand, box } of dealt) this.fillHand(hand, box, claimCounts, worldClaims);
    return Object.fromEntries(dealt.map(({ hand }) => [
      effectiveGameId(hand),
      (this.boardContents.get(hand.id) ?? []).map((id) => this.viewOf(id)),
    ]));
  }

  /** Fill one hand. A deal makes the hand right: it ranks everything
   *  available, the cards the hand holds included, and the hand becomes the
   *  top of that ranking, full or not. A card may be in one hand `inOneHand`
   *  times, in one hand of this flow at a time unless it says any, and in at
   *  most `sharedCopies` hands anywhere. */
  private fillHand(hand: Hand<Expression>, box: Box<Expression>, claimCounts: Map<string, number>, worldClaims: Map<string, number>): void {
    const held = this.boardContents.get(hand.id) ?? [];
    const own = new Map<string, number>();
    for (const id of held) own.set(id, (own.get(id) ?? 0) + 1);
    const ask = this.askForHand(hand, box);
    const trace = this.tracing ? [] : undefined;
    const { ordered } = this.runAsk(ask,
      (card, shared) => claimVerdict(card, shared, claimCounts, worldClaims, own.get(card.id) ?? 0), trace, own);
    const { next, outranked } = topOfRanking(held, ordered, this.handCapacity(hand));
    this.boardContents.set(hand.id, next);
    for (const id of held) {
      claimCounts.set(id, (claimCounts.get(id) ?? 1) - 1);
      worldClaims.set(id, (worldClaims.get(id) ?? 1) - 1);
    }
    for (const id of next) {
      claimCounts.set(id, (claimCounts.get(id) ?? 0) + 1);
      worldClaims.set(id, (worldClaims.get(id) ?? 0) + 1);
    }
    // After the hand is set, so a handler reading board() sees the deal.
    if (trace) {
      const turn = this.turnOf(box.id);
      const gameIdOf = (id: string): string => effectiveGameId(this.internals.cardsById.get(id)!.card);
      for (const id of outranked) this.emit({ type: "evict", hand: effectiveGameId(hand), card: gameIdOf(id), reason: "outranked" }, turn);
      this.capTrace(trace, new Set(next.map(gameIdOf)));
      this.emit({ type: "deal", hand: effectiveGameId(hand), cards: trace }, turn);
    }
  }

  /** Drop the cards a hand holds that are no longer available to it, and say
   *  which went and why: the first pass of a deal, and a load's check of what
   *  it put back. A card is named by gameId; one the build no longer has
   *  (`vanished`) is named by the id the board carried. A card whose deck is
   *  now in another box has gone from this hand's box, as a deleted one has. */
  private evictUnavailable(hand: Hand<Expression>, box: Box<Expression>): { card: string; reason: CheckReason }[] {
    const ask = this.askForHand(hand, box);
    const handEnv = this.buildHandEnv(ask);
    const conditionOk = this.passes(ask.condition, this.evalCtx(box, undefined, handEnv), () => `hand ${effectiveGameId(hand)}`);
    const gateOk = new Map<string, boolean>();
    const deckCtx = new Map<string, EvalContext>();
    for (const deck of box.decks) {
      const ctx = this.evalCtx(box, deck, handEnv);
      deckCtx.set(deck.id, ctx);
      gateOk.set(deck.id, this.passes(deck.condition, ctx, () => `deck ${deck.gameId}`));
    }
    const turn = this.turnOf(box.id);
    const evicted: { card: string; reason: CheckReason }[] = [];
    const evict = (cardId: string, reason: CheckReason): false => {
      const known = this.internals.cardsById.get(cardId);
      evicted.push({ card: known ? effectiveGameId(known.card) : cardId, reason });
      return false;
    };
    const survivors = (this.boardContents.get(hand.id) ?? []).filter((cardId) => {
      if (!conditionOk) return evict(cardId, "hand-condition");
      const entry = this.internals.cardsById.get(cardId);
      if (!entry || entry.box.id !== box.id) return evict(cardId, "vanished");
      const shared = cardIsShared(entry.card, entry.deck.shared ?? false);
      const reason = this.unavailable(entry.card, shared, gateOk.get(entry.deck.id) === true, turn, handEnv.boundTags, deckCtx.get(entry.deck.id)!);
      return reason === null ? true : evict(cardId, reason);
    });
    this.boardContents.set(hand.id, survivors);
    return evicted;
  }

  /** @internal - after a load puts this flow's board back, drop every held
   *  card that no longer qualifies, as a deal would: a save from before a
   *  content edit could put back a card whose condition is now false. Every
   *  hand, in id order, on a copy of the flow's generator, so the check draws
   *  nothing and the next deal is what it would have been. */
  dropUnqualified(): { hand: string; card: string; reason: CheckReason }[] {
    return this.withScratchPrng(() => {
      const out: { hand: string; card: string; reason: CheckReason }[] = [];
      for (const handId of [...this.internals.handsById.keys()].sort()) {
        const { hand, box } = this.internals.handsById.get(handId)!;
        for (const e of this.evictUnavailable(hand, box)) out.push({ hand: effectiveGameId(hand), ...e });
      }
      return out;
    });
  }

  /** The board: each hand's cards, in dealt order, keyed by hand gameId. Read
   *  it for what's out; peek the stock for what could come. `boxRef` (a box
   *  gameId or id) narrows it to that box's hands, in the same shape and
   *  order, since boxes are how a game separates its storylet systems. An
   *  unknown box throws, as it does on turn() and peek(). */
  board(boxRef?: string): Record<string, DealtCard[]> {
    this.assertOpen();
    const keep = boxRef !== undefined ? this.resolveBox(boxRef).id : undefined;
    return Object.fromEntries([...this.boardContents.entries()]
      .filter(([handId]) => keep === undefined || this.internals.handsById.get(handId)!.box.id === keep)
      .map(([handId, ids]) => [
        effectiveGameId(this.internals.handsById.get(handId)!.hand),
        ids.map((id) => this.viewOf(id)),
      ]));
  }

  /** A card the game names, which must be in the hand it names. */
  private resolveDealt(cardId: string, handRef: string): { entry: CardEntry; ask: AskDescriptor } {
    const entry = this.internals.cardsById.get(cardId) ?? this.internals.cardsByGameId.get(cardId);
    if (!entry) throw new StoryletError(`unknown card "${cardId}"`);
    const { hand, box } = this.resolveHand(handRef);
    if (!(this.boardContents.get(hand.id) ?? []).includes(entry.card.id)) {
      throw new StoryletError(`card "${effectiveGameId(entry.card)}" is not dealt to hand "${effectiveGameId(hand)}"`);
    }
    return { entry, ask: this.askForHand(hand, box) };
  }

  /** A dealt card's outcomes, each with whether it's available against the
   *  state as it is now. Availability is never kept from the deal. */
  outcomes(cardId: string, from: string): OutcomeView[] {
    this.assertOpen();
    const { entry, ask } = this.resolveDealt(cardId, from);
    const ctx = this.evalCtx(entry.box, entry.deck, this.buildHandEnv(ask));
    return entry.card.outcomes.map((o) => ({
      id: o.id,
      gameId: effectiveGameId(o),
      ...(o.title !== undefined ? { title: o.title } : {}),
      ...(o.purpose !== undefined ? { purpose: o.purpose } : {}),
      ...(o.fields !== undefined ? { fields: structuredClone(o.fields) } : {}),   // copied, as a dealt card's
      ...(o.extensions !== undefined ? { extensions: o.extensions } : {}),        // read-only, as a dealt card's
      available: this.passes(o.condition, ctx, () => `outcome ${effectiveGameId(entry.card)}/${effectiveGameId(o)}`),
    }));
  }

  /**
   * Play a dealt card's outcome: the card must be in a hand on the board.
   * All or nothing: a gated-shut outcome or a refused write throws before
   * anything changes, and a refusal changes nothing at all.
   *
   * A card with NO outcomes is played with none, named "" (a masthead, a
   * notice, a codex entry, whose play means "shown"). It's everything a play
   * is but the writes: the play log and the history functions count it, the
   * box's clock moves as usual, its redraw rests it, and it leaves its hand.
   * "" is the spelling on all four runtimes, because a Blueprint pin can't be
   * absent. "" on a card that has outcomes is refused, and so is a named
   * outcome on a card with none.
   */
  play(cardId: string, outcomeGameId: string, from: string, opts: PlayOptions = {}): void {
    this.assertOpen();
    const { entry, ask } = this.resolveDealt(cardId, from);
    const outcome = this.outcomeOf(entry, outcomeGameId);
    const handEnv = this.buildHandEnv(ask);
    const ctx = this.evalCtx(entry.box, entry.deck, handEnv);
    if (outcome && !this.passes(outcome.condition, ctx, () => `outcome ${effectiveGameId(entry.card)}/${outcomeGameId}`)) {
      throw new StoryletError(`outcome "${outcomeGameId}" on "${effectiveGameId(entry.card)}" is gated shut`);
    }
    // The clock's new turn, worked out first so the play and its writes log
    // with one turn stamp.
    const newTurn = this.turnOf(entry.box.id) + (opts.advanceTurns ?? this.turnsPerPlay(entry.box));
    const landed = this.applyChanges(outcome, entry, handEnv, ctx);
    if (this.tracing) {
      for (const { target, plan, value, prev } of landed) {
        this.emit({ type: "write", target, path: plan.path, value, ...(prev !== undefined ? { prev } : {}) }, newTurn);
      }
    }
    const outcomeId = outcome ? effectiveGameId(outcome) : "";
    const record: PlayRecord = { card: effectiveGameId(entry.card), outcome: outcomeId, turn: newTurn };
    this.playLog.push(record);
    this.history.add(record);
    this.rest(entry, newTurn);
    this.takeFromHand(ask.hand!.id, entry.card.id);
    this.turnCounts.set(entry.box.id, newTurn);
    // Last, so a handler reading the board and the clock sees the play.
    if (this.tracing) this.emit({ type: "play", card: effectiveGameId(entry.card), outcome: outcomeId, turn: newTurn }, newTurn);
  }

  /** The outcome a play names, or undefined for "" on a card with none. */
  private outcomeOf(entry: CardEntry, outcomeGameId: string): Outcome<Expression> | undefined {
    const card = entry.card;
    if (outcomeGameId === "") {
      if (card.outcomes.length > 0) {
        throw new StoryletError(`card "${effectiveGameId(card)}" has outcomes (${card.outcomes.map((o) => effectiveGameId(o)).join(", ")}); name the one played`);
      }
      return undefined;
    }
    const outcome = card.outcomes.find((o) => effectiveGameId(o) === outcomeGameId);
    if (!outcome) throw new StoryletError(`card "${effectiveGameId(card)}" has no outcome "${outcomeGameId}"`);
    return outcome;
  }

  /** How far a play moves its box's clock when the call doesn't say. A timed
   *  box's clock is time, which the game ticks, so a play moves it nothing;
   *  the seconds themselves are never read. */
  private turnsPerPlay(box: Box<Expression>): number {
    return box.turn !== undefined ? 0 : this.internals.bundle.settings.playAdvancesTurns;
  }

  /** Land an outcome's changes, all or nothing. Every target is planned and
   *  checked first, so a refusal the engine can know in advance lands
   *  nothing; every value is worked out against the state before the play;
   *  then the writes land, and a refusal as one lands puts back what the
   *  earlier ones replaced. */
  private applyChanges(
    outcome: Outcome<Expression> | undefined, entry: CardEntry, handEnv: HandEnv, ctx: EvalContext,
  ): { target: string; plan: WritePlan; value: ScalarValue; prev: ScalarValue | undefined }[] {
    const registry = this.internals.registry;
    const changes = Object.entries(outcome?.changes ?? {})
      .map(([target, expr]) => ({ target, expr, plan: planWrite(this.internals, this.stores, target, entry, handEnv) }));
    const writes = changes.map((c) => ({ ...c, value: this.eval(c.expr, ctx) }));
    const landed: { target: string; plan: WritePlan; value: ScalarValue; prev: ScalarValue | undefined }[] = [];
    try {
      for (const w of writes) landed.push({ target: w.target, plan: w.plan, value: w.value, prev: landWrite(registry, w.plan, w.value) });
    } catch (e) {
      for (const l of [...landed].reverse()) undoWrite(registry, l.plan, l.prev);
      throw e;
    }
    return landed;
  }

  /** Start a played or discarded card's redraw. A finite redraw waits that
   *  many turns from `turn`. A "never" card is gone: from the world, for
   *  everyone, when it's shared, or from this flow when it isn't. A finite
   *  redraw stays per flow even on a shared card, because a cooldown is a
   *  turn of this flow's clock and there's no shared clock to compare it with. */
  private rest(entry: CardEntry, turn: number): void {
    const card = entry.card;
    if (card.redraw === "never") {
      if (cardIsShared(card, entry.deck.shared ?? false)) this.engine.markTaken(card.id);
      else this.cooldowns[card.id] = NEVER_AGAIN;
    } else if (typeof card.redraw === "number") {
      this.cooldowns[card.id] = turn + card.redraw;
    }
  }

  /** Take one copy of a card out of a hand, releasing its claim. */
  private takeFromHand(handId: string, cardId: string): void {
    const contents = this.boardContents.get(handId) ?? [];
    const at = contents.indexOf(cardId);
    this.boardContents.set(handId, [...contents.slice(0, at), ...contents.slice(at + 1)]);
  }

  /**
   * Take a card out of a hand without playing it: the player turned it down,
   * or the game wants the room. No outcome, no play in the log, no move of the
   * clock, no play count. It starts its redraw as a play would, so a
   * re-ranking deal doesn't hand it straight back. One copy leaves, for a card
   * the hand holds more than once.
   */
  discard(cardId: string, from: string): void {
    this.assertOpen();
    const { entry, ask } = this.resolveDealt(cardId, from);
    const turn = this.turnOf(entry.box.id);
    this.rest(entry, turn);
    this.takeFromHand(ask.hand!.id, entry.card.id);
    if (this.tracing) this.emit({ type: "discard", hand: effectiveGameId(ask.hand!), card: effectiveGameId(entry.card), turn }, turn);
  }

  /** Move one box's clock on, on THIS flow. */
  advanceTurns(boxRef: string, n = 1): void {
    this.assertOpen();
    const box = this.resolveBox(boxRef);
    const next = this.turnOf(box.id) + n;
    this.turnCounts.set(box.id, next);
    if (this.tracing) this.emit({ type: "turns", box: effectiveGameId(box), turn: next }, next);
  }

  // --- reading and writing state -----------------------------------------------

  /** Every box, in bundle order, with this flow's clock. */
  listBoxes(): BoxView[] {
    this.assertOpen();
    return this.internals.bundle.boxes.map((b) => ({
      id: b.id,
      gameId: effectiveGameId(b),
      ...(b.title !== undefined ? { title: b.title } : {}),
      turn: this.turnOf(b.id),
      ...(b.extensions !== undefined ? { extensions: b.extensions } : {}),   // read-only, as a dealt card's
    }));
  }

  /** THIS flow's bags with their address prefixes, for the state logger. The
   *  shared bags are the engine's `listBags`. A load rebuilds the flows, so
   *  list them again after one. */
  listBags(): BagMount[] {
    this.assertOpen();
    const mounts: BagMount[] = [{ prefix: "story", bag: this.stores.story }];
    for (const kind of OWNED_SCOPES) {
      for (const [id, bag] of this.stores[kind]) mounts.push({ prefix: addressOf(this.internals, kind, id), bag });
    }
    return mounts;
  }

  /** The flow's whole merged view as examiner rows, the same on every
   *  runtime: the host scopes through their resolvers, then for each scope the
   *  shared values and this flow's own, in bundle order. */
  listProperties(): PropertyRow[] {
    this.assertOpen();
    const out: PropertyRow[] = hostRows(this.internals);
    const add = (shared: StateBag | undefined, own: StateBag | undefined): void => {
      for (const bag of [shared, own]) {
        if (bag === undefined) continue;
        for (const row of bag.rows()) out.push(row);
      }
    };
    add(this.internals.shared.story, this.stores.story);
    for (const kind of OWNED_SCOPES) {
      const ids = new Set([...this.internals.shared[kind].keys(), ...this.stores[kind].keys()]);
      for (const id of ids) add(this.internals.shared[kind].get(id), this.stores[kind].get(id));
    }
    return out;
  }

  /** Read by path ("world.x", "story.gold", "value.docks.danger",
   *  "box.village.heat", "deck.wares.n", "hand.the-elder.zone") from the
   *  flow's merged view. The owner segment is the owner's gameId. Its
   *  internal id still resolves, with a `diagnostic` naming the address to
   *  move to; a later release refuses it. */
  getProperty(path: string): ScalarValue {
    this.assertOpen();
    const found = this.resolvePath(propertyPath(path));
    const value = found.kind === "host" ? found.host.resolver.get(found.name)
      : found.kind === "scope" ? this.internals.registry.get(found.token, found.name)
      : ownValue(found.own, found.name) ?? ownValue(found.shared, found.name);
    if (value === undefined) throw new StoryletError(`no property at "${path}"`);
    return value;
  }

  /** Write by path, as the game. A host write is silent (no subscriber
   *  feedback loop), shows on the bag's audit hook, and isn't refused by
   *  `writable: false`, which is the story's promise and not the game's. */
  setProperty(path: string, value: ScalarValue): void {
    this.assertOpen();
    const found = this.resolvePath(propertyPath(path));
    checkHostWrite(this.internals, path, value);
    if (found.kind === "host") {
      if (!found.host.set) throw new StoryletError(`@${found.host.spec.token} is read-only here: the host bound no write`);
      found.host.set(found.name, value, true);
      return;
    }
    if (found.kind === "scope") {
      this.internals.registry.set(found.token, found.name, value, { host: true });
      return;
    }
    const bag = ownValue(found.own, found.name) !== undefined ? found.own
      : ownValue(found.shared, found.name) !== undefined ? found.shared
      : undefined;
    if (bag === undefined) throw new StoryletError(`no property at "${path}"`);
    bag.set(found.name, value, { silent: true, reason: "host setProperty", host: true });
  }

  private resolvePath(path: string):
    | { kind: "host"; host: HostScopeState; name: string }
    | { kind: "scope"; token: string; name: string }
    | { kind: "bag"; own?: StateBag; shared?: StateBag; name: string } {
    const parts = path.split(".");
    const host = parts.length === 2 ? this.internals.hostScopes.get(parts[0]!) : undefined;
    if (host !== undefined) return { kind: "host", host, name: parts[1]! };
    if (parts.length === 2 && parts[0] !== "story" && this.internals.registry.has(parts[0]!)) {
      return { kind: "scope", token: parts[0]!, name: parts[1]! };
    }
    if (parts.length === 2 && parts[0] === "story") {
      return { kind: "bag", own: this.stores.story, shared: this.internals.shared.story, name: parts[1]! };
    }
    if (parts.length === 3 && isOwnedScope(parts[0])) {
      const kind: OwnedScope = parts[0];
      const [, segment, name] = parts as unknown as [string, string, string];
      const owner = ownerOrThrow(this.internals, kind, segment, name);
      if (owner.legacy && this.tracing) {
        this.emit({ type: "diagnostic", where: "property address", message: legacyAddressMessage(this.internals, kind, segment, name) });
      }
      const own = this.stores[kind].get(owner.id);
      const shared = this.internals.shared[kind].get(owner.id);
      if (own === undefined && shared === undefined) throw new StoryletError(`no ${kind} store "${segment}"`);
      return { kind: "bag", ...(own !== undefined ? { own } : {}), ...(shared !== undefined ? { shared } : {}), name };
    }
    throw new StoryletError(`bad property path "${path}"`);
  }

  // --- saving and restoring ------------------------------------------------------

  /**
   * This flow's DURABLE HALF, the player's pocket: every per-flow `durable`
   * property's value by its address, and every per-flow durable one-shot
   * this flow has spent, by card gameId. A later run opens the player's flow
   * with it, `openFlow(id, { durable })`; the shared half is
   * `engine.saveDurable()`.
   */
  saveDurable(): DurableSave {
    this.assertOpen();
    const { bundle, durable } = this.internals;
    return structuredClone({
      schema: DURABLE_SCHEMA,
      content: bundle.content,
      values: durableValues(this.stores, durable.flow),
      spent: durable.flowCards
        .filter((e) => this.cooldowns[e.card.id] === NEVER_AGAIN)
        .map((e) => effectiveGameId(e.card)).sort(),
    });
  }

  /** @internal - write a planned pocket into this freshly opened flow, whose
   *  bags hold their defaults. openFlow has already checked and planned it. */
  writeDurable(plan: DurablePlan): void {
    for (const [prop, value] of plan.values) putDurable(durableBag(this.stores, prop), prop.decl.name, value);
    for (const cardId of plan.cards) this.cooldowns[cardId] = NEVER_AGAIN;
  }

  /** @internal - this flow's blob: inside the engine's envelope without its
   *  properties (the registry has them), or whole when `saveFlow` parks it.
   *  Keyed by gameId: the turns by box, the cooldowns by card, and the board
   *  by hand with its cards in the order the flow holds them. */
  snapshot(withProps: boolean): FlowSave {
    const internals = this.internals;
    const boxKey = (id: string): string => {
      const box = internals.boxesById.get(id);
      return box !== undefined ? effectiveGameId(box) : id;
    };
    const handKey = (id: string): string => {
      const found = internals.handsById.get(id);
      return found !== undefined ? effectiveGameId(found.hand) : id;
    };
    return {
      ...(withProps ? { props: partitionValues(this.stores) } : {}),
      turns: Object.fromEntries([...this.turnCounts].map(([id, turn]) => [boxKey(id), turn])),
      prng: this.prng.state(),
      cooldowns: Object.fromEntries(Object.entries(this.cooldowns).map(([id, turn]) => [cardKey(internals, id), turn])),
      board: Object.fromEntries([...this.boardContents].map(([id, cards]) => [handKey(id), cards.map((c) => cardKey(internals, c))])),
      playLog: this.playLog,
    };
  }

  /** @internal - restore a freshly opened flow from a blob the engine has
   *  already cleaned (loadGame, and openFlow's `restore`). A key whose entity
   *  has gone is dropped, and a new declaration keeps its default. It skips
   *  the checks a restore through `openFlow` makes, which is why a host
   *  resumes a flow through `openFlow` and never through this. */
  restore(saved: FlowSave): void {
    if (saved.props !== undefined) loadPartition(this.stores, saved.props);
    this.turnCounts = new Map(this.internals.bundle.boxes.map((b) => [b.id, 0]));
    for (const [boxId, turn] of Object.entries(saved.turns ?? {})) {
      if (this.turnCounts.has(boxId)) this.turnCounts.set(boxId, turn);
    }
    this.prng = makePrng(saved.prng);
    this.cooldowns = saved.cooldowns ?? {};
    this.playLog = saved.playLog ?? [];
    this.history.rebuild(this.playLog);
    this.boardContents = new Map(Object.entries(saved.board ?? {})
      .filter(([handId]) => this.internals.handsById.has(handId))
      .map(([handId, ids]) => [handId, ids.filter((id) => this.internals.cardsById.has(id))]));
    for (const handId of this.internals.handsById.keys()) {
      if (!this.boardContents.has(handId)) this.boardContents.set(handId, []);
    }
  }
}
