// ---------------------------------------------------------------------------
// What the node canvas draws: a card's abbreviated face, and the edges between
// them. The behaviour lives in canvas-surface; this is the ink.
//
// Shared with the canvas lab (packages/storyletter/dev), which is how the face gets
// judged by eye without launching the app. One face, two callers: if the lab
// drew its own the lab would stop being evidence.
//
// The rules here were settled by looking at it (design/graphical-views.md
// section 3, "The node face"):
//   - bands, and nothing shares a band with something that can grow
//   - titles, never gameIds
//   - no outcome count: tried three ways, removed
//   - anything carrying meaning holds a floor in SCREEN pixels
//   - anything inside the face is clipped to the face
// ---------------------------------------------------------------------------

import Konva from "konva";
import { rescalable, type CanvasItem, type DrawContext } from "./canvas-surface.js";
import { heatInk as coverageInk, type CardHeat } from "./coverage-art.js";
import { charColour, type CanvasTokens } from "./canvas-tokens.js";
import type { GraphEdge } from "../../shared/api.js";

export const NODE_W = 190;
export const NODE_H = 76;
/** The shell's `--radius-md` (6px since the October 2026 UI review). */
export const NODE_RADIUS = 6;

/** A card as the canvas holds it. */
export interface CardNode extends CanvasItem {
  /** What the author called it. */
  title: string;
  /** The DECK's title, not its gameId. */
  deck: string;
  /** The deck's stored colour (DeckDto `colour`), which wins over its title's
   *  hash: a renamed deck keeps the colour it had. */
  deckColour?: number;
  /** Name the deck in the card's foot: on a canvas that holds more than one deck (Links). A deck's own
   *  canvas leaves it off, since every card would repeat the heading above it. */
  showDeck?: boolean;
  /** The subject of the view, drawn a shade stronger: the Links canvas's focus
   *  card. NOT selection - this never changes as the pointer moves, so it cannot
   *  drag the items into a repaint (see DrawContext). */
  emphasis?: boolean;
  /** The coverage overlay's reading, when it is on. "warm" and "absent" draw
   *  nothing: the overlay marks what is missing, not what is fine. */
  heat?: CardHeat;
}

// The face's bands.
const PAD_L = 14;
const PAD_R = 12;
const FOOT_H = 22;
/** Below this the glyphs are mush, so the face abbreviates rather than shrinks. */
export const TITLE_FLOOR = 0.34;
/** The title: two lines of it at most, set from the top of the face. */
const TITLE_PX = 14;
const TITLE_LINE_HEIGHT = 1.25;
const TITLE_TOP = 11;
/** The foot's text, and how far into the foot band it sits. */
const FOOT_PX = 10.5;
const FOOT_TEXT_INSET = 6;
/** The deck stripe and the coverage band hold these widths on SCREEN, as a
 *  floor: they are identity and finding, and have to survive any zoom. */
const STRIPE_PX = 4;
const HEAT_BAND_PX = 3;
/** Below this the foot goes; the deck stripe carries the deck on its own. */
export const FOOT_FLOOR = 0.6;

/** The node canvas's snap step, in world units. */
export const NODE_GRID = 20;

/** The gaps Arrange leaves between cards, in world units. Chosen so that a step
 *  is a whole number of grid squares (`NODE_GRID`, 20): 190 + 50 is 240
 *  across and 76 + 44 is 120 down, so an arrangement lands on the grid a drop
 *  would snap it to. The down gap was 40, which put every row after the first
 *  off the grid by a multiple of four. */
export const ARRANGE_GAP = { x: 50, y: 44 } as const;

/** Where the author has put cards, keyed by card id. Sparse. */
export type Placed = Record<string, { x: number; y: number }>;

/** Where the default grid starts, and the gaps between its cards, in world
 *  units. */
const LAYOUT_ORIGIN = 60;
const LAYOUT_GAP = { x: 50, y: 74 } as const;

/**
 * Lay the deck out: the author's own positions where they exist, a default grid
 * where they do not.
 *
 * The default is deliberately dumb (the deck's order, in rows) because a clever
 * default the author then has to undo is worse than an obvious one, and
 * layout-as-a-verb is its own feature.
 *
 * A card added after an arrangement takes its grid slot, which can land it on top
 * of an arranged card. That is visible and one drag from fixed, whereas hunting
 * for a free space and putting it somewhere unpredictable is neither.
 */
export function gridLayout(
  cards: { id: string; title: string; deck: string }[], placed: Placed = {}, columns = 4,
): CardNode[] {
  return cards.map((card, i) => ({
    ...card,
    x: placed[card.id]?.x ?? LAYOUT_ORIGIN + (i % columns) * (NODE_W + LAYOUT_GAP.x),
    y: placed[card.id]?.y ?? LAYOUT_ORIGIN + Math.floor(i / columns) * (NODE_H + LAYOUT_GAP.y),
    width: NODE_W,
    height: NODE_H,
    cornerRadius: NODE_RADIUS,
  }));
}

export function drawCardNode(item: CardNode, ctx: DrawContext): Konva.Group {
  const { tokens, scale } = ctx;
  const group = new Konva.Group();
  /** What the zoom changes, set again in place on every zoom that crosses no
   *  floor (canvas-surface `rescalable`). */
  const fits: ((scale: number) => void)[] = [];
  group.add(new Konva.Rect({
    width: item.width, height: item.height,
    fill: tokens.card,
    // The border does NOT change when selected: the surface draws a ring on the
    // boundary, and doing both reads as one heavy band rather than a selection.
    // Emphasis is a different thing: it says "this is the card the view is ABOUT",
    // and it is fixed for as long as the view is.
    stroke: item.emphasis === true ? tokens.ink : tokens.line,
    strokeWidth: item.emphasis === true ? 2 : 1,
    cornerRadius: NODE_RADIUS,
    // No shadow: nothing in the family casts one at rest (the October 2026 UI review); the edge is the line.
  }));

  // The deck stripe: the one piece of identity that survives every zoom, so a
  // cluster still reads as decks when the words have gone. It keeps a floor in
  // screen pixels for exactly that reason, and is clipped to the card's rounded
  // rect because Konva clamps a corner radius to a narrow shape's width - a
  // 4-wide stripe cannot curve by 6, and its square corners poked out past the
  // card's edge. The clip lives in a nested group so the card's own edge, drawn
  // outside it, survives.
  const stripe = new Konva.Group({
    clipFunc: (c) => { c.beginPath(); c.roundRect(0, 0, item.width, item.height, NODE_RADIUS); },
  });
  const stripeRect = new Konva.Rect({ height: item.height, fill: charColour(tokens, item.deck, item.deckColour) });
  fits.push((s) => stripeRect.width(Math.max(STRIPE_PX, STRIPE_PX / s)));
  stripe.add(stripeRect);
  group.add(stripe);

  const done = (): Konva.Group =>
    rescalable(group, scale, (s) => { for (const fit of fits) fit(s); }, [TITLE_FLOOR, FOOT_FLOOR]);
  if (scale < TITLE_FLOOR) return done();

  // Two lines, then Konva truncates on the real font metrics: a fixed height is
  // what arms the ellipsis on a wrapped block, and measuring beats guessing at
  // character counts.
  group.add(new Konva.Text({
    x: PAD_L, y: TITLE_TOP,
    width: item.width - PAD_L - PAD_R,
    height: TITLE_PX * TITLE_LINE_HEIGHT * 2,
    text: item.title,
    fontFamily: tokens.fontRead, fontSize: TITLE_PX, lineHeight: TITLE_LINE_HEIGHT,
    fill: tokens.ink,
    wrap: "word", ellipsis: true,
  }));

  // The coverage band, along the foot: the one place on the face that is not
  // already carrying identity. A tint over the whole card was the first try and
  // it fought the deck stripe for the same job (whose card is this), so the
  // finding gets its own band and the card keeps its colour.
  const heatInk = item.heat === undefined ? undefined : coverageInk(item.heat, tokens);
  if (heatInk !== undefined) {
    const band = new Konva.Group({
      clipFunc: (c) => { c.beginPath(); c.roundRect(0, 0, item.width, item.height, NODE_RADIUS); },
    });
    const bar = new Konva.Rect({ width: item.width, fill: heatInk });
    fits.push((s) => { const h = Math.max(HEAT_BAND_PX, HEAT_BAND_PX / s); bar.y(item.height - h); bar.height(h); });
    band.add(bar);
    group.add(band);
  }

  if (scale < FOOT_FLOOR) return done();

  // With the overlay on, the foot says what the band means. A colour nobody can
  // name is a decoration; the word is what makes it a report. Otherwise it names
  // the deck, but only where the canvas holds more than one: on a deck's own
  // canvas every card would repeat the heading above it. It's a name, so it's
  // set in the UI face, not mono.
  const foot = item.heat === "cold" ? "never dealt"
    : item.heat === "unplayed" ? "never played"
    : item.showDeck === true ? item.deck : "";
  if (foot === "") return done();
  group.add(new Konva.Text({
    x: PAD_L, y: item.height - FOOT_H + FOOT_TEXT_INSET,
    width: item.width - PAD_L - PAD_R,
    text: foot,
    fontFamily: tokens.fontUi, fontSize: FOOT_PX,
    fill: heatInk ?? tokens.muted,
    wrap: "none", ellipsis: true,
  }));
  return done();
}

/** A column caption drawn ON the canvas, so it pans and zooms with the column it
 *  belongs to (Blueprints does the same with its comment titles). Used by the
 *  Links canvas, whose three columns need naming. */
export function paintCaptions(
  layer: Konva.Container, tokens: CanvasTokens,
  captions: { text: string; x: number; y: number; width: number }[],
): void {
  for (const caption of captions) {
    layer.add(new Konva.Text({
      x: caption.x, y: caption.y, width: caption.width,
      text: caption.text.toUpperCase(),
      fontFamily: tokens.fontUi, fontSize: 10, letterSpacing: 0.7,
      fill: tokens.muted, align: "center", listening: false,
    }));
  }
}

/** The four classes' inks: the SAME colours the Links window gives those four
 *  words (links.css), so a reader who has learnt one surface has learnt the
 *  other. Never `--line`: that is for rules between rows, and an edge in it is
 *  invisible on either ground. */
function edgeInk(tokens: CanvasTokens, cls: GraphEdge["cls"]): string {
  return cls === "enable" ? tokens.ok
    : cls === "disable" ? tokens.danger
    : cls === "influence" ? tokens.warn
    : tokens.muted;
}

/** How one edge is stroked, in SCREEN pixels: the painter divides by the zoom,
 *  and the key draws it at one to one. */
export interface EdgeStroke {
  ink: string;
  width: number;
  /** Dash and gap, when the line is dashed. */
  dash?: [number, number];
  opacity: number;
}

/** The arrowhead, in screen pixels. Exported for the key, which draws its own. */
export const ARROW_LENGTH = 9;
export const ARROW_WIDTH = 7;

/**
 * THE rule for what an edge looks like: its class and what a coverage run said
 * about it, in, a stroke out. One function because two readers need it, the
 * painter and the key (edge-key.ts), and a key that kept its own copy would be
 * wrong the first time either changed.
 */
export function edgeStroke(
  tokens: CanvasTokens, cls: GraphEdge["cls"], evidence?: GraphEdge["evidence"],
): EdgeStroke {
  // Evidence rides on TOP of the class ink rather than replacing it: an edge
  // is still an enable or an influence, and what a coverage run saw about it
  // is a second axis (design/graphical-views.md 4). Weight for observed,
  // fade for possible-but-never-seen, and a heavier stroke for flagged, which
  // is the one that wants a second look. With no run every edge is `possible`
  // in the data sense but arrives here undefined, and draws exactly as before.
  const faded = evidence === "possible";
  const flagged = evidence === "flagged";
  return {
    ink: edgeInk(tokens, cls),
    width: flagged ? 3 : 1.75,
    // A reference is the weakest of the four classes and says so without
    // needing a legend. A flagged edge borrows the same dash for the opposite
    // reason: it is not a settled fact, it is a disagreement.
    ...(cls === "reference" || flagged ? { dash: [6, 4] as [number, number] } : {}),
    opacity: faded ? 0.35 : cls === "reference" ? 0.8 : 1,
  };
}

/** Where a ray leaving a box's centre crosses its edge, so a line stops at the
 *  border and its arrowhead lands on the card rather than under it. */
function borderPoint(cx: number, cy: number, hw: number, hh: number, dx: number, dy: number): [number, number] {
  const tx = dx === 0 ? Infinity : hw / Math.abs(dx);
  const ty = dy === 0 ? Infinity : hh / Math.abs(dy);
  const t = Math.min(tx, ty);
  return [cx + dx * t, cy + dy * t];
}

/** The line an edge is drawn along, border to border, or undefined when it is
 *  not drawn at all. Shared by the painter and the hover test, so a tip answers
 *  for exactly the line on screen. */
export function edgeSegment(
  edge: GraphEdge, at: (id: string) => CardNode | undefined,
): [number, number, number, number] | undefined {
  const a = at(edge.from);
  const b = at(edge.to);
  if (!a || !b) return undefined;
  const [ax, ay] = [a.x + a.width / 2, a.y + a.height / 2];
  const [bx, by] = [b.x + b.width / 2, b.y + b.height / 2];
  // Two cards at the same spot have no direction to draw.
  if (ax === bx && ay === by) return undefined;
  return [
    ...borderPoint(ax, ay, a.width / 2, a.height / 2, bx - ax, by - ay),
    ...borderPoint(bx, by, b.width / 2, b.height / 2, ax - bx, ay - by),
  ];
}

/** Draw the edges into a backdrop layer. Arrowheads always: direction is the
 *  whole claim of an influence graph. Widths hold constant on screen. */
export function paintEdges(
  layer: Konva.Container, scale: number, tokens: CanvasTokens,
  edges: GraphEdge[], at: (id: string) => CardNode | undefined,
): void {
  for (const edge of edges) {
    const points = edgeSegment(edge, at);
    if (!points) continue;
    const stroke = edgeStroke(tokens, edge.cls, edge.evidence);
    layer.add(new Konva.Arrow({
      points,
      stroke: stroke.ink,
      fill: stroke.ink,
      strokeWidth: stroke.width / scale,
      pointerLength: ARROW_LENGTH / scale,
      pointerWidth: ARROW_WIDTH / scale,
      dash: stroke.dash?.map((d) => d / scale),
      opacity: stroke.opacity,
    }));
  }
}

/** How far from a line, in screen pixels, the pointer still counts as on it. A
 *  line is under two pixels wide, so an exact hit would be a test of hand
 *  steadiness rather than a way to ask about an edge. */
export const EDGE_HOVER_PX = 6;

/**
 * The edges under a world point, nearest first, within a tolerance held
 * constant on SCREEN (so it shrinks in world units as the camera zooms in).
 *
 * Every edge at the nearest distance comes back, not just the first: two cards
 * can be joined by more than one edge (an outcome that opens and another that
 * shuts, or a mutual pair), and those lines lie exactly on top of each other, so
 * picking one would hide the other behind it. Cards are not this function's
 * business: the surface only asks when no card is under the pointer.
 */
export function edgesAt(
  edges: GraphEdge[], at: (id: string) => CardNode | undefined,
  world: { x: number; y: number }, scale: number, tolerancePx = EDGE_HOVER_PX,
): GraphEdge[] {
  const reach = tolerancePx / scale;
  const near: { edge: GraphEdge; d: number }[] = [];
  for (const edge of edges) {
    const seg = edgeSegment(edge, at);
    if (!seg) continue;
    const d = distanceToSegment(world.x, world.y, seg);
    if (d <= reach) near.push({ edge, d });
  }
  if (near.length === 0) return [];
  const best = Math.min(...near.map((n) => n.d));
  // Within half a screen pixel of the nearest counts as the same line.
  return near.filter((n) => n.d - best <= 0.5 / scale).map((n) => n.edge);
}

function distanceToSegment(px: number, py: number, [ax, ay, bx, by]: [number, number, number, number]): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
