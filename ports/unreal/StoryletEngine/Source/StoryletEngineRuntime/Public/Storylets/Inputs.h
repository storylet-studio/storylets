// What the engine is given, checked before it's used: a bundle it can read faithfully, and a save of a
// schema it knows. Each refusal names every problem found. Mirrors the JS runtime's inputs.ts.
#pragma once

#include <algorithm>
#include <string>
#include <utility>
#include <vector>

#include "Storylets/Bundle.h"

namespace storylets
{
    namespace detail
    {
        /** The problems joined into one refusal's message. */
        inline std::string JoinProblems(const std::string& lead, const std::vector<std::string>& problems)
        {
            std::string message = lead;
            for (size_t i = 0; i < problems.size(); ++i)
            {
                if (i > 0) message += "; ";
                message += problems[i];
            }
            return message;
        }

        /** The parts every bundle of a known schema has, each named with what it
         *  should be; empty when they're all there. A bundle missing one is cut
         *  short or hand-built, and would otherwise play as an empty story. The
         *  bundle reader works these out as it parses. */
        inline const std::vector<std::string>& BundleShapeProblems(const Bundle& bundle)
        {
            return bundle.missingParts;
        }

        /** A zone's address has no box-qualified form to fall back on, so a box
         *  tag anywhere with a zone's name makes `value.<zone>.<name>` name two
         *  things. The first box tag in bundle order is the one a refusal names. */
        inline std::vector<std::string> ZoneClashes(const Bundle& bundle, const TagGroup& map)
        {
            OrderedMap<std::string, std::pair<std::string, std::string>> boxTags;
            for (const Box& box : bundle.boxes)
            {
                for (const TagGroup& group : box.tagGroups)
                {
                    for (const Tag& tag : group.tags)
                    {
                        const std::string gameId = EffectiveGameId(tag);
                        if (!boxTags.contains(gameId))
                        {
                            boxTags.set(gameId, std::make_pair(EffectiveGameId(box), EffectiveGameId(group)));
                        }
                    }
                }
            }
            std::vector<std::string> problems;
            for (const Tag& tag : map.tags)
            {
                const std::string zone = EffectiveGameId(tag);
                const std::pair<std::string, std::string>* clash = boxTags.get(zone);
                if (!clash) continue;
                problems.push_back("the project map's zone \"" + zone + "\" has the name of tag \"" + zone
                    + "\" in box \"" + clash->first + "\", group \"" + clash->second
                    + "\", so \"value." + zone + ".<name>\" would name two things");
            }
            return problems;
        }

        /** A box on the map sees one namespace, so it mustn't declare a group
         *  with the map's name: every name-based lookup there would be a coin
         *  toss. A box NOT on the map mustn't reference the map's group by any
         *  route: a card's tags, a template's bindings or holes, a hand's chosen
         *  tags or a rule's bindings, by the group's id as written. */
        inline std::vector<std::string> BoxMapProblems(const Box& box, const TagGroup* map, const std::string& mapName)
        {
            std::vector<std::string> problems;
            const std::string boxName = EffectiveGameId(box);
            if (box.usesMap)
            {
                if (!map)
                {
                    problems.push_back("box \"" + boxName + "\" uses the project map, but the bundle has no map");
                    return problems;
                }
                for (const TagGroup& group : box.tagGroups)
                {
                    if (EffectiveGameId(group) != mapName) continue;
                    problems.push_back("box \"" + boxName + "\" uses the project map and declares its own tag group \""
                        + mapName + "\", the map's name");
                    break;
                }
                return problems;
            }
            if (!map) return problems;
            auto names = [&](const std::string& where)
            {
                problems.push_back("box \"" + boxName + "\" is not on the project map, but " + where
                    + " names the map's tag group \"" + mapName + "\"");
            };
            for (const Deck& deck : box.decks)
            {
                for (const Card& card : deck.cards)
                {
                    if (card.tags.contains(map->id)) names("card \"" + EffectiveGameId(card) + "\"");
                }
            }
            for (const HandTemplate& t : box.handTemplates)
            {
                const bool chooses = std::find(t.chooses.begin(), t.chooses.end(), map->id) != t.chooses.end();
                if (t.bindings.contains(map->id) || chooses) names("hand template \"" + EffectiveGameId(t) + "\"");
            }
            for (const Hand& hand : box.hands)
            {
                const bool rule = hand.rule && hand.rule->bindings.contains(map->id);
                if (hand.chosen.contains(map->id) || rule) names("hand \"" + EffectiveGameId(hand) + "\"");
            }
            return problems;
        }

        /** What breaks the project map's rules: a map group with the reserved
         *  name, a zone sharing a box tag's name, and a box using the map wrongly
         *  or naming it without being on it. In that order, so every runtime
         *  lists the same problems the same way. */
        inline std::vector<std::string> MapProblems(const Bundle& bundle)
        {
            std::vector<std::string> problems;
            const TagGroup* map = bundle.map.has_value() ? &bundle.map->group : nullptr;
            const std::string mapName = map ? EffectiveGameId(*map) : std::string();
            if (map && mapName == PLACE_GROUP)
            {
                problems.push_back(std::string("the project map's tag group is called \"") + PLACE_GROUP
                    + "\", which is reserved for a box's own hands");
            }
            if (map)
            {
                for (std::string& problem : ZoneClashes(bundle, *map)) problems.push_back(std::move(problem));
            }
            for (const Box& box : bundle.boxes)
            {
                for (std::string& problem : BoxMapProblems(box, map, mapName)) problems.push_back(std::move(problem));
            }
            return problems;
        }

        /**
         * Refuse, at construction, a bundle this engine can't read faithfully.
         * Throws one StoryletError naming every problem found, each naming the
         * box and the group or tag at fault.
         *
         * The compiler refuses all of these first. The engine checks again
         * because it can't tell a hand-built or stale bundle from a compiled
         * one, and the alternative is a game that half works: a hand whose
         * bound group is looked up in the wrong place comes back empty, and an
         * old runtime given a map bundle deals plausibly while every zone value
         * is missing. Only what would make the engine's OWN resolution
         * ambiguous or wrong is refused here; the compiler's bundle-wide
         * group-name rule is stricter.
         */
        inline void RefuseUnreadableBundle(const Bundle& bundle)
        {
            // Not an object at all (a bundle file read as something else): said
            // plainly, rather than as whichever property the engine reached for
            // first.
            if (!bundle.notAnObject.empty())
            {
                throw StoryletError("not a Storylets bundle: expected an object, got " + bundle.notAnObject);
            }
            // The schema tag, alone and first: a bundle of a schema this runtime
            // doesn't know may have none of the shape the rest reads.
            if (!IsSupportedBundleSchema(bundle.schema))
            {
                throw StoryletError("unsupported bundle schema: "
                    + (bundle.schema.empty() ? std::string("(none)") : bundle.schema)
                    + " (this runtime reads " + SupportedBundleSchemasText() + ")");
            }
            const std::vector<std::string>& missing = BundleShapeProblems(bundle);
            if (!missing.empty()) throw StoryletError(JoinProblems("not a complete Storylets bundle: ", missing));
            const std::vector<std::string> problems = MapProblems(bundle);
            if (!problems.empty()) throw StoryletError(JoinProblems("bundle refused: ", problems));
        }

        /** Refuse an envelope of a save schema this runtime doesn't read,
         *  before anything reads it. The reference's other checks (an envelope
         *  that isn't an object or has no content) are the JSON reader's,
         *  savedetail::RefuseUnreadableSave, since a SaveEnvelope can't be
         *  either. */
        inline void RefuseUnreadableSave(const SaveEnvelope& envelope)
        {
            if (!IsReadableSaveSchema(envelope.schema)) throw StoryletError(UnsupportedSaveSchemaMessage(envelope.schema));
        }
    }
}
