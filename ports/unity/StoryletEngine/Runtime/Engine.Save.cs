// Saving and loading the whole engine: SaveGame and LoadGame, a load previewed, one flow parked with SaveFlow,
// and HotSwap, which carries a running game onto an edited bundle.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Engine
    {
        /// <summary>Live bundle refresh: rebuild on an edited bundle with the whole
        /// run carried over, and return the replacement with the report its load
        /// produced.
        ///
        /// Standalone, that is a save and a load into a new engine, and this one
        /// is left untouched (discard it). With the game's registry the two
        /// cannot both hold the same keys, so this engine is spent afterwards
        /// (its flows closed, the replacement holding everything on the same
        /// registry): it carries its own values into the snapshot, steps out of
        /// the registry, and the replacement loads them the way a standalone save
        /// loads, so the report covers the properties the edit dropped,
        /// defaulted, or retyped, and a dropped property is dropped rather than
        /// kept. Values the game loaded that were still waiting for a flow of
        /// this engine carry across as they were, and nothing belonging to any
        /// other engine is touched. A save for another project is refused before
        /// anything moves; if the rebuild fails for any other reason, this engine
        /// takes its registrations back and is left exactly as it was.
        ///
        /// The replacement is built with a copy of the options this engine was
        /// built with, which <paramref name="change"/> (when given) edits first,
        /// so only what it sets differs: <c>HotSwap(b, o => o.Log = true)</c>
        /// keeps the Seed, the HostScopes bindings, and the rest. Registry is
        /// ignored: the replacement is on this engine's registry, or its own
        /// when this engine made its own. Re-take every flow handle from the
        /// replacement.</summary>
        public HotSwapResult HotSwap(Bundle bundle, Action<EngineOptions> change = null)
        {
            if (bundle.Content.Project != _bundle.Content.Project)
            {
                // Names the BUNDLE: there is no save in a hot swap.
                throw new StoryletError(
                    $"hotSwap: the bundle is for project \"{bundle.Content.Project}\", this engine runs \"{_bundle.Content.Project}\"");
            }
            var options = _creationOptions.Copy();
            change?.Invoke(options);
            var snapshot = SaveGame();
            var reg = _registry;
            if (_ownsRegistry)
            {
                // Its own registry: a save and a load into a new engine, as it
                // always was, and this engine is left untouched.
                options.Registry = null;
                var fresh = new Engine(bundle, options);
                return new HotSwapResult { Engine = fresh, Report = fresh.LoadGame(snapshot) };
            }
            // This engine's own values, registered or still waiting for a flow.
            var mine = new OrderedMap<string, OrderedMap<string, ExprValue>>();
            foreach (var pair in reg.Save())
            {
                if (pair.Key == "story" || pair.Key.StartsWith("storylets/", StringComparison.Ordinal)) mine.Set(pair.Key, pair.Value);
            }
            var registeredKeys = new HashSet<string>(_sharedMounts.Select(m => m.Key));
            foreach (var pair in _flows) registeredKeys.UnionWith(pair.Value.RegisteredKeys());
            var waiting = new OrderedMap<string, OrderedMap<string, ExprValue>>();
            foreach (var pair in mine)
            {
                if (!registeredKeys.Contains(pair.Key)) waiting.Set(pair.Key, pair.Value);
            }
            // Step out of the registry. The bags keep their values, so stepping
            // back in is exact.
            foreach (var m in _sharedMounts)
            {
                if (reg.Has(m.Key)) reg.Remove(m.Key);
            }
            foreach (var pair in _flows) pair.Value.ReleaseBags(false);
            Engine next = null;
            try
            {
                options.Registry = reg;
                next = new Engine(bundle, options);
                snapshot.Registry = mine;
                var report = next.LoadGame(snapshot);
                // Values that were waiting for a flow wait on, for the
                // replacement's flow of that name.
                var stillWaiting = new OrderedMap<string, OrderedMap<string, ExprValue>>();
                foreach (var pair in waiting)
                {
                    if (!reg.Has(pair.Key)) stillWaiting.Set(pair.Key, pair.Value);
                }
                if (stillWaiting.Count > 0) reg.Load(stillWaiting, keepParked: true);
                DropRun(null);
                return new HotSwapResult { Engine = next, Report = report };
            }
            catch (Exception)
            {
                TakeBack(next, mine);
                throw;
            }
        }

        /// <summary>Put this engine back in the registry after a failed hot
        /// swap. The replacement's registrations go; a constructor that failed
        /// part way parked what it had claimed, so this engine's keys are
        /// cleared of anything waiting, registered again, and its own values
        /// laid back over them (the waiting ones parked again).</summary>
        private void TakeBack(Engine failed, OrderedMap<string, OrderedMap<string, ExprValue>> mine)
        {
            var reg = _registry;
            if (failed != null)
            {
                failed.DropRun(null);
                foreach (var m in failed._sharedMounts)
                {
                    if (reg.Has(m.Key)) reg.Remove(m.Key);
                }
            }
            reg.DiscardParked("storylets/");
            foreach (var m in _sharedMounts) m.Mount();
            foreach (var pair in _flows) pair.Value.MountBags();
            // `story` may have claimed what the failed replacement parked
            // there, so it goes back to its declarations, then this engine's
            // own values over it.
            ReseedShared();
            reg.Load(mine, keepParked: true);
        }

        /// <summary>The whole engine's NON-property state, one envelope: the
        /// spent cards once, then every live flow (board, clocks, cooldowns,
        /// generator, play log) keyed by its id. Property values are the
        /// registry's: a standalone engine (one that made its own registry)
        /// carries them here under Registry, self-backed host scopes included;
        /// a game that passed a registry saves it once itself, beside each
        /// engine's envelope.</summary>
        public SaveEnvelope SaveGame()
        {
            var envelope = new SaveEnvelope
            {
                Schema = Model.SAVE_SCHEMA,
                Content = new BundleContent
                {
                    Project = _bundle.Content.Project,
                    Version = _bundle.Content.Version,
                    Hash = _bundle.Content.Hash,
                },
            };
            if (_ownsRegistry) envelope.Registry = RegistrySection();
            envelope.Shared.Spent = SpentIds();
            // In JavaScript object order: an integer-like flow id comes first,
            // as it does on every runtime, so the bytes match.
            foreach (var id in Model.JsKeyOrder(_flows.Keys)) envelope.Flows.Set(id, _flows.GetOrDefault(id).Snapshot(false));
            return envelope;
        }

        /// <summary>The registry's values in CANONICAL order, the order a load
        /// rebuilds them in: the engine-wide keys as the constructor registered
        /// them, then each flow's keys in Flows() order (each flow's own
        /// registration order), then anything else the registry holds (values
        /// still waiting for a key), as the registry lists it. The registry
        /// itself lists keys in registration order, and a flow replaced in place
        /// (OpenFlow keeps its slot in _flows) re-registers its keys at the END,
        /// so OpenFlow("a"); OpenFlow("b"); OpenFlow("a") would save b's keys
        /// before a's while a load rebuilds a's first: the same run would give
        /// different .storyletsave bytes, and a save loaded and saved again
        /// wouldn't equal itself. Order doesn't matter on READ, so a save
        /// written in another order loads the same.</summary>
        private OrderedMap<string, OrderedMap<string, ExprValue>> RegistrySection()
        {
            var all = _registry.Save();
            var output = new OrderedMap<string, OrderedMap<string, ExprValue>>();
            void Take(string key)
            {
                if (all.TryGetValue(key, out var bag) && !output.ContainsKey(key)) output.Set(key, bag);
            }
            foreach (var m in _sharedMounts) Take(m.Key);
            // Flows in the order the save's `flows` lists them, which is
            // JavaScript object order, not Flows() order: after OpenFlow("main");
            // OpenFlow("7"), the loaded engine reopens 7 first, so 7's keys come
            // first here too.
            foreach (var id in Model.JsKeyOrder(_flows.Keys)) foreach (var key in _flows.GetOrDefault(id).RegisteredKeys()) Take(key);
            foreach (var pair in all) Take(pair.Key);
            return output;
        }

        /// <summary>ONE flow's blob, to park a visit that is walking away: the
        /// same shape the envelope carries per flow, and the same shape
        /// OpenFlow's Restore option takes back. Saving the whole envelope to
        /// park one of four hundred players is wrong in cost and in meaning.
        /// Throws for a name that isn't open: a closed flow has nothing left to
        /// save.
        ///
        /// Parked whole, properties included: a parked flow's bags leave the
        /// registry when it closes, so its values have to travel with it.</summary>
        public FlowSave SaveFlow(string id)
        {
            var flow = _flows.GetOrDefault(id);
            if (flow == null) throw new StoryletError($"unknown flow \"{id}\"");
            return flow.Snapshot(true);
        }

        /// <summary>What LoadGame(envelope) would do that is not a plain
        /// restore, without doing any of it. Pure: nothing on this engine moves.
        /// A project mismatch is refused here exactly as LoadGame refuses it:
        /// it's the one thing neither call will tolerate. When the envelope carries the property values, the
        /// answer comes from a load into a scratch engine of its own, so it
        /// names the held cards the load would drop too.</summary>
        public LoadReport PreviewLoad(SaveEnvelope envelope)
        {
            RefuseUnreadableSave(envelope);
            AssertSameProject(envelope);
            var plan = PlanLoad(envelope);
            if (plan.Sections == null) return plan.Report;
            // The held cards are checked against the values the envelope
            // carries, which only a load puts in place: so the load runs on a
            // scratch engine of its own, with its own registry, and this one is
            // left as it was.
            var scratchOptions = new EngineOptions
            {
                Seed = _creationOptions.Seed,
                HostScopes = _creationOptions.HostScopes,
                OnError = _ => { },
            };
            try
            {
                return new Engine(_bundle, scratchOptions).LoadGame(envelope);
            }
            catch (Exception)
            {
                return plan.Report;
            }
        }

        /// <summary>What OpenFlow(id, { Restore = saved }) would do to a flow of
        /// that name, without doing it: the same report shape, since a visit
        /// parked under one build and resumed under the next raises the same
        /// questions. Pure.</summary>
        public LoadReport PreviewFlowRestore(string id, FlowSave saved)
        {
            var draft = new ReportDraft();
            PlanFlowRestore(id, saved, SharedClaims(except: id), draft);
            return FinishReport(_bundle.Content, _bundle.Content, new List<string> { id }, draft);
        }

        /// <summary>Restore: shared state once, then every flow REBUILT from
        /// its blob. Handles held from before the load are closed and inert
        /// (Patter's rule); take fresh ones from GetFlow()/Flows().
        ///
        /// Takes storylets/save@3, save@2 and save@1 envelopes. Property
        /// values come from the registry. An envelope that carries them (a
        /// standalone engine's, or a version 1 envelope) has them walked,
        /// cleaned, and moved into the registry here, over fresh defaults.
        /// Otherwise the game loads its registry itself, before or after this
        /// call: each flow's bags are handed back to the registry with their
        /// values, and the restored flows claim them. The report then covers
        /// only what this envelope holds; the registry's own load rule applies
        /// to the values.
        ///
        /// When the envelope carries the values, the load then checks every
        /// held card as a deal would and drops what no longer qualifies, each in
        /// the report's Evicted with the deal's reason. No trace events, and no
        /// draws: the next deal is what it would have been.
        ///
        /// Returns the report PreviewLoad would have given for this envelope:
        /// the drift tolerance that makes a load forgiving is what hides its
        /// cost, so the cost comes back with the load whether or not anybody
        /// looked first.</summary>
        public LoadReport LoadGame(SaveEnvelope envelope)
        {
            try
            {
                return LoadGameInto(envelope);
            }
            finally
            {
                // The game's own refitting load of its registry lands before this one.
                ReportRefits();
            }
        }

        private LoadReport LoadGameInto(SaveEnvelope envelope)
        {
            RefuseUnreadableSave(envelope);
            AssertSameProject(envelope);
            AssertExternalScopes();
            var plan = PlanLoad(envelope);
            if (plan.Sections != null)
            {
                // The envelope carries the values: every bag of this engine back
                // to its defaults, then the cleaned values over them.
                Reset();
                // The engine's own registry takes the save wholesale. A game's
                // registry may hold values the game loaded for other engines,
                // still waiting: add to those, never replace them.
                _registry.Load(plan.Sections, keepParked: !_ownsRegistry);
            }
            else
            {
                var keep = new HashSet<string>();
                foreach (var pair in plan.Flows) keep.Add(pair.Key);
                DropRun(keep);
            }
            foreach (var id in plan.Spent) _spent.Add(id);
            foreach (var pair in plan.Flows) Open(pair.Key, new OpenFlowOptions(), true).Restore(pair.Value);
            if (plan.Sections == null) return plan.Report;
            // With the values in place, every held card is checked as a deal
            // checks it, and what no longer qualifies goes, in the report. A
            // game that loads its own
            // registry has no values here yet: its next deal does the same.
            var report = plan.Report;
            var dropped = false;
            foreach (var pair in plan.Flows)
            {
                var flow = _flows.GetOrDefault(pair.Key);
                if (flow == null) continue;
                foreach (var e in flow.DropUnqualified())
                {
                    e.Flow = pair.Key;
                    report.Evicted.Add(e);
                    dropped = true;
                }
            }
            if (!dropped) return report;
            SortEvictions(report.Evicted);
            report.Exact = false;
            return report;
        }

        private void AssertSameProject(SaveEnvelope envelope)
        {
            if (envelope.Content.Project != _bundle.Content.Project)
            {
                throw new StoryletError(
                    $"save is for project \"{envelope.Content.Project}\", bundle is \"{_bundle.Content.Project}\"");
            }
        }
    }
}
