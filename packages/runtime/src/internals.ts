// What an Engine shares with every Flow it opens, and the shapes inside it. The engine builds one Internals as
// it's constructed and hands the same object to each flow: the two classes are one machine with two
// lifetimes. Most of it is read only (the bundle and the lookups built from it); the shared property bags
// are reseeded in place by a reset or a load, so a flow's reference to them never goes stale.

import type { EvalContext, ExprNode, ScalarValue, ScopeResolver } from "@wildwinter/expr";
import type { PropertyBag as StateBag, ScopeRegistry } from "@wildwinter/scoperegistry";
import type { Box, Bundle, Card, Deck, Expression, Hand, HandTemplate, HostScopeSpec, PropertyDecl, TagGroup } from "@storylet-studio/model";
import type { OwnerIndexes } from "./addresses.js";
import type { DurableProp } from "./durable.js";
import type { PlayError, TraceEvent } from "./types.js";

/** The owner label on everything this engine registers: named in a clash
 *  error, and carried on the registry's examiner rows. */
export const OWNER = "Storylet Engine";

/** Property names are case-significant as authored, so the bags normalise nothing. */
export const identity = (n: string): string => n;

export interface CardEntry {
  card: Card<Expression>;
  deck: Deck<Expression>;
  box: Box<Expression>;
}

export interface HandEntry {
  hand: Hand<Expression>;
  box: Box<Expression>;
}

/** One side's five declaration lists (the shared side, or the per-flow
 *  side), keyed by owner id where the scope has owners. The bags are built
 *  from these, and so is a load report's answer to "what does this build
 *  declare that the save doesn't carry". */
export interface DeclSet {
  story: PropertyDecl[];
  box: Map<string, PropertyDecl[]>;
  deck: Map<string, PropertyDecl[]>;
  hand: Map<string, PropertyDecl[]>;
  value: Map<string, PropertyDecl[]>;
}

/** One side's five stores: shared on the engine, per-flow on each flow. */
export interface Partition {
  story: StateBag;
  box: Map<string, StateBag>;
  deck: Map<string, StateBag>;
  hand: Map<string, StateBag>;
  value: Map<string, StateBag>;
}

export type PartitionKind = keyof Partition;

/** One host scope the bundle declares, as the engine serves it. */
export interface HostScopeState {
  spec: HostScopeSpec;
  /** Reads through the registry by name (the scope's own normalisation), so a
   *  scope the game registered folded to lower case still answers the names
   *  as authored. */
  resolver: ScopeResolver;
  /** The WRITE seam. `host` says the caller is the GAME's own surface
   *  (`setProperty`, the coverage harness, the CLI's `--set`), which the
   *  shared kernel lets past a `writable: false`: that flag is the story's
   *  promise, not the game's. The story's refusal is `hostReadOnly`, asked
   *  before this seam is reached. A BOUND resolver is opaque (it takes a name
   *  and a value and keeps whatever rule the game has), so the flag only ever
   *  reaches a self-backed bag. Undefined when the scope can't be written at
   *  all: a resolver bound with no `set`. */
  set?: (name: string, value: ScalarValue, host?: boolean) => void;
  /** True when this engine self-backed it (standalone, no resolver bound). */
  selfBacked: boolean;
}

export interface Internals {
  bundle: Bundle;
  logCap?: number;
  cardsById: Map<string, CardEntry>;
  cardsByGameId: Map<string, CardEntry>;
  boxesByGameId: Map<string, Box<Expression>>;
  boxesById: Map<string, Box<Expression>>;
  handsById: Map<string, HandEntry>;
  handsByGameId: Map<string, HandEntry>;
  /** The owner segment of a property address, both ways round. */
  owners: OwnerIndexes;
  templatesById: Map<string, HandTemplate<Expression>>;
  /** Every group by internal id. `box` is absent for the project map's group,
   *  which belongs to no box. */
  groupsById: Map<string, { group: TagGroup; box?: Box<Expression> }>;
  requiredGroups: Set<string>;
  nodeCache: WeakMap<Expression, ExprNode>;
  ladders: {
    /** Each host scope's ladders, by token, then name. */
    host: Map<string, Map<string, readonly string[]>>;
    story: Map<string, readonly string[]>;
    box: Map<string, Map<string, readonly string[]>>;
    deck: Map<string, Map<string, readonly string[]>>;
    value: Map<string, Map<string, readonly string[]>>;
    hand: Map<string, Map<string, readonly string[]>>;
  };
  /** Does the bundle declare any quality? Without one, a condition evaluates
   *  with no quality channel at all. */
  hasQualities: boolean;
  /** Does ANY deck or card opt into shared scarcity? Most projects don't, and
   *  then a deal skips the two walks over every flow's board. A bundle that
   *  doesn't use a feature mustn't pay for it. */
  hasShared: boolean;
  /** The per-flow halves of every declaration list, worked out once: each
   *  new flow builds its bags from these. */
  flowDecls: DeclSet;
  /** The shared halves, the same way. The shared bags are built from these,
   *  and a load report asks them what the shared side WOULD hold without
   *  building a bag, which is what keeps `previewLoad` pure. */
  sharedDecls: DeclSet;
  /** The durable declarations and durable cards on each side, worked out
   *  once from the two DeclSets and the decks. */
  durable: { shared: DurableProp[]; flow: DurableProp[]; sharedCards: CardEntry[]; flowCards: CardEntry[] };
  /** The shared stores, registered in the registry for the engine's life.
   *  Reseeded in place by a reset and by a load that carries values. */
  shared: Partition;
  /** The game's one registry (or the engine's own, when it's standalone). */
  registry: ScopeRegistry;
  /** True when the engine made the registry: `saveGame()` then carries its values. */
  ownsRegistry: boolean;
  /** Every OTHER scope in the registry, as an eval context sees it (instance
   *  keys left out), rebuilt only when the registry's set of scopes changes. */
  registryView: () => { scopes: EvalContext["scopes"]; qualities: EvalContext["qualities"] };
  /** Every host scope the bundle declares (`@world`, `@player`, ...), by
   *  token, in bundle order. */
  hostScopes: Map<string, HostScopeState>;
  /** The host scopes as an eval context's scopes, by token. */
  hostResolvers: Record<string, ScopeResolver>;
  /** The game's `onError`, or the console warning. */
  onError: (error: PlayError) => void;
  /** Take this engine's share of the registry's refits and tell the game
   *  (its `onRefit`, or the console warning). */
  reportRefits: () => void;
  /** Put an event on the engine's log and tell its subscribers. `turn` is the
   *  clock of the box the event happened in, where the caller knows it: the
   *  same stamp the flow's own log carries. */
  emitEngine: (flow: string, event: TraceEvent, turn?: number) => void;
  engineTracing: () => boolean;
}
