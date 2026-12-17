// Checking what a game hands the engine before anything reads it: a bundle at construction, and a save before
// a load. Each refusal says what's wrong, so a game never sees a NullReferenceException from deep inside.

using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Engine
    {
        /// <summary>The parts of a bundle the engine reads before anything
        /// else, each named with what it should be; empty when they are all
        /// there.</summary>
        internal static List<string> BundleShapeProblems(Bundle bundle)
        {
            var problems = new List<string>();
            if (bundle.Content == null) problems.Add("no content");
            if (bundle.Settings == null) problems.Add("no settings");
            if (bundle.Story?.Properties == null) problems.Add("no story properties");
            // A bundle @1 or @0 has a `world` block; from @2 the game's scopes
            // are ScopeRegistry, null when the project declares none.
            if (bundle.Schema != Model.BUNDLE_SCHEMA && bundle.World?.Properties == null) problems.Add("no world properties");
            if (bundle.ScopeRegistry != null && bundle.ScopeRegistry.Scopes == null) problems.Add("no host scopes in its scopeRegistry");
            if (bundle.Boxes == null) problems.Add("no boxes");
            return problems;
        }

        /// <summary>Refuse a save envelope this runtime can't read, by what's
        /// wrong with it, before anything reads it.</summary>
        private static void RefuseUnreadableSave(SaveEnvelope envelope)
        {
            if (envelope == null) throw new StoryletError("not a Storylets save: expected an object, got null");
            var schema = envelope.Schema;
            if (schema != Model.SAVE_SCHEMA && schema != Model.SAVE_SCHEMA_V2 && schema != Model.SAVE_SCHEMA_V1)
            {
                throw new StoryletError($"unsupported save schema: {schema ?? "undefined"} "
                    + $"(this runtime reads {Model.SAVE_SCHEMA_V1}, {Model.SAVE_SCHEMA_V2} and {Model.SAVE_SCHEMA})");
            }
            if (envelope.Content == null) throw new StoryletError("not a complete Storylets save: no content");
        }

        /// <summary>
        /// Refuse, at construction, a bundle this engine can't read faithfully.
        /// Throws one StoryletError naming every problem found, each naming the
        /// box and the group or tag at fault.
        ///
        /// The compiler refuses all of these first. The engine checks again
        /// because it can't tell a hand-built or stale bundle from a compiled
        /// one, and the alternative is a game that half works: a hand whose
        /// bound group is looked up in the wrong place comes back empty, and an
        /// old runtime given a map bundle deals plausibly while every zone
        /// value is missing. Only what would make the engine's OWN resolution
        /// ambiguous or wrong is refused here; the compiler's bundle-wide
        /// group-name rule is stricter.
        /// </summary>
        private static void RefuseUnreadableBundle(Bundle bundle)
        {
            // No bundle at all: said plainly, rather than as whichever part the
            // engine reached for first. The JSON loader says the same of a
            // bundle file that isn't an object.
            if (bundle == null) throw new StoryletError("not a Storylets bundle: expected an object, got null");
            // The schema tag, alone and first: a bundle of a schema this
            // runtime doesn't know may have none of the shape the rest reads.
            var schema = bundle.Schema;
            if (schema == null || !Model.BUNDLE_SCHEMAS.Contains(schema))
            {
                throw new StoryletError($"unsupported bundle schema: {schema ?? "undefined"} "
                    + $"(this runtime reads {string.Join(", ", Model.BUNDLE_SCHEMAS.Take(Model.BUNDLE_SCHEMAS.Count - 1))} and {Model.BUNDLE_SCHEMAS[Model.BUNDLE_SCHEMAS.Count - 1]})");
            }
            // The parts every bundle of a known schema has, by name: a bundle
            // missing one is cut short or hand-built, and would fail later as a
            // NullReferenceException. The JSON loader leaves a missing part null.
            var missing = BundleShapeProblems(bundle);
            if (missing.Count > 0) throw new StoryletError("not a complete Storylets bundle: " + string.Join("; ", missing));
            var problems = MapProblems(bundle);
            if (problems.Count > 0) throw new StoryletError("bundle refused: " + string.Join("; ", problems));
        }

        /// <summary>Everything about the project map that would make the
        /// engine's own resolution wrong: the reserved name, then zone names
        /// that clash with box tags, then each box's use of the map.</summary>
        private static List<string> MapProblems(Bundle bundle)
        {
            var problems = new List<string>();
            var map = bundle.Map?.Group;
            var mapName = map != null ? Model.EffectiveGameId(map) : null;
            if (map != null && mapName == Model.PLACE_GROUP)
            {
                problems.Add($"the project map's tag group is called \"{Model.PLACE_GROUP}\", which is reserved for a box's own hands");
            }
            if (map != null) problems.AddRange(ZoneClashes(bundle, map));
            foreach (var box in bundle.Boxes) problems.AddRange(BoxMapProblems(box, map, mapName));
            return problems;
        }

        /// <summary>Each zone named like a box tag. A zone's address has no
        /// qualified form to fall back on, so any box tag sharing its name
        /// anywhere makes "value.&lt;zone&gt;.&lt;name&gt;" ambiguous. The first
        /// such tag in bundle order is the one named.</summary>
        private static List<string> ZoneClashes(Bundle bundle, TagGroup map)
        {
            var problems = new List<string>();
            var boxTags = new Dictionary<string, (string Box, string Group)>();
            foreach (var box in bundle.Boxes)
            {
                foreach (var group in box.TagGroups)
                {
                    foreach (var tag in group.Tags)
                    {
                        var gameId = Model.EffectiveGameId(tag);
                        if (!boxTags.ContainsKey(gameId)) boxTags[gameId] = (Model.EffectiveGameId(box), Model.EffectiveGameId(group));
                    }
                }
            }
            foreach (var tag in map.Tags)
            {
                var zone = Model.EffectiveGameId(tag);
                if (boxTags.TryGetValue(zone, out var clash))
                {
                    problems.Add($"the project map's zone \"{zone}\" has the name of tag \"{zone}\" in box \"{clash.Box}\", group \"{clash.Group}\", "
                        + $"so \"value.{zone}.<name>\" would name two things");
                }
            }
            return problems;
        }

        /// <summary>One box's use of the map. A box on the map needs one, and
        /// mustn't have its own group with the map's name: one namespace in an
        /// opted-in box, or every name-based lookup there is a coin toss. A box
        /// NOT on the map mustn't reference its group at all, by any route a
        /// reference takes: card tags, template bindings and holes, a hand's
        /// chosen tags and a rule's bindings, by the group's id as
        /// written.</summary>
        private static List<string> BoxMapProblems(Box box, TagGroup map, string mapName)
        {
            var problems = new List<string>();
            var boxName = Model.EffectiveGameId(box);
            if (box.UsesMap)
            {
                if (map == null)
                {
                    problems.Add($"box \"{boxName}\" uses the project map, but the bundle has no map");
                    return problems;
                }
                if (box.TagGroups.Exists(g => Model.EffectiveGameId(g) == mapName))
                {
                    problems.Add($"box \"{boxName}\" uses the project map and declares its own tag group \"{mapName}\", the map's name");
                }
                return problems;
            }
            if (map == null) return problems;
            void Names(string where)
            {
                problems.Add($"box \"{boxName}\" is not on the project map, but {where} names the map's tag group \"{mapName}\"");
            }
            foreach (var deck in box.Decks)
            {
                foreach (var card in deck.Cards)
                {
                    if (card.Tags != null && card.Tags.ContainsKey(map.Id)) Names($"card \"{Model.EffectiveGameId(card)}\"");
                }
            }
            foreach (var template in box.HandTemplates)
            {
                if ((template.Bindings != null && template.Bindings.ContainsKey(map.Id))
                    || (template.Chooses != null && template.Chooses.Contains(map.Id)))
                {
                    Names($"hand template \"{Model.EffectiveGameId(template)}\"");
                }
            }
            foreach (var hand in box.Hands)
            {
                if ((hand.Chosen != null && hand.Chosen.ContainsKey(map.Id))
                    || (hand.Rule?.Bindings != null && hand.Rule.Bindings.ContainsKey(map.Id)))
                {
                    Names($"hand \"{Model.EffectiveGameId(hand)}\"");
                }
            }
            return problems;
        }
    }
}
