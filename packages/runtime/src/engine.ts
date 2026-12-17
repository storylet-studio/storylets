// The Engine: the world and flow manager. It owns the compiled bundle and every lookup built from it, the
// shared half of every property, the host scopes, and the set of named flows. All play happens on a Flow; the
// engine opens and closes flows, holds what flows share (spent one-shots and the run's log), saves and loads
// the game, and swaps in an edited bundle. docs/architecture.md describes how the pieces fit together.

import type { ScalarValue } from "@wildwinter/expr";
import { ScopeRegistry, defaultFor } from "@wildwinter/scoperegistry";
import type { PropertyBag as StateBag, PropertyRow, ScopeDeclaration } from "@wildwinter/scoperegistry";
import { SAVE_SCHEMA, effectiveGameId } from "@storylet-studio/model";
import type { Bundle, BundleContent, FlowSave, LoadReport, SaveEnvelope, SaveEnvelopeV1 } from "@storylet-studio/model";
import { addressOf, emptyOwnerIndexes, legacyAddressMessage, ownerOrThrow } from "./addresses.js";
import { buildLadders, indexBundle } from "./bundle-index.js";
import { assertDurable, durableBag, durableProps, durableValues, planDurable, putDurable } from "./durable.js";
import type { DurablePlan } from "./durable.js";
import { Flow } from "./flow.js";
import { optionProblems, refuseUnreadableBundle, refuseUnreadableSave } from "./inputs.js";
import type { HostScopeState, Internals } from "./internals.js";
import { flowPrefix } from "./keys.js";
import type { Sections } from "./keys.js";
import { emptyDraft, finishReport, sortEvictions } from "./load-report.js";
import type { ReportDraft } from "./load-report.js";
import {
  OWNED_SCOPES, buildDeclSet, buildPartition, checkHostWrite, flowHalf, isOwnedScope, ownValue, propertyPath, sharedHalf,
} from "./properties.js";
import { cardKey, planFlowRestore, planLoad } from "./save-state.js";
import { cachedRegistryView, hostRows, mountSharedScopes, selfBackedDecls } from "./scopes.js";
import type { SetupProblem, SharedMount } from "./scopes.js";
import { DURABLE_SCHEMA, StoryletError } from "./types.js";
import type {
  BagMount, DurableSave, EngineLogEntry, EngineOptions, EngineTraceHandler, OpenFlowOptions,
} from "./types.js";

export class Engine {
  private readonly internals: Internals;
  private readonly seed: number;
  private readonly onReplacedFlow: EngineOptions["onReplacedFlow"];
  private readonly flowsById = new Map<string, Flow>();
  private readonly engineTraceHandlers = new Set<EngineTraceHandler>();
  /** The options this engine was built with: a hot swap builds its replacement from them. */
  private readonly creationOptions: EngineOptions;
  /** How to register each shared scope again, in registration order: a failed
   *  hot swap puts this engine back exactly as it was. */
  private readonly sharedMounts: SharedMount[] = [];
  /** The shared one-shots that have been played, by card id: out of the world
   *  for every flow. The claims ledger is worked out from the live boards and
   *  needs no storage; this is kept, and rides the save's shared half. */
  private readonly spent = new Set<string>();
  /** Every flow's events in one ordered stream, each tagged with its flow
   *  (opt in with the `log` option). A flow's own log can't show what another
   *  flow did to shared state, so a run is read here. */
  private engineLog: EngineLogEntry[] = [];
  private engineSeq = 0;

  constructor(bundle: Bundle, opts: EngineOptions = {}) {
    // First, before anything is indexed or registered, so a refusal leaves
    // the game's registry untouched.
    refuseUnreadableBundle(bundle);
    this.creationOptions = opts;
    this.seed = opts.seed ?? 0;
    this.onReplacedFlow = opts.onReplacedFlow;
    const setup = optionProblems(opts);
    const internals = this.makeInternals(bundle, opts);
    this.internals = internals;
    indexBundle(internals);
    buildLadders(internals);
    internals.flowDecls = buildDeclSet(internals, flowHalf);
    internals.sharedDecls = buildDeclSet(internals, sharedHalf);
    internals.durable.shared = durableProps(internals, internals.sharedDecls);
    internals.durable.flow = durableProps(internals, internals.flowDecls);
    internals.shared = buildPartition(internals, internals.sharedDecls);
    mountSharedScopes(internals, opts.hostScopes ?? {}, setup, this.sharedMounts);
    // The shared bags claimed values the game may have loaded first.
    internals.reportRefits();
    // Last, so the game's handler and the log hear from an engine that's
    // ready to be asked.
    for (const s of setup) this.reportSetup(s);
  }

  /** The Internals, empty but for what the options decide: the registry, the
   *  log's cap, and the seams that report to the game. */
  private makeInternals(bundle: Bundle, opts: EngineOptions): Internals {
    const registry = opts.registry ?? new ScopeRegistry();
    return {
      bundle,
      ...(opts.log ? { logCap: typeof opts.log === "object" ? (opts.log.cap ?? 1000) : 1000 } : {}),
      cardsById: new Map(), cardsByGameId: new Map(),
      boxesByGameId: new Map(), boxesById: new Map(),
      handsById: new Map(), handsByGameId: new Map(),
      owners: emptyOwnerIndexes(),
      templatesById: new Map(), groupsById: new Map(),
      requiredGroups: new Set(),
      nodeCache: new WeakMap(),
      ladders: { host: new Map(), story: new Map(), box: new Map(), deck: new Map(), value: new Map(), hand: new Map() },
      hasQualities: false,
      hasShared: false,
      flowDecls: { story: [], box: new Map(), deck: new Map(), hand: new Map(), value: new Map() },
      sharedDecls: { story: [], box: new Map(), deck: new Map(), hand: new Map(), value: new Map() },
      durable: { shared: [], flow: [], sharedCards: [], flowCards: [] },
      shared: undefined as unknown as Internals["shared"],
      registry,
      onError: opts.onError ?? ((e) => console.warn(e.kind === "setup" ? `Storylet Engine: ${e.message}`
        : `Storylet Engine: the condition on ${e.node} in flow '${e.flow}' failed, counted as false: ${e.message}`)),
      ownsRegistry: opts.registry === undefined,
      reportRefits: () => this.reportRefits(opts.onRefit),
      registryView: cachedRegistryView(registry),
      hostScopes: new Map(),
      hostResolvers: {},
      emitEngine: (flow, event, turn) => {
        if (this.internals.logCap !== undefined) {
          this.engineLog.push({ ...event, flow, seq: this.engineSeq++, ...(turn !== undefined ? { turn } : {}) });
          if (this.engineLog.length > this.internals.logCap) {
            this.engineLog.splice(0, this.engineLog.length - this.internals.logCap);
          }
        }
        // From a copy: a handler that subscribes or unsubscribes during an
        // event changes who hears the NEXT one, never this one.
        for (const h of [...this.engineTraceHandlers]) h(flow, event);
      },
      engineTracing: () => this.engineTraceHandlers.size > 0,
    };
  }

  /** Take this engine's share of the registry's refits (its own keys, and the
   *  host scopes it self-backs) and tell the game. */
  private reportRefits(onRefit: EngineOptions["onRefit"]): void {
    const misfits = this.internals.registry.takeMisfits((scope) => scope === "story" || scope.startsWith("storylets/")
      || this.internals.hostScopes.get(scope)?.selfBacked === true);
    if (misfits.length === 0) return;
    if (onRefit !== undefined) onRefit(misfits);
    else for (const m of misfits) console.warn(`Storylet Engine: the save's ${m.scope}.${m.name} was ${JSON.stringify(m.value)}, which no longer fits its declaration; it is back at its default`);
  }

  /** Report a set-up problem, which belongs to no flow: to the game's
   *  onError, and to the log. */
  private reportSetup(problem: SetupProblem): void {
    this.internals.onError({ flow: "", kind: "setup", node: problem.node, message: problem.message });
    if (this.internals.logCap !== undefined || this.internals.engineTracing()) {
      this.internals.emitEngine("", { type: "diagnostic", where: "setup", message: problem.message });
    }
  }

  /** Every shared bag back to its declared defaults, in place, so the
   *  registry keeps them registered. The self-backed host scopes too. */
  private reseedShared(): void {
    const { shared, sharedDecls, registry } = this.internals;
    shared.story.reseed(sharedDecls.story as unknown as ScopeDeclaration[]);
    for (const kind of OWNED_SCOPES) {
      for (const [id, bag] of shared[kind]) bag.reseed((sharedDecls[kind].get(id) ?? []) as unknown as ScopeDeclaration[]);
    }
    for (const host of this.internals.hostScopes.values()) {
      if (host.selfBacked) registry.reseedOwned(host.spec.token, selfBackedDecls(host.spec));
    }
  }

  /** The registry this engine's bags live in: the game's (the object the
   *  `registry` option passed in), or the one the engine made because it was
   *  given none. The same object for the engine's life. */
  get registry(): ScopeRegistry {
    return this.internals.registry;
  }

  // --- flows: the same surface as Patterplay's ---------------------------------

  /** Open (or REPLACE) the named flow. Opening a name that's open closes the
   *  old flow first, so re-opening a name resets that name's whole per-flow
   *  state; shared state is untouched. There's no default flow: "main" is a
   *  convention, not an engine rule. */
  openFlow(id: string, opts: OpenFlowOptions = {}): Flow {
    return this.open(id, opts, false);
  }

  /** openFlow, and a load's rebuild. `claim` says the new flow's bags take
   *  the values the registry holds for them (a load); a fresh open is a reset
   *  of that name, so anything waiting for it is discarded first. */
  private open(id: string, opts: OpenFlowOptions, claim: boolean): Flow {
    if (opts.durable !== undefined && opts.restore !== undefined) {
      throw new StoryletError(`openFlow "${id}": restore and durable cannot be given together; a restore already carries the flow's durable state`);
    }
    // A pocket is checked and planned before the name is touched, so a
    // refusal leaves the flow already open as it was.
    const pocket = opts.durable !== undefined ? this.planPocket(id, opts.durable) : undefined;
    this.assertExternalScopes();
    // The world's claims WITHOUT this name, taken before the replace: a resume
    // competes with the other flows, never with the flow it's replacing.
    const otherClaims = opts.restore !== undefined ? this.sharedClaims(id) : undefined;
    this.retire(id);
    if (!claim) this.internals.registry.discardParked(flowPrefix(id));
    const flow = new Flow(this, this.internals, id, opts.seed ?? this.seed);
    this.flowsById.set(id, flow);
    const content = this.internals.bundle.content;
    if (opts.restore !== undefined) {
      const draft = emptyDraft();
      // Cloned: a caller may resume two flows from one blob, and an aliased
      // play log would then grow in both.
      flow.restore(planFlowRestore(this.internals, id, structuredClone(opts.restore), otherClaims, draft));
      opts.onRestoreReport?.(finishReport(content, content, [id], draft));
    }
    if (pocket !== undefined) {
      flow.writeDurable(pocket.plan);
      opts.onRestoreReport?.(finishReport(content, pocket.content, [id], pocket.draft));
    }
    return flow;
  }

  private planPocket(id: string, save: DurableSave): { plan: DurablePlan; draft: ReportDraft; content: BundleContent } {
    assertDurable(this.internals, save);
    const draft = emptyDraft();
    const { flow: props, flowCards } = this.internals.durable;
    return { plan: planDurable(this.internals, props, flowCards, save, id, draft), draft, content: save.content };
  }

  /** Close the open flow of this name, if there is one, keeping its place in
   *  the order. `flows()` lists, and `saveGame` writes, flows in that order,
   *  and every runtime keeps a replaced name where it was, so the same run
   *  saves the same bytes everywhere. (The registry can't keep a key's place,
   *  so `saveGame` puts its section in flow order itself: `registrySection`.) */
  private retire(id: string): void {
    const existing = this.flowsById.get(id);
    if (!existing) return;
    // Said BEFORE the old flow goes inert, while its board can still be read.
    const dealt = existing.heldCardIds().length;
    if (dealt > 0) this.onReplacedFlow?.(id, dealt);
    existing.markClosed();
  }

  getFlow(id: string): Flow | undefined {
    return this.flowsById.get(id);
  }

  /** Every live flow, in open order. */
  flows(): Flow[] {
    return [...this.flowsById.values()];
  }

  /** Close the named flow: its handle goes INERT, and every verb on it
   *  throws, so a dropped but still held handle can never write shared state.
   *  An unknown id is quietly ignored, like closing a closed door. */
  closeFlow(id: string): void {
    const flow = this.flowsById.get(id);
    if (!flow) return;
    this.flowsById.delete(id);
    flow.markClosed();
  }

  /** @internal - Flow.close() comes here, so both ways of closing agree. */
  dropFlow(id: string, flow: Flow): void {
    if (this.flowsById.get(id) === flow) this.flowsById.delete(id);
  }

  /** Close every flow and reseed the shared state to its defaults, the
   *  self-backed host scopes included (a bound one is the game's). */
  reset(): void {
    this.dropRun(false);
    this.reseedShared();
    // Values loaded for bags nobody has claimed yet are the old run's too, so
    // a flow opened after the reset mustn't pick them up. Other engines' stay.
    this.internals.registry.discardParked("storylets/");
  }

  /** End the run: clear the log, close every flow, and forget spent cards.
   *  Each flow's bags leave the registry; `keepFlows` names the flows whose
   *  values are kept there for the flow that replaces them (a load into the
   *  game's registry). The log isn't saved, so a new run starts it empty. */
  private dropRun(keepFlows: Set<string> | false): void {
    this.engineLog = [];
    for (const [id, flow] of this.flowsById) {
      flow.releaseBags(keepFlows !== false && keepFlows.has(id));
      flow.markClosed();
    }
    this.flowsById.clear();
    this.spent.clear();
  }

  // --- what flows share ----------------------------------------------------------

  /** @internal */
  isTaken(cardId: string): boolean {
    return this.spent.has(cardId);
  }

  /** @internal - take a shared one-shot out of the world, as its play does.
   *  Keyed by internal id. A host carries spends across a run with
   *  `saveDurable` and `loadDurable`, which speak gameIds. */
  markTaken(cardId: string): void {
    this.spent.add(cardId);
  }

  /** @internal - the shared claims across every LIVE flow, card id ->
   *  holding hands. Worked out from the boards, so closing or replacing a
   *  flow releases what it held. `except` leaves one flow out: what the REST
   *  of the world holds, which is what a resume under that name competes with. */
  sharedClaims(except?: string): Map<string, number> {
    const counts = new Map<string, number>();
    for (const [flowId, flow] of this.flowsById) {
      if (flowId === except) continue;
      for (const cardId of flow.heldCardIds()) counts.set(cardId, (counts.get(cardId) ?? 0) + 1);
    }
    return counts;
  }

  log(): readonly EngineLogEntry[] {
    return this.engineLog;
  }

  clearLog(): void {
    this.engineLog = [];
  }

  /** Every flow's trace in one stream, each event tagged with its flow id. A
   *  handler subscribed twice is registered once. */
  subscribeTrace(handler: EngineTraceHandler): () => void {
    this.engineTraceHandlers.add(handler);
    return () => { this.engineTraceHandlers.delete(handler); };
  }

  // --- shared state ------------------------------------------------------------

  /**
   * Read shared state by path: "world.x", "story.gold" (when shared),
   * "box.village.heat" (when shared). The owner segment is the owner's gameId.
   * A path that's per flow throws, naming the fix, since answering with one
   * flow's copy would be quietly wrong. Patterplay's engine does the same.
   */
  getProperty(path: string): ScalarValue {
    const found = this.resolveShared(propertyPath(path));
    const value = found.kind === "host" ? found.host.resolver.get(found.name)
      : found.kind === "scope" ? this.internals.registry.get(found.token, found.name)
      : found.bag.get(found.name);
    if (value === undefined) throw new StoryletError(`no property at "${path}"`);
    return value;
  }

  /** Write shared state by path, as the game. A host write is silent (no
   *  subscriber feedback loop), shows on the bag's audit hook, and isn't
   *  refused by `writable: false`, which is the story's promise about its
   *  own outcomes, not the game's. */
  setProperty(path: string, value: ScalarValue): void {
    const found = this.resolveShared(propertyPath(path));
    checkHostWrite(this.internals, path, value);
    if (found.kind === "host") {
      if (!found.host.set) {
        throw new StoryletError(`@${found.host.spec.token} is read-only here: the host bound no write`);
      }
      found.host.set(found.name, value, true);
      return;
    }
    if (found.kind === "scope") {
      this.internals.registry.set(found.token, found.name, value, { host: true });
      return;
    }
    found.bag.set(found.name, value, { silent: true, reason: "host setProperty", host: true });
  }

  private resolveShared(path: string):
    | { kind: "host"; host: HostScopeState; name: string }
    | { kind: "scope"; token: string; name: string }
    | { kind: "bag"; bag: StateBag; name: string } {
    const parts = path.split(".");
    const perFlow = (): never => {
      throw new StoryletError(`"${path}" is per-flow state - read it on a Flow, not the Engine`);
    };
    const host = parts.length === 2 ? this.internals.hostScopes.get(parts[0]!) : undefined;
    if (host !== undefined) return { kind: "host", host, name: parts[1]! };
    // Another engine's game-wide scope (`patter.gold`): every engine reads every scope.
    if (parts.length === 2 && parts[0] !== "story" && this.internals.registry.has(parts[0]!)) {
      return { kind: "scope", token: parts[0]!, name: parts[1]! };
    }
    if (parts.length === 2 && parts[0] === "story") {
      const name = parts[1]!;
      if (ownValue(this.internals.shared.story, name) !== undefined) return { kind: "bag", bag: this.internals.shared.story, name };
      if (this.internals.flowDecls.story.some((d) => d.name === name)) perFlow();
      throw new StoryletError(`no property at "${path}"`);
    }
    if (parts.length === 3 && isOwnedScope(parts[0])) {
      const kind = parts[0];
      const [, segment, name] = parts as unknown as [string, string, string];
      const owner = ownerOrThrow(this.internals, kind, segment, name);
      if (owner.legacy) this.diagnose(legacyAddressMessage(this.internals, kind, segment, name));
      const id = owner.id;
      const bag = this.internals.shared[kind].get(id);
      if (bag !== undefined && ownValue(bag, name) !== undefined) return { kind: "bag", bag, name };
      if (this.internals.flowDecls[kind].get(id)?.some((d) => d.name === name)) perFlow();
      if (bag === undefined && !this.internals.flowDecls[kind].has(id)) throw new StoryletError(`no ${kind} store "${segment}"`);
      throw new StoryletError(`no property at "${path}"`);
    }
    throw new StoryletError(`bad property path "${path}"`);
  }

  /** The engine's surface has no flow, so its diagnostic carries the empty
   *  flow id, as a load report's shared half carries none. It goes to the log
   *  and the engine's subscribers, and fires only on a legacy address. */
  private diagnose(message: string): void {
    this.internals.emitEngine("", { type: "diagnostic", where: "property address", message });
  }

  /** Content that names another engine's scope (`@patter.visits`) runs only
   *  where that engine is on this registry: without it every read would
   *  answer false and every write fail. So the flow is refused as it opens,
   *  before anything changes; by then a game has built all its engines. The
   *  same message on every runtime. */
  private assertExternalScopes(): void {
    for (const token of this.internals.bundle.externalScopes ?? []) {
      if (!this.internals.registry.has(token)) {
        throw new StoryletError(`this content names @${token}, which no engine on this registry registered: `
          + `give every engine the game's one registry`);
      }
    }
  }

  /** The shared state as examiner rows: the host scopes (read through their
   *  resolvers), then the shared bags. Each flow lists its own. */
  listProperties(): PropertyRow[] {
    const out: PropertyRow[] = hostRows(this.internals);
    for (const bag of this.sharedBags()) for (const row of bag.rows()) out.push(row);
    return out;
  }

  /** The SHARED bags with their address prefixes, for the state logger. The
   *  game mounts a host scope's bag itself. */
  listBags(): BagMount[] {
    const mounts: BagMount[] = [{ prefix: "story", bag: this.internals.shared.story }];
    for (const kind of OWNED_SCOPES) {
      for (const [id, bag] of this.internals.shared[kind]) mounts.push({ prefix: addressOf(this.internals, kind, id), bag });
    }
    return mounts;
  }

  private sharedBags(): StateBag[] {
    return [this.internals.shared.story, ...OWNED_SCOPES.flatMap((kind) => [...this.internals.shared[kind].values()])];
  }

  // --- saving, loading and live refresh --------------------------------------------

  /**
   * Live bundle refresh: rebuild on an edited bundle with the whole run carried
   * over, and return the replacement with the report its load produced.
   *
   * Standalone, that's a save and a load into a new engine, and this one is
   * left untouched (discard it). With the game's registry the two can't both
   * hold the same keys, so this engine is spent afterwards: it carries its own
   * values into the snapshot, steps out of the registry, and the replacement
   * loads them the way a standalone save loads, so the report covers the
   * properties the edit dropped, defaulted or retyped. Values the game loaded
   * that were still waiting for one of this engine's flows carry across as they
   * were, and nothing belonging to any other engine is touched. A bundle for
   * another project is refused before anything moves; if the rebuild fails for
   * any other reason, this engine takes its registrations back and is left
   * exactly as it was.
   */
  hotSwap(bundle: Bundle, opts: EngineOptions = {}): { engine: Engine; report: LoadReport } {
    if (bundle.content.project !== this.internals.bundle.content.project) {
      throw new StoryletError(`hotSwap: the bundle is for project "${bundle.content.project}", this engine runs "${this.internals.bundle.content.project}"`);
    }
    const options: EngineOptions = { ...this.creationOptions, ...opts };
    const snapshot = this.saveGame();
    const reg = this.internals.registry;
    if (this.internals.ownsRegistry) {
      const next = new Engine(bundle, { ...options, registry: undefined });
      return { engine: next, report: next.loadGame(snapshot) };
    }
    // This engine's own values, registered or still waiting for a flow.
    const mine: Record<string, Record<string, ScalarValue>> = {};
    for (const [key, values] of Object.entries(reg.save())) {
      if (key === "story" || key.startsWith("storylets/")) mine[key] = values;
    }
    const registeredKeys = new Set([
      ...this.sharedMounts.map((m) => m.key),
      ...[...this.flowsById.values()].flatMap((f) => f.registeredKeys()),
    ]);
    const waiting = Object.fromEntries(Object.entries(mine).filter(([key]) => !registeredKeys.has(key)));
    // Step out of the registry. The bags keep their values, so stepping back in is exact.
    for (const { key } of this.sharedMounts) if (reg.has(key)) reg.remove(key);
    for (const flow of this.flowsById.values()) flow.releaseBags(false);
    let next: Engine | undefined;
    try {
      next = new Engine(bundle, { ...options, registry: reg });
      const report = next.loadGame({ ...snapshot, registry: mine });
      // Values that were waiting for a flow wait on, for the replacement's flow of that name.
      const stillWaiting = Object.fromEntries(Object.entries(waiting).filter(([key]) => !reg.has(key)));
      if (Object.keys(stillWaiting).length > 0) reg.load(stillWaiting, { keepParked: true });
      this.dropRun(false);
      return { engine: next, report };
    } catch (e) {
      this.takeBack(next, mine);
      throw e;
    }
  }

  /** Put this engine back in the registry after a failed hot swap. The
   *  replacement's registrations go; a constructor that failed part way parked
   *  what it had claimed, so this engine's keys are cleared of anything
   *  waiting, registered again, and its own values laid back over them (the
   *  waiting ones parked again). */
  private takeBack(failed: Engine | undefined, mine: Record<string, Record<string, ScalarValue>>): void {
    const reg = this.internals.registry;
    failed?.dropRun(false);
    for (const { key } of failed?.sharedMounts ?? []) if (reg.has(key)) reg.remove(key);
    reg.discardParked("storylets/");
    for (const { mount } of this.sharedMounts) mount();
    for (const flow of this.flowsById.values()) flow.mountBags();
    // `story` may have claimed what the failed replacement parked there, so
    // it goes back to its declarations, then this engine's own values over it.
    this.reseedShared();
    reg.load(mine, { keepParked: true });
  }

  /** The whole engine's NON-property state in one envelope: the spent cards
   *  once, then every live flow (board, clocks, cooldowns, generator, play
   *  log) keyed by its id. Property values are the registry's: a standalone
   *  engine carries them here under `registry`, self-backed host scopes
   *  included; a game that passed a registry saves it once itself, beside
   *  each engine's envelope. */
  saveGame(): SaveEnvelope {
    return structuredClone({
      schema: SAVE_SCHEMA,
      content: this.internals.bundle.content,
      ...(this.internals.ownsRegistry ? { registry: this.registrySection() } : {}),
      shared: { spent: [...this.spent].map((id) => cardKey(this.internals, id)).sort() },
      flows: Object.fromEntries([...this.flowsById].map(([id, flow]) => [id, flow.snapshot(false)])),
    });
  }

  /**
   * The registry's values in the order a load rebuilds them, so a save loaded
   * and saved again is byte for byte the same: the engine-wide keys as the
   * constructor registered them, then each flow's keys in the order the save
   * lists the flows, then anything else the registry holds (values still
   * waiting for a key). The registry itself lists keys in registration order,
   * and a replaced flow registers its keys again at the END, so its order
   * can't be used as it is. A load reads keys by their shape, not their order,
   * so this only matters for the bytes.
   *
   * "The order the save lists the flows" is JavaScript object order, which
   * isn't always `flows()` order: a flow id that looks like an integer ("7")
   * comes first in any object, and a load reopens the flows in the order the
   * parsed save gives them.
   */
  private registrySection(): Sections {
    const all = this.internals.registry.save() as Sections;
    const out: Sections = {};
    const take = (key: string): void => {
      if (Object.prototype.hasOwnProperty.call(all, key) && !Object.prototype.hasOwnProperty.call(out, key)) out[key] = all[key]!;
    };
    for (const { key } of this.sharedMounts) take(key);
    for (const flow of Object.values(Object.fromEntries(this.flowsById))) for (const key of flow.registeredKeys()) take(key);
    for (const key of Object.keys(all)) take(key);
    return out;
  }

  /** ONE flow's blob, to park a visitor who's walking away: the shape the
   *  envelope carries per flow, and the shape `openFlow`'s `restore` takes
   *  back. Saving the whole envelope to park one of four hundred players
   *  would be wrong in cost and in meaning. Throws for a name that isn't
   *  open, since a closed flow has nothing left to save. */
  saveFlow(id: string): FlowSave {
    const flow = this.flowsById.get(id);
    if (!flow) throw new StoryletError(`unknown flow "${id}"`);
    // Whole, properties included: a parked flow's bags leave the registry
    // when it closes, so its values have to travel with it.
    return structuredClone(flow.snapshot(true));
  }

  /**
   * The engine's DURABLE HALF, the installation's memory: every shared
   * `durable` property's value by its address, and every shared durable
   * one-shot that's been spent, by card gameId. A new run starts from it with
   * `loadDurable`; a flow's own half is `flow.saveDurable()`.
   */
  saveDurable(): DurableSave {
    const { bundle, shared, durable } = this.internals;
    return structuredClone({
      schema: DURABLE_SCHEMA,
      content: bundle.content,
      values: durableValues(shared, durable.shared),
      spent: durable.sharedCards.filter((e) => this.spent.has(e.card.id)).map((e) => effectiveGameId(e.card)).sort(),
    });
  }

  /**
   * Write the engine's durable half into this engine, a fresh one at the top
   * of a new run. Every shared durable property takes the memory's value, or
   * its default where the memory carries none that fits, and every spend the
   * memory lists is taken out of the world. Nothing else is touched: no
   * run-scoped value, no flow, no spend the memory doesn't name.
   *
   * Returns the report `loadGame` would give, for this half: an address this
   * build doesn't declare durable and shared is dropped, a value its
   * declaration no longer takes is retyped, a durable declaration the memory
   * lacks is defaulted, and a spend for a card that's no longer a shared
   * durable one-shot is a dropped spent card. Another project's memory, or an
   * unknown schema, is refused before anything moves.
   */
  loadDurable(memory: DurableSave): LoadReport {
    const internals = this.internals;
    assertDurable(internals, memory);
    const draft = emptyDraft();
    const plan = planDurable(internals, internals.durable.shared, internals.durable.sharedCards, memory, undefined, draft);
    for (const prop of internals.durable.shared) {
      const value = plan.values.has(prop)
        ? plan.values.get(prop)!
        : defaultFor(prop.decl as unknown as ScopeDeclaration);
      putDurable(durableBag(internals.shared, prop), prop.decl.name, value);
    }
    for (const cardId of plan.cards) this.spent.add(cardId);
    return finishReport(internals.bundle.content, memory.content, [], draft);
  }

  /** What `loadGame(envelope)` would do that isn't a plain restore, without
   *  doing any of it: nothing on this engine moves. A project mismatch is
   *  refused here exactly as `loadGame` refuses it, the one thing neither
   *  call will tolerate. */
  previewLoad(envelope: SaveEnvelope | SaveEnvelopeV1): LoadReport {
    refuseUnreadableSave(envelope);
    this.assertSameProject(envelope);
    const plan = planLoad(this.internals, envelope);
    if (plan.sections === undefined) return plan.report;
    // Held cards are checked against the values the envelope carries, which
    // only a load puts in place, so the load runs on a scratch engine with its
    // own registry, and this one is left as it was.
    const { seed, hostScopes } = this.creationOptions;
    const scratch = new Engine(this.internals.bundle, {
      ...(seed !== undefined ? { seed } : {}), ...(hostScopes !== undefined ? { hostScopes } : {}), onError: () => {},
    });
    try {
      return scratch.loadGame(envelope);
    } catch {
      return plan.report;
    }
  }

  /** What `openFlow(id, { restore: saved })` would do to a flow of that name,
   *  without doing it: the same report shape, since a visit parked under one
   *  build and resumed under the next raises the same questions. */
  previewFlowRestore(id: string, saved: FlowSave): LoadReport {
    const draft = emptyDraft();
    planFlowRestore(this.internals, id, saved, this.sharedClaims(id), draft);
    const content = this.internals.bundle.content;
    return finishReport(content, content, [id], draft);
  }

  /**
   * Restore: shared state once, then every flow REBUILT from its blob. Handles
   * held from before the load are closed and inert; take fresh ones from
   * `getFlow()` or `flows()`.
   *
   * Property values come from the registry. An envelope that carries them (a
   * standalone engine's, or a version 1 envelope) has them checked, cleaned and
   * moved into the registry here, over fresh defaults. Otherwise the game loads
   * its registry itself, before or after this call: each flow's bags are handed
   * back to the registry with their values, and the restored flows claim them.
   * The report then covers only what this envelope holds, and the registry's
   * own load rule applies to the values.
   *
   * Returns the report `previewLoad` would have given: a load forgives drift,
   * which would hide what it cost, so the cost comes back whether or not
   * anybody looked first.
   */
  loadGame(envelope: SaveEnvelope | SaveEnvelopeV1): LoadReport {
    try {
      return this.loadGameInto(envelope);
    } finally {
      // The game's own refitting load of its registry lands before this one.
      this.internals.reportRefits();
    }
  }

  private loadGameInto(envelope: SaveEnvelope | SaveEnvelopeV1): LoadReport {
    refuseUnreadableSave(envelope);
    this.assertSameProject(envelope);
    this.assertExternalScopes();
    const plan = planLoad(this.internals, structuredClone(envelope));
    const reg = this.internals.registry;
    if (plan.sections !== undefined) {
      // The envelope carries the values: every bag of this engine back to its
      // defaults, then the cleaned values over them. The engine's own registry
      // takes the save whole. A game's registry may hold values it loaded for
      // other engines, still waiting, so those are added to, never replaced.
      this.reset();
      if (this.internals.ownsRegistry) reg.load(plan.sections);
      else reg.load(plan.sections, { keepParked: true });
    } else {
      this.dropRun(new Set(plan.flows.map(([id]) => id)));
    }
    for (const id of plan.spent) this.spent.add(id);
    for (const [id, clean] of plan.flows) this.open(id, {}, true).restore(clean);
    if (plan.sections === undefined) return plan.report;
    // With the values in place, every held card is checked as a deal checks
    // it, and what no longer qualifies goes, in the report. A game that loads
    // its own registry has no values here yet, and its next deal does the same.
    const dropped = plan.flows.flatMap(([id]) =>
      (this.flowsById.get(id)?.dropUnqualified() ?? []).map((e) => ({ flow: id, ...e })));
    if (dropped.length === 0) return plan.report;
    return { ...plan.report, exact: false, evicted: sortEvictions([...plan.report.evicted, ...dropped]) };
  }

  private assertSameProject(envelope: SaveEnvelope | SaveEnvelopeV1): void {
    if (envelope.content.project !== this.internals.bundle.content.project) {
      throw new StoryletError(`save is for project "${envelope.content.project}", bundle is "${this.internals.bundle.content.project}"`);
    }
  }
}
