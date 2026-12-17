// Saving and restoring one flow: its blob (clocks, cooldowns, board, generator and play log, and its property
// values when it's parked whole), and its durable half, the player's pocket. Planning what a save puts back is
// the engine's (Engine.SaveState.cs); a flow only writes the cleaned result.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Flow
    {
        /// <summary>This flow's DURABLE HALF, the player's pocket: every
        /// per-flow Durable property's value by its address, and every per-flow
        /// durable one-shot this flow has spent, by card gameId. A later run opens
        /// the player's flow with it, OpenFlow(id, new OpenFlowOptions { Durable =
        /// pocket }); the shared half is Engine.SaveDurable.</summary>
        public DurableSave SaveDurable()
        {
            AssertOpen();
            var spent = new List<string>();
            foreach (var entry in _engine._durableFlowCards)
            {
                if (_cooldowns.TryGetValue(entry.Card.Id, out var until) && until == Model.MAX_SAFE_INTEGER)
                {
                    spent.Add(Model.EffectiveGameId(entry.Card));
                }
            }
            spent.Sort(StringComparer.Ordinal);
            return new DurableSave
            {
                Schema = Model.DURABLE_SCHEMA,
                Content = _engine.ContentCopy(),
                Values = Engine.DurableValues(_stores, _engine._durableFlow),
                Spent = spent,
            };
        }

        /// <summary>Write a planned pocket into this freshly opened flow
        /// (OpenFlow's Durable, which has already checked and planned it). Its
        /// bags hold their defaults, so only what the plan carries is
        /// written.</summary>
        internal void WriteDurable(DurablePlan plan)
        {
            foreach (var pair in plan.Values) Engine.PutDurable(Engine.DurableBag(_stores, pair.Key), pair.Key.Decl.Name, pair.Value);
            foreach (var cardId in plan.Cards) _cooldowns.Set(cardId, Model.MAX_SAFE_INTEGER);
        }

        /// <summary>This flow's blob: inside the engine's envelope without its
        /// properties (the registry has them), or parked whole by SaveFlow.
        /// ExprValue is immutable, so a container-deep copy is the TS
        /// structuredClone.</summary>
        internal FlowSave Snapshot(bool withProps)
        {
            var save = new FlowSave { Prng = _prng.State };
            if (withProps)
            {
                var props = new PropsPartition { Story = _stores.Story.Save() };
                foreach (var pair in _stores.Box) props.Box.Set(pair.Key, pair.Value.Save());
                foreach (var pair in _stores.Deck) props.Deck.Set(pair.Key, pair.Value.Save());
                foreach (var pair in _stores.Hand) props.Hand.Set(pair.Key, pair.Value.Save());
                foreach (var pair in _stores.Value) props.Value.Set(pair.Key, pair.Value.Save());
                save.Props = props;
            }
            // Keyed by Game ID (see Engine.SavedCard): the turns by box, the
            // cooldowns by card, the board by hand with its cards, in the order
            // the flow holds them, then in JavaScript object order (a Game ID
            // may be all digits), so every runtime writes the same bytes.
            foreach (var pair in _turnCounts) save.Turns.Set(_engine.BoxKey(pair.Key), pair.Value);
            foreach (var pair in _cooldowns) save.Cooldowns.Set(_engine.CardKey(pair.Key), pair.Value);
            foreach (var pair in _boardContents)
            {
                var cards = new List<string>(pair.Value.Count);
                foreach (var cardId in pair.Value) cards.Add(_engine.CardKey(cardId));
                save.Board.Set(_engine.HandKey(pair.Key), cards);
            }
            save.Turns = Model.InJsKeyOrder(save.Turns);
            save.Cooldowns = Model.InJsKeyOrder(save.Cooldowns);
            save.Board = Model.InJsKeyOrder(save.Board);
            foreach (var record in _playLog)
            {
                save.PlayLog.Add(new PlayRecord { Card = record.Card, Outcome = record.Outcome, Turn = record.Turn });
            }
            return save;
        }

        /// <summary>Restore a freshly opened flow from its blob (LoadGame).
        /// Orphaned keys (deleted entities) drop; new declarations keep
        /// defaults.</summary>
        internal void Restore(FlowSave saved)
        {
            if (saved.Props != null)
            {
                _stores.Story.Load(saved.Props.Story);
                LoadKind(_stores.Box, saved.Props.Box);
                LoadKind(_stores.Deck, saved.Props.Deck);
                LoadKind(_stores.Hand, saved.Props.Hand);
                LoadKind(_stores.Value, saved.Props.Value);
            }
            _turnCounts = new OrderedMap<string, double>();
            foreach (var box in _engine._bundle.Boxes) _turnCounts.Set(box.Id, 0);
            foreach (var pair in saved.Turns)
            {
                if (_turnCounts.ContainsKey(pair.Key)) _turnCounts.Set(pair.Key, pair.Value);
            }
            _prng = new Mulberry32(saved.Prng);
            _cooldowns = new OrderedMap<string, double>();
            foreach (var pair in saved.Cooldowns) _cooldowns.Set(pair.Key, pair.Value);
            _playLog = new List<PlayRecord>();
            foreach (var record in saved.PlayLog)
            {
                _playLog.Add(new PlayRecord { Card = record.Card, Outcome = record.Outcome, Turn = record.Turn });
            }
            _history.Rebuild(_playLog);
            _boardContents = new OrderedMap<string, List<string>>();
            foreach (var pair in saved.Board)
            {
                if (!_engine._handsById.ContainsKey(pair.Key)) continue;
                _boardContents.Set(pair.Key, pair.Value.Where(id => _engine._cardsById.ContainsKey(id)).ToList());
            }
            foreach (var handId in _engine._handsById.Keys)
            {
                if (!_boardContents.ContainsKey(handId)) _boardContents.Set(handId, new List<string>());
            }
        }

        private static void LoadKind(
            OrderedMap<string, PropertyBag> stores,
            OrderedMap<string, OrderedMap<string, ExprValue>> saved)
        {
            foreach (var pair in saved)
            {
                stores.GetOrDefault(pair.Key)?.Load(pair.Value);
            }
        }
    }
}
