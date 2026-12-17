// ---------------------------------------------------------------------------
// describeBundle: the runtime half of the bundle inspector.
//
// A BUNDLE-level API, deliberately NOT a session method: it answers the
// integrator's question - "I dropped a .storyletsc into my project, what may
// my game code call?" - from the imported asset alone, with no session, no
// state and no game running. That makes the boundary between game and engine visible:
// hands are what deal() takes, tag groups + tags are what peek() criteria are
// drawn from, declared properties are what expressions read and a host may
// set. Card lists are deliberately absent: cards are the engine's business,
// counts are the orientation an integrator needs.
//
// Everything is in bundle order, so the description is deterministic and two
// runtimes render the same rows in the same sequence. The property scopes are
// the static twin of session.listProperties(): the same stores, in the same
// order, before anything is instantiated (a hand instance carries its
// template's declarations, exactly as the session's hand bags do).
// ---------------------------------------------------------------------------

import { defaultFor } from "@wildwinter/scoperegistry";
import { bundleHostScopes, effectiveGameId, groupsOfBox, isHoleRef } from "@storylet-studio/model";
import type {
  Box, Bundle, Expression, Hand, HostScopeDecl, PropertyDecl, PropertyType, ScalarValue,
} from "@storylet-studio/model";

/** What bundle this is: the staleness/identity triple plus the schema tag. */
export interface BundleIdentity {
  /** The bundle schema tag ("storylets/bundle@2"; "@1" from before host
   *  scopes, "@0" from before the project map). */
  schema: string;
  /** content.project - the project name a save must agree with. */
  project: string;
  /** content.version - the authored bundle version. */
  version: string;
  /** content.hash: hash32 over the canonical source shards. */
  hash: string;
  /** "full" | "stripped": whether authoring metadata (titles) survived. */
  metadata: string;
}

/** One hole this hand fills from a property rather than with a tag: the hand
 *  MOVES when that property is written. `group`
 *  is the tag group's gameId, `from` the reference exactly as authored. */
export interface MovableHole {
  group: string;
  from: string;
}

/** One hand: the deal() surface. `gameId` is the name deal() is called with. */
export interface HandSummary {
  gameId: string;
  title?: string;
  /** The owning box's gameId (peek's first argument for the same stock). */
  box: string;
  /** The effective slot cap: the hand's override, else its template's or
   *  rule's, else "unbounded". */
  slots: number | "unbounded";
  /** The hand template's gameId; absent for a standalone (inline-rule) hand. */
  template?: string;
  /**
   * The holes filled from a property, in bundle order. Absent when the hand
   * has none, which is the ordinary case.
   *
   * Reported because it is the one thing about a hand an integrator cannot see
   * from its name: a movable hole means writing that property MOVES the hand,
   * so it is the difference between a fixed kiosk and a performer who walks
   * about. `setProperty` is the whole verb; there is no other.
   */
  movable?: MovableHole[];
}

/** One tag group and its tags, by gameId: the peek() criteria surface (a
 *  criteria entry is `{ [group gameId]: tag gameId }`). */
export interface TagGroupSummary {
  gameId: string;
  tags: string[];
}

/** One box: identity, its ranking policy, its tag groups, and counts. */
export interface BoxSummary {
  gameId: string;
  title?: string;
  /** The box is on the project map: it
   *  may name the map's group in peek criteria beside its own `tagGroups`,
   *  which list the box's OWN groups only. Absent is "not on the map". */
  usesMap?: true;
  /** The only per-box ranking policy. */
  ranking: { specificity: boolean };
  /** Present on a box whose clock the GAME moves, so a play advances nothing:
   *  an integrator reading a bundle needs it to know which boxes their host
   *  must tick. With `seconds`, a TIMED box and
   *  how long one of its turns lasts; without, the game's own beat (a
   *  calendar). Absent is the ordinary box, whose clock a play moves. */
  turn?: { seconds?: number };
  /** How many cards in this box are DURABLE:
   *  their `redraw: "never"` spend outlives the run, and a server has to lift
   *  and restore it. A count rather than a list, like every other number here:
   *  an integrator needs to know whether this box has any such cards at all,
   *  and which ones is the authoring tool's question. Absent when there are
   *  none, which is the ordinary bundle. */
  durableCards?: number;
  tagGroups: TagGroupSummary[];
  counts: {
    decks: number;
    cards: number;
    hands: number;
    templates: number;
    tagGroups: number;
  };
}

/** One declared property: what expressions read and what a host may set. */
export interface PropertySummary {
  name: string;
  type: PropertyType;
  default: ScalarValue;
  /** Enum / flags options, where declared. */
  values?: string[];
  /** Declared DURABLE: the value survives a run,
   *  and a server lifts and restores it across one. The engine never reads it;
   *  it is reported because it is the difference between a value an integrator
   *  may reset and one somebody is going to expect back. Absent = run-scoped. */
  durable?: true;
  purpose?: string;
}

/** The scope a declaration block belongs to. `tag` declarations compose into
 *  @hand for any ask that binds the tag. `host` is a host scope
 *  other than @world (`@player`), its token the `owner`. */
export type PropertyScopeKind = "world" | "host" | "story" | "box" | "deck" | "hand" | "tag";

/** One scope's declared properties. `owner` is the owning entity's gameId
 *  (empty for world / story), or a host scope's token; `box` names its box;
 *  `group` names a tag's group. A zone of the project map is a `tag` scope
 *  with `group` and NO `box`: it belongs to none. */
export interface PropertyScopeSummary {
  scope: PropertyScopeKind;
  owner: string;
  /** A host scope that declares no names, so takes any (`world` or `host`
   *  only). Absent for every other scope. */
  opaque?: true;
  box?: string;
  group?: string;
  properties: PropertySummary[];
}

/**
 * The project map: its group, which boxes
 * are on it, and how much geometry the bundle carries.
 *
 * Counts rather than the geometry itself, which is the same judgement the rest
 * of this file makes: an inspector answers "what is in here", and a host that
 * wants the polygons reads `bundle.map.geometry` directly. The geometry counts
 * are zero when the build did not ask for geometry (`export.map`); the group is
 * there regardless, because hands and cards reference it.
 */
export interface MapSummary {
  /** The zone group's gameId: the name an opted-in box's peek criteria use. */
  group: string;
  /** Its tags (the zones), by gameId. */
  tags: string[];
  /** The opted-in boxes, by gameId, in bundle order. */
  boxes: string[];
  /** Drawn zones in the carried geometry. */
  zones: number;
  backgrounds: number;
  /** Box gameId -> placed hands standing on the map: where the kiosks are.
   *  Only boxes with a site have a key. */
  sites: Record<string, number>;
}

/** What a bundle offers a host, read from the asset alone. */
export interface BundleDescription {
  identity: BundleIdentity;
  /** Orientation, not inventory: no card lists. */
  totals: {
    boxes: number;
    decks: number;
    cards: number;
    hands: number;
    templates: number;
    tagGroups: number;
  };
  boxes: BoxSummary[];
  /** Every hand in the bundle, box by box: the deal() surface. */
  hands: HandSummary[];
  /** The host scopes in bundle order (world, and any others such as player),
   *  story, then per box: the box, its decks, its hands, its tags; then the
   *  project map's zones, once. Scopes that declare nothing are omitted (world
   *  and story always show, so their absence reads as "this bundle declares
   *  none"; an undeclared world shows first, empty). */
  properties: PropertyScopeSummary[];
  /** The project map, when the bundle has one. Absent is the bundle with no
   *  map at all. */
  map?: MapSummary;
}

const summarise = (decls: readonly (PropertyDecl | HostScopeDecl)[]): PropertySummary[] =>
  decls.map((d: PropertyDecl) => ({
    name: d.name,
    type: d.type,
    default: defaultFor(d),
    ...(d.values !== undefined ? { values: d.values } : {}),
    ...(d.durable === true ? { durable: true as const } : {}),
    ...(d.purpose !== undefined ? { purpose: d.purpose } : {}),
  }));

/** How many cards in a box are durable: the card's own flag, else its deck's
 *  (the same inheritance `shared` has). */
const durableCardCount = (box: Box<Expression>): number =>
  box.decks.reduce((n, deck) =>
    n + deck.cards.filter((card) => (card.durable ?? deck.durable) === true).length, 0);

/** A hand's declared @hand state: a template instance inherits its template's
 *  declarations, a standalone hand declares its own: the same
 *  rule the session's hand bags are built on. */
const handDecls = (hand: Hand<Expression>, box: Box<Expression>): PropertyDecl[] => {
  if (hand.template !== undefined) {
    return box.handTemplates.find((t) => t.id === hand.template)?.properties ?? [];
  }
  return hand.properties ?? [];
};

/** The hand's movable holes, in the bundle's own key order: every `chosen` /
 *  rule-binding value that is a property reference rather than a tag (4.6).
 *  The group is looked up where the engine looks it up: the box's own groups
 *  and, for a box on the project map, the map's group, so the roaming
 *  character whose hole names a zone is reported rather than lost (3.7). A
 *  group id neither place holds is a bundle the engine refuses or cannot
 *  bind, and is skipped rather than reported under its raw id: the
 *  description speaks gameIds throughout. */
const movableHoles = (bundle: Bundle, hand: Hand<Expression>, box: Box<Expression>): MovableHole[] => {
  const filled = hand.template !== undefined ? hand.chosen : hand.rule?.bindings;
  const out: MovableHole[] = [];
  for (const [groupId, value] of Object.entries(filled ?? {})) {
    if (!isHoleRef(value)) continue;
    const group = groupsOfBox(bundle, box).find((g) => g.id === groupId);
    if (group === undefined) continue;
    out.push({ group: effectiveGameId(group), from: value });
  }
  return out;
};

/** The effective slot cap, resolved the way the session resolves capacity. */
const handSlots = (hand: Hand<Expression>, box: Box<Expression>): number | "unbounded" => {
  const declared = hand.slots ?? (hand.template !== undefined
    ? box.handTemplates.find((t) => t.id === hand.template)?.slots
    : hand.rule?.slots);
  return declared === undefined ? "unbounded" : declared;
};

/** Describe a compiled bundle: the callable surface of an imported asset, no
 *  session required. Bundle order throughout; the same shape every runtime
 *  returns. */
export function describeBundle(bundle: Bundle): BundleDescription {
  const map = bundle.map;
  const totals = { boxes: 0, decks: 0, cards: 0, hands: 0, templates: 0, tagGroups: 0 };
  for (const box of bundle.boxes) {
    totals.boxes += 1;
    totals.decks += box.decks.length;
    totals.cards += cardCount(box);
    totals.hands += box.hands.length;
    totals.templates += box.handTemplates.length;
    totals.tagGroups += box.tagGroups.length;
  }
  if (map !== undefined) totals.tagGroups += 1;
  return {
    identity: {
      schema: bundle.schema,
      project: bundle.content.project,
      version: bundle.content.version,
      hash: bundle.content.hash,
      metadata: bundle.metadata,
    },
    totals,
    boxes: bundle.boxes.map(boxSummary),
    hands: bundle.boxes.flatMap((box) => box.hands.map((hand) => handSummary(bundle, hand, box))),
    properties: propertyScopes(bundle),
    ...(map !== undefined ? {
      map: {
        group: effectiveGameId(map.group),
        tags: map.group.tags.map((tag) => effectiveGameId(tag)),
        boxes: bundle.boxes.filter((box) => box.usesMap === true).map((box) => effectiveGameId(box)),
        zones: map.geometry?.zones.length ?? 0,
        backgrounds: map.geometry?.backgrounds?.length ?? 0,
        sites: Object.fromEntries(Object.entries(map.geometry?.sites ?? {}).map(([box, sites]) => [box, sites.length])),
      },
    } : {}),
  };
}

const cardCount = (box: Box<Expression>): number => box.decks.reduce((n, deck) => n + deck.cards.length, 0);

function boxSummary(box: Box<Expression>): BoxSummary {
  return {
    gameId: effectiveGameId(box),
    ...(box.title !== undefined ? { title: box.title } : {}),
    ...(box.usesMap === true ? { usesMap: true as const } : {}),
    ranking: { specificity: box.ranking.specificity },
    ...(box.turn !== undefined ? { turn: box.turn.seconds !== undefined ? { seconds: box.turn.seconds } : {} } : {}),
    ...(durableCardCount(box) > 0 ? { durableCards: durableCardCount(box) } : {}),
    tagGroups: box.tagGroups.map((group) => ({
      gameId: effectiveGameId(group),
      tags: group.tags.map((tag) => effectiveGameId(tag)),
    })),
    counts: {
      decks: box.decks.length,
      cards: cardCount(box),
      hands: box.hands.length,
      templates: box.handTemplates.length,
      tagGroups: box.tagGroups.length,
    },
  };
}

function handSummary(bundle: Bundle, hand: Hand<Expression>, box: Box<Expression>): HandSummary {
  const template = hand.template !== undefined
    ? box.handTemplates.find((t) => t.id === hand.template)
    : undefined;
  const movable = movableHoles(bundle, hand, box);
  return {
    gameId: effectiveGameId(hand),
    ...(hand.title !== undefined ? { title: hand.title } : {}),
    box: effectiveGameId(box),
    slots: handSlots(hand, box),
    ...(template !== undefined ? { template: effectiveGameId(template) } : {}),
    ...(movable.length > 0 ? { movable } : {}),
  };
}

/** Every declaration block, in the order a flow lists its properties: the
 *  host scopes (with an empty @world when the bundle declares none), story,
 *  then each box's own, its decks', its hands' and its tags', then the project
 *  map's zones, once and after every box, as the engine builds their bags. A
 *  zone is a `tag` scope with no `box`, because it belongs to none. Empty
 *  blocks are left out, except the host scopes and story. */
function propertyScopes(bundle: Bundle): PropertyScopeSummary[] {
  const hosts = bundleHostScopes(bundle);
  const properties: PropertyScopeSummary[] = [
    ...(hosts.some((h) => h.token === "world") ? [] : [{ scope: "world" as const, owner: "", properties: [] }]),
    ...hosts.map((h): PropertyScopeSummary => ({
      ...(h.token === "world" ? { scope: "world" as const, owner: "" } : { scope: "host" as const, owner: h.token }),
      ...(h.declarations === undefined ? { opaque: true as const } : {}),
      properties: summarise(h.declarations ?? []),
    })),
    { scope: "story", owner: "", properties: summarise(bundle.story.properties) },
  ];
  for (const box of bundle.boxes) {
    const boxGameId = effectiveGameId(box);
    const push = (scope: PropertyScopeKind, owner: string, decls: PropertyDecl[], group?: string): void => {
      if (decls.length === 0) return;
      properties.push({
        scope, owner, box: boxGameId, ...(group !== undefined ? { group } : {}),
        properties: summarise(decls),
      });
    };
    push("box", boxGameId, box.properties);
    for (const deck of box.decks) push("deck", effectiveGameId(deck), deck.properties);
    for (const hand of box.hands) push("hand", effectiveGameId(hand), handDecls(hand, box));
    for (const group of box.tagGroups) {
      for (const tag of group.tags) {
        push("tag", effectiveGameId(tag), tag.properties ?? [], effectiveGameId(group));
      }
    }
  }
  const map = bundle.map;
  if (map !== undefined) {
    const group = effectiveGameId(map.group);
    for (const tag of map.group.tags) {
      const decls = tag.properties ?? [];
      if (decls.length > 0) properties.push({ scope: "tag", owner: effectiveGameId(tag), group, properties: summarise(decls) });
    }
  }
  return properties;
}
