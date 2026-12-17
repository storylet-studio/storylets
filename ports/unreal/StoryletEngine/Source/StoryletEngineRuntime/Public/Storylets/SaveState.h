// Reading a save: the load walk over a whole envelope (planLoad) and over one flow's blob (planFlowRestore and
// its steps). Pure: the plan is applied by loadGame and openFlow. Mirrors the JS runtime's save-state.ts. These
// are Engine methods, so Engine.h includes this after the Engine class: include Storylets/Engine.h, never this
// file on its own.
#pragma once

#ifndef STORYLETS_ENGINE_CLASS_DEFINED
#error "Include Storylets/Engine.h: it brings in Storylets/SaveState.h after the Engine class."
#endif

#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "Storylets/Dealing.h"
#include "Storylets/Keys.h"
#include "Storylets/LoadReport.h"

namespace storylets
{
    inline Engine::LoadPlan Engine::planLoad(const SaveEnvelope& envelope) const
    {
        detail::RefuseUnreadableSave(envelope);
        detail::ReportDraft draft;
        LoadPlan plan;
        // Where the property values are, if this envelope has them: a version 1
        // envelope's partitions, or a standalone engine's registry sections.
        std::unordered_set<std::string> flowIds;
        for (const auto& pair : envelope.flows) flowIds.insert(pair.first);
        std::optional<detail::MovedValues> moved;
        if (envelope.schema == SAVE_SCHEMA_V1)
        {
            detail::MovedValues v1;
            if (envelope.shared.props.has_value()) v1.shared = *envelope.shared.props;
            for (const auto& pair : envelope.flows)
            {
                v1.flows.set(pair.first, pair.second.props.has_value() ? *pair.second.props : PropsPartition());
            }
            moved = std::move(v1);
        }
        else if (envelope.registry.has_value())
        {
            moved = detail::PartitionsFromSections(*envelope.registry, flowIds);
        }
        std::optional<PropsPartition> shared;
        if (moved.has_value()) shared = detail::WalkPartition(owners_, sharedDecls_, &moved->shared, std::string(), draft);
        for (const auto& key : envelope.shared.spent)
        {
            const detail::CardEntry* entry = savedCard(key);
            if (entry) plan.spent.push_back(entry->card->id);
            else draft.droppedSpent.push_back(key);
        }
        if (moved.has_value())
        {
            plan.sections = moved->rest;
            detail::SectionsOf(*shared, [](const std::string& kind, const std::string& id)
            {
                return kind == "story" ? std::string("story") : detail::SharedKey(kind, id);
            }, *plan.sections);
        }
        // In JS object order, whatever order the envelope holds: a
        // JS load reads `flows` through JSON.parse, which puts integer-like ids
        // first, so that is the order the flows reopen in everywhere.
        std::vector<std::string> ids = detail::JsKeyOrder(envelope.flows.keys());
        for (const auto& flowKey : ids)
        {
            FlowSave withProps = *envelope.flows.get(flowKey);
            if (moved.has_value())
            {
                const PropsPartition* values = moved->flows.get(flowKey);
                withProps.props = values ? *values : PropsPartition();
            }
            FlowSave clean = planFlowRestore(flowKey, withProps, nullptr, draft);
            if (plan.sections.has_value() && clean.props.has_value())
            {
                // The flow's values go into the registry, where its bags claim
                // them; the restored flow itself carries none.
                const std::string flowId = flowKey;
                detail::SectionsOf(*clean.props, [&flowId](const std::string& kind, const std::string& id)
                {
                    return detail::FlowKey(flowId, kind, id);
                }, *plan.sections);
                clean.props.reset();
            }
            plan.flows.set(flowKey, std::move(clean));
        }
        plan.report = detail::FinishReport(bundle_->content, envelope.content, ids, draft);
        return plan;
    }

    inline FlowSave Engine::planFlowRestore(const std::string& id, const FlowSave& saved,
        const std::unordered_map<std::string, int>* otherClaims, detail::ReportDraft& draft) const
    {
        FlowSave clean;
        // A flow blob without properties (a version 2 envelope's: the registry
        // has them) has nothing to walk.
        if (saved.props.has_value()) clean.props = detail::WalkPartition(owners_, flowDecls_, &*saved.props, id, draft);
        clean.prng = saved.prng;
        clean.playLog = saved.playLog;
        clean.cooldowns = restoredCooldowns(id, saved, draft);
        clean.board = restoredBoard(id, saved, otherClaims, draft);
        clean.turns = restoredTurns(saved);
        return clean;
    }

    /** Every cooldown the save carries, keyed by this build's internal card
     *  id; one for a card the build no longer has is dropped, named by the key
     *  the save carried. */
    inline OrderedMap<std::string, double> Engine::restoredCooldowns(const std::string& id, const FlowSave& saved,
        detail::ReportDraft& draft) const
    {
        OrderedMap<std::string, double> cooldowns;
        for (const auto& pair : saved.cooldowns)
        {
            const detail::CardEntry* entry = savedCard(pair.first);
            if (entry) cooldowns.set(entry->card->id, pair.second);
            else draft.droppedCooldowns.push_back(LoadCooldown{id, pair.first});
        }
        return cooldowns;
    }

    /** The board, hand by hand. A card or hand the build no longer has is
     *  evicted, named by the key the save carries, since it has no gameId
     *  left; everything the build still knows is named by its gameId. A shared
     *  card whose world copies the other flows already hold is evicted as
     *  `claimed-elsewhere`. */
    inline OrderedMap<std::string, std::vector<std::string>> Engine::restoredBoard(const std::string& id,
        const FlowSave& saved, const std::unordered_map<std::string, int>* otherClaims, detail::ReportDraft& draft) const
    {
        auto cardName = [this](const std::string& key) -> std::string
        {
            const detail::CardEntry* entry = savedCard(key);
            return entry ? EffectiveGameId(*entry->card) : key;
        };
        OrderedMap<std::string, std::vector<std::string>> board;
        std::unordered_map<std::string, int> restored;
        for (const auto& pair : saved.board)
        {
            const detail::HandInBox* known = savedHand(pair.first);
            if (!known)
            {
                for (const auto& key : pair.second)
                {
                    draft.evicted.push_back(LoadEviction{id, pair.first, cardName(key), "hand-vanished"});
                }
                continue;
            }
            const std::string hand = EffectiveGameId(*known->hand);
            std::vector<std::string> kept;
            for (const auto& key : pair.second)
            {
                const detail::CardEntry* entry = savedCard(key);
                if (!entry)
                {
                    draft.evicted.push_back(LoadEviction{id, hand, key, "vanished"});
                    continue;
                }
                const std::string& cardId = entry->card->id;
                if (otherClaims
                    && detail::CardIsShared(*entry->card, entry->deck->shared.has_value() && *entry->deck->shared))
                {
                    const auto elsewhere = otherClaims->find(cardId);
                    const int held = (elsewhere == otherClaims->end() ? 0 : elsewhere->second) + restored[cardId];
                    if (static_cast<double>(held) >= detail::SharedCap(*entry->card))
                    {
                        draft.evicted.push_back(
                            LoadEviction{id, hand, EffectiveGameId(*entry->card), "claimed-elsewhere"});
                        continue;
                    }
                    ++restored[cardId];
                }
                kept.push_back(cardId);
            }
            board.set(known->hand->id, std::move(kept));
        }
        return board;
    }

    /** Each box's clock the save carries, keyed by this build's internal box
     *  id; a box the build no longer has is dropped. */
    inline OrderedMap<std::string, double> Engine::restoredTurns(const FlowSave& saved) const
    {
        OrderedMap<std::string, double> turns;
        for (const auto& pair : saved.turns)
        {
            if (const Box* box = savedBox(pair.first)) turns.set(box->id, pair.second);
        }
        return turns;
    }
}
