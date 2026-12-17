// Durable halves: what outlives a run. The engine's half is the installation's memory, a flow's half the
// player's pocket. This holds what a half carries on each side, reading and writing its values, and planning a
// load of one, which writes nothing until the caller applies the plan. Mirrors the JS runtime's durable.ts.
#pragma once

#include <algorithm>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "Storylets/Addresses.h"
#include "Storylets/Bundle.h"
#include "Storylets/Internals.h"
#include "Storylets/LoadReport.h"
#include "Storylets/Types.h"

namespace storylets
{
    namespace detail
    {
        /** One durable declaration on one side of the sharing flag, with the
         *  address a durable half keys it by and where its bag is. */
        struct DurableProp
        {
            std::string address;
            /** "story", or the owned scope word. */
            std::string kind;
            /** The owner's internal id; empty for `story`. */
            std::string owner;
            PropertyDecl decl;
        };

        /** The durable declarations and durable cards on each side, worked out
         *  once from the two declaration halves and the decks. */
        struct DurableIndex
        {
            std::vector<DurableProp> shared;
            std::vector<DurableProp> flow;
            std::vector<CardEntry> sharedCards;
            std::vector<CardEntry> flowCards;
        };

        /** What a durable half will write, decided before anything is written. */
        struct DurablePlan
        {
            /** Index into the side's DurableProp list, and the value it takes,
             *  in the order the half carried them. */
            std::vector<std::pair<size_t, StoryletValue>> values;
            /** Internal card ids to spend. */
            std::vector<std::string> cards;
        };

        /** Every durable declaration in one side's halves, in bundle order.
         *  Where two owners print the same address (two groups in one box
         *  naming a tag alike, which the compiler warns about) the first
         *  answers, which is the rule ResolveOwner keeps for the same address. */
        inline std::vector<DurableProp> DurableProps(const OwnerIndexes& owners, const FlowDecls& decls)
        {
            std::vector<DurableProp> out;
            std::unordered_set<std::string> seen;
            auto push = [&out, &seen](DurableProp prop)
            {
                if (!seen.insert(prop.address).second) return;
                out.push_back(std::move(prop));
            };
            for (const PropertyDecl& decl : decls.story)
            {
                if (decl.durable.value_or(false)) push(DurableProp{"story." + decl.name, "story", std::string(), decl});
            }
            for (const char* kind : {"box", "deck", "hand", "value"})
            {
                for (const auto& pair : KindOf(decls, kind))
                {
                    for (const PropertyDecl& decl : pair.second)
                    {
                        if (!decl.durable.value_or(false)) continue;
                        push(DurableProp{AddressOf(owners, kind, pair.first) + "." + decl.name, kind, pair.first, decl});
                    }
                }
            }
            return out;
        }

        /** The bag a durable declaration lives in on one side; null for an
         *  owner that side has no bag for. */
        inline PropertyBag* DurableBag(const Partition& p, const DurableProp& prop)
        {
            if (prop.kind == "story") return p.story.get();
            const std::shared_ptr<PropertyBag>* bag = KindOf(p, prop.kind).get(prop.owner);
            return bag ? bag->get() : nullptr;
        }

        /** One half's values, keys in byte order so the same state writes the
         *  same text. */
        inline OrderedMap<std::string, StoryletValue> DurableValues(const Partition& p, const std::vector<DurableProp>& props)
        {
            std::vector<std::pair<std::string, StoryletValue>> entries;
            for (const DurableProp& prop : props)
            {
                const PropertyBag* bag = DurableBag(p, prop);
                std::optional<StoryletValue> value = bag ? bag->get(prop.decl.name) : std::nullopt;
                if (value.has_value()) entries.emplace_back(prop.address, std::move(*value));
            }
            std::sort(entries.begin(), entries.end(),
                [](const std::pair<std::string, StoryletValue>& a, const std::pair<std::string, StoryletValue>& b)
                {
                    return a.first < b.first;
                });
            OrderedMap<std::string, StoryletValue> out;
            for (auto& entry : entries) out.set(entry.first, std::move(entry.second));
            return out;
        }

        /**
         * Walk one durable half against this build's durable declarations and
         * durable cards on one side (`flow` names the flow for a pocket;
         * absent, it's the engine's memory), filing what doesn't fit in the
         * load report's own fields. Pure: the caller writes the plan.
         *
         * A value lands only at an address this build declares DURABLE ON THIS
         * SIDE: a renamed property, one no longer durable, and one that moved
         * to the other side of `shared` are all dropped, since this half would
         * never have carried them. A value its declaration no longer takes is
         * retyped and takes the default; a durable declaration the half doesn't
         * carry is defaulted. A spend lands only on a card that's still a
         * durable one-shot on this side, and is otherwise a dropped cooldown (a
         * pocket's spends are cooldowns) or a dropped spent card (a memory's
         * are the engine's spent set), named by the gameId the half carried.
         */
        inline DurablePlan PlanDurable(const OrderedMap<std::string, CardEntry>& cardsByGameId,
            const std::vector<DurableProp>& props, const std::vector<CardEntry>& cards, const DurableSave& save,
            const std::optional<std::string>& flow, ReportDraft& draft)
        {
            const std::string at = flow.has_value() ? *flow : std::string();
            std::unordered_map<std::string, size_t> byAddress;
            for (size_t i = 0; i < props.size(); ++i) byAddress.emplace(props[i].address, i);
            DurablePlan plan;
            for (const auto& pair : save.values)
            {
                const auto found = byAddress.find(pair.first);
                if (found == byAddress.end())
                {
                    draft.droppedProperties.push_back(LoadProperty{at, pair.first});
                    continue;
                }
                if (!wildwinter::expr::ValueFits(props[found->second].decl, pair.second))
                {
                    draft.retypedProperties.push_back(LoadProperty{at, pair.first});
                    continue;
                }
                plan.values.emplace_back(found->second, pair.second);
            }
            // A value no property can hold fits no declaration: dropped where the
            // address isn't durable on this side, retyped where it is, exactly as
            // JS's valueFits answers for a null or an object.
            std::unordered_set<std::string> carried(save.unreadable.begin(), save.unreadable.end());
            for (const std::string& address : save.unreadable)
            {
                if (byAddress.count(address) == 0) draft.droppedProperties.push_back(LoadProperty{at, address});
                else draft.retypedProperties.push_back(LoadProperty{at, address});
            }
            for (const DurableProp& prop : props)
            {
                if (!save.values.contains(prop.address) && carried.count(prop.address) == 0)
                {
                    draft.defaultedProperties.push_back(LoadProperty{at, prop.address});
                }
            }
            std::unordered_set<std::string> eligible;
            for (const CardEntry& entry : cards) eligible.insert(entry.card->id);
            for (const std::string& gameId : save.spent)
            {
                const CardEntry* entry = cardsByGameId.get(gameId);
                if (entry && eligible.count(entry->card->id) > 0) plan.cards.push_back(entry->card->id);
                else if (flow.has_value()) draft.droppedCooldowns.push_back(LoadCooldown{*flow, gameId});
                else draft.droppedSpent.push_back(gameId);
            }
            return plan;
        }

        /** The two refusals every durable load shares, made before anything
         *  moves: a shape this runtime doesn't know, and another project's
         *  state. */
        inline void AssertDurable(const BundleContent& content, const DurableSave& save)
        {
            if (save.schema != DURABLE_SCHEMA) throw StoryletError("unsupported durable schema: " + save.schema);
            if (save.content.project != content.project)
            {
                throw StoryletError("durable state is for project \"" + save.content.project
                    + "\", bundle is \"" + content.project + "\"");
            }
        }

        /** A host write of one durable value: silent, as every host write is,
         *  and past a `writable: false`, which is the story's promise and not
         *  the game's. */
        inline void PutDurable(PropertyBag* bag, const std::string& name, const StoryletValue& value)
        {
            if (bag) bag->set(name, value, /*silent=*/true, "host durable", /*host=*/true);
        }
    }
}
