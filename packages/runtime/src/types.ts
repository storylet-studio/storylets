// The runtime's public types: the engine's options, what a deal, a peek and a play hand back, a durable half,
// and the trace and log events.

import type { ScalarValue, ScopeResolver } from "@wildwinter/expr";
import type { LoadMisfit, PropertyBag as StateBag, ScopeRegistry } from "@wildwinter/scoperegistry";
import type { BundleContent, FlowSave, LoadReport, NodeExtensions } from "@storylet-studio/model";

/**
 * The error the engine throws when it refuses something itself: an unknown
 * box, hand, card or flow, a closed flow, a gated-shut outcome, a write it
 * won't make, or a bundle or save it can't read. A host can tell these apart
 * from a fault in its own code with `instanceof StoryletError`. Errors the
 * shared property kernel raises reach the host as they are.
 */
export class StoryletError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoryletError";
  }
}

export interface EngineOptions {
  /** The default seed for each flow's random number generator; `openFlow`
   *  can give a flow its own. The same seed deals the same way on every
   *  runtime. Default 0. */
  seed?: number;
  /** Keep each flow's event log, and the engine's, for tools to read: every
   *  trace event with a sequence number and, where the event happens in a box,
   *  that box's turn. `true` keeps the last 1000 entries, and `{ cap }` sets
   *  the number. Off by default. `subscribeTrace` hears the same events
   *  without keeping any. */
  log?: boolean | { cap?: number };
  /**
   * The host scopes the game binds, by token: for each, a resolver over
   * values the game owns and the story reads (and, where `set` is offered,
   * writes), such as `{ world: { get, set } }` for `@world.*`. A declared
   * scope left unbound is self-backed from its defaults, as a property the
   * registry stores and saves. Engine-level, shared by all flows, never
   * saved: the game keeps these values. A game running several engines
   * registers its scopes in its registry itself instead, and binds none
   * here. Tokens are case-sensitive: a token the bundle doesn't declare is
   * reported (`setup`), naming the declared spelling when only the case
   * differs. The same option as Patterplay's.
   */
  hostScopes?: Record<string, HostScope>;
  /**
   * The game's registry: ONE per game, holding every engine's properties
   * except those the game keeps itself, saved once. Given one, the engine
   * registers its own scopes in it (@story under `story`, every other bag
   * under a key starting `storylets/`, and each scope `hostScopes` binds),
   * reads every other scope from it, and `saveGame()` leaves the property
   * values to the game. The host scopes the bundle declares are then the
   * game's to register: owned if the registry should store them, foreign if
   * the game keeps them. Omit it and the engine makes its own registry and
   * acts as its own game: it self-backs every host scope the bundle
   * declares, and `saveGame()` carries the registry's values too.
   */
  registry?: ScopeRegistry;
  /**
   * A diagnostics hook for development: called when `openFlow` REPLACES a
   * flow that still had cards dealt, with the flow id and how many. Replacing
   * is deliberate (Patterplay does the same), so this changes nothing. It
   * catches a host that calls `openFlow` straight after `loadGame` to get its
   * handle back, and so throws away the hand the save just restored
   * (`getFlow` is the call it wanted). Free when unset; leave it unset in a
   * shipped game.
   */
  onReplacedFlow?: (id: string, dealt: number) => void;
  /** Told of every condition the engine couldn't evaluate and counted as
   *  false (see {@link PlayError}), whether or not anything is tracing, and of
   *  each set-up problem, as the constructor ends. Default: a console
   *  warning. The same shape as Patterplay's `onError`. */
  onError?: (error: PlayError) => void;
  /** Told what the registry's refitting loads put back for this engine. A
   *  saved value that no longer fits its declaration (a stage, an enum value
   *  or a flag deleted since the save, or a value of another type) goes back
   *  to its default, and each one comes here with what the save held. A game
   *  that loads its own registry passes `{ refit: true }` and hears this
   *  engine's share here as the engine's bags claim it: at construction, as a
   *  flow opens, and as a save loads. The engine's own `loadGame` reports
   *  drift in its LoadReport as well. Only this engine's keys (`story`,
   *  `storylets/...`, and the host scopes it self-backs) come here: the other
   *  engines on the registry take theirs. Default: a console warning per
   *  value, so a drifted save is never silent. The same shape as Patterplay's
   *  `onRefit`. */
  onRefit?: (misfits: LoadMisfit[]) => void;
}

/**
 * A host scope's resolver: a `{ get, set? }` the game provides so the story can
 * read (and, if you allow it, write) values the game owns, `@world.*` among
 * them, at run time. Property metadata (types, read-only) comes from the
 * compiled bundle's declarations; the values themselves live in the game and
 * are never stored or saved by this engine. Patterplay's `HostScope`.
 */
export type HostScope = ScopeResolver;

/**
 * A content error the engine played through. Content can fail at run time in
 * ways the compiler can't see: a host value of the wrong type, a resolver that
 * throws, a division by zero. A deal never stops for one. The condition counts
 * as false, so the card, deck or hand isn't available, and the error is
 * reported here and as a `diagnostic` trace event, so a resolver typo never
 * looks like a card that simply never comes up. The same rule and shape as
 * Patterplay's, on all four runtimes. The engine also reports how it was set
 * up (`setup`: a host scope the bundle doesn't declare, an option it doesn't
 * take), as the constructor ends.
 */
export interface PlayError {
  /** The flow it happened in; "" for a `setup` report, which belongs to no flow. */
  flow: string;
  /** What failed: a condition (a deal evaluates only conditions), or how the
   *  engine was set up (`setup`). */
  kind: "condition" | "setup";
  /** Whose condition: `card <gameId>`, `deck <gameId>`, `hand <gameId>` or
   *  `outcome <card gameId>/<outcome gameId>`. For `setup`, the host-scope
   *  token or option key at fault. */
  node: string;
  /** The expression's source text, when the bundle carries it. */
  source?: string;
  message: string;
}

export interface OpenFlowOptions {
  /** Seed for this flow's random number generator (defaults to the engine's `seed`). */
  seed?: number;
  /**
   * Open this flow AS IT WAS: a blob from `saveFlow`, applied to the freshly
   * opened (or replaced) flow before the handle comes back.
   *
   * It's an option on `openFlow`, not a `Flow.restore` verb, because restoring
   * INTO a running flow is the trap hosts fall into (`openFlow` replaces), and
   * "open this flow as it was" is one act. Drift is tolerated as `loadGame`
   * tolerates it, with one addition, because this restore lands in a LIVE
   * engine: a shared card whose world copies are all held by the OTHER open
   * flows isn't put back, and is reported as `claimed-elsewhere`. Ask
   * `previewFlowRestore` first to see that coming.
   */
  restore?: FlowSave;
  /**
   * Open this flow with its POCKET in: a durable half from `flow.saveDurable()`,
   * written into the fresh flow before the handle comes back. The flow starts
   * as any new flow does, on its own seed and clocks, with the pocket's values
   * laid over its defaults and its durable spends spent. What no longer fits
   * this build is reported through `onRestoreReport`, as `loadDurable` reports
   * the engine's half.
   *
   * Refused together with `restore`: a restore already carries the flow's
   * durable values, so a pocket beside it would be a second answer for the
   * same property.
   */
  durable?: DurableSave;
  /** Handed the report of a `restore` or a `durable` as it happens. For a
   *  restore it's the same report `previewFlowRestore` returns for the same
   *  blob. Ignored without either; the report has nowhere else to go, since
   *  `openFlow` returns the handle. */
  onRestoreReport?: (report: LoadReport) => void;
}

/** The schema tag every durable half carries, so the shape can change later
 *  and a runtime can tell which one it was given. */
export const DURABLE_SCHEMA = "storylets/durable@1";

/**
 * One DURABLE HALF: what outlives a run. The engine's half
 * (`engine.saveDurable()`) is the installation's memory, a flow's half
 * (`flow.saveDurable()`) is the player's pocket, and the two have one shape.
 *
 * It's keyed the way everything host-facing is, because a half is meant to
 * cross builds: a value by its property ADDRESS, exactly as `listProperties()`
 * prints it and `setProperty` takes it (`story.souls`, `hand.the-elder.met`,
 * `value.harbour/docks.lamps`), and a spend by the card's GAMEID. A save keys
 * its property values by internal id so they survive a rename; a durable half
 * keys by name so a person can read it, and a rename shows up in the report
 * instead.
 */
export interface DurableSave {
  schema: typeof DURABLE_SCHEMA;
  /** The build it was taken from: a load reports drift against it, and
   *  refuses another project's. */
  content: BundleContent;
  /** Every durable property on this half, by address, keys sorted. */
  values: Record<string, ScalarValue>;
  /** The durable `redraw: "never"` spends on this half, by card gameId,
   *  sorted. */
  spent: string[];
}

/** A card in a dealt hand or a peeked list. It carries no outcome
 *  availability: ask `outcomes()` for that, against the state as it is then. */
export interface DealtCard {
  id: string;
  gameId: string;
  title?: string;
  purpose?: string;
  fields?: Record<string, ScalarValue>;
  /** The card's Storylet extension values, by extension id, exactly as the
   *  bundle carries them: raw and sparse, any JSON, never read by the engine.
   *  Absent when it has none. `effectiveFields(extensionDecls(...), ...)`
   *  fills in defaults. READ-ONLY: these are the bundle's own values, handed
   *  out uncopied (unlike `fields`), so changing them changes them for every
   *  later deal. */
  extensions?: NodeExtensions;
}

export interface OutcomeView {
  id: string;
  gameId: string;
  title?: string;
  purpose?: string;
  /** The outcome's fields, exactly as the bundle carries them: game data
   *  declared by the box's `outcomeFields`, never read by the engine. */
  fields?: Record<string, ScalarValue>;
  /** The outcome's Storylet extension values, by extension id, raw and
   *  read-only, as a card's are. Absent when it has none. */
  extensions?: NodeExtensions;
  /** Evaluated against CURRENT state at the moment of the ask. */
  available: boolean;
}

/** What a peek returns: the top of the stock, looked at and put back. The
 *  engine has no pick policy: the game chooses. */
export interface RankedList {
  box: string;
  cards: DealtCard[];
}

export interface PlayOptions {
  /** How many turns the play moves the card's box's clock on. Default: the
   *  bundle's `playAdvancesTurns`, or 0 in a timed box, whose clock the game
   *  ticks. */
  advanceTurns?: number;
}

/** One kernel bag with its address prefix (`story`, `box.<gameId>`,
 *  `deck.<gameId>`, `hand.<gameId>`, `value.<gameId>`): what the state logger
 *  mounts, since it hooks each bag's audit events. The Engine lists the
 *  shared bags and a Flow its own; the game mounts a host scope's bag itself.
 *  `loadGame()` rebuilds every flow, and so every flow's bags, so list them
 *  again after a load. */
export interface BagMount {
  prefix: string;
  bag: StateBag;
}

/** One box as a tool lists it: identity, and its clock on one flow. */
export interface BoxView {
  id: string;
  gameId: string;
  title?: string;
  turn: number;
  /** The box's Storylet extension values, by extension id, raw and read-only, as a card's are. Absent when it has none. */
  extensions?: NodeExtensions;
}

// --- the trace: the deal and play log, for tools ------------------------------------

/** The reasons a held card fails the check a deal and a load both make. */
export type CheckReason = "hand-condition" | "vanished" | "deck-gate" | "taken" | "cooldown" | "tags" | "condition";

/** Why a held card left its hand: an `evict` trace event's reason, and a
 *  load report's when the load checks what it put back. */
export type EvictReason = CheckReason | "outranked";

/** Why a card did or didn't make an ask. */
export type TraceVerdict =
  | "dealt"              // in the hand, or in the returned list
  | "capped"             // available, but ranked below the hand's size
  | "cooldown"           // still resting after its last play
  | "deck-gate"          // its deck's condition is false
  | "tags"               // it doesn't match the ask's tags, or it's homed to another hand
  | "condition"          // its condition is false, or failed to evaluate
  | "priority"           // its priority failed to evaluate, or isn't a number
  | "claimed"            // no free copy on this flow's board
  | "claimed-elsewhere"  // other flows hold every copy the world has
  | "taken";             // a shared one-shot someone has already played, which takes it for everyone

/** One card's line in a deal or a peek. */
export interface TraceCard {
  /** The card's gameId. */
  id: string;
  verdict: TraceVerdict;
  priority?: number;
  specificity?: number;
}

/** One event on the deal and play log. "Why did Ambush at the ford get dealt
 *  here?" is answered by the deal's per-card verdicts. The verb is the event
 *  type, so a peek reads differently from a deal.
 *
 *  Every id on an event is a gameId, so a tool reading the log never has to
 *  map internal ids itself. */
export type TraceEvent =
  /** `hand` is the hand's gameId. */
  | { type: "deal"; hand: string; cards: TraceCard[] }
  /** `box` is the box's gameId. */
  | { type: "peek"; box: string; criteria: Record<string, string>; cards: TraceCard[] }
  /** Hand and card gameIds. A card the build no longer has (`vanished`) has
   *  no gameId left, and is named by the id the board carried. */
  | { type: "evict"; hand: string; card: string; reason: TraceVerdict | "hand-condition" | "vanished" | "outranked" }
  /** A card the game took out of a hand without playing it (`discard`):
   *  card and hand gameIds. */
  | { type: "discard"; hand: string; card: string; turn: number }
  /** Card and outcome gameIds; `outcome` is "" for a card with no outcomes,
   *  played with none. */
  | { type: "play"; card: string; outcome: string; turn: number }
  /** One landed outcome change. `path` is where it landed, in the address
   *  grammar `getProperty` takes, so a routed @hand write shows where it
   *  actually went. `prev` is the value it replaced, so a log can read
   *  "0 -> 1". */
  | { type: "write"; target: string; path: string; value: ScalarValue; prev?: ScalarValue }
  /** A clock moved by `advanceTurns`; `turn` is the box's new value. A play
   *  stamps its own turn on the play event. */
  | { type: "turns"; box: string; turn: number }
  /** An expression that failed to evaluate. Never silent: it always shows here. */
  | { type: "diagnostic"; where: string; message: string };

export type TraceHandler = (event: TraceEvent) => void;
/** The engine-level tap: every flow's events, tagged with the flow id. The
 *  tools' one stream. */
export type EngineTraceHandler = (flow: string, event: TraceEvent) => void;

/** A kept log entry: the trace event plus its place in flow time. `seq`
 *  orders the whole flow, and keeps counting through `clearLog`. `turn` is
 *  the clock of the box the event happened in when it fired (a peek's box, a
 *  deal's or an eviction's hand's box, and a play's card's box, for the play
 *  and its writes alike). Diagnostics carry no turn. */
export type LogEntry = TraceEvent & { seq: number; turn?: number };

/** One entry on the ENGINE's log: the same event, plus the flow it happened
 *  in. A run is several flows over shared state, so "what happened in this
 *  run" is only answerable in one ordered stream that says who did what. A
 *  flow's own log stays the flow's. */
export type EngineLogEntry = LogEntry & { flow: string };
