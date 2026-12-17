// A flow's play history as conditions read it: how often a card has been played and how long ago, and the
// same for every card with a tag. The play log is the record and what a save keeps; this is a summary of it,
// kept in step as plays are added and rebuilt when the log is replaced, so it can't drift from the log. A
// history condition asks once per candidate card per ask, so these answer straight from a map rather than by
// walking a log that grows the longer someone plays.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    internal sealed class PlayHistory
    {
        private readonly OrderedMap<string, CardEntry> _cardsByGameId;
        private readonly Dictionary<string, int> _playCount = new Dictionary<string, int>();
        private readonly Dictionary<string, PlayRecord> _lastPlayOf = new Dictionary<string, PlayRecord>();
        private readonly Dictionary<string, int> _tagPlayCount = new Dictionary<string, int>();
        private readonly Dictionary<string, PlayRecord> _lastPlayInTag = new Dictionary<string, PlayRecord>();

        internal PlayHistory(OrderedMap<string, CardEntry> cardsByGameId)
        {
            _cardsByGameId = cardsByGameId;
        }

        /// <summary>A count out of one of the maps, 0 when absent.</summary>
        private static int CountAt(Dictionary<string, int> map, string key)
        {
            int n;
            return map.TryGetValue(key, out n) ? n : 0;
        }

        /// <summary>The key for one (box, group, tag). The BOX is in it because
        /// history is the asking box's own: a project-map zone is one tag every
        /// box on the map uses, and without the box a play at the quay in one
        /// box would count as an encounter at the quay in another. A UNIT
        /// SEPARATOR joins the three, since ids are letters, digits and
        /// underscores and can't contain one, so two triples can never meet in
        /// one key. Every runtime spells it the same way.</summary>
        private static string TagKey(string boxId, string groupId, string tagId) =>
            boxId + "\u001f" + groupId + "\u001f" + tagId;

        /// <summary>Add one play. Keyed by the PLAYED card's own box, groups
        /// and tags, so a card in another box never matches a group name asked
        /// in this one.</summary>
        internal void Add(PlayRecord record)
        {
            _playCount[record.Card] = CountAt(_playCount, record.Card) + 1;
            _lastPlayOf[record.Card] = record;
            var entry = _cardsByGameId.GetOrDefault(record.Card);
            if (entry == null || entry.Card.Tags == null) return;
            foreach (var pair in entry.Card.Tags)
            {
                foreach (var tagId in pair.Value)
                {
                    var key = TagKey(entry.Box.Id, pair.Key, tagId);
                    _tagPlayCount[key] = CountAt(_tagPlayCount, key) + 1;
                    _lastPlayInTag[key] = record;
                }
            }
        }

        /// <summary>Start again from a whole log: when the flow's log is
        /// replaced, not added to.</summary>
        internal void Rebuild(List<PlayRecord> log)
        {
            _playCount.Clear();
            _lastPlayOf.Clear();
            _tagPlayCount.Clear();
            _lastPlayInTag.Clear();
            foreach (var record in log) Add(record);
        }

        /// <summary>The history functions for conditions in one box, as the
        /// evaluator's host. A group name resolves in that box, and the counts
        /// are that box's own plays. Turns since a play are measured on the
        /// played card's box's clock. <paramref name="turnOf"/> and
        /// <paramref name="nextRandom"/> are read at each call, so the host
        /// answers with the flow's state as it is then, which is what lets a
        /// flow build it once per box.</summary>
        internal StoryletsHost HostFor(Box box, Func<Box, string, TagGroup> groupInBox,
            Func<string, double> turnOf, Func<double> nextRandom)
        {
            // A (group, tag) name pair to its key in this box, or null when
            // either name is unknown here, which answers "never". Remembered
            // per pair, null answers included, since it depends only on the
            // bundle, which a flow never outlives (a hot swap builds new
            // flows).
            var keys = new Dictionary<(string, string), string>();
            string KeyOf(string group, string tag)
            {
                if (keys.TryGetValue((group, tag), out var known)) return known;
                var found = groupInBox(box, group);
                var t = found?.Tags.Find(v => v.GameId == tag);
                var key = found == null || t == null ? null : TagKey(box.Id, found.Id, t.Id);
                keys[(group, tag)] = key;
                return key;
            }
            double Since(PlayRecord record)
            {
                var entry = _cardsByGameId.GetOrDefault(record.Card);
                if (entry == null) return StoryletsDialect.NEVER_PLAYED;
                return turnOf(entry.Box.Id) - record.Turn;
            }
            return new StoryletsHost
            {
                NextRandom = () => nextRandom(),
                CountPlayed = card => CountAt(_playCount, card),
                TurnsSincePlayed = card =>
                {
                    PlayRecord last;
                    return _lastPlayOf.TryGetValue(card, out last) ? Since(last) : StoryletsDialect.NEVER_PLAYED;
                },
                CountPlayedIn = (group, tag) =>
                {
                    var key = KeyOf(group, tag);
                    return key == null ? 0 : CountAt(_tagPlayCount, key);
                },
                TurnsSincePlayedIn = (group, tag) =>
                {
                    var key = KeyOf(group, tag);
                    PlayRecord last = null;
                    if (key != null) _lastPlayInTag.TryGetValue(key, out last);
                    return last != null ? Since(last) : StoryletsDialect.NEVER_PLAYED;
                },
            };
        }
    }
}
