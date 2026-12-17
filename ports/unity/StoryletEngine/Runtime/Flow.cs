// A Flow: one playthrough over an Engine's world. It owns its own random number generator, a clock per box,
// cooldowns, the board (what each hand holds), its play history and its own half of every property, and it
// carries every play verb: deal, peek, play, discard. The Engine owns the bundle, the shared halves and the host
// scopes. A flow is made by Engine.OpenFlow only, and a closed one is inert.
//
// The rest of the class is in Flow.Asks.cs (what an ask binds, and the @hand it composes), Flow.Evaluation.cs
// (evaluation contexts), Flow.Writes.cs (an outcome's writes), Flow.Bags.cs (its property bags and the
// property surface) and Flow.Save.cs (saving and restoring it). The rules a deal follows that need no flow are
// in Dealing.cs.
//
// docs/architecture.md describes how dealing works.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Flow
    {
        internal static string VerdictWire(TraceVerdict v)
        {
            switch (v)
            {
                case TraceVerdict.Dealt: return "dealt";
                case TraceVerdict.Capped: return "capped";
                case TraceVerdict.Cooldown: return "cooldown";
                case TraceVerdict.DeckGate: return "deck-gate";
                case TraceVerdict.Tags: return "tags";
                case TraceVerdict.Condition: return "condition";
                case TraceVerdict.Priority: return "priority";
                case TraceVerdict.ClaimedElsewhere: return "claimed-elsewhere";
                case TraceVerdict.Taken: return "taken";
                default: return "claimed";
            }
        }

        private readonly Engine _engine;
        /// <summary>The flow's name: the address the game opened it under.</summary>
        public readonly string Id;
        private bool _closed;

        private Mulberry32 _prng;
        /// <summary>The ranking's working list, kept so a deal allocates
        /// nothing to order its tie runs.</summary>
        private readonly List<Scored> _runScratch = new List<Scored>();
        /// <summary>Each box's clock on this flow, by box id.</summary>
        private OrderedMap<string, double> _turnCounts = new OrderedMap<string, double>();
        /// <summary>Each resting card's next eligible turn of its box's clock,
        /// by card id. A spent one-shot rests until MAX_SAFE_INTEGER.</summary>
        private OrderedMap<string, double> _cooldowns = new OrderedMap<string, double>();
        /// <summary>The board: each hand's cards (card ids, in dealt order), by hand id.</summary>
        private OrderedMap<string, List<string>> _boardContents = new OrderedMap<string, List<string>>();
        /// <summary>Every play, oldest first: the record a save keeps.</summary>
        private List<PlayRecord> _playLog = new List<PlayRecord>();
        /// <summary>The play log summarised for the history functions.</summary>
        private readonly PlayHistory _history;

        /// <summary>The per-flow property partitions (the not-shared halves),
        /// each bag that declares something registered under this flow's
        /// keys.</summary>
        private Partition _stores;
        private readonly List<string> _registered = new List<string>();
        /// <summary>This flow's bags that declare something, under their
        /// registry keys.</summary>
        private readonly List<KeyValuePair<string, PropertyBag>> _bagKeys = new List<KeyValuePair<string, PropertyBag>>();

        private readonly List<Action<TraceEvent>> _traceHandlers = new List<Action<TraceEvent>>();
        private List<LogEntry> _logEntries = new List<LogEntry>();
        private long _logSeq;

        internal Flow(Engine engine, string id, double seed)
        {
            _engine = engine;
            Id = id;
            _prng = new Mulberry32(seed);
            _history = new PlayHistory(engine._cardsByGameId);
            _stores = engine.BuildPartition(engine._flowDecls);
            // Register the bags: each claims whatever the registry holds for its
            // key (a load); OpenFlow discarded that first for a fresh flow.
            void Put(string key, PropertyBag bag)
            {
                if (bag.Declarations().Count == 0) return; // holds nothing: not registered
                _bagKeys.Add(new KeyValuePair<string, PropertyBag>(key, bag));
            }
            Put(Engine.FlowKey(id, "story"), _stores.Story);
            foreach (var kind in Engine.OwnedScopes)
            {
                foreach (var pair in Engine.KindOf(_stores, kind)) Put(Engine.FlowKey(id, kind, pair.Key), pair.Value);
            }
            MountBags();
            // A bag that claimed values a refitting load parked says what it put back.
            engine.ReportRefits();
            foreach (var box in engine._bundle.Boxes)
            {
                _turnCounts.Set(box.Id, 0);
                foreach (var hand in box.Hands) _boardContents.Set(hand.Id, new List<string>());
            }
        }

        public bool IsClosed => _closed;

        /// <summary>Close this flow: the handle goes inert, every verb throws.</summary>
        public void Close()
        {
            if (_closed) return;
            _engine.DropFlow(Id, this);
            MarkClosed();
        }

        internal void MarkClosed()
        {
            ReleaseBags(false);
            // A closed flow never emits again, so it lets go of its handlers, as
            // every runtime does (in C++ and GDScript a handler holding the flow
            // would otherwise keep it alive).
            _traceHandlers.Clear();
            _closed = true;
        }

        private void AssertOpen()
        {
            if (_closed) throw new StoryletError($"flow \"{Id}\" is closed");
        }

        /// <summary>A box's current turn, on THIS flow's clock.</summary>
        public double Turn(string boxRef)
        {
            AssertOpen();
            var box = ResolveBox(boxRef);
            return _turnCounts.GetOrDefault(box.Id);
        }

        /// <summary>Subscribe to the deal and play trace. Returns the
        /// unsubscribe. With no subscribers the flow does no trace work at all.</summary>
        public Action SubscribeTrace(Action<TraceEvent> handler)
        {
            // Once per handler: the same handler subscribed twice is
            // registered once, as every runtime has it, and either unsubscribe
            // removes it. Emit delivers from a copy, so a subscribe or an
            // unsubscribe inside a handler takes effect from the next event.
            if (!_traceHandlers.Contains(handler)) _traceHandlers.Add(handler);
            return () => _traceHandlers.Remove(handler);
        }

        private bool Tracing => _traceHandlers.Count > 0 || _engine._logCap != null || _engine.EngineTracing;

        private void Emit(TraceEvent evt, double? turn = null)
        {
            if (_engine._logCap != null)
            {
                _logEntries.Add(new LogEntry { Event = evt, Seq = _logSeq++, Turn = turn });
                if (_logEntries.Count > _engine._logCap.Value)
                {
                    _logEntries.RemoveRange(0, _logEntries.Count - _engine._logCap.Value);
                }
            }
            foreach (var handler in _traceHandlers.ToArray()) handler(evt);
            _engine.EmitEngine(Id, evt, turn);
        }

        /// <summary>The flow's retained log (opt in with EngineOptions.Log),
        /// oldest first, capped. It's for games and tools to look back at; it
        /// lasts as long as the flow and isn't saved. The play history a save
        /// keeps is the play log.</summary>
        public IReadOnlyList<LogEntry> Log()
        {
            return _logEntries;
        }

        /// <summary>Empty the retained log; Seq keeps counting, so ordering across
        /// a clear stays meaningful.</summary>
        public void ClearLog()
        {
            _logEntries = new List<LogEntry>();
        }

        // --- the ask ---------------------------------------------------------------

        /// <summary>This flow's claims ledger, worked out from the board: card
        /// id to the number of hands holding it.</summary>
        private Dictionary<string, int> Claims(Dictionary<string, int> counts)
        {
            counts.Clear();
            var hands = _boardContents.Keys;
            for (int h = 0; h < hands.Count; h++)
            {
                foreach (var id in _boardContents.GetOrDefault(hands[h]))
                {
                    counts.TryGetValue(id, out var n);
                    counts[id] = n + 1;
                }
            }
            return counts;
        }

        private static Dictionary<string, int> Cleared(Dictionary<string, int> map)
        {
            map.Clear();
            return map;
        }

        private static OrderedMap<string, string> Cleared(OrderedMap<string, string> map)
        {
            map.Clear();
            return map;
        }

        /// <summary>Every card id on THIS flow's board, one entry per holding
        /// hand. The engine sums these across live flows for the shared
        /// ledger.</summary>
        internal IEnumerable<string> HeldCardIds()
        {
            foreach (var pair in _boardContents)
            {
                foreach (var id in pair.Value) yield return id;
            }
        }

        /// <summary>Run one ask: the hand's condition, each deck's gate, every
        /// card's checks and claims, then the ranking. <paramref name="mine"/>
        /// and <paramref name="world"/> are the claims ledgers.
        /// <paramref name="trace"/>, when something is tracing, collects each
        /// card's verdict. <paramref name="held"/> is what the hand being dealt
        /// holds already: those cards win ties, so a re-ranking deal never
        /// swaps one for an equal, and they claim nothing against it. The
        /// ranking comes back in the scratch's list, which is the caller's
        /// until it releases the scratch.</summary>
        private List<Scored> RunAsk(
            DealScratch scratch,
            AskDescriptor ask,
            Dictionary<string, int> mine,
            Dictionary<string, int> world,
            List<TraceCard> trace,
            Dictionary<string, int> held = null)
        {
            var box = ask.Box;
            var handEnv = BuildHandEnv(ask, scratch);
            var scored = scratch.Scored;
            scored.Clear();
            // The hand's condition doesn't change within the ask, so it's
            // evaluated once.
            if (!Passes(ask.Condition, CachedCtx(scratch, box, null, handEnv).Ctx, "hand", ask.Hand))
            {
                return scored;
            }
            // Each deck's gate, once per ask, in the box's deck order.
            var gateOk = scratch.Gates;
            gateOk.Clear();
            foreach (var deck in box.Decks)
            {
                gateOk.Add(Passes(deck.Condition, CachedCtx(scratch, box, deck, handEnv).Ctx, "deck", deck));
            }
            ScoreCards(scratch, box, handEnv, gateOk, mine, world, held, trace);
            Dealing.RankScored(scored, held, _prng, _runScratch);
            if (trace != null)
            {
                foreach (var s in scored)
                {
                    trace.Add(new TraceCard { Id = Model.EffectiveGameId(s.Card), Verdict = TraceVerdict.Dealt, Priority = s.Priority, Specificity = s.Spec });
                }
            }
            return scored;
        }

        /// <summary>Every card in the box that passes its checks and its
        /// claims, with its priority and specificity, into the scratch's
        /// list. A card that fails one gets that verdict on the trace.</summary>
        private void ScoreCards(
            DealScratch scratch,
            Box box,
            HandEnv handEnv,
            List<bool> gateOk,
            Dictionary<string, int> mine,
            Dictionary<string, int> world,
            Dictionary<string, int> held,
            List<TraceCard> trace)
        {
            var scored = scratch.Scored;
            // The trace names cards by gameId, so this takes the card, never an id.
            void Verdict(Card card, TraceVerdict v)
            {
                trace?.Add(new TraceCard { Id = Model.EffectiveGameId(card), Verdict = v });
            }
            var turn = _turnCounts.GetOrDefault(box.Id);
            for (int d = 0; d < box.Decks.Count; d++)
            {
                var deck = box.Decks[d];
                // One context per deck, not per card: nothing in it changes
                // inside the deck, and a condition only reads, so sharing it
                // can't show. The context itself is cached across asks
                // (CachedCtx) and only pointed at this ask's @hand.
                var deckCtx = CachedCtx(scratch, box, deck, handEnv);
                var deckShared = deck.Shared ?? false;
                foreach (var card in deck.Cards)
                {
                    var shared = Dealing.CardIsShared(card, deckShared);
                    var reason = Unavailable(card, shared, gateOk[d], turn, handEnv.BoundTags, deckCtx.Ctx);
                    if (reason.HasValue)
                    {
                        Verdict(card, reason.Value);
                        continue;
                    }
                    var refused = Dealing.ClaimVerdict(card, shared, mine, world,
                        held != null && held.TryGetValue(card.Id, out var mineHere) ? mineHere : 0);
                    if (refused.HasValue)
                    {
                        Verdict(card, refused.Value);
                        continue;
                    }
                    var priority = PriorityOf(card, deckCtx.Ctx);
                    if (!priority.HasValue)
                    {
                        Verdict(card, TraceVerdict.Priority);
                        continue;
                    }
                    scored.Add(new Scored { Card = card, Priority = priority.Value, Spec = SpecificityOf(box, card, deckCtx), Index = scored.Count });
                }
            }
        }

        /// <summary>The first check a card fails, or null when it passes them
        /// all. Every ask, and the eviction a deal and a load make, checks in
        /// this order: its deck's gate, whether a shared one-shot has been
        /// taken (before the flow's own clock, since "cooldown" would point at
        /// a turn counter that has nothing to do with it), its cooldown, its
        /// tags, and its condition.</summary>
        private TraceVerdict? Unavailable(Card card, bool shared, bool gateOk, double turn,
            OrderedMap<string, string> boundTags, EvalContext ctx)
        {
            if (!gateOk) return TraceVerdict.DeckGate;
            if (shared && _engine.IsTaken(card.Id)) return TraceVerdict.Taken;
            if (_cooldowns.GetOrDefault(card.Id) > turn) return TraceVerdict.Cooldown;
            if (!Dealing.TagsMatch(card, boundTags, _engine.requiredGroups)) return TraceVerdict.Tags;
            // The label is built only when an evaluation throws, so a card
            // with no condition costs nothing here.
            if (card.Condition != null && !Passes(card.Condition, ctx, "card", card)) return TraceVerdict.Condition;
            return null;
        }

        /// <summary>A card's priority, or null when its expression fails or
        /// isn't a number. NaN is a number and no rank to a sort (Inf - Inf, an
        /// overflow or a host value can make one), so it's refused too.</summary>
        private double? PriorityOf(Card card, EvalContext ctx)
        {
            if (card.PriorityExpr == null) return card.PriorityNumber ?? 0;
            try
            {
                var v = Eval(card.PriorityExpr, ctx);
                if (!v.IsNumber || double.IsNaN(v.AsNumber)) return null;
                return v.AsNumber;
            }
            catch (Exception e)
            {
                if (Tracing)
                {
                    Emit(new DiagnosticEvent { Where = $"card {card.GameId} priority", Message = e.Message });
                }
                return null;
            }
        }

        /// <summary>How many parts of a card's condition hold it true now, when
        /// its box ranks by specificity; otherwise 0.</summary>
        private static double SpecificityOf(Box box, Card card, DealCtx ctx)
        {
            if (!box.Ranking.Specificity || card.Condition == null) return 0;
            return Specificity.MatchedSpecificity(Node(card.Condition), ctx.Matches);
        }

        /// <summary>Mark the trace's available cards that didn't make it as
        /// "capped". <paramref name="taken"/> holds gameIds, as the trace does:
        /// the two must match or every dealt card would read as capped.</summary>
        private static void CapTrace(List<TraceCard> trace, HashSet<string> taken)
        {
            foreach (var entry in trace)
            {
                if (entry.Verdict == TraceVerdict.Dealt && !taken.Contains(entry.Id)) entry.Verdict = TraceVerdict.Capped;
            }
        }

        private static DealtCard View(CardEntry entry) => View(entry.Card);

        private static DealtCard View(Card card)
        {
            return new DealtCard
            {
                Id = card.Id,
                GameId = Model.EffectiveGameId(card),
                Title = card.Title,
                Purpose = card.Purpose,
                // Fields are copied: the game may change what it's handed, and
                // the bundle's own maps serve every later deal. Extension values
                // aren't: they're read-only by contract and can be large, so
                // copying them on every deal would make every game pay for a
                // mistake careful readers don't make. Patterplay does the same.
                Fields = Handed.Fields(card.Fields),
                Extensions = card.Extensions,
            };
        }

        /// <summary>A hand's capacity: its own override, else its template's
        /// or rule's. No cap at all is unbounded.</summary>
        private double HandCapacity(Hand hand)
        {
            if (hand.Slots != null) return hand.Slots.Value;
            double? declared = hand.Template != null
                ? _engine._templatesById.GetOrDefault(hand.Template)?.Slots
                : hand.Rule?.Slots;
            return declared == null || double.IsPositiveInfinity(declared.Value)
                ? double.PositiveInfinity
                : declared.Value;
        }

        /// <summary>A box by gameId or id, as every verb that names one takes
        /// it; throws on an unknown box.</summary>
        private Box ResolveBox(string boxRef)
        {
            var box = _engine._boxesByGameId.GetOrDefault(boxRef) ?? _engine._boxesById.GetOrDefault(boxRef);
            if (box == null) throw new StoryletError($"unknown box \"{boxRef}\"");
            return box;
        }

        private HandInBox ResolveHand(string handRef)
        {
            var found = _engine._handsByGameId.GetOrDefault(handRef) ?? _engine._handsById.GetOrDefault(handRef);
            if (found == null) throw new StoryletError($"unknown hand \"{handRef}\"");
            return found;
        }

        // --- the game's surface ------------------------------------------------------

        /// <summary>Look at the top of the stock through raw tag criteria:
        /// claims respected, nothing claimed, and nothing left behind but the
        /// trace line. You can never play a card you only peeked. A negative
        /// <paramref name="n"/> lists nothing.</summary>
        public RankedList Peek(string boxRef, OrderedMap<string, string> criteria = null, int? n = null)
        {
            AssertOpen();
            criteria = criteria ?? new OrderedMap<string, string>();
            var box = ResolveBox(boxRef);
            var ask = AskForPeek(box, criteria);
            var scratch = TakeScratch();
            var claimCounts = Claims(scratch.Claims);
            // Skipped outright when the bundle shares nothing, which is most
            // bundles: the ledger walks every live flow's whole board, and an
            // empty map answers every question the same way.
            var worldClaims = _engine._hasShared ? _engine.SharedClaims() : Cleared(scratch.World);
            var trace = Tracing ? new List<TraceCard>() : null;
            // A peek consumes NO draws: its tie shuffle and any random() in a
            // condition run on a throwaway COPY of the flow's generator, so
            // looking at the stock any number of times leaves the next deal
            // exactly as it was, and the peek still answers as a deal would
            // now. The host's NextRandom reads _prng live, which is what the
            // swap relies on.
            var own = _prng;
            _prng = new Mulberry32(own.State);
            try
            {
                List<Scored> ordered;
                try
                {
                    ordered = RunAsk(scratch, ask, claimCounts, worldClaims, trace);
                }
                finally
                {
                    _prng = own;
                }
                var count = n == null ? ordered.Count : Math.Min(Math.Max(n.Value, 0), ordered.Count);
                if (trace != null)
                {
                    var listedIds = new HashSet<string>();
                    for (int i = 0; i < count; i++) listedIds.Add(Model.EffectiveGameId(ordered[i].Card));
                    CapTrace(trace, listedIds);
                    Emit(new PeekEvent { Box = Model.EffectiveGameId(box), Criteria = criteria, Cards = trace }, _turnCounts.GetOrDefault(box.Id));
                }
                var cards = new List<DealtCard>(count);
                for (int i = 0; i < count; i++) cards.Add(View(ordered[i].Card));
                return new RankedList { Box = Model.EffectiveGameId(box), Cards = cards };
            }
            finally
            {
                ReleaseScratch(scratch);
            }
        }

        /// <summary>Deal one hand, and return its new contents.</summary>
        public List<DealtCard> Deal(string handRef)
        {
            AssertOpen();
            var found = ResolveHand(handRef);
            return DealMany(new[] { handRef }).GetOrDefault(Model.EffectiveGameId(found.Hand)) ?? new List<DealtCard>();
        }

        /// <summary>Drop the cards a hand holds that are no longer available to
        /// it, as a deal does before it fills, and add to <paramref name="evicted"/>
        /// (when given) which went and why: the deal's first pass, and the load's check of
        /// what it put back (<see cref="DropUnqualified"/>).</summary>
        private void EvictUnavailable(DealScratch scratch, Hand hand, Box box, List<EvictEvent> evicted)
        {
            var ask = AskForHand(hand, box, scratch);
            var handEnv = BuildHandEnv(ask, scratch);
            var conditionOk = Passes(ask.Condition, CachedCtx(scratch, box, null, handEnv).Ctx, "hand", hand);
            var gateOk = scratch.GateById;
            gateOk.Clear();
            // One context per deck, serving the gate and then every held card
            // of that deck, as an ask's per-deck context does.
            var deckCtx = scratch.CtxById;
            deckCtx.Clear();
            foreach (var deck in box.Decks)
            {
                var held = CachedCtx(scratch, box, deck, handEnv);
                deckCtx[deck.Id] = held;
                gateOk[deck.Id] = Passes(deck.Condition, held.Ctx, "deck", deck);
            }
            var turn = _turnCounts.GetOrDefault(box.Id);
            // The card is named by gameId. A card the build no longer has (the
            // "vanished" branch below) has no gameId left, so it's named by
            // the id the board carries, as a load report names it.
            bool Evict(string cardId, string reason)
            {
                if (evicted != null)
                {
                    var known = _engine._cardsById.GetOrDefault(cardId);
                    evicted.Add(new EvictEvent
                    {
                        Hand = Model.EffectiveGameId(hand),
                        Card = known != null ? Model.EffectiveGameId(known.Card) : cardId,
                        Reason = reason,
                    });
                }
                return false;
            }
            bool Survives(string cardId)
            {
                if (!conditionOk) return Evict(cardId, "hand-condition");
                var entry = _engine._cardsById.GetOrDefault(cardId);
                if (entry == null) return Evict(cardId, "vanished");   // edited content: dropped
                // Its deck is in ANOTHER box now (a load, resume or hot swap
                // into an edited build): gone from this hand's box, as a
                // deleted card is. Checked before the gate and context
                // lookups, which are keyed by this box's decks.
                if (entry.Box.Id != box.Id) return Evict(cardId, "vanished");
                var shared = Dealing.CardIsShared(entry.Card, entry.Deck.Shared ?? false);
                var reason = Unavailable(entry.Card, shared, gateOk[entry.Deck.Id], turn, handEnv.BoundTags, deckCtx[entry.Deck.Id].Ctx);
                return reason.HasValue ? Evict(cardId, VerdictWire(reason.Value)) : true;
            }
            // A board list is never changed in place (a change sets a new
            // one), so a hand that loses nothing keeps its list, and only one
            // that loses a card is given a new one.
            var contents = _boardContents.GetOrDefault(hand.Id);
            if (contents == null)
            {
                _boardContents.Set(hand.Id, new List<string>());
                return;
            }
            List<string> survivors = null;
            for (int i = 0; i < contents.Count; i++)
            {
                if (Survives(contents[i]))
                {
                    survivors?.Add(contents[i]);
                }
                else if (survivors == null)
                {
                    survivors = new List<string>(contents.Count);
                    for (int k = 0; k < i; k++) survivors.Add(contents[k]);
                }
            }
            if (survivors != null) _boardContents.Set(hand.Id, survivors);
        }

        /// <summary>After a load puts this flow's board back, drop every held
        /// card that no longer qualifies, as a deal would: a save from before a
        /// content edit could put back a card whose condition is now false.
        /// Every hand, in id order, on a copy of the flow's generator, so the
        /// check draws nothing and the next deal is exactly what it would have
        /// been. Each entry is named by hand and card Game ID; Flow is left for
        /// the caller.</summary>
        internal List<LoadEviction> DropUnqualified()
        {
            var own = _prng;
            _prng = new Mulberry32(own.State);
            var scratch = TakeScratch();
            try
            {
                var handIds = new List<string>(_engine._handsById.Keys);
                handIds.Sort(StringComparer.Ordinal);
                var evicted = new List<EvictEvent>();
                foreach (var handId in handIds)
                {
                    var found = _engine._handsById.GetOrDefault(handId);
                    EvictUnavailable(scratch, found.Hand, found.Box, evicted);
                }
                return evicted.Select(e => new LoadEviction { Hand = e.Hand, Card = e.Card, Reason = e.Reason }).ToList();
            }
            finally
            {
                ReleaseScratch(scratch);
                _prng = own;
            }
        }

        /// <summary>Deal several hands, or all of them. The hands are shuffled
        /// first, so no hand always deals first. Then each hand drops the cards
        /// no longer available to it, and then each is filled in turn, the
        /// claims ledger kept up to date as it goes. Returns the new contents
        /// of exactly the hands this call dealt, keyed by hand gameId; Board()
        /// reads the whole board.
        ///
        /// Each hand's condition and deck gates are evaluated twice, once to
        /// evict and once to fill. That's part of how many numbers a deal
        /// draws, which the conformance corpus holds every runtime to, so the
        /// two passes stay apart.</summary>
        public OrderedMap<string, List<DealtCard>> DealMany(IReadOnlyList<string> handRefs = null)
        {
            AssertOpen();
            var scratch = TakeScratch();
            try
            {
                return DealMany(scratch, handRefs);
            }
            finally
            {
                ReleaseScratch(scratch);
            }
        }

        /// <summary>Every hand in id order, resolved as a deal names them: what
        /// DealMany() deals, worked out once, since the bundle's hands never
        /// change under a flow.</summary>
        private List<HandInBox> _everyHand;

        private OrderedMap<string, List<DealtCard>> DealMany(DealScratch scratch, IReadOnlyList<string> handRefs)
        {
            var dealt = scratch.Dealt;
            dealt.Clear();
            if (handRefs != null)
            {
                for (int i = 0; i < handRefs.Count; i++) dealt.Add(ResolveHand(handRefs[i]));
            }
            else
            {
                if (_everyHand == null)
                {
                    var ids = new List<string>(_engine._handsById.Keys);
                    ids.Sort(StringComparer.Ordinal);
                    var every = new List<HandInBox>(ids.Count);
                    foreach (var id in ids) every.Add(ResolveHand(id));
                    _everyHand = every;
                }
                dealt.AddRange(_everyHand);
            }
            Prng.ShuffleInPlace(dealt, _prng);

            // Eviction first: each hand drops the cards no longer available to
            // it. Trace events fire after the state they report has landed (a
            // handler reading the board sees the eviction), so they're
            // collected per hand and emitted once its survivors are set. One
            // list for the whole deal, and none at all when nothing is
            // tracing.
            var evicted = Tracing ? new List<EvictEvent>() : null;
            foreach (var handInBox in dealt)
            {
                EvictUnavailable(scratch, handInBox.Hand, handInBox.Box, evicted);
                if (evicted != null && evicted.Count > 0)
                {
                    var turn = _turnCounts.GetOrDefault(handInBox.Box.Id);
                    foreach (var e in evicted) Emit(e, turn);
                    evicted.Clear();
                }
            }

            var claimCounts = Claims(scratch.Claims);
            // The world ledger is taken once for the batch and kept in step
            // with this flow's below, so two hands in the SAME deal can't both
            // take the last shared copy. It's skipped outright when the bundle
            // shares nothing, which is most bundles: it walks every live flow's
            // whole board, and an empty map answers every question the same
            // way.
            var worldClaims = _engine._hasShared ? _engine.SharedClaims() : Cleared(scratch.World);
            foreach (var handInBox in dealt) FillHand(scratch, handInBox.Hand, handInBox.Box, claimCounts, worldClaims);

            var result = new OrderedMap<string, List<DealtCard>>();
            foreach (var handInBox in dealt)
            {
                var ids = _boardContents.GetOrDefault(handInBox.Hand.Id);
                var cards = new List<DealtCard>(ids?.Count ?? 0);
                if (ids != null)
                {
                    foreach (var id in ids) cards.Add(View(_engine._cardsById.GetOrDefault(id)));
                }
                result.Set(Model.EffectiveGameId(handInBox.Hand), cards);
            }
            // Keyed in JavaScript object order, as every runtime keys it: an
            // integer-like hand gameId comes first.
            return Model.InJsKeyOrder(result);
        }

        /// <summary>Fill one hand. A deal makes the hand right: it ranks
        /// everything available, the cards the hand holds included, and the
        /// hand becomes the top of that ranking, full or not. A card may be in
        /// one hand InOneHand times, in one hand of this flow at a time unless
        /// it says any, and in at most SharedCopies hands anywhere.</summary>
        private void FillHand(DealScratch scratch, Hand hand, Box box,
            Dictionary<string, int> claimCounts, Dictionary<string, int> worldClaims)
        {
            var held = _boardContents.GetOrDefault(hand.Id) ?? new List<string>();
            // Cleared rather than rebuilt: how many of each card the hand holds.
            var own = scratch.Own;
            own.Clear();
            foreach (var id in held)
            {
                own.TryGetValue(id, out var n);
                own[id] = n + 1;
            }
            var ask = AskForHand(hand, box, scratch);
            var trace = Tracing ? new List<TraceCard>() : null;
            var ordered = RunAsk(scratch, ask, claimCounts, worldClaims, trace, own);
            var next = Dealing.TopOfRanking(held, ordered, HandCapacity(hand), scratch.Want, trace != null, out var outranked);
            _boardContents.Set(hand.Id, next);
            foreach (var id in held)
            {
                claimCounts[id] = (claimCounts.TryGetValue(id, out var c) ? c : 1) - 1;
                worldClaims[id] = (worldClaims.TryGetValue(id, out var w) ? w : 1) - 1;
            }
            foreach (var id in next)
            {
                claimCounts.TryGetValue(id, out var c);
                claimCounts[id] = c + 1;
                worldClaims.TryGetValue(id, out var w);
                worldClaims[id] = w + 1;
            }
            // After the hand is set, so a handler reading Board() sees the deal.
            if (trace != null)
            {
                var turn = _turnCounts.GetOrDefault(box.Id);
                if (outranked != null)
                {
                    foreach (var id in outranked)
                    {
                        Emit(new EvictEvent
                        {
                            Hand = Model.EffectiveGameId(hand),
                            Card = Model.EffectiveGameId(_engine._cardsById.GetOrDefault(id).Card),
                            Reason = "outranked",
                        }, turn);
                    }
                }
                var nextIds = new HashSet<string>();
                foreach (var id in next) nextIds.Add(Model.EffectiveGameId(_engine._cardsById.GetOrDefault(id).Card));
                CapTrace(trace, nextIds);
                Emit(new DealEvent { Hand = Model.EffectiveGameId(hand), Cards = trace }, turn);
            }
        }

        /// <summary>The board: each hand's cards, in dealt order, keyed by hand
        /// gameId. Read it for what's out; peek the stock for what could
        /// come.</summary>
        public OrderedMap<string, List<DealtCard>> Board()
        {
            AssertOpen();
            return BoardOf(null);
        }

        /// <summary>The board narrowed to one box's hands (by box gameId or
        /// id), same shape and same order: "give me the barks hands" is a
        /// common host query, and boxes are how a game separates its storylet
        /// systems, so the grouping belongs here rather than in every host.
        /// Throws on an unknown box, as Turn and Peek do.</summary>
        public OrderedMap<string, List<DealtCard>> Board(string boxRef)
        {
            AssertOpen();
            var box = ResolveBox(boxRef);
            return BoardOf(box.Id);
        }

        private OrderedMap<string, List<DealtCard>> BoardOf(string boxId)
        {
            var result = new OrderedMap<string, List<DealtCard>>();
            foreach (var pair in _boardContents)
            {
                var handInBox = _engine._handsById.GetOrDefault(pair.Key);
                if (boxId != null && handInBox.Box.Id != boxId) continue;
                result.Set(Model.EffectiveGameId(handInBox.Hand), pair.Value.Select(id => View(_engine._cardsById.GetOrDefault(id))).ToList());
            }
            return Model.InJsKeyOrder(result);   // in JavaScript object order, as DealMany
        }

        /// <summary>Resolve a played/inspected card within a hand on the board.</summary>
        private (CardEntry Entry, AskDescriptor Ask) ResolveDealt(string cardId, string handRef)
        {
            var entry = _engine._cardsById.GetOrDefault(cardId) ?? _engine._cardsByGameId.GetOrDefault(cardId);
            if (entry == null) throw new StoryletError($"unknown card \"{cardId}\"");
            var found = ResolveHand(handRef);
            var contents = _boardContents.GetOrDefault(found.Hand.Id) ?? new List<string>();
            if (!contents.Contains(entry.Card.Id))
            {
                throw new StoryletError(
                    $"card \"{Model.EffectiveGameId(entry.Card)}\" is not dealt to hand \"{Model.EffectiveGameId(found.Hand)}\"");
            }
            return (entry, AskForHand(found.Hand, found.Box));
        }

        /// <summary>A dealt card's outcomes, each with whether it's available
        /// against the state as it is now. Availability is never kept from the
        /// deal.</summary>
        public List<OutcomeView> Outcomes(string cardId, string from)
        {
            AssertOpen();
            var (entry, ask) = ResolveDealt(cardId, from);
            var ctx = EvalCtx(entry.Box, entry.Deck, BuildHandEnv(ask));
            return entry.Card.Outcomes.Select(o => new OutcomeView
            {
                Id = o.Id,
                GameId = Model.EffectiveGameId(o),
                Title = o.Title,
                Purpose = o.Purpose,
                Fields = Handed.Fields(o.Fields),
                Extensions = o.Extensions,   // read-only, as a dealt card's
                Available = Passes(o.Condition, ctx, "outcome", entry.Card, o),
            }).ToList();
        }

        /// <summary>Play a dealt card's outcome: the card must be in a hand on
        /// the board. All or nothing: a gated-shut outcome or a refused write
        /// throws before anything changes, and a refusal changes nothing at
        /// all.
        ///
        /// A card with NO outcomes is played with none, named "" (a masthead, a
        /// notice, a codex entry, whose play means "shown"). It's everything a
        /// play is but the writes: the play log and the history functions count
        /// it, the box's clock moves as usual, its redraw rests it, and it
        /// leaves its hand. "" is the spelling on all four runtimes, because a
        /// Blueprint pin can't be absent. "" on a card that has outcomes is
        /// refused, and so is a named outcome on a card with none.</summary>
        public void Play(string cardId, string outcomeGameId, string from, PlayOptions opts = null)
        {
            AssertOpen();
            opts = opts ?? new PlayOptions();
            var (entry, ask) = ResolveDealt(cardId, from);
            var outcome = OutcomeOf(entry, outcomeGameId);
            var handEnv = BuildHandEnv(ask);
            var ctx = EvalCtx(entry.Box, entry.Deck, handEnv);
            if (outcome != null && !Passes(outcome.Condition, ctx, "outcome", entry.Card, outcome))
            {
                throw new StoryletError($"outcome \"{outcomeGameId}\" on \"{Model.EffectiveGameId(entry.Card)}\" is gated shut");
            }
            // The clock's new turn, worked out first so the play and its writes
            // log with one turn stamp.
            var newTurn = _turnCounts.GetOrDefault(entry.Box.Id) + (opts.AdvanceTurns ?? TurnsPerPlay(entry.Box));
            var landed = ApplyChanges(outcome, entry, handEnv, ctx);
            if (Tracing)
            {
                foreach (var w in landed)
                {
                    Emit(new WriteEvent { Target = w.Target, Path = w.Plan.Path, Value = w.Value, Prev = w.Prev }, newTurn);
                }
            }
            var outcomeId = outcome != null ? Model.EffectiveGameId(outcome) : "";
            var record = new PlayRecord { Card = Model.EffectiveGameId(entry.Card), Outcome = outcomeId, Turn = newTurn };
            _playLog.Add(record);
            _history.Add(record);
            Rest(entry, newTurn);
            TakeFromHand(ask.Hand.Id, entry.Card.Id);
            _turnCounts.Set(entry.Box.Id, newTurn);
            // Last, so a handler reading the board and the clock sees the play.
            if (Tracing)
            {
                Emit(new PlayEvent { Card = Model.EffectiveGameId(entry.Card), Outcome = outcomeId, Turn = newTurn }, newTurn);
            }
        }

        /// <summary>The outcome a play names, or null for "" on a card with
        /// none.</summary>
        private static Outcome OutcomeOf(CardEntry entry, string outcomeGameId)
        {
            var card = entry.Card;
            if (outcomeGameId == "")
            {
                if (card.Outcomes.Count > 0)
                {
                    throw new StoryletError($"card \"{Model.EffectiveGameId(card)}\" has outcomes ({string.Join(", ", card.Outcomes.Select(o => Model.EffectiveGameId(o)))}); name the one played");
                }
                return null;
            }
            var outcome = card.Outcomes.Find(o => Model.EffectiveGameId(o) == outcomeGameId);
            if (outcome == null)
            {
                throw new StoryletError($"card \"{Model.EffectiveGameId(card)}\" has no outcome \"{outcomeGameId}\"");
            }
            return outcome;
        }

        /// <summary>How far a play moves its box's clock when the call doesn't
        /// say. A timed box's clock is time, which the game ticks, so a play
        /// moves it nothing; the seconds themselves are never read. A call that
        /// names AdvanceTurns gets what it asked for, in either kind of
        /// box.</summary>
        private double TurnsPerPlay(Box box)
        {
            return box.Turn != null ? 0 : _engine._bundle.Settings.PlayAdvancesTurns;
        }

        /// <summary>Start a played or discarded card's redraw. A finite redraw
        /// waits that many turns from <paramref name="turn"/>. A "never" card is
        /// gone: from the world, for everyone, when it's shared, or from this
        /// flow when it isn't. A finite redraw stays per flow even on a shared
        /// card, because a cooldown is a turn of this flow's clock and there's
        /// no shared clock to compare it with.</summary>
        private void Rest(CardEntry entry, double turn)
        {
            var card = entry.Card;
            if (card.Redraw.IsNever)
            {
                if (Dealing.CardIsShared(card, entry.Deck.Shared ?? false)) _engine.MarkTaken(card.Id);
                else _cooldowns.Set(card.Id, Model.MAX_SAFE_INTEGER);
            }
            else if (card.Redraw.Turns != null)
            {
                _cooldowns.Set(card.Id, turn + card.Redraw.Turns.Value);
            }
        }

        /// <summary>Take one copy of a card out of a hand, releasing its claim.
        /// The hand gets a new list, as every change to the board does.</summary>
        private void TakeFromHand(string handId, string cardId)
        {
            var remaining = new List<string>(_boardContents.GetOrDefault(handId) ?? new List<string>());
            var at = remaining.IndexOf(cardId);
            if (at >= 0) remaining.RemoveAt(at);
            _boardContents.Set(handId, remaining);
        }

        /// <summary>Take a card out of a hand without playing it: the player
        /// turned it down, or the game wants the room. No outcome, no play in
        /// the log, no move of the clock, no play count. It starts its redraw
        /// as a play would, so a re-ranking deal doesn't hand it straight back.
        /// One copy leaves, for a card the hand holds more than once.</summary>
        public void Discard(string cardId, string from)
        {
            AssertOpen();
            var (entry, ask) = ResolveDealt(cardId, from);
            var turn = _turnCounts.GetOrDefault(entry.Box.Id);
            Rest(entry, turn);
            TakeFromHand(ask.Hand.Id, entry.Card.Id);
            if (Tracing)
            {
                Emit(new DiscardEvent { Hand = Model.EffectiveGameId(ask.Hand), Card = Model.EffectiveGameId(entry.Card), Turn = turn }, turn);
            }
        }

        /// <summary>Move one box's clock on, on THIS flow.</summary>
        public void AdvanceTurns(string boxRef, double n = 1)
        {
            AssertOpen();
            var box = ResolveBox(boxRef);
            var next = _turnCounts.GetOrDefault(box.Id) + n;
            _turnCounts.Set(box.Id, next);
            if (Tracing) Emit(new TurnsEvent { Box = Model.EffectiveGameId(box), Turn = next }, next);
        }

        /// <summary>Every box, in bundle order, with this flow's clock.</summary>
        public List<BoxView> ListBoxes()
        {
            AssertOpen();
            var boxes = new List<BoxView>();
            foreach (var box in _engine._bundle.Boxes)
            {
                boxes.Add(new BoxView
                {
                    Id = box.Id,
                    GameId = Model.EffectiveGameId(box),
                    Title = box.Title,
                    Turn = _turnCounts.GetOrDefault(box.Id),
                    Extensions = box.Extensions,   // read-only and uncopied, as a dealt card's
                });
            }
            return boxes;
        }
    }
}
