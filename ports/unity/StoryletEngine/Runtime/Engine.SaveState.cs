// Planning what a save puts back. A load walks the whole envelope, and a single-flow restore one flow blob,
// into the cleaned state the engine then writes and the report of what didn't fit. Nothing here changes the
// engine, which is what lets PreviewLoad and LoadGame share it. Also the keys a save names things by.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Engine
    {
        // --- save keys --------------------------------------------------------------
        //
        // A save names cards, hands and boxes by GAME ID from version 3, as its
        // play log always did: a card deleted and made again under the same
        // Game ID is the same card to a game, so it keeps its cooldown and its
        // place as well as its play count. Earlier saves name them by internal
        // id, so a saved key is read as a Game ID first and an internal id
        // second; the two never collide, ids being generated. Internal state
        // stays keyed by internal id.

        internal CardEntry SavedCard(string key) => _cardsByGameId.GetOrDefault(key) ?? _cardsById.GetOrDefault(key);
        internal HandInBox SavedHand(string key) => _handsByGameId.GetOrDefault(key) ?? _handsById.GetOrDefault(key);
        internal Box SavedBox(string key) => _boxesByGameId.GetOrDefault(key) ?? _boxesById.GetOrDefault(key);

        /// <summary>The Game ID a save names a card by; the id itself for one
        /// the build no longer has, which is all there is to name it
        /// by.</summary>
        internal string CardKey(string id)
        {
            var entry = _cardsById.GetOrDefault(id);
            return entry != null ? Model.EffectiveGameId(entry.Card) : id;
        }

        /// <summary>The Game ID a save names a hand by, or the id itself.</summary>
        internal string HandKey(string id)
        {
            var found = _handsById.GetOrDefault(id);
            return found != null ? Model.EffectiveGameId(found.Hand) : id;
        }

        /// <summary>The Game ID a save names a box by, or the id itself.</summary>
        internal string BoxKey(string id)
        {
            var box = _boxesById.GetOrDefault(id);
            return box != null ? Model.EffectiveGameId(box) : id;
        }

        private sealed class LoadPlan
        {
            public LoadReport Report;
            /// <summary>The cleaned property values to move into the registry,
            /// when the envelope carries any; null when it does not.</summary>
            public OrderedMap<string, OrderedMap<string, ExprValue>> Sections;
            public List<string> Spent = new List<string>();
            public OrderedMap<string, FlowSave> Flows = new OrderedMap<string, FlowSave>();
        }

        /// <summary>The whole-envelope walk: the report, and the cleaned state
        /// the apply half writes. Nothing here touches the engine, which is what
        /// lets PreviewLoad and LoadGame share it.</summary>
        private LoadPlan PlanLoad(SaveEnvelope envelope)
        {
            var schema = envelope.Schema;
            if (schema != Model.SAVE_SCHEMA && schema != Model.SAVE_SCHEMA_V2 && schema != Model.SAVE_SCHEMA_V1)
            {
                throw new StoryletError($"unsupported save schema: {schema ?? "undefined"}");
            }
            var draft = new ReportDraft();
            var plan = new LoadPlan();
            // Walked, and so reopened, in JavaScript object order, as every
            // runtime takes them, whatever order a game built this envelope in.
            var envelopeFlows = Model.InJsKeyOrder(envelope.Flows ?? new OrderedMap<string, FlowSave>());
            // Where the property values are, if this envelope has them: a
            // version 1 envelope's partitions, or a standalone engine's registry
            // sections.
            var flowIds = new HashSet<string>(envelopeFlows.Keys);
            MovedValues moved = null;
            if (schema == Model.SAVE_SCHEMA_V1)
            {
                moved = new MovedValues { Shared = envelope.Shared?.Props ?? new PropsPartition() };
                foreach (var pair in envelopeFlows) moved.Flows[pair.Key] = pair.Value.Props ?? new PropsPartition();
            }
            else if (envelope.Registry != null)
            {
                moved = PartitionsFromSections(envelope.Registry, flowIds);
            }
            var shared = moved != null ? WalkPartition(_sharedDecls, moved.Shared, null, draft) : null;
            foreach (var key in envelope.Shared?.Spent ?? new List<string>())
            {
                var entry = SavedCard(key);
                if (entry != null) plan.Spent.Add(entry.Card.Id);
                else draft.DroppedSpent.Add(key);
            }
            OrderedMap<string, OrderedMap<string, ExprValue>> sections = null;
            if (moved != null)
            {
                sections = new OrderedMap<string, OrderedMap<string, ExprValue>>();
                foreach (var pair in moved.Rest) sections.Set(pair.Key, pair.Value);
                SectionsOf(shared, (kind, id) => kind == "story" ? "story" : SharedKey(kind, id), sections);
            }
            var ids = new List<string>();
            foreach (var pair in envelopeFlows)
            {
                ids.Add(pair.Key);
                var saved = pair.Value;
                if (moved != null)
                {
                    // The walk sees this flow's values wherever they came from;
                    // the caller's blob is left as it was (PreviewLoad is pure).
                    moved.Flows.TryGetValue(pair.Key, out var props);
                    saved = WithProps(saved, props ?? new PropsPartition());
                }
                var clean = PlanFlowRestore(pair.Key, saved, null, draft);
                if (sections != null && clean.Props != null)
                {
                    // The flow's values go into the registry, where its bags claim
                    // them; the restored flow itself carries none.
                    var flowId = pair.Key;
                    SectionsOf(clean.Props, (kind, owner) => FlowKey(flowId, kind, owner), sections);
                    clean.Props = null;
                }
                plan.Flows.Set(pair.Key, clean);
            }
            plan.Sections = sections;
            plan.Report = FinishReport(_bundle.Content, envelope.Content, ids, draft);
            return plan;
        }

        /// <summary>A shallow copy of a flow blob with other property
        /// partitions: the walk reads the blob and never writes it.</summary>
        private static FlowSave WithProps(FlowSave saved, PropsPartition props)
        {
            return new FlowSave
            {
                Props = props,
                Turns = saved.Turns,
                Prng = saved.Prng,
                Cooldowns = saved.Cooldowns,
                Board = saved.Board,
                PlayLog = saved.PlayLog,
            };
        }

        /// <summary>One flow's walk. <paramref name="otherClaims"/> is the rest
        /// of the world's shared ledger, and is given only for a SINGLE-flow
        /// restore into a live engine: a whole-envelope load rebuilds every
        /// flow from one moment, so there's nobody else to compete with.</summary>
        private FlowSave PlanFlowRestore(string id, FlowSave saved, Dictionary<string, int> otherClaims, ReportDraft draft)
        {
            var clean = new FlowSave { Prng = saved.Prng };
            // A flow blob without properties (a version 2 envelope's: the
            // registry has them) has nothing to walk.
            clean.Props = saved.Props != null ? WalkPartition(_flowDecls, saved.Props, id, draft) : null;
            foreach (var record in saved.PlayLog)
            {
                clean.PlayLog.Add(new PlayRecord { Card = record.Card, Outcome = record.Outcome, Turn = record.Turn });
            }
            clean.Cooldowns = RestoredCooldowns(id, saved, draft);
            clean.Board = RestoredBoard(id, saved, otherClaims, draft);
            clean.Turns = RestoredTurns(saved);
            return clean;
        }

        /// <summary>The cooldowns, by the build's internal card id. Every key
        /// the save carries resolves to one (see SavedCard); a card the build
        /// no longer has is reported, named by the key itself.</summary>
        private OrderedMap<string, double> RestoredCooldowns(string id, FlowSave saved, ReportDraft draft)
        {
            var cooldowns = new OrderedMap<string, double>();
            foreach (var pair in saved.Cooldowns)
            {
                var entry = SavedCard(pair.Key);
                if (entry != null) cooldowns.Set(entry.Card.Id, pair.Value);
                else draft.DroppedCooldowns.Add(new LoadCooldown { Flow = id, Card = pair.Key });
            }
            return cooldowns;
        }

        /// <summary>The board, by internal hand and card id. A hand or card the
        /// build no longer has is evicted, and so is a shared card the rest of
        /// the world already holds every copy of. A deleted entity has no
        /// gameId left, so it's named by the key the save carries; everything
        /// the build still knows is named by its gameId.</summary>
        private OrderedMap<string, List<string>> RestoredBoard(string id, FlowSave saved,
            Dictionary<string, int> otherClaims, ReportDraft draft)
        {
            var board = new OrderedMap<string, List<string>>();
            Func<string, string> cardName = key =>
            {
                var known = SavedCard(key);
                return known != null ? Model.EffectiveGameId(known.Card) : key;
            };
            var restored = new Dictionary<string, int>();
            foreach (var pair in saved.Board)
            {
                var known = SavedHand(pair.Key);
                if (known == null)
                {
                    foreach (var key in pair.Value)
                    {
                        draft.Evicted.Add(new LoadEviction
                        {
                            Flow = id, Hand = pair.Key, Card = cardName(key),
                            Reason = EvictionReasons.HandVanished,
                        });
                    }
                    continue;
                }
                var hand = Model.EffectiveGameId(known.Hand);
                var kept = new List<string>();
                foreach (var key in pair.Value)
                {
                    var entry = SavedCard(key);
                    if (entry == null)
                    {
                        draft.Evicted.Add(new LoadEviction
                        {
                            Flow = id, Hand = hand, Card = key, Reason = EvictionReasons.Vanished,
                        });
                        continue;
                    }
                    var cardId = entry.Card.Id;
                    if (otherClaims != null && Dealing.CardIsShared(entry.Card, entry.Deck.Shared ?? false))
                    {
                        otherClaims.TryGetValue(cardId, out var elsewhere);
                        restored.TryGetValue(cardId, out var here);
                        if (elsewhere + here >= Dealing.SharedCap(entry.Card))
                        {
                            draft.Evicted.Add(new LoadEviction
                            {
                                Flow = id, Hand = hand, Card = Model.EffectiveGameId(entry.Card),
                                Reason = EvictionReasons.ClaimedElsewhere,
                            });
                            continue;
                        }
                        restored[cardId] = here + 1;
                    }
                    kept.Add(cardId);
                }
                board.Set(known.Hand.Id, kept);
            }
            return board;
        }

        /// <summary>The box clocks, by internal box id. A box the build no
        /// longer has takes its clock with it.</summary>
        private OrderedMap<string, double> RestoredTurns(FlowSave saved)
        {
            var turns = new OrderedMap<string, double>();
            foreach (var pair in saved.Turns)
            {
                var box = SavedBox(pair.Key);
                if (box != null) turns.Set(box.Id, pair.Value);
            }
            return turns;
        }
    }
}
