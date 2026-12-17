// The scopes the engine registers in the game's registry: its shared bags, and the host scopes the bundle
// declares (@world, @player and the rest), whether the game binds them, registers them itself, or leaves a
// standalone engine to back them. Also the read and write seams every host scope is served through, and the
// registry's other scopes as an expression sees them.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    /// <summary>A bound host scope's resolver, reading a declared name the game
    /// hasn't set (null) as its declared default: the value the story would read
    /// with nothing bound (the declaration's Default, else its type's), so binding
    /// a scope never turns a default into unset. Writes, and every name the game
    /// has set, go straight through; the game's own store is never written. No
    /// declarations: the resolver as given. Names match as written, as the
    /// engine's host scopes do. ExprValue is immutable, so a default is never
    /// shared mutably (the TypeScript engine clones for the same reason).
    /// Patterplay's rule, the same on every runtime.</summary>
    internal sealed class DeclaredDefaultsResolver : IScopeResolver
    {
        private readonly IScopeResolver _inner;
        private readonly Dictionary<string, ScopeDeclaration> _byName;

        private DeclaredDefaultsResolver(IScopeResolver inner, Dictionary<string, ScopeDeclaration> byName)
        {
            _inner = inner; _byName = byName;
        }

        public static IScopeResolver For(IScopeResolver inner, IReadOnlyCollection<ScopeDeclaration> decls)
        {
            if (decls == null || decls.Count == 0) return inner;
            var byName = new Dictionary<string, ScopeDeclaration>(StringComparer.Ordinal);
            foreach (var d in decls) if (d?.Name != null && !byName.ContainsKey(d.Name)) byName[d.Name] = d;
            return new DeclaredDefaultsResolver(inner, byName);
        }

        public bool CanSet => _inner.CanSet;
        public ExprValue Get(string name)
        {
            var v = _inner.Get(name);
            if (v != null || name == null) return v;
            return _byName.TryGetValue(name, out var d) ? d.DefaultOrTypeDefault() : null;
        }
        public void Set(string name, ExprValue value) => _inner.Set(name, value);
    }

    public sealed partial class Engine
    {
        /// <summary>One host scope the bundle declares, as the engine serves
        /// it. Its values are read and written through the registry in every
        /// case: a resolver the game bound (it outlives Reset and LoadGame, the
        /// store is the game's), a scope the game registered itself, or a
        /// self-backed bag in the engine's own registry.</summary>
        internal sealed class HostScopeState
        {
            public HostScopeSpec Spec;
            /// <summary>The scope as an expression reads it: through the
            /// registry, by the names as authored.</summary>
            public IScopeSource Source;
            /// <summary>The resolver the game bound, or null.</summary>
            public IHostScope Bound;
            /// <summary>True when this engine self-backed it (standalone, no
            /// resolver bound).</summary>
            public bool SelfBacked;
            /// <summary>False only when the game bound a resolver it can't
            /// write: the scope is then read-only for everyone.</summary>
            public bool CanSet => Bound == null || Bound.CanSet;
            public string Token => Spec.Token;
        }

        /// <summary>Every host scope the bundle declares (`@world`, `@player`
        /// and so on), by token, in bundle order.</summary>
        internal readonly OrderedMap<string, HostScopeState> _hostScopes = new OrderedMap<string, HostScopeState>();

        /// <summary>Identity: storylets property names are case-significant as
        /// authored.</summary>
        private static readonly Func<string, string> Identity = n => n;

        /// <summary>Every OTHER scope in the registry, as an eval context sees it
        /// (instance keys left out), and the registry's quality channel. Rebuilt
        /// only when the registry's set of scopes moves (its Revision): the
        /// values the sources read stay live.</summary>
        internal sealed class RegistryScopes
        {
            public readonly Dictionary<string, IScopeSource> Scopes = new Dictionary<string, IScopeSource>();
            public Func<string, string, List<string>> Qualities;
        }

        private int _viewRevision = -1;
        private RegistryScopes _view = new RegistryScopes();

        internal RegistryScopes RegistryView()
        {
            if (_registry.Revision != _viewRevision)
            {
                var ctx = _registry.ToEvalContext();
                var view = new RegistryScopes { Qualities = ctx.Qualities };
                // An instance key (`storylets/deck/x`, another engine's) is no
                // expression token.
                foreach (var pair in ctx.Scopes)
                {
                    if (!pair.Key.Contains("/")) view.Scopes[pair.Key] = pair.Value;
                }
                _view = view;
                _viewRevision = _registry.Revision;
            }
            return _view;
        }

        /// <summary>How to register one shared scope again.</summary>
        private sealed class SharedMount
        {
            public string Key;
            public Action Mount;
        }

        /// <summary>Every shared scope this engine registered, in registration
        /// order, and how: a failed HotSwap puts this engine back exactly as it
        /// was.</summary>
        private readonly List<SharedMount> _sharedMounts = new List<SharedMount>();

        /// <summary>A host scope as an expression reads it: through the
        /// registry, by the names as authored.</summary>
        private sealed class HostSource : IScopeSource
        {
            public ScopeRegistry Registry;
            public string Token;
            public ExprValue Get(string name) => Registry.Get(Token, name);
        }

        /// <summary>Register the engine's shared bags and the host scopes, and
        /// set up each host scope's seam. Once, for the engine's life: a reset
        /// or a load reseeds the bags in place, so the registry never sees them
        /// come and go. Each registration is remembered in _sharedMounts. A
        /// clash part way through takes back everything this call registered,
        /// so the game's registry is left as it was.</summary>
        private void MountSharedScopes(Dictionary<string, IHostScope> bound, List<(string Node, string Message)> setup)
        {
            var declared = Model.BundleHostScopes(_bundle);
            var reg = _registry;
            var registered = new List<string>();
            // Register now, and remember how, so a failed HotSwap can register again.
            void Mount(string key, Action register)
            {
                register();
                registered.Add(key);
                _sharedMounts.Add(new SharedMount { Key = key, Mount = register });
            }
            HashSet<string> selfBacked;
            try
            {
                MountSharedBags(Mount);
                MountBoundScopes(bound, declared, setup, Mount);
                selfBacked = SelfBackHostScopes(bound, declared, registered);
            }
            catch (Exception e)
            {
                foreach (var key in registered) reg.Remove(key, keep: true);
                if (KernelErrors.Is(e)) throw KernelErrors.As(e);
                throw;
            }
            ServeHostScopes(bound, declared, selfBacked);
        }

        /// <summary>`story`, then every shared owned bag that declares
        /// something. `story` is registered whether or not the bundle declares
        /// a shared @story property, because registering the token is what
        /// makes a clash show straight away. Each bag claims the values the
        /// game loaded into the registry first.</summary>
        private void MountSharedBags(Action<string, Action> mount)
        {
            var reg = _registry;
            var shared = _shared;
            mount("story", () => reg.MountOwned("story", shared.Story, OwnerLabel));
            foreach (var kind in OwnedScopes)
            {
                foreach (var pair in KindOf(shared, kind))
                {
                    if (pair.Value.Declarations().Count == 0) continue; // holds nothing: not registered
                    var key = SharedKey(kind, pair.Key);
                    var bag = pair.Value;
                    mount(key, () => reg.MountOwned(key, bag, OwnerLabel));
                }
            }
        }

        /// <summary>Each scope the game binds, as a foreign scope: the game
        /// keeps the values, and the registry never saves them. Its
        /// declarations (types, read-only) come from the bundle. A token the
        /// bundle doesn't declare is reported, never folded to a declared
        /// spelling, since folding would make a second spelling of the scope.
        /// Another engine's scope the content names is that engine's to
        /// declare.</summary>
        private void MountBoundScopes(Dictionary<string, IHostScope> bound, List<HostScopeSpec> declared,
            List<(string Node, string Message)> setup, Action<string, Action> mount)
        {
            var reg = _registry;
            foreach (var pair in bound)
            {
                if (pair.Value == null || string.IsNullOrEmpty(pair.Key)) continue;
                var token = pair.Key;
                var resolver = pair.Value;
                var spec = declared.Find(sc => sc.Token == token);
                if (spec == null && (_bundle.ExternalScopes == null || !_bundle.ExternalScopes.Contains(token)))
                {
                    var near = declared.Find(sc => string.Equals(sc.Token, token, StringComparison.OrdinalIgnoreCase));
                    setup.Add((token, near != null
                        ? $"HostScopes binds \"{token}\", which this bundle doesn't declare: it declares \"{near.Token}\", and a scope's token is case-sensitive"
                        : $"HostScopes binds \"{token}\", which this bundle doesn't declare"));
                }
                var decls = spec?.Declarations?.Select(ToForeignDecl).ToList();
                var writable = spec?.Writable ?? true;
                var reader = DeclaredDefaultsResolver.For(resolver, decls);
                mount(token, () => reg.DefineForeign(token, reader, decls,
                    new ForeignScopeOptions { Normalise = Identity, Writable = writable, Owner = OwnerLabel }));
            }
        }

        /// <summary>Each declared host scope nobody bound, on a standalone
        /// engine. It's its own game, so it self-backs the scope from its
        /// declared defaults, declarations and all, as a property the registry
        /// stores and SAVES. The bag keeps Writable == false, so an examiner
        /// still shows it, and the registry lets a host write past it. Given
        /// the GAME's registry, the engine registers nothing here: those scopes
        /// are the game's to register. Each token it registers goes on
        /// <paramref name="registered"/> straight away, so a clash later on
        /// takes it back. Returns the tokens it self-backed.</summary>
        private HashSet<string> SelfBackHostScopes(Dictionary<string, IHostScope> bound, List<HostScopeSpec> declared,
            List<string> registered)
        {
            var reg = _registry;
            var selfBacked = new HashSet<string>();
            if (!_ownsRegistry) return selfBacked;
            foreach (var spec in declared)
            {
                var token = spec.Token;
                if ((bound.TryGetValue(token, out var b) && b != null) || reg.Has(token)) continue;
                reg.DefineOwned(token, SelfBackedDecls(spec),
                    new OwnedScopeOptions { Normalise = Identity, PathPrefix = token + ".", Owner = OwnerLabel });
                var bag = reg.OwnedBag(token);
                registered.Add(token);
                _sharedMounts.Add(new SharedMount { Key = token, Mount = () => reg.MountOwned(token, bag, OwnerLabel) });
                selfBacked.Add(token);
            }
            return selfBacked;
        }

        /// <summary>The engine's view of each declared host scope, reading and
        /// writing through the registry. A bound resolver is opaque and keeps
        /// whatever rule the game has, so the story's Writable == false is kept
        /// by HostReadOnly before this seam is reached.</summary>
        private void ServeHostScopes(Dictionary<string, IHostScope> bound, List<HostScopeSpec> declared, HashSet<string> selfBacked)
        {
            _hostScopes.Clear();
            foreach (var spec in declared)
            {
                bound.TryGetValue(spec.Token, out var resolver);
                _hostScopes.Set(spec.Token, new HostScopeState
                {
                    Spec = spec,
                    Source = new HostSource { Registry = _registry, Token = spec.Token },
                    Bound = resolver,
                    SelfBacked = selfBacked.Contains(spec.Token),
                });
            }
        }

        /// <summary>A host scope declaration as the registry takes it, for a
        /// foreign scope.</summary>
        private static ScopeDeclaration ToForeignDecl(HostScopeDecl d) => new ScopeDeclaration
        {
            Name = d.Name, Type = d.Type, Values = d.Values, Stages = d.Stages, Default = d.Default, Writable = d.Writable,
        };

        /// <summary>A self-backed host scope's declarations: the scope's own
        /// Writable folded into each, since an owned bag reads writability per
        /// declaration.</summary>
        private static List<ScopeDeclaration> SelfBackedDecls(HostScopeSpec spec)
        {
            var decls = new List<ScopeDeclaration>();
            if (spec.Declarations == null) return decls;
            foreach (var d in spec.Declarations)
            {
                if (d == null || d.Name == null) continue;
                var decl = ToForeignDecl(d);
                decl.Writable = d.Writable ?? spec.Writable;
                decls.Add(decl);
            }
            return decls;
        }

        // --- the host-scope seam ------------------------------------------------

        /// <summary>A host scope, read through the registry by name (the
        /// scope's own normalisation), so a scope the game registered folded to
        /// lower case still answers the names as authored. Null when nothing
        /// answers, including a game's registry with the scope not
        /// registered.</summary>
        internal ExprValue HostGet(HostScopeState host, string name)
        {
            return _registry.Get(host.Token, name);
        }

        /// <summary>Is a host scope's property read-only TO THE STORY? Its own
        /// Writable == false, or its scope's: the story's promise, kept at run
        /// time as the compiler keeps it at publish. Asked by a
        /// flow's outcome write; the host's own SetProperty never asks.</summary>
        internal static bool HostReadOnly(HostScopeSpec spec, string name)
        {
            var decl = spec.Declarations?.Find(d => d != null && d.Name == name);
            return (decl?.Writable ?? spec.Writable) == false;
        }

        /// <summary>A host scope's WRITE seam, through the registry.
        /// <paramref name="isHost"/> says the caller is the GAME's own surface
        /// (SetProperty and the tooling built on it), which the registry lets
        /// past a Writable == false: that flag is the story's promise, not the
        /// game's. The story's refusal is HostReadOnly, asked before this seam
        /// is reached. A BOUND resolver is opaque (it takes a name and a value
        /// and keeps whatever rule the game has), so a write to it always
        /// passes as the host, and the flag only ever matters to a stored scope
        /// (self-backed, or the game's own).</summary>
        internal void HostSet(HostScopeState host, string name, ExprValue value, bool isHost = false)
        {
            try { _registry.Set(host.Token, name, value, host: host.Bound != null || isHost); }
            catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
        }

        /// <summary>The declared host scope a two-part path names
        /// (`player.hp`), or null.</summary>
        internal HostScopeState HostScopeOf(string[] parts)
        {
            return parts.Length == 2 ? _hostScopes.GetOrDefault(parts[0]) : null;
        }

        /// <summary>Every declared host scope's properties as examiner rows,
        /// read through its resolver, in bundle order (an opaque scope declares
        /// none, so lists none).</summary>
        internal void AddHostRows(List<PropertyRow> rows)
        {
            foreach (var pair in _hostScopes)
            {
                var host = pair.Value;
                if (host.Spec.Declarations == null) continue;
                foreach (var d in host.Spec.Declarations)
                {
                    if (d == null || d.Name == null) continue;
                    rows.Add(new PropertyRow
                    {
                        Path = $"{host.Token}.{d.Name}",
                        Name = d.Name,
                        Type = d.Type,
                        Value = HostGet(host, d.Name) ?? d.DefaultOrTypeDefault(),
                        Default = d.DefaultOrTypeDefault(),
                        Values = d.Values,
                        Stages = d.Stages,
                        // A host scope is FOREIGN (a host resolver backs it), so
                        // writability is whether that resolver can be written at
                        // all AND what the declaration says, which is the
                        // registry's own rule for a foreign scope. A row is where
                        // Writable == false is meant to SHOW: it tells a state
                        // panel this is the game's value, not the story's. It
                        // doesn't stop the panel editing it: SetProperty is a
                        // host write and passes.
                        Writable = host.CanSet && !HostReadOnly(host.Spec, d.Name),
                    });
                }
            }
        }
    }
}
