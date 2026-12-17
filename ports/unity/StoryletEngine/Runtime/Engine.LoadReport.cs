// The report a load gives: every saved value that no longer fits, every declared value the save lacks, and
// every held card or cooldown it couldn't put back, each sorted so every runtime reports the same.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Engine
    {
        // --- the load report ----------------------------------------------------
        //
        // One walk, two entry points. PreviewLoad runs it and returns the
        // report; LoadGame runs it, returns the same report and then applies the
        // CLEANED blob the walk produced. Two implementations of "what does this
        // save cost" would drift the first time one of them was fixed, so there
        // is one, and the apply half consumes its output rather than repeating
        // its decisions.

        /// <summary>The report under construction: unsorted, until FinishReport
        /// orders it.</summary>
        private sealed class ReportDraft
        {
            public readonly List<LoadEviction> Evicted = new List<LoadEviction>();
            public readonly List<LoadCooldown> DroppedCooldowns = new List<LoadCooldown>();
            public readonly List<string> DroppedSpent = new List<string>();
            public readonly List<LoadProperty> DroppedProperties = new List<LoadProperty>();
            public readonly List<LoadProperty> DefaultedProperties = new List<LoadProperty>();
            public readonly List<LoadProperty> RetypedProperties = new List<LoadProperty>();
        }

        /// <summary>The sort key separator: a UNIT SEPARATOR, because it cannot
        /// occur in an id, a gameId or a property name.</summary>
        private const string SortSep = "\u001f";

        /// <summary>Walk one bag's worth of saved values against one bag's worth
        /// of declarations: report the orphans, the newcomers and the misfits,
        /// and return the values that survive.</summary>
        private static OrderedMap<string, ExprValue> WalkScope(
            List<PropertyDecl> decls,
            OrderedMap<string, ExprValue> saved,
            Func<string, string> path,
            string flow,
            ReportDraft draft)
        {
            var byName = new Dictionary<string, PropertyDecl>();
            if (decls != null) foreach (var d in decls) byName[d.Name] = d;
            var clean = new OrderedMap<string, ExprValue>();
            if (saved != null)
            {
                foreach (var pair in saved)
                {
                    if (!byName.TryGetValue(pair.Key, out var decl))
                    {
                        draft.DroppedProperties.Add(new LoadProperty { Flow = flow, Path = path(pair.Key) });
                        continue;
                    }
                    if (!ValueFit.Fits(decl, pair.Value))
                    {
                        draft.RetypedProperties.Add(new LoadProperty { Flow = flow, Path = path(pair.Key) });
                        continue;
                    }
                    clean.Set(pair.Key, pair.Value);
                }
            }
            if (decls != null)
            {
                foreach (var d in decls)
                {
                    if (saved == null || !saved.ContainsKey(d.Name))
                    {
                        draft.DefaultedProperties.Add(new LoadProperty { Flow = flow, Path = path(d.Name) });
                    }
                }
            }
            return clean;
        }

        /// <summary>The same walk over all five scopes of one partition. An
        /// owner the save carries and the build no longer has drops whole (its
        /// bag is gone, so its values have nowhere to land); an owner the build
        /// has and the save lacks keeps every default.</summary>
        private PropsPartition WalkPartition(DeclSet decls, PropsPartition values, string flow, ReportDraft draft)
        {
            var outP = new PropsPartition();
            outP.Story = WalkScope(decls.Story, values?.Story, n => "story." + n, flow, draft);
            foreach (var kind in OwnedScopes)
            {
                var declKind = decls.Kind(kind);
                var savedKind = SavedKind(values, kind);
                var ids = new List<string>();
                var seen = new HashSet<string>();
                foreach (var key in declKind.Keys) if (seen.Add(key)) ids.Add(key);
                if (savedKind != null) foreach (var key in savedKind.Keys) if (seen.Add(key)) ids.Add(key);
                ids.Sort(StringComparer.Ordinal);
                var target = SavedKind(outP, kind);
                foreach (var id in ids)
                {
                    // The report's Path is exactly what ListProperties() prints
                    // and what SetProperty takes: one grammar, so an operator
                    // reading a hot-swap report can paste the address straight
                    // back in.
                    var prefix = AddressOf(kind, id) + ".";
                    var savedBag = savedKind != null ? savedKind.GetOrDefault(id) : null;
                    target.Set(id, WalkScope(declKind.GetOrDefault(id), savedBag, n => prefix + n, flow, draft));
                }
            }
            return outP;
        }

        /// <summary>A report's evictions in their one order: flow, hand, card,
        /// reason. FinishReport's, and LoadGame's again once its check of the
        /// held cards has added to them.</summary>
        private static void SortEvictions(List<LoadEviction> evicted)
        {
            evicted.Sort((a, b) => string.CompareOrdinal(
                string.Join(SortSep, a.Flow, a.Hand, a.Card, a.Reason),
                string.Join(SortSep, b.Flow, b.Hand, b.Card, b.Reason)));
        }

        /// <summary>Order the draft and answer the identity questions. `saved` is
        /// the content block the save carries; for a single-flow restore there is
        /// none, so the caller passes the bundle's own and no drift is
        /// reported.</summary>
        private static LoadReport FinishReport(BundleContent bundle, BundleContent saved, List<string> flows, ReportDraft draft)
        {
            SortEvictions(draft.Evicted);
            draft.DroppedCooldowns.Sort((a, b) => string.CompareOrdinal(
                string.Join(SortSep, a.Flow, a.Card), string.Join(SortSep, b.Flow, b.Card)));
            draft.DroppedSpent.Sort(StringComparer.Ordinal);
            Comparison<LoadProperty> byPath = (a, b) => string.CompareOrdinal(
                string.Join(SortSep, a.Flow ?? "", a.Path), string.Join(SortSep, b.Flow ?? "", b.Path));
            draft.DroppedProperties.Sort(byPath);
            draft.DefaultedProperties.Sort(byPath);
            draft.RetypedProperties.Sort(byPath);
            var drift = saved.Version != bundle.Version || saved.Hash != bundle.Hash;
            return new LoadReport
            {
                // Flows is what the load restores, not something it had to
                // change, so it never makes a report inexact.
                Exact = !drift && draft.Evicted.Count == 0 && draft.DroppedCooldowns.Count == 0
                    && draft.DroppedSpent.Count == 0 && draft.DroppedProperties.Count == 0
                    && draft.DefaultedProperties.Count == 0 && draft.RetypedProperties.Count == 0,
                Project = bundle.Project,
                Version = new LoadIdentity { Saved = saved.Version, Bundle = bundle.Version },
                Hash = new LoadIdentity { Saved = saved.Hash, Bundle = bundle.Hash },
                Flows = flows,
                Evicted = draft.Evicted,
                DroppedCooldowns = draft.DroppedCooldowns,
                DroppedSpent = draft.DroppedSpent,
                DroppedProperties = draft.DroppedProperties,
                DefaultedProperties = draft.DefaultedProperties,
                RetypedProperties = draft.RetypedProperties,
            };
        }
    }
}
