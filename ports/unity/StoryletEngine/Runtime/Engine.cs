// The Storylet Engine for Unity and .NET. The engine holds what every flow shares: the bundle and the lookups
// built from it, the shared properties, the host scopes and the shared one-shots that have been played. All
// play happens on a Flow. docs/architecture.md describes how the runtime fits together.
//
// The Engine class is split across files by what each part does: this file is the constructor, the flows, the
// run's log and the engine's own property surface; Engine.Save.cs saving and loading, Engine.Scopes.cs the
// registry and host scopes, Engine.Properties.cs the two sides of every property, and so on.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    /// <summary>The world and flow manager, in Patter's shape: it owns the
    /// bundle, every lookup built from it, the SHARED property bags and the
    /// host scopes (@world and the rest). ALL play happens on a Flow handle
    /// from OpenFlow(id). There's no default flow and no current flow;
    /// opening an id again REPLACES it; a closed handle is inert. GetProperty
    /// serves host scopes and shared properties only, and a path that resolves
    /// per flow throws, naming the fix. Every property bag lives in the game's
    /// one ScopeRegistry (EngineOptions.Registry), or in the engine's own when
    /// it's standalone.</summary>
    public sealed partial class Engine
    {
        internal readonly Bundle _bundle;
        private readonly double _seed;
        private readonly Action<string, int> _onReplacedFlow;
        /// <summary>The game's EngineOptions.OnError, or null to report
        /// through DefaultOnError.</summary>
        private readonly Action<PlayError> _onError;
        /// <summary>The game's EngineOptions.OnRefit, or null to report
        /// through DefaultOnRefit.</summary>
        private readonly Action<List<LoadMisfit>> _onRefit;
        internal readonly int? _logCap;

        /// <summary>Where a content error goes when the engine was built
        /// without <see cref="EngineOptions.OnError"/>: a warning on standard
        /// error, as Patterplay's goes; the Unity layer points it at
        /// Debug.LogWarning when it loads, so in a Unity game the warning lands
        /// in the Console. Read at the moment of each report, so setting it
        /// reaches engines already built.</summary>
        public static Action<PlayError> DefaultOnError = e => Console.Error.WriteLine("Storylet Engine: " + e);

        /// <summary>Report a condition a flow played through: to the game's
        /// OnError, or DefaultOnError.</summary>
        internal void ReportPlayError(PlayError error) => (_onError ?? DefaultOnError)?.Invoke(error);

        /// <summary>Where a value a refitting load put back goes when the
        /// engine was built without <see cref="EngineOptions.OnRefit"/>: a
        /// warning on standard error, which the Unity layer points at
        /// Debug.LogWarning, as it does DefaultOnError.</summary>
        public static Action<LoadMisfit> DefaultOnRefit = m => Console.Error.WriteLine(RefitMessage(m));

        /// <summary>The default warning for one value a load put back.</summary>
        public static string RefitMessage(LoadMisfit m) =>
            $"Storylet Engine: the save's {m.Scope}.{m.Name} was {(m.Value == null ? "null" : m.Value.ToJsonString())}, which no longer fits its declaration; it is back at its default";

        /// <summary>Take this engine's share of the registry's refits (its own
        /// keys and the host scopes it self-backs; another engine's stay for
        /// it) and tell the game: OnRefit, or DefaultOnRefit per value.</summary>
        internal void ReportRefits()
        {
            var misfits = _registry.TakeMisfits(scope => scope == "story" || scope.StartsWith("storylets/", StringComparison.Ordinal)
                || (_hostScopes.GetOrDefault(scope)?.SelfBacked ?? false));
            if (misfits.Count == 0) return;
            if (_onRefit != null) _onRefit(misfits);
            else foreach (var m in misfits) DefaultOnRefit?.Invoke(m);
        }

        /// <summary>The owner label on everything this engine registers: named
        /// in a clash error and carried on the registry's examiner rows.</summary>
        internal const string OwnerLabel = "Storylet Engine";

        /// <summary>The game's one registry (or the engine's own, when it is
        /// standalone).</summary>
        internal readonly ScopeRegistry _registry;
        /// <summary>True when the engine made the registry: SaveGame() then
        /// carries its values.</summary>
        private readonly bool _ownsRegistry;

        /// <summary>The registry this engine's bags live in: the game's, the very
        /// object EngineOptions.Registry passed in, or the one the engine made
        /// because it was given none. The same object for the engine's life. A
        /// HotSwap replacement built on the game's registry answers that same
        /// registry; a standalone engine's replacement makes its own.</summary>
        public ScopeRegistry Registry => _registry;

        /// <summary>The options this engine was built with: HotSwap builds its
        /// replacement from them.</summary>
        private readonly EngineOptions _creationOptions;

        private readonly OrderedMap<string, Flow> _flows = new OrderedMap<string, Flow>();
        private readonly List<Action<string, TraceEvent>> _engineTraceHandlers = new List<Action<string, TraceEvent>>();

        public Engine(Bundle bundle, EngineOptions opts = null)
        {
            // First, before anything is indexed or registered: a bundle this
            // engine can't read faithfully is refused whole, and a refusal must
            // leave the game's registry untouched.
            RefuseUnreadableBundle(bundle);
            opts = opts ?? new EngineOptions();
            _creationOptions = opts.Copy();
            _bundle = bundle;
            _seed = opts.Seed;
            _onReplacedFlow = opts.OnReplacedFlow;
            _onError = opts.OnError;
            _onRefit = opts.OnRefit;
            if (opts.Log) _logCap = opts.LogCap;
            _registry = opts.Registry ?? new ScopeRegistry();
            _ownsRegistry = opts.Registry == null;
            IndexBundle(bundle);
            BuildLadders();
            _flowDecls = BuildDeclSet(shared: false);
            _sharedDecls = BuildDeclSet(shared: true);
            _durableShared = DurableProps(_sharedDecls);
            _durableFlow = DurableProps(_flowDecls);
            _shared = BuildPartition(_sharedDecls);
            // Set-up problems found while building, reported as the
            // constructor ends, when the engine can report.
            var setup = new List<(string Node, string Message)>();
            MountSharedScopes(opts.HostScopes ?? new Dictionary<string, IHostScope>(), setup);
            // The shared bags claimed values the game may have loaded first.
            ReportRefits();
            // Last, so the game's handler and the decision log hear about an
            // engine that is ready to be asked.
            foreach (var problem in setup) ReportSetup(problem.Node, problem.Message);
        }

        /// <summary>Report a set-up problem (a "setup" PlayError, which belongs
        /// to no flow): to the game's OnError, and to the decision log.</summary>
        private void ReportSetup(string node, string message)
        {
            ReportPlayError(new PlayError { Flow = "", Kind = "setup", Node = node, Message = message });
            EmitEngine("", new DiagnosticEvent { Where = "setup", Message = message }, null);
        }

        /// <summary>Every shared bag back to its declared defaults, in place (the
        /// registry keeps them registered), the self-backed host scopes
        /// included.</summary>
        private void ReseedShared()
        {
            _shared.Story.Reseed(_sharedDecls.Story);
            foreach (var kind in OwnedScopes)
            {
                var decls = _sharedDecls.Kind(kind);
                foreach (var pair in KindOf(_shared, kind))
                {
                    pair.Value.Reseed(decls.GetOrDefault(pair.Key) ?? new List<PropertyDecl>());
                }
            }
            foreach (var pair in _hostScopes)
            {
                if (pair.Value.SelfBacked) _registry.ReseedOwned(pair.Key, SelfBackedDecls(pair.Value.Spec));
            }
        }

        // --- flows (Patter's surface, name for name) ---------------------------

        /// <summary>Open (or REPLACE) the named flow. An existing id's flow is
        /// closed first: opening a name again resets that name's whole per-flow
        /// state, and shared state is untouched. There's no default flow:
        /// "main" is a convention, not an engine rule.</summary>
        public Flow OpenFlow(string id, OpenFlowOptions opts = null)
        {
            return Open(id, opts ?? new OpenFlowOptions(), false);
        }

        /// <summary>OpenFlow, and LoadGame's rebuild. <paramref name="claim"/>
        /// says the new flow's bags take the values the registry holds for them
        /// (a load); a fresh open is a reset of that name, so anything waiting
        /// for it is discarded first.</summary>
        private Flow Open(string id, OpenFlowOptions opts, bool claim)
        {
            if (opts.Durable != null && opts.Restore != null)
            {
                throw new StoryletError($"openFlow \"{id}\": restore and durable cannot be given together; "
                    + "a restore already carries the flow's durable state");
            }
            // A pocket is checked and planned before the name is touched, so a
            // refusal, and anything the plan finds, leaves the flow already
            // open as it was.
            var pocket = opts.Durable != null ? PlanPocket(id, opts.Durable) : default;
            AssertExternalScopes();
            // The world's claims WITHOUT this name, taken before the replace: a
            // resume competes with the other flows, never with the flow it's
            // replacing (which is about to release everything).
            var otherClaims = opts.Restore != null ? SharedClaims(except: id) : null;
            Retire(id);
            if (!claim) _registry.DiscardParked(FlowPrefix(id));
            var flow = new Flow(this, id, opts.Seed ?? _seed);
            _flows.Set(id, flow);
            if (opts.Restore != null)
            {
                var draft = new ReportDraft();
                var clean = PlanFlowRestore(id, opts.Restore, otherClaims, draft);
                flow.Restore(clean);
                if (opts.OnRestoreReport != null)
                {
                    opts.OnRestoreReport(FinishReport(_bundle.Content, _bundle.Content, new List<string> { id }, draft));
                }
            }
            if (pocket.Plan != null)
            {
                flow.WriteDurable(pocket.Plan);
                opts.OnRestoreReport?.Invoke(FinishReport(_bundle.Content, opts.Durable.Content, new List<string> { id }, pocket.Draft));
            }
            return flow;
        }

        /// <summary>Check a flow's durable half and plan what it will write,
        /// changing nothing.</summary>
        private (DurablePlan Plan, ReportDraft Draft) PlanPocket(string id, DurableSave save)
        {
            AssertDurable(save);
            var draft = new ReportDraft();
            return (PlanDurable(_durableFlow, _durableFlowCards, save, id, draft), draft);
        }

        /// <summary>Close the open flow of this name, if there is one, keeping
        /// its place in the order. Flows() lists, and SaveGame writes, flows in
        /// that order, and every runtime keeps a replaced name where it was, so
        /// the same run saves the same bytes everywhere. (The registry can't
        /// keep a key's place, so SaveGame puts its section in flow order
        /// itself: see RegistrySection.)</summary>
        private void Retire(string id)
        {
            var existing = _flows.GetOrDefault(id);
            if (existing == null) return;
            // Said BEFORE the old flow goes inert, while its board can still be read.
            int dealt = 0;
            foreach (var _ in existing.HeldCardIds()) dealt++;
            if (dealt > 0) _onReplacedFlow?.Invoke(id, dealt);
            existing.MarkClosed();
        }

        public Flow GetFlow(string id)
        {
            return _flows.GetOrDefault(id);
        }

        /// <summary>Every live flow, in open order.</summary>
        public List<Flow> Flows()
        {
            var outList = new List<Flow>();
            foreach (var pair in _flows) outList.Add(pair.Value);
            return outList;
        }

        /// <summary>Close the named flow: its handle goes INERT, and every verb
        /// on it throws, so a dropped but still held handle can never write
        /// shared state. An unknown id is quietly ignored.</summary>
        public void CloseFlow(string id)
        {
            var flow = _flows.GetOrDefault(id);
            if (flow == null) return;
            _flows.Remove(id);
            flow.MarkClosed();
        }

        internal void DropFlow(string id, Flow flow)
        {
            if (_flows.GetOrDefault(id) == flow) _flows.Remove(id);
        }

        /// <summary>Close every flow and reseed the shared state to its defaults
        /// (the self-backed host scopes included; a host-bound one is the host's
        /// and is not touched, and so is one the game registered).</summary>
        public void Reset()
        {
            DropRun(null);
            ReseedShared();
            // Values loaded for bags nobody has claimed yet are the old run's
            // too: a flow opened after the reset must not pick them up. Other
            // engines' stay.
            _registry.DiscardParked("storylets/");
        }

        /// <summary>End the run: clear the log, close every flow, forget spent
        /// cards. Each flow's bags leave the registry; <paramref name="keepFlows"/> names the
        /// flows whose values are kept there for the flow that replaces them (a
        /// load into the game's registry).</summary>
        private void DropRun(HashSet<string> keepFlows)
        {
            // The log lasts as long as a run and isn't saved; a reset is a new
            // run.
            _engineLog.Clear();
            foreach (var pair in _flows)
            {
                pair.Value.ReleaseBags(keepFlows != null && keepFlows.Contains(pair.Key));
                pair.Value.MarkClosed();
            }
            _flows.Clear();
            _spent.Clear();
        }

        // --- shared cards ----------------------------------------------------------

        /// <summary>The shared one-shots that have been played, by card id: out
        /// of the world for every flow. The claims ledger is worked out from
        /// the live boards and needs no storage; this is kept, and rides the
        /// save's shared half.</summary>
        private readonly HashSet<string> _spent = new HashSet<string>();

        // --- the run's log ---------------------------------------------------------

        /// <summary>Every flow's events in one ordered stream, each tagged with
        /// its flow. Opt in with the same Log option the flow logs use; capped
        /// the same way. A flow's own log can't show what another flow did to
        /// shared state, so a run is read here.</summary>
        private List<EngineLogEntry> _engineLog = new List<EngineLogEntry>();
        private int _engineSeq;

        public IReadOnlyList<EngineLogEntry> Log() { return _engineLog; }

        public void ClearLog() { _engineLog.Clear(); }

        internal bool IsTaken(string cardId) { return _spent.Contains(cardId); }

        /// <summary>Take a shared one-shot out of the world, as its play does.
        /// Keyed by internal id. A host carries spends across a run with
        /// SaveDurable and LoadDurable, which speak gameIds and check that the
        /// card is still one that may be carried.</summary>
        internal void MarkTaken(string cardId) { _spent.Add(cardId); }

        private List<string> SpentIds()
        {
            var ids = new List<string>();
            foreach (var id in _spent) ids.Add(CardKey(id));
            ids.Sort(StringComparer.Ordinal);
            return ids;
        }

        /// <summary>Shared claims across every LIVE flow: card id to the number
        /// of hands holding it. Worked out each time, which is what makes
        /// CloseFlow and an OpenFlow replace release what a flow was holding:
        /// its board leaves the count with it.
        ///
        /// With <paramref name="except"/>, that flow is left out: what the REST
        /// of the world holds, which is the question a resume under that name
        /// has to ask.</summary>
        internal Dictionary<string, int> SharedClaims(string except = null)
        {
            var counts = new Dictionary<string, int>();
            foreach (var pair in _flows)
            {
                if (except != null && pair.Key == except) continue;
                foreach (var cardId in pair.Value.HeldCardIds())
                {
                    counts.TryGetValue(cardId, out var n);
                    counts[cardId] = n + 1;
                }
            }
            return counts;
        }

        // --- the engine's property surface -----------------------------------------

        /// <summary>Read shared state by path: "world.x" (any host scope's, such
        /// as "player.hp"), "story.gold" (when shared), "box.village.heat" (when
        /// shared). The owner segment is its GAMEID. A path that resolves PER
        /// FLOW throws, naming the fix: read it on a Flow.</summary>
        public ExprValue GetProperty(string path)
        {
            path = PropertyPath(path);
            var parts = path.Split('.');
            var host = HostScopeOf(parts);
            if (host != null)
            {
                var hv = HostGet(host, parts[1]);
                if (hv == null) throw new StoryletError($"no property at \"{path}\"");
                return hv;
            }
            // Another engine's game-wide scope (`patter.gold`): every engine
            // reads every scope.
            if (IsOtherScope(parts))
            {
                var ov = _registry.Get(parts[0], parts[1]);
                if (ov == null) throw new StoryletError($"no property at \"{path}\"");
                return ov;
            }
            if (parts.Length == 2 && parts[0] == "story")
            {
                var sv = _shared.Story.Get(parts[1]);
                if (sv != null) return sv;
                foreach (var d in _flowDecls.Story)
                {
                    if (d.Name == parts[1]) throw new StoryletError($"\"{path}\" is per-flow state - read it on a Flow, not the Engine");
                }
                throw new StoryletError($"no property at \"{path}\"");
            }
            if (parts.Length == 3 && IsOwnedKind(parts[0]))
            {
                var kind = parts[0];
                var segment = parts[1];
                var name = parts[2];
                var id = OwnerOrThrow(kind, segment, name, out var legacy);
                if (legacy) Diagnose(LegacyAddressMessage(kind, segment, name));
                var sharedKind = KindOf(_shared, kind);
                var flowDecls = FlowDeclsOf(kind);
                var bag = sharedKind.GetOrDefault(id);
                if (bag != null)
                {
                    var v = bag.Get(name);
                    if (v != null) return v;
                }
                var decls = flowDecls.GetOrDefault(id);
                if (decls != null)
                {
                    foreach (var d in decls)
                    {
                        if (d.Name == name) throw new StoryletError($"\"{path}\" is per-flow state - read it on a Flow, not the Engine");
                    }
                }
                if (bag == null && decls == null) throw new StoryletError($"no {kind} store \"{segment}\"");
                throw new StoryletError($"no property at \"{path}\"");
            }
            throw new StoryletError($"bad property path \"{path}\"");
        }

        /// <summary>Other engines' scopes the content names (Bundle.ExternalScopes),
        /// in listed order: the first one the registry does not hold refuses the
        /// open or the load, before anything changes. Content that names another
        /// engine's scope needs that engine on this registry; without it every
        /// read of the scope would answer false and every write would fail, so
        /// the engine says so where the game starts playing, not partway through
        /// a run.</summary>
        private void AssertExternalScopes()
        {
            if (_bundle.ExternalScopes == null) return;
            foreach (var token in _bundle.ExternalScopes)
            {
                if (!_registry.Has(token))
                    throw new StoryletError($"this content names @{token}, which no engine on this registry registered: "
                        + "give every engine the game's one registry");
            }
        }

        /// <summary>The engine's own surface has no flow, so an engine-level
        /// diagnostic carries the EMPTY flow id, as a LoadReport's shared half
        /// carries no flow. It reaches the run log and the engine's trace
        /// subscribers; there's nowhere else for it to go, and it fires only on
        /// a legacy address.</summary>
        private void Diagnose(string message)
        {
            EmitEngine("", new DiagnosticEvent { Where = "property address", Message = message }, null);
        }

        /// <summary>Write shared state by path, as the game: the paths
        /// GetProperty reads, plus another engine's scope. A value that doesn't
        /// fit its declaration is refused; a per-flow path throws, naming the
        /// fix.</summary>
        public void SetProperty(string path, ExprValue value)
        {
            path = PropertyPath(path);
            var parts = path.Split('.');
            var host = HostScopeOf(parts);
            if (host != null)
            {
                CheckHostWrite(path, parts, null, value);
                if (!host.CanSet) throw new StoryletError($"@{host.Token} is read-only here: the host bound no write");
                HostSet(host, parts[1], value, isHost: true);
                return;
            }
            if (IsOtherScope(parts))
            {
                try { _registry.Set(parts[0], parts[1], value, host: true); }
                catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
                return;
            }
            // Reuse the read side's routing: a per-flow or unknown path throws
            // the same message before anything is written, and a legacy address
            // says so exactly once. The read did the diagnosing, so this second
            // resolve is silent.
            GetProperty(path);
            PropertyBag bag;
            if (parts.Length == 2)
            {
                CheckHostWrite(path, parts, null, value);
                bag = _shared.Story;
            }
            else
            {
                TryResolveOwner(parts[0], parts[1], out var id, out _);
                CheckHostWrite(path, parts, id, value);
                bag = KindOf(_shared, parts[0]).GetOrDefault(id);
            }
            // A HOST write, in any scope: subscribers don't hear it, the audit
            // hook does, and a Writable == false never refuses it. That flag is
            // the story's promise about its own outcomes, and this is the game
            // speaking.
            bag.Set(parts[parts.Length - 1], value, silent: true, reason: "host setProperty", host: true);
        }

        /// <summary>A two-part path whose token is a scope another engine (or the
        /// game) registered: `patter.gold`. The host scopes the bundle declares
        /// and @story are this engine's own and route as they always did.</summary>
        internal bool IsOtherScope(string[] parts)
        {
            return parts.Length == 2 && parts[0] != "story" && !_hostScopes.ContainsKey(parts[0]) && _registry.Has(parts[0]);
        }

        /// <summary>The shared surface as examiner rows: the host scopes (read
        /// through their resolvers), then the shared bags. Per-flow rows are
        /// each Flow's.</summary>
        public List<PropertyRow> ListProperties()
        {
            var rows = new List<PropertyRow>();
            AddHostRows(rows);
            // The bag composes each row's address from its own PathPrefix, so
            // this copies nothing: the row arrives addressed.
            void Add(string prefix, PropertyBag bag)
            {
                foreach (var row in bag.Rows())
                {
                    rows.Add(row);
                }
            }
            Add("story", _shared.Story);
            foreach (var kind in OwnedScopes)
            {
                foreach (var pair in KindOf(_shared, kind)) Add(AddressOf(kind, pair.Key), pair.Value);
            }
            return rows;
        }

        /// <summary>The SHARED bags with their address prefixes, for the state
        /// logger. A host scope's store is the game's own, so the game mounts it
        /// itself.</summary>
        public List<BagMount> ListBags()
        {
            var mounts = new List<BagMount> { new BagMount { Prefix = "story", Bag = _shared.Story } };
            foreach (var kind in OwnedScopes)
            {
                foreach (var pair in KindOf(_shared, kind))
                {
                    mounts.Add(new BagMount { Prefix = AddressOf(kind, pair.Key), Bag = pair.Value });
                }
            }
            return mounts;
        }

        /// <summary>Every flow's trace in one stream, each event tagged with its
        /// flow id, for tools. Returns the unsubscribe.</summary>
        public Action SubscribeTrace(Action<string, TraceEvent> handler)
        {
            // Once per handler, delivered from a copy, as Flow's.
            if (!_engineTraceHandlers.Contains(handler)) _engineTraceHandlers.Add(handler);
            return () => _engineTraceHandlers.Remove(handler);
        }

        internal bool EngineTracing => _engineTraceHandlers.Count > 0;

        internal void EmitEngine(string flowId, TraceEvent evt, double? turn)
        {
            // Retain first, then notify: the run's log is the record,
            // subscribers are the live view, and a handler that reads Log()
            // should see its own event.
            if (_logCap.HasValue)
            {
                _engineLog.Add(new EngineLogEntry { Event = evt, Flow = flowId, Seq = _engineSeq++, Turn = turn });
                if (_engineLog.Count > _logCap.Value)
                {
                    _engineLog.RemoveRange(0, _engineLog.Count - _logCap.Value);
                }
            }
            foreach (var handler in _engineTraceHandlers.ToArray()) handler(flowId, evt);
        }
    }
}
