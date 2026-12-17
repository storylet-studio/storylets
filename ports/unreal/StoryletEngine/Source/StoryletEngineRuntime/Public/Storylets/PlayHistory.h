// A flow's play history as conditions read it: how often a card has been played and how long ago, and the
// same for every card with a tag. The play log is the record and what a save keeps; this is a summary of it,
// kept in step as plays are added and rebuilt when the log is replaced, so it can't drift from the log. A
// history condition asks once per candidate card per ask, so these answer straight from a map rather than by
// walking a log that grows the longer someone plays. Mirrors the JS runtime's play-history.ts.
#pragma once

#include <functional>
#include <memory>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/Dialect.h"
#include "Storylets/Internals.h"

namespace storylets
{
    namespace detail
    {
        class PlayHistory
        {
        public:
            explicit PlayHistory(const OrderedMap<std::string, CardEntry>* cardsByGameId) : cardsByGameId_(cardsByGameId) {}

            /** Add one play. O(the card's tags), not O(the log). Keyed by the
             *  PLAYED card's own box, groups and tags, so a card in another box
             *  never matches a group name asked in this one. Records are held
             *  BY VALUE: PlayRecord is two strings and a double, and a pointer
             *  into the flow's log would dangle once the log grew. */
            void add(const PlayRecord& record)
            {
                playCount_[record.card] += 1;
                lastPlayOf_[record.card] = record;
                const CardEntry* entry = cardsByGameId_->get(record.card);
                if (!entry) return;
                for (const auto& groupId : entry->card->tags.keys())
                {
                    const std::vector<std::string>* tagIds = entry->card->tags.get(groupId);
                    if (!tagIds) continue;
                    for (const auto& tagId : *tagIds)
                    {
                        const std::string key = TagKey(entry->box->id, groupId, tagId);
                        tagPlayCount_[key] += 1;
                        lastPlayInTag_[key] = record;
                    }
                }
            }

            /** Start again from a whole log: when the flow's log is replaced,
             *  not added to. */
            void rebuild(const std::vector<PlayRecord>& log)
            {
                playCount_.clear();
                lastPlayOf_.clear();
                tagPlayCount_.clear();
                lastPlayInTag_.clear();
                for (const auto& record : log) add(record);
            }

            /**
             * The history functions for conditions in one box, as the
             * evaluator's host. The functions take a BARE group name with no
             * box, so a group name resolves in this box, and the counts are this
             * box's own plays: a project-map zone is one tag every box on the
             * map uses, and its history is still each box's own. Turns since a
             * play are measured on the played card's box's clock. `turnOf` and
             * `nextRandom` are called at each use, so the host answers with the
             * flow's state as it is then (a peek swaps the generator, and a
             * restore replaces the clocks), which is what lets a flow build it
             * once per box.
             */
            StoryletsHost hostFor(const Box& box,
                std::function<const TagGroup*(const Box&, const std::string&)> groupInBox,
                std::function<double(const std::string&)> turnOf,
                std::function<double()> nextRandom) const
            {
                // A (group, tag) name pair to its key in this box, or "" when
                // either name is unknown here, which answers "never". "" can't
                // be a resolved key, which always holds two separators.
                // Remembered per pair, since it depends only on the bundle, and
                // the lookup behind it ran once per candidate card per ask.
                const Box* boxPtr = &box;
                auto memo = std::make_shared<std::unordered_map<std::string, std::string>>();
                auto keyOf = [boxPtr, groupInBox, memo](const std::string& group, const std::string& tag,
                    std::string& outKey) -> bool
                {
                    const std::string asked = TagKey(boxPtr->id, group, tag);
                    auto found = memo->find(asked);
                    if (found == memo->end())
                    {
                        std::string resolved;
                        if (const TagGroup* g = groupInBox(*boxPtr, group))
                        {
                            for (const auto& candidate : g->tags)
                            {
                                if (candidate.gameId == tag)
                                {
                                    resolved = TagKey(boxPtr->id, g->id, candidate.id);
                                    break;
                                }
                            }
                        }
                        found = memo->emplace(asked, std::move(resolved)).first;
                    }
                    if (found->second.empty()) return false;
                    outKey = found->second;
                    return true;
                };
                auto since = [this, turnOf](const PlayRecord& record) -> double
                {
                    const CardEntry* entry = cardsByGameId_->get(record.card);
                    if (!entry) return NEVER_PLAYED;
                    return turnOf(entry->box->id) - record.turn;
                };
                StoryletsHost host;
                host.nextRandom = std::move(nextRandom);
                host.countPlayed = [this](const std::string& card) -> double
                {
                    auto it = playCount_.find(card);
                    return it == playCount_.end() ? 0 : it->second;
                };
                host.turnsSincePlayed = [this, since](const std::string& card) -> double
                {
                    auto it = lastPlayOf_.find(card);
                    return it == lastPlayOf_.end() ? NEVER_PLAYED : since(it->second);
                };
                host.countPlayedIn = [this, keyOf](const std::string& group, const std::string& tag) -> double
                {
                    std::string key;
                    if (!keyOf(group, tag, key)) return 0;
                    auto it = tagPlayCount_.find(key);
                    return it == tagPlayCount_.end() ? 0 : it->second;
                };
                host.turnsSincePlayedIn = [this, keyOf, since](const std::string& group, const std::string& tag) -> double
                {
                    std::string key;
                    if (!keyOf(group, tag, key)) return NEVER_PLAYED;
                    auto it = lastPlayInTag_.find(key);
                    return it == lastPlayInTag_.end() ? NEVER_PLAYED : since(it->second);
                };
                return host;
            }

        private:
            /** The key for one (box, group, tag). The BOX is in it because
             *  history is the asking box's own: without it a play of a newspaper
             *  at the quay in one box would count as an encounter at the quay in
             *  another. A UNIT SEPARATOR (U+001F) joins the three: ids are
             *  letters, digits and underscores, so a control character can't
             *  occur in one and two triples can never meet in one key. Not NUL,
             *  which GDScript won't carry in a string, and every runtime spells
             *  it the same way. */
            static std::string TagKey(const std::string& boxId, const std::string& groupId, const std::string& tagId)
            {
                std::string key = boxId;
                key.push_back('\x1f');
                key.append(groupId);
                key.push_back('\x1f');
                key.append(tagId);
                return key;
            }

            const OrderedMap<std::string, CardEntry>* cardsByGameId_;
            std::unordered_map<std::string, double> playCount_;
            std::unordered_map<std::string, PlayRecord> lastPlayOf_;
            std::unordered_map<std::string, double> tagPlayCount_;
            std::unordered_map<std::string, PlayRecord> lastPlayInTag_;
        };
    }
}
