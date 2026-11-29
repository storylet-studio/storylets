// ---------------------------------------------------------------------------
// The typed IPC contract between main and renderer - the ONE surface the two
// sides share (Patterpad's shared/api.ts discipline). The renderer never
// touches fs, ops or Node; main never touches the DOM. DTOs are trimmed,
// display-ready projections of the source project.
// ---------------------------------------------------------------------------

import type { Bundle, LoadReport, PlayRung, PropertyType, SaveFile, ScalarValue } from "@storylet-studio/model";
import type { JobProgress } from "@wildwinter/app-shell/job";
import type { BoxKit, CoverageOrder, CoverageReport, DeclaredField, FieldUsage, GameKit, PropertyUsage, ReplaceHit, ReplaceOptions } from "@storylet-studio/ops";
import type { IssueFix } from "@storylet-studio/compiler";
import type { TraceEvent } from "@storylet-studio/runtime";   // Live Link: the frames carry the runtime's own events

// The updater's wire shapes are the shell's; re-exported so preload, renderer and
// main all read one definition rather than three that can drift.
import type { UpdaterDownloadProgress, UpdaterPromptOptions, UpdaterReadyInfo } from "@wildwinter/app-shell/updater";
export type { UpdaterDownloadProgress, UpdaterPromptOptions, UpdaterReadyInfo };
import type { AppPrompt } from "@wildwinter/app-shell/prompt-channels";
export type { AppPrompt };
// The command palette's rows are the shell's flattened menu (app-shell palette-main).
import type { MenuCommand as PaletteCommand } from "@wildwinter/app-shell/menu";
import type { WhatsNewState } from "@wildwinter/app-shell/whats-new-main";
export type { PaletteCommand };

export type { CoverageOrder, CoverageReport } from "@storylet-studio/ops";
// Find: the Property and Replace tabs carry the ops types across unchanged.
export type { DeclaredField, FieldUsage, PropertyUsage, ReplaceHit, ReplaceOptions } from "@storylet-studio/ops";
export type { JobProgress } from "@wildwinter/app-shell/job";
import type { ThemeChoice } from "@wildwinter/app-shell/theme";

/** The long-job progress channel. Declared HERE, not imported from
 *  @wildwinter/app-shell/job, because the preload is sandboxed: a bare module
 *  specifier in that bundle cannot be resolved at runtime and the whole preload
 *  fails to load, which takes window.studio with it. api.ts is a relative
 *  import, so it bundles.
 *
 *  jobs.test.ts asserts this equals the kit's JOB_PROGRESS, so the two cannot
 *  drift apart in silence. */
export const JOB_PROGRESS_CHANNEL = "job:progress";

/** A different project is now open. Sent to every tool window that shows
 *  something about the project (the satellite registry in main/windows.ts), so
 *  none of them is left describing one that has gone. Declared here for the
 *  same reason as the channel above: the preload is sandboxed. */
export const PROJECT_CHANGED = "project:changed";

/**
 * How a canvas is named when a comment marker is anchored to it.
 *
 * A deck's node canvas is named by the DECK ID, which is already unique. A box's
 * map has no id of its own, so it borrows the box's behind this prefix. Both
 * sides build the name, so it lives in the contract rather than in either of
 * them: `canvasId()` below is the only thing that should ever concatenate it.
 */
export const MAP_CANVAS = "map:";

/** The canvas name for a deck's node canvas, or a box's map. */
export const canvasId = (ref: { kind: "deck"; deck: string } | { kind: "map"; box: string }): string =>
  (ref.kind === "deck" ? ref.deck : `${MAP_CANVAS}${ref.box}`);

/** The colour theme: the family's, from app-shell (Follow System, Light, Dark,
 *  Parchment), shared with Patterpad since the October 2026 UI review. The
 *  store carries a retired Chambray, Indigo, Linen or Baize across on read. */
export type { ThemeChoice };

/** A project in Open Recent: where it is, and what it calls itself.
 *
 *  The name is not derivable from the path (app-shell 0.25.0). A project is
 *  called what its own file says, so two of them can sit in folders named
 *  `draft`, and one can be renamed without moving. Optional because the path is
 *  the identity: an entry recorded before its name was known still works. */
export interface RecentProject {
  path: string;
  name?: string;
}

export interface StudioState {
  theme: ThemeChoice;
  recents: RecentProject[];
  /** Open-where-you-left-off: the last project dir, and the page inside it. */
  lastProject?: string;
  lastPlace?: LastPlace;
  /** Side-pane state (remembered, Patterpad's model): open/closed + dragged
   *  widths in px (absent = the default width). */
  panes: PaneState;
  /** Auto-rebuild: re-export the .storyletsc bundle on change so it never goes
   *  stale (Patterpad's Auto Rebuild). Off by default. */
  autoRebuild: boolean;
  /** How the centre lists its contents (cards / decks): as cards or a table.
   *  Remembered per user, shared across deck + box centres. */
  viewMode: ViewMode;
  /** The Board floats over the editor (always-on-top), Patterpad's Play
   *  pin. Default true; remembered. */
  boardPinned: boolean;
  /** The editor opens each card as the Board plays it. Default FALSE: the Board
   *  MARKS rather than navigates (graphical-views 2), and an editor that jumped
   *  under you mid-playthrough is the disruption that rule exists to avoid. An
   *  author who wants it says so, and is remembered. */
  boardFollow: boolean;
  /** The Board's List | Map choice for the OPEN project (remembered per
   *  project, keyed main-side). Defaults to "map": a project that never chose
   *  opens on its map, and the Board falls back to List when it has none. */
  boardView: "list" | "map";
  /** Which box the Board's navigator was watching, per project: a box gameId,
   *  "" for an explicitly chosen Everything, absent when never chosen (the
   *  Board's default rule decides). */
  boardBox?: string;
  /** The Find window's pin (Patterpad's search tool window). Default true. */
  searchPinned: boolean;
  /** The Coverage window's pin. Default true, like its siblings. */
  coveragePinned: boolean;
  /** The Coverage window's card table: least reached first (the default) or
   *  deck order. Remembered once the author switches, as Patterpad's is. */
  coverageOrder: CoverageOrder;
  /** The Links window's pin. Default true, like its siblings. */
  linksPinned: boolean;
  /** The Fields window's pin. Default true, like its siblings. */
  fieldsPinned: boolean;
  /** The Extensions window floats over the editor (default true). */
  extensionsPinned: boolean;
  /** The Fields window follows the editor's selection (Pattershot's brief, H1). On by default: following is
   *  what the window is for; off holds it on one item. */
  fieldsFollow: boolean;
  /**
   * Who is commenting: stamped on each message they post.
   *
   * In the APP's state, never the project's, which is Patterpad's rule adopted
   * whole: a name belongs to the person at the keyboard, not to the work, and a
   * project that carried one would hand it to whoever opened the file next.
   * Absent until they say (or skip).
   */
  identity?: { name: string; email?: string };
  /** Review ▸ Show Resolved Comments. Off by default: a resolved thread is done. */
  showResolved: boolean;
  /** Review ▸ Review Feedback: the walk's bar is up. A remembered MODE, as it is
   *  in Patterpad, so a reviewer who closed the app mid-pass comes back to it. */
  reviewWalk: boolean;
  /** View ▸ Coverage Overlay: the canvases wear the last run's coverage. A
   *  remembered mode, like the feedback walk. */
  coverageOverlay: boolean;
  /** Remembered helper-window bounds (Patterpad's shape); absent = default
   *  size, centred. Reset View clears them. */
  boardBounds?: WindowBounds;
  searchBounds?: WindowBounds;
  linksBounds?: WindowBounds;
  coverageBounds?: WindowBounds;
  fieldsBounds?: WindowBounds;
  /** Expanded nav nodes (disclosure is the user's, not the focus's). */
  navExpanded?: string[];
  /** How each person looks at a project map (MapLayerPrefs), keyed by the
   *  map's zone group id, which names one project's map. Replaced `mapGroups`
   *  (which of a box's maps it was showing) when the per-box maps gave way to
   *  the project map: there is one map now, and the choice left to a person is
   *  what of it to look at. */
  mapLayers?: Record<string, MapLayerPrefs>;
  /** Group by on the card views, per box (keyed by box id): what its Contents
   *  tab and its decks' cards are grouped by. A person's way of looking, like
   *  the layers above, so it is never written to the project. Absent is the
   *  default, Deck on Contents and None on a deck (card-groups.ts). */
  cardGroups?: Record<string, CardGroupPrefs>;
  /** Where each canvas was looking, keyed by view ("node:<deck>",
   *  "map:<box>:<group>"). UI memory like the pane widths: reopening on the page
   *  you left (rule 13) is half the trick if the map reopens zoomed out to
   *  everything. Capped and pruned by the renderer, never merged, never a shard. */
  canvasCameras?: Record<string, { x: number; y: number; scale: number }>;
}

/**
 * The page the author had open when they last closed the app (structure rule 13).
 *
 * UI memory, like the pane widths: it belongs to the person, not to the project, so
 * it lives in the user's state and never in a shard. The DOCUMENT and its TAB, not
 * merely the deck: coming back to a box's Map or a card's Outcomes is the point.
 *
 * Deliberately loose strings rather than the renderer's Focus / Inspected unions,
 * which are renderer types: this crosses the bridge, it is read back from a file
 * that an older or newer version may have written, and everything in it is checked
 * against the project on the way in.
 */
export interface LastPlace {
  focus: { kind: string; box?: string; deck?: string };
  inspected?: {
    kind: string; box?: string; deck?: string; card?: string;
    template?: string; hand?: string; group?: string;
  };
  /** The open document's tab ("map" on a box, "outcomes" on a card). */
  tab?: string;
  /** Written by a build whose hand page leads with its Cards tab. A hand place
   *  without it was left on the old page, whose first tab was Dealing, so its
   *  tab is not restored once: see `restoredPlace` in navigation.ts. */
  handCards?: boolean;
}

/** The centre's view of a collection. "node" is the deck's canvas: an ordinary
 *  view, not a mode - which is why it lives here beside the other two rather
 *  than in a state of its own. Only the deck offers it.
 *
 *  The MAP is not here: a box page is tabbed rather than switched (Contents /
 *  Dealing / Tags / ...), so the box's map is one of those tabs and its state is
 *  the document's tab, not this. */
export type ViewMode = "cards" | "table" | "node";

/** A helper window's remembered rectangle. */
export interface WindowBounds { x?: number; y?: number; width: number; height: number }

export interface PaneState {
  nav: boolean;
  inspector: boolean;
  navW?: number;
  inspW?: number;
}

/**
 * Which canvas a furniture call is about. A plain shape rather than the ops
 * `CanvasRef` type: this crosses the bridge, so it is structural and checked on
 * the far side like everything else here.
 */
export type CanvasRefDto = { kind: "deck"; deck: string } | { kind: "map" };

/** One frame on a canvas: a titled band behind the content. */
export interface FrameDto {
  id: string;
  x: number; y: number; w: number; h: number;
  title?: string;
  /** A furniture palette name (model's FURNITURE_COLOURS), never a hex value:
   *  the theme decides what it looks like. */
  colour?: string;
  z?: number;
}

/** A canvas's furniture, in draw order (back to front). */
export interface CanvasFurnitureDto {
  frames: FrameDto[];
}

/** One message in a thread, as the editor shows it. */
export interface CommentMessageDto { author: string; ts: string; body: string }

/** One thread about one thing. */
export interface CommentDto {
  id: string;
  anchor: string;
  resolved?: boolean;
  /** Present when this thread is drawn as a marker on a canvas. */
  mark?: { canvas: string; x: number; y: number };
  messages: CommentMessageDto[];
}

/**
 * One comment marker as a canvas draws it (design/annotation.md 3).
 *
 * `item` is the thing it follows, absent when it sits on the canvas itself, and
 * that difference is already resolved here: the renderer should never have to
 * work out which kind it has, and `x`/`y` mean different things in the two cases
 * (an offset from the item, or canvas coordinates).
 */
export interface CommentMarkerDto {
  /** The thread's id: what to open, and what to move. */
  id: string;
  x: number;
  y: number;
  item?: string;
  /** How many unresolved messages, for the marker's own badge. Zero means the
   *  thread is resolved, which is drawn quietly rather than hidden: an author
   *  looking at a canvas should see that a place was discussed. */
  open: number;
  /** The first line of the first message: the hover, so a marker can be read
   *  without opening it. */
  gist: string;
  /** Who opened the thread. On the hover beside the gist, because "who is asking"
   *  is half of what a reviewer wants from a marker before deciding to open it. */
  author: string;
}

export interface Problem {
  severity: "error" | "warning";
  path: string;
  where?: string;
  /** Which field of `where` the problem is about, as the shard names it. The
   *  problems bar uses it to open the tab the problem is actually on. */
  field?: string;
  message: string;
  /** A one-click repair (storyletter.md section 4), raised by the compiler with
   *  the diagnostic so nothing here has to read a message back to work out what
   *  went wrong. Patterpad's `problem-fix` slot, with our two canonical fixes. */
  fix?: IssueFix;
  /** A Storylet extension's problem: the extension's id, and the check's own code ("required", "orphan"...),
   *  which the bar words it for the writer by (extension-problems.ts). */
  extension?: string;
  detail?: string;
}

export type { IssueFix } from "@storylet-studio/compiler";

export interface OutcomeDto {
  id: string;
  /** The effective host-facing name (pinned, else derived from title / id). */
  gameId: string;
  /** The raw pinned gameId, absent when the gameId is derived - lets the editor
   *  show a computed name as a placeholder rather than a typed-in value. */
  gameIdPinned?: string;
  title?: string;
  /** The outcome's story beat, first-class like a card's purpose. */
  purpose?: string;
  /** Gate condition source, when the outcome is gated. */
  gate?: string;
  /** Change lines for the read view, e.g. "@story.reputation ← ... - 1". */
  changes: string[];
  /** Template data the box's `outcomeFields` declares, shaped exactly as a
   *  card's `fields`: the values SET on this outcome, nothing for the rest. */
  fields: { name: string; value: string }[];
  /** How the card's paired Patter scene reaches this outcome (the project's `patter`): the
   *  scene's name, and one line per way in ("Option “Pay them off”"). Absent when the project
   *  isn't paired, the card has no scene, or nothing in the scene reaches this outcome. */
  patter?: { scene: string; via: string[] };
}

export interface CardDto {
  id: string;
  gameId: string;
  /** The name of the paired Patter project's scene this card plays (found by the card's Game ID, as
   *  the game finds it), shown on the card page. Absent when the project isn't paired or the published
   *  bundle has no such scene. */
  patterScene?: string;
  /** The raw pinned gameId, absent when the gameId is derived (see OutcomeDto). */
  gameIdPinned?: string;
  title?: string;
  /** The story beat - first-class, the card's body text. */
  purpose?: string;
  /** Condition source; absent = always eligible. */
  condition?: string;
  priority: number | string;
  redraw: string;
  /** Tags as gameIds: tag group -> tag names. */
  tags: { group: string; values: string[] }[];
  /** How often among cards of equal rank, as typed; blank = the Card
   *  template's (or 1). */
  weight?: string;
  /** How many slots of one hand, as typed; blank = the Card template's (or 1). */
  inOneHand?: string;
  /** Whether several hands may hold it: the card's own, or absent to follow
   *  the Card template. */
  acrossHands?: "one" | "any";
  /** Redraw comes from the Card template (or "always"), the card setting none. */
  redrawInherited?: true;
  /** Scarce across flows (design/shared-scarcity.md). Absent takes the deck's
   *  flag; set here it overrides the deck, which is how a single unique card
   *  stays in the content it belongs to. */
  shared?: boolean;
  /** The world cap when shared, as typed; blank = the per-flow limit. */
  sharedCopies: string;
  /** Its `never` spend outlives the run (design/engine-server.md 4.2). Absent
   *  takes the deck's flag, exactly as `shared` does. */
  durable?: boolean;
  fields: { name: string; value: string }[];
  outcomes: OutcomeDto[];
}

/** An outcome in editable source form (expressions as strings). */
export interface OutcomeEdit {
  /** Stable id (a fresh one for a new outcome). */
  id: string;
  gameId: string;
  title?: string;
  purpose?: string;
  /** Gate source; blank = ungated. */
  gate?: string;
  changes: { target: string; value: string }[];
  /** The outcome's template data, as a card edit's `fields`: a blank value
   *  deletes the key, and an outcome with none carries no `fields` at all. */
  fields?: { name: string; value: string }[];
}

/** A card edit in source form: only the keys present are applied. */
export interface CardEdit {
  /** Rename the host-facing gameId (slugged). */
  gameId?: string;
  title?: string;
  purpose?: string;
  /** Condition source; blank clears it. */
  condition?: string;
  /** Priority as typed: a number literal stays numeric, else an expression. */
  priority?: string;
  /** "always" | "never" | a turn count. */
  redraw?: string;
  /** Tags as gameIds. */
  tags?: { group: string; values: string[] }[];
  /** Weight as typed; blank follows the Card template. */
  weight?: string;
  /** In one hand as typed; blank follows the Card template. */
  inOneHand?: string;
  /** Across hands; null follows the Card template. Writing it clears the old
   *  `copies` a shard from before 1.0.0 may still hold. */
  acrossHands?: "one" | "any" | null;
  /** Scarce across flows; null clears the override back to the deck's flag. */
  shared?: boolean | null;
  /** The world cap as typed; blank clears it back to the per-flow limit. */
  sharedCopies?: string;
  /** Its `never` spend outlives the run; null clears the override back to the
   *  deck's flag (design/engine-server.md 4.2). */
  durable?: boolean | null;
  fields?: { name: string; value: string }[];
  outcomes?: OutcomeEdit[];
}

/** A declared property for the expr-editor catalogue. */
export interface ConditionProperty {
  scope: string;
  name: string;
  type: "boolean" | "number" | "string" | "enum" | "flags" | "quality";
  enumValues?: string[];
  /** A quality's ordered ladder. Separate from `enumValues` because the ORDER
   *  carries meaning: expr-editor lists stages in it, offers the ordering
   *  operators on it, and seeds an outcome to `advance()` because of it. */
  stages?: string[];
  /** `false`: read-only to the story (a host scope's property, or one on a read-only scope). */
  writable?: boolean;
  purpose?: string;
  /** Who declares it, when that is another tool (or the game) through the game's shared
   *  scopes folder ("Patter", "Game"): the pill's tip says so. Absent for this project's own. */
  owner?: string;
}

export interface DeckDto {
  id: string;
  gameId: string;
  /** The raw pinned gameId, absent when derived (see OutcomeDto). */
  gameIdPinned?: string;
  title?: string;
  purpose?: string;
  /** Deck gate source, when gated. */
  gate?: string;
  /** This pile is scarce across flows (design/shared-scarcity.md): every card
   *  in it is shared unless the card says otherwise. */
  shared?: boolean;
  /** Every `never` card in this pile is spent past the end of the run unless
   *  the card says otherwise (design/engine-server.md 4.2). */
  durable?: boolean;
  /** The deck's stored colour, a palette slot (model `DeckCanvas.colour`),
   *  once it has one: a deck's first rename stores the slot its old title
   *  hashed to, so it keeps its colour. Absent, the title's hash colours it. */
  colour?: number;
  /** @deck state declarations. */
  properties: PropertyDeclDto[];
  cards: CardDto[];
}

/** A deck edit: identity plus its Settings document (gate + @deck state). */
export interface DeckEdit {
  title?: string;
  gameId?: string;
  purpose?: string;
  /** Gate source; blank clears it. */
  gate?: string;
  /** Scarce across flows; false clears it (design/shared-scarcity.md). */
  shared?: boolean;
  /** Spent past the run; false clears it (design/engine-server.md 4.2). */
  durable?: boolean;
  properties?: PropertyDeclDto[];
}

export interface TemplateDto {
  id: string;
  gameId: string;
  /** What the designer calls this kind of hand ("Places in the village"):
   *  shown under each of its hands' titles. */
  title?: string;
  purpose?: string;
  /** Display lines: fixed bindings ("zone = docks") and holes ("npc = ?"). */
  bindings: string[];
  slots: string;
  /** How many hands instance this template. */
  instances: number;
}

export interface TagGroupDto {
  id: string;
  gameId: string;
  values: string[];
  /** The group is a MAP: its tags carry geometry and the box offers a Map tab
   *  (the spatial template of play). */
  spatial?: boolean;
  /** A PLACE AXIS for this box (ops place-axis.ts, the one definition): some
   *  hand in the box binds the group (a template's bindings or chooses, a
   *  standalone hand's rule, or a hole filled from a property), or it is the
   *  project map's zone group in a box on the map. A card's tag here decides
   *  which hands it can come up at, so the Where row, Group by and the hand
   *  page all read it as "where": a topic tagged `npc: gareth` is a card for
   *  the hand talking to Gareth, not a card that comes up anywhere. */
  placeAxis?: boolean;
}

/** The quality a stage edit is about: ops `StageTarget`, over the bridge.
 *  `box`, `deck` and `holder` are ids; `holder` names the tag group, tag, hand
 *  template or hand that declares an @hand property. */
export type StageTargetDto =
  | { kind: "property"; scope: "world" | "story" | "box" | "deck" | "hand" | (string & {}); name: string; box?: string; deck?: string; holder?: string }
  | { kind: "field"; box: string; template: "fields" | "outcomeFields"; name: string };

export interface FieldDeclDto {
  /** One of the field types (model `FIELD_TYPES`); a shard's older `string`
   *  arrives here as `text`, so it saves as `text`. */
  name: string;
  type: string;
  /** Display value of the declared default (raw string; coerced on save).
   *  Absent: none given, and the type's holds; for an enum, "" is none chosen. */
  default?: string;
  values?: string[];
  /** A quality field's ordered ladder. */
  stages?: string[];
  /** What the field is for: the Card template's Purpose, shown under the field's control. */
  purpose?: string;
}

/** A property declaration in editable form (default as a display string). */
export interface PropertyDeclDto {
  name: string;
  type: string;
  /** Display value of the declared default. Absent: none given, and the type's
   *  holds (false, 0, the first value or stage), which the compiler writes into
   *  the bundle. */
  default?: string;
  values?: string[];
  /** A quality's ordered ladder of stage names (design/quality.md). */
  stages?: string[];
  /** `@world` only: `false` is the story's promise not to write this value
   *  (Reboot.md 10). The compiler keeps the promise; the switch lives on the
   *  Project Settings world list, as Patterpad's does. Absent = writable. */
  writable?: boolean;
  /** One value across every playthrough rather than a copy each
   *  (design/flows.md). Never valid on `@world`. Carried here so the editor
   *  round-trips it: a declaration edited in a project that shares state used
   *  to come back without its flag. */
  shared?: boolean;
  /** The value outlives the run (design/engine-server.md 4.2): the
   *  installation's memory when it is shared, the player's pocket when it is
   *  not. Never valid on `@world`. */
  durable?: boolean;
  /** What this property is for: the hover tip on its pills (expr-editor's
   *  propertyTip), and a word to the next designer. */
  purpose?: string;
}

export interface BoxDto {
  id: string;
  gameId: string;
  /** The box's folder in the project, which is where its files are. Usually
   *  its gameId, but not once either changes: a retitled box keeps its folder. */
  folder: string;
  /** The raw pinned gameId, absent when derived (see OutcomeDto). */
  gameIdPinned?: string;
  title?: string;
  purpose?: string;
  ranking: { specificity: boolean };
  /** The box has opted in to the project map (and the project has one): its
   *  card pages lead with Where, and its hand pages tier cards by zone. */
  usesMap?: boolean;
  /** Present only when the project is paired with a Patter project (its `patter`): whether this
   *  box is one the game performs through it (the project's `patterBoxes`). */
  patter?: { performed: boolean };
  /** The box's colour on the project map, a palette slot (model
   *  `ViewShard.colour`), once it has one: stored, never worked out from the
   *  box's position, so it does not move when the boxes do. */
  colour?: number;
  /** Present when the GAME moves the box's clock, so a play advances nothing:
   *  with `seconds`, a TIMED box (design/engine-server.md 4.8), a turn being
   *  that many seconds of the run; without, the game's own beat (a calendar).
   *  Absent is the ordinary box, whose clock a play moves. */
  turn?: { seconds?: number };
  /** The Card template's dealing defaults (the hands-on review, 2026-10);
   *  absent, the engine's own. */
  cardDefaults?: CardDefaultsDto;
  /** The card template - the fields a card may set. */
  fields: FieldDeclDto[];
  /** The other half of the same template - the fields an OUTCOME may set. A
   *  box that declares none sends an empty list, as a box with no card fields
   *  does; the shard keeps no key at all. */
  outcomeFields: FieldDeclDto[];
  properties: PropertyDeclDto[];
  decks: DeckDto[];
  templates: TemplateDto[];
  tagGroups: TagGroupDto[];
  /** `tags`: the hand's bound tags (group gameId -> tag gameId), template
   *  bindings under chosen for an instance, rule bindings for a standalone.
   *  The Where row shows a place's region from it and warns on contradictions. */
  hands: {
    id: string; gameId: string; title?: string; template?: string; slots?: number | "unbounded"; tags: Record<string, string>;
    /** A MOVING hand's groups: those it fills from a property at ask time, each
     *  with every tag (gameId) that property can name (ops `tagsOfHand`).
     *  Absent for a hand whose every binding is fixed. */
    moving?: Record<string, string[]>;
  }[];
  /** What a VENUE depends on about this box, one line per installation
   *  (design/engine-server.md 4.11): "Ticked at the-park every 60s". Absent on
   *  every project that has never met a server, which is all of them so far. */
  contract?: string[];
}

export interface ProjectDto {
  /** How many OPEN comment threads each thing has, keyed by id: the reading
   *  layer's whole input, so a bubble is drawn by presence rather than by asking
   *  main about every row on screen. Resolved threads are not counted, since a
   *  badge that kept counting them would never reach zero. */
  threads: Record<string, number>;
  dir: string;
  name: string;
  /** How many @story properties exist: the Story nav row's count. */
  storyPropertyCount: number;
  /** The play ladder rung (design/engine-server.md 4.10), so every surface in
   *  the window can ask `play-ladder.ts` what it may draw. */
  play: PlayRung;
  boxes: BoxDto[];
  /** The project map, when there is one: the navigator's Map row. */
  map?: { groupId: string; gameId: string; zones: number };
  /** The game's shared scopes folder, when the project has one (patterkit
   *  design/shared-scopes.md). What the expression editors need beyond the catalogue: the
   *  tokens it declares, so the dialect accepts them, and which of them are opaque (any
   *  name, unchecked). Absent when there is no folder. */
  gameScopes?: GameScopesDto;
  /** The project's own host scopes besides `@world` (`@player`, ...), so the expression
   *  editors parse them with or without a scopes folder. Absent when it declares none. */
  hostTokens?: HostTokensDto;
  /** The Storylet extensions the project takes and has a sound manifest for, each with its declarations and
   *  every node's values. Absent when it takes none. */
  extensions?: ExtensionDto[];
  /** The nodes an extension's references and map keys choose from, and its problems name, by kind (`box`,
   *  `deck`, `card`, `outcome`, `tag`, `tagGroup`, `hand`, `handTemplate`), each with the name an author knows
   *  it by, and the box whose extension shards hold its values (absent for a node of the project's own, whose
   *  values are in the root's), and the node that contains it (a card's deck, an outcome's card, a tag's group, a
   *  deck's box; absent for a box and the map's group, whose parent is the project). Present only with
   *  `extensions`. */
  extensionNodes?: Record<string, { id: string; label: string; box?: string; parent?: string }[]>;
  /** The project's own node id, which its extension values are keyed by. Present only with `extensions`. */
  projectNode?: string;
}

/**
 * One Storylet extension as the editor draws it: its declarations for each node kind it targets (a field's
 * label, help, group and type, as the manifest writes them), and every node's values, by node id (ids are
 * project-unique).
 */
export interface ExtensionDto {
  id: string;
  name: string;
  /** The manifest's version. */
  version: string;
  /** The version the project names for it (its pin), when it names one. */
  taken?: string;
  /** By node kind: `card`, `outcome`, `box`, `deck`, `tagGroup`, `tag`, `handTemplate`, `hand`, `project`. */
  targets: Record<string, ExtensionTargetDto>;
  /** By node id: the node's values, raw. */
  values: Record<string, Record<string, unknown>>;
  /** The views it offers Storyletter, by id and name. Absent when it has none. */
  views?: { id: string; name: string }[];
  /** The other extensions whose data its views read. */
  reads?: string[];
  /** The extensions its manifest requires that the project doesn't take, by id. Absent when none. */
  missing?: string[];
  /** The groups of its Storylets fields that start closed (the manifest's `groups`). Absent when none. */
  closedGroups?: string[];
  /** Its pools (a pick's `{ "pool": name }` source), by pool name: the names the project's data already uses,
   *  the commonest first, for the box to suggest. Absent when there are none. */
  pools?: Record<string, string[]>;
}

/** A view the open project offers, as the editor needs it: whether it opens on this machine. */
export interface ViewOfferDto { extension: string; view: string; installed: boolean }

export interface ExtensionTargetDto {
  /** The extension's own fields, in the manifest's order. Shaped as `@wildwinter/app-shell/value-rows`' ValueDecl. */
  fields: ExtensionFieldDto[];
}

/** An extension field's declaration, as the manifest writes it (ValueDecl-shaped). */
export interface ExtensionFieldDto {
  name: string;
  type: string;
  label?: string;
  help?: string;
  group?: string;
  default?: unknown;
  values?: string[];
  stages?: string[];
  to?: string;
  /** A pick's sources, in order: fixed words, a reference kind's nodes, the extension's own project lists, a pool of free names. */
  from?: ({ words: string[] } | { to: string } | { list: string } | { pool: string })[];
  fields?: ExtensionFieldDto[];
  key?: { type: string; to?: string };
  of?: Omit<ExtensionFieldDto, "name"> & { name?: string };
  id?: string;
  min?: number;
  max?: number;
  required?: boolean;
  editorOnly?: boolean;
  /** One of the extension's views, by id, that edits this field (a map of records) in place of the grid. */
  editor?: string;
  /** A sentence per enum value, flag or stage: the chosen one's is shown under the control. */
  valueHelp?: Record<string, string>;
  /** A quality's renames: every name a stage has had, to the stage it is now. */
  renamedStages?: Record<string, string>;
  /** A map's built-in entries (toolkit 1.3): drawn first by app-shell's map views, names fixed, reset not removed. */
  builtIn?: Record<string, unknown>;
}

/** The game's shared scopes folder, as the renderer is told it. */
export interface GameScopesDto {
  /** The folder, absolute, for the author's benefit ("shared through ..."). */
  dir: string;
  /** Every game-wide token the folder declares other than this engine's own scopes. */
  tokens: string[];
  /** Those declared with no declarations: any name, unchecked. */
  opaque: string[];
  /** Whether `@world` comes from the folder (the World settings then edit its file). */
  sharedWorld: boolean;
}

/** The project's own host scopes besides `@world` (`player`, ...), as the renderer's
 *  expression editors need them: every token they must parse, and those declared opaque
 *  (any name, unchecked). Sent with every project whether or not the game has a scopes folder. */
export interface HostTokensDto {
  tokens: string[];
  opaque: string[];
}

/** What the Board needs to stand the other engines in (decision 4): the folder's merged
 *  spec and who declares each token, as plain data across the window boundary. */
/** What the Board needs to play Patter scenes: the paired Patter project's PUBLISHED bundle, as
 *  its JSON, and the gameIds of the boxes the project says Patter performs (`patterBoxes`). */
export interface BoardPatterDto {
  bundle: unknown;
  boxes: string[];
}

export interface BoardScopesDto {
  spec: { version: number; scopes: { token: string; writable?: boolean; declarations?: { name: string; type: PropertyType; values?: string[]; stages?: string[]; default?: ScalarValue; writable?: boolean; purpose?: string }[] }[] };
  owners: Record<string, { owner: string; fileName: string }>;
}

/** One shard's version-control state, folded from simple-vc-lib `fileStatus`
 *  in main (the renderer never touches fs or the VCS). `key` names the shard
 *  the way the editor addresses it:
 *
 *    "project"        the .storyletproj shard
 *    "box:<boxId>"    that box's box.storyletbox
 *    "tags:<boxId>"   its tags.storylettags
 *    "hands:<boxId>"  its hands.storylethands
 *    "deck:<deckId>"  that deck's decks/<name>.storyletdeck
 *
 *  A row that edits several shards (a box row: its box + tags + hands) folds
 *  their states in the renderer, most actionable state winning. Extension
 *  shards are not listed here: `VcStatusDto.extensions` carries them. */
export interface ShardVcDto {
  key: string;
  /** Writable on disk right now. `false` = the read-only bit is set; under a
   *  lock VCS with no other holder that is normal, and the save checks it out. */
  writable: boolean;
  /** Who else holds it - the editor goes read-only and names them. */
  lockedBy?: string[];
  /** A newer revision is on the server (get latest before editing). */
  outOfDate?: boolean;
  /** You hold it: still yours to edit, and nothing is wrong. */
  checkedOutByMe?: boolean;
  /** Tracked, with uncommitted local changes. */
  dirty?: boolean;
  /** The VCS has never seen it. Only shards marked `primary` decide this - see
   *  `shardRefs`, and app-shell 0.26.0's note on the seam. */
  untracked?: boolean;
}

/** The project's version-control snapshot. TRIMMED: only shards with something
 *  to say are listed - an absent key is clean, writable and up to date (the
 *  common case, and most of a large project). */
export interface VcStatusDto {
  /** The backend simple-vc-lib detected ("git" / "perforce" / "filesystem"). */
  system: string;
  shards: ShardVcDto[];
  /** The extension shards' states, by owner (a box id, or `EXTENSION_PROJECT_OWNER` for the root's) and
   *  then extension id, trimmed as `shards` is. Each is its own file: one somebody else holds locks that
   *  extension's data in the box (the editor refuses edits to it), never the box. Patterpad's
   *  `SceneVcStatus.extensions`. Absent when none has anything to say. */
  extensions?: Record<string, Record<string, Omit<ShardVcDto, "key">>>;
}

/** The owner the project's own extension shards (`<id>.storyletextension` at the root) are filed under,
 *  beside the box ids. Safe as a shared key space because a box id never starts with "@". */
export const EXTENSION_PROJECT_OWNER = "@project";

/** The version-control key of one extension shard: an owner (a box id, or `EXTENSION_PROJECT_OWNER`) and
 *  the extension's id. */
export const extensionVcKey = (owner: string, extension: string): string => `ext:${owner}:${extension}`;

/** A box kit: the scaffold a new box copies (RebootAmendments A10). Blank is
 *  always present; RPG is the narrated encounters starter. Owned by ops
 *  (runNewBox), so the CLI and the editor scaffold the identical box. */
export type { BoxKit };
/** What New Project starts from: ops' game kits (`GAME_KITS`, the CLI's `init --kit`), and the
 *  starter with a Patter project beside it, which is Storyletter's own. */
export type ProjectKit = GameKit | "with-patter";
export type { PlayRung };

/**
 * Where an open project came from, when it came from a server.
 *
 * Present only for a project that was pulled: an ordinary project has no
 * remote, and every piece of the editor that answers to one is quiet until
 * this arrives.
 */
export interface RemoteDto {
  /** What the app dials. */
  address: string;
  installation: string;
  version: string;
  /** The revision this project is level with. */
  revision: number;
  /** The role of the key it was fetched with. An author's makes the shape
   *  shards read-only; a designer's makes nothing read-only. */
  role: "author" | "designer";
  /** Shard writes since the last push or pull. */
  edits: number;
  /** The Server menu's line, in the same words, for a surface that has no menu
   *  to read: "In sync", "3 edits unpushed". Where the far end has GOT to is
   *  the menu's own knowledge (it costs a call), so this says what the project
   *  itself knows. */
  status: string;
}

/**
 * The question on the way out of a project with edits the server has not seen.
 *
 * Buttons and nothing else: which index means push, which means go anyway and
 * which means stay is main's business, and the renderer answers with an index
 * exactly as it does for the updater's prompt. That way the wording and the
 * meaning cannot drift apart across the bridge.
 */
export interface LeavePromptDto {
  /** The headline: where the project stands, in the status line's own words,
   *  with the project named. It is asked at the one moment a SECOND project is
   *  arriving, so an unnamed headline read as if it were about that one. */
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
}

/**
 * What the leaving prompt turns into once it has been answered.
 *
 * The dialog is held open past the click, because a push takes as long as the
 * far end takes: `message` is the closing word to show in its place ("Pushed as
 * revision 12"), and its absence means there is nothing to say and the dialog
 * should just go. `holdMs` is how long the renderer keeps it up, which is the
 * same length main waits before it lets the window go: two timers of one length
 * so a main process that goes away cannot leave a modal standing.
 */
export interface LeaveSettledDto {
  message?: string;
  holdMs: number;
}

/**
 * One thing a push would break at the far end, in its own words.
 *
 * The push dialog lists these with a tick each, and the second attempt names
 * the ticked ones back: `key` is the far end's word for the thing, never ours.
 */
export interface ContractBreakDto {
  key: string;
  message: string;
}

/**
 * What was typed into the connect dialog's Address field, read.
 *
 * ONE FIELD, TWO SHAPES, because there are two ways an address and a code get
 * handed over and a third box would be a third thing to get wrong: a bare
 * address, typed, with the code alongside it; or the whole link off a screen,
 * which carries the code in its path and the certificate's fingerprint in its
 * query. A link fills in the other field and pins; a bare address is what it
 * always was.
 *
 * HERE rather than in main, because the dialog is the renderer's and the
 * connect call is main's, and both need to read the same thing the same way.
 * Recognised by the `/pair/` segment and nothing else: an address belongs to
 * whoever runs the far end, and this is not the place to have opinions about
 * what one looks like.
 */
export interface PairingLink {
  /** The address to dial: the link's origin, or the text as it stands. */
  address: string;
  /** The code out of the link's path, when there was one. */
  code?: string;
  /** The certificate the answer must come over, when the link named one. */
  fingerprint?: string;
}

export function readPairingLink(text: string): PairingLink {
  const trimmed = text.trim();
  const mark = "/pair/";
  if (!/^https?:\/\//i.test(trimmed) || !trimmed.includes(mark)) return { address: trimmed };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { address: trimmed };
  }
  const code = decodeURIComponent(url.pathname.slice(url.pathname.indexOf(mark) + mark.length))
    .replace(/\/+$/, "").trim();
  const fingerprint = (url.searchParams.get("fingerprint") ?? "").trim();
  return {
    address: url.origin,
    ...(code !== "" ? { code } : {}),
    ...(fingerprint !== "" ? { fingerprint } : {}),
  };
}

/** What a Pull did. The project payload rides along so the editor refreshes
 *  through the same path as any other write, conflict sidecars and all. */
export type ServerPullResult =
  /** `replaced` counts the contract shards taken from the pack whole: the venue
   *  owns its own file, so a pull never merges one (4.11). */
  | { result: OpenResult; revision: number; merged: number; added: number; replaced: number; conflicts: number }
  | { error: string }
  | null;

/** What a Push did. A refusal is not an error in the plumbing sense: it is the
 *  far end saying no, in its own words, and it is shown verbatim. */
export type ServerPushResult =
  | { result: OpenResult; revision: number; changed: number }
  /** `breaks` is present only for the refusal with a way through it: things the
   *  far end depends on, which a designer may push anyway by acknowledging each
   *  one. Every other refusal has none, and is shown and left. */
  | { result: OpenResult; refusal: string; breaks?: ContractBreakDto[] }
  /** The far end saying the pack differs from its revision in nothing at all.
   *  Not a refusal to file: the work is already there, so it is said once in a
   *  toast and the problems bar is left alone. */
  | { result: OpenResult; unchanged: string }
  | { error: string }
  | null;

/**
 * A pack that names an address, offered rather than opened.
 *
 * The one question a pack can have in it: connect to the address it came from,
 * or open it flat with no record of where it came from. It reaches the renderer
 * from the launch path the same way the picker's answer does, because it is the
 * same question and gets the same dialog.
 */
export interface PackOffer {
  pack: { path: string; address: string };
}

/** What upgrading a project from before the project map would do (main
 *  `map-upgrade.ts`, the planner `storyletengine format` runs). */
export interface MapUpgradeDto {
  /** A line each: which map survives, which copies fold into it, the boxes
   *  that join the map, frames and pictures moved. */
  report: string[];
  /** Planned anyway, and said: a picture a copy loses, say. */
  warnings: string[];
  /** Why it cannot be done yet, one sentence each, naming the fix. Non-empty
   *  means nothing would be written. */
  refusals: string[];
}

/** A step of the undo history, as a write that made it reports it: its id, and
 *  whether it joined the step before (the same edit continuing), which a toast
 *  doesn't offer to undo on its own (main history.ts `StepHistory`). */
export interface ProjectStep { id: number; merged: boolean }

export interface OpenResult {
  project: ProjectDto;
  problems: Problem[];
  /** The undo step this write made, for a report that offers Undo (the
   *  October 2026 review). Absent on a read, an open, or a write of nothing. */
  step?: ProjectStep;
  /** Absent for an ordinary project. */
  remote?: RemoteDto;
  /** How many clashes a merge left in the project's shards (their `unresolved` entries), for the banner and
   *  Resolve Clashes…; absent at none. */
  clashes?: number;
  /** Launch at an item (`storyletter <path> --at <where>`): land HERE instead
   *  of the remembered place. Main resolves the query; the renderer goes there
   *  the way it goes to a Find hit. Absent on every ordinary open. */
  at?: ReviewAt;
}

/** Where a clash's Edit goes: anywhere a comment can live, or the project's own page. */
export type ClashGoto = ReviewAt | { kind: "project" };

/**
 * One clash a merge left, as the resolver lists it (app-shell's `Clash`, which this is, with where Edit goes).
 * `id` is the shard and the path; `ours`, `theirs` and `base` are display text, absent where that side has none.
 */
export interface ClashDto {
  id: string;
  /** For a person: "Card 'Tavern Brawl' in Opening deck: priority", "@story.trust's default". */
  where: string;
  /** The shard and the mark's path, shown small. */
  path: string;
  kind: string;
  ours?: string;
  theirs?: string;
  base?: string;
  /** Whether Take theirs can be written as a value; a structural clash, or one whose place has gone, can't. */
  settable: boolean;
  /** What the merge's `.storyletconflict` sidecar adds, when it has anything. */
  detail?: string;
  /** Where Edit goes. */
  goto?: ClashGoto;
}

/** A decision's answer: the fresh project, and the clashes left. */
export type ClashesAnswer = { result: OpenResult; clashes: ClashDto[] } | { error: string };

/** A box's Card template defaults for its cards' dealing rules, as typed:
 *  blank (or absent) is the engine's own default. */
export interface CardDefaultsDto {
  redraw: string;
  weight: string;
  inOneHand: string;
  acrossHands?: "one" | "any";
}

export interface BoxEdit {
  title?: string;
  gameId?: string;
  purpose?: string;
  ranking?: { specificity: boolean };
  /** Performed by Patter: adds this box to, or takes it off, the project's `patterBoxes`. */
  patterPerformed?: boolean;
  /** The Turns section: an object hands the clock to the game (with
   *  `seconds`, a timed box), `null` makes it count plays again. Absent leaves
   *  it as it was, like every other field here. */
  turn?: { seconds?: number } | null;
  /** The Card template's dealing defaults, whole. */
  cardDefaults?: CardDefaultsDto;
  fields?: FieldDeclDto[];
  /** The outcome template. An empty list clears it: the box keeps no
   *  `outcomeFields` key rather than an empty one, so a project that never
   *  declared any saves byte-identical. */
  outcomeFields?: FieldDeclDto[];
  properties?: PropertyDeclDto[];
}

/** The Find window's tabs (Patterpad's search modes, the four we need):
 *  find an item by name, replace text across items, find where a property
 *  is read and written, or list what holds a field's value. */
export type SearchMode = "find" | "replace" | "property" | "field";

/** How Find is opened: on a tab, optionally with a query already typed (the
 *  Coverage window's gate links open the Property tab on a ref). */
export interface SearchOpen { mode?: SearchMode; query?: string }

/** Where on a card's or deck's Dealing tab a navigation lands: the tab itself,
 *  or its When condition. */
export type DealingSection = "dealing" | "when";

/** Where a Find hit navigates (the Find window drives the editor over IPC). */
export type SearchSelection =
  /** `section` opens the document on its Dealing tab, and "when" lands on the
   *  When condition there: where the Board's Why not? sends a reason. */
  | { kind: "card"; box: string; deck: string; card: string; section?: DealingSection }
  | { kind: "deck"; box: string; deck: string; section?: DealingSection }
  | { kind: "template"; box: string; template: string }
  | { kind: "hand"; box: string; hand: string }
  | { kind: "tagGroup"; box: string; group: string };

/**
 * Where a comment thread lives, resolved by main into somewhere the renderer can
 * GO (design/annotation.md, the Review Feedback walk).
 *
 * A superset of `SearchSelection`, because a thread can hang off two things Find
 * has no reason to know about: a BOX (a document Find does not list, since you
 * reach it from the navigator) and an OUTCOME (inside a card's Outcomes tab).
 * A marker is not a fifth kind: it is one of these plus a canvas, because a
 * marker's thread is always ALSO about the thing it is anchored to.
 */
export type ReviewAt =
  | SearchSelection
  | { kind: "box"; box: string }
  | { kind: "outcome"; box: string; deck: string; card: string; outcome: string }
  /** The project map: a thread about the map itself or one of its zones. */
  | { kind: "map" };

/** One stop on the Review Feedback walk. */
export interface ReviewItemDto {
  /** The thread, so the walk can open its popover once it has arrived. */
  thread: string;
  /** The id the thread is anchored to: what its bubble hangs off. */
  anchor: string;
  /** Where to go to see it. */
  at: ReviewAt;
  /** The canvas this thread is DRAWN on, when it is a marker. The walk opens
   *  that canvas rather than the anchor's editor, because a marker's whole point
   *  is where it sits. */
  canvas?: string;
  /** A trail an author reads at a glance, as an ADDRESS with slashes
   *  ("Village / Arrival / Arrive at the Gate"): the bar's `where` segment is a
   *  string set in the mono face, so it is a path rather than a drawn
   *  breadcrumb until the shell's stepper takes a Node there. Built in main,
   *  which is the side that knows the containment. */
  where: string;
  author: string;
  /** The first message: what the bar shows. */
  text: string;
  /** Only present when Show Resolved pulled it into the walk, so the bar can
   *  mark it (Patterpad's rule). */
  resolved?: boolean;
}

/** A binding in editable form: a fixed tag gameId, a hole ("the instance
 *  chooses"), or unbound. */
export interface BindingDto { group: string; value?: string; hole?: boolean; }

export interface TemplateDetail {
  id: string;
  gameId: string;
  /** The raw pinned gameId, absent when derived. */
  gameIdPinned?: string;
  /** What the designer calls this kind of hand, shown under each instance's title. */
  title?: string;
  purpose?: string;
  /** One row per tag group: fixed tag, hole, or unbound. */
  bindings: BindingDto[];
  /** Shared availability condition, evaluated per instance. */
  condition?: string;
  slots: string;
  /** Declared @hand state every instance carries. */
  properties: PropertyDeclDto[];
  /** The box's tag groups (gameId + tag gameIds) for the binding picker. */
  groups: { gameId: string; values: string[] }[];
  /** Hands instancing this template (for the derived footer). */
  instances: string[];
}
export interface TemplateEdit {
  gameId?: string;
  title?: string;
  purpose?: string;
  /** Shared condition source; blank clears it. */
  condition?: string;
  bindings?: BindingDto[];
  slots?: string;
  properties?: PropertyDeclDto[];
}

/** Project-level settings (the .storyletproj shard), edited in the settings
 *  dialog and written whole on save. */
/** A project's version control setting, as Project Settings and New Project offer it ("" = not chosen). */
export type VcsSetting = "git" | "perforce" | "plastic" | "svn" | "none" | "";

/** The systems both pickers list, in Patterpad's order and words (its `VCS_OPTIONS`). */
export const VCS_OPTIONS: ReadonlyArray<readonly [Exclude<VcsSetting, "">, string]> = [
  ["git", "Git"], ["perforce", "Perforce"], ["plastic", "Plastic SCM"], ["svn", "Subversion (SVN)"], ["none", "None"],
];

export interface ProjectSettingsDto {
  name: string;
  /** NOTE: the project's opaque `id` is deliberately NOT here. It binds saves
   *  to a bundle (SaveEnvelope.content.project) and must stay stable, so it is
   *  generated at init and never author-edited (Patterpad shows no such field). */
  version: string;
  /** The game's own scopes this project declares (host scopes like Patter's), `@world`
   *  always first, whether or not it declares anything: the Host scopes section edits them,
   *  and a save writes the shard's `scopeRegistry` from them. */
  hostScopes: HostScopeDto[];
  story: PropertyDeclDto[];
  /** The coverage drivers, edited beside the host-scope declarations they feed
   *  (Patterpad's World Properties tab). Stored in the shard as a map keyed by
   *  ref; carried here as an ordered list so the editor can reorder and hold
   *  a half-typed row. */
  drivers: CoverageDriverDto[];
  bundlePath: string;
  metadata: "full" | "stripped";
  /** Does the bundle carry the maps (zone shapes and background pictures)? */
  exportMap: boolean;
  playAdvancesTurns: number;
  /** The play ladder rung (design/engine-server.md 4.10): how much of itself
   *  the editor shows this project. Never compiled. */
  play: PlayRung;
  /** What the project CONTAINS that a lower rung would hide, phrased the way
   *  the refusal reads it ("3 declarations are shared"), computed by the same
   *  compiler function the validate warning uses. Keyed by the rung being
   *  moved TO; `venue` hides nothing, so it is not here. Read-only: the dialog
   *  refuses the move rather than offering to strip anything. */
  ladder: { solo: string[]; shared: string[] };
  /** Also warn when state is written but nothing reads it (off by default:
   *  cards are routinely written ahead of the content that will read them). */
  warnUnreadWrites: boolean;
  /** The paired Patter project, relative to this project ("" = none): the shard's `patter`. */
  patterProject: string;
  /** The version control system the project is kept in: the shard's `vcs`. "none" is no version control;
   *  "" is not chosen, and Storyletter finds the system from the folders (every project made before the
   *  setting). Changing it rewrites the project's setup files for the new system. */
  vcs: VcsSetting;
  /** Where the host scopes live when the game shares its scopes: the file the settings
   *  write first ("game-scopes/game.scopes.json"), before the project's synced copy.
   *  Absent when the project's own declarations are the only ones. */
  worldFile?: string;
}

/**
 * One host scope in Project Settings: a game scope the project declares (`@world`,
 * `@player`, ...), in Patter's shape. Saved into the shard's `scopeRegistry`, and into the
 * game's `game.scopes.json` first where the game shares its scopes.
 */
export interface HostScopeDto {
  /** The token after `@` ("world", "player"). Case-sensitive, as the registry is. */
  token: string;
  /** The token the scope was saved under when the dialog opened; absent for one added in it.
   *  A `token` that differs from it at Save is a rename, carried through every reference to
   *  the scope (`@player.hp` to `@hero.hp`) rather than saved as one scope removed and
   *  another added. The dialog never changes it. */
  savedAs?: string;
  /** Scope-level: false makes every property read-only to the story unless its row says
   *  otherwise. Absent: writable, as it always was. */
  writable?: boolean;
  /** Declared opaque: any name, unchecked, and `declarations` is ignored. */
  opaque?: boolean;
  declarations: PropertyDeclDto[];
}

/** One coverage driver in editable form. `ref` is the whole "@world.name"
 *  (the editor shows "@world." as fixed chrome and edits the tail). */
export interface CoverageDriverDto {
  ref: string;
  kind: "initial" | "recurring";
  /** Recurring only: the per-turn re-roll chance. */
  cadence?: "rarely" | "sometimes" | "often";
  values: ScalarValue[];
}

/** A card as the Links window draws it. Named rather than inlined twice, and it
 *  carries the deck's TITLE as well as its id: the canvas draws titles, never
 *  gameIds or internal ids (design/graphical-views.md section 3). */
export interface LinkCard {
  id: string;
  gameId: string;
  title?: string;
  /** The deck's internal id, for revealing it in the editor. */
  deck: string;
  /** The deck's display title, for the card's face. */
  deckTitle: string;
  /** The deck's stored colour (DeckDto `colour`), when it has one. */
  deckColour?: number;
  box: string;
}

/** One neighbour in the Links window: the card, and the edge that reaches it. */
/** One reason a link exists, in FIELDS rather than as a sentence. The Links
 *  window phrases and typesets it (property in the mono voice, the words around
 *  it quiet), which a pre-joined string cannot do: "@story.world_events
 *  (tree_bloomed) by touch-the-bark" is every fact and no grammar, and a reader
 *  cannot tell which part is the property, which the flag and which the outcome.
 *  The CLI keeps the one-line form (ops `describeContribution`). */
export interface LinkReason {
  /** Canonical `@scope.name`. */
  property: string;
  /** The flag within a flags property, when the match is flag-level. */
  flag?: string;
  /** The gameId of the outcome that writes it. Load-bearing: one card's outcomes
   *  can push a property both ways, so naming the outcome is what turns an
   *  apparent contradiction into "enabled if you fight, disabled if you flee". */
  outcome?: string;
  /** A caveat on this reason: "through the deck gate", "computed value". */
  note?: string;
}

/** How deep the live run's journal goes, on BOTH sides of the link.
 *
 *  Main keeps this many trace frames so a Board opened after the game started
 *  reads the same depth of story; the Board's own journal keeps the same. Both
 *  said 200 in their own file until 2026-08-29, and main's comment said the two
 *  "must agree" while nothing made them - which is what a shared constant is
 *  for, and why it belongs here in the contract rather than in either half. */
export const LIVE_LOG_CAP = 200;

export interface LinkNeighbour {
  card: LinkCard | undefined;
  cls: "enable" | "disable" | "influence" | "reference";
  /** Why this link exists: one entry per contributing property. Never empty. */
  via: LinkReason[];
  /** What a coverage run SAW, when one has been run (design/graphical-views.md
   *  4). Absent means either no run, or a run that never saw this happen - the
   *  two are told apart by `LinksView.evidence`, which is absent only in the
   *  first case. Static analysis says what COULD; this says what DID. */
  observed?: { runs: number; count: number };
  /** Observed but NOT statically predicted: the analyser missed something, and
   *  two independent derivations disagreeing is a bug detector for both. Such a
   *  neighbour has an empty `via`, because there is no static reason to give. */
  flagged?: true;
}

/** One edge on a canvas, in the Links window's four classes. It carried a
 *  display-ready `why` for a while that no canvas ever read, and lost it. The
 *  reasons are back as FIELDS now, because both canvases read them: hovering an
 *  arrow names the properties that join its two cards, worded by the same
 *  `explainLink` the Links window uses for a selected link. */
export interface GraphEdge {
  from: string;
  to: string;
  cls: LinkNeighbour["cls"];
  /** Why this edge exists: one entry per contributing property, as
   *  `LinkNeighbour.via`. Empty only for a `flagged` edge, which a run saw and
   *  the analysis did not derive, so there is no static reason to give. */
  via: LinkReason[];
  /** What a coverage run had to say about this edge, when one has been run
   *  (design/graphical-views.md 4). Absent = no run, and every edge is drawn as
   *  it always was: static edges ARE the feature, evidence only sharpens them.
   *  `observed` a run saw it, `possible` derived but never seen, `flagged` seen
   *  but never derived. */
  evidence?: "observed" | "possible" | "flagged";
}

/** A deck's links: the half of the node view that has to be computed. The CARDS
 *  come from the DeckDto the centre is already rendering (titles, gameIds and
 *  their order), so they are not repeated here: one truth for a card's face. */
export interface DeckGraph {
  hasProject: boolean;
  /** Where the author has put cards on this canvas, keyed by card id. Sparse: a
   *  card with no entry has never been placed and lays out by default. */
  positions: Record<string, { x: number; y: number }>;
  /** Edges with BOTH ends in this deck. */
  edges: GraphEdge[];
  /** How many links these cards have to cards outside this deck. A deck can
   *  legitimately have no internal edges while being well connected elsewhere,
   *  and a canvas that just looks empty would read as broken. */
  outsideLinks: number;
  /** What the author has drawn around the cards. */
  furniture: CanvasFurnitureDto;
  /** Analysis caveats worth showing (notably @hand). */
  notes: string[];
}

/** One zone on a box's map: a tag of a spatial group that has been traced. */
/** A background image behind a map, ready to draw: the URL to load, where it
 *  sits, and how it behaves. Sent in DRAW order (back to front). */
export interface MapBackgroundDto {
  id: string;
  /** The file's name, for the interface to show and for a menu to name. */
  file: string;
  /** Where the renderer loads it from (see `assetUrl`). */
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity?: number;
  hidden?: boolean;
  locked?: boolean;
  /** True when the file is not where the shard says: drawn as a placeholder, and
   *  reported by validation as a warning. */
  missing?: boolean;
}

export interface MapZoneDto {
  id: string;
  /** Tags are declared names, so this is both the label and the identity colour. */
  gameId: string;
  polygon: { x: number; y: number }[];
  /** Where it sits in the stack, when it has been moved. The list arrives in
   *  DRAW order (back to front) so a view can paint it as it comes; this is here
   *  for a view that has to say what a move would do. */
  z?: number;
}

/**
 * A hand whose zone changed as a side effect of dragging its PIN.
 *
 * Only that gesture. Reshaping, moving, restacking or drawing a zone leaves
 * every hand's binding alone (the ruling of 2026-09-07): geometry is the
 * designer's drawing and a binding is content, so an outline nudged sixty
 * points must never quietly rewrite what a hand chose.
 *
 * `zone` null means the hand now sits in NO zone. That is not a quiet state: a
 * hand that needs a zone and has none is an error, and the Problems bar will be
 * naming it by the time the author looks up.
 */
export interface SiteRebinding {
  id: string;
  zone: string | null;
}

/**
 * The scheme a box's background images are served over.
 *
 * A URL is `storylet-asset://<boxId>/<file>`. Main resolves it against the OPEN
 * project and refuses anything else, so this is a window onto one box's own
 * pictures rather than onto the disk. Streamed by Chromium rather than sent over
 * IPC because a site plan is measured in megabytes.
 */
export const ASSET_SCHEME = "storylet-asset";

/** The URL for one of the project's assets, as a box's map view asks for it. */
export const assetUrl = (boxId: string, file: string): string =>
  `${ASSET_SCHEME}://${encodeURIComponent(boxId)}/${encodeURIComponent(file)}`;

/** The project map as one box on it sees it: one entry per box on the map.
 *
 *  The Board reads this rather than the bundle's `map` block because it needs
 *  the box ids the map view is fetched by, which a bundle (gameIds only) does
 *  not carry; the group is the same one, `bundle.map.group`. */
export interface ProjectMapDto {
  box: string;
  boxGameId: string;
  group: string;
  groupGameId: string;
  /** Maps stamped with the same space number are ONE PLACE seen by several
   *  boxes: the project map, with more than one box on it. The Board draws a
   *  space once, on Everything, with every member box's hands pinned. */
  space?: number;
}

/** A hand pinned on the map. */
export interface MapSiteDto {
  /** The hand's id: what the pin is keyed by in the sidecar. */
  id: string;
  gameId: string;
  /** The hand's title, which is what a pin and a list row say when it has one. */
  title?: string;
  x: number;
  y: number;
  /** The zone this hand is BOUND to, from the hand itself rather than from the
   *  ground under the pin: its `chosen` hole, or a standalone hand's own rule
   *  binding, or the fixed binding its template gives every instance. Absent when
   *  the hand has no route to this group, or has one and has not filled it. */
  zone?: string;
  /** The colour of the box the hand belongs to, a palette slot, when it has
   *  one stored: what the Board's map tints the pin with, as the editor's does. */
  colour?: number;
  /** Can dragging this pin rebind the hand? False in two different ways, and the
   *  wording has to tell them apart: a hand whose template BINDS this group for
   *  every instance (moving one would move them all), and a hand with no
   *  relationship to the group at all, whose pin is a note about where it sits. */
  rebinds: boolean;
  /** The template binds this group for every instance of it: the reason. */
  fixedBy?: string;
}

/** A box's map: everything the Map view draws, for ONE spatial group.
 *
 *  The zones come from the group's tags and the sites from the view sidecar, which
 *  is the whole design in one sentence: the map is the tag data you already have,
 *  seen from above, plus where things sit. */
export interface BoxMapDto {
  hasProject: boolean;
  /** Every spatial group in the box, so the view can offer the others. Empty means
   *  this box has no map and the view should not have been reachable. */
  groups: { id: string; gameId: string }[];
  /** The group being shown. */
  groupId?: string;
  zones: MapZoneDto[];
  /** Tags of this group with no outline yet: what "place a zone" can offer. */
  undrawn: { id: string; gameId: string }[];
  /** The pictures behind this map, in draw order. */
  backgrounds: MapBackgroundDto[];
  sites: MapSiteDto[];
  /** Hands with no pin yet: what "place a hand" can offer. */
  unplaced: { id: string; gameId: string; title?: string }[];
  /** What the author has drawn around all this. */
  furniture: CanvasFurnitureDto;
}

/** The canvas id of the PROJECT map, for its comment markers: `map`, the
 *  canvas `storyletengine format` moves map threads onto
 *  (design/project-map-contract.md 1.1). Not under `MAP_CANVAS`, whose
 *  `map:<box>` names the per-box maps that came before it. */
export const PROJECT_MAP_CANVAS_ID = "map";

/** The host a project map picture is served under (`assetUrl`): the pictures
 *  are the project's, in its one assets folder, and belong to no box. */
export const PROJECT_MAP_ASSETS = "map";

/** A site on the project map: a hand pinned there, with what its row says. */
export interface ProjectMapSiteDto extends MapSiteDto {
  /** How many cards name this hand as their place: the "only here" tier. */
  only: number;
  /** What kind of hand it is, in the designer's own words: its template's
   *  title, else its gameId. Absent for a standalone hand. */
  kind?: string;
}

/** One LAYER of the project map: a box on it, and its own sites (the
 *  surfacing review's layered map view, 2026-10-01). Boxes not on the map have
 *  no layer and are never sent. */
export interface ProjectMapLayerDto {
  box: string;
  gameId: string;
  title?: string;
  /** The box's stored colour, a palette slot (model `ViewShard.colour`). Always
   *  present: the map stores one for any box that has none before it is sent. */
  colour: number;
  sites: ProjectMapSiteDto[];
  /** The box's hands with no site yet. */
  unplaced: { id: string; gameId: string; title?: string }[];
  /** The box's hand templates, by the designer's word for each (its title, or
   *  its gameId when it has none), for "+ Hand" to offer. */
  templates: { id: string; title: string }[];
}

/** The project map: zones and pictures once, every box on it as a layer. */
export interface ProjectMapViewDto {
  /** False when the project has no map: the page has nothing to show. */
  hasMap: boolean;
  /** The zone group. */
  groupId: string;
  groupGameId: string;
  zones: MapZoneDto[];
  undrawn: { id: string; gameId: string }[];
  backgrounds: MapBackgroundDto[];
  /** In project order; the person's own layer order is applied in the view. */
  layers: ProjectMapLayerDto[];
  furniture: CanvasFurnitureDto;
  /** The group's property names, for the edit panel's quiet line ("Each zone
   *  has danger, a number"). */
  properties: { name: string; type: string }[];
}

/** One property a zone has: declared on the group (every zone has it) or on
 *  the zone itself, with the value this zone starts at. */
export interface MapZonePropertyDto {
  name: string;
  type: string;
  /** An enum's values, a quality's stages, in order. */
  values?: string[];
  /** The value this zone starts at: its own, else the declaration's default. */
  start: string;
  shared?: boolean;
  /** Declared on this zone alone rather than on the group. */
  own?: boolean;
}

/** One box's share of a zone: its sites there, and the cards filed to it. */
export interface MapZoneBoxDto {
  box: string;
  gameId: string;
  title?: string;
  /** The box's stored colour (see ProjectMapLayerDto.colour). */
  colour?: number;
  /** Hands of this box bound to the zone, with their "only here" counts. A
   *  MOVING hand (its zone comes from a property) is listed at every zone it
   *  can be in, marked `moving`. */
  sites: { id: string; gameId: string; title?: string; only: number; moving?: true }[];
  /** Cards with no place, tagged with this zone: "anywhere in it". */
  cards: HandCardRef[];
}

/** A zone, as the project map's side panel shows it. */
/** Why a box cannot leave the project map yet, as the app asks it: a title, a
 *  sentence naming the thing in the way by its title, and that thing to open
 *  when there is one to open. */
export interface LeaveRefusalDto {
  title: string;
  body: string;
  open?:
    | { kind: "hand" | "template" | "deck"; box: string; id: string; label: string }
    | { kind: "card"; box: string; deck: string; id: string; label: string };
}

export interface MapZoneDetailDto {
  id: string;
  gameId: string;
  /** The group's purpose: what the zones are a map OF. */
  purpose?: string;
  properties: MapZonePropertyDto[];
  /** The boxes on the map with a site in the zone or a card filed to it, in
   *  project order. */
  byBox: MapZoneBoxDto[];
}

/**
 * One person's way of looking at the project map: which layers are showing,
 * their order, and which one "+ Site" adds to.
 *
 * APP state, never the project's (the surfacing review's ruling): two people
 * on one project focus on different boxes, and a shard that carried this would
 * make one person's focus the other's surprise. Layer ids are box ids, plus
 * `zones` and `pictures` (MAP_LAYER_ZONES, MAP_LAYER_PICTURES in map-layers.ts).
 */
export interface MapLayerPrefs {
  hidden?: string[];
  /** Box layers, top first. A box not named sits below the named ones, in
   *  project order. */
  order?: string[];
  active?: string;
  /** What an Option-click solo put aside, so the second Option-click on the
   *  same eye can put it back. */
  solo?: { layer: string; hidden: string[] };
}

/** One box's Group by choices (StudioState.cardGroups): a group key
 *  ("deck", "none", "place", or `tag:<group id>`) per page. */
export interface CardGroupPrefs {
  contents?: string;
  deck?: string;
}

/** The Links window's whole state for one card. */
export interface LinksView {
  hasProject: boolean;
  /** The card at the centre, or undefined when nothing suitable is selected. */
  card: LinkCard | undefined;
  /** Cards whose outcomes can affect this one. */
  predecessors: LinkNeighbour[];
  /** Cards this one can affect. */
  dependents: LinkNeighbour[];
  /** The coverage run these observations come from. Absent = no run this
   *  session, which is when the view offers "run a fresh coverage test for more
   *  info" rather than quietly showing every edge as unobserved. The view works
   *  in full without it: static edges are the feature (the 2026-08-03 ruling). */
  evidence?: { runs: number; at: string };
  /** Analysis caveats worth showing (notably @hand). */
  notes: string[];
  pinned: boolean;
}

/** What a merge-back reports: enough for a toast and a problems-style list. */
export interface PackMergeSummary {
  /** One line per shard, already display-ready. `changed` is false for a shard
   *  the merge leaves as it was (neither side touched it, or theirs matched ours). */
  shards: { path: string; added: boolean; changed: boolean; conflicts: number }[];
  conflicts: number;
  warnings: number;
  /** Pictures the pack brought that we do not have, and ones we kept our own of. */
  assets: number;
  keptAssets: number;
  /**
   * The project ids disagree: shown as the HEADLINE of the confirmation, with
   * Cancel as the default button.
   *
   * A warning and never a refusal. An id can legitimately differ (a fork, an id
   * reissued after a template copy), and a check with no way through is a wall
   * rather than a guard - see `ProvenanceCheck` in ops for the whole argument.
   */
  provenance?: string;
  /**
   * The other author changed the World properties, and the game shares its
   * scopes: the merge writes them to the game's own file too (named as
   * `game-scopes/game.scopes.json`), or the next save would rewrite the
   * project's copy from that file and lose them. Absent otherwise.
   */
  gameWorld?: string;
  /** ...or why it can't (that file won't parse, and is left alone), as a sentence. */
  gameWorldError?: string;
}

/** What the Coverage window needs to open: the project it is looking at, how
 *  many drivers are configured (the note above the results), the pin, and any
 *  report cached from earlier this session. */
/** When the cached coverage report ran, and the project hash it ran on (kept
 *  by main beside the report, so the window can say "Ran 5 minutes ago" and
 *  whether the project has changed since). `hash` is null when the project
 *  would not load. */
export interface CoverageRan { at: string; hash: string | null }

export interface CoverageInfo {
  hasProject: boolean;
  name: string;
  driverCount: number;
  /** How many host-scope properties the project declares (@world's, @player's, ...; an opaque
   *  scope counts one): none, and coverage has nothing a driver could feed, so the note about
   *  drivers keeps quiet. */
  worldCount?: number;
  /** The project's host scopes, @world first, for the note's wording. Absent: @world alone. */
  hostScopes?: string[];
  pinned: boolean;
  last?: CoverageReport;
  /** When `last` ran: present exactly when `last` is. */
  ran?: CoverageRan;
}

/**
 * The last coverage run, projected down to what a CANVAS needs.
 *
 * A slim shape rather than the whole `CoverageReport`, because the overlay asks
 * two questions per item ("was it dealt", "was it played") and shipping the
 * issues, the driver list and the per-outcome table to redraw a card face would
 * be sending a document to answer a yes or no.
 */
export interface CoverageOverlayDto {
  /** When the run finished, so the canvas can say how old its evidence is. An
   *  overlay that cannot be dated invites being read as live. */
  at: string;
  runs: number;
  /** Per card: how many times it was dealt, and how many times an outcome of it
   *  was played. Keyed by card id. Absent from the map = not in the run at all. */
  cards: Record<string, { dealt: number; played: number }>;
  /** Per hand: total deals across the run, keyed by hand id. */
  hands: Record<string, number>;
  /** The busiest hand's deal count, so heat is relative to this project rather
   *  than to a number picked out of the air. Zero when nothing was dealt. */
  busiest: number;
}

/** A hand: a place on the board, owning what it is dealt (Reboot 2.4, the
 *  successor of sites). An instance of a hand template (chosen tags fill its
 *  holes) or standalone with its own inline rule. */
export interface HandDetail {
  id: string;
  gameId: string;
  gameIdPinned?: string;
  title?: string;
  purpose?: string;
  /** The template this hand instances, as a gameId; absent = standalone. */
  template?: string;
  /** One row per hole of the chosen template (value as a tag gameId, or a
   *  property reference like "@hand.zone" when the hole is filled from a
   *  property: the hand that moves). */
  chosen: { group: string; value: string; values: string[] }[];
  /** The property references this hand may fill a hole FROM: its own (or its
   *  template's) string / enum declarations as `@hand.<name>`, plus the
   *  declared `@story` / `@world` properties of those types. What the hole
   *  picker's "from a property" list offers. */
  movableFrom: string[];
  /** Standalone hands: the inline rule. */
  rule?: { bindings: BindingDto[]; condition?: string; slots: string };
  /** Slot override as typed: a whole number or "unbounded"; blank follows the
   *  template's / rule's slots. */
  slots: string;
  /** This hand's own state (standalone; instances inherit the template's). */
  properties: PropertyDeclDto[];
  /** The box's templates, for the picker. */
  templates: { gameId: string; chooses: string[]; slots: string }[];
  /** The box's tag groups (for chosen pickers and rule bindings). */
  groups: { gameId: string; values: string[] }[];
  /** What a VENUE depends on about this hand, one line per installation
   *  (design/engine-server.md 4.11): "Dealt at the-park". Derived, like
   *  `movableFrom`: it exists for the editor and is stored nowhere. */
  contract?: string[];
}

/** One card on a hand page: where it lives, so the row can find its DTO. */
export interface HandCardRef { deck: string; card: string }

/** One card on a hand page, gated by a `boundBy` group the hand does not bind:
 *  the gate as a badge ("act: act-2"), never a tier of its own. */
export interface HandCardGate { group: string; tags: string[] }

/** What could come up at one hand, by tags and place alone (ops `placeTiers`):
 *  the hand page's Cards tab. Conditions are not evaluated. */
export interface HandCardsDto {
  /** Cards whose place names this hand, which can be dealt here. */
  only: HandCardRef[];
  /** Cards whose place names this hand but which can NEVER be dealt here, each
   *  with the sentence that says why. */
  never: (HandCardRef & { why: string })[];
  /** One tier per tag of each group the hand binds or can bind: the zone it
   *  stands in, the npc it is for, or each zone a moving hand can be in.
   *  `group` and `tag` are gameIds; `zone` marks the project map's group. */
  tiers: { group: string; tag: string; zone?: true; cards: HandCardRef[] }[];
  /** Cards with no place and no tag in any group in `bound`: a count on the page. */
  anywhere: HandCardRef[];
  /** The groups the hand binds (gameIds), in tier order: what Anywhere leaves out. */
  bound: string[];
  /** Gates by card id (see HandCardGate). */
  gated: Record<string, HandCardGate[]>;
  /** The hand takes a group's tag from a property: it moves. */
  moving?: true;
}

export interface HandEdit {
  gameId?: string;
  title?: string;
  purpose?: string;
  /** Template gameId; "" converts the hand to standalone (an empty rule). */
  template?: string;
  /** Hole fills: group gameId -> tag gameId. */
  chosen?: { group: string; value: string }[];
  rule?: { bindings?: BindingDto[]; condition?: string; slots?: string };
  slots?: string;
  properties?: PropertyDeclDto[];
}

export interface ValueDetail {
  id?: string; gameId: string; properties: PropertyDeclDto[];
  /** This tag's own starting values for the properties its GROUP declares,
   *  keyed by name, in the same string form `PropertyDeclDto.default` uses.
   *  Absent or blank means "start where the group says". */
  values?: Record<string, string>;
}
export interface TagGroupDetail {
  id: string; gameId: string; purpose?: string;
  /** The project map's zone group, which every box on the map shares: its
   *  properties then say who shares each value (the round-3 ruling). */
  projectMap?: true;
  /** Declared once here, held by every tag in the group. */
  properties: PropertyDeclDto[];
  values: ValueDetail[];
}
export interface TagGroupEdit {
  gameId?: string; purpose?: string; properties?: PropertyDeclDto[]; values?: ValueDetail[];
}

// --- Live Link (design/live-link.md) -------------------------------------------
/** The editor-side server's state, Patterpad's DebugStatus shape: grey off,
 *  amber listening, green connected and in sync, red connected on a different
 *  build. `boxes` is what the game's hello named, for the tooltip. */
export type LiveLinkStatus =
  | { state: "off" }
  | { state: "error"; message: string }
  | { state: "listening"; port: number }
  | { state: "connected"; port: number; project?: string; build: "match" | "stale" | "unknown"; boxes: string[];
      /** Every flow the game has open, in the order it reported them. A
       *  single-player game sends one and nothing about the UI changes; with
       *  several, the Board follows one and offers the rest
       *  (design/live-link.md, Patterpad's debug-link shape). */
      flows: string[];
      /** The flow the Board is currently following. */
      following: string | null;
      /** Why the last save did not reach the game: the project has a load error or does not
       *  compile, so nothing was pushed and the game runs the build before it. Cleared by the
       *  next push. */
      held?: string;
      /** The game runs a bundle Live Link pushed to it that isn't the one last published (app-shell's
       *  server judges it): its edits end with the run unless the author publishes. */
      unpublished?: true };

/** The game's cheap snapshot: hand gameId -> card gameIds in dealt order, box
 *  gameId -> clock. */
export interface LiveLinkBoard { hands: Record<string, string[]>; turns: Record<string, number> }
/** One runtime trace event, verbatim, as the game's flow emitted it, with the
 *  flow it came from. */
export interface LiveLinkTrace { t: "trace"; flow: string; event: TraceEvent }
/** What main forwards to the Board window over `liveLink:frame`: a hello (a run
 *  begins, or a refresh landed: clear and start reading from here), a board
 *  snapshot, or one trace event. */
export type LiveLinkFrame =
  | { t: "hello"; project?: string; build: "match" | "stale" | "unknown" }
  | ({ t: "board"; flow: string } & LiveLinkBoard)
  | LiveLinkTrace;
/** What a Board opening mid-run asks for: the state, the last snapshot (if a
 *  game has sent one) and the recent trace, so it has the table at once. */
export interface LiveLinkSnapshot {
  status: LiveLinkStatus;
  /** The last board each flow sent, keyed by flow id. Kept PER FLOW so that
   *  following a different participant shows their table at once rather than
   *  waiting for them to move - Patterpad's `lastFrame` per flow, same reason. */
  boards: Record<string, LiveLinkBoard>;
  trace: LiveLinkTrace[];
}

export type MenuCommand =
  | { cmd: "open" }
  | { cmd: "open-recent"; path: string }
  | { cmd: "clear-recents" }
  | { cmd: "search" }
  // Find's other tabs: Edit > Replace…, Review > Find Property Usage… and Find by Field…
  | { cmd: "replace" }
  | { cmd: "search-property" }
  | { cmd: "search-field" }
  /** `project`: from a view window, so the project's history, never a field's typing in the editor. */
  | { cmd: "undo"; project?: boolean }
  | { cmd: "redo"; project?: boolean }
  // View > Command Palette… (Cmd+K): every menu command by name, and quick open.
  | { cmd: "command-palette" }
  // Help > What's New: the latest release notes.
  | { cmd: "whats-new" }
  // Edit > Select All in the editor: scoped to the canvas or the field (Patterpad's rule).
  | { cmd: "select-all" }
  | { cmd: "table" }
  | { cmd: "new-project" }
  | { cmd: "open-example"; file: string }
  | { cmd: "new-card" }
  | { cmd: "save" }
  | { cmd: "go-up" }
  | { cmd: "project-overview" }
  | { cmd: "coverage" }
  | { cmd: "coverage-overlay"; on: boolean }
  | { cmd: "links" }
  | { cmd: "export" }
  | { cmd: "export-xlsx" }   // Publish Spreadsheet: the readable workbook
  | { cmd: "export-html" }   // Publish Playable HTML: the one-file playable page
  | { cmd: "duplicate" }
  | { cmd: "edit-in-patterpad" }
  | { cmd: "toggle-nav" }
  | { cmd: "reset-view" }
  | { cmd: "toggle-auto-rebuild" }
  | { cmd: "project-settings"; section?: string }
  | { cmd: "identity" }
  | { cmd: "about"; version: string }
  | { cmd: "show-resolved"; on: boolean }
  | { cmd: "review-walk"; on: boolean }
  | { cmd: "review-next" }
  | { cmd: "review-prev" }
  | { cmd: "open-pack" }
  | { cmd: "export-pack" }
  | { cmd: "share-scopes" }
  | { cmd: "merge-pack" }
  // File ▸ Resolve Clashes…: the clashes a merge left (step 6, Q21).
  | { cmd: "resolve-clashes" }
  // The pack exchange (File ▸ Connect to a server…, and the Server menu that
  // appears once a project has come from one).
  | { cmd: "connect-server" }
  | { cmd: "server-pull" }
  /** `breaks` reopens the push dialog on a refusal main met on its own: the way
   *  out of a project pushes without a dialog in front of it, and a refusal
   *  that can be acknowledged is one the author is owed the ticks for. */
  | { cmd: "server-push"; breaks?: ContractBreakDto[] }
  | { cmd: "live-link" }   // Play > Live Link: toggle the server (the bottom-right chip mirrors it)
  | { cmd: "theme"; theme: ThemeChoice }
  | { cmd: "nav-back" }
  | { cmd: "nav-forward" }
  | { cmd: "close-project" }
  // View extensions: File > Extensions... (on one extension: a view "(not installed)..." in the Window menu), Add
  // and Remove from Project asked for in that window (project steps, so the editor runs them), and each view.
  | { cmd: "extensions"; extension?: string }
  | { cmd: "add-extension"; extension?: string }
  | { cmd: "remove-extension"; extension: string }
  | { cmd: "update-extension"; extension: string }
  | { cmd: "open-view"; extension: string; view: string };

/** What the Extensions window draws (the shell's `extensionsPanel`; patterkit design/extensions-window.md). */
export interface ExtensionsWinState {
  rows: import("@wildwinter/app-shell").ExtensionRow[];
  hasProject: boolean;
  /** An extension to bring into view (a view's "(not installed)..."). */
  focus?: string;
}

/** A click in the Extensions window that is a project step, so the editor runs it, as File > Extensions...
 *  would: Add, Install on this machine (Add for one extension), and Remove from Project. */
export type ExtensionsAsk =
  | { do: "add" } | { do: "install"; extension: string } | { do: "remove"; extension: string } | { do: "update"; extension: string };

/** The surface the preload bridge exposes as `window.studio`. */
export interface StudioApi {
  getState(): Promise<StudioState>;
  /** Open via the system dialog; null = cancelled. */
  openProjectDialog(): Promise<OpenResult | { error: string } | null>;
  /** Null when the author was asked about unpushed edits and said no. */
  openProjectPath(path: string): Promise<OpenResult | { error: string } | null>;
  /** Show the open project's folder in Finder / the file manager. */
  revealProject(): void;
  /** Close the open project and return to the welcome screen. False when the
   *  author was asked about unpushed edits and said no. */
  closeProject(): Promise<boolean>;
  /** File ▸ Open Recent ▸ Clear Recents: forget every recent project (the
   *  menu and the welcome screen empty; nothing on disk is touched). */
  clearRecents(): Promise<void>;
  /** Scaffold a new project (runInit) under a chosen parent dir; null = cancelled.
   *  `kit` "with-patter" also creates a Patter project beside it, paired, with a
   *  stub scene per card. */
  createProject(name: string, kit?: ProjectKit, vcs?: Exclude<VcsSetting, "">): Promise<OpenResult | { error: string } | null>;
  /** Copy a shipped worked example somewhere the author owns, and open it. Null
   *  when they cancel the folder picker. */
  openExample(name: string): Promise<OpenResult | { error: string } | null>;
  /** Re-read the project from disk and re-validate (files are the truth:
   *  hand edits and VCS updates surface here). Null when nothing is open, and
   *  null when nothing the project reads has changed on disk since it was last
   *  read: the caller then repaints nothing. */
  revalidate(): Promise<OpenResult | null>;
  /** The open project and its problems as main holds them, with no re-read
   *  from disk. Null only when no project is open. What a tool window boots
   *  on and re-reads when the project changes, where `revalidate` would answer
   *  null for a project nothing has touched. */
  project(): Promise<OpenResult | null>;
  /** The per-shard version-control snapshot behind the lock / read-only /
   *  out-of-date badges. Throttled and cached in main (a remote read is a
   *  server hit under SVN and Plastic), so this is cheap to call on load,
   *  revalidate, focus and a poll. Null when nothing is open. */
  vcStatus(): Promise<VcStatusDto | null>;
  setTheme(theme: ThemeChoice): Promise<void>;
  /** The theme changed anywhere in the app. Every window listens: a tool window
   *  that only read the theme at boot sat in the old palette beside a re-themed
   *  editor, which reads as a broken window rather than as a preference. */
  onTheme(handler: (theme: ThemeChoice) => void): void;
  /** A helper window's pin was set from OUTSIDE the window: Reset View re-pins
   *  them all in main, and the pin button has to show a state it did not choose
   *  (app-shell 0.23.0). Without this the button read "unpinned" over a window
   *  that was floating, and the two disagreed until the window was reopened. */
  onWindowPinned(handler: (pinned: boolean) => void): void;
  /** Remember the page for next launch. Cheap and frequent: main writes only when
   *  it changes. */
  setLastPlace(place: LastPlace): Promise<void>;
  setPanes(panes: PaneState): Promise<void>;
  setAutoRebuild(on: boolean): Promise<void>;
  setViewMode(mode: ViewMode): Promise<void>;
  setNavExpanded(ids: string[]): Promise<void>;
  /** The whole camera map, written through on a debounce (canvas-memory.ts). */
  setCanvasCameras(cameras: Record<string, { x: number; y: number; scale: number }>): Promise<void>;
  /** One project map's layer visibility, order and active layer, for this
   *  person (MapLayerPrefs). Written on each change, which is a click. */
  setMapLayers(groupId: string, prefs: MapLayerPrefs): Promise<void>;
  /** One box's Group by on one of its card views (StudioState.cardGroups). */
  setCardGroup(boxId: string, page: "contents" | "deck", key: string): Promise<void>;
  /** The current project settings (name / gameId / version / world + story
   *  properties / export). Null when nothing is open. */
  projectSettings(): Promise<ProjectSettingsDto | null>;
  saveProjectSettings(dto: ProjectSettingsDto): Promise<OpenResult | { error: string }>;
  /** Add a new box (folder + shards) to the project, scaffolded from a kit. */
  createBox(kit: BoxKit): Promise<{ result: OpenResult; boxId: string } | { error: string }>;
  /** Clone a whole box: fresh ids throughout, cross-references remapped. */
  duplicateBox(boxId: string): Promise<{ result: OpenResult; boxId: string } | { error: string }>;
  /** Delete a whole box (every shard in its folder); undoable. */
  deleteBox(boxId: string): Promise<OpenResult | { error: string }>;
  /** Reorder: sparse `order`, the cards mechanism generalised. */
  moveBox(boxId: string, targetId: string, before: boolean): Promise<OpenResult | { error: string }>;
  moveDeck(deckId: string, targetId: string, before: boolean): Promise<OpenResult | { error: string }>;
  moveHand(boxId: string, handId: string, targetId: string, before: boolean): Promise<OpenResult | { error: string }>;

  // --- box / template / tag-group editing (M1b Phase 3) ---------------------
  saveBox(boxId: string, edit: BoxEdit): Promise<OpenResult | { error: string }>;
  /** Rename a quality's stage and carry every value and literal naming it
   *  (field values, tag starting values, condition and change literals), in
   *  one undoable edit with the declaration itself. */
  renameStage(target: StageTargetDto, from: string, to: string): Promise<OpenResult | { error: string }>;
  /** Rename a property (`target` by its old name, `from`) and carry every reference to it, one undo step. */
  renameProperty(target: StageTargetDto, from: string, to: string): Promise<OpenResult | { error: string }>;
  /** How many gates order against a quality's ladder (`>=` and the rest):
   *  what reordering its stages changes the meaning of. */
  stageGates(target: StageTargetDto): Promise<number>;
  templateDetail(boxId: string, templateId: string): Promise<TemplateDetail | null>;
  saveTemplate(boxId: string, templateId: string, edit: TemplateEdit): Promise<OpenResult | { error: string }>;
  createTemplate(boxId: string): Promise<{ result: OpenResult; templateId: string } | { error: string }>;
  deleteTemplate(boxId: string, templateId: string): Promise<OpenResult | { error: string }>;
  duplicateDeck(deckId: string): Promise<{ result: OpenResult; deckId: string } | { error: string }>;
  duplicateTemplate(boxId: string, templateId: string): Promise<{ result: OpenResult; templateId: string } | { error: string }>;
  duplicateHand(boxId: string, handId: string): Promise<{ result: OpenResult; handId: string } | { error: string }>;
  duplicateTagGroup(boxId: string, groupId: string): Promise<{ result: OpenResult; groupId: string } | { error: string }>;
  handDetail(boxId: string, handId: string): Promise<HandDetail | null>;
  /** What could come up at a hand, tiered for its Cards tab (ops `placeTiers`).
   *  Null when the hand is gone. */
  handCards(boxId: string, handId: string): Promise<HandCardsDto | null>;
  saveHand(boxId: string, handId: string, edit: HandEdit): Promise<OpenResult | { error: string }>;
  /** A new hand: standalone, or an instance of `templateId` (the map's
   *  "+ Hand" menu). `site` also pins it on the project map there, in the same
   *  undo step, binding the zone it lands in: the map's "+ Site". */
  createHand(boxId: string, site?: { x: number; y: number }, templateId?: string): Promise<{ result: OpenResult; handId: string } | { error: string }>;
  deleteHand(boxId: string, handId: string): Promise<OpenResult | { error: string }>;
  tagGroupDetail(boxId: string, groupId: string): Promise<TagGroupDetail | null>;
  saveTagGroup(boxId: string, groupId: string, edit: TagGroupEdit): Promise<OpenResult | { error: string }>;
  createTagGroup(boxId: string): Promise<{ result: OpenResult; groupId: string } | { error: string }>;
  /** A new tag group that is already the project's map: the group and its map
   *  in ONE commit, one undo step. Refused, with nothing made, when the project
   *  has a map already. */
  createGroupAsMap(boxId: string): Promise<{ result: OpenResult; groupId: string } | { error: string }>;
  /** Refused while any of the box's cards is tagged with the group, saying how
   *  many: confirm by that evidence first. An id not in the box is an error. */
  deleteTagGroup(boxId: string, groupId: string): Promise<OpenResult | { error: string }>;

  // --- editing (M1) ----------------------------------------------------------
  /** Apply a card edit, write canonically, re-validate. */
  saveCard(deckId: string, cardId: string, edit: CardEdit): Promise<OpenResult | { error: string }>;
  /** Set one Storylet extension field on one node (any kind, by its id), or clear it (`value` undefined).
   *  Written to the extension's shard for the node's box, or the project's; one undo step per node. */
  setExtensionValue(extension: string, nodeId: string, field: string, value: unknown): Promise<OpenResult | { error: string }>;
  /** Several values of one extension, on any nodes, as ONE undo step with the label (a view's write): every
   *  value checked as the Fields rows check it, and refused whole, with why, when one is wrong, a node has
   *  gone, somebody else holds a shard it would change, or the project may not be written. */
  setExtensionValues(extension: string, label: string, edits: ExtensionEditDto[]): Promise<ExtensionWriteResult>;
  /** A new card in `deckId`; the result carries its id. Made AT a hand
   *  (`place`, a hand id: the hand page's "+ New card here"), or filed to a
   *  project map zone (`zone`, its tag id), or neither. */
  createCard(deckId: string, place?: string, zone?: string): Promise<{ result: OpenResult; cardId: string } | { error: string }>;
  /** Clone a card (fresh id, deduped gameId), inserted after the original. */
  duplicateCard(deckId: string, cardId: string): Promise<{ result: OpenResult; cardId: string } | { error: string }>;
  deleteCard(deckId: string, cardId: string): Promise<OpenResult | { error: string }>;
  /** Delete several cards of one deck as ONE commit and one undo step. A card
   *  not in the deck refuses the whole delete. */
  deleteCards(deckId: string, cardIds: string[], key?: string): Promise<OpenResult | { error: string }>;
  /** Cards from several decks (a box's Contents selection), as one undo step. */
  deleteCardsAcross(groups: { deckId: string; cardIds: string[] }[]): Promise<OpenResult | { error: string }>;
  /** Reorder: move a card before/after a target card in its deck. */
  moveCard(deckId: string, cardId: string, targetId: string, before: boolean): Promise<OpenResult | { error: string }>;
  /** Move a card to another deck of its own box, as one undo step (it keeps its id and Game ID). */
  moveCardToDeck(deckId: string, cardId: string, toDeckId: string): Promise<OpenResult | { error: string }>;
  /** The expr-editor property catalogue reachable from a card in this deck. */
  cardCatalogue(deckId: string): Promise<ConditionProperty[]>;
  /** The box-scoped catalogue (no @deck): query conditions edit against this. */
  boxCatalogue(boxId: string): Promise<ConditionProperty[]>;

  /** Add a new deck (a new shard) to a box; the result carries its id. */
  createDeck(boxId: string): Promise<{ result: OpenResult; deckId: string } | { error: string }>;
  /** Remove a deck's shard file, and the cards in it, as one undo step. */
  deleteDeck(deckId: string): Promise<OpenResult | { error: string }>;
  /** Rename a deck (title and/or gameId; the file moves with the gameId). */
  renameDeck(deckId: string, edit: DeckEdit): Promise<OpenResult | { error: string }>;

  /** Undo / redo the last committed change (file-state based). Null = nothing
   *  to do. An error when the files could not be written (a lock, say): the
   *  step stays where it was, to try again. */
  undo(): Promise<OpenResult | { error: string } | null>;
  redo(): Promise<OpenResult | { error: string } | null>;
  /** A toast's Undo: undo step `id` (a write's `step`), but only while it is
   *  still the newest. `stale` when anything has been done since, and nothing
   *  changes. */
  undoStep(id: number): Promise<OpenResult | { error: string } | { stale: true }>;
  /** Every clash a merge left in the project's shards, worded for the resolver. Empty with none, or no project. */
  listClashes(): Promise<ClashDto[]>;
  /** Keep mine ("ours") or Take theirs ("theirs") for one clash, as one undoable step; the sidecar goes with the
   *  shard's last clash. Answers the fresh project and the clashes left. */
  resolveClash(id: string, side: "ours" | "theirs"): Promise<ClashesAnswer>;
  /** Mark resolved, after Edit: what's there now stands. One undoable step. */
  markClashResolved(id: string): Promise<ClashesAnswer>;
  /** Editor window only: another window's toast (Find's Replace) asks for
   *  `undoStep`; the editor owns the page it redraws, so it runs it and says
   *  how it went. */
  onUndoStep(handler: (id: number) => Promise<"done" | "stale">): void;
  /** Editor only: whether its page has a deck in focus, so the menu's New Card
   *  is live only when it has somewhere to put a card. Send on a change. */
  setDeckFocused(on: boolean): Promise<void>;

  // --- the Board (M2) --------------------------------------------------------
  /** Open the live-session window. */
  openTable(): Promise<void>;
  /** Site the Board over the editor (always-on-top; remembered). */
  setBoardPinned(on: boolean): Promise<void>;
  setBoardFollow(on: boolean): Promise<void>;
  setBoardView(view: "list" | "map"): Promise<void>;
  setBoardBox(box: string): Promise<void>;

  // --- the Find window (Patterpad's detached search tool) --------------------
  /** Open (or focus) the Find window, on a tab and with a query when asked. */
  openSearch(open?: SearchOpen): Promise<void>;
  /** The tab and query Find was opened with and has not yet consumed (the
   *  Coverage window's gate links open the Property tab on a ref). Undefined =
   *  opened plain. */
  pendingSearchQuery(): Promise<SearchOpen | undefined>;
  /** Find window only: another surface wants it on this tab, with this query. */
  onSearchSeed(handler: (open: SearchOpen) => void): void;
  setSearchPinned(on: boolean): Promise<void>;
  /** Find window only: navigate the editor to a hit. A `ReviewAt` rather than a
   *  `SearchSelection` because a Property hit can be an outcome. */
  searchReveal(selection: ReviewAt): Promise<void>;
  closeSearch(): Promise<void>;
  // Find's Property tab: every read and write of a property (ops runPropertyUsage).
  propertyUsage(query: string): Promise<PropertyUsage[]>;
  /** Several at once, answered positionally, compiling the project once. Use
   *  this wherever a screen needs counts for a whole list of properties. */
  propertyUsageMany(queries: string[]): Promise<PropertyUsage[][]>;
  // Find's Field tab: what holds a field's value (ops runFieldUsage), and the
  // fields the project declares, for the tab's empty state.
  fieldUsage(query: string): Promise<FieldUsage[]>;
  declaredFields(): Promise<DeclaredField[]>;
  // Find's Replace tab (ops runReplace). Preview is read-only; apply writes
  // through the mutation path as ONE undo step, after the editor has flushed.
  replacePreview(opts: ReplaceOptions): Promise<{ hits: ReplaceHit[]; items: number }>;
  replaceApply(opts: ReplaceOptions): Promise<{ count: number; items: number; step?: ProjectStep } | { error: string }>;
  /** Find's toast Undo: the editor takes back step `id`, only while it is still the newest. */
  searchUndoStep(id: number): Promise<"done" | "stale">;
  /** Editor window only: main wants pending edits on disk before a project-wide
   *  write; answer with `editorFlushed` when they are. */
  onEditorFlush(handler: () => void): void;
  editorFlushed(): Promise<void>;
  /** Editor window only: a Replace was applied from the Find window; re-read. */
  onReplaceApplied(handler: (count: number) => void): void;
  /** Editor window only: a Find hit wants the editor to navigate. */
  /** Widened to `ReviewAt` for the `--at` launch jump, which can name a box or
   *  an outcome; Find itself only ever sends a `SearchSelection`. */
  onSearchNavigate(handler: (selection: ReviewAt) => void): void;
  /** Reset View's window half: Board + Find back to default size, centred,
   *  re-pinned; remembered bounds cleared (Patterpad's rescue). */
  resetWindows(): Promise<void>;
  /** Compile the (freshly re-read) project to a bundle for the Board. `stamp`
   *  is what `projectHash()` returns while this bundle is current: the content
   *  hash, and the Patter bundle's modification time when the Board plays
   *  Patter scenes. */
  tableBundle(): Promise<{ bundle: Bundle; name: string; play: PlayRung; stamp: string; scopes?: BoardScopesDto; patter?: BoardPatterDto } | { error: string }>;
  /** The current source content hash (compare to a running bundle's
   *  content.hash to tell if the Board is out of date). Null if it won't load. */
  projectHash(): Promise<string | null>;
  /** Write a session save to a .storyletsave file (native save dialog - file
   *  pickers are the one legitimately native seam). Null = cancelled. */
  exportSave(file: SaveFile, suggestedName: string): Promise<{ path: string } | { error: string } | null>;
  /** Read a session save from a .storyletsave file (native open dialog);
   *  the name is the file's basename, ready to label a snapshot. Null = cancelled.
   *  Takes what play-helpers' `loadState` takes (a version 1 engine envelope
   *  too). `report` is what the load would cost against the project as it
   *  compiles now (the engine's LoadReport), when main could work it out; the
   *  Board's own `loadGame` returns the same for the build it is running. */
  importSave(): Promise<{ file: SaveFile; name: string; report?: LoadReport } | { error: string } | null>;

  // --- coverage + export (M2b) ----------------------------------------------
  /** The last run, projected for the canvas overlays. Undefined when no run has
   *  happened this session: the overlay then says so rather than drawing a map
   *  of zeroes, which would read as "nothing is covered". */
  coverageOverlay(): Promise<CoverageOverlayDto | undefined>;
  // The problems bar's quick-fixes. Ordinary undoable mutations that return the
  // fresh project, so the bar re-validates like any other edit.
  /** `guess` is the type read off the value being written, where the compiler
   *  could read it, or the type the author chose (the Changes picker's new
   *  property), with no default: the type's own holds. Without it the
   *  declaration falls back to a number from 0. */
  declareProperty(scope: string, name: string, owner: string, guess?: { type: PropertyType; default?: ScalarValue }): Promise<OpenResult | { error: string }>;
  repointTag(holder: string, group: string, from: string, to: string): Promise<OpenResult | { error: string }>;
  /** Put a quality field's value on a stage of its ladder (the pick-stage quick fix);
   *  `outcome` is null for a card field. */
  pickStage(deck: string, card: string, outcome: string | null, field: string, from: string, to: string): Promise<OpenResult | { error: string }>;
  /** Put a tag's starting value for a quality on a stage of its ladder (the
   *  pick-tag-stage quick fix). */
  pickTagStage(group: string, tag: string, name: string, from: string, to: string): Promise<OpenResult | { error: string }>;
  /** The Patter quick fix: give card `card` an outcome named `gameId`, which its paired scene
   *  already names. Says where the new outcome is, so the editor can open it. */
  addOutcome(card: string, gameId: string): Promise<{ result: OpenResult; box: string; deck: string; outcome: string } | { error: string }>;
  /** The Patter quick fix for a card with no scene: write a stub scene into the paired Patter
   *  project (Patter core's planScene). Says the scene's address and the files it wrote. */
  createPatterScene(card: string): Promise<{ address: string; files: string[] } | { error: string }>;
  /** A project from before the project map: what upgrading it would do, or null
   *  when it needs no upgrade. Read-only. */
  planMapUpgrade(): Promise<MapUpgradeDto | null>;
  /** Run that upgrade, one undo step; refused, nothing is written and the
   *  planner's sentences come back. */
  upgradeProjectMap(): Promise<OpenResult | { error: string } | { refused: string[] }>;
  /** A sweep finished anywhere (it is run from the Coverage window): the editor
   *  re-reads the overlay so it is never showing the run before last. Returns
   *  its own unsubscribe. */
  onCoverageDone(handler: () => void): () => void;
  /** Remember View ▸ Coverage Overlay. */
  setCoverageOverlay(on: boolean): Promise<void>;
  /** Open the coverage window. */
  openCoverage(): Promise<void>;
  /** The Coverage window's boot state (project, driver count, pin, cached report). */
  coverageInfo(): Promise<CoverageInfo>;
  /** Run seeded coverage over the freshly re-read project, as a cancellable
   *  job: progress arrives on onJobProgress. The result is cached in main, so
   *  reopening the window shows it again. `cancelled` marks a partial report -
   *  its `runs` is what it actually managed. */
  coverageRun(opts: { runs?: number; maxTurns?: number; seed?: number }): Promise<{ report: CoverageReport; name: string; ran: CoverageRan; cancelled?: boolean } | { error: string }>;
  /** Stop the running sweep. It stops between runs and keeps what it has. */
  coverageCancel(): Promise<void>;
  /** Propose coverage drivers from the conditions and add them to the project
   *  shard (undoable); returns the fresh project + a re-run report. */
  coverageAddDrivers(opts: { runs?: number; maxTurns?: number; seed?: number }): Promise<{ report: CoverageReport; added: string[]; ran: CoverageRan; cancelled?: boolean } | { error: string }>;
  /** Progress from a long job in main (the shared shell's kit). */
  onJobProgress(handler: (progress: JobProgress) => void): void;
  /** Propose drivers from the conditions WITHOUT writing: the settings
   *  dialog's "Propose from story", which saves with the rest of the dialog. */
  proposeDrivers(): Promise<CoverageDriverDto[]>;
  // --- the Links lens (#57) --------------------------------------------------
  /** Open the Links lens, or bring it forward if it is already open. With a card,
   *  point it at that card: the card context menus do this, so the lens can be
   *  asked about a card without first making it the editor's selection. */
  openLinks(cardId?: string): Promise<void>;
  /** The neighbourhood of a card, or of whatever the editor has selected when
   *  `cardId` is omitted. */
  linksFor(cardId?: string): Promise<LinksView>;
  /** One deck as a graph, for the node view. */
  deckGraph(deckId: string): Promise<DeckGraph>;
  /** A box's map: the zones of one spatial group, plus the hand sites. Omit the
   *  group to get the box's first one. */
  boxMap(boxId: string, groupId?: string): Promise<BoxMapDto>;
  /** Every spatial group in the project, for a surface that has to offer a
   *  choice of maps (the Board). Empty when nothing is mapped. */
  projectMaps(): Promise<ProjectMapDto[]>;
  /** The project map, as the editor's Map page draws it: zones and pictures
   *  once, a layer per box on it. */
  projectMapView(): Promise<ProjectMapViewDto>;
  /** One zone of the project map, for its side panel. Null when it is gone. */
  mapZone(tagId: string): Promise<MapZoneDetailDto | null>;
  /** Put a box on the project map, or take it off. Leaving is refused, with a
   *  sentence, while the box's hands, cards or expressions still reference the
   *  map; leaving takes its hands' places on the map with it, and `cleared`
   *  says how many, for the report that offers Undo. */
  useProjectMap(boxId: string, on: boolean): Promise<(OpenResult & { cleared?: number }) | { error: string } | { refused: LeaveRefusalDto }>;
  /** A box's layer colour, picked from its swatch: a palette slot, stored in
   *  the box's view sidecar, one undo step. */
  setBoxColour(boxId: string, colour: number): Promise<OpenResult | { error: string }>;
  /** Mark a tag group spatial, or stop. Geometry already traced is left alone. */
  setGroupSpatial(boxId: string, groupId: string, on: boolean): Promise<OpenResult | { error: string }>;
  /** A traced outline for a zone that does not exist yet: declares the tag,
   *  named as the author named it when drawn ("new-zone" when not), and gives
   *  it the shape in one undo step. */
  createZone(
    boxId: string, groupId: string, polygon: { x: number; y: number }[], name?: string,
  ): Promise<{ result: OpenResult; tagId: string } | { error: string }>;
  /** Import a picture behind a map: opens a picker, copies the file into the
   *  project's assets folder, and places it by the drop rule. Null when the author
   *  cancelled. `place` is the CAMERA at the moment of the ask, so the picture
   *  arrives at a size comfortable to grab at whatever zoom is showing. */
  addBackground(
    boxId: string, groupId: string,
    place: { view: { width: number; height: number }; scale: number; at: { x: number; y: number } },
  ): Promise<{ result: OpenResult; file: string } | { error: string } | null>;
  /** Change one background: move, scale, fade, hide, lock. `coalesce` joins a
   *  continuous gesture (a drag, a scale) into one undo step; a discrete command
   *  (lock, hide) leaves it off and gets its own. */
  editBackground(
    boxId: string, groupId: string, backgroundId: string,
    edit: { x?: number; y?: number; width?: number; height?: number; opacity?: number; hidden?: boolean; locked?: boolean },
    opts?: { coalesce?: boolean },
  ): Promise<OpenResult | { error: string }>;
  /** Move a background through the stack, among the other backgrounds only. */
  restackBackground(
    boxId: string, groupId: string, backgroundId: string, move: "front" | "forward" | "backward" | "back",
  ): Promise<OpenResult | { error: string }>;
  /** Take a picture off the map. The file stays and is swept at session end. */
  removeBackground(boxId: string, groupId: string, backgroundId: string): Promise<OpenResult | { error: string }>;
  /** Move a zone through the stack. Drawing order only: a hand's zone is the
   *  hand's own binding and no geometry gesture touches it. */
  restackZone(
    boxId: string, groupId: string, tagId: string, move: "front" | "forward" | "backward" | "back",
  ): Promise<{ result: OpenResult } | { error: string }>;
  /** Set or clear a zone's outline: one undo step per shape. */
  setZonePolygon(
    boxId: string, groupId: string, tagId: string, polygon: { x: number; y: number }[] | undefined,
  ): Promise<{ result: OpenResult } | { error: string }>;
  /** Take hands off the map: the sites go, the hands stay. */
  removeSitesFromMap(boxId: string, handIds: string[]): Promise<OpenResult | { error: string }>;
  /** Sites moved: where each one now is. Which zone that is, and so which hands
   *  are rebound, is decided in main from the position over the geometry; the
   *  position and the binding are one commit, so they undo together. */
  moveSitesOnMap(
    boxId: string, groupId: string, placements: { id: string; x: number; y: number }[],
  ): Promise<{ result: OpenResult; rebound: SiteRebinding[] } | { error: string }>;
  /** The comment threads about one thing, oldest first. Resolved ones included:
   *  the caller decides whether to show them (Review ▸ Show Resolved). */
  commentsFor(anchor: string): Promise<CommentDto[]>;
  /** Post a message, creating the thread if this is its first. The author name
   *  comes from the app's identity, in main, so every message agrees.
   *
   *  `mark` places the new thread on a canvas: pass it when the thread was
   *  started by dropping a marker, and omit it for one opened from an editor. It
   *  is ignored for a thread that already exists - a marker is moved with
   *  `moveComment`, not by posting a reply from somewhere else. */
  postComment(
    anchor: string, threadId: string, body: string,
    mark?: { canvas: string; x: number; y: number },
  ): Promise<OpenResult | { error: string }>;
  /** Mark a thread complete, or reopen it. */
  setCommentResolved(threadId: string, resolved: boolean): Promise<OpenResult | { error: string }>;
  /** Withdraw one message from a thread, by its index in that thread. The whole
   *  thread goes when nothing readable would be left. */
  deleteComment(threadId: string, index: number): Promise<OpenResult | { error: string }>;
  /** The markers drawn on one canvas: a deck id, `map:<boxId>`, or the project
   *  map's `map`. */
  commentMarkers(canvas: string): Promise<CommentMarkerDto[]>;
  /**
   * Every comment thread in the project, in reading order, for the Review
   * Feedback walk.
   *
   * Gathered in MAIN and read from the loaded project, so it is whatever is on
   * disk: the renderer flushes its pending writes first, exactly as Patterpad
   * does, or a thread posted a second ago is missing from the walk that is
   * meant to visit it.
   */
  reviewFeedback(showResolved: boolean): Promise<ReviewItemDto[]>;
  /** Remember whether the walk is up, so it survives a restart. */
  setReviewWalk(on: boolean): Promise<void>;
  /**
   * Move a marker, and re-decide what it is anchored to.
   *
   * `item` names what it was dropped on, absent for empty canvas, and that is
   * what makes dragging a comment off a card detach it: the anchor is worked out
   * from where the drag ENDED rather than remembered from where it began.
   */
  moveComment(
    threadId: string, canvas: string, x: number, y: number, item?: string,
  ): Promise<OpenResult | { error: string }>;
  /** Who is commenting; absent until they say. Stored in the APP, not the project. */
  identity(): Promise<{ name: string; email?: string } | undefined>;
  /** The name the open project's VCS knows the author by, to offer when none is
   *  stored. Undefined when nothing is open or the VCS cannot say. */
  offeredIdentity(): Promise<string | undefined>;
  setIdentity(identity: { name: string; email?: string }): Promise<void>;
  setShowResolved(on: boolean): Promise<void>;
  /** Open a URL in the real browser. A renderer cannot, and must not try. */
  openExternal(url: string): Promise<void>;
  /** The renderer's first view is mounted, so main may show the window. Sent
   *  once, fire-and-forget; main reveals on a timer too, so a boot that errors
   *  before signalling cannot leave the window hidden. */
  appReady(): void;
  /**
   * Record a canvas's furniture: its frames, whole.
   *
   * One call for every furniture gesture rather than an add/move/edit/remove
   * family, because the renderer already holds the list to draw it and the list
   * is what gets written either way (ops/view.ts). The CALLER names the gesture
   * and decides the coalescing, since only it knows whether this was one drag or
   * a discrete command.
   */
  setCanvasFurniture(
    boxId: string, ref: CanvasRefDto, furniture: CanvasFurnitureDto,
    label: string, coalesce?: string,
  ): Promise<OpenResult | { error: string }>;
  /** Record where cards now sit on a deck's canvas. Writes the box's arrangement
   *  sidecar, never a content shard, and is one undo step per drop. */
  moveCardsOnCanvas(deckId: string, placements: { id: string; x: number; y: number }[]): Promise<OpenResult | { error: string }>;
  /** A new card on a deck's canvas, at `at`, with the deck's other cards pinned
   *  where they currently sit. One undo step, and nothing else moves. */
  createCardOnCanvas(deckId: string, at: { x: number; y: number }, pinned: { id: string; x: number; y: number }[]): Promise<{ result: OpenResult; cardId: string } | { error: string }>;
  /** Arrange cards by dependency and record it: one undo step for the whole tidy.
   *  The canvas sends what only it knows (which cards, where they are, how big a
   *  card is) because the computation lives in main, where ops already lives. */
  layoutDeck(
    deckId: string, ids: string[], current: { id: string; x: number; y: number }[],
    size: { width: number; height: number; gapX: number; gapY: number },
  ): Promise<{ result: OpenResult; positions: { id: string; x: number; y: number }[]; cycles: string[][] } | { error: string }>;
  /** Editor only: tell main which card is selected, so an open Links window
   *  follows along. Fire and forget. */
  setLinkFocus(cardId: string | undefined): Promise<void>;
  /** Links window: the editor's selection moved, or the author asked for
   *  Links... on a card. Only those: a project change is `onLinkReset`. */
  onLinkFocus(handler: (cardId: string | undefined) => void): void;
  /** Links window: the project changed or closed underneath it. Whatever it
   *  shows, walked or not, describes a project that is no longer open. */
  onLinkReset(handler: () => void): void;
  /** Links window: float over the editor. */
  setLinksPinned(on: boolean): Promise<void>;
  /** Links window: close itself (Esc), as Find does. */
  closeLinks(): Promise<void>;
  /** Close the Board from its own chrome (Esc, or the close button), once the
   *  Board has asked whatever it needed to: main lets this close through. */
  closeBoard(): Promise<void>;
  /** Main stopped a close the Board did not ask for (Ctrl+W, Alt+F4, the window
   *  menu): run the Board's own close, which asks when the session is at stake
   *  (ruling Q, review 2026-10). */
  onBoardAskClose(handler: () => void): void;
  /** Close the Coverage window from its own chrome (Esc, or the close button). */
  closeCoverage(): Promise<void>;
  /** Editor: open (or bring forward) the Fields window, where a map of records is edited as a grid. */
  openFields(): Promise<void>;
  /** Editor: what the Fields window should show now. Sent on every selection move and edit, only when it
   *  changed; main keeps the last one for a window that opens later. */
  sendFieldsState(state: FieldsWinState): Promise<void>;
  /** Editor: the Fields window edited a field. Apply it as the page's own edit is applied (one undo step). */
  onFieldsCommit(handler: (edit: FieldsEdit) => void): void;
  /** Editor: the Fields window started or stopped following the selection. */
  onFieldsFollow(handler: (on: boolean) => void): void;
  /** Fields window: the last state the editor sent, read as it boots. */
  fieldsState(): Promise<FieldsWinState>;
  /** Fields window: what the editor now says it should show. */
  onFieldsState(handler: (state: FieldsWinState) => void): void;
  /** Fields window: an edit, for the editor to apply. */
  commitFields(edit: FieldsEdit): Promise<void>;
  /** Fields window: follow the editor's selection, or stay on the item shown (remembered). */
  setFieldsFollow(on: boolean): Promise<void>;
  /** Fields window: float over the editor. */
  setFieldsPinned(on: boolean): Promise<void>;
  /** Fields window: close itself (Esc, or the close button). */
  closeFields(): Promise<void>;

  // --- view extensions (patterkit design/view-extensions.md) -----------------------
  /** File > Add Extension...: pick an extension's package (a folder or an npm pack .tgz) and install its views
   *  on this machine. An extension the project doesn't take goes in (its manifest and pin, as one undo step, with
   *  any it requires that the project lacks): the project comes back. One the project takes is offered at a
   *  newer version, and never taken back to an older one: `installed` when the project stays as it was, with
   *  `note` when it keeps a newer pin. `expect` (a view "(not installed)..."): only that extension's package
   *  will do. Null: cancelled. */
  addExtension(expect?: string): Promise<OpenResult | { installed: string; name: string; note?: string } | { error: string } | null>;
  /** File > Extensions...: open (or bring forward) the Extensions window, on one extension when `focus` names it. */
  openExtensions(focus?: string): Promise<void>;
  /** Remove from Project... (asked for in the Extensions window): refused while another extension needs it, asked
   *  first with how much data it has, then one undo step that keeps the data. Null: cancelled. */
  removeExtension(id: string): Promise<OpenResult | { error: string } | null>;
  /** Update... (asked for in the Extensions window): the extension's package, then what will happen, asked first.
   *  The project comes back when it took the new version; `installed` when only this machine changed (`reinstalled`
   *  for the same version; `note` when there was nothing to do). Null: cancelled. */
  updateExtension(id: string): Promise<OpenResult | { installed: string; name: string; note?: string; reinstalled?: true } | { error: string } | null>;
  /** Extensions window: its rows, read as it boots. */
  extensionsState(): Promise<ExtensionsWinState>;
  /** Extensions window: its rows again, whenever they change. */
  onExtensionsState(handler: (state: ExtensionsWinState) => void): void;
  /** Extensions window: a project step, handed to the editor (where it lands as one undo step). */
  extensionsAsk(ask: ExtensionsAsk): Promise<void>;
  /** Extensions window: uninstall one version of an extension's views from this machine, asked first. */
  uninstallExtension(id: string, version: string): Promise<void>;
  /** Extensions window: float over the editor. */
  setExtensionsPinned(on: boolean): Promise<void>;
  /** Extensions window: close itself (Esc, or the close button). */
  closeExtensions(): Promise<void>;
  /** Each time main works out the project's views again: which are installed here (a field's Edit opens its
   *  editor view only then). */
  onViewOffers(handler: (offers: ViewOfferDto[]) => void): void;
  /** Open (or bring forward) one of the project's views in its own window. */
  openView(extension: string, view: string): Promise<{ error: string } | undefined>;

  /** Coverage window: float over the editor (Board + Find's pin). */
  setCoveragePinned(on: boolean): Promise<void>;
  /** Coverage window: remember the card table's order. */
  setCoverageOrder(order: CoverageOrder): Promise<void>;
  /** Coverage window: bring the editor forward with Project Settings open at
   *  a section ("world" for the drivers). */
  openProjectSettings(section: string): Promise<void>;
  /** A DIFFERENT project was opened underneath this window: whatever it is
   *  showing describes a project that is no longer open. Every tool window
   *  that reads the project should listen (see the satellite registry in
   *  main/windows.ts). */
  onProjectChanged(handler: () => void): void;
  /** Compile and write the .storyletsc bundle to its declared path. `pin` is
   *  the manual Publish's: first write down every address still following its
   *  title (design/pin-on-publish.md), one undo step, and say how many.
   *  Auto Rebuild leaves it off. */
  exportBundle(opts?: { pin?: boolean }): Promise<{ path: string; pinned: number } | { error: string }>;
  /** Publish Spreadsheet: the whole project as a readable .xlsx workbook,
   *  through a native Save dialog. Null = cancelled. */
  exportXlsx(): Promise<{ path: string } | { error: string } | null>;
  /** Publish Playable HTML: the project as one self-contained .html that
   *  plays in any browser, through a native Save dialog. Null = cancelled. */
  exportHtml(): Promise<{ path: string } | { error: string } | null>;

  // --- the game's shared scopes folder (patterkit design/shared-scopes.md) ------
  /** "Share Scopes with Other Tools...": create a `game-scopes/` folder where the author
   *  picks (native folder dialog, opened at the version-control root above the project),
   *  and write the project's scopes files into it. Null = cancelled. */
  shareScopes(): Promise<OpenResult | { error: string } | null>;

  // --- the paired Patter project (the project shard's `patter`) --------------
  /** Pick a Patter project for Project Settings, as a path relative to this project. Null = cancelled. */
  choosePatterProject(): Promise<{ path: string } | null>;
  /** Show Scene in Patterpad: open the paired Patter project at the scene named after the card.
   *  `published` says whether the Patter project's published bundle already has that scene.
   *  When Patterpad can't be found, main asks in the window (`onPrompt`) and offers the file picker.
   *  Null = cancelled (the author didn't point at it). */
  editInPatterpad(cardId: string): Promise<{ address: string; published: boolean } | { error: string } | null>;

  // --- the send envelope (.storyletpack, Reboot 7.1) -------------------------
  /** Write the open project to a .storyletpack (native save dialog).
   *  Null = cancelled. */
  exportPack(): Promise<{ path: string } | { error: string } | null>;

  /** Folding a RETURNED pack into the open project, merging by id against the
   *  pack that was sent, first half: pick the two packs and RUN the merge,
   *  without writing. The summary is what the confirmation is built from. Null
   *  when a picker was cancelled. */
  mergePackPlan(): Promise<{ summary: PackMergeSummary } | { error: string } | null>;
  /** Write the planned merge. Null when there is nothing planned (the author said
   *  no, or the plan was already committed). */
  mergePackCommit(): Promise<OpenResult | { error: string } | null>;
  /** Throw the planned merge away: the author declined it. */
  mergePackDrop(): Promise<void>;

  // --- the pack exchange ------------------------------------------------------
  // Three calls, for someone who was given an address and a code. Everything
  // here is main's: the renderer never sees a key.

  /** Pair with the address, fetch the project, and open it. Null when a picker
   *  was cancelled. `fingerprint` is the certificate the answer must be coming
   *  over, when a whole link was pasted rather than a bare address; without one
   *  the address is taken on trust the first time, as it always was. */
  connectServer(address: string, code: string, fingerprint?: string): Promise<OpenResult | { error: string } | null>;
  /** Open Storyletpack, first half: pick the pack, and say whether it names an
   *  address. Null when the picker was cancelled. */
  choosePack(): Promise<{ path: string; address?: string } | null>;
  /** Open a chosen pack as a project, with no record of where it came from:
   *  what a cancelled connect falls back to, and what a pack that names no
   *  address does straight away. Null = cancelled at the folder picker. */
  openPackAt(path: string): Promise<OpenResult | { error: string } | null>;
  /** Forget the key paired with this address. */
  forgetServer(address: string): Promise<void>;
  /** Take the server's latest revision into the open project. */
  serverPull(): Promise<ServerPullResult>;
  /** Send the open project up. `note` rides on the revision; `acknowledge`
   *  carries the breaks the author ticked after a refusal that named them. */
  serverPush(note?: string, acknowledge?: string[]): Promise<ServerPushResult>;
  /** Whatever the OS handed the app at launch: a double-clicked project, or a
   *  double-clicked pack (which unpacks first, or is offered when it names an
   *  address). Null = nothing was passed, so boot falls back to the last
   *  project. Consumed once. */
  launchTarget(): Promise<OpenResult | { error: string } | PackOffer | null>;
  /** The OS asked the RUNNING app to open something (a second double-click). */
  onProjectOpened(handler: (result: OpenResult | { error: string } | PackOffer) => void): void;

  // --- Live Link (design/live-link.md) ---------------------------------------
  /** Start / stop the loopback server (the chip and Play > Live Link); each
   *  answers with the state it left things in. */
  liveLinkStart(): Promise<LiveLinkStatus>;
  liveLinkStop(): Promise<LiveLinkStatus>;
  liveLinkStatus(): Promise<LiveLinkStatus>;
  /** Every window that shows the link's state listens: the editor's chip and
   *  the Board's banner and switch. */
  onLiveLinkStatus(handler: (status: LiveLinkStatus) => void): void;
  /** Board only: the last snapshot and recent trace, for a Board that opens
   *  (or enters Live mode) after the game has started. */
  liveLinkSnapshot(): Promise<LiveLinkSnapshot>;
  /** Point the Board at another participant's flow (design/live-link.md). */
  liveLinkFollow(flowId: string): Promise<LiveLinkStatus>;
  /** Board only: the game's frames as they arrive. */
  onLiveLinkFrame(handler: (frame: LiveLinkFrame) => void): void;

  onMenu(handler: (command: MenuCommand) => void): void;

  /** main asks the way out of a project the server has not seen the whole of;
   *  answer with the chosen button INDEX. Same contract as the updater's prompt
   *  next door, and for the same reason: the app has ONE dialog style, and the
   *  only native surfaces are the file and folder pickers. */
  onLeavePrompt(handler: (opts: LeavePromptDto) => Promise<number>): void;
  /** The answered prompt's last word: the revision a push landed as, held for a
   *  beat, or nothing to say and straight down. */
  onLeaveSettled(handler: (opts: LeaveSettledDto) => void): void;

  // --- main's questions (app-shell's window prompt) ----------------------------
  /** main asks a question in the window (Show Scene in Patterpad's Locate, the view extensions' asks);
   *  answer with the index of the button chosen. Registered at boot: a question nobody answers waits five
   *  minutes, then takes its `cancelId`. */
  onPrompt(handler: (prompt: AppPrompt) => Promise<number>): void;

  // --- The auto-updater (design/shared-shell.md, sixth slice) -----------------
  // Four channels the shell's updater expects a renderer to answer. It does NOT
  // degrade to a native dialog if we stay silent: it waits 300 seconds and then
  // resolves to its own fallback, so these are required, not optional.
  /** main asks: is anything unwritten? Answer synchronously from the save controller. */
  onUpdaterCheckDirty(handler: () => boolean): void;
  /** main asks: write now, before I restart to install. */
  onUpdaterSaveBeforeInstall(handler: () => Promise<{ ok: boolean }>): void;
  /** main asks a question; answer with the chosen button INDEX (showMessageBox's contract). */
  onUpdaterPrompt(handler: (opts: UpdaterPromptOptions) => Promise<number>): void;
  /** Live download progress, for a dialog opened with `progress: true`. */
  onUpdaterDownloadProgress(handler: (p: UpdaterDownloadProgress) => void): void;
  /** An update downloaded on its own and is ready: a "Restart to update" chip
   *  in the top bar (the shell's showUpdateReady), never a dialog. */
  onUpdaterReady(handler: (info: UpdaterReadyInfo) => void): void;
  /** The chip's click: restart and install, after the usual unsaved-edits question. */
  updaterRestart(): void;

  // --- the command palette (Cmd+K), the shell's two channels -----------------
  /** The live application menu, flattened (app-shell palette-main). */
  paletteCommands(): Promise<PaletteCommand[]>;
  /** Run the menu item the palette picked, as clicking it would. */
  paletteRun(id: string): void;

  // --- What's New, the shell's two channels ------------------------------------
  /** At launch: this version, the one before it, and the tickbox (app-shell whats-new-main). */
  whatsNewState(): Promise<WhatsNewState>;
  /** The "Show what's new after updates" tickbox. */
  setWhatsNewShow(show: boolean): void;
  /** The launch dialog was closed: main stops giving the launch answer. */
  whatsNewSeen(): void;
}

// --- the Fields window (Pattershot's brief, "a map of records edited in a helper window", H1 to H5) ------

/** One map of records on the item shown, as the Fields window draws it: the field's declaration and value,
 *  and what its cells need from the project, sent as data because an adapter's functions can't cross to
 *  another window. */
export interface FieldsGrid {
  extension: string;
  extensionName: string;
  field: string;
  decl: ExtensionFieldDto;
  value: unknown;
  /** The sentence when somebody else holds the extension's data here, else null: the grid is read-only. */
  locked: string | null;
  /** The nodes the key and the cells offer, by kind. */
  nodes: Record<string, { id: string; label: string }[]>;
  /** A held node the choices leave out, by kind then id: its name. */
  labels: Record<string, Record<string, string>>;
  /** The extension's project lists a pick offers, by name. */
  lists: Record<string, string[]>;
}

/** What the Fields window shows: the item and its maps of records, or why there are none. */
export interface FieldsWinState {
  hasProject: boolean;
  /** The item shown ("card", "bell"), or null with nothing selected (or the held item has gone). */
  node: { id: string; kind: string; label: string } | null;
  /** Nothing here can be written (a project open read-only). */
  readOnly: boolean;
  grids: FieldsGrid[];
  /** Where such fields are, for the window to say when it has none to show ("Select a card to edit
   *  Performance here."); empty when the project's extensions have none. */
  hint: string;
}

/** One edit from the Fields window: a node's extension field, the whole map (undefined clears it). */
export interface FieldsEdit { nodeId: string; extension: string; field: string; value: unknown }

// --- view extensions (patterkit design/view-extensions.md) --------------------------------------------

/** One value a view writes: a node's field of the view's own extension, cleared when `value` is absent. */
export interface ExtensionEditDto { node: string; field: string; value?: unknown }

/** Why a view's write was refused, as the view protocol says it (app-shell `ViewRefusal`'s codes). */
export type ExtensionWriteRefusal = "held" | "read-only" | "gone" | "bad-request" | "failed";

/** A view's write: the fresh project, or the refusal and why. */
export type ExtensionWriteResult = OpenResult | { error: string; code: ExtensionWriteRefusal };

// --- the channels -------------------------------------------------------------
//
// Every name that crosses the bridge, in one place both ends are written
// against. The preload invokes through `INVOKE_CHANNELS` and main registers its
// handlers through it (main ipc/registrar.ts), so a channel spelt two ways is a
// type error, and an argument list that drifts from the method it serves is one
// too. A contract test (preload/channels.test.ts) holds what the types cannot:
// every channel here has exactly one handler in main, and the preload calls
// every one.
//
// The updater's nine channels are the shell's and stay out of this list: the
// preload writes them out literally, and updater-channels.test.ts holds them.
// So are the command palette's two (app-shell palette-main registers main's half).

/**
 * Every channel the renderer INVOKES, and the `StudioApi` method that invokes
 * it. One channel per method, so a method's signature IS its channel's: the
 * arguments main's handler receives and the answer it gives.
 */
export const INVOKE_CHANNELS = {
  "state:get": "getState",
  "project:openDialog": "openProjectDialog",
  "project:openPath": "openProjectPath",
  "project:reveal": "revealProject",
  "project:create": "createProject",
  "example:open": "openExample",
  "project:close": "closeProject",
  "state:clearRecents": "clearRecents",
  "project:revalidate": "revalidate",
  "project:current": "project",
  "project:vcStatus": "vcStatus",
  "state:setTheme": "setTheme",
  "state:setLastPlace": "setLastPlace",
  "state:setPanes": "setPanes",
  "state:setAutoRebuild": "setAutoRebuild",
  "state:setViewMode": "setViewMode",
  "state:setNavExpanded": "setNavExpanded",
  "state:setMapLayers": "setMapLayers",
  "state:setCardGroup": "setCardGroup",
  "state:setCanvasCameras": "setCanvasCameras",
  "project:settings": "projectSettings",
  "project:saveSettings": "saveProjectSettings",
  "box:create": "createBox",
  "box:duplicate": "duplicateBox",
  "box:delete": "deleteBox",
  "box:move": "moveBox",
  "deck:move": "moveDeck",
  "hand:move": "moveHand",
  "box:save": "saveBox",
  "stage:rename": "renameStage",
  "property:rename": "renameProperty",
  "stage:gates": "stageGates",
  "box:catalogue": "boxCatalogue",
  "deck:duplicate": "duplicateDeck",
  "template:duplicate": "duplicateTemplate",
  "hand:duplicate": "duplicateHand",
  "tag-group:duplicate": "duplicateTagGroup",
  "hand:detail": "handDetail",
  "hand:cards": "handCards",
  "hand:save": "saveHand",
  "hand:create": "createHand",
  "hand:delete": "deleteHand",
  "template:detail": "templateDetail",
  "template:save": "saveTemplate",
  "template:create": "createTemplate",
  "template:delete": "deleteTemplate",
  "tag-group:detail": "tagGroupDetail",
  "tag-group:save": "saveTagGroup",
  "tag-group:create": "createTagGroup",
  "tag-group:createMap": "createGroupAsMap",
  "tag-group:delete": "deleteTagGroup",
  "card:save": "saveCard",
  "extension:setValue": "setExtensionValue",
  "extension:setValues": "setExtensionValues",
  "extension:add": "addExtension",
  "extensions:open": "openExtensions",
  "extension:remove": "removeExtension",
  "extensions:state": "extensionsState",
  "extension:update": "updateExtension",
  "extensions:ask": "extensionsAsk",
  "extension:uninstall": "uninstallExtension",
  "extensions:setPin": "setExtensionsPinned",
  "extensions:close": "closeExtensions",
  "view:open": "openView",
  "card:create": "createCard",
  "card:duplicate": "duplicateCard",
  "card:move": "moveCard",
  "card:moveToDeck": "moveCardToDeck",
  "card:delete": "deleteCard",
  "card:deleteMany": "deleteCards",
  "card:deleteAcross": "deleteCardsAcross",
  "card:catalogue": "cardCatalogue",
  "deck:create": "createDeck",
  "deck:delete": "deleteDeck",
  "deck:rename": "renameDeck",
  "menu:setDeckFocused": "setDeckFocused",
  "edit:undo": "undo",
  "edit:redo": "redo",
  "edit:undoStep": "undoStep",
  "clashes:list": "listClashes",
  "clashes:resolve": "resolveClash",
  "clashes:markResolved": "markClashResolved",
  "search:undoStep": "searchUndoStep",
  "table:open": "openTable",
  "board:setPin": "setBoardPinned",
  "state:setBoardFollow": "setBoardFollow",
  "state:setBoardView": "setBoardView",
  "state:setBoardBox": "setBoardBox",
  "search:open": "openSearch",
  "search:pendingQuery": "pendingSearchQuery",
  "search:setPin": "setSearchPinned",
  "search:reveal": "searchReveal",
  "search:close": "closeSearch",
  "search:propertyUsage": "propertyUsage",
  "search:propertyUsageMany": "propertyUsageMany",
  "search:fieldUsage": "fieldUsage",
  "search:declaredFields": "declaredFields",
  "search:replacePreview": "replacePreview",
  "search:replaceApply": "replaceApply",
  "editor:flushed": "editorFlushed",
  "view:resetWindows": "resetWindows",
  "table:bundle": "tableBundle",
  "project:hash": "projectHash",
  "table:exportSave": "exportSave",
  "table:importSave": "importSave",
  "coverage:open": "openCoverage",
  "coverage:info": "coverageInfo",
  "problem:declareProperty": "declareProperty",
  "problem:repointTag": "repointTag",
  "problem:pickStage": "pickStage",
  "problem:pickTagStage": "pickTagStage",
  "problem:addOutcome": "addOutcome",
  "problem:createScene": "createPatterScene",
  "project:planMapUpgrade": "planMapUpgrade",
  "project:upgradeProjectMap": "upgradeProjectMap",
  "coverage:overlay": "coverageOverlay",
  "coverage:setOverlay": "setCoverageOverlay",
  "coverage:run": "coverageRun",
  "coverage:addDrivers": "coverageAddDrivers",
  "coverage:cancel": "coverageCancel",
  "coverage:propose": "proposeDrivers",
  "coverage:setPin": "setCoveragePinned",
  "coverage:setOrder": "setCoverageOrder",
  "settings:open": "openProjectSettings",
  "links:open": "openLinks",
  "links:for": "linksFor",
  "graph:deck": "deckGraph",
  "map:box": "boxMap",
  "map:project": "projectMaps",
  "map:view": "projectMapView",
  "map:zone": "mapZone",
  "map:use": "useProjectMap",
  "map:colour": "setBoxColour",
  "map:setSpatial": "setGroupSpatial",
  "map:createZone": "createZone",
  "map:addBackground": "addBackground",
  "map:editBackground": "editBackground",
  "map:restackBackground": "restackBackground",
  "map:removeBackground": "removeBackground",
  "map:restack": "restackZone",
  "map:setPolygon": "setZonePolygon",
  "map:removeSites": "removeSitesFromMap",
  "map:moveSites": "moveSitesOnMap",
  "comments:for": "commentsFor",
  "comments:post": "postComment",
  "comments:resolve": "setCommentResolved",
  "comments:delete": "deleteComment",
  "comments:markers": "commentMarkers",
  "review:feedback": "reviewFeedback",
  "review:setWalk": "setReviewWalk",
  "comments:move": "moveComment",
  "identity:get": "identity",
  "identity:offer": "offeredIdentity",
  "identity:set": "setIdentity",
  "comments:showResolved": "setShowResolved",
  "shell:openExternal": "openExternal",
  "canvas:setFurniture": "setCanvasFurniture",
  "view:moveCards": "moveCardsOnCanvas",
  "view:newCard": "createCardOnCanvas",
  "view:layout": "layoutDeck",
  "links:setFocus": "setLinkFocus",
  "links:setPin": "setLinksPinned",
  "links:close": "closeLinks",
  "board:close": "closeBoard",
  "coverage:close": "closeCoverage",
  "fields:open": "openFields",
  "fields:state": "sendFieldsState",
  "fields:current": "fieldsState",
  "fields:commit": "commitFields",
  "fields:setFollow": "setFieldsFollow",
  "fields:setPin": "setFieldsPinned",
  "fields:close": "closeFields",
  "bundle:export": "exportBundle",
  "xlsx:export": "exportXlsx",
  "html:export": "exportHtml",
  "pack:export": "exportPack",
  "project:shareScopes": "shareScopes",
  "patter:choose": "choosePatterProject",
  "patter:edit": "editInPatterpad",
  "pack:choose": "choosePack",
  "pack:openAt": "openPackAt",
  "server:connect": "connectServer",
  "server:forget": "forgetServer",
  "server:pull": "serverPull",
  "server:push": "serverPush",
  "pack:mergePlan": "mergePackPlan",
  "pack:mergeCommit": "mergePackCommit",
  "pack:mergeDrop": "mergePackDrop",
  "project:launchTarget": "launchTarget",
  "liveLink:start": "liveLinkStart",
  "liveLink:stop": "liveLinkStop",
  "liveLink:status": "liveLinkStatus",
  "liveLink:snapshot": "liveLinkSnapshot",
  "liveLink:follow": "liveLinkFollow",
} as const satisfies Record<string, keyof StudioApi>;

export type InvokeChannel = keyof typeof INVOKE_CHANNELS;
type Serves<C extends InvokeChannel> = StudioApi[(typeof INVOKE_CHANNELS)[C]];
/** What the renderer passes on `C`, as the method that invokes it takes them. */
export type InvokeArgs<C extends InvokeChannel> = Parameters<Serves<C>>;
/** What main answers on `C`, as the method that invokes it promises it. */
export type InvokeResult<C extends InvokeChannel> = Awaited<ReturnType<Serves<C>>>;

/** A channel's payload, declared for the type and nothing else: the value is
 *  never read, only the list of names is. */
const carries = <T>(): T => undefined as T;

/**
 * Everything main SENDS a window unasked, and what each carries. `void` is a
 * nudge with nothing in it. Three of these are sent by the shell rather than by
 * us (`state:pinned` by the tool-window kit, `links:reset` and PROJECT_CHANGED
 * by the session's satellites, both on names main hands it), and are here
 * because the preload listens on them all the same.
 */
export const PUSH_CHANNELS = {
  "state:theme": carries<ThemeChoice>(),
  "state:pinned": carries<boolean>(),
  "search:seed": carries<SearchOpen>(),
  "search:navigate": carries<ReviewAt>(),
  "editor:flush": carries<void>(),
  "replace:applied": carries<number>(),
  // Find's toast Undo, asked of the editor (`ask` pairs it with the reply).
  "editor:undoStep": carries<{ ask: number; id: number }>(),
  "coverage:done": carries<void>(),
  [JOB_PROGRESS_CHANNEL]: carries<JobProgress>(),
  [PROJECT_CHANGED]: carries<void>(),
  "links:focus": carries<string | undefined>(),
  "links:reset": carries<void>(),
  "fields:show": carries<FieldsWinState>(),
  "fields:edit": carries<FieldsEdit>(),
  "fields:follow": carries<boolean>(),
  "views:offers": carries<ViewOfferDto[]>(),
  "extensions:show": carries<ExtensionsWinState>(),
  "board:askClose": carries<void>(),
  "project:opened": carries<OpenResult | { error: string } | PackOffer>(),
  "liveLink:status": carries<LiveLinkStatus>(),
  "liveLink:frame": carries<LiveLinkFrame>(),
  "menu": carries<MenuCommand>(),
  "server:leave-prompt": carries<LeavePromptDto>(),
  "server:leave-settled": carries<LeaveSettledDto>(),
};

export type PushChannel = keyof typeof PUSH_CHANNELS;
export type PushPayload<C extends PushChannel> = (typeof PUSH_CHANNELS)[C];
/** The arguments after the channel name: none for a nudge, else the payload. */
export type PushArgs<C extends PushChannel> = [PushPayload<C>] extends [void] ? [] : [PushPayload<C>];

/** What the renderer SENDS main without waiting for an answer. */
export const SEND_CHANNELS = {
  "app:ready": carries<void>(),
  "server:leave-shown": carries<void>(),
  "server:leave-reply": carries<number>(),
  // The editor's answer to "editor:undoStep".
  "editor:undoStepReply": carries<{ ask: number; result: "done" | "stale" }>(),
};

export type SendChannel = keyof typeof SEND_CHANNELS;
export type SendArgs<C extends SendChannel> = [(typeof SEND_CHANNELS)[C]] extends [void] ? [] : [(typeof SEND_CHANNELS)[C]];
