// Property addresses: the owner segment of an address both ways round (an owner's gameId to its internal id
// and back), the refusals an address can meet, and splitting a path the game writes. Mirrors the JS
// runtime's addresses.ts, with propertyPath from its properties.ts.
#pragma once

#include <string>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/Internals.h"

namespace storylets
{
    namespace detail
    {
        /**
         * The owner segment of a property address, both ways round.
         *
         * `gameId` maps the internal id everything INSIDE the engine is keyed
         * by (the bags, the save envelope, the ladders) to the id an ADDRESS
         * uses; `id` maps back. Both are built in bundle order and a repeated
         * gameId does NOT overwrite the first: box, hand and card gameIds are
         * unique bundle-wide, but a TAG's is unique only within its group, and a
         * group's only within its box, so two boxes may each name a tag
         * "docks". "value.docks" is then refused as ambiguous, and each tag
         * stays reachable by its box-qualified form and by its internal id.
         */
        struct OwnerIndex
        {
            OrderedMap<std::string, std::string> gameId;   // internal id -> the owner segment printed
            OrderedMap<std::string, std::string> id;       // owner segment -> internal id (first in bundle order wins)
            /** A short form more than one owner answers to -> the qualified
             *  candidates, in bundle order. Only the value scope can have one
             *  (a tag's gameId is unique within its group alone), and it's
             *  REFUSED rather than resolved to the first. */
            OrderedMap<std::string, std::vector<std::string>> repeated;
            /** A box-qualified segment that names a project-map zone
             *  ("box/quay") -> the zone's own segment ("quay"), the one an
             *  address must use instead. REFUSED, never resolved: the zone
             *  belongs to no box. Value scope only; empty when the bundle has
             *  no map. */
            OrderedMap<std::string, std::string> zoneQualified;
        };

        /** One index per owned scope, reached by the scope word the address
         *  carries (KindOf). */
        struct OwnerIndexes
        {
            OwnerIndex box;
            OwnerIndex deck;
            OwnerIndex hand;
            OwnerIndex value;
        };

        /** Index one owner both ways. OrderedMap::set is LAST-write-wins, so
         *  the gameId -> id direction is guarded rather than set: first in
         *  bundle order wins. Box, deck, hand and card gameIds are unique
         *  bundle-wide, so for those three scopes the guard never fires. */
        template <typename T>
        void IndexOwner(OwnerIndex& index, const T& entity)
        {
            const std::string gameId = EffectiveGameId(entity);
            index.gameId.set(entity.id, gameId);
            if (!index.id.contains(gameId)) index.id.set(gameId, entity.id);
        }

        /**
         * The value scope's index, whole: the segment each tag PRINTS, every
         * segment an address ACCEPTS, and the gameIds that need qualifying.
         *
         * A TAG's gameId is unique only within its group, and a group's only
         * within its box, so two boxes may each name a tag "docks" (as
         * ordinary as two boxes each having a "zone" group) and
         * "value.docks.danger" then names two stores. The address is
         * "value.<boxGameId>/<tagGameId>.<name>" wherever that happens, with
         * the slash INSIDE the owner segment so the address still splits into
         * three on the dot. The qualified form is always accepted; the short
         * form is accepted while one tag carries the gameId and refused when
         * more do. Built from the whole bundle rather than tag by tag, because
         * whether a tag's own gameId is enough is a question about the OTHER
         * boxes.
         *
         * A ZONE of the project map is the one tag with no qualified form: it
         * belongs to no box, so it prints and is accepted as
         * "value.<zoneGameId>.<name>" whichever boxes use it, after the box
         * tags and never in `repeated`. Every box-qualified form of it goes in
         * `zoneQualified`, to be refused naming the short form.
         */
        template <typename BundleT>
        void IndexValueOwners(OwnerIndex& index, const BundleT& bundle)
        {
            std::vector<std::string> ids;
            std::vector<std::string> gameIds;
            std::vector<std::string> qualified;
            for (const auto& box : bundle.boxes)
            {
                const std::string boxGameId = EffectiveGameId(box);
                for (const auto& group : box.tagGroups)
                {
                    for (const auto& tag : group.tags)
                    {
                        const std::string gameId = EffectiveGameId(tag);
                        ids.push_back(tag.id);
                        gameIds.push_back(gameId);
                        qualified.push_back(boxGameId + "/" + gameId);
                    }
                }
            }
            // Distinct qualified forms per gameId. Distinct rather than a
            // count: two groups in ONE box may also name a tag the same way,
            // and a refusal that offered the same address twice would be no
            // help at all. The compiler warns that a tag gameId must be unique
            // within its box, across all of that box's groups; where a bundle
            // still has such a pair, the first in bundle order answers.
            OrderedMap<std::string, std::vector<std::string>> forms;
            for (size_t i = 0; i < ids.size(); ++i)
            {
                if (!forms.contains(gameIds[i])) forms.set(gameIds[i], std::vector<std::string>());
                std::vector<std::string>& list = *forms.get(gameIds[i]);
                bool seen = false;
                for (const auto& q : list) if (q == qualified[i]) { seen = true; break; }
                if (!seen) list.push_back(qualified[i]);
            }
            for (size_t i = 0; i < ids.size(); ++i)
            {
                const std::vector<std::string>& candidates = *forms.get(gameIds[i]);
                const bool ambiguous = candidates.size() > 1;
                index.gameId.set(ids[i], ambiguous ? qualified[i] : gameIds[i]);
                if (!index.id.contains(qualified[i])) index.id.set(qualified[i], ids[i]);
                if (!ambiguous && !index.id.contains(gameIds[i])) index.id.set(gameIds[i], ids[i]);
                if (ambiguous) index.repeated.set(gameIds[i], candidates);
            }
            // The zones. A zone whose gameId a box tag also uses is a bundle the
            // engine refuses at construction; should one reach here anyway, the
            // box tag keeps the short form it already had and the zone doesn't
            // take it over silently.
            if (!bundle.map.has_value()) return;
            for (const auto& tag : bundle.map->group.tags)
            {
                const std::string gameId = EffectiveGameId(tag);
                index.gameId.set(tag.id, gameId);
                if (!index.id.contains(gameId)) index.id.set(gameId, tag.id);
                for (const auto& box : bundle.boxes)
                {
                    index.zoneQualified.set(EffectiveGameId(box) + "/" + gameId, gameId);
                }
            }
        }

        /**
         * One owned property's ADDRESS, owner segment and all: "box.village".
         * The name is pasted on by the caller, because a bag's path prefix
         * wants the separator and a trace path doesn't.
         *
         * The stores, the save envelope and the ladders stay keyed by internal
         * id (a save must survive a rename, which is the whole reason ids
         * exist), so this is the one place the two vocabularies meet, and it's
         * a formatter, never a lookup key. An owner the build no longer has (a
         * save that outlived an edit) keeps the id it arrived with: there's no
         * gameId left to give it, which is the rule a load report's evictions
         * use too.
         */
        inline std::string AddressOf(const OwnerIndexes& owners, const std::string& kind, const std::string& id)
        {
            const std::string* gameId = KindOf(owners, kind).gameId.get(id);
            return kind + "." + (gameId ? *gameId : id);
        }

        /**
         * Resolve a property address's owner segment to the internal id the
         * stores are keyed by. `outLegacy` says the caller used the old form
         * (an internal id where a gameId belongs), which resolves for THIS
         * release and earns a diagnostic; the next lockstep release refuses
         * it, in every scope including "value". False when the segment names no
         * owner at all, which is the caller's "no <kind> store" error, and false
         * too for an ambiguous short form, which is deliberately not in the id
         * map: see OwnerOrThrow.
         */
        inline bool ResolveOwner(const OwnerIndexes& owners, const std::string& kind, const std::string& segment,
            std::string& outId, bool& outLegacy)
        {
            const OwnerIndex& index = KindOf(owners, kind);
            const std::string* byGameId = index.id.get(segment);
            if (byGameId)
            {
                outId = *byGameId;
                outLegacy = false;
                return true;
            }
            // A gameId that equals its id took the branch above, so anything
            // reaching here and known as an id is genuinely the old spelling.
            if (index.gameId.contains(segment))
            {
                outId = segment;
                outLegacy = true;
                return true;
            }
            return false;
        }

        /** What an ambiguous short-form value address is told: the candidates,
         *  in full, because "that names two tags" without them leaves a host
         *  reading a bundle it didn't write to find out which boxes. */
        inline std::string AmbiguousAddressMessage(const std::string& segment, const std::string& name,
            const std::vector<std::string>& candidates)
        {
            std::string list;
            for (size_t i = 0; i < candidates.size(); ++i)
            {
                if (i > 0) list += (i + 1 == candidates.size() ? " or " : ", ");
                list += "\"value." + candidates[i] + "." + name + "\"";
            }
            return "\"value." + segment + "." + name + "\" names a tag in "
                + std::to_string(candidates.size()) + " boxes; write " + list;
        }

        /** Resolve or refuse: the refusals every property address shares, in
         *  one place, so the engine's own surface and a flow's answer with the
         *  same words. */
        inline std::string OwnerOrThrow(const OwnerIndexes& owners, const std::string& kind, const std::string& segment,
            const std::string& name, bool& outLegacy)
        {
            const std::vector<std::string>* candidates = KindOf(owners, kind).repeated.get(segment);
            if (candidates) throw StoryletError(AmbiguousAddressMessage(segment, name, *candidates));
            // A box-qualified form of a project-map zone: never accepted,
            // because the zone belongs to no box. The refusal names the address
            // that works.
            const std::string* zone = KindOf(owners, kind).zoneQualified.get(segment);
            if (zone)
            {
                throw StoryletError("\"value." + segment + "." + name + "\": \"" + *zone
                    + "\" is a zone of the project map, which belongs to no box; write \"value."
                    + *zone + "." + name + "\"");
            }
            std::string id;
            if (!ResolveOwner(owners, kind, segment, id, outLegacy))
            {
                throw StoryletError("no " + kind + " store \"" + segment + "\"");
            }
            return id;
        }

        /** What a legacy address is told. It NAMES the address to move to,
         *  because "that form is deprecated" without the replacement leaves a
         *  host grepping a bundle for ids it never chose. */
        inline std::string LegacyAddressMessage(const OwnerIndexes& owners, const std::string& kind,
            const std::string& segment, const std::string& name)
        {
            return "\"" + kind + "." + segment + "." + name + "\" names the " + kind
                + " by its internal id; write \"" + AddressOf(owners, kind, segment) + "." + name + "\". "
                + "The internal-id form is refused after the next release.";
        }

        /** A property path as the game may write it, Patterplay's form as well
         *  as this engine's: one leading `@` is dropped, and a bare `@gold` is
         *  the story's, as it is in an expression. */
        inline std::string PropertyPath(const std::string& path)
        {
            if (path.empty() || path[0] != '@') return path;
            const std::string rest = path.substr(1);
            return rest.find('.') == std::string::npos ? "story." + rest : rest;
        }

        /** A path the game wrote, split on its dots. */
        inline std::vector<std::string> SplitPath(const std::string& given)
        {
            const std::string path = PropertyPath(given);
            std::vector<std::string> parts;
            size_t start = 0;
            while (true)
            {
                size_t dot = path.find('.', start);
                if (dot == std::string::npos)
                {
                    parts.push_back(path.substr(start));
                    break;
                }
                parts.push_back(path.substr(start, dot - start));
                start = dot + 1;
            }
            return parts;
        }
    }
}
