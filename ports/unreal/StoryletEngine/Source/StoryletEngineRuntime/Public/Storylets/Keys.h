// The registry keys the engine keeps its bags under, and a registry save's sections sorted back into the
// shared side and each flow's. The keys are in every save, so every runtime writes the same ones. Mirrors the
// JS runtime's keys.ts.
#pragma once

#include <functional>
#include <string>
#include <unordered_set>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/Internals.h"

namespace storylets
{
    namespace detail
    {
        inline std::string ReplaceAll(std::string text, const std::string& from, const std::string& to)
        {
            size_t at = 0;
            while ((at = text.find(from, at)) != std::string::npos)
            {
                text.replace(at, from.size(), to);
                at += to.size();
            }
            return text;
        }

        /** An id as it sits in a registry key: `%` then `/` escaped, so no two
         *  keys can meet. Owners are keyed by INTERNAL id, as the save always
         *  was, so a save survives a rename. */
        inline std::string EscapeKeyPart(const std::string& id)
        {
            return ReplaceAll(ReplaceAll(id, "%", "%25"), "/", "%2F");
        }

        inline std::string UnescapeKeyPart(const std::string& id)
        {
            return ReplaceAll(ReplaceAll(id, "%2F", "/"), "%25", "%");
        }

        /** A shared box, deck, hand, or value bag's key. */
        inline std::string SharedKey(const std::string& kind, const std::string& id)
        {
            return "storylets/" + kind + "/" + EscapeKeyPart(id);
        }

        /** Every key a flow's bags register under starts with this. */
        inline std::string FlowPrefix(const std::string& flowId)
        {
            return "storylets/flow/" + EscapeKeyPart(flowId) + "/";
        }

        /** A flow's own bag's key: its @story, or a box, deck, hand, or value bag. */
        inline std::string FlowKey(const std::string& flowId, const std::string& kind, const std::string& id = std::string())
        {
            return kind == "story" ? FlowPrefix(flowId) + "story" : FlowPrefix(flowId) + kind + "/" + EscapeKeyPart(id);
        }

        /** A registry section's values: registry key -> name -> value. */
        using Sections = OrderedMap<std::string, OrderedMap<std::string, StoryletValue>>;

        inline std::vector<std::string> SplitKey(const std::string& key)
        {
            std::vector<std::string> parts;
            size_t start = 0;
            while (true)
            {
                const size_t slash = key.find('/', start);
                if (slash == std::string::npos)
                {
                    parts.push_back(key.substr(start));
                    return parts;
                }
                parts.push_back(key.substr(start, slash - start));
                start = slash + 1;
            }
        }

        /** A registry save's sections sorted back into partitions, for the load
         *  walk: the shared ones, each flow's (only the flows the save restores;
         *  the rest are dropped), and everything that isn't this engine's,
         *  passed through. The reference's four key patterns, matched without
         *  <regex>, which the std core deliberately avoids. */
        struct MovedValues
        {
            PropsPartition shared;
            OrderedMap<std::string, PropsPartition> flows;
            Sections rest;
        };

        inline MovedValues PartitionsFromSections(const Sections& sections, const std::unordered_set<std::string>& flowIds)
        {
            MovedValues moved;
            auto flowOf = [&moved, &flowIds](const std::string& escaped) -> PropsPartition*
            {
                const std::string id = UnescapeKeyPart(escaped);
                if (flowIds.count(id) == 0) return nullptr;
                if (!moved.flows.contains(id)) moved.flows.set(id, PropsPartition());
                return moved.flows.get(id);
            };
            auto isKind = [](const std::string& k) { return IsOwnedScope(k); };
            for (const auto& pair : sections)
            {
                const std::string& key = pair.first;
                if (key == "story")
                {
                    moved.shared.story = pair.second;
                    continue;
                }
                if (key.compare(0, 10, "storylets/") != 0)
                {
                    moved.rest.set(key, pair.second);
                    continue;
                }
                const std::vector<std::string> parts = SplitKey(key);
                bool wellFormed = true;   // every segment is [^/]+
                for (const auto& part : parts) if (part.empty()) wellFormed = false;
                if (!wellFormed) continue;
                if (parts.size() == 3 && isKind(parts[1]))
                {
                    KindOf(moved.shared, parts[1]).set(UnescapeKeyPart(parts[2]), pair.second);
                }
                else if (parts.size() == 4 && parts[1] == "flow" && parts[3] == "story")
                {
                    if (PropsPartition* p = flowOf(parts[2])) p->story = pair.second;
                }
                else if (parts.size() == 5 && parts[1] == "flow" && isKind(parts[3]))
                {
                    if (PropsPartition* p = flowOf(parts[2])) KindOf(*p, parts[3]).set(UnescapeKeyPart(parts[4]), pair.second);
                }
                // Anything else under `storylets/` is this engine's and no
                // bag's any more: dropped.
            }
            return moved;
        }

        /** A cleaned partition as registry sections, keyed the way its bags
         *  register. Empty sections are left out: they'd load nothing, and a
         *  section for a bag that never registers would wait in the registry for
         *  ever. */
        inline void SectionsOf(const PropsPartition& p,
            const std::function<std::string(const std::string&, const std::string&)>& keyOf, Sections& out)
        {
            if (p.story.size() > 0) out.set(keyOf("story", std::string()), p.story);
            for (const char* kind : {"box", "deck", "hand", "value"})
            {
                for (const auto& pair : KindOf(p, kind))
                {
                    if (pair.second.size() > 0) out.set(keyOf(kind, pair.first), pair.second);
                }
            }
        }
    }
}
