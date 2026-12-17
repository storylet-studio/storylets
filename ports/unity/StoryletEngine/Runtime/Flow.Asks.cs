// What an ask binds, and the @hand it composes. A deal's ask is its hand's template bindings and chosen tags,
// or its rule's bindings, with the hand's own home; a peek's is the raw criteria the game passes. A hole can be
// filled from a property, and a tag group can be bound from state. Then @hand is built in three layers: every
// bound tag's properties, the asking hand's own, and the chosen tags and criteria by group name. Each name
// remembers where it came from, so an outcome writing @hand.x writes back there.

using System.Collections.Generic;
using System.Text.RegularExpressions;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Flow
    {
        /// <summary>Where one composed @hand name came from, so a write to it
        /// goes back there: a tag's values, a hand's, or the criteria.</summary>
        private sealed class HandSource
        {
            public string Kind;     // "value" | "hand" | "criteria"
            public string Id;
        }

        /// <summary>The composed @hand for one ask: the bag a card reads, where
        /// each name routes on write, and the tags the ask binds.</summary>
        private sealed class HandEnv
        {
            public OrderedMap<string, ExprValue> Bag;
            public Dictionary<string, HandSource> Sources;
            /// <summary>Tag group id to bound tag id (the home group's "tag" is a hand id).</summary>
            public OrderedMap<string, string> BoundTags;
            /// <summary>Bag as an expression scope, made with the env so every
            /// context of one ask shares it.</summary>
            public BagScope Scope;
        }

        /// <summary>One ask, resolved: a deal (a hand, and its template's or
        /// rule's condition) or a peek (criteria only, with no condition).</summary>
        private sealed class AskDescriptor
        {
            public Box Box;
            public Hand Hand;
            public Expression Condition;
            /// <summary>Tag group id to tag id: everything the ask binds (fixed,
            /// chosen and criteria; a deal also binds home to the hand's own id).</summary>
            public OrderedMap<string, string> BoundTags;
            /// <summary>Chosen tags and criteria, surfaced into @hand by group
            /// gameId with the tag's gameId as the value.</summary>
            public OrderedMap<string, string> AskNames;
        }

        private static readonly Regex BoundByRef = new Regex(@"^@(world|story)\.([a-z][a-z0-9_-]*)\z");

        private static Tag TagByGameId(TagGroup group, string gameId)
        {
            return group.Tags.Find(t => t.GameId == gameId);
        }

        // The two lookups an ask makes per binding, as loops: List.Find takes
        // a closure, and these run on every deal.
        private static Tag TagById(TagGroup group, string id)
        {
            foreach (var t in group.Tags) if (t.Id == id) return t;
            return null;
        }

        private static Tag TagByEffectiveGameId(TagGroup group, string gameId)
        {
            foreach (var t in group.Tags) if (Model.EffectiveGameId(t) == gameId) return t;
            return null;
        }

        /// <summary>Hole references and BoundBy references, parsed: {scope,
        /// name}, or null for one that is not a reference. Keyed by the
        /// reference text, which is the bundle's, so they hold for the flow's
        /// life.</summary>
        private readonly Dictionary<string, string[]> _holeParts = new Dictionary<string, string[]>();
        private readonly Dictionary<string, string[]> _boundByParts = new Dictionary<string, string[]>();

        /// <summary>A deal's ask: the hand's template bindings and chosen tags,
        /// or its rule's bindings, plus the hand's own home binding.
        /// With a scratch, the ask is the scratch's, good until its next
        /// ask.</summary>
        private AskDescriptor AskForHand(Hand hand, Box box, DealScratch scratch = null)
        {
            var boundTags = scratch != null ? Cleared(scratch.AskTags) : new OrderedMap<string, string>();
            var askNames = scratch != null ? Cleared(scratch.AskNames) : new OrderedMap<string, string>();
            Expression condition = null;
            if (hand.Template != null)
            {
                var template = _engine._templatesById.GetOrDefault(hand.Template);
                if (template == null)
                {
                    throw new StoryletError($"hand \"{Model.EffectiveGameId(hand)}\": unknown template \"{hand.Template}\"");
                }
                if (template.Bindings != null)
                {
                    var groups = template.Bindings.Keys;
                    for (int i = 0; i < groups.Count; i++) boundTags.Set(groups[i], template.Bindings.GetOrDefault(groups[i]));
                }
                BindHand(hand, hand.Chosen, boundTags, askNames);
                condition = template.Condition;
            }
            else
            {
                BindHand(hand, hand.Rule?.Bindings, boundTags, askNames);
                condition = hand.Rule?.Condition;
            }
            boundTags.Set(Model.PLACE_GROUP, hand.Id);
            BindStateGroups(box, boundTags, askNames);
            var ask = scratch?.Ask ?? new AskDescriptor();
            ask.Box = box;
            ask.Hand = hand;
            ask.Condition = condition;
            ask.BoundTags = boundTags;
            ask.AskNames = askNames;
            return ask;
        }

        /// <summary>The hand's own bindings: a template instance's chosen tags or
        /// a standalone hand's rule bindings, one loop for both because a card
        /// reading @hand.&lt;group&gt; must not care HOW the group was bound.
        /// Each binding is bound and named; a hole filled from a property rather
        /// than with a tag is resolved now, before tag composition.</summary>
        private void BindHand(Hand hand, OrderedMap<string, string> bindings,
            OrderedMap<string, string> boundTags, OrderedMap<string, string> askNames)
        {
            if (bindings == null) return;
            // Walked by key: an OrderedMap's enumerator allocates, and this
            // runs twice per hand per deal.
            var groups = bindings.Keys;
            for (int i = 0; i < groups.Count; i++)
            {
                var groupId = groups[i];
                var value = bindings.GetOrDefault(groupId);
                if (Model.IsHoleRef(value))
                {
                    FillHoleFromProperty(hand, groupId, value, boundTags, askNames);
                    continue;
                }
                boundTags.Set(groupId, value);
                var found = _engine._groupsById.GetOrDefault(groupId);
                var tag = found.Group != null ? TagById(found.Group, value) : null;
                if (found.Group != null && tag != null)
                {
                    askNames.Set(Model.EffectiveGameId(found.Group), Model.EffectiveGameId(tag));
                }
            }
        }

        /// <summary>A peek's ask: raw criteria ({group gameId: tag gameId}),
        /// bindings only, with no condition. A peek asks what's available, so
        /// it takes no condition of the game's.</summary>
        private AskDescriptor AskForPeek(Box box, OrderedMap<string, string> criteria)
        {
            var boundTags = new OrderedMap<string, string>();
            var askNames = new OrderedMap<string, string>();
            foreach (var pair in criteria)
            {
                var groupRef = pair.Key;
                var tagRef = pair.Value;
                if (groupRef == Model.PLACE_GROUP)
                {
                    var hand = _engine._handsByGameId.GetOrDefault(tagRef) ?? _engine._handsById.GetOrDefault(tagRef);
                    if (hand == null) throw new StoryletError($"peek: unknown hand \"{tagRef}\" in home criteria");
                    boundTags.Set(Model.PLACE_GROUP, hand.Hand.Id);
                    continue;
                }
                var found = GroupInBox(box, groupRef);
                if (found == null)
                {
                    throw new StoryletError($"peek: unknown tag group \"{groupRef}\" in box \"{Model.EffectiveGameId(box)}\"");
                }
                var tag = TagByGameId(found, tagRef) ?? found.Tags.Find(t => t.Id == tagRef);
                if (tag == null)
                {
                    throw new StoryletError($"peek: unknown tag \"{tagRef}\" in group \"{Model.EffectiveGameId(found)}\"");
                }
                boundTags.Set(found.Id, tag.Id);
                askNames.Set(Model.EffectiveGameId(found), Model.EffectiveGameId(tag));
            }
            BindStateGroups(box, boundTags, askNames);
            return new AskDescriptor { Box = box, BoundTags = boundTags, AskNames = askNames };
        }

        /// <summary>Fill one hole from the property its value names: the hand
        /// that moves.
        ///
        /// The rules are BindStateGroups' below, applied per HOLE instead of
        /// per group: resolved at ask time, and a value naming no tag leaves
        /// the hole UNBOUND (a wildcard) with a diagnostic rather than dealing
        /// a silently empty hand. What's added is the @hand scope: the asking
        /// hand's OWN declared state, read from the flow's merged view, so a
        /// shared declaration moves the hole for every flow and a per-flow one
        /// moves it for this flow alone.
        ///
        /// Read BEFORE tag composition, which is what makes it safe: the @hand
        /// bag a card sees is built from the bound tags, so resolving a hole
        /// from it would be circular. A hand's own declarations are not.</summary>
        private void FillHoleFromProperty(Hand hand, string groupId, string reference,
            OrderedMap<string, string> boundTags, OrderedMap<string, string> askNames)
        {
            var found = _engine._groupsById.GetOrDefault(groupId);
            var groupName = found.Group != null ? Model.EffectiveGameId(found.Group) : groupId;
            // The diagnostics' text is built only when something is tracing:
            // this runs on every deal of a hand with a hole.
            string Where() => $"hand {Model.EffectiveGameId(hand)}, tag group {groupName}";
            // The reference parsed once per flow, not per ask: it is the
            // bundle's, and the parse is a regex match and three strings.
            if (!_holeParts.TryGetValue(reference, out var parts))
            {
                parts = Model.TryParseHoleRef(reference, out var parsedScope, out var parsedName)
                    ? new[] { parsedScope, parsedName }
                    : null;
                _holeParts[reference] = parts;
            }
            if (parts == null)
            {
                if (Tracing) Emit(new DiagnosticEvent { Where = Where(), Message = $"\"{reference}\" is not a @hand, @world or @story property reference" });
                return;
            }
            if (found.Group == null)
            {
                if (Tracing) Emit(new DiagnosticEvent { Where = Where(), Message = $"\"{reference}\" fills a tag group that is not in this box" });
                return;
            }
            ExprValue value = null;
            if (parts[0] == "hand")
            {
                // The merged view: the flow's own bag first, the shared bag
                // behind it. Names are disjoint, so "first" is routing.
                var own = _stores.Hand.GetOrDefault(hand.Id);
                var shared = _engine._shared.Hand.GetOrDefault(hand.Id);
                value = own?.Get(parts[1]) ?? shared?.Get(parts[1]);
            }
            else
            {
                try { value = PropertyAt(parts, null); }
                catch (StoryletError) { value = null; }
            }
            if (value == null)
            {
                if (Tracing) Emit(new DiagnosticEvent { Where = Where(), Message = $"\"{reference}\" names a property that is not declared" });
                return;
            }
            // As JavaScript's String() makes it: 2 is "2", never "2.0", and a
            // flags list is joined with "," (["act1"] is "act1"). ToString is
            // the JSON form, which quotes a list and so could never name a tag.
            var wanted = value.ToDisplayString();
            var tag = TagByEffectiveGameId(found.Group, wanted);
            if (tag == null)
            {
                if (Tracing) Emit(new DiagnosticEvent { Where = Where(), Message = $"{reference} is \"{wanted}\", which is not one of the tags of \"{groupName}\"" });
                return;
            }
            boundTags.Set(groupId, tag.Id);
            askNames.Set(groupName, Model.EffectiveGameId(tag));
        }

        /// <summary>Bind every state-bound group in the box from the property it
        /// names. Runs after the hand's own bindings and never overwrites one: an
        /// explicit binding beats a default. A value naming no tag leaves the group
        /// UNBOUND (a wildcard) with a diagnostic, because a silently empty hand
        /// reads as content that does not exist.</summary>
        private void BindStateGroups(Box box, OrderedMap<string, string> boundTags, OrderedMap<string, string> askNames)
        {
            // The box's own groups and, when it is on the project map, the
            // map's group: a BoundBy there binds in every opted-in box.
            // Model.GroupsOfBox's order, walked without the list it builds.
            foreach (var group in box.TagGroups) BindStateGroup(group, boundTags, askNames);
            var mapGroup = _engine._bundle?.Map?.Group;
            if (box.UsesMap && mapGroup != null) BindStateGroup(mapGroup, boundTags, askNames);
        }

        private void BindStateGroup(TagGroup group, OrderedMap<string, string> boundTags, OrderedMap<string, string> askNames)
        {
            if (string.IsNullOrEmpty(group.BoundBy) || boundTags.GetOrDefault(group.Id) != null) return;
            // Parsed once per flow, as a hole's reference is.
            if (!_boundByParts.TryGetValue(group.BoundBy, out var parts))
            {
                var match = BoundByRef.Match(group.BoundBy);
                parts = match.Success ? new[] { match.Groups[1].Value, match.Groups[2].Value } : null;
                _boundByParts[group.BoundBy] = parts;
            }
            if (parts == null)
            {
                if (Tracing) Emit(new DiagnosticEvent { Where = $"tag group {Model.EffectiveGameId(group)}", Message = $"boundBy \"{group.BoundBy}\" is not a @world or @story property reference" });
                return;
            }
            ExprValue value;
            try { value = PropertyAt(parts, null); }
            catch (StoryletError)
            {
                if (Tracing) Emit(new DiagnosticEvent { Where = $"tag group {Model.EffectiveGameId(group)}", Message = $"boundBy \"{group.BoundBy}\" names a property that is not declared" });
                return;
            }
            // JavaScript's String() text, as FillHoleFromProperty above.
            var wanted = value.ToDisplayString();
            var tag = TagByEffectiveGameId(group, wanted);
            if (tag == null)
            {
                if (Tracing) Emit(new DiagnosticEvent { Where = $"tag group {Model.EffectiveGameId(group)}", Message = $"{group.BoundBy} is \"{wanted}\", which is not one of its tags" });
                return;
            }
            boundTags.Set(group.Id, tag.Id);
            askNames.Set(Model.EffectiveGameId(group), Model.EffectiveGameId(tag));
        }

        // --- @hand composition ---------------------------------------------------

        /// <summary>With a scratch, the env is the scratch's, good until its
        /// next ask (the contexts it caches read it only while that ask
        /// runs).</summary>
        private HandEnv BuildHandEnv(AskDescriptor ask, DealScratch scratch = null)
        {
            HandEnv env;
            if (scratch != null)
            {
                env = scratch.HandEnv;
                env.Bag.Clear();
                env.Sources.Clear();
            }
            else
            {
                var fresh = new OrderedMap<string, ExprValue>();
                env = new HandEnv { Bag = fresh, Sources = new Dictionary<string, HandSource>(), Scope = new BagScope(fresh) };
            }
            env.BoundTags = ask.BoundTags;
            var bag = env.Bag;
            var sources = env.Sources;

            // 1. Tag properties of every bound tag (home binds a hand, not a
            //    tag), from the MERGED view: shared under the flow's own, names
            //    disjoint, so order is routing, not shadowing.
            //    Walked by key: an OrderedMap's enumerator allocates, and this
            //    runs twice per hand per deal.
            var bound = ask.BoundTags.Keys;
            for (int i = 0; i < bound.Count; i++)
            {
                if (bound[i] == Model.PLACE_GROUP) continue;
                var tagId = ask.BoundTags.GetOrDefault(bound[i]);
                var side = _engine._shared.Value.GetOrDefault(tagId);
                var mine = _stores.Value.GetOrDefault(tagId);
                if (side == null && mine == null) continue;
                var source = SourceOf(_valueSources, "value", tagId);
                Compose(bag, sources, side, source);
                Compose(bag, sources, mine, source);
            }
            // 2. Hand properties, when the ask is a deal.
            if (ask.Hand != null)
            {
                var side = _engine._shared.Hand.GetOrDefault(ask.Hand.Id);
                var mine = _stores.Hand.GetOrDefault(ask.Hand.Id);
                if (side != null || mine != null)
                {
                    var source = SourceOf(_handSources, "hand", ask.Hand.Id);
                    Compose(bag, sources, side, source);
                    Compose(bag, sources, mine, source);
                }
            }
            // 3. Chosen tags / criteria, by group name (the tag's gameId as value).
            var named = ask.AskNames.Keys;
            for (int i = 0; i < named.Count; i++)
            {
                bag.Set(named[i], ExprValue.Str(ask.AskNames.GetOrDefault(named[i])));
                sources[named[i]] = CriteriaSource;
            }
            return env;
        }

        // Where a @hand name routes is a (kind, id) pair and never changes,
        // so one HandSource serves every ask that composes it.
        private static readonly HandSource CriteriaSource = new HandSource { Kind = "criteria" };
        private readonly Dictionary<string, HandSource> _valueSources = new Dictionary<string, HandSource>();
        private readonly Dictionary<string, HandSource> _handSources = new Dictionary<string, HandSource>();

        private static HandSource SourceOf(Dictionary<string, HandSource> known, string kind, string id)
        {
            if (known.TryGetValue(id, out var source)) return source;
            source = new HandSource { Kind = kind, Id = id };
            known[id] = source;
            return source;
        }

        /// <summary>One side of one @hand source, laid over the bag so far.</summary>
        private static void Compose(OrderedMap<string, ExprValue> bag, Dictionary<string, HandSource> sources,
            PropertyBag side, HandSource source)
        {
            if (side == null) return;
            var names = side.Values.Keys;
            for (int i = 0; i < names.Count; i++)
            {
                bag.Set(names[i], side.Values.GetOrDefault(names[i]));
                sources[names[i]] = source;
            }
        }
    }
}
