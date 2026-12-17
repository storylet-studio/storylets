// A flow's play history as conditions read it: how often a card has been played and how long ago, and the
// same for every card with a tag. The play log is the record and what a save keeps; this is a summary of it,
// kept in step as plays are added and rebuilt when the log is replaced, so it can't drift from the log. A
// history condition asks once per candidate card per ask, so these answer straight from a map rather than by
// walking a log that grows the longer someone plays.

import { NEVER_PLAYED } from "@storylet-studio/model";
import type { Box, Expression, PlayRecord, StoryletsHost, TagGroup } from "@storylet-studio/model";
import type { CardEntry } from "./internals.js";

/** The key for one (box, group, tag). The BOX is in it because history is
 *  the asking box's own: a project-map zone is one tag every box on the map
 *  uses, and without the box a play at the quay in one box would count as an
 *  encounter at the quay in another. A UNIT SEPARATOR joins the three, since
 *  ids are letters, digits and underscores and can't contain one, so two
 *  triples can never meet in one key. Every runtime spells it the same way. */
const tagKey = (boxId: string, groupId: string, tagId: string): string =>
  `${boxId}\u001f${groupId}\u001f${tagId}`;

export class PlayHistory {
  private readonly playCount = new Map<string, number>();
  private readonly lastPlayOf = new Map<string, PlayRecord>();
  private readonly tagPlayCount = new Map<string, number>();
  private readonly lastPlayInTag = new Map<string, PlayRecord>();

  constructor(private readonly cardsByGameId: ReadonlyMap<string, CardEntry>) {}

  /** Add one play. Keyed by the PLAYED card's own box, groups and tags, so a
   *  card in another box never matches a group name asked in this one. */
  add(record: PlayRecord): void {
    this.playCount.set(record.card, (this.playCount.get(record.card) ?? 0) + 1);
    this.lastPlayOf.set(record.card, record);
    const entry = this.cardsByGameId.get(record.card);
    if (!entry) return;
    for (const [groupId, tagIds] of Object.entries(entry.card.tags ?? {})) {
      for (const tagId of tagIds) {
        const key = tagKey(entry.box.id, groupId, tagId);
        this.tagPlayCount.set(key, (this.tagPlayCount.get(key) ?? 0) + 1);
        this.lastPlayInTag.set(key, record);
      }
    }
  }

  /** Start again from a whole log: when the flow's log is replaced, not added to. */
  rebuild(log: readonly PlayRecord[]): void {
    this.playCount.clear();
    this.lastPlayOf.clear();
    this.tagPlayCount.clear();
    this.lastPlayInTag.clear();
    for (const record of log) this.add(record);
  }

  /**
   * The history functions for conditions in one box, as the evaluator's host.
   * A group name resolves in that box, and the counts are that box's own
   * plays. Turns since a play are measured on the played card's box's clock.
   * `turnOf` and `nextRandom` are read at each call, so the host answers with
   * the flow's state as it is then, which is what lets a flow build it once
   * per box.
   */
  hostFor(
    box: Box<Expression>,
    groupInBox: (box: Box<Expression>, ref: string) => TagGroup | undefined,
    turnOf: (boxId: string) => number,
    nextRandom: () => number,
  ): StoryletsHost {
    // A (group, tag) name pair to its key in this box, or undefined when
    // either name is unknown here, which answers "never". Remembered per pair,
    // since it depends only on the bundle.
    const keys = new Map<string, string | undefined>();
    const keyOf = (group: string, tag: string): string | undefined => {
      const memo = `${group}\u001f${tag}`;
      if (keys.has(memo)) return keys.get(memo);
      const found = groupInBox(box, group);
      const t = found?.tags.find((v) => v.gameId === tag);
      const key = found && t ? tagKey(box.id, found.id, t.id) : undefined;
      keys.set(memo, key);
      return key;
    };
    const since = (record: PlayRecord): number => {
      const entry = this.cardsByGameId.get(record.card);
      if (!entry) return NEVER_PLAYED;
      return turnOf(entry.box.id) - record.turn;
    };
    return {
      nextRandom,
      countPlayed: (card) => this.playCount.get(card) ?? 0,
      turnsSincePlayed: (card) => {
        const last = this.lastPlayOf.get(card);
        return last ? since(last) : NEVER_PLAYED;
      },
      countPlayedIn: (group, tag) => {
        const key = keyOf(group, tag);
        return key === undefined ? 0 : this.tagPlayCount.get(key) ?? 0;
      },
      turnsSincePlayedIn: (group, tag) => {
        const key = keyOf(group, tag);
        const last = key === undefined ? undefined : this.lastPlayInTag.get(key);
        return last ? since(last) : NEVER_PLAYED;
      },
    };
  }
}
