// A flow: one personal playthrough over the engine's world, with its own PRNG, clocks, cooldowns, board,
// claims, play history and per-flow property bags. All play happens here: peek, deal, play, discard, and
// reading and writing properties. Mirrors the JS runtime's flow.ts.
//
// Engine.h includes this between the Engine class and the Engine methods that need a whole Flow, because
// each class reaches into the other: include Storylets/Engine.h, never this file on its own.
#pragma once

#ifndef STORYLETS_ENGINE_CLASS_DEFINED
#error "Include Storylets/Engine.h: it brings in Storylets/Flow.h after the Engine class a Flow needs."
#endif

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "Storylets/Addresses.h"
#include "Storylets/Dealing.h"
#include "Storylets/Dialect.h"
#include "Storylets/Durable.h"
#include "Storylets/Internals.h"
#include "Storylets/Keys.h"
#include "Storylets/LoadReport.h"
#include "Storylets/Mulberry32.h"
#include "Storylets/PlayHistory.h"
#include "Storylets/Properties.h"
#include "Storylets/Specificity.h"
#include "Storylets/Types.h"
#include "Storylets/Writes.h"

namespace storylets
{
    /** One personal playthrough over the engine's world: the play verbs,
     *  with this flow's own PRNG, clocks, cooldowns, board, claims and play
     *  history. Built by Engine::openFlow only; a closed flow's handle is
     *  inert (every verb throws). */
    class Flow
    {
    private:
        using CardEntry = detail::CardEntry;
        using HandInBox = detail::HandInBox;
        using GroupInBox = detail::GroupInBox;
        using HandEnv = detail::HandEnv;
        using HandSource = detail::HandSource;
        using AskDescriptor = detail::AskDescriptor;
        using TraceHandler = std::pair<uint64_t, std::function<void(const TraceEvent&)>>;

    public:
        Flow(Engine* engine, std::string id, double seed)
            : engine_(engine), id_(std::move(id)), prng_(seed), history_(&engine->cardsByGameId_)
        {
            stores_ = detail::BuildPartition(engine_->owners_, engine_->flowDecls_);
            // Register the bags: each claims whatever the registry holds for its
            // key (a load); openFlow discarded that first for a fresh flow.
            registerBags();
            // A bag that claimed values a refitting load parked says what it put back.
            engine_->reportRefits();
            for (const auto& box : engine_->bundle_->boxes)
            {
                turnCounts_.set(box.id, 0);
                hostsByBox_.set(box.id, makeHost(box));
                for (const auto& hand : box.hands) boardContents_.set(hand.id, {});
            }
        }

        Flow(const Flow&) = delete;
        Flow& operator=(const Flow&) = delete;

        /** The flow's name: the address the host opened it under. */
        const std::string& id() const { return id_; }

        bool isClosed() const { return closed_; }

        /** Close this flow: the handle goes inert, every verb throws. */
        void close()
        {
            if (closed_) return;
            const FlowPtr* held = engine_->flows_.get(id_);
            if (held && held->get() == this) engine_->flows_.remove(id_);
            markClosed();
        }

        /** @internal: the handle goes inert and the flow's bags leave the
         *  registry, their values with them. It also lets go of its trace
         *  handlers: a closed flow never emits again, and a handler holding the
         *  flow's shared_ptr would otherwise keep it alive for good. */
        void markClosed()
        {
            releaseBags(false);
            closed_ = true;
            // Last, through a local: dropping a handler can drop the last
            // reference to this flow, so nothing touches it afterwards.
            std::vector<TraceHandler> handlers;
            handlers.swap(traceHandlers_);
        }

        /** @internal: take this flow's bags out of the registry; with `keep`,
         *  their values wait there for the flow that replaces this one (a load
         *  into the game's registry, a live swap). Idempotent. */
        void releaseBags(bool keep)
        {
            for (const auto& key : registered_)
            {
                if (engine_->registry_->has(key)) engine_->registry_->remove(key, keep);
            }
            registered_.clear();
        }

        /** @internal: register every bag that declares something under this
         *  flow's keys (`storylets/flow/<id>/...`), each claiming the values the
         *  registry holds for it. A throw takes back what this registered,
         *  keeping its values, and goes on. */
        void registerBags()
        {
            ScopeRegistry& reg = *engine_->registry_;
            std::vector<std::string> registered;
            auto put = [&reg, &registered](const std::string& key, const std::shared_ptr<PropertyBag>& bag)
            {
                if (bag->declarations().empty()) return;   // holds nothing: not registered
                reg.mountOwned(key, bag, std::string(detail::RegistryOwner));
                registered.push_back(key);
            };
            try
            {
                put(detail::FlowKey(id_, "story"), stores_.story);
                for (const char* kind : {"box", "deck", "hand", "value"})
                {
                    for (const auto& pair : detail::KindOf(stores_, kind)) put(detail::FlowKey(id_, kind, pair.first), pair.second);
                }
            }
            catch (...)
            {
                // The clash itself is the kernel's RegistryError, rethrown as StoryletError.
                for (const auto& key : registered) reg.remove(key, /*keep=*/true);
                rethrowKernelError();
            }
            registered_ = std::move(registered);
        }

        /** A box's current turn, on THIS flow's clock. */
        double turn(const std::string& boxRef) const
        {
            assertOpen();
            const Box* box = resolveBox(boxRef);
            if (!box) throw StoryletError("unknown box \"" + boxRef + "\"");
            return turnCounts_.getOr(box->id, 0);
        }

        /** Subscribe to the deal and play trace. Returns the
         *  unsubscribe. With no subscribers the flow does no trace work at
         *  all.
         *
         *  The unsubscribe captures this flow by raw pointer: call it while
         *  the flow object is alive (a FlowPtr held keeps it so, closed or
         *  not), or not at all. It is safe from inside a handler, since
         *  delivery runs over a copy of the handler list. The same `identity`
         *  subscribed twice is registered once, as on
         *  Engine::subscribeTrace, which says what an identity is and why. */
        std::function<void()> subscribeTrace(std::function<void(const TraceEvent&)> handler,
            const void* identity = nullptr)
        {
            uint64_t id = detail::RegisteredAs(traceIdentities_, identity);
            if (id == 0)
            {
                id = nextTraceId_++;
                traceHandlers_.push_back({id, std::move(handler)});
                if (identity) traceIdentities_.emplace_back(identity, id);
            }
            return [this, id]()
            {
                detail::ForgetIdentity(traceIdentities_, id);
                traceHandlers_.erase(
                    std::remove_if(traceHandlers_.begin(), traceHandlers_.end(),
                        [id](const TraceHandler& h) { return h.first == id; }),
                    traceHandlers_.end());
            };
        }

        /** The retained flow log (opt-in via EngineOptions::log),
         *  oldest first, capped. The introspection seam for hosts and tools;
         *  the durable play history in a save stays the play log. The log is a
         *  flow-lifetime utility and is NOT saved. */
        const std::vector<LogEntry>& log() const { return logEntries_; }

        /** Empty the retained log; seq keeps counting, so ordering across a
         *  clear stays meaningful. */
        void clearLog() { logEntries_.clear(); }

        // --- host surface ----------------------------------------------------------------

        /** Look at the top of the stock through raw tag criteria: claims
         *  respected, nothing registered, no random draw consumed, nothing
         *  left behind but the trace line. You can never
         *  play a card you only peeked. At most `n` cards, none when `n` is
         *  below one; every card when it is absent. */
        RankedList peek(
            const std::string& boxRef,
            const OrderedMap<std::string, std::string>& criteria = {},
            std::optional<int> n = std::nullopt)
        {
            assertOpen();
            const Box* box = resolveBox(boxRef);
            if (!box) throw StoryletError("unknown box \"" + boxRef + "\"");
            AskDescriptor ask = askForPeek(*box, criteria);
            std::unordered_map<std::string, int> claimCounts = claims();
            // Skipped outright when the bundle shares nothing, which is most
            // bundles: an empty map answers every question the same way.
            std::unordered_map<std::string, int> worldClaims;
            if (engine_->hasShared_) worldClaims = engine_->sharedClaims();
            std::vector<TraceCard> traceStorage;
            std::vector<TraceCard>* trace = tracing() ? &traceStorage : nullptr;
            auto claimed = [&claimCounts, &worldClaims](const Card& card, bool shared)
            {
                return detail::ClaimVerdict(card, shared, claimCounts, worldClaims);
            };
            // A peek consumes no draws: it ranks with a throwaway
            // copy of this flow's generator, the tie shuffle and any random()
            // in a condition alike, and the real one is put back however the
            // ask ends. So it still answers as a deal would now, and any
            // number of peeks leaves the next deal unchanged.
            RunAskResult run;
            {
                struct RestorePrng
                {
                    Mulberry32& prng;
                    const Mulberry32 saved;
                    ~RestorePrng() { prng = saved; }
                } restore{prng_, prng_};
                run = runAsk(ask, claimed, trace);
            }
            std::vector<CardEntry> listed;
            if (!n.has_value())
            {
                listed = std::move(run.ordered);
            }
            else
            {
                size_t take = static_cast<size_t>(std::max(*n, 0));
                take = std::min(take, run.ordered.size());
                listed.assign(run.ordered.begin(), run.ordered.begin() + static_cast<ptrdiff_t>(take));
            }
            if (trace)
            {
                // Keyed by GAMEID, as the trace rows are.
                std::unordered_set<std::string> taken;
                for (const auto& e : listed) taken.insert(EffectiveGameId(*e.card));
                detail::CapTrace(*trace, taken);
                TraceEvent evt;
                evt.kind = TraceEvent::Kind::Peek;
                evt.box = EffectiveGameId(*box);
                evt.criteria = criteria;
                evt.cards = std::move(traceStorage);
                emit(std::move(evt), turnCounts_.getOr(box->id, 0));
            }
            RankedList list;
            list.box = EffectiveGameId(*box);
            for (const auto& e : listed) list.cards.push_back(view(e));
            return list;
        }

        /** Refresh one hand; returns its new contents. */
        std::vector<DealtCard> deal(const std::string& handRef)
        {
            assertOpen();
            const HandInBox& found = resolveHand(handRef);
            std::string gameId = EffectiveGameId(*found.hand);
            OrderedMap<std::string, std::vector<DealtCard>> result = dealMany(std::vector<std::string>{handRef});
            std::vector<DealtCard>* cards = result.get(gameId);
            return cards ? std::move(*cards) : std::vector<DealtCard>{};
        }

        /** Re-deal several hands, or every hand: the hands in a seeded shuffle
         *  (so no hand always deals first), each one's unavailable cards
         *  evicted, then each filled in turn. Returns the dealt slice: the new
         *  contents of exactly the hands this call dealt, keyed by hand gameId
         *  (board() stays the whole-board read). */
        OrderedMap<std::string, std::vector<DealtCard>> dealMany(
            const std::optional<std::vector<std::string>>& handRefs = std::nullopt)
        {
            assertOpen();
            std::vector<std::string> refs;
            if (handRefs.has_value())
            {
                refs = *handRefs;
            }
            else
            {
                refs = engine_->handsById_.keys();
                std::sort(refs.begin(), refs.end());
            }
            std::vector<HandInBox> dealt;
            dealt.reserve(refs.size());
            for (const auto& r : refs) dealt.push_back(resolveHand(r));
            ShuffleInPlace(dealt, prng_);

            evictionPass(dealt);

            std::unordered_map<std::string, int> claimCounts = claims();
            // Taken once for the whole batch and kept in step with the local
            // ledger, so two hands in the SAME deal can't both take the last
            // shared copy.
            std::unordered_map<std::string, int> worldClaims;
            if (engine_->hasShared_) worldClaims = engine_->sharedClaims();
            for (const auto& handInBox : dealt) fillHand(handInBox, claimCounts, worldClaims);

            OrderedMap<std::string, std::vector<DealtCard>> result;
            for (const auto& handInBox : dealt)
            {
                const std::vector<std::string>* ids = boardContents_.get(handInBox.hand->id);
                std::vector<DealtCard> cards;
                if (ids)
                {
                    cards.reserve(ids->size());
                    for (const auto& id : *ids) cards.push_back(view(engine_->cardsById_.at(id)));
                }
                result.set(EffectiveGameId(*handInBox.hand), std::move(cards));
            }
            // Keyed by hand gameId in JS object order, not the shuffled order
            // the hands were dealt in.
            return detail::InJsOrder(std::move(result));
        }

    private:
        /** A deal's first pass: drop the cards each hand holds that are no
         *  longer available to it (bar the claims check against its own seat).
         *  The trace events fire after the state they report has landed, so a
         *  handler reading the board sees the eviction. */
        void evictionPass(const std::vector<HandInBox>& dealt)
        {
            for (const auto& handInBox : dealt)
            {
                const Hand& hand = *handInBox.hand;
                const Box& box = *handInBox.box;
                const std::vector<std::pair<std::string, std::string>> evicted = evictUnavailable(hand, box);
                if (tracing())
                {
                    const double boxTurn = turnCounts_.getOr(box.id, 0);
                    for (const auto& e : evicted)
                    {
                        TraceEvent evt;
                        evt.kind = TraceEvent::Kind::Evict;
                        evt.hand = EffectiveGameId(hand);
                        evt.card = e.first;
                        evt.reason = e.second;
                        emit(std::move(evt), boxTurn);
                    }
                }
            }
        }

        /** Fill one hand. A deal makes the hand right: it ranks everything
         *  eligible, the cards it holds included, and the hand becomes the top
         *  of that ranking, full or not. A held card wins a tie, so an equal
         *  card never displaces it; one a better card displaces goes back to
         *  the stock, "outranked". The two ledgers are the batch's, kept in
         *  step as each hand changes. */
        void fillHand(const HandInBox& handInBox, std::unordered_map<std::string, int>& claimCounts,
            std::unordered_map<std::string, int>& worldClaims)
        {
            const Hand& hand = *handInBox.hand;
            const Box& box = *handInBox.box;
            // A copy, taken before runAsk, whose diagnostics can re-enter the flow.
            const std::vector<std::string>* heldPtr = boardContents_.get(hand.id);
            const std::vector<std::string> held = heldPtr ? *heldPtr : std::vector<std::string>();
            std::unordered_map<std::string, int> own;
            for (const auto& id : held) ++own[id];
            AskDescriptor ask = askForHand(hand, box);
            std::vector<TraceCard> traceStorage;
            std::vector<TraceCard>* trace = tracing() ? &traceStorage : nullptr;
            // At most `inOneHand` times in this hand; in one hand of this flow
            // at a time unless the card says any (or, from an older bundle,
            // `copies`); at most sharedCopies hands anywhere.
            auto claimed = [&own, &claimCounts, &worldClaims](const Card& card, bool shared)
                -> std::optional<TraceVerdict>
            {
                auto it = own.find(card.id);
                return detail::ClaimVerdict(card, shared, claimCounts, worldClaims, it == own.end() ? 0 : it->second);
            };
            RunAskResult run = runAsk(ask, claimed, trace, &own);
            detail::RankedHand ranked = detail::TopOfRanking(held, run.ordered, handCapacity(hand));
            for (const auto& id : held) { --claimCounts[id]; --worldClaims[id]; }
            for (const auto& id : ranked.next) { ++claimCounts[id]; ++worldClaims[id]; }
            // `next` is what the BOARD holds (internal ids); `taking` is the same
            // cards as the trace names them (gameIds). The two must move together
            // or every dealt card silently reads as capped.
            std::unordered_set<std::string> taking;
            if (trace)
            {
                for (const auto& id : ranked.next) taking.insert(EffectiveGameId(*engine_->cardsById_.at(id).card));
            }
            boardContents_.set(hand.id, std::move(ranked.next));
            // Emitted after the hand is set: a handler reading board() sees the
            // deal, and the outranked cards' evictions come first.
            if (trace)
            {
                const double boxTurn = turnCounts_.getOr(box.id, 0);
                for (const auto& id : ranked.outranked)
                {
                    TraceEvent evt;
                    evt.kind = TraceEvent::Kind::Evict;
                    evt.hand = EffectiveGameId(hand);
                    evt.card = EffectiveGameId(*engine_->cardsById_.at(id).card);
                    evt.reason = "outranked";
                    emit(std::move(evt), boxTurn);
                }
                detail::CapTrace(*trace, taking);
                TraceEvent evt;
                evt.kind = TraceEvent::Kind::Deal;
                evt.hand = EffectiveGameId(hand);
                evt.cards = std::move(traceStorage);
                emit(std::move(evt), boxTurn);
            }
        }

    public:
        /** The board: current hand contents, in dealt order, keyed by hand
         *  gameId. Read it for what is out; peek the stock for what could
         *  come.
         *
         *  `boxRef` (a box gameId or id) narrows the read to that box's
         *  hands, in the same shape and the same order: "give me the barks
         *  hands" is a common host query, and boxes are how a game separates
         *  its storylet systems, so the grouping belongs here rather than in
         *  every host. An unknown box throws, as it does on turn() and peek().
         *
         *  An OVERLOAD PAIR rather than a defaulted `""`, matching Unity's
         *  Board() / Board(ref): with a sentinel, `board("")` would read as
         *  the whole board here while JS and Unity throw "unknown box". An
         *  empty string isn't a box name in any of them, and a host passing one
         *  out of blank config should learn that in every engine. */
        OrderedMap<std::string, std::vector<DealtCard>> board() const
        {
            assertOpen();
            return boardOf(nullptr);
        }

        OrderedMap<std::string, std::vector<DealtCard>> board(const std::string& boxRef) const
        {
            assertOpen();
            const Box* box = resolveBox(boxRef);
            if (!box) throw StoryletError("unknown box \"" + boxRef + "\"");
            return boardOf(box);
        }

    private:
        OrderedMap<std::string, std::vector<DealtCard>> boardOf(const Box* only) const
        {
            const std::string keep = only ? only->id : std::string();
            OrderedMap<std::string, std::vector<DealtCard>> result;
            for (const auto& pair : boardContents_)
            {
                const HandInBox& found = engine_->handsById_.at(pair.first);
                if (!keep.empty() && found.box->id != keep) continue;
                std::vector<DealtCard> cards;
                for (const auto& id : pair.second) cards.push_back(view(engine_->cardsById_.at(id)));
                result.set(EffectiveGameId(*found.hand), std::move(cards));
            }
            return detail::InJsOrder(std::move(result));   // JS object order
        }

    public:
        /** Outcome availability, evaluated against CURRENT state on every ask,
         *  never a deal-time snapshot. */
        std::vector<OutcomeView> outcomes(const std::string& cardId, const std::string& from)
        {
            assertOpen();
            ResolvedDealt resolved = resolveDealt(cardId, from);
            HandEnv handEnv = buildHandEnv(resolved.ask);
            EvalContext ctx = evalCtx(*resolved.entry.box, resolved.entry.deck, handEnv);
            std::vector<OutcomeView> views;
            for (const auto& o : resolved.entry.card->outcomes)
            {
                OutcomeView v;
                v.id = o.id;
                v.gameId = EffectiveGameId(o);
                v.title = o.title;
                v.purpose = o.purpose;
                v.available = passes(o.condition, ctx,
                    [&] { return "outcome " + EffectiveGameId(*resolved.entry.card) + "/" + EffectiveGameId(o); });
                v.fields = o.fields;
                v.extensions = o.extensions;   // read-only, as a dealt card's
                views.push_back(std::move(v));
            }
            return views;
        }

        /** Apply an outcome: the card must sit in a hand on the board (you
         *  never play a card from inside the deck). All or nothing: a
         *  gated-shut outcome, a bad or refused write target, or a write the
         *  landing refuses leaves every value as it was, logs no play, advances
         *  no turn and keeps the card in its hand.
         *
         *  A card with NO outcomes is played with none, named as "": a
         *  masthead, a notice, a codex entry, whose play means "shown". It's
         *  everything a play is except the writes: the play log and the history
         *  functions count it, the box's turn moves by the usual rule, the
         *  redraw rests it and it leaves its hand. "" is the one spelling in
         *  every runtime, because a Blueprint pin can't be absent. "" on a card
         *  that has outcomes is refused, and so is a named outcome on a card
         *  with none. */
        void play(
            const std::string& cardId,
            const std::string& outcomeGameId,
            const std::string& from,
            const PlayOptions& opts = {})
        {
            assertOpen();
            ResolvedDealt resolved = resolveDealt(cardId, from);
            const CardEntry& entry = resolved.entry;
            const Outcome* outcome = outcomeOf(*entry.card, outcomeGameId);

            HandEnv handEnv = buildHandEnv(resolved.ask);
            EvalContext ctx = evalCtx(*entry.box, entry.deck, handEnv);
            if (outcome && !passes(outcome->condition, ctx,
                [&] { return "outcome " + EffectiveGameId(*entry.card) + "/" + outcomeGameId; }))
            {
                throw StoryletError("outcome \"" + outcomeGameId + "\" on \""
                    + EffectiveGameId(*entry.card) + "\" is gated shut");
            }

            // Worked out up front, so the play and its writes log as one action
            // with one turn stamp.
            const double newTurn = turnCounts_.getOr(entry.box->id, 0) + turnsPerPlay(*entry.box, opts);
            if (outcome) applyChanges(*outcome, entry, handEnv, ctx, newTurn);

            const std::string outcomeId = outcome ? EffectiveGameId(*outcome) : std::string();
            record(PlayRecord{EffectiveGameId(*entry.card), outcomeId, newTurn});
            rest(entry, newTurn);
            // The card leaves its hand, releasing its claim.
            takeFromHand(resolved.ask.hand->id, entry.card->id);
            turnCounts_.set(entry.box->id, newTurn);
            // Emitted last: a handler reading the board and the clock sees the play.
            if (tracing())
            {
                TraceEvent evt;
                evt.kind = TraceEvent::Kind::Play;
                evt.card = EffectiveGameId(*entry.card);
                evt.outcome = outcomeId;
                evt.turn = newTurn;
                emit(std::move(evt), newTurn);
            }
        }

        /** Take a card out of a hand without playing it: the player turned it
         *  down, or the game wants the room. No outcome, no play in the log, no
         *  move of the clock, no play count. It starts its Redraw as a play
         *  would, so a re-ranking deal doesn't hand it straight back: a finite
         *  Redraw waits that many turns from now, a "never" card is gone for
         *  good (for everyone, when it's shared), and an "always" card can come
         *  up at the next deal. One copy leaves, for a card the hand holds more
         *  than once. */
        void discard(const std::string& cardId, const std::string& from)
        {
            assertOpen();
            ResolvedDealt resolved = resolveDealt(cardId, from);
            const CardEntry& entry = resolved.entry;
            const double turn = turnCounts_.getOr(entry.box->id, 0);
            rest(entry, turn);
            takeFromHand(resolved.ask.hand->id, entry.card->id);
            if (tracing())
            {
                TraceEvent evt;
                evt.kind = TraceEvent::Kind::Discard;
                evt.hand = EffectiveGameId(*resolved.ask.hand);
                evt.card = EffectiveGameId(*entry.card);
                evt.turn = turn;
                emit(std::move(evt), turn);
            }
        }

        /** Advance one box's clock: a turn is one draw-from-stock session for
         *  that box. */
        void advanceTurns(const std::string& boxRef, double n = 1)
        {
            assertOpen();
            const Box* box = resolveBox(boxRef);
            if (!box) throw StoryletError("unknown box \"" + boxRef + "\"");
            double next = turnCounts_.getOr(box->id, 0) + n;
            turnCounts_.set(box->id, next);
            if (tracing())
            {
                TraceEvent evt;
                evt.kind = TraceEvent::Kind::Turns;
                evt.box = EffectiveGameId(*box);
                evt.turn = next;
                emit(std::move(evt), next);
            }
        }

    private:
        struct RunAskResult
        {
            std::vector<CardEntry> ordered;
            HandEnv handEnv;
        };

        struct ResolvedDealt
        {
            CardEntry entry;
            AskDescriptor ask;
        };

        // --- playing --------------------------------------------------------------------

        /** The outcome a play names, or null for a bare play of a card with
         *  none. Refuses "" on a card that has outcomes, naming them, and a
         *  name the card doesn't have. */
        static const Outcome* outcomeOf(const Card& card, const std::string& outcomeGameId)
        {
            if (outcomeGameId.empty())
            {
                if (card.outcomes.empty()) return nullptr;
                std::string named;
                for (const auto& o : card.outcomes)
                {
                    if (!named.empty()) named += ", ";
                    named += EffectiveGameId(o);
                }
                throw StoryletError("card \"" + EffectiveGameId(card)
                    + "\" has outcomes (" + named + "); name the one played");
            }
            for (const auto& o : card.outcomes)
            {
                if (EffectiveGameId(o) == outcomeGameId) return &o;
            }
            throw StoryletError("card \"" + EffectiveGameId(card)
                + "\" has no outcome \"" + outcomeGameId + "\"");
        }

        /** How far a play moves its box's clock. A box whose clock the GAME
         *  moves (a `turn`, with seconds or without: a timed box, or a
         *  calendar) moves NOTHING by default: the host ticks it, and a play
         *  isn't a tick. A call that names advanceTurns still gets what it
         *  asked for, in either kind of box. This is the whole of a turn's
         *  effect on the engine: the seconds are never read. */
        double turnsPerPlay(const Box& box, const PlayOptions& opts) const
        {
            const double perPlay = box.gameClock ? 0.0 : engine_->bundle_->settings.playAdvancesTurns;
            return opts.advanceTurns.has_value() ? *opts.advanceTurns : perPlay;
        }

        /** An outcome's writes, all or nothing. Every target is resolved and
         *  checked first, writing nothing, so any refusal the engine can know in
         *  advance comes before a single write lands. Then every right-hand
         *  side evaluates against the state BEFORE the play, then the writes
         *  land. A refusal only the landing can meet (another engine's
         *  read-only property, a host resolver that throws) puts back, silently,
         *  what had already landed. The write events fire once every write is
         *  in. */
        void applyChanges(const Outcome& outcome, const CardEntry& entry, const HandEnv& handEnv, EvalContext& ctx,
            double newTurn)
        {
            std::vector<detail::WritePlan> plans;
            std::vector<StoryletValue> values;
            plans.reserve(outcome.changes.size());
            values.reserve(outcome.changes.size());
            for (const auto& change : outcome.changes) plans.push_back(planWrite(change.first, entry, handEnv));
            for (const auto& change : outcome.changes) values.push_back(eval(change.second, ctx));
            ScopeRegistry& reg = *engine_->registry_;
            std::vector<std::optional<StoryletValue>> prevs;
            prevs.reserve(plans.size());
            try
            {
                for (size_t i = 0; i < plans.size(); ++i) prevs.push_back(detail::LandWrite(reg, plans[i], values[i]));
            }
            catch (...)
            {
                for (size_t i = prevs.size(); i-- > 0;) detail::UndoWrite(reg, plans[i], prevs[i]);
                throw;
            }
            if (tracing())
            {
                for (size_t i = 0; i < plans.size(); ++i)
                {
                    TraceEvent evt;
                    evt.kind = TraceEvent::Kind::Write;
                    evt.target = plans[i].target;
                    evt.path = plans[i].path;
                    evt.value = values[i];
                    evt.prev = prevs[i];
                    emit(std::move(evt), newTurn);
                }
            }
        }

        /** Add one play to the log and to the history conditions read. */
        void record(PlayRecord play)
        {
            playLog_.push_back(std::move(play));
            history_.add(playLog_.back());
        }

        /** Start a card's Redraw from `turn`. A shared one-shot leaves the
         *  WORLD rather than this flow. A finite Redraw never shares, whatever
         *  the deck says: a cooldown is an absolute turn of this flow's box
         *  clock, and there's no shared clock to compare it against. */
        void rest(const CardEntry& entry, double turn)
        {
            if (entry.card->redraw.kind == RedrawPolicy::Kind::Never)
            {
                const bool deckShared = entry.deck->shared.has_value() ? *entry.deck->shared : false;
                if (detail::CardIsShared(*entry.card, deckShared)) engine_->markTaken(entry.card->id);
                else cooldowns_.set(entry.card->id, MAX_SAFE_INTEGER);
            }
            else if (entry.card->redraw.kind == RedrawPolicy::Kind::After)
            {
                cooldowns_.set(entry.card->id, turn + entry.card->redraw.turns);
            }
        }

        /** One copy of a card leaves a hand: a play or a discard. */
        void takeFromHand(const std::string& handId, const std::string& cardId)
        {
            if (std::vector<std::string>* held = boardContents_.get(handId))
            {
                auto at = std::find(held->begin(), held->end(), cardId);
                if (at != held->end()) held->erase(at);
            }
            else
            {
                boardContents_.set(handId, {});
            }
        }

        bool tracing() const { return !traceHandlers_.empty() || engine_->logCap_.has_value() || engine_->engineTracing(); }

        void emit(TraceEvent evt, std::optional<double> turn = std::nullopt)
        {
            if (engine_->logCap_.has_value())
            {
                const int cap = std::max(*engine_->logCap_, 0);
                LogEntry entry;
                entry.event = evt;
                entry.seq = logSeq_++;
                entry.turn = turn;
                logEntries_.push_back(std::move(entry));
                if (logEntries_.size() > static_cast<size_t>(cap))
                {
                    logEntries_.erase(logEntries_.begin(),
                        logEntries_.begin() + static_cast<ptrdiff_t>(logEntries_.size() - static_cast<size_t>(cap)));
                }
            }
            std::vector<TraceHandler> handlers = traceHandlers_;
            for (const auto& handler : handlers) handler.second(evt);
            engine_->emitEngine(id_, evt, turn);
        }

        // --- expression plumbing -------------------------------------------------

        /** Tag group names are box-scoped: two boxes may name a group the same
         *  way, so a name is only ever resolved inside the box being asked,
         *  never bundle-wide. Ids are project-unique and accepted here too,
         *  still confined to the box.
         *
         *  A box on the project map sees ONE namespace: its own groups, then
         *  the map's group. A box that hasn't opted in doesn't see the map's
         *  name at all, so a peek naming it there is the ordinary unknown-group
         *  refusal. Own groups first is stated for determinism only: a bundle
         *  that loads never has the two share a name. */
        const TagGroup* groupInBox(const Box& box, const std::string& reference) const
        {
            const std::vector<const TagGroup*> groups = GroupsOfBox(*engine_->bundle_, box);
            for (const TagGroup* group : groups)
            {
                if (EffectiveGameId(*group) == reference) return group;
            }
            for (const TagGroup* group : groups)
            {
                if (group->id == reference) return group;
            }
            return nullptr;
        }

        /** One host per box, for conditions evaluated in it: the play-history
         *  functions over this flow's history, each box's own (PlayHistory.h),
         *  and this flow's generator. The closures read the flow as it is at
         *  each call, so a peek's generator swap and a restore's clocks reach
         *  them. */
        StoryletsHost makeHost(const Box& box)
        {
            return history_.hostFor(box,
                [this](const Box& b, const std::string& group) { return groupInBox(b, group); },
                [this](const std::string& boxId) { return turnCounts_.getOr(boxId, 0); },
                [this]() { return prng_.next(); });
        }

        static const OrderedMap<std::string, StoryletValue>& emptyBag()
        {
            static const OrderedMap<std::string, StoryletValue> empty;
            return empty;
        }

        /** The ladder behind one composed @hand name, or null when the name
         *  isn't a quality (or came from criteria, which are tag names).
         *  Ladders live on the engine: they're declaration-level, so they
         *  don't care which side of the sharing flag a property is on. */
        const std::vector<std::string>* handLadder(const HandEnv& handEnv, const std::string& name) const
        {
            auto src = handEnv.sources.find(name);
            if (src == handEnv.sources.end()) return nullptr;
            if (src->second.kind == HandSource::Kind::Criteria) return nullptr;
            const auto& owners = src->second.kind == HandSource::Kind::Value
                ? engine_->ladders_.value : engine_->ladders_.hand;
            auto it = owners.find(src->second.id);
            if (it == owners.end()) return nullptr;
            auto f = it->second.find(name);
            return f == it->second.end() ? nullptr : &f->second;
        }

        /** A merged read scope: the flow's own bag first, the shared bag
         *  behind it. Names are disjoint (shared XOR per-flow by
         *  declaration), so "first" is routing, not shadowing. */
        class PairScope : public IScopeSource
        {
        public:
            PairScope(const PropertyBag* own, const PropertyBag* shared) : own_(own), shared_(shared) {}
            std::optional<StoryletValue> get(const std::string& name) const override
            {
                if (own_)
                {
                    std::optional<StoryletValue> v = own_->get(name);
                    if (v.has_value()) return v;
                }
                return shared_ ? shared_->get(name) : std::nullopt;
            }
        private:
            const PropertyBag* own_;
            const PropertyBag* shared_;
        };

        /** A host scope (@world, @player, ...) through the engine's registry. */
        class HostScopeSource : public IScopeSource
        {
        public:
            HostScopeSource(const Engine* engine, std::string token) : engine_(engine), token_(std::move(token)) {}
            std::optional<StoryletValue> get(const std::string& name) const override
            {
                return engine_->hostGet(token_, name);
            }
        private:
            const Engine* engine_;
            std::string token_;
        };

        static const PropertyBag* bagOf(const OrderedMap<std::string, std::shared_ptr<PropertyBag>>& kind, const std::string& id)
        {
            const std::shared_ptr<PropertyBag>* bag = kind.get(id);
            return bag ? bag->get() : nullptr;
        }

        /** The evaluation environment: @box and @deck resolve to the card
         *  under evaluation; in a hand condition @deck is an empty bag, so any
         *  reference to it is an evaluation error. Every scope is the flow's
         *  MERGED view (its own copies over the shared values, names disjoint),
         *  and each host scope reads through the engine's resolver. */
        EvalContext evalCtx(const Box& box, const Deck* deck, const HandEnv& handEnv) const
        {
            const Engine::RegistryView& others = engine_->registryView();
            EvalContext ctx;
            if (engine_->hasQualities_ || others.qualities)
            {
                // The quality channel, answering for THIS ask's box and deck.
                // Only wired when a quality exists, so a bundle without one
                // evaluates byte-identically to before the feature; another
                // engine's ladders answer for its own scopes.
                const std::string boxId = box.id;
                const std::string deckId = deck ? deck->id : std::string();
                const HandEnv* env = &handEnv;
                auto otherLadders = others.qualities;
                ctx.qualities = [this, boxId, deckId, env, otherLadders](const std::string& scope, const std::string& name) -> const std::vector<std::string>*
                {
                    auto find = [&name](const std::unordered_map<std::string, std::vector<std::string>>& m) -> const std::vector<std::string>*
                    {
                        auto it = m.find(name);
                        return it == m.end() ? nullptr : &it->second;
                    };
                    const detail::Ladders& ladders = engine_->ladders_;
                    if (scope == "story") return find(ladders.story);
                    if (scope == "box")
                    {
                        auto it = ladders.box.find(boxId);
                        return it == ladders.box.end() ? nullptr : find(it->second);
                    }
                    if (scope == "deck" && !deckId.empty())
                    {
                        auto it = ladders.deck.find(deckId);
                        return it == ladders.deck.end() ? nullptr : find(it->second);
                    }
                    if (scope == "hand") return handLadder(*env, name);
                    auto host = ladders.host.find(scope);
                    const std::vector<std::string>* own = host == ladders.host.end() ? nullptr : find(host->second);
                    return own || !otherLadders ? own : otherLadders(scope, name);
                };
            }
            const StoryletsHost* host = hostsByBox_.get(box.id);
            if (!host) throw StoryletError("unknown box \"" + box.id + "\"");
            ctx.host = host;
            // Every other engine's game-wide scope first (every engine reads every
            // scope); this engine's own tokens are its merged views, over the top.
            ctx.scopes = others.scopes;
            for (const HostScopeSpec& spec : engine_->bundle_->hostScopes)
            {
                ctx.scopes[spec.token] = std::make_shared<HostScopeSource>(engine_, spec.token);
            }
            ctx.scopes["story"] = std::make_shared<PairScope>(stores_.story.get(), engine_->shared_.story.get());
            ctx.scopes["box"] = std::make_shared<PairScope>(bagOf(stores_.box, box.id), bagOf(engine_->shared_.box, box.id));
            ctx.scopes["deck"] = deck
                ? std::static_pointer_cast<IScopeSource>(std::make_shared<PairScope>(bagOf(stores_.deck, deck->id), bagOf(engine_->shared_.deck, deck->id)))
                : std::static_pointer_cast<IScopeSource>(std::make_shared<BagScope>(emptyBag()));
            ctx.scopes["hand"] = std::make_shared<BagScope>(handEnv.bag);
            return ctx;
        }

        /** A refusal from the evaluator is the kernel's ExprError, rethrown as EvalError. */
        StoryletValue eval(const ExpressionPtr& expr, EvalContext& ctx) const
        {
            return kernelCall([&] { return Evaluate(expr->ast, ctx, StoryletsDialect()); });
        }

        /** `node` names whose condition it is (`card <gameId>`, ...): a
         *  callable, so the label is built only when an evaluation fails. */
        template <typename NodeLabel>
        bool passes(const ExpressionPtr& expr, EvalContext& ctx, NodeLabel&& node)
        {
            if (!expr) return true;
            try
            {
                return detail::ConditionPasses(eval(expr, ctx));
            }
            catch (const std::exception& e)
            {
                // An evaluation error is never a silent pass: the card or deck
                // is unavailable, and the game hears of it through onError,
                // tracing or not; the trace carries it too.
                const std::string message = e.what();
                const std::string at = node();
                PlayError error;
                error.flow = id_;
                error.node = at;
                error.source = expr->src;
                error.message = message;
                engine_->onError_(error);
                if (tracing())
                {
                    TraceEvent evt;
                    evt.kind = TraceEvent::Kind::Diagnostic;
                    evt.where = at.rfind("deck ", 0) == 0 ? at + " gate" : at + " condition";
                    evt.message = message;
                    emit(std::move(evt));
                }
                return false;
            }
        }

        // --- resolving asks -----------------------------------------------------------

        const Box* resolveBox(const std::string& boxRef) const
        {
            const Box* const* byGameId = engine_->boxesByGameId_.get(boxRef);
            if (byGameId) return *byGameId;
            const Box* const* byId = engine_->boxesById_.get(boxRef);
            return byId ? *byId : nullptr;
        }

        static const Tag* tagByGameId(const TagGroup& group, const std::string& gameId)
        {
            for (const auto& t : group.tags)
            {
                if (t.gameId == gameId) return &t;
            }
            return nullptr;
        }

        static const Tag* tagById(const TagGroup& group, const std::string& id)
        {
            for (const auto& t : group.tags)
            {
                if (t.id == id) return &t;
            }
            return nullptr;
        }

        /** A deal's ask: the hand's template bindings + chosen tags, or its
         *  rule's bindings, plus the implicit home binding. */
        AskDescriptor askForHand(const Hand& hand, const Box& box) const
        {
            AskDescriptor ask;
            ask.box = &box;
            ask.hand = &hand;
            if (!hand.templateId.empty())
            {
                const HandTemplate* const* found = engine_->templatesById_.get(hand.templateId);
                if (!found)
                {
                    throw StoryletError("hand \"" + EffectiveGameId(hand)
                        + "\": unknown template \"" + hand.templateId + "\"");
                }
                const HandTemplate& t = **found;
                for (const auto& pair : t.bindings) ask.boundTags.set(pair.first, pair.second);
                bindNamed(hand, hand.chosen, ask);
                ask.condition = t.condition;
            }
            else if (hand.rule)
            {
                bindNamed(hand, hand.rule->bindings, ask);
                ask.condition = hand.rule->condition;
            }
            ask.boundTags.set(PLACE_GROUP, hand.id);
            bindStateGroups(box, ask);
            return ask;
        }

        /** A template hand's chosen tags and a rule hand's bindings, the one
         *  loop: each binds its group and names it in @hand, so a card reading
         *  @hand.<group> doesn't care HOW it was bound, and a hole filled from
         *  a property rather than with a tag is resolved now, before tag
         *  composition. */
        void bindNamed(const Hand& hand, const OrderedMap<std::string, std::string>& bindings, AskDescriptor& ask) const
        {
            for (const auto& pair : bindings)
            {
                if (IsHoleRef(pair.second))
                {
                    fillHoleFromProperty(hand, pair.first, pair.second, ask);
                    continue;
                }
                ask.boundTags.set(pair.first, pair.second);
                const GroupInBox* group = engine_->groupsById_.get(pair.first);
                const Tag* tag = group ? tagById(*group->group, pair.second) : nullptr;
                if (group && tag)
                {
                    ask.askNames.set(EffectiveGameId(*group->group), EffectiveGameId(*tag));
                }
            }
        }

        /** A peek's ask: raw criteria ({group gameId: tag gameId}), bindings
         *  only, and no condition: the game asks with tags, never with logic. */
        AskDescriptor askForPeek(const Box& box, const OrderedMap<std::string, std::string>& criteria) const
        {
            AskDescriptor ask;
            ask.box = &box;
            for (const auto& pair : criteria)
            {
                const std::string& groupRef = pair.first;
                const std::string& tagRef = pair.second;
                if (groupRef == PLACE_GROUP)
                {
                    const HandInBox* hand = engine_->handsByGameId_.get(tagRef);
                    if (!hand) hand = engine_->handsById_.get(tagRef);
                    if (!hand) throw StoryletError("peek: unknown hand \"" + tagRef + "\" in home criteria");
                    ask.boundTags.set(PLACE_GROUP, hand->hand->id);
                    continue;
                }
                const TagGroup* found = groupInBox(box, groupRef);
                if (!found)
                {
                    throw StoryletError("peek: unknown tag group \"" + groupRef
                        + "\" in box \"" + EffectiveGameId(box) + "\"");
                }
                const Tag* tag = tagByGameId(*found, tagRef);
                if (!tag) tag = tagById(*found, tagRef);
                if (!tag)
                {
                    throw StoryletError("peek: unknown tag \"" + tagRef
                        + "\" in group \"" + EffectiveGameId(*found) + "\"");
                }
                ask.boundTags.set(found->id, tag->id);
                ask.askNames.set(EffectiveGameId(*found), EffectiveGameId(*tag));
            }
            bindStateGroups(box, ask);
            return ask;
        }

        /** Fill one hole from the property its value names: the hand that
         *  moves.
         *
         *  The semantics are bindStateGroups' below, word for word, applied per
         *  HOLE instead of per group: resolved at ask time, and a value naming
         *  no tag leaves the hole UNBOUND (a wildcard) with a diagnostic rather
         *  than dealing a silently empty hand. What's added is the @hand scope:
         *  the asking hand's OWN declared state, read from the flow's
         *  merged view, so a shared declaration moves the hole for every flow
         *  and a per-flow one moves it for this flow alone.
         *
         *  Read BEFORE tag composition, which is what makes it safe: the @hand
         *  bag a card sees is built from the bound tags, so resolving a hole
         *  from it would be circular. A hand's own declarations are not. */
        void fillHoleFromProperty(const Hand& hand, const std::string& groupId,
                                  const std::string& ref, AskDescriptor& ask) const
        {
            const GroupInBox* found = engine_->groupsById_.get(groupId);
            const std::string groupName = found ? EffectiveGameId(*found->group) : groupId;
            const std::string where = "hand " + EffectiveGameId(hand) + ", tag group " + groupName;
            std::string scope, name;
            if (!ParseHoleRef(ref, scope, name))
            {
                diagnose(where, "\"" + ref + "\" is not a @hand, @world or @story property reference");
                return;
            }
            if (!found)
            {
                diagnose(where, "\"" + ref + "\" fills a tag group that is not in this box");
                return;
            }
            std::optional<StoryletValue> value;
            if (scope == "hand")
            {
                // The merged view: the flow's own bag first, the shared bag
                // behind it. Names are disjoint, so "first" is routing.
                const PropertyBag* own = bagOf(stores_.hand, hand.id);
                const PropertyBag* shared = bagOf(engine_->shared_.hand, hand.id);
                if (own) value = own->get(name);
                if (!value.has_value() && shared) value = shared->get(name);
            }
            else
            {
                // ANY failure reads as undeclared, as JS's bare catch does: a
                // host @world resolver that throws is the game's error, and it
                // must surface as this diagnostic rather than escape the deal.
                try { value = getProperty(scope + "." + name); }
                catch (...) { value.reset(); }
            }
            if (!value.has_value())
            {
                diagnose(where, "\"" + ref + "\" names a property that is not declared");
                return;
            }
            std::string wanted;
            const Tag* tag = tagForValue(*found->group, *value, wanted);
            if (!tag)
            {
                diagnose(where, ref + " is \"" + wanted + "\", which is not one of the tags of \"" + groupName + "\"");
                return;
            }
            ask.boundTags.set(groupId, tag->id);
            ask.askNames.set(groupName, EffectiveGameId(*tag));
        }

        /** Bind every state-bound group in the box from the property it names.
         *  Runs after the hand's own bindings and never overwrites one: an
         *  explicit binding beats a default. A value naming no tag leaves the
         *  group UNBOUND (a wildcard) with a diagnostic, because a silently
         *  empty hand reads as content that does not exist. */
        void bindStateGroups(const Box& box, AskDescriptor& ask) const
        {
            // The box's own groups and, when it is on the project map, the
            // map's group: a boundBy there binds in every opted-in box.
            for (const TagGroup* groupPtr : GroupsOfBox(*engine_->bundle_, box))
            {
                const TagGroup& group = *groupPtr;
                if (group.boundBy.empty() || ask.boundTags.get(group.id)) continue;
                const std::string& ref = group.boundBy;
                std::string scope, name;
                const size_t dot = ref.find('.');
                if (ref.size() > 1 && ref[0] == '@' && dot != std::string::npos)
                {
                    scope = ref.substr(1, dot - 1);
                    name = ref.substr(dot + 1);
                }
                // The NAME is checked too, not just the scope word, as every
                // runtime applies ^@(world|story)\.([a-z][a-z0-9_-]*)$, so
                // `@story.Act` is refused everywhere alike. Spelled out rather
                // than <regex>, which the std core deliberately avoids.
                auto nameOk = [](const std::string& n) {
                    if (n.empty() || n[0] < 'a' || n[0] > 'z') return false;
                    for (char c : n)
                    {
                        const bool ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
                        if (!ok) return false;
                    }
                    return true;
                };
                if ((scope != "world" && scope != "story") || !nameOk(name))
                {
                    diagnose("tag group " + EffectiveGameId(group),
                        "boundBy \"" + ref + "\" is not a @world or @story property reference");
                    continue;
                }
                StoryletValue value;
                // ANY failure, a throwing host @world resolver included, as
                // JS's bare catch: see fillHoleFromProperty.
                try { value = getProperty(scope + "." + name); }
                catch (...)
                {
                    diagnose("tag group " + EffectiveGameId(group),
                        "boundBy \"" + ref + "\" names a property that is not declared");
                    continue;
                }
                std::string wanted;
                const Tag* tag = tagForValue(group, value, wanted);
                if (!tag)
                {
                    diagnose("tag group " + EffectiveGameId(group),
                        ref + " is \"" + wanted + "\", which is not one of its tags");
                    continue;
                }
                ask.boundTags.set(group.id, tag->id);
                ask.askNames.set(EffectiveGameId(group), EffectiveGameId(*tag));
            }
        }

        /** The tag a property value names in a group, by gameId, for a filled
         *  hole and a boundBy alike; null when it names none. `outWanted` is the
         *  value as text, which the diagnostic for a miss quotes: JS String(),
         *  so 2 is "2" and ["act1"] is "act1", never JSON's quoted forms. */
        static const Tag* tagForValue(const TagGroup& group, const StoryletValue& value, std::string& outWanted)
        {
            outWanted = value.toDisplayString();
            for (const auto& t : group.tags)
            {
                if (EffectiveGameId(t) == outWanted) return &t;
            }
            return nullptr;
        }

        /** A trace diagnostic, when anyone is listening. */
        void diagnose(const std::string& where, const std::string& message) const
        {
            if (!tracing()) return;
            TraceEvent evt;
            evt.kind = TraceEvent::Kind::Diagnostic;
            evt.where = where;
            evt.message = message;
            const_cast<Flow*>(this)->emit(std::move(evt));
        }

        // --- @hand composition -------------------------------------------------------------

        HandEnv buildHandEnv(const AskDescriptor& ask) const
        {
            HandEnv env;
            env.boundTags = ask.boundTags;

            // 1. Tag properties of every bound tag (home binds a hand, not a
            //    tag), the MERGED view: shared under the flow's own, names
            //    disjoint, so order is routing, not shadowing.
            for (const auto& pair : ask.boundTags)
            {
                if (pair.first == PLACE_GROUP) continue;
                const PropertyBag* sides[2] = {
                    bagOf(engine_->shared_.value, pair.second), bagOf(stores_.value, pair.second) };
                for (const PropertyBag* side : sides)
                {
                    if (!side) continue;
                    for (const auto& prop : side->values())
                    {
                        env.bag.set(prop.first, prop.second);
                        HandSource source;
                        source.kind = HandSource::Kind::Value;
                        source.id = pair.second;
                        env.sources[prop.first] = std::move(source);
                    }
                }
            }
            // 2. Hand properties, when the ask is a deal.
            if (ask.hand)
            {
                const PropertyBag* sides[2] = {
                    bagOf(engine_->shared_.hand, ask.hand->id), bagOf(stores_.hand, ask.hand->id) };
                for (const PropertyBag* side : sides)
                {
                    if (!side) continue;
                    for (const auto& prop : side->values())
                    {
                        env.bag.set(prop.first, prop.second);
                        HandSource source;
                        source.kind = HandSource::Kind::Hand;
                        source.id = ask.hand->id;
                        env.sources[prop.first] = std::move(source);
                    }
                }
            }
            // 3. Chosen tags / criteria, by group name (the tag's gameId as value).
            for (const auto& pair : ask.askNames)
            {
                env.bag.set(pair.first, StoryletValue::Str(pair.second));
                HandSource source;
                source.kind = HandSource::Kind::Criteria;
                env.sources[pair.first] = std::move(source);
            }
            return env;
        }

        // --- the ask --------------------------------------------------------------------

        /** The claims ledger, derived from the board: card id -> holding hands. */
        std::unordered_map<std::string, int> claims() const
        {
            std::unordered_map<std::string, int> counts;
            for (const auto& pair : boardContents_)
            {
                for (const auto& id : pair.second) ++counts[id];
            }
            return counts;
        }

    public:
        /** Every card id on THIS flow's board, one entry per holding hand. The
         *  engine sums these across live flows for the shared ledger. */
        std::vector<std::string> heldCardIds() const
        {
            std::vector<std::string> out;
            for (const auto& pair : boardContents_)
            {
                for (const auto& id : pair.second) out.push_back(id);
            }
            return out;
        }

    private:
        /** One card's verdict on the trace, when there is one. Identity on the
         *  trace is by gameId, so this takes the CARD rather than an id. */
        static void noteVerdict(std::vector<TraceCard>* trace, const Card& card, TraceVerdict v)
        {
            if (!trace) return;
            TraceCard tc;
            tc.id = EffectiveGameId(card);
            tc.verdict = v;
            trace->push_back(std::move(tc));
        }

        /** Each deck's gate for one ask, evaluated once, in deck order, with
         *  the context it was evaluated in. ONE context per deck, not per card,
         *  and the gate's context is the cards' too: box, deck and @hand don't
         *  vary across either, and a condition only reads. */
        struct DeckGates
        {
            std::vector<EvalContext> ctxs;
            std::vector<char> ok;
            size_t cardCount = 0;
        };

        DeckGates deckGates(const Box& box, const HandEnv& handEnv)
        {
            DeckGates gates;
            gates.ctxs.reserve(box.decks.size());
            gates.ok.reserve(box.decks.size());
            for (const auto& deck : box.decks)
            {
                gates.ctxs.push_back(evalCtx(box, &deck, handEnv));
                gates.ok.push_back(passes(deck.condition, gates.ctxs.back(), [&] { return "deck " + deck.gameId; }) ? 1 : 0);
                gates.cardCount += deck.cards.size();
            }
            return gates;
        }

        /** Does the ask's hand condition pass? It's the same for every card,
         *  so it's evaluated once. A peek has none. */
        bool handConditionPasses(const AskDescriptor& ask, const HandEnv& handEnv)
        {
            EvalContext ctx = evalCtx(*ask.box, nullptr, handEnv);
            return passes(ask.condition, ctx,
                [&] { return "hand " + (ask.hand ? EffectiveGameId(*ask.hand) : std::string()); });
        }

        /** The first availability check a card fails, or nullopt when it
         *  passes them all: its deck's gate, taken out of the world by a
         *  shared one-shot, this flow's cooldown, the ask's tags, then its own
         *  condition. Taken comes before the cooldown because "cooldown" would
         *  point the reader at a turn counter that has nothing to do with it.
         *  Claims come after, and are the caller's: a deal and a peek count
         *  them differently, and a held card's re-check doesn't. */
        std::optional<TraceVerdict> unavailable(const Card& card, bool shared, bool gateOk, double turn,
            const OrderedMap<std::string, std::string>& boundTags, EvalContext& ctx)
        {
            if (!gateOk) return TraceVerdict::DeckGate;
            if (shared && engine_->isTaken(card.id)) return TraceVerdict::Taken;
            if (cooldowns_.getOr(card.id, 0) > turn) return TraceVerdict::Cooldown;
            if (!detail::TagsMatch(card, boundTags, engine_->requiredGroups_)) return TraceVerdict::Tags;
            // The label is built only when an evaluation THROWS: each build is a
            // string concatenation, a heap allocation per card on the path that
            // matters.
            if (card.condition && !passes(card.condition, ctx, [&] { return "card " + card.gameId; }))
            {
                return TraceVerdict::Condition;
            }
            return std::nullopt;
        }

        /** A card's priority, or nullopt when it ranks nowhere: an expression
         *  that doesn't give a number, gives NaN (overflow, Inf - Inf, a host
         *  value), or throws. Only a throw is a diagnostic, since nothing else
         *  went wrong in the expression itself. */
        std::optional<double> priorityOf(const Card& card, EvalContext& ctx)
        {
            if (!card.priorityExpr) return card.priorityNumber.has_value() ? *card.priorityNumber : 0;
            try
            {
                StoryletValue v = eval(card.priorityExpr, ctx);
                if (!v.isNumber() || std::isnan(v.asNumber())) return std::nullopt;
                return v.asNumber();
            }
            catch (const std::exception& e)
            {
                if (tracing())
                {
                    TraceEvent evt;
                    evt.kind = TraceEvent::Kind::Diagnostic;
                    evt.where = "card " + card.gameId + " priority";
                    evt.message = e.what();
                    emit(std::move(evt));
                }
                return std::nullopt;
            }
        }

        /** How specific a card's condition is, as far as it matched, when the
         *  box ranks by specificity; 0 otherwise. A part that throws counts as
         *  unmatched, silently: the condition as a whole already passed. */
        static double specificityOf(const Box& box, const Card& card, EvalContext& ctx)
        {
            if (!box.ranking.specificity || !card.condition) return 0;
            return MatchedSpecificity(card.condition->ast, [&ctx](const AstPtr& n)
            {
                try
                {
                    return detail::ConditionPasses(Evaluate(n, ctx, StoryletsDialect()));
                }
                catch (const std::exception&)
                {
                    return false;
                }
            });
        }

        /** Every card in the box that's available to the ask, with its rank,
         *  in deck then card order. `claimed` is the claims check, last. */
        std::vector<detail::ScoredCard> scoreCards(const Box& box, const HandEnv& handEnv, DeckGates& gates,
            const std::function<std::optional<TraceVerdict>(const Card&, bool)>& claimed,
            std::vector<TraceCard>* trace)
        {
            const double boxTurn = turnCounts_.getOr(box.id, 0);
            std::vector<detail::ScoredCard> scored;
            scored.reserve(gates.cardCount);
            if (trace) trace->reserve(trace->size() + gates.cardCount);
            for (size_t d = 0; d < box.decks.size(); ++d)
            {
                const Deck& deck = box.decks[d];
                EvalContext& ctx = gates.ctxs[d];
                const bool deckShared = deck.shared.has_value() ? *deck.shared : false;
                for (const auto& card : deck.cards)
                {
                    const bool shared = detail::CardIsShared(card, deckShared);
                    std::optional<TraceVerdict> refused = unavailable(card, shared, gates.ok[d] != 0, boxTurn,
                        handEnv.boundTags, ctx);
                    if (!refused.has_value()) refused = claimed(card, shared);
                    if (refused.has_value())
                    {
                        noteVerdict(trace, card, *refused);
                        continue;
                    }
                    const std::optional<double> priority = priorityOf(card, ctx);
                    if (!priority.has_value())
                    {
                        noteVerdict(trace, card, TraceVerdict::Priority);
                        continue;
                    }
                    detail::ScoredCard s;
                    s.entry = CardEntry{&card, &deck, &box};
                    s.priority = *priority;
                    s.spec = specificityOf(box, card, ctx);
                    scored.push_back(std::move(s));
                }
            }
            return scored;
        }

        /** Run one ask: the hand's condition, the deck gates, every card's
         *  availability and rank, then the ranking. `claimed` is the claims
         *  check per card. `trace` (when there's a subscriber) collects each
         *  card's verdict. `held` is what the hand being dealt holds (card id ->
         *  copies): those cards win ties, so a re-ranking deal never swaps one
         *  for an equal. */
        RunAskResult runAsk(
            const AskDescriptor& ask,
            const std::function<std::optional<TraceVerdict>(const Card&, bool)>& claimed,
            std::vector<TraceCard>* trace,
            const std::unordered_map<std::string, int>* held = nullptr)
        {
            const Box& box = *ask.box;
            RunAskResult result;
            result.handEnv = buildHandEnv(ask);
            const HandEnv& handEnv = result.handEnv;
            if (!handConditionPasses(ask, handEnv)) return result;
            DeckGates gates = deckGates(box, handEnv);
            std::vector<detail::ScoredCard> scored = scoreCards(box, handEnv, gates, claimed, trace);
            detail::RankScored(scored, held, prng_);
            if (trace)
            {
                for (const auto& s : scored)
                {
                    TraceCard tc;
                    tc.id = EffectiveGameId(*s.entry.card);
                    tc.verdict = TraceVerdict::Dealt;
                    tc.priority = s.priority;
                    tc.specificity = s.spec;
                    trace->push_back(std::move(tc));
                }
            }
            result.ordered.reserve(scored.size());
            for (const auto& s : scored) result.ordered.push_back(s.entry);
            return result;
        }

        static DealtCard view(const CardEntry& entry)
        {
            const Card& card = *entry.card;
            DealtCard v;
            v.id = card.id;
            v.gameId = EffectiveGameId(card);
            v.title = card.title;
            v.purpose = card.purpose;
            v.fields = card.fields;   // the game's own copy
            v.extensions = card.extensions;   // read-only by contract (DealtCard::extensions)
            return v;
        }

        double handCapacity(const Hand& hand) const
        {
            if (hand.slots.has_value()) return *hand.slots;
            std::optional<double> declared;
            if (!hand.templateId.empty())
            {
                const HandTemplate* const* t = engine_->templatesById_.get(hand.templateId);
                if (t) declared = (*t)->slots;
            }
            else if (hand.rule)
            {
                declared = hand.rule->slots;
            }
            return !declared.has_value() || std::isinf(*declared)
                ? std::numeric_limits<double>::infinity()
                : *declared;
        }

        const HandInBox& resolveHand(const std::string& handRef) const
        {
            const HandInBox* found = engine_->handsByGameId_.get(handRef);
            if (!found) found = engine_->handsById_.get(handRef);
            if (!found) throw StoryletError("unknown hand \"" + handRef + "\"");
            return *found;
        }

        /** Resolve a played/inspected card within a hand on the board. */
        ResolvedDealt resolveDealt(const std::string& cardId, const std::string& handRef) const
        {
            const CardEntry* entry = engine_->cardsById_.get(cardId);
            if (!entry) entry = engine_->cardsByGameId_.get(cardId);
            if (!entry) throw StoryletError("unknown card \"" + cardId + "\"");
            const HandInBox& found = resolveHand(handRef);
            const std::vector<std::string>* contents = boardContents_.get(found.hand->id);
            if (!contents || std::find(contents->begin(), contents->end(), entry->card->id) == contents->end())
            {
                throw StoryletError("card \"" + EffectiveGameId(*entry->card)
                    + "\" is not dealt to hand \"" + EffectiveGameId(*found.hand) + "\"");
            }
            ResolvedDealt resolved;
            resolved.entry = *entry;
            resolved.ask = askForHand(*found.hand, *found.box);
            return resolved;
        }

        /** One owned property's address, owner segment and all. */
        std::string address(const std::string& kind, const std::string& id) const
        {
            return engine_->addressOf(kind, id);
        }

        /** The internal id an owned-scope address names, diagnosing the old
         *  internal-id form on the way past. Throws for an owner segment
         *  that names nothing at all, and for a short-form value segment that
         *  names a tag in more than one box. */
        std::string ownerId(const std::string& kind, const std::string& segment,
            const std::string& name) const
        {
            bool legacy = false;
            const std::string id = engine_->ownerOrThrow(kind, segment, name, legacy);
            if (legacy) diagnose("property address", engine_->legacyAddressMessage(kind, segment, name));
            return id;
        }

        /** Find the bag that declares one change's name: the flow's bag when
         *  the property is per-flow, the shared bag when it is shared. Writes
         *  nothing; throws when no bag declares the name or its declaration is
         *  `writable: false`, the kernel's refusal asked BEFORE any write lands
         *  rather than met half way through a play. */
        detail::WritePlan planBag(const std::string& target, const std::string& kind, const std::string& ownerId,
            const std::string& name, const std::string& path)
        {
            PropertyBag* own = kind == "story" ? stores_.story.get()
                : const_cast<PropertyBag*>(bagOf(detail::KindOf(stores_, kind), ownerId));
            PropertyBag* shared = kind == "story" ? engine_->shared_.story.get()
                : const_cast<PropertyBag*>(bagOf(detail::KindOf(engine_->shared_, kind), ownerId));
            PropertyBag* bag = own && own->get(name).has_value() ? own
                : shared && shared->get(name).has_value() ? shared
                : nullptr;
            if (!bag) throw StoryletError("no property at \"" + path + "\"");
            for (const auto& d : bag->declarations())
            {
                if (d.name == name && d.writable.has_value() && !*d.writable)
                {
                    throw StoryletError("'" + name + "' is read-only");
                }
            }
            detail::WritePlan plan;
            plan.kind = detail::WritePlan::Kind::Bag;
            plan.target = target;
            plan.path = path;
            plan.name = name;
            plan.bag = bag;
            return plan;
        }

        /** Resolve and check one change target, writing nothing: every refusal
         *  a write can meet that the engine can know in advance is met HERE, so
         *  a play checks all its targets before any write lands. */
        detail::WritePlan planWrite(const std::string& target, const CardEntry& entry, const HandEnv& handEnv)
        {
            std::string scope, name;
            if (!parseChangeTarget(target, scope, name))
            {
                throw StoryletError("bad change target \"" + target + "\"");
            }
            if (engine_->hostScope(scope))
            {
                if (!engine_->hostCanSet(scope))
                {
                    throw StoryletError("@" + scope + "." + name + " cannot be written: the host bound @" + scope + " read-only");
                }
                // The story's own promise, kept HERE and only here, because here
                // is where the story does the writing: asked before the seam, so
                // an outcome never reaches the bag (which would let a host write
                // past it) nor a bound resolver (which cannot tell the two apart).
                if (engine_->hostReadOnly(scope, name))
                {
                    throw StoryletError("'@" + scope + "." + name + "' is read-only (writable: false)");
                }
                detail::WritePlan plan;
                plan.kind = detail::WritePlan::Kind::Host;
                plan.target = target;
                plan.path = scope + "." + name;
                plan.scope = scope;
                plan.name = name;
                plan.bound = engine_->boundHosts_.count(scope) > 0;
                return plan;
            }
            if (scope == "story") return planBag(target, "story", std::string(), name, "story." + name);
            if (scope == "box") return planBag(target, "box", entry.box->id, name, address("box", entry.box->id) + "." + name);
            if (scope == "deck") return planBag(target, "deck", entry.deck->id, name, address("deck", entry.deck->id) + "." + name);
            if (scope == "hand")
            {
                // Write-back routing: the composed name remembers its source
                // store; writes to criteria and chosen-tag names are errors.
                auto source = handEnv.sources.find(name);
                if (source == handEnv.sources.end())
                {
                    throw StoryletError("@hand." + name + " is not composed in this ask");
                }
                if (source->second.kind == HandSource::Kind::Criteria)
                {
                    throw StoryletError("@hand." + name + " is a chosen tag / criteria name and cannot be written");
                }
                const char* kindName = source->second.kind == HandSource::Kind::Value ? "value" : "hand";
                return planBag(target, kindName, source->second.id, name,
                    address(kindName, source->second.id) + "." + name);
            }
            // Another engine's game-wide scope (`@patter.x`): the family's shared
            // vocabulary lets a card write it, and the registry keeps that
            // engine's rules, met as the write lands (a read-only property is
            // refused there, the kernel's RegistryError rethrown as
            // StoryletError, and the play puts back what had landed).
            if (engine_->registry_->has(scope))
            {
                detail::WritePlan plan;
                plan.kind = detail::WritePlan::Kind::Scope;
                plan.target = target;
                plan.path = scope + "." + name;
                plan.scope = scope;
                plan.name = name;
                return plan;
            }
            const std::vector<std::string>& external = engine_->bundle_->externalScopes;
            if (std::find(external.begin(), external.end(), scope) != external.end())
            {
                throw StoryletError("@" + scope + "." + name + " cannot be written: no engine on this registry registered @" + scope);
            }
            throw StoryletError("bad change target scope \"@" + scope + "\"");
        }

        /** ^@([a-z][a-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_-]*)$ without a regex engine. */
        static bool parseChangeTarget(const std::string& target, std::string& scope, std::string& name)
        {
            if (target.size() < 4 || target[0] != '@') return false;
            size_t dot = target.find('.');
            if (dot == std::string::npos || dot < 2 || dot + 1 >= target.size()) return false;
            scope = target.substr(1, dot - 1);
            if (scope[0] < 'a' || scope[0] > 'z') return false;
            for (char c : scope)
            {
                if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return false;
            }
            name = target.substr(dot + 1);
            auto nameStart = [](char c)
            {
                return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
            };
            auto namePart = [&nameStart](char c)
            {
                return nameStart(c) || (c >= '0' && c <= '9') || c == '-';
            };
            if (!nameStart(name[0])) return false;
            for (size_t i = 1; i < name.size(); ++i)
            {
                if (!namePart(name[i])) return false;
            }
            return true;
        }

        static void loadKind(
            OrderedMap<std::string, std::shared_ptr<PropertyBag>>& stores,
            const OrderedMap<std::string, OrderedMap<std::string, StoryletValue>>& saved)
        {
            for (const auto& pair : saved)
            {
                const std::shared_ptr<PropertyBag>* bag = stores.get(pair.first);
                if (bag) (*bag)->load(pair.second);
            }
        }

        // --- state ------------------------------------------------------------------

        void assertOpen() const
        {
            if (closed_) throw StoryletError("flow \"" + id_ + "\" is closed");
        }

        Engine* engine_ = nullptr;
        std::string id_;
        bool closed_ = false;

        Mulberry32 prng_;
        /** Per-box turn counters, keyed by box id, PER FLOW. */
        OrderedMap<std::string, double> turnCounts_;
        OrderedMap<std::string, double> cooldowns_;
        /** The board: hand contents (card ids, dealt order), keyed by hand id. */
        OrderedMap<std::string, std::vector<std::string>> boardContents_;
        std::vector<PlayRecord> playLog_;
        /** What conditions read of the play log: counts and last plays, kept in
         *  step with playLog_ and rebuilt where the log is replaced. Not saved:
         *  the log is the record, this is derived. */
        detail::PlayHistory history_;

        /** The per-flow property partitions (the not-shared halves), each bag
         *  that declares something registered under this flow's keys. */
        detail::Partition stores_;
        std::vector<std::string> registered_;

        std::vector<TraceHandler> traceHandlers_;
        detail::TraceIdentities traceIdentities_;
        uint64_t nextTraceId_ = 1;
        std::vector<LogEntry> logEntries_;
        int64_t logSeq_ = 0;

        /** Box id -> that box's host (see makeHost); history and PRNG are
         *  this flow's. */
        OrderedMap<std::string, StoryletsHost> hostsByBox_;

        friend class Engine;

    public:
        // --- state access (host surface + test tooling) ---------------------------

        /** Every box, bundle order: identity + THIS flow's clock (parity
         *  member). */
        std::vector<BoxView> listBoxes() const
        {
            assertOpen();
            std::vector<BoxView> boxes;
            for (const auto& box : engine_->bundle_->boxes)
            {
                BoxView v;
                v.id = box.id;
                v.gameId = EffectiveGameId(box);
                v.title = box.title;
                v.turn = turnCounts_.getOr(box.id, 0);
                v.extensions = box.extensions;   // read-only, as a dealt card's
                boxes.push_back(std::move(v));
            }
            return boxes;
        }

        /** THIS flow's kernel bags with their store path prefixes (the state
         *  logger's mount surface; parity member). The shared bags are the
         *  engine's listBags; flows are rebuilt by loadGame, so consumers
         *  re-enumerate after a load. */
        std::vector<BagMount> listBags() const
        {
            assertOpen();
            std::vector<BagMount> mounts;
            mounts.push_back({"story", stores_.story});
            for (const auto& pair : stores_.box) mounts.push_back({address("box", pair.first), pair.second});
            for (const auto& pair : stores_.deck) mounts.push_back({address("deck", pair.first), pair.second});
            for (const auto& pair : stores_.hand) mounts.push_back({address("hand", pair.first), pair.second});
            for (const auto& pair : stores_.value) mounts.push_back({address("value", pair.first), pair.second});
            return mounts;
        }

        /** The flow's FULL merged view as examiner rows: the host scopes read
         *  through the engine's resolvers, then per scope the shared values and
         *  this flow's own. Bundle order. */
        std::vector<PropertyRow> listProperties() const
        {
            assertOpen();
            std::vector<PropertyRow> rows;
            engine_->addHostRows(rows);
            // No path prefix passed in: the bag composes the address from its
            // own pathPrefix, so the row arrives complete.
            auto add = [&rows](const PropertyBag* bag)
            {
                if (!bag) return;
                for (const auto& row : bag->rows()) rows.push_back(row);
            };
            add(engine_->shared_.story.get());
            add(stores_.story.get());
            auto addKind = [&](
                const OrderedMap<std::string, std::shared_ptr<PropertyBag>>& shared,
                const OrderedMap<std::string, std::shared_ptr<PropertyBag>>& own)
            {
                std::vector<std::string> ids = shared.keys();
                for (const auto& id : own.keys())
                {
                    if (std::find(ids.begin(), ids.end(), id) == ids.end()) ids.push_back(id);
                }
                for (const auto& id : ids)
                {
                    add(bagOf(shared, id));
                    add(bagOf(own, id));
                }
            };
            addKind(engine_->shared_.box, stores_.box);
            addKind(engine_->shared_.deck, stores_.deck);
            addKind(engine_->shared_.hand, stores_.hand);
            addKind(engine_->shared_.value, stores_.value);
            return rows;
        }

        /** Read by path: "world.x", "story.gold", "value.docks.danger",
         *  "box.village.heat", "deck.wares.n", "hand.the-elder.zone": the
         *  flow's merged view, routed by the declaration's sharing.
         *
         *  The owner segment is the entity's GAMEID, the name it is called by
         *  everywhere else. Its internal id is accepted for this release
         *  and earns a diagnostic naming the address to move to; the next
         *  lockstep release refuses it. */
        StoryletValue getProperty(const std::string& path) const
        {
            assertOpen();
            std::vector<std::string> parts = detail::SplitPath(path);
            std::optional<StoryletValue> value;
            if (parts.size() == 2 && engine_->hostScope(parts[0]))
            {
                value = engine_->hostGet(parts[0], parts[1]);
            }
            else if (parts.size() == 2 && parts[0] != "story" && engine_->registry_->has(parts[0]))
            {
                // Another engine's game-wide scope (`patter.gold`): every engine
                // reads every scope.
                value = engine_->registry_->get(parts[0], parts[1]);
            }
            else if (parts.size() == 2 && parts[0] == "story")
            {
                value = stores_.story->get(parts[1]);
                if (!value.has_value()) value = engine_->shared_.story->get(parts[1]);
            }
            else if (parts.size() == 3 && detail::IsOwnedScope(parts[0]))
            {
                const std::string id = ownerId(parts[0], parts[1], parts[2]);
                const PropertyBag* own = bagOf(detail::KindOf(stores_, parts[0]), id);
                const PropertyBag* shared = bagOf(detail::KindOf(engine_->shared_, parts[0]), id);
                if (!own && !shared) throw StoryletError("no " + parts[0] + " store \"" + parts[1] + "\"");
                if (own) value = own->get(parts[2]);
                if (!value.has_value() && shared) value = shared->get(parts[2]);
            }
            else
            {
                throw StoryletError("bad property path \"" + path + "\"");
            }
            if (!value.has_value()) throw StoryletError("no property at \"" + path + "\"");
            return *value;
        }

        void setProperty(const std::string& path, const StoryletValue& value)
        {
            assertOpen();
            std::vector<std::string> parts = detail::SplitPath(path);
            if (parts.size() == 2 && engine_->hostScope(parts[0]))
            {
                engine_->checkHostWrite(parts, path, value, std::string());
                if (!engine_->hostCanSet(parts[0]))
                {
                    throw StoryletError("@" + parts[0] + " is read-only here: the host bound no write");
                }
                engine_->hostSet(parts[0], parts[1], value, /*host=*/true);
                return;
            }
            if (parts.size() == 2 && parts[0] != "story" && engine_->registry_->has(parts[0]))
            {
                // Another engine's game-wide scope, written as the host. A refusal (a scope
                // lent with no setter) is the kernel's RegistryError, rethrown as StoryletError.
                kernelCall([&] { engine_->registry_->set(parts[0], parts[1], value, /*host=*/true); });
                return;
            }
            PropertyBag* own = nullptr;
            PropertyBag* shared = nullptr;
            std::string name;
            std::string id;
            if (parts.size() == 2 && parts[0] == "story")
            {
                own = stores_.story.get();
                shared = engine_->shared_.story.get();
                name = parts[1];
            }
            else if (parts.size() == 3 && detail::IsOwnedScope(parts[0]))
            {
                id = ownerId(parts[0], parts[1], parts[2]);
                own = const_cast<PropertyBag*>(bagOf(detail::KindOf(stores_, parts[0]), id));
                shared = const_cast<PropertyBag*>(bagOf(detail::KindOf(engine_->shared_, parts[0]), id));
                if (!own && !shared) throw StoryletError("no " + parts[0] + " store \"" + parts[1] + "\"");
                name = parts[2];
            }
            else
            {
                throw StoryletError("bad property path \"" + path + "\"");
            }
            PropertyBag* bag = own && own->get(name).has_value() ? own
                : shared && shared->get(name).has_value() ? shared
                : nullptr;
            if (!bag) throw StoryletError("no property at \"" + path + "\"");
            engine_->checkHostWrite(parts, path, value, id);
            // A HOST write: silent under the firing rule (no subscriber feedback
            // loop), visible to the audit hook, and flagged host so a
            // `writable: false` does not refuse the game its own value.
            bag->set(name, value, /*silent=*/true, "host setProperty", /*host=*/true);
        }

        // --- persistence -----------------------------------------------------------------

        /** This flow's DURABLE HALF, the player's pocket: every
         *  per-flow `durable` property's value by its address, and every
         *  per-flow durable one-shot this flow has spent, by card gameId. A
         *  later run opens the player's flow with it, through openFlow's
         *  `durable`; the shared half is Engine::saveDurable. A copy:
         *  StoryletValue is a value type. */
        DurableSave saveDurable() const
        {
            assertOpen();
            DurableSave pocket;
            pocket.content = engine_->bundle_->content;
            pocket.values = detail::DurableValues(stores_, engine_->durable_.flow);
            for (const CardEntry& entry : engine_->durable_.flowCards)
            {
                const double* cooldown = cooldowns_.get(entry.card->id);
                if (cooldown && *cooldown == MAX_SAFE_INTEGER) pocket.spent.push_back(EffectiveGameId(*entry.card));
            }
            std::sort(pocket.spent.begin(), pocket.spent.end());
            return pocket;
        }

    private:
        /** Internal: write a planned pocket into this freshly opened flow
         *  (openFlow's `durable`, which has already checked and planned it). Its
         *  bags hold their defaults, so only what the plan carries is written. */
        void writeDurable(const detail::DurablePlan& plan)
        {
            const std::vector<detail::DurableProp>& props = engine_->durable_.flow;
            for (const auto& pair : plan.values)
            {
                const detail::DurableProp& prop = props[pair.first];
                detail::PutDurable(detail::DurableBag(stores_, prop), prop.decl.name, pair.second);
            }
            for (const std::string& cardId : plan.cards) cooldowns_.set(cardId, MAX_SAFE_INTEGER);
        }

        /** Internal: this flow's blob, inside the engine's envelope without its
         *  properties (the registry has them), or parked whole by saveFlow
         *  (StoryletValue is a value type, so a container-deep copy is the TS
         *  structuredClone). Engine-side plumbing; a host parks a flow with
         *  Engine::saveFlow. Keyed by Game ID (save version 3; see
         *  Engine::savedCard): the turns by box, the cooldowns by card, the
         *  board by hand with its cards, in the order the flow holds them, each
         *  map in JS object order, as the reference's bytes are. */
        FlowSave snapshot(bool withProps) const
        {
            FlowSave save;
            save.prng = prng_.state();
            if (withProps)
            {
                PropsPartition props;
                props.story = stores_.story->save();
                for (const auto& pair : stores_.box) props.box.set(pair.first, pair.second->save());
                for (const auto& pair : stores_.deck) props.deck.set(pair.first, pair.second->save());
                for (const auto& pair : stores_.hand) props.hand.set(pair.first, pair.second->save());
                for (const auto& pair : stores_.value) props.value.set(pair.first, pair.second->save());
                save.props = std::move(props);
            }
            for (const auto& pair : turnCounts_) save.turns.set(engine_->boxKey(pair.first), pair.second);
            save.turns = detail::InJsOrder(std::move(save.turns));
            // The reference's cooldowns are an object already, so it walks
            // them in JS order before it re-keys them.
            for (const auto& id : detail::JsKeyOrder(cooldowns_.keys()))
            {
                save.cooldowns.set(engine_->cardKey(id), *cooldowns_.get(id));
            }
            save.cooldowns = detail::InJsOrder(std::move(save.cooldowns));
            for (const auto& pair : boardContents_)
            {
                std::vector<std::string> cards;
                cards.reserve(pair.second.size());
                for (const auto& id : pair.second) cards.push_back(engine_->cardKey(id));
                save.board.set(engine_->handKey(pair.first), std::move(cards));
            }
            save.board = detail::InJsOrder(std::move(save.board));
            save.playLog = playLog_;
            return save;
        }

        /** Internal: restore a freshly opened flow from its blob (loadGame, and
         *  openFlow's `restore`, both of which clean the blob first). Orphaned
         *  keys (deleted entities) drop; new declarations keep defaults.
         *  Engine-side plumbing that skips the checks a restore through openFlow
         *  makes, which is why a host resumes a flow through openFlow and never
         *  through this. */
        void restore(const FlowSave& saved)
        {
            if (saved.props.has_value())
            {
                stores_.story->load(saved.props->story);
                loadKind(stores_.box, saved.props->box);
                loadKind(stores_.deck, saved.props->deck);
                loadKind(stores_.hand, saved.props->hand);
                loadKind(stores_.value, saved.props->value);
            }
            turnCounts_.clear();
            for (const auto& box : engine_->bundle_->boxes) turnCounts_.set(box.id, 0);
            for (const auto& pair : saved.turns)
            {
                if (turnCounts_.contains(pair.first)) turnCounts_.set(pair.first, pair.second);
            }
            prng_.setState(saved.prng);
            cooldowns_.clear();
            for (const auto& pair : saved.cooldowns) cooldowns_.set(pair.first, pair.second);
            playLog_ = saved.playLog;
            history_.rebuild(playLog_);
            boardContents_.clear();
            for (const auto& pair : saved.board)
            {
                if (!engine_->handsById_.contains(pair.first)) continue;
                std::vector<std::string> ids;
                for (const auto& id : pair.second)
                {
                    if (engine_->cardsById_.contains(id)) ids.push_back(id);
                }
                boardContents_.set(pair.first, std::move(ids));
            }
            for (const auto& handId : engine_->handsById_.keys())
            {
                if (!boardContents_.contains(handId)) boardContents_.set(handId, {});
            }
        }

        /** Drop the cards a hand holds that are no longer available to it, as
         *  a deal does before it fills, and say which went and why (card
         *  gameId, reason): the deal's first pass, and the load's check of
         *  what it put back (dropUnqualified). */
        std::vector<std::pair<std::string, std::string>> evictUnavailable(const Hand& hand, const Box& box)
        {
            AskDescriptor ask = askForHand(hand, box);
            HandEnv handEnv = buildHandEnv(ask);
            EvalContext condCtx = evalCtx(box, nullptr, handEnv);
            bool conditionOk = passes(ask.condition, condCtx, [&] { return "hand " + EffectiveGameId(hand); });
            // ONE context per deck, built for its gate and reused for every
            // card condition in it, as runAsk does. Keyed by deck id: a held
            // card whose deck is in another box is refused before either is
            // looked up.
            std::unordered_map<std::string, bool> gateOk;
            std::unordered_map<std::string, EvalContext> deckCtx;
            for (const auto& deck : box.decks)
            {
                EvalContext& ctx = deckCtx.emplace(deck.id, evalCtx(box, &deck, handEnv)).first->second;
                gateOk[deck.id] = passes(deck.condition, ctx, [&] { return "deck " + deck.gameId; });
            }
            double boxTurn = turnCounts_.getOr(box.id, 0);
            // The card is named by gameId. A card the build no longer has (the
            // "vanished" branch below) has no gameId left, so it's named by the
            // id the board carries, as a load report names it.
            std::vector<std::pair<std::string, std::string>> evicted;
            auto evict = [&](const std::string& cardId, const std::string& reason)
            {
                const CardEntry* known = engine_->cardsById_.get(cardId);
                evicted.emplace_back(known ? EffectiveGameId(*known->card) : cardId, reason);
                return false;
            };
            // A COPY: a condition can emit a diagnostic, and a trace handler
            // re-entering the flow can replace this hand's vector, which a
            // pointer into the board would then read freed.
            const std::vector<std::string> contents = boardContents_.getOr(hand.id, {});
            std::vector<std::string> survivors;
            for (const auto& cardId : contents)
            {
                bool keep = [&]()
                {
                    if (!conditionOk) return evict(cardId, "hand-condition");
                    const CardEntry* entry = engine_->cardsById_.get(cardId);
                    if (!entry) return evict(cardId, "vanished");   // edited content: dropped
                    // Its deck is in ANOTHER box now (a load, resume or hot swap
                    // into an edited build): gone from this hand's box, as a
                    // deleted card is, and asked before the gate, which has no
                    // entry for a deck of another box.
                    if (entry->box->id != box.id) return evict(cardId, "vanished");
                    // The same checks, in the same order, as the fill makes.
                    const bool deckShared = entry->deck->shared.has_value() && *entry->deck->shared;
                    const std::optional<TraceVerdict> refused = unavailable(*entry->card,
                        detail::CardIsShared(*entry->card, deckShared), gateOk[entry->deck->id], boxTurn,
                        handEnv.boundTags, deckCtx.at(entry->deck->id));
                    if (refused.has_value()) return evict(cardId, VerdictWire(*refused));
                    return true;
                }();
                if (keep) survivors.push_back(cardId);
            }
            boardContents_.set(hand.id, std::move(survivors));
            return evicted;
        }

        /** Internal: after a load puts this flow's board back, drop every held
         *  card that no longer qualifies, as a deal would: a save from before a
         *  content edit could put back a card whose condition is now false.
         *  Every hand, in id order, on a copy of the flow's generator, so the
         *  check draws nothing and the next deal is exactly what it would have
         *  been. Each entry is {hand gameId, card gameId, reason}. */
        std::vector<LoadEviction> dropUnqualified()
        {
            struct RestorePrng
            {
                Mulberry32& prng;
                const Mulberry32 saved;
                ~RestorePrng() { prng = saved; }
            } restore{prng_, prng_};
            std::vector<std::string> handIds = engine_->handsById_.keys();
            std::sort(handIds.begin(), handIds.end());
            std::vector<LoadEviction> out;
            for (const auto& handId : handIds)
            {
                const detail::HandInBox& handInBox = *engine_->handsById_.get(handId);
                for (auto& e : evictUnavailable(*handInBox.hand, *handInBox.box))
                {
                    out.push_back(LoadEviction{id_, EffectiveGameId(*handInBox.hand), std::move(e.first), std::move(e.second)});
                }
            }
            return out;
        }
    };
}
