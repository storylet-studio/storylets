// The shapes an Engine shares with every Flow it opens: a card, a hand or a group with what holds it, one
// side's stores and declarations, and the small rules both classes lean on (the owned scopes, the one switch
// over them, JS key order, and trace-handler identity). Mirrors the JS runtime's internals.ts. The C++ Flow
// reaches the rest of the engine's state (the lookups, the registry, the shared bags) through its Engine,
// which befriends it, rather than through a separate Internals object.
#pragma once

#include <algorithm>
#include <cstdint>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/Kernel.h"   // the shared kernel (Expr/), its names in `storylets`, and kernelCall

namespace storylets
{
    namespace detail
    {
        /** The owner label on everything this engine registers: named in a
         *  clash error and carried on the registry's examiner rows. */
        inline const char* const RegistryOwner = "Storylet Engine";

        /** Property names are case-significant as authored, so the bags
         *  normalise nothing. */
        inline std::string IdentityName(const std::string& n) { return n; }

        struct CardEntry
        {
            const Card* card = nullptr;
            const Deck* deck = nullptr;
            const Box* box = nullptr;
        };

        struct HandInBox
        {
            const Hand* hand = nullptr;
            const Box* box = nullptr;
        };

        /** A group by internal id. `box` is null for the project map's
         *  group, which belongs to no box. */
        struct GroupInBox
        {
            const TagGroup* group = nullptr;
            const Box* box = nullptr;
        };

        /** One side's five stores (shared on the engine, per-flow on each
         *  flow). */
        struct Partition
        {
            std::shared_ptr<PropertyBag> story;
            OrderedMap<std::string, std::shared_ptr<PropertyBag>> box;
            OrderedMap<std::string, std::shared_ptr<PropertyBag>> deck;
            OrderedMap<std::string, std::shared_ptr<PropertyBag>> hand;
            OrderedMap<std::string, std::shared_ptr<PropertyBag>> value;
        };

        /** One side's five declaration lists (the shared side, or the
         *  per-flow side), keyed by owner id where the scope has owners. */
        struct FlowDecls
        {
            std::vector<PropertyDecl> story;
            OrderedMap<std::string, std::vector<PropertyDecl>> box;
            OrderedMap<std::string, std::vector<PropertyDecl>> deck;
            OrderedMap<std::string, std::vector<PropertyDecl>> hand;
            OrderedMap<std::string, std::vector<PropertyDecl>> value;
        };

        /** The four owned property scopes: the ones whose address carries an
         *  owner segment. @story has no owner and @world is the host's. */
        inline bool IsOwnedScope(const std::string& scope)
        {
            return scope == "box" || scope == "deck" || scope == "hand" || scope == "value";
        }

        /** The one kind switch: an owned scope word to that member of anything
         *  laid out per kind (a Partition, a PropsPartition, a FlowDecls, the
         *  OwnerIndexes), const when the argument is. Anything that isn't box,
         *  deck or hand answers "value"; every caller has already checked
         *  IsOwnedScope or walks the four kinds itself. */
        template <typename T>
        auto KindOf(T& perKind, const std::string& kind) -> decltype((perKind.value))
        {
            if (kind == "box") return perKind.box;
            if (kind == "deck") return perKind.deck;
            if (kind == "hand") return perKind.hand;
            return perKind.value;
        }

        /** Is `key` an array index as a JS object orders its keys: the canonical
         *  decimal of an integer from 0 to 2^32 - 2 ("7", "42"; never "07",
         *  "-1" or "4294967295")? */
        inline bool IsJsIndexKey(const std::string& key, uint64_t& out)
        {
            if (key.empty() || key.size() > 10 || (key.size() > 1 && key[0] == '0')) return false;
            uint64_t v = 0;
            for (char c : key)
            {
                if (c < '0' || c > '9') return false;
                v = v * 10 + static_cast<uint64_t>(c - '0');
            }
            if (v > 4294967294ULL) return false;
            out = v;
            return true;
        }

        /** Keys in the order a JS object holds them: integer-like keys first,
         *  ascending, then the rest in insertion order. JS order is the
         *  contract wherever the reference writes an object keyed by flow id or
         *  hand gameId (a save's flows, the order a load reopens them, the
         *  dealt slice and the board), because any JS reading a save sees it
         *  that way anyway: JSON.parse reorders them. */
        inline std::vector<std::string> JsKeyOrder(std::vector<std::string> keys)
        {
            std::vector<std::pair<uint64_t, std::string>> indexed;
            std::vector<std::string> rest;
            for (auto& key : keys)
            {
                uint64_t v = 0;
                if (IsJsIndexKey(key, v)) indexed.emplace_back(v, std::move(key));
                else rest.push_back(std::move(key));
            }
            if (indexed.empty()) return rest;
            std::sort(indexed.begin(), indexed.end(),
                [](const std::pair<uint64_t, std::string>& a, const std::pair<uint64_t, std::string>& b) { return a.first < b.first; });
            std::vector<std::string> out;
            out.reserve(indexed.size() + rest.size());
            for (auto& pair : indexed) out.push_back(std::move(pair.second));
            for (auto& key : rest) out.push_back(std::move(key));
            return out;
        }

        /** An OrderedMap re-keyed into JS order (JsKeyOrder), values moved. */
        template <typename V>
        OrderedMap<std::string, V> InJsOrder(OrderedMap<std::string, V> map)
        {
            const std::vector<std::string> keys = map.keys();
            std::vector<std::string> ordered = JsKeyOrder(keys);
            if (ordered == keys) return map;
            OrderedMap<std::string, V> out;
            for (const auto& key : ordered) out.set(key, std::move(*map.get(key)));
            return out;
        }

        /** The trace handlers' identities: identity -> the id it's registered
         *  under. See Engine::subscribeTrace. */
        using TraceIdentities = std::vector<std::pair<const void*, uint64_t>>;

        /** The id `identity` is already registered under, or 0. */
        inline uint64_t RegisteredAs(const TraceIdentities& identities, const void* identity)
        {
            if (!identity) return 0;
            for (const auto& pair : identities)
            {
                if (pair.first == identity) return pair.second;
            }
            return 0;
        }

        inline void ForgetIdentity(TraceIdentities& identities, uint64_t id)
        {
            identities.erase(std::remove_if(identities.begin(), identities.end(),
                [id](const std::pair<const void*, uint64_t>& pair) { return pair.second == id; }), identities.end());
        }
    }
}
