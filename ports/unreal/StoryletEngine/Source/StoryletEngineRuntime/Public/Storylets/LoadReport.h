// The load report: what a load, a restore or a durable half couldn't put back as it was, drafted as the
// walk goes and sorted at the end. One walk serves both entry points: previewLoad runs it and returns the
// report, and loadGame runs it, returns the same report, then applies the CLEANED values the walk produced.
// Two implementations of "what does this save cost" would drift the first time one of them was fixed.
// Mirrors the JS runtime's load-report.ts.
#pragma once

#include <algorithm>
#include <string>
#include <unordered_map>
#include <vector>

#include "Storylets/Addresses.h"
#include "Storylets/Bundle.h"
#include "Storylets/Internals.h"

namespace storylets
{
    namespace detail
    {
        /** The report under construction: unsorted, until FinishReport orders it. */
        struct ReportDraft
        {
            std::vector<LoadEviction> evicted;
            std::vector<LoadCooldown> droppedCooldowns;
            std::vector<std::string> droppedSpent;
            std::vector<LoadProperty> droppedProperties;
            std::vector<LoadProperty> defaultedProperties;
            std::vector<LoadProperty> retypedProperties;
        };

        /** The sort key separator: a UNIT SEPARATOR, because it can't occur in
         *  an id, a gameId or a property name. */
        inline const char* const ReportSep = "\x1f";

        inline std::string JoinKey(const std::vector<std::string>& parts)
        {
            std::string out;
            for (size_t i = 0; i < parts.size(); ++i)
            {
                if (i) out += ReportSep;
                out += parts[i];
            }
            return out;
        }

        /** Evictions in report order: by flow, hand, card, then reason. */
        inline void SortEvictions(std::vector<LoadEviction>& evicted)
        {
            std::sort(evicted.begin(), evicted.end(),
                [](const LoadEviction& a, const LoadEviction& b)
                {
                    return JoinKey({a.flow, a.hand, a.card, a.reason}) < JoinKey({b.flow, b.hand, b.card, b.reason});
                });
        }

        /** Walk one bag's worth of saved values against one bag's worth of
         *  declarations: report the orphans, the newcomers and the misfits, and
         *  return the values that survive. Whether a saved value still fits its
         *  declaration is the kernel's ValueFits, shared with Patterplay. */
        inline OrderedMap<std::string, StoryletValue> WalkScope(
            const std::vector<PropertyDecl>* decls,
            const OrderedMap<std::string, StoryletValue>* saved,
            const std::string& prefix, const std::string& flow, ReportDraft& draft)
        {
            std::unordered_map<std::string, const PropertyDecl*> byName;
            if (decls) for (const auto& d : *decls) byName[d.name] = &d;
            OrderedMap<std::string, StoryletValue> clean;
            if (saved)
            {
                for (const auto& pair : *saved)
                {
                    auto found = byName.find(pair.first);
                    if (found == byName.end())
                    {
                        draft.droppedProperties.push_back(LoadProperty{flow, prefix + pair.first});
                        continue;
                    }
                    if (!wildwinter::expr::ValueFits(*found->second, pair.second))
                    {
                        draft.retypedProperties.push_back(LoadProperty{flow, prefix + pair.first});
                        continue;
                    }
                    clean.set(pair.first, pair.second);
                }
            }
            if (decls)
            {
                for (const auto& d : *decls)
                {
                    if (!saved || !saved->contains(d.name))
                    {
                        draft.defaultedProperties.push_back(LoadProperty{flow, prefix + d.name});
                    }
                }
            }
            return clean;
        }

        /** The scope walk over all five scopes of one partition. */
        inline PropsPartition WalkPartition(const OwnerIndexes& owners, const FlowDecls& decls,
            const PropsPartition* values, const std::string& flow, ReportDraft& draft)
        {
            PropsPartition out;
            out.story = WalkScope(&decls.story, values ? &values->story : nullptr, "story.", flow, draft);
            struct KindView
            {
                const char* name;
                const OrderedMap<std::string, std::vector<PropertyDecl>>* decls;
                const OrderedMap<std::string, OrderedMap<std::string, StoryletValue>>* saved;
                OrderedMap<std::string, OrderedMap<std::string, StoryletValue>>* out;
            };
            const KindView kinds[] = {
                {"box", &decls.box, values ? &values->box : nullptr, &out.box},
                {"deck", &decls.deck, values ? &values->deck : nullptr, &out.deck},
                {"hand", &decls.hand, values ? &values->hand : nullptr, &out.hand},
                {"value", &decls.value, values ? &values->value : nullptr, &out.value},
            };
            for (const auto& kind : kinds)
            {
                // An owner the save carries and the build no longer has drops whole
                // (its bag is gone, so its values have nowhere to land); an owner the
                // build has and the save lacks keeps every default.
                std::vector<std::string> ids = kind.decls->keys();
                if (kind.saved)
                {
                    for (const auto& id : kind.saved->keys())
                    {
                        if (!kind.decls->contains(id)) ids.push_back(id);
                    }
                }
                std::sort(ids.begin(), ids.end());
                for (const auto& id : ids)
                {
                    // The report's `path` is exactly what listProperties() prints
                    // and what setProperty takes: one grammar, so an operator
                    // reading a hot-swap report can paste the address straight
                    // back in. An owner the build no longer has keeps its id.
                    const std::string prefix = AddressOf(owners, kind.name, id) + ".";
                    kind.out->set(id, WalkScope(kind.decls->get(id),
                        kind.saved ? kind.saved->get(id) : nullptr, prefix, flow, draft));
                }
            }
            return out;
        }

        /** Order the draft and answer the identity questions. `saved` is the
         *  content block the save carries; for a single-flow restore there's
         *  none, so the caller passes the bundle's own and no drift is
         *  reported. */
        inline LoadReport FinishReport(const BundleContent& bundle, const BundleContent& saved,
            const std::vector<std::string>& flows, ReportDraft& draft)
        {
            SortEvictions(draft.evicted);
            std::sort(draft.droppedCooldowns.begin(), draft.droppedCooldowns.end(),
                [](const LoadCooldown& a, const LoadCooldown& b)
                {
                    return JoinKey({a.flow, a.card}) < JoinKey({b.flow, b.card});
                });
            std::sort(draft.droppedSpent.begin(), draft.droppedSpent.end());
            const auto byPath = [](const LoadProperty& a, const LoadProperty& b)
            {
                return JoinKey({a.flow, a.path}) < JoinKey({b.flow, b.path});
            };
            std::sort(draft.droppedProperties.begin(), draft.droppedProperties.end(), byPath);
            std::sort(draft.defaultedProperties.begin(), draft.defaultedProperties.end(), byPath);
            std::sort(draft.retypedProperties.begin(), draft.retypedProperties.end(), byPath);

            LoadReport report;
            const bool drift = saved.version != bundle.version || saved.hash != bundle.hash;
            // `flows` is what the load restores, not something it had to change,
            // so it never makes a report inexact.
            report.exact = !drift && draft.evicted.empty() && draft.droppedCooldowns.empty()
                && draft.droppedSpent.empty() && draft.droppedProperties.empty()
                && draft.defaultedProperties.empty() && draft.retypedProperties.empty();
            report.project = bundle.project;
            report.version = LoadIdentity{saved.version, bundle.version};
            report.hash = LoadIdentity{saved.hash, bundle.hash};
            report.flows = flows;
            report.evicted = std::move(draft.evicted);
            report.droppedCooldowns = std::move(draft.droppedCooldowns);
            report.droppedSpent = std::move(draft.droppedSpent);
            report.droppedProperties = std::move(draft.droppedProperties);
            report.defaultedProperties = std::move(draft.defaultedProperties);
            report.retypedProperties = std::move(draft.retypedProperties);
            return report;
        }
    }
}
