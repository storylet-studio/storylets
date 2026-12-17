// How a flow evaluates expressions: the contexts a condition, a priority or an outcome's value is evaluated
// in, the merged read views they're built over, the play-history host conditions call, and the reporting of a
// condition that fails to evaluate. A deal reuses its contexts from one ask to the next (DealScratch), since
// building one per deck per ask was most of what a deal allocated.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Flow
    {
        /// <summary>A merged read scope: the flow's own bag first, the shared
        /// bag behind it. Names are disjoint (shared XOR per-flow by
        /// declaration), so "first" is routing, not shadowing.</summary>
        private sealed class PairScope : IScopeSource
        {
            public PropertyBag Own;
            public PropertyBag Shared;
            public ExprValue Get(string name)
            {
                return Own?.Get(name) ?? Shared?.Get(name);
            }
        }

        /// <summary>One cached evaluation context of a deal: built once per box
        /// (the hand condition) or per deck and pointed at each ask's @hand as
        /// it is fetched, so a deal doesn't build a context, its scopes map and
        /// its quality closure per deck per ask. HandEnv is the ask it serves now; the quality channel and
        /// the "hand" scope read it. View is the registry view it was built
        /// over: a changed registry builds it again.</summary>
        private sealed class DealCtx
        {
            public EvalContext Ctx;
            public Engine.RegistryScopes View;
            public HandEnv HandEnv;
            /// <summary>The specificity scorer's per-node test against Ctx,
            /// made once rather than as a closure per card.</summary>
            public EvalTruthy Matches;
        }

        /// <summary>What a deal or a peek reuses from the last one: the cached
        /// contexts and the working lists and maps, cleared rather than rebuilt.
        /// Held for the whole verb, so it is never shared with a deal a trace
        /// handler or OnError starts inside it: that one finds none idle and
        /// makes its own (<see cref="TakeScratch"/>).</summary>
        private sealed class DealScratch
        {
            public readonly Dictionary<string, DealCtx> BoxCtx = new Dictionary<string, DealCtx>();
            public readonly Dictionary<string, DealCtx> DeckCtx = new Dictionary<string, DealCtx>();
            /// <summary>RunAsk's deck gates, by the deck's place in its box.</summary>
            public readonly List<bool> Gates = new List<bool>();
            /// <summary>EvictUnavailable's gates and contexts, by deck id.</summary>
            public readonly Dictionary<string, bool> GateById = new Dictionary<string, bool>();
            public readonly Dictionary<string, DealCtx> CtxById = new Dictionary<string, DealCtx>();
            public readonly List<Scored> Scored = new List<Scored>();
            public readonly List<HandInBox> Dealt = new List<HandInBox>();
            public readonly Dictionary<string, int> Claims = new Dictionary<string, int>();
            public readonly Dictionary<string, int> World = new Dictionary<string, int>();
            public readonly Dictionary<string, int> Own = new Dictionary<string, int>();
            public readonly Dictionary<string, int> Want = new Dictionary<string, int>();
            /// <summary>A deal's ask and its @hand, one at a time: an ask is
            /// done with before the next is made.</summary>
            public readonly AskDescriptor Ask = new AskDescriptor();
            public readonly OrderedMap<string, string> AskTags = new OrderedMap<string, string>();
            public readonly OrderedMap<string, string> AskNames = new OrderedMap<string, string>();
            public readonly HandEnv HandEnv;

            public DealScratch()
            {
                var bag = new OrderedMap<string, ExprValue>();
                HandEnv = new HandEnv { Bag = bag, Sources = new Dictionary<string, HandSource>(), Scope = new BagScope(bag) };
            }
        }

        private DealScratch _idleScratch = new DealScratch();

        private DealScratch TakeScratch()
        {
            var scratch = _idleScratch ?? new DealScratch();
            _idleScratch = null;
            return scratch;
        }

        private void ReleaseScratch(DealScratch scratch)
        {
            _idleScratch = scratch;
        }

        /// <summary>Is a bare condition's value true? The rule is on the shared
        /// value type, so a value read from the shared registry answers a
        /// condition the same way whichever engine asks.</summary>
        private static bool ConditionPasses(ExprValue v) => v.Truthy;

        // The loader deserialises each expression once, so Node(expr) is a
        // plain read.
        private static ExprNode Node(Expression expr)
        {
            return expr.Ast;
        }

        /// <summary>Tag group names are box-scoped: two boxes may name a group
        /// the same way, so a name is
        /// only ever resolved inside the box being asked, never bundle-wide.
        /// Ids are project-unique and accepted here too, still confined to the
        /// box.
        ///
        /// A box on the project map sees ONE namespace: its own groups, then
        /// the map's group. A box that has
        /// not opted in does not see the map's name at all, so a peek naming it
        /// there is the ordinary unknown-group refusal. Own groups first is
        /// stated for determinism only: a bundle that loads never has the two
        /// share a name.</summary>
        private TagGroup GroupInBox(Box box, string reference)
        {
            var groups = Model.GroupsOfBox(_engine._bundle, box);
            return groups.Find(g => Model.EffectiveGameId(g) == reference)
                ?? groups.Find(g => g.Id == reference);
        }

        /// <summary>One host per box, built once and lazily, so an unvisited
        /// box costs nothing. The functions it hands the history read the
        /// generator and the clocks LIVE (a peek swaps the generator and a
        /// restore replaces the clocks), so a cached host answers with the
        /// flow's state as it is when it's asked.</summary>
        private readonly Dictionary<string, StoryletsHost> _hostsByBox = new Dictionary<string, StoryletsHost>();

        private StoryletsHost Host(Box box)
        {
            StoryletsHost cached;
            if (_hostsByBox.TryGetValue(box.Id, out cached)) return cached;
            var made = _history.HostFor(box, GroupInBox, boxId => _turnCounts.GetOrDefault(boxId), () => _prng.Next());
            _hostsByBox[box.Id] = made;
            return made;
        }

        /// <summary>@deck in a hand-condition context: an empty bag, so any
        /// reference is an eval error (missing-policy throw). It holds nothing
        /// and is never written, so one serves every flow.</summary>
        private static readonly BagScope EmptyDeckScope = new BagScope(new OrderedMap<string, ExprValue>());

        // The merged read views, built once per flow rather than once per
        // EvalCtx, which runs once per deck per ask and once more per deck in
        // the eviction pass. Safe to hold: the
        // flow's own partition is built in the constructor and never replaced,
        // and the engine's shared partition is built once for the engine's life
        // (a reset or a load reseeds those bags in place), so a view
        // always reads the same bags a fresh one would. Lazily per box and deck,
        // as the hosts are, so unvisited boxes cost nothing.
        private PairScope _storyScope;
        private readonly Dictionary<string, PairScope> _boxScopes = new Dictionary<string, PairScope>();
        private readonly Dictionary<string, PairScope> _deckScopes = new Dictionary<string, PairScope>();

        private PairScope StoryScope()
        {
            return _storyScope ?? (_storyScope = new PairScope { Own = _stores.Story, Shared = _engine._shared.Story });
        }

        private PairScope BoxScope(Box box)
        {
            if (_boxScopes.TryGetValue(box.Id, out var scope)) return scope;
            scope = new PairScope { Own = _stores.Box.GetOrDefault(box.Id), Shared = _engine._shared.Box.GetOrDefault(box.Id) };
            _boxScopes[box.Id] = scope;
            return scope;
        }

        private PairScope DeckScope(Deck deck)
        {
            if (_deckScopes.TryGetValue(deck.Id, out var scope)) return scope;
            scope = new PairScope { Own = _stores.Deck.GetOrDefault(deck.Id), Shared = _engine._shared.Deck.GetOrDefault(deck.Id) };
            _deckScopes[deck.Id] = scope;
            return scope;
        }

        /// <summary>The ladder behind one composed @hand name, or null when the
        /// name is not a quality (or came from criteria, which are tag names).
        /// Ladders live on the engine (declaration-level, partition-blind).</summary>
        private List<string> HandLadder(HandEnv handEnv, string name)
        {
            if (handEnv == null || !handEnv.Sources.TryGetValue(name, out var source)) return null;
            List<string> ladder = null;
            if (source.Kind == "value" && _engine._valueLadders.TryGetValue(source.Id, out var vm)) vm.TryGetValue(name, out ladder);
            else if (source.Kind == "hand" && _engine._handLadders.TryGetValue(source.Id, out var hm)) hm.TryGetValue(name, out ladder);
            return ladder;
        }

        /// <summary>The evaluation environment: @box and @deck resolve
        /// to the card under evaluation; in hand-condition contexts @deck is an
        /// empty bag, so any reference is an eval error (missing-policy throw).</summary>
        private EvalContext EvalCtx(Box box, Deck deck, HandEnv handEnv)
        {
            return BuildCtx(box, deck, new DealCtx { HandEnv = handEnv }, _engine.RegistryView()).Ctx;
        }

        /// <summary>A deal's context for this box (deck null: the hand
        /// condition's) or deck, from the scratch's cache, now reading
        /// <paramref name="handEnv"/>. The same as a fresh EvalCtx: box and
        /// deck fix everything else it holds, and the registry view is checked
        /// on every fetch.</summary>
        private DealCtx CachedCtx(DealScratch scratch, Box box, Deck deck, HandEnv handEnv)
        {
            var cache = deck == null ? scratch.BoxCtx : scratch.DeckCtx;
            var key = deck == null ? box.Id : deck.Id;
            var others = _engine.RegistryView();
            if (!cache.TryGetValue(key, out var held) || held.View != others)
            {
                held = BuildCtx(box, deck, new DealCtx(), others);
                var ctx = held.Ctx;
                held.Matches = n =>
                {
                    try
                    {
                        return ConditionPasses(Expr.Evaluate(n, ctx, StoryletsDialect.Instance));
                    }
                    catch (Exception)
                    {
                        return false;
                    }
                };
                cache[key] = held;
            }
            held.HandEnv = handEnv;
            held.Ctx.Scopes["hand"] = handEnv.Scope;
            return held;
        }

        private DealCtx BuildCtx(Box box, Deck deck, DealCtx held, Engine.RegistryScopes others)
        {
            var ctx = new EvalContext { Host = Host(box) };
            held.Ctx = ctx;
            held.View = others;
            if (_engine._hasQualities || others.Qualities != null)
            {
                // The quality channel, answering for THIS ask's box and deck, and
                // for every other registered scope through the registry's own.
                var otherLadders = others.Qualities;
                ctx.Qualities = (scope, name) =>
                {
                    List<string> ladder = null;
                    if (scope == "story")
                    {
                        _engine._storyLadders.TryGetValue(name, out ladder);
                        return ladder;
                    }
                    if (scope == "box")
                    {
                        if (_engine._boxLadders.TryGetValue(box.Id, out var bm)) bm.TryGetValue(name, out ladder);
                        return ladder;
                    }
                    if (scope == "deck" && deck != null)
                    {
                        if (_engine._deckLadders.TryGetValue(deck.Id, out var dm)) dm.TryGetValue(name, out ladder);
                        return ladder;
                    }
                    if (scope == "hand") return HandLadder(held.HandEnv, name);
                    // A host scope's (@world, @player, ...), by token.
                    if (_engine._hostLadders.TryGetValue(scope, out var hm)) hm.TryGetValue(name, out ladder);
                    return ladder ?? otherLadders?.Invoke(scope, name);
                };
            }
            // Every other engine's game-wide scope first (every engine reads
            // every scope); this engine's own tokens are its merged views, over
            // the top.
            foreach (var pair in others.Scopes) ctx.Scopes[pair.Key] = pair.Value;
            // Every own scope is the flow's MERGED view (its own copies over the
            // shared values, names disjoint), and each host scope reads through
            // the registry.
            foreach (var pair in _engine._hostScopes) ctx.Scopes[pair.Key] = pair.Value.Source;
            ctx.Scopes["story"] = StoryScope();
            ctx.Scopes["box"] = BoxScope(box);
            ctx.Scopes["deck"] = deck != null ? (IScopeSource)DeckScope(deck) : EmptyDeckScope;
            ctx.Scopes["hand"] = held.HandEnv?.Scope;   // CachedCtx sets it per fetch
            return held;
        }

        private ExprValue Eval(Expression expr, EvalContext ctx)
        {
            try { return Expr.Evaluate(Node(expr), ctx, StoryletsDialect.Instance); }
            catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
        }

        /// <summary>Does a condition pass? <paramref name="kind"/> ("card",
        /// "deck", "hand" or "outcome") with <paramref name="of"/> and, for an
        /// outcome, <paramref name="outcome"/> name whose condition it is; the
        /// label is built only when an evaluation fails, so a deal that throws
        /// nothing allocates nothing for it.</summary>
        private bool Passes(Expression expr, EvalContext ctx, string kind, IIdentified of, IIdentified outcome = null)
        {
            if (expr == null) return true;
            try
            {
                return ConditionPasses(Eval(expr, ctx));
            }
            catch (Exception e)
            {
                // An eval error is never a silent pass: the card or deck is
                // unavailable, and the game hears of it through
                // OnError, tracing or not; the trace carries it too.
                var at = NodeLabel(kind, of, outcome);
                _engine.ReportPlayError(new PlayError
                {
                    Flow = Id,
                    Kind = "condition",
                    Node = at,
                    Source = string.IsNullOrEmpty(expr.Src) ? null : expr.Src,
                    Message = e.Message,
                });
                if (Tracing)
                {
                    Emit(new DiagnosticEvent { Where = kind == "deck" ? $"{at} gate" : $"{at} condition", Message = e.Message });
                }
                return false;
            }
        }

        /// <summary>A PlayError's Node: `card &lt;gameId&gt;`, `deck &lt;gameId&gt;`,
        /// `hand &lt;gameId&gt;` or `outcome &lt;card gameId&gt;/&lt;outcome gameId&gt;`,
        /// as the reference names them (a card's and a deck's gameId as
        /// written, a hand's and an outcome's effective one).</summary>
        private static string NodeLabel(string kind, IIdentified of, IIdentified outcome)
        {
            switch (kind)
            {
                case "hand": return $"hand {(of != null ? Model.EffectiveGameId(of) : "")}";
                case "outcome": return $"outcome {Model.EffectiveGameId(of)}/{Model.EffectiveGameId(outcome)}";
                default: return $"{kind} {of?.GameId}";
            }
        }
    }
}
