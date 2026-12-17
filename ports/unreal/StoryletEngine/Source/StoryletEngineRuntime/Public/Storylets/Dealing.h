// The rules of dealing that need no flow: how many copies of a card may be out, whether a card matches an
// ask's tags, how equally ranked cards are ordered, and which cards a hand keeps. The Flow runs the ask itself
// (Flow::runAsk); this is what it asks. Mirrors the JS runtime's dealing.ts.
#pragma once

#include <algorithm>
#include <limits>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/Expression.h"
#include "Storylets/Internals.h"
#include "Storylets/Mulberry32.h"
#include "Storylets/Types.h"

namespace storylets
{
    namespace detail
    {
        /** Where one composed @hand name came from, so a write to it goes back
         *  there. */
        struct HandSource
        {
            enum class Kind { Value, Hand, Criteria };
            Kind kind = Kind::Criteria;
            std::string id;
        };

        /** The composed @hand for one ask: the bag a card reads, where each name
         *  routes on write, and the tags the ask binds. */
        struct HandEnv
        {
            OrderedMap<std::string, StoryletValue> bag;
            std::unordered_map<std::string, HandSource> sources;
            /** tag group id -> bound tag id (the home group's "tag" is a hand id). */
            OrderedMap<std::string, std::string> boundTags;
        };

        /** One ask, resolved: a deal (a hand, and its template's or rule's
         *  condition) or a peek (criteria only, with no condition). */
        struct AskDescriptor
        {
            const Box* box = nullptr;
            const Hand* hand = nullptr;
            ExpressionPtr condition;
            /** tag group id -> tag id: everything the ask binds (fixed, chosen
             *  and criteria; a deal also binds home to the hand's own id). */
            OrderedMap<std::string, std::string> boundTags;
            /** Chosen tags and criteria, surfaced into @hand by group gameId with
             *  the tag's gameId as the value. */
            OrderedMap<std::string, std::string> askNames;
        };

        /** One card that passed every check, with its rank. */
        struct ScoredCard
        {
            CardEntry entry;
            double priority = 0;
            double spec = 0;
        };

        /** Is a bare condition's value true? One line, because the rule is on
         *  the SHARED value type: Patterplay shares the property registry, so
         *  the same value read from it must answer a condition the same way
         *  whichever engine asks. */
        inline bool ConditionPasses(const StoryletValue& v) { return v.truthy(); }

        /** Is this card scarce across flows? The deck says what the pile is for
         *  and the card may override it, as a property's flag overrides its
         *  scope's default. Pass the deck's flag in once: an ask asks this of
         *  every card. */
        inline bool CardIsShared(const Card& card, bool deckShared)
        {
            return card.shared.has_value() ? *card.shared : deckShared;
        }

        /** A card whose spend outlives the run: `redraw: never`, with `durable`
         *  on the card or, failing that, its deck, the same fall-through
         *  `shared` has. Only `never` can cross a run: a finite cooldown is a
         *  turn of a clock that starts again with the run. */
        inline bool CardIsDurable(const Card& card, const Deck& deck)
        {
            return card.redraw.kind == RedrawPolicy::Kind::Never
                && card.durable.value_or(deck.durable.value_or(false));
        }

        /** How many hands of one flow may hold a card at once: one, or any
         *  number (`acrossHands`), or, in a bundle from before that setting,
         *  its `copies`. */
        inline double AcrossLimit(const Card& card)
        {
            if (card.acrossHands == "any") return std::numeric_limits<double>::infinity();
            if (card.acrossHands == "one") return 1;
            return card.copies.has_value() ? *card.copies : 1;
        }

        /** How many hands ACROSS EVERY FLOW may hold a shared card at once. It
         *  defaults to the per-flow limit, so the common case writes one number
         *  and only "five in the world, one to a customer" needs both. */
        inline double SharedCap(const Card& card)
        {
            if (card.sharedCopies.has_value()) return *card.sharedCopies;
            return AcrossLimit(card);
        }

        /** How many slots of one hand a card may fill (`inOneHand`, default 1). */
        inline double InOneHandOf(const Card& card)
        {
            return card.inOneHand.has_value() ? *card.inOneHand : 1;
        }

        /** The claims check for one card: the verdict that refused it, or
         *  nullopt when there's a copy free. The two limits get different
         *  verdicts because they mean different things: "claimed" is this
         *  flow's own board filling up, and "claimed-elsewhere" is somebody
         *  else already holding the world's copies, which a participant told
         *  "claimed" would read as a fault.
         *
         *  `mine` counts this flow's holdings, `world` every live flow's, and
         *  `own` what the hand being dealt holds already: those are the hand's
         *  to keep or give up as it re-ranks, so they claim nothing against it. */
        inline std::optional<TraceVerdict> ClaimVerdict(
            const Card& card, bool shared,
            const std::unordered_map<std::string, int>& mine,
            const std::unordered_map<std::string, int>& world,
            int own = 0)
        {
            auto mineIt = mine.find(card.id);
            if ((mineIt == mine.end() ? 0 : mineIt->second) - own >= AcrossLimit(card)) return TraceVerdict::Claimed;
            if (shared)
            {
                auto worldIt = world.find(card.id);
                if ((worldIt == world.end() ? 0 : worldIt->second) - own >= SharedCap(card)) return TraceVerdict::ClaimedElsewhere;
            }
            return std::nullopt;
        }

        /** Does a card match the ask's tags? For every bound group the card
         *  lists the bound tag or omits the group, which is a wildcard unless
         *  the group is required. The home group works the other way round: a
         *  card homed to hands is available only to an ask that binds one of
         *  them. */
        inline bool TagsMatch(const Card& card, const OrderedMap<std::string, std::string>& boundTags,
            const std::unordered_set<std::string>& requiredGroups)
        {
            const std::vector<std::string>* home = card.tags.get(PLACE_GROUP);
            if (home && !home->empty())
            {
                const std::string* bound = boundTags.get(PLACE_GROUP);
                if (!bound || std::find(home->begin(), home->end(), *bound) == home->end()) return false;
            }
            for (const auto& pair : boundTags)
            {
                if (pair.first == PLACE_GROUP) continue;
                const std::vector<std::string>* tags = card.tags.get(pair.first);
                if (!tags)
                {
                    if (requiredGroups.count(pair.first) != 0) return false;
                    continue;
                }
                if (std::find(tags->begin(), tags->end(), pair.second) == tags->end()) return false;
            }
            return true;
        }

        /** One run of equally ranked cards, in the order a deal takes them.
         *  Cards the hand already holds come first, in the order they were
         *  scored, so a re-ranking deal never swaps one for an equal. The rest
         *  are shuffled when their weights are all equal; otherwise they're
         *  drawn by weight, one draw per place but the last: each place takes
         *  the card whose share of the remaining weight the draw falls in,
         *  walking the remaining cards in scored order (the total summed in
         *  that order too). Both ways draw one number fewer than there are
         *  cards left to order, and held cards draw none, so unweighted content
         *  deals the same either way. */
        template <typename T>
        std::vector<T> OrderRun(std::vector<T> run, const std::unordered_map<std::string, int>* held, Mulberry32& prng)
        {
            std::vector<T> first;
            std::vector<T> rest;
            for (auto& s : run)
            {
                if (held && held->count(s.entry.card->id) > 0) first.push_back(std::move(s));
                else rest.push_back(std::move(s));
            }
            auto weight = [](const T& s)
            {
                return s.entry.card->weight.has_value() ? *s.entry.card->weight : 1.0;
            };
            bool weighted = false;
            if (rest.size() > 1)
            {
                for (const auto& s : rest)
                {
                    if (weight(s) != weight(rest[0])) { weighted = true; break; }
                }
            }
            if (weighted)
            {
                std::vector<T> left = std::move(rest);
                rest.clear();
                while (left.size() > 1)
                {
                    double total = 0;
                    for (const auto& s : left) total += weight(s);
                    double r = prng.next() * total;
                    size_t k = 0;
                    while (k < left.size() - 1 && r >= weight(left[k])) { r -= weight(left[k]); ++k; }
                    rest.push_back(std::move(left[k]));
                    left.erase(left.begin() + static_cast<ptrdiff_t>(k));
                }
                rest.push_back(std::move(left[0]));
            }
            else if (rest.size() > 1)
            {
                ShuffleInPlace(rest, prng);
            }
            for (auto& s : rest) first.push_back(std::move(s));
            return first;
        }

        /** Rank the cards an ask found: priority, highest first, then
         *  specificity (when the box ranks by it), then each run of equals in
         *  the order OrderRun gives. A STABLE sort (std::stable_sort, never a
         *  bare std::sort over candidates), so equal cards keep the order they
         *  were scored in. A run of one consumes no draws. In place. */
        inline void RankScored(std::vector<ScoredCard>& scored, const std::unordered_map<std::string, int>* held,
            Mulberry32& prng)
        {
            std::stable_sort(scored.begin(), scored.end(), [](const ScoredCard& a, const ScoredCard& b)
            {
                if (a.priority != b.priority) return a.priority > b.priority;
                return a.spec > b.spec;
            });
            size_t i = 0;
            while (i < scored.size())
            {
                size_t j = i + 1;
                while (j < scored.size()
                    && scored[j].priority == scored[i].priority
                    && scored[j].spec == scored[i].spec) ++j;
                if (j - i > 1)
                {
                    std::vector<ScoredCard> run(scored.begin() + static_cast<ptrdiff_t>(i),
                        scored.begin() + static_cast<ptrdiff_t>(j));
                    run = OrderRun(std::move(run), held, prng);
                    for (size_t k = 0; k < run.size(); ++k) scored[i + k] = run[k];
                }
                i = j;
            }
        }

        /** The hand a deal makes from a ranking. */
        struct RankedHand
        {
            /** What the hand holds next, card ids in order. */
            std::vector<std::string> next;
            /** Held cards the ranking no longer wants, back to the stock. */
            std::vector<std::string> outranked;
        };

        /** The hand a deal makes from a ranking: the top of it, each card as
         *  many times as one hand may hold it, up to the hand's capacity. Held
         *  cards keep their places and newcomers follow in rank order. A held
         *  card the ranking no longer wants is outranked, and goes back to the
         *  stock. */
        inline RankedHand TopOfRanking(const std::vector<std::string>& held, const std::vector<CardEntry>& ordered,
            double capacity)
        {
            std::unordered_map<std::string, double> want;
            double room = capacity;
            for (const auto& e : ordered)
            {
                if (room <= 0) break;
                const double n = std::min(InOneHandOf(*e.card), room);
                want[e.card->id] = n;
                room -= n;
            }
            RankedHand hand;
            for (const auto& id : held)
            {
                auto it = want.find(id);
                if (it != want.end() && it->second > 0)
                {
                    hand.next.push_back(id);
                    it->second -= 1;
                }
                else
                {
                    hand.outranked.push_back(id);
                }
            }
            for (const auto& e : ordered)
            {
                auto it = want.find(e.card->id);
                if (it == want.end()) continue;
                for (double n = it->second; n > 0; n -= 1) hand.next.push_back(e.card->id);
                want.erase(it);
            }
            return hand;
        }

        /** Mark the trace's available cards that didn't make it as "capped".
         *  `taken` holds GAMEIDS, as the trace rows do: the two must move
         *  together or every dealt card silently reads as capped. */
        inline void CapTrace(std::vector<TraceCard>& trace, const std::unordered_set<std::string>& taken)
        {
            for (auto& entry : trace)
            {
                if (entry.verdict == TraceVerdict::Dealt && taken.count(entry.id) == 0)
                {
                    entry.verdict = TraceVerdict::Capped;
                }
            }
        }
    }
}
