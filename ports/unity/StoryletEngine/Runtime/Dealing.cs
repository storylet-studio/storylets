// The rules of dealing that need no flow: how many copies of a card may be out, whether a card matches an
// ask's tags, how equally ranked cards are ordered, and which cards a hand keeps. The Flow runs the ask itself
// (Flow.cs); this is what it asks.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    /// <summary>One card that passed every check, with its rank. A struct, so
    /// an ask allocates nothing per card for it. Index is the scored order,
    /// the sort's last key, which is what makes List.Sort stable.</summary>
    internal struct Scored
    {
        public Card Card;
        public double Priority;
        public double Spec;
        public int Index;
    }

    internal static class Dealing
    {
        /// <summary>Ranking order: priority, highest first, then specificity,
        /// then scored order, so equal cards keep the order they were scored
        /// in.</summary>
        private static readonly Comparison<Scored> ByRank = (a, b) =>
        {
            int c = b.Priority.CompareTo(a.Priority);
            if (c != 0) return c;
            c = b.Spec.CompareTo(a.Spec);
            return c != 0 ? c : a.Index.CompareTo(b.Index);
        };

        /// <summary>How many hands of one flow may hold a card at once: one, or
        /// any number (AcrossHands), or, in a bundle from before that setting,
        /// its Copies.</summary>
        private static double AcrossLimit(Card card)
        {
            if (card.AcrossHands == "any") return double.PositiveInfinity;
            if (card.AcrossHands == "one") return 1;
            return card.Copies ?? 1;
        }

        /// <summary>How many slots of one hand a card may fill (InOneHand,
        /// default 1).</summary>
        internal static double InOneHandOf(Card card)
        {
            return card.InOneHand ?? 1;
        }

        /// <summary>Is this card scarce across flows? The deck says what the
        /// pile is for and the card may override it, as a property's flag
        /// overrides its scope's default. Pass the deck's flag in once: an ask
        /// asks this of every card.</summary>
        internal static bool CardIsShared(Card card, bool deckShared)
        {
            return card.Shared ?? deckShared;
        }

        /// <summary>How many hands ACROSS EVERY FLOW may hold a shared card at
        /// once. It defaults to the per-flow limit, so the common case writes
        /// one number and only "five in the world, one to a customer" needs
        /// both.</summary>
        internal static double SharedCap(Card card)
        {
            return card.SharedCopies ?? AcrossLimit(card);
        }

        /// <summary>The claims check for one card: the verdict that refused it,
        /// or null when there's a copy free. The two limits get different
        /// verdicts because they mean different things: Claimed is this flow's
        /// own board filling up, and ClaimedElsewhere is somebody else already
        /// holding the world's copies. <paramref name="mine"/> counts this
        /// flow's holdings, <paramref name="world"/> every live flow's, and
        /// <paramref name="own"/> what the hand being dealt holds already,
        /// which are the hand's to keep or give up as it re-ranks, so they
        /// claim nothing against it.</summary>
        internal static TraceVerdict? ClaimVerdict(Card card, bool shared,
            Dictionary<string, int> mine, Dictionary<string, int> world, int own = 0)
        {
            mine.TryGetValue(card.Id, out var here);
            if (here - own >= AcrossLimit(card)) return TraceVerdict.Claimed;
            if (shared)
            {
                world.TryGetValue(card.Id, out var anywhere);
                if (anywhere - own >= SharedCap(card)) return TraceVerdict.ClaimedElsewhere;
            }
            return null;
        }

        /// <summary>Does a card match the ask's tags? For every bound group the
        /// card lists the bound tag or omits the group, which is a wildcard
        /// unless the group is required. The home group works the other way
        /// round: a card homed to hands is available only to an ask that binds
        /// one of them.</summary>
        internal static bool TagsMatch(Card card, OrderedMap<string, string> boundTags, HashSet<string> requiredGroups)
        {
            var home = card.Tags?.GetOrDefault(Model.PLACE_GROUP);
            if (home != null && home.Count > 0)
            {
                var bound = boundTags.GetOrDefault(Model.PLACE_GROUP);
                if (bound == null || !home.Contains(bound)) return false;
            }
            // Walked by key: an OrderedMap's enumerator allocates, and this
            // runs once per card per ask.
            var groups = boundTags.Keys;
            for (int i = 0; i < groups.Count; i++)
            {
                var group = groups[i];
                if (group == Model.PLACE_GROUP) continue;
                var tags = card.Tags?.GetOrDefault(group);
                if (tags == null)
                {
                    if (requiredGroups.Contains(group)) return false;
                    continue;
                }
                if (!tags.Contains(boundTags.GetOrDefault(group))) return false;
            }
            return true;
        }

        /// <summary>Rank the cards an ask found, in place: priority, highest
        /// first, then specificity (when the box ranks by it), then each run of
        /// equals in the order OrderRun gives. A run of one consumes no draws.
        /// <paramref name="run"/> is a working list the caller keeps, so a deal
        /// allocates nothing to order its runs.</summary>
        internal static void RankScored(List<Scored> scored, Dictionary<string, int> held, Mulberry32 prng, List<Scored> run)
        {
            // List.Sort isn't stable, so the scored order is ByRank's last key.
            scored.Sort(ByRank);
            int i = 0;
            while (i < scored.Count)
            {
                int j = i + 1;
                while (j < scored.Count
                    && scored[j].Priority == scored[i].Priority
                    && scored[j].Spec == scored[i].Spec) j++;
                if (j - i > 1) OrderRun(scored, i, j, held, prng, run);
                i = j;
            }
        }

        /// <summary>One run of equally ranked cards, scored[from..to), put in
        /// the order a deal takes them. Cards the hand already holds come
        /// first, in the order they were scored, so a re-ranking deal never
        /// swaps one for an equal. The rest are shuffled when their weights are
        /// all equal; otherwise they're drawn by weight, one draw per place but
        /// the last: each place takes the card whose share of the remaining
        /// weight the draw falls in, walking the remaining cards in scored
        /// order. Both ways draw one number fewer than there are cards left to
        /// order, and held cards draw none, so unweighted content deals the
        /// same either way.</summary>
        private static void OrderRun(List<Scored> scored, int from, int to, Dictionary<string, int> held,
            Mulberry32 prng, List<Scored> run)
        {
            run.Clear();
            if (held != null && held.Count > 0)
            {
                for (int k = from; k < to; k++) if (held.ContainsKey(scored[k].Card.Id)) run.Add(scored[k]);
            }
            int first = run.Count;
            for (int k = from; k < to; k++)
            {
                if (first == 0 || !held.ContainsKey(scored[k].Card.Id)) run.Add(scored[k]);
            }
            int rest = run.Count - first;
            bool weighted = false;
            if (rest > 1)
            {
                var w0 = run[first].Card.Weight ?? 1;
                for (int k = first + 1; k < run.Count && !weighted; k++) weighted = (run[k].Card.Weight ?? 1) != w0;
            }
            if (weighted)
            {
                // Place p takes a draw over run[p..]; what's left keeps its
                // scored order.
                for (int p = first; p < run.Count - 1; p++)
                {
                    double total = 0;
                    for (int k = p; k < run.Count; k++) total += run[k].Card.Weight ?? 1;
                    double r = prng.Next() * total;
                    int at = p;
                    while (at < run.Count - 1 && r >= (run[at].Card.Weight ?? 1))
                    {
                        r -= run[at].Card.Weight ?? 1;
                        at++;
                    }
                    var picked = run[at];
                    for (int k = at; k > p; k--) run[k] = run[k - 1];
                    run[p] = picked;
                }
            }
            else if (rest > 1)
            {
                // The seeded shuffle every runtime makes, over the rest alone.
                for (int k = rest - 1; k > 0; k--)
                {
                    int m = (int)Math.Floor(prng.Next() * (k + 1));
                    var tmp = run[first + k];
                    run[first + k] = run[first + m];
                    run[first + m] = tmp;
                }
            }
            for (int k = 0; k < run.Count; k++) scored[from + k] = run[k];
        }

        /// <summary>The hand a deal makes from a ranking: the top of it, each
        /// card as many times as one hand may hold it, up to the hand's
        /// capacity. Held cards keep their places and newcomers follow in rank
        /// order. A held card the ranking no longer wants is outranked, and
        /// goes back to the stock; <paramref name="outranked"/> lists them only
        /// when <paramref name="listOutranked"/> asks, and is null otherwise.
        /// <paramref name="want"/> is a working map the caller keeps.</summary>
        internal static List<string> TopOfRanking(List<string> held, List<Scored> ordered, double capacity,
            Dictionary<string, int> want, bool listOutranked, out List<string> outranked)
        {
            want.Clear();
            var room = capacity;
            int size = 0;
            foreach (var e in ordered)
            {
                if (room <= 0) break;
                var n = (int)Math.Min(InOneHandOf(e.Card), room);
                want[e.Card.Id] = n;
                room -= n;
                size += n;
            }
            var next = new List<string>(size);
            outranked = null;
            foreach (var id in held)
            {
                if (want.TryGetValue(id, out var n) && n > 0)
                {
                    next.Add(id);
                    want[id] = n - 1;
                }
                else if (listOutranked)
                {
                    (outranked ?? (outranked = new List<string>())).Add(id);
                }
            }
            foreach (var e in ordered)
            {
                if (!want.TryGetValue(e.Card.Id, out var n)) continue;
                for (; n > 0; n--) next.Add(e.Card.Id);
                want.Remove(e.Card.Id);
            }
            return next;
        }
    }
}
