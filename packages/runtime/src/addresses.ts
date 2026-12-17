// Property addresses: the owner segment of `box.village.mood` and the internal id the stores are keyed by,
// both ways round. The stores, the save and the ladders stay keyed by internal id, so a save survives a
// rename; everything a game or a tool reads is addressed by gameId. This is the one place the two meet.

import { ambiguousValueAddressMessage, effectiveGameId, valueAddresses, zoneQualifiedValueAddressMessage } from "@storylet-studio/model";
import type { Bundle } from "@storylet-studio/model";
import type { Internals } from "./internals.js";
import type { OwnedScope } from "./properties.js";
import { StoryletError } from "./types.js";

/**
 * One owned scope's owners, both ways round. `gameId` maps an internal id to
 * the segment an ADDRESS prints; `id` maps a segment the engine accepts back
 * to the internal id. Both are built in bundle order, and a repeated gameId
 * doesn't overwrite the first.
 *
 * Box, deck, hand and card gameIds are unique bundle-wide, so for three of the
 * four scopes the segment is simply the gameId. A TAG's gameId is unique only
 * within its group, and a group's only within its box, so two boxes may each
 * name a tag "docks". Wherever a tag gameId repeats, the value scope's
 * segment is box-qualified (`value.<boxGameId>/<tagGameId>.<name>`), and the
 * short form is REFUSED rather than resolved to the first in bundle order.
 * `valueAddresses` in the model is the one definition of that rule (the
 * editor's Board draws its addresses from the bundle with it), and `repeated`
 * is what it found, so a refusal can name the candidates.
 *
 * Two GROUPS in one box naming the same tag is the case a box qualifier can't
 * separate. The compiler warns that a tag gameId must be unique within its
 * box; until it refuses one, the first in bundle order answers.
 */
interface OwnerIndex {
  gameId: Map<string, string>;   // internal id -> owner segment
  id: Map<string, string>;       // owner segment -> internal id (first in bundle order wins)
  repeated: Map<string, string[]>;  // an ambiguous short form -> the qualified candidates
  zoneQualified: Map<string, string>;  // "<box>/<zone>" -> "<zone>", refused (value scope only)
}

export type OwnerIndexes = Record<OwnedScope, OwnerIndex>;

const emptyOwnerIndex = (): OwnerIndex =>
  ({ gameId: new Map(), id: new Map(), repeated: new Map(), zoneQualified: new Map() });
export const emptyOwnerIndexes = (): OwnerIndexes => ({
  box: emptyOwnerIndex(), deck: emptyOwnerIndex(), hand: emptyOwnerIndex(), value: emptyOwnerIndex(),
});

export const indexOwner = (index: OwnerIndex, entity: { id: string; gameId?: string; title?: string }): void => {
  const gameId = effectiveGameId(entity);
  index.gameId.set(entity.id, gameId);
  if (!index.id.has(gameId)) index.id.set(gameId, entity.id);
};

/** The value scope's index, whole: the segments to print, the segments to
 *  accept, the gameIds that need qualifying, and the box-qualified forms of
 *  the project map's zones, which are refused. It's built from the whole
 *  bundle at once, because whether a tag's own gameId is enough is a question
 *  about the OTHER boxes. */
export const indexValueOwners = (index: OwnerIndex, bundle: Bundle): void => {
  const addresses = valueAddresses(bundle);
  for (const [id, segment] of addresses.print) index.gameId.set(id, segment);
  for (const [segment, id] of addresses.accept) index.id.set(segment, id);
  for (const [gameId, candidates] of addresses.repeated) index.repeated.set(gameId, candidates);
  for (const [segment, zone] of addresses.zoneQualified) index.zoneQualified.set(segment, zone);
};

/**
 * One owned property's ADDRESS prefix, owner segment and all: `box.village`.
 * A formatter, never a lookup key. An owner the build no longer has (a save
 * that outlived an edit) keeps the id it arrived with, since there's no gameId
 * left to give it; a load report names an evicted card the same way.
 */
export const addressOf = (internals: Internals, kind: OwnedScope, id: string): string =>
  `${kind}.${internals.owners[kind].gameId.get(id) ?? id}`;

/**
 * What an address's owner segment resolves to. `legacy` says the caller used
 * the old form (an internal id where a gameId belongs), which still resolves
 * and earns a diagnostic; a later release refuses it. `ambiguous` is a
 * short-form value address two boxes answer to, and `zone` a box-qualified
 * form of a project-map zone: the caller refuses both. Undefined when the
 * segment names no owner at all.
 */
type OwnerLookup = { id: string; legacy: boolean } | { ambiguous: string[] } | { zone: string };

const resolveOwner = (internals: Internals, kind: OwnedScope, segment: string): OwnerLookup | undefined => {
  // Checked before the lookup, because an ambiguous short form is
  // deliberately left out of the accept map.
  const candidates = internals.owners[kind].repeated.get(segment);
  if (candidates !== undefined) return { ambiguous: candidates };
  // A zone belongs to no box, so a box-qualified form of one is never accepted.
  const zone = internals.owners[kind].zoneQualified.get(segment);
  if (zone !== undefined) return { zone };
  const byGameId = internals.owners[kind].id.get(segment);
  if (byGameId !== undefined) return { id: byGameId, legacy: false };
  // A gameId that equals its id took the branch above, so anything reaching
  // here and known as an id is the old spelling.
  if (internals.owners[kind].gameId.has(segment)) return { id: segment, legacy: true };
  return undefined;
};

/** Resolve an owner segment, or throw the refusal every property address
 *  shares, so the engine's surface and a flow's answer alike. */
export const ownerOrThrow = (internals: Internals, kind: OwnedScope, segment: string, name: string): { id: string; legacy: boolean } => {
  const owner = resolveOwner(internals, kind, segment);
  if (owner === undefined) throw new StoryletError(`no ${kind} store "${segment}"`);
  if ("ambiguous" in owner) throw new StoryletError(ambiguousValueAddressMessage(segment, name, owner.ambiguous));
  if ("zone" in owner) throw new StoryletError(zoneQualifiedValueAddressMessage(segment, owner.zone, name));
  return owner;
};

/** What a legacy address is told. It NAMES the address to move to, so a host
 *  never has to search a bundle for ids it never chose. */
export const legacyAddressMessage = (internals: Internals, kind: OwnedScope, segment: string, name: string): string =>
  `"${kind}.${segment}.${name}" names the ${kind} by its internal id; write "${addressOf(internals, kind, segment)}.${name}". `
  + `The internal-id form is refused after the next release.`;
