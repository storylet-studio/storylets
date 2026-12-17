// The lookups an engine builds from its bundle as it's constructed: every box, deck, card, hand, template and
// group by id (and by gameId where a game names it), the owner indexes for property addresses, and each
// scope's quality ladders. A bundle never changes under an engine, so all of this is built once.

import { bundleHostScopes, effectiveGameId } from "@storylet-studio/model";
import type { HostScopeDecl, PropertyDecl } from "@storylet-studio/model";
import { indexOwner, indexValueOwners } from "./addresses.js";
import { cardIsDurable, cardIsShared } from "./dealing.js";
import type { Internals } from "./internals.js";
import { handDeclsOf } from "./properties.js";

/** Index the bundle into `internals`. */
export function indexBundle(internals: Internals): void {
  const bundle = internals.bundle;
  // A tag's gameId is unique only within its group, so the value scope's
  // address segments come from the whole bundle at once, before the walk.
  indexValueOwners(internals.owners.value, bundle);

  for (const box of bundle.boxes) {
    internals.boxesById.set(box.id, box);
    internals.boxesByGameId.set(effectiveGameId(box), box);
    indexOwner(internals.owners.box, box);
    for (const group of box.tagGroups) {
      internals.groupsById.set(group.id, { group, box });
      if (group.required === true) internals.requiredGroups.add(group.id);
    }
    for (const deck of box.decks) {
      indexOwner(internals.owners.deck, deck);
      if (deck.shared === true) internals.hasShared = true;
      for (const card of deck.cards) {
        const entry = { card, deck, box };
        internals.cardsById.set(card.id, entry);
        internals.cardsByGameId.set(effectiveGameId(card), entry);
        if (card.shared === true) internals.hasShared = true;
        if (cardIsDurable(card, deck)) {
          (cardIsShared(card, deck.shared ?? false) ? internals.durable.sharedCards : internals.durable.flowCards).push(entry);
        }
      }
    }
    for (const template of box.handTemplates) {
      internals.templatesById.set(template.id, template);
    }
    for (const hand of box.hands) {
      internals.handsById.set(hand.id, { hand, box });
      internals.handsByGameId.set(effectiveGameId(hand), { hand, box });
      indexOwner(internals.owners.hand, hand);
    }
  }
  // The project map's group is indexed by id like any group, so a hand's
  // binding, a filled hole and tag matching need nothing of their own for it.
  // Which boxes may name it is the flow's `groupInBox`'s business, and which
  // may reference it at all was settled by the bundle check.
  if (bundle.map !== undefined) {
    internals.groupsById.set(bundle.map.group.id, { group: bundle.map.group });
    if (bundle.map.group.required === true) internals.requiredGroups.add(bundle.map.group.id);
  }
}

/** Each scope's quality ladders, for the evaluator's quality channel: host
 *  scopes by token then name, story by name, and box, deck, tag and hand by
 *  owner id then name. Ladders belong to the declaration, so the sharing flag
 *  doesn't touch them. Needs the templates indexed first. */
export function buildLadders(internals: Internals): void {
  const grab = (decls: readonly (PropertyDecl | HostScopeDecl)[] | undefined): Map<string, readonly string[]> => {
    const m = new Map<string, readonly string[]>();
    for (const d of decls ?? []) if (d.type === "quality" && d.stages !== undefined) m.set(d.name, d.stages);
    return m;
  };
  const b = internals.bundle;
  for (const spec of bundleHostScopes(b)) internals.ladders.host.set(spec.token, grab(spec.declarations));
  internals.ladders.story = grab(b.story.properties);
  for (const box of b.boxes) {
    internals.ladders.box.set(box.id, grab(box.properties));
    for (const deck of box.decks) internals.ladders.deck.set(deck.id, grab(deck.properties));
    for (const group of box.tagGroups) {
      for (const tag of group.tags) internals.ladders.value.set(tag.id, grab(tag.properties));
    }
    for (const hand of box.hands) internals.ladders.hand.set(hand.id, grab(handDeclsOf(internals, hand)));
  }
  // The zones, once, keyed by tag id like every other tag.
  for (const tag of b.map?.group.tags ?? []) internals.ladders.value.set(tag.id, grab(tag.properties));
  const any = (m: Map<string, Map<string, readonly string[]>>): boolean =>
    [...m.values()].some((x) => x.size > 0);
  internals.hasQualities = [...internals.ladders.host.values()].some((x) => x.size > 0) || internals.ladders.story.size > 0
    || any(internals.ladders.box) || any(internals.ladders.deck)
    || any(internals.ladders.value) || any(internals.ladders.hand);
}
