// An outcome's writes. A play is all or nothing, so each change target is resolved and checked first
// (PlanWrite), writing nothing; then every value is worked out against the state before the play; then the
// writes land (LandWrite). A refusal only the landing can meet puts back what the earlier writes replaced
// (UndoWrite).

using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Flow
    {
        /// <summary>One change, resolved and checked but not yet landed. Path is
        /// where it will land, in the address grammar, for the trace.</summary>
        private sealed class WritePlan
        {
            public string Kind;     // "host" | "bag" | "scope"
            public string Name;
            public string Path;
            public Engine.HostScopeState Host; // Kind "host"
            public PropertyBag Bag; // Kind "bag"
            public string Scope;    // Kind "scope": another engine's token
        }

        // \z rather than $: a .NET `$` also matches before a final newline,
        // which JavaScript's doesn't, so "@story.gold\n" would be a target here
        // and a refusal on every other runtime.
        private static readonly Regex ChangeTarget = new Regex(@"^@([a-z][a-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_-]*)\z");

        /// <summary>One change as it landed: the target as the outcome wrote
        /// it, its plan, the value written and the value it replaced.</summary>
        private struct LandedWrite
        {
            public string Target;
            public WritePlan Plan;
            public ExprValue Value;
            public ExprValue Prev;
        }

        /// <summary>Land an outcome's changes, all or nothing. Every target is
        /// planned and checked first, so a refusal the engine can know in
        /// advance lands nothing; every value is worked out against the state
        /// before the play; then the writes land, and a refusal as one lands
        /// puts back what the earlier ones replaced. A play with no outcome has
        /// nothing to write.</summary>
        private List<LandedWrite> ApplyChanges(Outcome outcome, CardEntry entry, HandEnv handEnv, EvalContext ctx)
        {
            var changes = outcome?.Changes ?? new OrderedMap<string, Expression>();
            var plans = new List<WritePlan>();
            foreach (var change in changes) plans.Add(PlanWrite(change.Key, entry, handEnv));
            var values = new List<ExprValue>();
            foreach (var change in changes) values.Add(Eval(change.Value, ctx));
            var prevs = new List<ExprValue>();
            try
            {
                for (int i = 0; i < plans.Count; i++) prevs.Add(LandWrite(plans[i], values[i]));
            }
            catch
            {
                for (int i = prevs.Count - 1; i >= 0; i--) UndoWrite(plans[i], prevs[i]);
                throw;
            }
            var landed = new List<LandedWrite>(plans.Count);
            int k = 0;
            foreach (var change in changes)
            {
                landed.Add(new LandedWrite { Target = change.Key, Plan = plans[k], Value = values[k], Prev = prevs[k] });
                k++;
            }
            return landed;
        }

        /// <summary>The bag that declares one change's name: the flow's own when
        /// the property is per flow, the shared one when it's shared. Throws,
        /// landing nothing, when no bag declares it or its declaration is
        /// writable: false.</summary>
        private WritePlan PlanBag(string kind, string ownerId, string name, string path)
        {
            var bag = DeclaringBag(HalvesOf(kind, ownerId), name, path);
            // The kernel would refuse this at Set, with this text; asked here so
            // the refusal comes before any of the play's writes has landed.
            foreach (var d in bag.Declarations())
            {
                if (d.Name == name && d.Writable == false) throw new StoryletError($"'{name}' is read-only");
            }
            return new WritePlan { Kind = "bag", Bag = bag, Name = name, Path = path };
        }

        /// <summary>Resolve and check one change target, writing nothing. Every
        /// refusal the engine can know in advance is met here, so a play checks
        /// all its targets before any write lands.</summary>
        private WritePlan PlanWrite(string target, CardEntry entry, HandEnv handEnv)
        {
            var match = ChangeTarget.Match(target);
            if (!match.Success) throw new StoryletError($"bad change target \"{target}\"");
            var scope = match.Groups[1].Value;
            var name = match.Groups[2].Value;
            var host = _engine._hostScopes.GetOrDefault(scope);
            if (host != null)
            {
                if (!host.CanSet) throw new StoryletError($"@{scope}.{name} cannot be written: the host bound @{scope} read-only");
                // The story's own promise, kept here because here is where the
                // story writes. It's asked before the seam, so an outcome never
                // reaches a self-backed bag (which would let a host write past
                // it) or a bound resolver (which can't tell the two apart). The
                // game's SetProperty never comes this way. Patterplay refuses
                // the same write.
                if (Engine.HostReadOnly(host.Spec, name)) throw new StoryletError($"'@{scope}.{name}' is read-only (writable: false)");
                return new WritePlan { Kind = "host", Host = host, Name = name, Path = $"{scope}.{name}" };
            }
            switch (scope)
            {
                case "story": return PlanBag("story", null, name, $"story.{name}");
                case "box": return PlanBag("box", entry.Box.Id, name, $"{Address("box", entry.Box.Id)}.{name}");
                case "deck": return PlanBag("deck", entry.Deck.Id, name, $"{Address("deck", entry.Deck.Id)}.{name}");
                case "hand":
                {
                    // A composed @hand name writes back to where it came from. A
                    // chosen tag or a criterion is a tag's name, not state, so it
                    // can't be written.
                    if (!handEnv.Sources.TryGetValue(name, out var source))
                    {
                        throw new StoryletError($"@hand.{name} is not composed in this ask");
                    }
                    if (source.Kind == "criteria")
                    {
                        throw new StoryletError($"@hand.{name} is a chosen tag / criteria name and cannot be written");
                    }
                    return PlanBag(source.Kind, source.Id, name, $"{Address(source.Kind, source.Id)}.{name}");
                }
                default:
                {
                    // Another engine's game-wide scope (`@patter.x`): a card may
                    // write it, and the registry keeps that engine's rules. A
                    // read-only property is refused as the write lands, and the
                    // play then puts back what it had written. This is the story
                    // writing, so it isn't flagged as the host.
                    if (_engine._registry.Has(scope)) return new WritePlan { Kind = "scope", Scope = scope, Name = name, Path = $"{scope}.{name}" };
                    if (_engine._bundle.ExternalScopes != null && _engine._bundle.ExternalScopes.Contains(scope))
                    {
                        throw new StoryletError($"@{scope}.{name} cannot be written: no engine on this registry registered @{scope}");
                    }
                    throw new StoryletError($"bad change target scope \"@{scope}\"");
                }
            }
        }

        /// <summary>Land one planned change, as the story, so the bag's
        /// subscribers hear it. Returns the value it replaced, for the log's
        /// "0 -> 1".</summary>
        private ExprValue LandWrite(WritePlan plan, ExprValue value)
        {
            switch (plan.Kind)
            {
                case "host":
                {
                    var prev = _engine.HostGet(plan.Host, plan.Name);
                    _engine.HostSet(plan.Host, plan.Name, value);
                    return prev;
                }
                case "bag":
                {
                    try { return plan.Bag.Set(plan.Name, value).Prev; }
                    catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
                }
                default:
                {
                    var reg = _engine._registry;
                    var prev = reg.Get(plan.Scope, plan.Name);
                    try { reg.Set(plan.Scope, plan.Name, value); }
                    catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
                    return prev;
                }
            }
        }

        /// <summary>Put back what one landed change replaced, when a LATER change
        /// in the same play was refused as it landed (a refusal no plan could see
        /// coming: another engine's read-only property, a host resolver that
        /// throws). Silent and as the host, since this is the engine undoing
        /// itself, not the story writing.</summary>
        private void UndoWrite(WritePlan plan, ExprValue prev)
        {
            if (prev == null) return;
            switch (plan.Kind)
            {
                case "host": _engine.HostSet(plan.Host, plan.Name, prev, isHost: true); return;
                case "bag": plan.Bag.Set(plan.Name, prev, silent: true, reason: "play refused", host: true); return;
                default: _engine._registry.Set(plan.Scope, plan.Name, prev, host: true); return;
            }
        }
    }
}
