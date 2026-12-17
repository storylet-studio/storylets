// The registry keys the engine's bags are registered under, and moving property values between the registry's
// sections and the per-scope partitions an older save carries.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Engine
    {
        // --- registry keys ------------------------------------------------------
        //
        // The keys this engine's bags live under. An id is escaped (`%` and `/`)
        // so no two keys can meet. Every runtime writes the same keys: they are
        // in the save. Owners are keyed by INTERNAL id, as the save always was,
        // so a save survives a rename.

        internal static string Esc(string id) => id.Replace("%", "%25").Replace("/", "%2F");
        internal static string Unesc(string id) => id.Replace("%2F", "/").Replace("%25", "%");
        internal static string SharedKey(string kind, string id) => $"storylets/{kind}/{Esc(id)}";
        internal static string FlowPrefix(string flowId) => $"storylets/flow/{Esc(flowId)}/";
        internal static string FlowKey(string flowId, string kind, string id = null)
        {
            return kind == "story" ? FlowPrefix(flowId) + "story" : $"{FlowPrefix(flowId)}{kind}/{Esc(id)}";
        }

        /// <summary>A registry save's sections sorted back into partitions, for
        /// the load walk: the shared ones, each flow's (only the flows the save
        /// restores; the rest are dropped), and everything that is not this
        /// engine's, passed through.</summary>
        private sealed class MovedValues
        {
            public PropsPartition Shared = new PropsPartition();
            public Dictionary<string, PropsPartition> Flows = new Dictionary<string, PropsPartition>();
            public OrderedMap<string, OrderedMap<string, ExprValue>> Rest =
                new OrderedMap<string, OrderedMap<string, ExprValue>>();
        }

        private static MovedValues PartitionsFromSections(
            OrderedMap<string, OrderedMap<string, ExprValue>> sections, HashSet<string> flowIds)
        {
            var moved = new MovedValues();
            PropsPartition FlowOf(string escaped)
            {
                var id = Unesc(escaped);
                if (!flowIds.Contains(id)) return null;
                if (!moved.Flows.TryGetValue(id, out var p))
                {
                    p = new PropsPartition();
                    moved.Flows[id] = p;
                }
                return p;
            }
            foreach (var pair in sections)
            {
                var key = pair.Key;
                if (key == "story")
                {
                    moved.Shared.Story = pair.Value;
                    continue;
                }
                if (!key.StartsWith("storylets/", StringComparison.Ordinal))
                {
                    moved.Rest.Set(key, pair.Value);
                    continue;
                }
                // Split on "/" exactly as the JavaScript runtime's anchored
                // patterns match: no segment may be empty or hold a "/" (an id's own "/" is
                // escaped).
                var seg = key.Split('/');
                if (Array.IndexOf(seg, "") >= 0) continue;
                if (seg.Length == 3 && IsOwnedKind(seg[1]))
                {
                    SavedKind(moved.Shared, seg[1]).Set(Unesc(seg[2]), pair.Value);
                }
                else if (seg.Length == 4 && seg[1] == "flow" && seg[3] == "story")
                {
                    var p = FlowOf(seg[2]);
                    if (p != null) p.Story = pair.Value;
                }
                else if (seg.Length == 5 && seg[1] == "flow" && IsOwnedKind(seg[3]))
                {
                    var p = FlowOf(seg[2]);
                    if (p != null) SavedKind(p, seg[3]).Set(Unesc(seg[4]), pair.Value);
                }
                // Any other `storylets/` key is not a bag this engine has: dropped.
            }
            return moved;
        }

        /// <summary>A cleaned partition as registry sections, keyed the way its
        /// bags register. Empty sections are left out: they would load nothing,
        /// and a section for a bag that never registers would wait in the
        /// registry for ever.</summary>
        private static void SectionsOf(PropsPartition p, Func<string, string, string> keyOf,
                                       OrderedMap<string, OrderedMap<string, ExprValue>> outSections)
        {
            if (p.Story.Count > 0) outSections.Set(keyOf("story", null), p.Story);
            foreach (var kind in OwnedScopes)
            {
                foreach (var pair in SavedKind(p, kind))
                {
                    if (pair.Value.Count > 0) outSections.Set(keyOf(kind, pair.Key), pair.Value);
                }
            }
        }

        private static OrderedMap<string, OrderedMap<string, ExprValue>> SavedKind(PropsPartition p, string kind)
        {
            if (p == null) return null;
            switch (kind)
            {
                case "box": return p.Box;
                case "deck": return p.Deck;
                case "hand": return p.Hand;
                default: return p.Value;
            }
        }
    }
}
