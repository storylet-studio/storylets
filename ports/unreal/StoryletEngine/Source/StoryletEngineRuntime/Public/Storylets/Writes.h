// An outcome's writes. A play is all or nothing, so each change target is resolved and checked first
// (Flow::planWrite), writing nothing; then every value is worked out against the state before the play; then
// the writes land (LandWrite). A refusal only the landing can meet puts back what the earlier writes replaced
// (UndoWrite). Mirrors the JS runtime's writes.ts.
#pragma once

#include <optional>
#include <string>

#include "Storylets/Kernel.h"   // the shared kernel (Expr/), its names in `storylets`, and kernelCall

namespace storylets
{
    namespace detail
    {
        /** One change, resolved and checked but not yet landed. `path` is where
         *  it will land, in the address grammar, for the trace. */
        struct WritePlan
        {
            enum class Kind { Host, Bag, Scope };
            Kind kind = Kind::Bag;
            std::string target;
            std::string path;
            /** Host and Scope: the registry token. */
            std::string scope;
            std::string name;
            /** Bag: the bag that declares the name. */
            PropertyBag* bag = nullptr;
            /** Host: a resolver the game bound. It's opaque (it takes a name and
             *  a value and keeps whatever rule the game has), so it's always
             *  written as the host. */
            bool bound = false;
        };

        /** Land one planned change, as the story, so the bag's subscribers hear
         *  it. Returns the value it replaced, for the log's "0 -> 1" and for
         *  putting it back. A refusal is the kernel's RegistryError, rethrown as
         *  StoryletError. */
        inline std::optional<StoryletValue> LandWrite(ScopeRegistry& registry, const WritePlan& plan, const StoryletValue& value)
        {
            switch (plan.kind)
            {
                case WritePlan::Kind::Host:
                {
                    std::optional<StoryletValue> prev = registry.get(plan.scope, plan.name);
                    kernelCall([&] { registry.set(plan.scope, plan.name, value, plan.bound); });
                    return prev;
                }
                case WritePlan::Kind::Bag:
                    return kernelCall([&] { return plan.bag->set(plan.name, value); }).prev;
                default:
                {
                    std::optional<StoryletValue> prev = registry.get(plan.scope, plan.name);
                    kernelCall([&] { registry.set(plan.scope, plan.name, value); });
                    return prev;
                }
            }
        }

        /** Put back what one landed change replaced, when a LATER change in the
         *  same play was refused as it landed (another engine's read-only
         *  property, or a host resolver that throws). Silently and as the host,
         *  since this is the engine undoing itself, not the story writing.
         *  Nothing to put back where there was no value before. */
        inline void UndoWrite(ScopeRegistry& registry, const WritePlan& plan, const std::optional<StoryletValue>& prev)
        {
            if (!prev.has_value()) return;
            switch (plan.kind)
            {
                case WritePlan::Kind::Host:
                case WritePlan::Kind::Scope:
                    kernelCall([&] { registry.set(plan.scope, plan.name, *prev, /*host=*/true); });
                    return;
                case WritePlan::Kind::Bag:
                    plan.bag->set(plan.name, *prev, /*silent=*/true, "play refused", /*host=*/true);
                    return;
            }
        }
    }
}
