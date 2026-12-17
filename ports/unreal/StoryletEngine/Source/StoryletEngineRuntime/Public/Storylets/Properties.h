// Properties: the sharing flag that splits every declaration into a shared half and a per-flow half, building
// a bag from a half, and checking a game's own write against what the content declared. Mirrors the JS
// runtime's properties.ts.
#pragma once

#include <memory>
#include <string>
#include <vector>

#include "Storylets/Addresses.h"
#include "Storylets/Bundle.h"
#include "Storylets/Internals.h"

namespace storylets
{
    namespace detail
    {
        /** The sharing default per scope: @story is shared, because it holds
         *  the playthrough family's globals; the narrower places (box, deck,
         *  hand, tag) are per flow, so "this flow's danger in the docks" is
         *  something a story can say. A declaration's own flag wins. */
        inline bool IsShared(const std::string& scope, const PropertyDecl& d)
        {
            if (d.shared.has_value()) return *d.shared;
            return scope == "story";
        }

        /** The declarations on one side of the sharing flag. */
        inline std::vector<PropertyDecl> Half(const std::string& scope, const std::vector<PropertyDecl>& decls, bool shared)
        {
            std::vector<PropertyDecl> out;
            for (const auto& d : decls)
            {
                if (IsShared(scope, d) == shared) out.push_back(d);
            }
            return out;
        }

        /** A bag over one half's declarations. Names normalise to themselves,
         *  since property names are case-significant as authored. pathPrefix
         *  carries its own separator, so a bag composes its rows' addresses
         *  itself ("story.gold", "deck.tavern.drawn"). The owner segment of that
         *  prefix is the owner's GAMEID; the map the bag is keyed under is still
         *  the internal id, because a save must survive a rename. */
        inline std::shared_ptr<PropertyBag> BagFromDecls(const std::vector<PropertyDecl>& decls, const std::string& pathPrefix)
        {
            // PropertyDecl extends ScopeDeclaration; seed a plain declaration list.
            std::vector<ScopeDeclaration> plain(decls.begin(), decls.end());
            return std::make_shared<PropertyBag>(&plain, [](const std::string& n) { return n; }, pathPrefix);
        }

        /** One side's stores, a bag per owner over that side's declarations,
         *  each bag's path prefix naming its owner by gameId. The engine builds
         *  the shared side once, for its life; each flow builds its own. */
        inline Partition BuildPartition(const OwnerIndexes& owners, const FlowDecls& decls)
        {
            Partition p;
            p.story = BagFromDecls(decls.story, "story.");
            for (const auto& pair : decls.box) p.box.set(pair.first, BagFromDecls(pair.second, AddressOf(owners, "box", pair.first) + "."));
            for (const auto& pair : decls.deck) p.deck.set(pair.first, BagFromDecls(pair.second, AddressOf(owners, "deck", pair.first) + "."));
            for (const auto& pair : decls.hand) p.hand.set(pair.first, BagFromDecls(pair.second, AddressOf(owners, "hand", pair.first) + "."));
            for (const auto& pair : decls.value) p.value.set(pair.first, BagFromDecls(pair.second, AddressOf(owners, "value", pair.first) + "."));
            return p;
        }

        /** A hand's declarations: its template's, when it's made from one, or
         *  its own. */
        inline const std::vector<PropertyDecl>& HandDecls(const OrderedMap<std::string, const HandTemplate*>& templatesById,
            const Hand& hand)
        {
            static const std::vector<PropertyDecl> empty;
            if (!hand.templateId.empty())
            {
                // Every template in every box is indexed before anything asks,
                // so a miss is a template the bundle doesn't have: it declares
                // nothing.
                const HandTemplate* const* known = templatesById.get(hand.templateId);
                return known ? (*known)->properties : empty;
            }
            return hand.properties;
        }

        /** What a declared property takes, in words, for a refused host write. */
        inline std::string Takes(const PropertyDecl& decl)
        {
            auto quoted = [](const std::optional<std::vector<std::string>>& xs)
            {
                std::string out;
                if (!xs) return out;
                for (size_t i = 0; i < xs->size(); ++i)
                {
                    if (i > 0) out += ", ";
                    out += StoryletValue::JsonQuote((*xs)[i]);
                }
                return out;
            };
            if (decl.type == "number") return "a number";
            if (decl.type == "boolean") return "true or false";
            if (decl.type == "enum") return "one of " + quoted(decl.values);
            if (decl.type == "flags")
            {
                return decl.values.has_value() && !decl.values->empty() ? "a list of flags from " + quoted(decl.values) : "a list of flags";
            }
            if (decl.type == "quality") return "one of its stages " + quoted(decl.stages);
            return "text";
        }

        /**
         * Refuse a host write that doesn't fit what the content declared: a
         * string for a number, a value an enum or a quality doesn't list, a flag
         * a flags property doesn't, or a name the content never declared in a
         * host scope it declares (an opaque one declares no names, so any is the
         * game's). The rule is the kernel's ValueFits, the one a load walks saved
         * values with, so a value the game may set is exactly one a save may
         * carry. Another engine's scope (`patter.x`) is that engine's to check.
         * `ownerId` is the resolved owner of an owned-scope path, empty
         * otherwise.
         */
        inline void CheckHostWrite(const Bundle& bundle, const FlowDecls& sharedDecls, const FlowDecls& flowDecls,
            const std::vector<std::string>& parts, const std::string& path, const StoryletValue& value,
            const std::string& ownerId)
        {
            auto byName = [](const std::vector<PropertyDecl>* decls, const std::string& name) -> const PropertyDecl*
            {
                if (!decls) return nullptr;
                for (const PropertyDecl& d : *decls) if (d.name == name) return &d;
                return nullptr;
            };
            const PropertyDecl* decl = nullptr;
            const HostScopeSpec* hostSpec = parts.size() == 2 ? FindHostScope(bundle, parts[0]) : nullptr;
            if (hostSpec)
            {
                if (hostSpec->opaque) return;
                const std::string& name = parts[1];
                decl = byName(&hostSpec->declarations, name);
                if (!decl)
                {
                    const std::string lower = wildwinter::expr::LowercaseName(name);
                    for (const PropertyDecl& d : hostSpec->declarations)
                    {
                        if (wildwinter::expr::LowercaseName(d.name) == lower) { decl = &d; break; }
                    }
                }
                if (!decl) throw StoryletError("no property at \"" + path + "\": the content declares no @" + hostSpec->token + "." + name);
            }
            else if (parts.size() == 2 && parts[0] == "story")
            {
                decl = byName(&sharedDecls.story, parts[1]);
                if (!decl) decl = byName(&flowDecls.story, parts[1]);
            }
            else if (parts.size() == 3 && IsOwnedScope(parts[0]))
            {
                decl = byName(KindOf(sharedDecls, parts[0]).get(ownerId), parts[2]);
                if (!decl) decl = byName(KindOf(flowDecls, parts[0]).get(ownerId), parts[2]);
            }
            // An enum whose own default is "" (none chosen) takes "" back from
            // the game, so a game can write its default back; any other enum
            // refuses it.
            const bool noneChosen = decl && decl->type == "enum" && decl->defaultValue.has_value()
                && decl->defaultValue->isString() && decl->defaultValue->asString().empty();
            if (decl && !wildwinter::expr::ValueFits(*decl, value, noneChosen))
            {
                throw StoryletError("\"" + path + "\" takes " + Takes(*decl) + "; " + value.toJsonString() + " doesn't fit");
            }
        }
    }
}
