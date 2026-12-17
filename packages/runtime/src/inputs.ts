// Checking what a game hands the engine before anything reads it: the options, a bundle at construction, and
// a save before a load. Each refusal says what's wrong, so a game never sees a raw TypeError from deep inside.

import { BUNDLE_SCHEMA, BUNDLE_SCHEMAS, PLACE_GROUP, SAVE_SCHEMA, SAVE_SCHEMA_V1, SAVE_SCHEMA_V2, effectiveGameId } from "@storylet-studio/model";
import type { Box, Bundle, Expression, TagGroup } from "@storylet-studio/model";
import type { SetupProblem } from "./scopes.js";
import { StoryletError } from "./types.js";
import type { EngineOptions } from "./types.js";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** What a refused input was, for the message: `null`, `an array`, `a string`. */
const describeInput = (value: unknown): string =>
  value === null ? "null" : value === undefined ? "nothing" : Array.isArray(value) ? "an array" : `a ${typeof value}`;

/** Every key `EngineOptions` takes. */
const ENGINE_OPTIONS = new Set(["seed", "log", "hostScopes", "registry", "onReplacedFlow", "onError", "onRefit"]);

/** The option keys the engine doesn't take, as set-up problems. A plain-JS
 *  caller has no type check, so a mistyped or retired key would otherwise be
 *  ignored in silence. */
export function optionProblems(opts: EngineOptions): SetupProblem[] {
  const problems: SetupProblem[] = [];
  for (const key of Object.keys(opts)) {
    if (ENGINE_OPTIONS.has(key)) continue;
    problems.push({ node: key, message: key === "world"
      ? `the engine option "world" has gone: bind the scope as hostScopes: { world }`
      : `"${key}" isn't an engine option, so it's ignored` });
  }
  return problems;
}

/**
 * Refuse, at construction, a bundle this engine can't read faithfully. Throws
 * one error naming every problem found, each naming the box and the group or
 * tag at fault.
 *
 * The compiler refuses all of these first. The engine checks again because it
 * can't tell a hand-built or stale bundle from a compiled one, and the
 * alternative is a game that half works: a hand whose bound group is looked up
 * in the wrong place comes back empty, and an old runtime given a map bundle
 * deals plausibly while every zone value is missing. Only what would make the
 * engine's OWN resolution ambiguous or wrong is refused here; the compiler's
 * bundle-wide group-name rule is stricter.
 */
export function refuseUnreadableBundle(bundle: Bundle): void {
  // Not an object at all (`new Engine(null)`, a bundle file read as text).
  if (!isRecord(bundle)) throw new StoryletError(`not a Storylets bundle: expected an object, got ${describeInput(bundle)}`);
  // The schema tag, alone and first: a bundle of a schema this runtime
  // doesn't know may have none of the shape the rest reads.
  const schema = (bundle as { schema?: unknown }).schema;
  if (typeof schema !== "string" || !BUNDLE_SCHEMAS.includes(schema)) {
    throw new StoryletError(`unsupported bundle schema: ${String(schema)} (this runtime reads ${BUNDLE_SCHEMAS.slice(0, -1).join(", ")} and ${BUNDLE_SCHEMAS[BUNDLE_SCHEMAS.length - 1]})`);
  }
  const missing = bundleShapeProblems(bundle);
  if (missing.length > 0) throw new StoryletError(`not a complete Storylets bundle: ${missing.join("; ")}`);
  const problems = mapProblems(bundle);
  if (problems.length > 0) throw new StoryletError(`bundle refused: ${problems.join("; ")}`);
}

/** The parts every bundle of a known schema has, each named with what it
 *  should be; empty when they're all there. A bundle missing one is cut short
 *  or hand-built. */
function bundleShapeProblems(bundle: Record<string, unknown>): string[] {
  const problems: string[] = [];
  if (!isRecord(bundle["content"])) problems.push("no content");
  if (!isRecord(bundle["settings"])) problems.push("no settings");
  // Older bundles have a `world` block; the current schema declares the
  // game's scopes in `scopeRegistry`, absent when the project declares none.
  const scopes = bundle["schema"] === BUNDLE_SCHEMA ? ["story"] as const : ["story", "world"] as const;
  for (const scope of scopes) {
    const part = bundle[scope];
    if (!isRecord(part) || !Array.isArray(part["properties"])) problems.push(`no ${scope} properties`);
  }
  const registry = bundle["scopeRegistry"];
  if (registry !== undefined && (!isRecord(registry) || !Array.isArray(registry["scopes"]))) problems.push("no host scopes in its scopeRegistry");
  if (!Array.isArray(bundle["boxes"])) problems.push("no boxes");
  return problems;
}

/** What breaks the project map's rules: a map group with the reserved name,
 *  a zone sharing a box tag's name, and a box using the map wrongly or
 *  naming it without being on it. In that order, so every runtime lists the
 *  same problems the same way. */
function mapProblems(bundle: Bundle): string[] {
  const problems: string[] = [];
  const map = bundle.map?.group;
  const mapName = map !== undefined ? effectiveGameId(map) : undefined;
  if (map !== undefined && mapName === PLACE_GROUP) {
    problems.push(`the project map's tag group is called "${PLACE_GROUP}", which is reserved for a box's own hands`);
  }
  if (map !== undefined) problems.push(...zoneClashes(bundle, map));
  for (const box of bundle.boxes) problems.push(...boxMapProblems(box, map, mapName));
  return problems;
}

/** A zone's address has no box-qualified form to fall back on, so a box tag
 *  anywhere with a zone's name makes `value.<zone>.<name>` name two things. */
function zoneClashes(bundle: Bundle, map: TagGroup): string[] {
  const boxTags = new Map<string, { box: string; group: string }>();
  for (const box of bundle.boxes) {
    for (const group of box.tagGroups) {
      for (const tag of group.tags) {
        const gameId = effectiveGameId(tag);
        if (!boxTags.has(gameId)) boxTags.set(gameId, { box: effectiveGameId(box), group: effectiveGameId(group) });
      }
    }
  }
  const problems: string[] = [];
  for (const tag of map.tags) {
    const zone = effectiveGameId(tag);
    const clash = boxTags.get(zone);
    if (clash !== undefined) {
      problems.push(`the project map's zone "${zone}" has the name of tag "${zone}" in box "${clash.box}", group "${clash.group}", `
        + `so "value.${zone}.<name>" would name two things`);
    }
  }
  return problems;
}

/** A box on the map sees one namespace, so it mustn't declare a group with
 *  the map's name. A box NOT on the map mustn't reference the map's group by
 *  any route: a card's tags, a template's bindings or holes, a hand's chosen
 *  tags or a rule's bindings. */
function boxMapProblems(box: Box<Expression>, map: TagGroup | undefined, mapName: string | undefined): string[] {
  const boxName = effectiveGameId(box);
  if (box.usesMap === true) {
    if (map === undefined) return [`box "${boxName}" uses the project map, but the bundle has no map`];
    const twin = box.tagGroups.find((g) => effectiveGameId(g) === mapName);
    return twin === undefined ? [] : [`box "${boxName}" uses the project map and declares its own tag group "${mapName}", the map's name`];
  }
  if (map === undefined) return [];
  const problems: string[] = [];
  const names = (where: string): void => {
    problems.push(`box "${boxName}" is not on the project map, but ${where} names the map's tag group "${mapName}"`);
  };
  for (const deck of box.decks) {
    for (const card of deck.cards) {
      if (card.tags?.[map.id] !== undefined) names(`card "${effectiveGameId(card)}"`);
    }
  }
  for (const template of box.handTemplates) {
    if (template.bindings?.[map.id] !== undefined || template.chooses?.includes(map.id) === true) {
      names(`hand template "${effectiveGameId(template)}"`);
    }
  }
  for (const hand of box.hands) {
    if (hand.chosen?.[map.id] !== undefined || hand.rule?.bindings?.[map.id] !== undefined) {
      names(`hand "${effectiveGameId(hand)}"`);
    }
  }
  return problems;
}

/** Refuse a save envelope this runtime can't read, by what's wrong with it,
 *  before anything reads it. */
export function refuseUnreadableSave(envelope: unknown): void {
  if (!isRecord(envelope)) throw new StoryletError(`not a Storylets save: expected an object, got ${describeInput(envelope)}`);
  const schema = envelope["schema"];
  if (schema !== SAVE_SCHEMA && schema !== SAVE_SCHEMA_V2 && schema !== SAVE_SCHEMA_V1) {
    throw new StoryletError(`unsupported save schema: ${String(schema)} (this runtime reads ${SAVE_SCHEMA_V1}, ${SAVE_SCHEMA_V2} and ${SAVE_SCHEMA})`);
  }
  if (!isRecord(envelope["content"])) throw new StoryletError("not a complete Storylets save: no content");
}
