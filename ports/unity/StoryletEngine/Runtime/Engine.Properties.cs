// Where every property lives. Each declaration is shared or per flow (@story is shared unless it says
// otherwise, the other scopes per flow), so the engine splits every declaration list into two sides once and
// builds the shared side's bags for itself and the per-flow side's for each flow. Also the property path forms
// a game may write, and the checks a game's write meets.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    public sealed partial class Engine
    {
        /// <summary>The four owned scopes, in the order every walk over them
        /// takes.</summary>
        internal static readonly string[] OwnedScopes = { "box", "deck", "hand", "value" };

        /// <summary>The per-flow side of every declaration list, worked out
        /// once: each OpenFlow builds its bags from these.</summary>
        internal readonly DeclSet _flowDecls;
        /// <summary>The shared side, the same way. The shared bags are built
        /// from it, and a load report asks it what the shared side WOULD hold
        /// without building a bag, which is what keeps PreviewLoad
        /// pure.</summary>
        private readonly DeclSet _sharedDecls;

        /// <summary>The shared stores, registered in the registry for the
        /// engine's life. Reseeded in place by Reset and by a load that carries
        /// values.</summary>
        internal Partition _shared;

        /// <summary>The sharing default per scope: @story shared, the narrower
        /// scopes per flow. A declaration's Shared flag overrides.</summary>
        internal static bool IsShared(string scope, PropertyDecl d)
        {
            if (d.Shared != null) return d.Shared.Value;
            return scope == "story";
        }

        /// <summary>The declarations on one side, in the order given.</summary>
        private static List<PropertyDecl> Half(string scope, List<PropertyDecl> decls, bool shared)
        {
            var outList = new List<PropertyDecl>();
            if (decls != null)
            {
                foreach (var d in decls) if (IsShared(scope, d) == shared) outList.Add(d);
            }
            return outList;
        }

        // The prefix carries its own separator, so a bag composes its rows' addresses itself
        // ("story.gold", "deck.tavern.drawn") instead of every caller pasting a prefix on.
        private static PropertyBag BagFromDecls(IEnumerable<PropertyDecl> decls, string pathPrefix)
        {
            return new PropertyBag(decls, n => n, pathPrefix);
        }

        /// <summary>A hand's declared @hand state: a template instance inherits
        /// its template's declarations, a standalone hand declares its own.
        /// The constructor indexes every box's templates before
        /// it asks, so an unknown template here is one no box declares, and
        /// declares nothing.</summary>
        internal List<PropertyDecl> HandDecls(Hand hand)
        {
            if (hand.Template != null)
            {
                return _templatesById.GetOrDefault(hand.Template)?.Properties ?? new List<PropertyDecl>();
            }
            return hand.Properties ?? new List<PropertyDecl>();
        }

        /// <summary>One side's declarations, in bundle order. A bundle's
        /// declarations never change, so the engine builds both sides
        /// once.</summary>
        private DeclSet BuildDeclSet(bool shared)
        {
            var set = new DeclSet { Story = Half("story", _bundle.Story.Properties, shared) };
            foreach (var box in _bundle.Boxes)
            {
                set.Box.Set(box.Id, Half("box", box.Properties, shared));
                foreach (var deck in box.Decks) set.Deck.Set(deck.Id, Half("deck", deck.Properties, shared));
                foreach (var hand in box.Hands) set.Hand.Set(hand.Id, Half("hand", HandDecls(hand), shared));
            }
            // Every box's tags, then the project map's zones ONCE: a zone is
            // one bag per side, whichever boxes' hands are dealt to it.
            foreach (var group in Model.AllTagGroups(_bundle))
            {
                foreach (var tag in group.Tags) set.Value.Set(tag.Id, Half("value", tag.Properties ?? new List<PropertyDecl>(), shared));
            }
            return set;
        }

        /// <summary>Build one side's bags from that side's declarations. The
        /// bags are KEYED by internal id and ADDRESSED by gameId (see
        /// AddressOf).</summary>
        internal Partition BuildPartition(DeclSet decls)
        {
            var p = new Partition { Story = BagFromDecls(decls.Story, "story.") };
            foreach (var pair in decls.Box) p.Box.Set(pair.Key, BagFromDecls(pair.Value, AddressOf("box", pair.Key) + "."));
            foreach (var pair in decls.Deck) p.Deck.Set(pair.Key, BagFromDecls(pair.Value, AddressOf("deck", pair.Key) + "."));
            foreach (var pair in decls.Hand) p.Hand.Set(pair.Key, BagFromDecls(pair.Value, AddressOf("hand", pair.Key) + "."));
            foreach (var pair in decls.Value) p.Value.Set(pair.Key, BagFromDecls(pair.Value, AddressOf("value", pair.Key) + "."));
            return p;
        }

        /// <summary>A property path as the game may write it, Patter's form as
        /// well as this engine's: one leading `@` is dropped, and a bare `@gold`
        /// is the story's, as it is in an expression.</summary>
        internal static string PropertyPath(string path)
        {
            if (string.IsNullOrEmpty(path) || path[0] != '@') return path;
            var rest = path.Substring(1);
            return rest.Contains('.') ? rest : "story." + rest;
        }

        /// <summary>Is this one of OwnedScopes, the scopes whose properties
        /// belong to an owner (box, deck, hand, tag value)?</summary>
        internal static bool IsOwnedKind(string kind)
        {
            return Array.IndexOf(OwnedScopes, kind) >= 0;
        }

        internal static OrderedMap<string, PropertyBag> KindOf(Partition p, string kind)
        {
            switch (kind)
            {
                case "box": return p.Box;
                case "deck": return p.Deck;
                case "hand": return p.Hand;
                default: return p.Value;
            }
        }

        private OrderedMap<string, List<PropertyDecl>> FlowDeclsOf(string kind)
        {
            return _flowDecls.Kind(kind);
        }

        /// <summary>What a declared property takes, in words, for a refused
        /// host write.</summary>
        private static string Takes(ScopeDeclaration decl)
        {
            string Quoted(IReadOnlyList<string> xs) =>
                xs == null ? "" : string.Join(", ", xs.Select(x => ExprValue.JsonQuote(x)));
            switch (decl.Type)
            {
                case PropertyTypes.Number: return "a number";
                case PropertyTypes.Boolean: return "true or false";
                case PropertyTypes.Enum: return $"one of {Quoted(decl.Values)}";
                case PropertyTypes.Flags:
                    return decl.Values != null && decl.Values.Count > 0 ? $"a list of flags from {Quoted(decl.Values)}" : "a list of flags";
                case PropertyTypes.Quality: return $"one of its stages {Quoted(decl.Stages)}";
                default: return "text";
            }
        }

        private static PropertyDecl DeclNamed(List<PropertyDecl> decls, string name)
        {
            if (decls == null) return null;
            foreach (var d in decls) if (d.Name == name) return d;
            return null;
        }

        /// <summary>Refuse a game's write that doesn't fit what the content
        /// declared: a string for
        /// a number, a value an enum or a quality does not list, a flag a flags
        /// property does not, or a name the content never declared in a host
        /// scope it declares. The rule is the kernel's ValueFit.Fits, the one a
        /// load walks saved values with, so a value the game may set is exactly
        /// one a save may carry. An opaque host scope declares no names, so any
        /// name and value in it is the game's. Another engine's scope
        /// (`patter.x`) is that engine's to check. <paramref name="ownerId"/>
        /// is the owner segment already resolved to its internal id, for a
        /// three-part path.</summary>
        internal void CheckHostWrite(string path, string[] parts, string ownerId, ExprValue value)
        {
            ScopeDeclaration decl = null;
            var host = parts.Length == 2 ? _hostScopes.GetOrDefault(parts[0]) : null;
            if (host != null)
            {
                var decls = host.Spec.Declarations;
                if (decls == null) return;
                var name = parts[1];
                decl = (ScopeDeclaration)decls.Find(d => d.Name == name)
                    ?? decls.Find(d => string.Equals(d.Name, name, StringComparison.OrdinalIgnoreCase));
                if (decl == null) throw new StoryletError($"no property at \"{path}\": the content declares no @{host.Token}.{name}");
            }
            else if (parts.Length == 2 && parts[0] == "story")
            {
                decl = DeclNamed(_sharedDecls.Story, parts[1]) ?? DeclNamed(_flowDecls.Story, parts[1]);
            }
            else if (parts.Length == 3 && IsOwnedKind(parts[0]) && ownerId != null)
            {
                decl = DeclNamed(_sharedDecls.Kind(parts[0]).GetOrDefault(ownerId), parts[2])
                    ?? DeclNamed(_flowDecls.Kind(parts[0]).GetOrDefault(ownerId), parts[2]);
            }
            // An enum whose own default is "" (none chosen, what an editor
            // writes for "(none)") takes "" back, so a game can put its default
            // back.
            var noneChosen = decl != null && decl.Type == PropertyTypes.Enum
                && decl.Default != null && decl.Default.IsString && decl.Default.AsString == "";
            if (decl != null && !ValueFit.Fits(decl, value, noneChosen))
            {
                throw new StoryletError($"\"{path}\" takes {Takes(decl)}; {(value == null ? "null" : value.ToJsonString())} doesn't fit");
            }
        }
    }
}
