// The quality ladders a bundle declares, by scope and owner, built once from the declarations: a comparison
// between stages reads them. Declaration-level, so they don't care which side of the sharing flag a property
// is on. The other lookups over a bundle are built by Engine::indexBundle. Mirrors the ladders half of the JS
// runtime's bundle-index.ts.
#pragma once

#include <string>
#include <unordered_map>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/Properties.h"

namespace storylets
{
    namespace detail
    {
        using LadderMap = std::unordered_map<std::string, std::vector<std::string>>;

        /** Each scope's ladders: name -> stages, under each owner's id where the
         *  scope has owners. */
        struct Ladders
        {
            /** Each host scope's ladders, by token, then name. */
            std::unordered_map<std::string, LadderMap> host;
            LadderMap story;
            std::unordered_map<std::string, LadderMap> box;
            std::unordered_map<std::string, LadderMap> deck;
            std::unordered_map<std::string, LadderMap> value;
            std::unordered_map<std::string, LadderMap> hand;
        };

        /** Every quality ladder the bundle declares, project-map zones included
         *  (once, keyed by tag id like every other tag). Returns whether there
         *  was any quality at all: without one, a condition evaluates with no
         *  quality channel. */
        inline bool BuildLadders(const Bundle& bundle, const OrderedMap<std::string, const HandTemplate*>& templatesById,
            Ladders& out)
        {
            bool any = false;
            auto grab = [&any](const std::vector<PropertyDecl>& decls, LadderMap& into)
            {
                for (const auto& d : decls)
                {
                    if (d.type == PropertyTypes::Quality && d.stages.has_value()) { into[d.name] = *d.stages; any = true; }
                }
            };
            for (const HostScopeSpec& spec : bundle.hostScopes) grab(spec.declarations, out.host[spec.token]);
            grab(bundle.story.properties, out.story);
            for (const auto& box : bundle.boxes)
            {
                grab(box.properties, out.box[box.id]);
                for (const auto& deck : box.decks) grab(deck.properties, out.deck[deck.id]);
                for (const auto& group : box.tagGroups)
                {
                    for (const auto& tag : group.tags) grab(tag.properties, out.value[tag.id]);
                }
                for (const auto& hand : box.hands) grab(HandDecls(templatesById, hand), out.hand[hand.id]);
            }
            if (bundle.map.has_value())
            {
                for (const auto& tag : bundle.map->group.tags) grab(tag.properties, out.value[tag.id]);
            }
            return any;
        }
    }
}
