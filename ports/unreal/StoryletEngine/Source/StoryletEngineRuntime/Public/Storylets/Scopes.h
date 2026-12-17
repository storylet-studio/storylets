// Host scopes in the registry: the resolver a bound host scope registers (the game's, with the declared
// defaults behind it), and the declarations a scope registers with. Mirrors the JS runtime's scopes.ts; the
// mounting itself is the Engine's (Engine::mountSharedScopes).
#pragma once

#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/Kernel.h"   // the shared kernel (Expr/), its names in `storylets`, and kernelCall
#include "Storylets/Types.h"

namespace storylets
{
    namespace detail
    {
        /** A bound host scope through the game's resolver, as the registry
         *  takes a foreign scope. `set` left empty is a read-only binding. */
        class HostScopeResolver : public IScopeResolver
        {
        public:
            explicit HostScopeResolver(HostScope resolver) : resolver_(std::move(resolver)) {}
            std::optional<StoryletValue> get(const std::string& name) const override
            {
                return resolver_.get ? resolver_.get(name) : std::nullopt;
            }
            bool canSet() const override { return static_cast<bool>(resolver_.set); }
            void set(const std::string& name, const StoryletValue& value) override { resolver_.set(name, value); }
        private:
            HostScope resolver_;
        };

        /** A bound host scope's resolver, reading a declared name the game
         *  hasn't set as its declared default: the value the story would read
         *  with nothing bound (the declaration's `default`, else its type's),
         *  so binding a scope never turns a default into unset. Writes, and
         *  every name the game has set, go straight through; the game's own
         *  store is never written. Names match as written, as the engine's host
         *  scopes do. Patterplay's rule, the same on every runtime. */
        class DeclaredDefaultsResolver : public IScopeResolver
        {
        public:
            DeclaredDefaultsResolver(std::shared_ptr<IScopeResolver> inner, const std::vector<ScopeDeclaration>& decls)
                : inner_(std::move(inner))
            {
                for (const auto& d : decls) defaults_.emplace(d.name, d.defaultOrTypeDefault());
            }
            std::optional<StoryletValue> get(const std::string& name) const override
            {
                std::optional<StoryletValue> v = inner_->get(name);
                if (v) return v;
                auto it = defaults_.find(name);
                return it != defaults_.end() ? std::optional<StoryletValue>(it->second) : v;
            }
            bool canSet() const override { return inner_->canSet(); }
            void set(const std::string& name, const StoryletValue& value) override { inner_->set(name, value); }
        private:
            std::shared_ptr<IScopeResolver> inner_;
            std::map<std::string, StoryletValue> defaults_;
        };

        /** The resolver a bound host scope registers: the game's, with its
         *  declarations' defaults behind it. No declarations: as given. */
        inline std::shared_ptr<IScopeResolver> WithDeclaredDefaults(
            std::shared_ptr<IScopeResolver> resolver, const std::vector<ScopeDeclaration>& decls)
        {
            if (decls.empty()) return resolver;
            return std::make_shared<DeclaredDefaultsResolver>(std::move(resolver), decls);
        }

        /** A declaration list as the registry and the bag take it. */
        inline std::vector<ScopeDeclaration> PlainDecls(const std::vector<PropertyDecl>& decls)
        {
            return std::vector<ScopeDeclaration>(decls.begin(), decls.end());
        }

        /** A self-backed host scope's declarations: the scope's own `writable`
         *  folded into each that says nothing itself, since an owned bag reads
         *  writability per declaration. */
        inline std::vector<ScopeDeclaration> SelfBackedDecls(const HostScopeSpec& spec)
        {
            std::vector<ScopeDeclaration> out;
            for (const PropertyDecl& d : spec.declarations)
            {
                ScopeDeclaration decl = d;
                if (!decl.writable.has_value() && spec.writable.has_value()) decl.writable = spec.writable;
                out.push_back(std::move(decl));
            }
            return out;
        }
    }
}
