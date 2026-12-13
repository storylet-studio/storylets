// ---------------------------------------------------------------------------
// The Board's non-DOM logic: driving the reference Engine (one "main" Flow;
// the flow tools come later, design/flows.md) and shaping its results for
// display. Pure over a live engine, so it is testable headlessly
// against a compiled bundle (the window, table.ts and its parts, is the thin shell).
// ---------------------------------------------------------------------------

import { Engine } from "@storylet-studio/runtime";
import type { Flow, LogEntry, TraceVerdict } from "@storylet-studio/runtime";
import { SAVEFILE_SCHEMA, bundleHostScopes, effectiveGameId, groupsOfBox, hostScopeDecls, valueAddresses } from "@storylet-studio/model";
import type { Bundle, LoadReport, PropertyBag, SaveFile, ScalarValue, TagGroup } from "@storylet-studio/model";
import { ENGINE_SCOPES } from "@storylet-studio/model";
import { GAME_SCOPES_DIR, GAME_SCOPES_FILE, standInRegistry } from "@wildwinter/scoperegistry/scopes";
import { ScopeRegistry } from "@wildwinter/scoperegistry";
import type { ScopeDeclaration } from "@wildwinter/scoperegistry";
import { Engine as PatterEngine } from "@patterkit/runtime";
import { applyLiveBundle } from "@patterkit/runtime/helpers";
import type { BoardPatterDto, BoardScopesDto } from "../../shared/api.js";
import { Performer, sceneIdFor } from "@storylet-studio/with-patter";

export type { LogEntry, TraceEvent } from "@storylet-studio/runtime";

/** Plain-language reason a considered card did not make the list (from its
 *  ask-trace verdict). "dealt"/"capped" cover the ranking cut; the rest are
 *  eligibility gates, in schema 3.1 ask order. */
const VERDICT_REASON: Record<TraceVerdict, string> = {
  dealt: "dealt",
  capped: "hand full (lower priority)",
  cooldown: "on cooldown",
  "deck-gate": "deck condition not met",
  tags: "its tags don't match this slice",
  condition: "condition not met",
  priority: "priority did not resolve to a number",
  claimed: "no free copy, held elsewhere on the board",
  // The two shared-scarcity reasons (design/shared-scarcity.md). They exist
  // BECAUSE "claimed" and "on cooldown" would point the reader at their own
  // board and their own clock, neither of which has anything to do with it.
  "claimed-elsewhere": "another playthrough is holding it",
  taken: "taken out of the world by another playthrough",
};

/** The plain-language reason for a verdict, the same words for the Board's own
 *  deals and for a game's in Live mode. A card whose Redraw is "never" is not
 *  cooling down: it has come up, and won't again (the hands-on review, 2026-10). */
export const verdictReason = (verdict: TraceVerdict, once = false): string =>
  verdict === "cooldown" && once ? "already played, and it comes up once" : VERDICT_REASON[verdict] ?? verdict;

/** What the Board knows about a card to name it, and to word its reason. */
export interface CardLabel { gameId: string; title?: string; once?: boolean }

/** One hand's latest deal, read back as "why not?" (the Board's Why not? tab).
 *  `couldHave` is every card the deal looked at whose tags fit this hand and
 *  that still did not come up, with the reason, nearest misses first (a full
 *  hand); `notHere` is the box's other cards, whose tags never fit it. */
export interface WhyNot {
  /** The turn the deal happened on, when the record carries one. */
  turn?: number;
  /** How many cards the hand holds now. */
  here: number;
  /** How many cards the deal looked at. None means the hand's own condition
   *  failed (it then looks at nothing, and holds nothing), or its box is empty. */
  looked: number;
  couldHave: NotDealt[];
  notHere: NotDealt[];
}

/** Read a deal's trace into a WhyNot. Shared by the local Board (its own log)
 *  and Live mode (the game's trace, live.ts), so the two say the same thing.
 *  `here` is the hand's contents now, by gameId: a card already in the hand is
 *  traced as "claimed" (it may not come twice), which is not a miss, and a deal
 *  into a hand that already held some cards only records the ones it added. */
export function whyNotOf(
  cards: readonly { id: string; verdict: TraceVerdict }[],
  label: (gameId: string) => CardLabel,
  here: readonly string[],
  turn?: number,
): WhyNot {
  const held = new Set(here);
  const row = (c: { id: string; verdict: TraceVerdict }): NotDealt => {
    const l = label(c.id);
    return { gameId: l.gameId, ...(l.title !== undefined ? { title: l.title } : {}), reason: verdictReason(c.verdict, l.once === true), verdict: c.verdict };
  };
  const missed = cards.filter((c) => c.verdict !== "dealt" && c.verdict !== "tags" && !held.has(c.id));
  return {
    ...(turn !== undefined ? { turn } : {}),
    here: here.length,
    looked: cards.length,
    // A full hand first: those cards were eligible and lost only on rank, the
    // nearest miss and the one an author most often means by "why not".
    couldHave: [...missed.filter((c) => c.verdict === "capped"), ...missed.filter((c) => c.verdict !== "capped")].map(row),
    notHere: cards.filter((c) => c.verdict === "tags" && !held.has(c.id)).map(row),
  };
}

export interface BoxInfo {
  gameId: string;
  title?: string;
  /** Tag group gameId -> tag gameIds, for the board's filter bar. */
  groups: { gameId: string; values: string[] }[];
}

/** A card on the board, and the hand it was dealt to. */
export interface DealtView {
  id: string;
  gameId: string;
  title?: string;
  purpose?: string;
  /** The hand's gameId. */
  from?: string;
}

/** A hand declared in the bundle: what can sit on this board, whether or not
 *  it has been dealt yet. */
export interface HandView {
  id: string;
  gameId: string;
  title?: string;
  /** Every tag the hand binds (fixed + chosen), group gameId -> tag gameId:
   *  the board's filter key ("show all hands in the forest"). */
  tags: Record<string, string>;
  box: string;
  /** The box's internal id, which is what the editor opens a hand by. */
  boxId: string;
}

/** A card a deal considered but did not deal, with why (the Why not? tab -
 *  the authoring aid lifted from the old Simulate). */
export interface NotDealt {
  gameId: string;
  title?: string;
  reason: string;
  /** The verdict behind the reason: what the Why not? tab's reason links to. */
  verdict?: TraceVerdict;
}


export interface StateRow {
  path: string;
  label: string;
  scope: string;
  value: ScalarValue;
  editable: boolean;
  /** A quality's ladder, in order. Present iff the declaration is a quality;
   *  the strip renders these rows as the ladder with the current rung marked
   *  (design/quality.md section 4) instead of a free-text input, which would
   *  invite the exact stage typos the compiler exists to refuse. */
  stages?: string[];
}

/** The file in a game's scopes folder that would declare a token, and who writes it. */
function ownerFile(token: string): string {
  if (token === "patter") return "patter.scopes.json, which Patterpad and the patter CLI write when they save";
  if (ENGINE_SCOPES.some((s) => s.token === token)) {
    const engine = ENGINE_SCOPES.find((s) => s.token === token)!.engine;
    return `${token}.scopes.json, which ${engine}'s editor writes when it saves`;
  }
  return `${GAME_SCOPES_FILE}, the game's own scopes, which any tool's World settings can edit`;
}

/**
 * What the Board says when its engine refuses the project. Content naming another engine's
 * scope (`@patter.visits`) is refused as the flow opens unless something provides that scope.
 * Where the game shares its scopes (patterkit design/shared-scopes.md), the Board stands the
 * other engines in from their declared defaults; so the refusal says what is missing: the
 * folder itself, or the file in it that would declare the token. The engine's own words are
 * kept at the end.
 */
export function boardRefusal(message: string, scopes?: BoardScopesDto): string {
  const other = /^this content names @(\S+?),/.exec(message)?.[1];
  if (other === undefined) return message;
  const head = `This project names @${other}, which another engine provides. `;
  const why = scopes === undefined
    ? "The Board runs the Storylet Engine on its own, so it can play this content only where the game shares its scopes. "
      + `File > Share Scopes with Other Tools makes a ${GAME_SCOPES_DIR} folder. Once that holds ${ownerFile(other)}, `
      + `the Board stands @${other} in from its declared defaults. A game that runs both engines on one registry plays it as it is.`
    : `The Board stands other engines in from the game's shared scopes, but no file in ${GAME_SCOPES_DIR} declares @${other}. `
      + `It belongs in ${ownerFile(other)}.`;
  return `${head}${why}\n\n${message}`;
}

/**
 * The registry the Board builds its engine on when the project's content names another
 * engine's scope and the game shares its scopes (decision 4): every scope in the folder except
 * `@story`, stood in from its declared defaults, plus `@world` from the bundle's declarations
 * when the folder has none, since an engine given a registry does not self-back `@world`.
 * Undefined otherwise, and the engine runs alone as it always has. (ops' `previewRegistry`
 * for the CLI, which the renderer cannot import, since ops reads files.)
 */
export function boardRegistry(bundle: Bundle, scopes: BoardScopesDto | undefined, withPatter = false): ScopeRegistry | undefined {
  // With a real Patter engine on the Board, there is always one registry, the game's, and
  // Patter registers @patter on it itself: so it is never stood in.
  if (!withPatter && (scopes === undefined || (bundle.externalScopes ?? []).length === 0)) return undefined;
  const except = withPatter ? ["story", "patter"] : ["story"];
  const registry = scopes !== undefined
    ? standInRegistry({ spec: scopes.spec, owners: new Map(Object.entries(scopes.owners)), issues: [] }, { except })
    : new ScopeRegistry();
  // Every host scope the bundle declares (@world, @player, ...), as ops' previewRegistry does.
  for (const host of bundleHostScopes(bundle)) {
    if (registry.has(host.token)) continue;
    registry.defineOwned(host.token, (host.declarations ?? []).map((d) => {
      const writable = d.writable ?? host.writable;
      return { ...d, ...(writable !== undefined ? { writable } : {}) } as ScopeDeclaration;
    }), { normalise: (name) => name, pathPrefix: `${host.token}.`, owner: "Game" });
  }
  return registry;
}

/** The Board's save file: the family's `.storyletsave`, plus the stand-in registry's values
 *  when the Board built its engine on one. An engine given a registry leaves every property
 *  value out of `saveGame()` (the game saves the registry once), so the Board, being the game
 *  here, carries them itself. Any other reader of the file ignores the extra key. */
export type BoardSaveFile = SaveFile & {
  registry?: Record<string, Record<string, ScalarValue>>;
  /** The game's other host scopes' values (`@player`, ...), by token, beside `world` (which
   *  the family's file carries as it always has): the Board is the game here, so saving the
   *  game's containers is its job. Absent when the bundle declares none besides `@world`. */
  hostScopes?: Record<string, PropertyBag>;
  /** Patter's part, when the Board plays Patter scenes: its flows, not its properties (those are
   *  the registry's, above). The combined game's one save, `{ registry, patter, storylets }`. */
  patter?: unknown;
};

export class Table {
  readonly engine: Engine;
  session: Flow;
  /** Card id -> display label, for naming non-dealt cards from their trace id. */
  private readonly cardLabels = new Map<string, CardLabel>();
  /** Card gameId -> its internal id. A trace event names cards, hands and
   *  boxes by gameId (design/engine-server.md 4.4) while the three maps below
   *  are keyed by the id the editor addresses; this is the one hop between
   *  them, and every reader goes through `cardKey`. */
  private readonly cardIdsByGameId = new Map<string, string>();
  /** Where each card lives, for a surface that wants to open it in the editor.
   *  Bundle ids ARE source ids (the compiler carries them through), so these
   *  address the editor's own entities. */
  private readonly cardHomes = new Map<string, { box: string; deck: string; card: string }>();
  /** Card id -> its box's gameId, for the journal's box-qualified stamps. */
  private readonly cardBoxes = new Map<string, string>();

  /** The stand-in registry, when the Board built its engine on one (see `boardRegistry`). */
  readonly registry: ScopeRegistry | undefined;
  /** The other engines' stood-in scopes, for the State tab: what the folder declares, less
   *  this engine's own and the bundle's host scopes (which have rows of their own). Empty with
   *  no registry. */
  private readonly standIns: BoardScopesDto["spec"]["scopes"];

  /** Patter, when the project is paired and names boxes Patter performs: the engine, on this
   *  Board's registry, and what runs a card's scene. Undefined otherwise. */
  patter: PatterEngine | undefined;
  readonly performer: Performer | undefined;
  /** The Patter bundle the engine is running, for a live refresh's comparison. */
  private patterBundle: ConstructorParameters<typeof PatterEngine>[0] | undefined;
  /** Patter's own properties as the run started, for New run to put back. */
  private readonly patterStart: Record<string, ScalarValue>;

  constructor(readonly bundle: Bundle, readonly seed: number, scopes?: BoardScopesDto, patter?: BoardPatterDto) {
    // The flow keeps its own retained log (the game-engine introspection
    // seam) - the window reads it rather than buffering the trace itself.
    // The Board is a HOST: one engine, one "main" flow (the flow tools come
    // later, design/flows.md), the engine self-backing @world, unless the
    // content names another engine and the game shares its scopes, when the
    // other engines (and @world) are stood in on a registry of the Board's.
    this.registry = boardRegistry(bundle, scopes, patter !== undefined);
    this.standIns = this.registry === undefined ? []
      : (scopes?.spec.scopes ?? []).filter((x) => x.token !== "story" && x.token !== "world" && !bundleHostScopes(bundle).some((h) => h.token === x.token)
        && (patter === undefined || x.token !== "patter") && x.declarations !== undefined);
    this.engine = new Engine(bundle, { seed, log: { cap: 200 }, ...(this.registry ? { registry: this.registry } : {}) });
    // Patter joins the same registry BEFORE the flow opens: the Storylet Engine refuses content
    // naming @patter unless something provides it by then (the combined game's order).
    this.patterBundle = patter?.bundle as ConstructorParameters<typeof PatterEngine>[0] | undefined;
    this.patter = this.patterBundle !== undefined && this.registry !== undefined
      ? new PatterEngine(this.patterBundle, { registry: this.registry, seed })
      : undefined;
    this.performer = this.patter ? new Performer(this.patter, new Set(patter!.boxes), (ref) => this.patterSceneId(ref)) : undefined;
    this.patterStart = this.registry?.has("patter") ? { ...(this.registry.save()["patter"] ?? {}) } : {};
    this.session = this.engine.openFlow("main");
    for (const box of bundle.boxes) {
      for (const deck of box.decks) {
        for (const card of deck.cards) {
          this.cardLabels.set(card.id, {
            gameId: card.gameId ?? card.id, ...(card.title !== undefined ? { title: card.title } : {}),
            ...(card.redraw === "never" ? { once: true } : {}),
          });
          this.cardHomes.set(card.id, { box: box.id, deck: deck.id, card: card.id });
          this.cardBoxes.set(card.id, box.gameId ?? box.id);
          this.cardIdsByGameId.set(card.gameId ?? card.id, card.id);
        }
      }
    }
  }

  /** A scene reference to its internal id, as Patter's runtime resolves one: id, then address. */
  patterSceneId(ref: string): string | undefined {
    return this.patter && this.patterBundle ? sceneIdFor(this.patter, this.patterBundle, ref) : undefined;
  }

  /** The build identity of the Patter bundle running, for Patterpad's Live Link. */
  get patterBuild(): string | undefined {
    return (this.patterBundle as { content?: { hash?: string } } | undefined)?.content?.hash;
  }

  /**
   * Patterpad pushed a bundle over its Live Link (a save there): apply it, gently when only the
   * words changed and by hot swap when the structure did, carrying the run over. The engine may
   * be a new one afterwards, and the performer follows it.
   */
  applyPatterBundle(data: string): "text" | "structure" | undefined {
    if (!this.patter || this.patterBundle === undefined) return undefined;
    const r = applyLiveBundle(this.patter, this.patterBundle as Parameters<typeof applyLiveBundle>[1], data);
    this.patter = r.engine;
    this.patterBundle = r.bundle;
    this.performer?.setEngine(r.engine);
    return r.kind;
  }

  /** The Board's @world values (the engine self-backs the container; the
   *  Board is the host, so saving them is the Board's job). */
  worldValues(): PropertyBag {
    return this.scopeValues("world");
  }

  /** One host scope's declared values, read live. */
  private scopeValues(token: string): PropertyBag {
    const out: PropertyBag = {};
    for (const d of hostScopeDecls(this.bundle, token)) {
      try { out[d.name] = this.engine.getProperty(`${token}.${d.name}`); } catch { /* default only */ }
    }
    return out;
  }

  /** Every host scope's values but @world's (`@player`, ...), by token: the game's other
   *  containers, which the Board saves and keeps across a new run as it does @world. */
  hostValues(): Record<string, PropertyBag> {
    const out: Record<string, PropertyBag> = {};
    for (const h of bundleHostScopes(this.bundle)) {
      if (h.token === "world" || h.declarations === undefined) continue;
      out[h.token] = this.scopeValues(h.token);
    }
    return out;
  }

  /** Put host-scope values back, by token: a key the build no longer declares is dropped. */
  private restoreScopes(values: Record<string, PropertyBag>): void {
    for (const [token, bag] of Object.entries(values)) {
      for (const [name, value] of Object.entries(bag)) {
        try { this.engine.setProperty(`${token}.${name}`, value); } catch { /* an orphaned key: dropped */ }
      }
    }
  }

  /** The .storyletsave FILE: the engine's envelope plus the Board's @world
   *  container - the host-saves-its-container rule in one file (schema 4). */
  saveFile(): BoardSaveFile {
    return {
      schema: SAVEFILE_SCHEMA, engine: this.engine.saveGame(), world: this.worldValues(),
      ...(() => { const h = this.hostValues(); return Object.keys(h).length > 0 ? { hostScopes: h } : {}; })(),
      ...(this.registry ? { registry: this.registry.save() } : {}),
      ...(this.patter ? { patter: this.patter.saveGame() } : {}),
    };
  }

  /** Restore from a save file: the envelope first (loadGame rebuilds every
   *  flow, so the "main" handle is re-taken), then the file's @world values
   *  over the reseeded container. The retained journal starts afresh - it
   *  belongs to the flow, and the flow is new. Returns the engine's LoadReport:
   *  what the save cost against this build (`loadReportNote` says it), the
   *  report play-helpers' `loadState` hands its caller too. */
  loadFile(file: BoardSaveFile): LoadReport {
    const report = this.engine.loadGame(file.engine);
    // Patter's flows, when both the Board and the file have them; the registry below restores
    // its properties with everyone else's.
    if (this.patter && file.patter !== undefined) this.patter.loadGame(file.patter as Parameters<PatterEngine["loadGame"]>[0]);
    // On a stand-in registry the property values are the registry's, saved beside the
    // engine's part; loaded after it, so the reopened flows' bags are there to take them.
    if (this.registry && file.registry) this.registry.load(file.registry);
    this.session = this.engine.getFlow("main") ?? this.engine.openFlow("main");
    this.meddles = [];
    this.restoreScopes({ world: file.world ?? {}, ...(file.hostScopes ?? {}) });
    return report;
  }

  /**
   * A NEW RUN (design/engine-server.md 4.2): the world restarts, and the
   * durable half comes with it.
   *
   * What a designer is testing here is a returning player, which is the
   * ordinary daily event in a venue and not a recovery path: at run end the
   * server keeps the player's pocket and the installation's memory, and at run
   * start it writes them into a fresh world. This does exactly that, through
   * the verbs a game would call: `saveDurable` on the flow and the engine,
   * reset, `loadDurable`, and `openFlow` with the pocket.
   *
   * @world is untouched, and so is every other host scope (`@player`, ...).
   * They are the host's containers, not the engine's, and neither this nor
   * Forget everyone is the game's business (4.2).
   */
  newRun(): void {
    // Keep everything durable BEFORE the reset, while it still exists.
    const pocket = this.session.saveDurable();
    const memory = this.engine.saveDurable();
    const hosts = { world: this.worldValues(), ...this.hostValues() };

    this.engine.reset();
    this.engine.loadDurable(memory);
    // openFlow REPLACES the name, on the run's seed with its clocks at zero,
    // and the pocket goes in on top of the defaults.
    this.session = this.engine.openFlow("main", { durable: pocket });
    this.restoreScopes(hosts);
    // Patter starts the run over too: its flows close, and its own properties go back to where
    // they began. @world stays the game's, as above.
    this.performer?.reset();
    for (const [name, value] of Object.entries(this.patterStart)) {
      try { this.registry!.set("patter", name, value); } catch { /* declared away: dropped */ }
    }
    this.meddles = [];
  }

  /** How many properties the last `perform` step changed. */
  lastPerformWrites = 0;

  /** The author's pokes (State tab) and a Patter scene's writes, interleaved
   *  into the record. */
  private meddles: (MeddleEntry | SceneWriteEntry)[] = [];

  /** The session's retained event log, oldest first, with the author's own
   *  pokes interleaved where they happened - the journal must not silently
   *  lie about who wrote what. */
  get log(): readonly BoardLogEntry[] {
    if (this.meddles.length === 0) return this.session.log();
    return [...this.session.log(), ...this.meddles].sort((a, b) => a.seq - b.seq);
  }

  /** Poke a property AS THE AUTHOR, on the record: sets it and journals a
   *  meddle entry (a Board-side synthetic - the game never did this, so it is
   *  never a trace event). `label` is the state strip's display name. */
  meddle(path: string, value: ScalarValue, label: string): void {
    let prev: ScalarValue | undefined;
    try { prev = this.session.getProperty(path); } catch { /* undeclared: no prev */ }
    this.session.setProperty(path, value);
    this.meddles.push({ type: "meddle", seq: this.syntheticSeq(), label, ...(prev !== undefined ? { prev } : {}), value });
  }

  /** A seq between the last logged event and the next: fractional, and each
   *  further synthetic entry halves the remaining gap so a run of them stays
   *  ordered without ever reaching the next integer seq. */
  private syntheticSeq(): number {
    const logged = this.session.log();
    const base = logged.length > 0 ? logged[logged.length - 1]!.seq : 0;
    const prevSeq = this.meddles[this.meddles.length - 1]?.seq ?? 0;
    return prevSeq > base ? prevSeq + (Math.ceil(prevSeq) - prevSeq) / 2 : base + 0.5;
  }

  /**
   * Run a step of a card's Patter scene (the Performer's start or choose) ON
   * THE RECORD: Patter writes straight to the shared registry, so the engine's
   * log never sees it, and the Journal left out what the scene wrote (the
   * hands-on review, 2026-10). Every property the step changed is journalled
   * as the scene's. Patter's own scope (visits and the like) is its
   * bookkeeping, not the story, and is left out.
   */
  perform<T>(scene: string, step: () => T): T {
    this.lastPerformWrites = 0;
    if (!this.registry) return step();
    const before = this.registry.save();
    const result = step();
    const after = this.registry.save();
    for (const [scope, values] of Object.entries(after)) {
      if (scope === "patter") continue;
      for (const [name, value] of Object.entries(values)) {
        const prev = before[scope]?.[name];
        if (JSON.stringify(prev) === JSON.stringify(value)) continue;
        this.meddles.push({ type: "sceneWrite", seq: this.syntheticSeq(), scene, label: `@${scope}.${name}`, ...(prev !== undefined ? { prev } : {}), value });
        this.lastPerformWrites++;
      }
    }
    return result;
  }

  /** Every box in the bundle with its tag groups, for the box navigator and
   *  the filter bar. */
  boxes(): BoxInfo[] {
    return this.bundle.boxes.map((box) => ({
      gameId: box.gameId ?? box.id,
      ...(box.title !== undefined ? { title: box.title } : {}),
      // The groups the box can be filtered by: its own, and the project map's when
      // it is on the map (design/project-map-contract.md 3.1).
      groups: groupsOfBox(this.bundle, box).map((g) => ({
        gameId: g.gameId ?? g.id,
        values: g.tags.map((t) => t.gameId ?? t.id),
      })),
    }));
  }

  /** The hand's latest deal on this run, as a WhyNot; undefined until it has
   *  been dealt. The latest deal is the one that explains what is on the table
   *  there now; an earlier one's reasons are history. Read from the session's
   *  own record, which the engine keeps whole (eligible cards it could not fit
   *  are marked "capped", not dropped), so a deal's `@hand` conditions, its
   *  hand size and the copies held elsewhere all count, as a box-wide peek's
   *  cannot. */
  whyNot(handGameId: string): WhyNot | undefined {
    const log = this.log;
    for (let i = log.length - 1; i >= 0; i--) {
      const e = log[i]!;
      if (e.type !== "deal" || e.hand !== handGameId) continue;
      const here = (this.session.board()[handGameId] ?? []).map((c) => c.gameId);
      return whyNotOf(e.cards, (id) => this.cardLabels.get(this.cardKey(id)) ?? { gameId: id }, here, e.turn);
    }
    return undefined;
  }

  /** Every hand the bundle declares - the valid hands for this board,
   *  listable before anything is dealt. */
  hands(): HandView[] {
    const out: HandView[] = [];
    for (const box of this.bundle.boxes) {
      const templatesById = new Map(box.handTemplates.map((t) => [t.id, t]));
      const groups = groupsOfBox(this.bundle, box);
      const tagNames = new Map(groups.flatMap((g) => g.tags.map((t) => [t.id, t.gameId ?? t.id] as const)));
      const groupNames = new Map(groups.map((g) => [g.id, g.gameId ?? g.id]));
      for (const hand of box.hands) {
        const template = hand.template !== undefined ? templatesById.get(hand.template) : undefined;
        // The hand's whole slice, by name: the template's fixed bindings (or
        // the rule's) overlaid with the instance's chosen tags.
        const bound: Record<string, string> = {};
        for (const [g, t] of Object.entries({
          ...(template?.bindings ?? hand.rule?.bindings ?? {}),
          ...(hand.chosen ?? {}),
        })) {
          bound[groupNames.get(g) ?? g] = tagNames.get(t) ?? t;
        }
        out.push({
          id: hand.id,
          gameId: hand.gameId ?? hand.id,
          ...(hand.title !== undefined ? { title: hand.title } : {}),
          tags: bound,
          box: box.gameId ?? box.id,
          boxId: box.id,
        });
      }
    }
    return out;
  }

  /** Every box's clock (schema 3.4), for the Board's turn drill-down.
   *  `seconds` comes with a TIMED box (design/engine-server.md 4.8), which is
   *  what lets the dial say the unit and offer steps of time. */
  clocks(): { box: string; turn: number; seconds?: number }[] {
    return this.bundle.boxes.map((box) => {
      const gameId = box.gameId ?? box.id;
      return {
        box: gameId, turn: this.session.turn(gameId),
        ...(box.turn?.seconds !== undefined ? { seconds: box.turn.seconds } : {}),
      };
    });
  }

  /** The Board's Next Turn: every box's clock advances together (concept A);
   *  plays advance their own box's clock as configured. */
  nextTurn(): void {
    for (const box of this.bundle.boxes) this.session.advanceTurns(box.gameId ?? box.id, 1);
  }

  /** A card reference - a gameId off a trace event, or the internal id a
   *  Board surface holds - as the internal id the maps are keyed by (4.4). */
  private cardKey(ref: string): string {
    return this.cardHomes.has(ref) ? ref : this.cardIdsByGameId.get(ref) ?? ref;
  }

  /** A card's box and deck, for revealing it in the editor. */
  home(cardRef: string): { box: string; deck: string; card: string } | undefined {
    return this.cardHomes.get(this.cardKey(cardRef));
  }

  /** A card's box, as the gameId the clocks and journal speak. */
  boxOf(cardRef: string): string | undefined {
    return this.cardBoxes.get(this.cardKey(cardRef));
  }

  /** A card's display label (log rows, why-panels). */
  label(cardRef: string): { gameId: string; title?: string } {
    return this.cardLabels.get(this.cardKey(cardRef)) ?? { gameId: cardRef };
  }

  /** A card face from its gameId, which is how a game's board snapshot names
   *  what a hand holds (Live mode). A gameId this bundle does not know (the
   *  game is on a different build) still gets a face, named by the gameId. */
  faceByGameId(gameId: string, from: string): DealtView {
    const id = this.cardIdsByGameId.get(gameId);
    const label = id !== undefined ? this.cardLabels.get(id) : undefined;
    if (id === undefined || label === undefined) return { id: gameId, gameId, from };
    return { id, gameId, ...(label.title !== undefined ? { title: label.title } : {}), from };
  }

  /** Deal every hand, returning each hand's contents (the board: an
   *  all-hands dealMany's dealt slice IS the whole board). */
  dealAll(): { hand: string; cards: DealtView[] }[] {
    const board = this.session.dealMany();
    return Object.entries(board).map(([hand, cards]) => ({
      hand,
      cards: cards.map((c) => ({
        id: c.id, gameId: c.gameId,
        ...(c.title !== undefined ? { title: c.title } : {}),
        ...(c.purpose !== undefined ? { purpose: c.purpose } : {}),
        from: hand,
      })),
    }));
  }

  /** cardId -> everything its condition (and its deck's gate) reads, from the
   *  compiled ASTs. Built once; the ripple's attribution key. */
  private reads?: Map<string, Set<string>>;
  private readsOf(cardRef: string): Set<string> {
    if (!this.reads) {
      this.reads = new Map();
      for (const box of this.bundle.boxes) {
        for (const deck of box.decks) {
          const gate = astRefs((deck.condition as { ast?: unknown } | undefined)?.ast);
          for (const card of deck.cards) {
            const refs = astRefs((card.condition as { ast?: unknown } | undefined)?.ast);
            for (const r of gate) refs.add(r);
            this.reads.set(card.id, refs);
          }
        }
      }
    }
    return this.reads.get(this.cardKey(cardRef)) ?? new Set();
  }

  /** seq of a play entry -> the hand it was played out of, recorded at the
   *  callsite (see attributeRipple's note on why the trace cannot carry it).
   *  Session-lifetime, like the log it annotates. */
  private playedFrom = new Map<number, string>();

  /** Play through the Table so the ripple learns the hand. */
  play(cardId: string, outcomeGameId: string, from: string): void {
    this.session.play(cardId, outcomeGameId, from);
    const last = [...this.log].reverse().find((e) => e.type === "play");
    if (last !== undefined) this.playedFrom.set(last.seq, from);
  }

  /** The consequences of the play at `index` in `entries` (the ripple). */
  rippleFor(entries: readonly BoardLogEntry[], index: number): RippleItem[] {
    const entry = entries[index];
    const from = entry !== undefined ? this.playedFrom.get(entry.seq) : undefined;
    return attributeRipple(entries, index, (c) => this.readsOf(c), from);
  }

  outcomes(cardId: string, from: string): { gameId: string; title?: string; purpose?: string; available: boolean }[] {
    return this.session.outcomes(cardId, from).map((o) => ({
      gameId: o.gameId,
      ...(o.title !== undefined ? { title: o.title } : {}),
      ...(o.purpose !== undefined ? { purpose: o.purpose } : {}),
      available: o.available,
    }));
  }

  /** The declared state a writer pokes: @world, @story, the game's other host
   *  scopes (`@player`, ...), and tag properties (the ones that visibly change
   *  an ask). Read live. */
  stateRows(): StateRow[] {
    const rows: StateRow[] = [];
    const readable = (path: string): ScalarValue | undefined => {
      try { return this.session.getProperty(path); } catch { return undefined; }
    };
    const push = (path: string, label: string, scope: string, decl: { type: string; stages?: string[] }): void => {
      const value = readable(path);
      if (value === undefined) return;
      rows.push({
        path, label, scope, value, editable: decl.type !== "flags",
        ...(decl.type === "quality" && decl.stages !== undefined ? { stages: decl.stages } : {}),
      });
    };
    for (const decl of hostScopeDecls(this.bundle, "world")) push(`world.${decl.name}`, decl.name, "world", decl);
    for (const decl of this.bundle.story.properties) push(`story.${decl.name}`, decl.name, "story", decl);
    for (const h of bundleHostScopes(this.bundle)) {
      if (h.token === "world") continue;
      for (const decl of h.declarations ?? []) push(`${h.token}.${decl.name}`, decl.name, h.token, decl);
    }
    // The other engines, stood in (patterkit design/shared-scopes.md): a tester pokes
    // `@patter.visits` to see what a card gated on it does, exactly as they poke @world.
    for (const scope of this.standIns) {
      for (const decl of scope.declarations ?? []) push(`${scope.token}.${decl.name}`, decl.name, scope.token, decl);
    }
    // The tag rows' owner segment, from the shared rule (4.4): the tag's
    // gameId, or "<boxGameId>/<tagGameId>" where two boxes name a tag the same
    // way. The LABEL carries whichever the path does, so a designer looking at
    // two "docks.danger" rows can see which box each belongs to - and so that
    // what the strip shows is an address the engine would accept, which is the
    // whole point of one grammar.
    const values = valueAddresses(this.bundle);
    const tagRows = (group: TagGroup): void => {
      for (const tag of group.tags) {
        const owner = values.print.get(tag.id) ?? effectiveGameId(tag);
        for (const decl of tag.properties ?? []) {
          push(`value.${owner}.${decl.name}`, `${owner}.${decl.name}`, group.gameId ?? group.id, decl);
        }
      }
    };
    // The project map's zones once, first: one value each, whichever boxes'
    // hands stand in them (design/project-map-contract.md 3.3).
    if (this.bundle.map !== undefined) tagRows(this.bundle.map.group);
    for (const box of this.bundle.boxes) {
      for (const group of box.tagGroups) tagRows(group);
      // Deck QUALITIES join the strip: a spine is exactly the state a tester
      // jumps around ("what do the late cards look like at 'resolved'?"),
      // where a deck's booleans are latches that play sets, and listing all
      // of those would bury the strip. The full deck state stays visible
      // through the trace when a play writes it.
      for (const deck of box.decks) {
        for (const decl of deck.properties ?? []) {
          if (decl.type !== "quality") continue;
          push(`deck.${effectiveGameId(deck)}.${decl.name}`, `${effectiveGameId(deck)}.${decl.name}`, effectiveGameId(box), decl);
        }
      }
    }
    return rows;
  }
}

/** "a", "a and b", "a, b, and c" (the Oxford comma, house style). */
function andList(items: readonly string[]): string {
  if (items.length <= 2) return items.join(" and ");
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/** Properties named when there are a few, counted when there are more. */
function properties(list: readonly { path: string }[], one: string, many: string): string {
  if (list.length <= 3) return `${andList(list.map((p) => `@${p.path}`))} ${list.length === 1 ? one : many}`;
  return `${list.length} properties ${many}`;
}

/**
 * What a restore cost, as the sentence the Board's toast says, or undefined
 * when it cost nothing worth saying. A save from another build of the same
 * project restores with drift reported, never refused (design/engine-server.md
 * 4.9): cards that left their hands, properties dropped, defaulted or reset to
 * their default. A different version or hash alone is not a loss, and is not
 * said.
 */
export function loadReportNote(report: LoadReport): string | undefined {
  const parts: string[] = [];
  const evicted = report.evicted.length;
  if (evicted > 0) parts.push(`${evicted === 1 ? "1 card" : `${evicted} cards`} left ${evicted === 1 ? "its hand" : "their hands"}`);
  if (report.droppedProperties.length > 0) parts.push(properties(report.droppedProperties, "was dropped", "were dropped"));
  if (report.defaultedProperties.length > 0) parts.push(properties(report.defaultedProperties, "took its default", "took their defaults"));
  if (report.retypedProperties.length > 0) parts.push(properties(report.retypedProperties, "no longer fit and was reset", "no longer fit and were reset"));
  const cooldowns = report.droppedCooldowns.length + report.droppedSpent.length;
  if (cooldowns > 0) parts.push(`${cooldowns === 1 ? "1 cooldown" : `${cooldowns} cooldowns`} for cards no longer in this build ${cooldowns === 1 ? "was" : "were"} dropped`);
  if (parts.length === 0) return undefined;
  return `The save didn't fit this build exactly. ${capitalise(andList(parts))}.`;
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Parse a poked value from text: JSON5-ish scalar, else the raw string. */
export function coerceStateInput(raw: string): ScalarValue {
  const t = raw.trim();
  if (t === "true") return true;
  if (t === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return raw;
}

// --- the ripple (design/board-ripple.md) -------------------------------------
// Cross-box causality derived FROM THE LOG at render time: a play's writes are
// the contiguous write entries logged just before it, its candidates are the
// deal/evict entries of the refresh just after it, and attribution is the
// intersection of a candidate's read-set with those writes - plus the one
// honest non-read rule, the freed slot.

/** Every `scope.name` a compact compiled AST reads: `["sv", scope, name]`
 *  nodes, collected recursively. Tolerant of shapes it does not know. */
export function astRefs(ast: unknown): Set<string> {
  const out = new Set<string>();
  const walk = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    if (node[0] === "sv" && typeof node[1] === "string" && typeof node[2] === "string") {
      out.add(`${node[1]}.${node[2]}`.toLowerCase());
      return;
    }
    for (const part of node) walk(part);
  };
  walk(ast);
  return out;
}

export interface RippleItem {
  kind: "dealt" | "left";
  card: string;
  hand: string;
  why: "reads" | "slot";
  /** The seq of the deal/evict entry this item came from: the journal uses it
   *  to suppress the flat row that would tell the same event twice. */
  seq: number;
}

/** The consequences of the play at `playIndex` in `entries` (its position,
 *  not its seq). `playedFrom` is the hand the card was played out of - the
 *  HOST records it at the play() callsite, because the cross-runtime trace
 *  format does not carry it (adding it there is a four-runtime fixture
 *  change, the noted upgrade path if live mode ever wants slot attribution).
 *  Pure: the log in, the attributed items out. */
export function attributeRipple(
  entries: readonly BoardLogEntry[], playIndex: number, readsOf: (cardId: string) => Set<string>,
  playedFrom?: string,
): RippleItem[] {
  const play = entries[playIndex];
  if (play === undefined || play.type !== "play") return [];

  // The play's writes: contiguous write entries immediately before it.
  const writes = new Set<string>();
  for (let i = playIndex - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.type !== "write") break;
    writes.add(e.path.toLowerCase());
  }

  const reads = (card: string): boolean => {
    for (const ref of readsOf(card)) if (writes.has(ref)) return true;
    return false;
  };

  // The refresh: deal/evict entries after the play, up to the next boundary
  // (a meddle - the author's own poke - is a boundary too: what follows it is
  // the poke's doing, not this play's).
  const items: RippleItem[] = [];
  for (let i = playIndex + 1; i < entries.length; i++) {
    const e = entries[i]!;
    if (e.type === "play" || e.type === "write" || e.type === "turns" || e.type === "meddle" || e.type === "sceneWrite") break;
    if (e.type === "deal") {
      for (const c of e.cards) {
        if (c.verdict !== "dealt") continue;
        if (reads(c.id)) items.push({ kind: "dealt", card: c.id, hand: e.hand, why: "reads", seq: e.seq });
        else if (playedFrom !== undefined && e.hand === playedFrom) items.push({ kind: "dealt", card: c.id, hand: e.hand, why: "slot", seq: e.seq });
      }
    } else if (e.type === "evict") {
      // An eviction is a consequence only through reads: a claim moving or a
      // hand condition is the board reshuffling, not this play speaking.
      if (reads(e.card)) items.push({ kind: "left", card: e.card, hand: e.hand, why: "reads", seq: e.seq });
    }
  }
  return items;
}

// --- the journal plan (design/board-legibility.md piece 3) ---------------------
// The log is the record; the journal is a TELLING of it. One play narrated
// itself two or three times - the "and so" rows under the play AND flat
// dealt/left rows for the same events, with the play's writes printed above
// the play that caused them. The plan regroups at render time: a play carries
// its writes and its consequences; an attributed deal/evict never renders
// flat again; a full every-box turn advance collapses to one row. The stored
// log is untouched (its order is the four-runtime trace contract).

/** The author's own poke from the State tab, as a journal entry. Board-side
 *  and synthetic - never a trace event, because the game never did this - so
 *  the journal stays a complete causal record instead of silently lying. */
export interface MeddleEntry {
  type: "meddle";
  seq: number;
  /** The state strip's own label for the property ("heat", "docks.patrolled"). */
  label: string;
  prev?: ScalarValue;
  value: ScalarValue;
}

/** What a card's Patter scene wrote, as a journal entry: Board-side and
 *  synthetic, like a meddle, since Patter's writes are not the engine's. */
export interface SceneWriteEntry {
  type: "sceneWrite";
  seq: number;
  /** The scene's card, by id or gameId (the Board's label resolves either). */
  scene: string;
  /** The property, as `@scope.name`. */
  label: string;
  prev?: ScalarValue;
  value: ScalarValue;
}

export type BoardLogEntry = LogEntry | MeddleEntry | SceneWriteEntry;

type WriteE = Extract<LogEntry, { type: "write" }>;
type TurnsE = Extract<LogEntry, { type: "turns" }>;

export type JournalItem =
  | { kind: "entry"; entry: BoardLogEntry }
  | { kind: "play"; index: number; entry: Extract<LogEntry, { type: "play" }>; writes: WriteE[]; ripple: RippleItem[] }
  | { kind: "turns"; entries: TurnsE[]; uniform?: number };

export function journalPlan(
  entries: readonly BoardLogEntry[],
  rippleFor: (index: number) => RippleItem[],
  boxCount: number,
): JournalItem[] {
  // First pass: every play's ripple, and which deal/evict entries it covers.
  const ripples = new Map<number, RippleItem[]>();
  const coveredDeal = new Map<number, Set<string>>();
  const coveredEvict = new Set<number>();
  entries.forEach((e, i) => {
    if (e.type !== "play") return;
    const ripple = rippleFor(i);
    ripples.set(i, ripple);
    for (const item of ripple) {
      if (item.kind === "dealt") {
        const set = coveredDeal.get(item.seq) ?? new Set<string>();
        set.add(item.card);
        coveredDeal.set(item.seq, set);
      } else {
        coveredEvict.add(item.seq);
      }
    }
  });

  const items: JournalItem[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    switch (e.type) {
      case "write": {
        // Contiguous writes running straight into a play are the play's: the
        // play item tells them, indented under their cause.
        let j = i;
        while (j < entries.length && entries[j]!.type === "write") j++;
        if (entries[j]?.type !== "play") items.push({ kind: "entry", entry: e });
        break;
      }
      case "play": {
        const writes: WriteE[] = [];
        for (let j = i - 1; j >= 0 && entries[j]!.type === "write"; j--) writes.unshift(entries[j] as WriteE);
        items.push({ kind: "play", index: i, entry: e, writes, ripple: ripples.get(i) ?? [] });
        break;
      }
      case "turns": {
        // A full every-box advance is one beat, not one per clock. A partial
        // run (a lone per-box +1, or a game advancing some clocks) keeps its
        // own rows; a single-box project has nothing to collapse.
        const run: TurnsE[] = [];
        let j = i;
        while (j < entries.length && entries[j]!.type === "turns") { run.push(entries[j] as TurnsE); j++; }
        if (run.length === boxCount && boxCount > 1) {
          const uniform = run.every((t) => t.turn === run[0]!.turn) ? run[0]!.turn : undefined;
          items.push({ kind: "turns", entries: run, ...(uniform !== undefined ? { uniform } : {}) });
        } else {
          for (const t of run) items.push({ kind: "entry", entry: t });
        }
        i = j - 1;
        break;
      }
      case "deal": {
        const covered = coveredDeal.get(e.seq);
        if (covered === undefined) { items.push({ kind: "entry", entry: e }); break; }
        // Attributed cards were told under their play; only coincidences keep
        // a flat row. A deal fully told falls away.
        const rest = e.cards.filter((c) => c.verdict !== "dealt" || !covered.has(c.id));
        if (rest.some((c) => c.verdict === "dealt")) items.push({ kind: "entry", entry: { ...e, cards: rest } });
        break;
      }
      case "evict": {
        if (!coveredEvict.has(e.seq)) items.push({ kind: "entry", entry: e });
        break;
      }
      default:
        items.push({ kind: "entry", entry: e });
    }
  }
  return items;
}

/** The hands whose contents changed between two boards: what pulses. */
export function diffBoards(
  before: readonly { hand: string; cards: readonly { id: string }[] }[],
  after: readonly { hand: string; cards: readonly { id: string }[] }[],
): Set<string> {
  const key = (cards: readonly { id: string }[]): string => cards.map((c) => c.id).sort().join("|");
  const was = new Map(before.map((b) => [b.hand, key(b.cards)]));
  const changed = new Set<string>();
  for (const b of after) {
    if ((was.get(b.hand) ?? "") !== key(b.cards)) changed.add(b.hand);
    was.delete(b.hand);
  }
  for (const [hand, k] of was) if (k !== "") changed.add(hand);
  return changed;
}
