// The Storylet Engine's Unreal runtime, a C++ port of the JS runtime (@storylet-studio/runtime) held to the
// same conformance corpus. std-only (no Unreal types), so it compiles on its own for the clang TestHost and
// inside the UE plugin alike. Header-only.
//
// This is the umbrella header: including it brings in the whole runtime. An Engine is made from one compiled
// bundle and owns the bundle, every lookup built from it, the shared half of every property and the host
// scopes (@world and the rest). A Flow (Flow.h) is one playthrough, and all play happens on one: openFlow(id)
// is the only way in. Every property bag lives in the game's one ScopeRegistry: the shared @story under
// `story`, every other bag under a key starting `storylets/` (Keys.h), which no expression can name.
// saveGame() and loadGame() keep what isn't a property, plus the registry's values when the engine made the
// registry itself.
//
// How the runtime is built, and which file holds what, is in docs/architecture.md. The file names there are
// the JS runtime's; each header here says which one it mirrors.
#pragma once

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "Storylets/Addresses.h"
#include "Storylets/Bundle.h"
#include "Storylets/BundleIndex.h"
#include "Storylets/Dealing.h"
#include "Storylets/Durable.h"
#include "Storylets/Inputs.h"
#include "Storylets/Internals.h"
#include "Storylets/Keys.h"
#include "Storylets/Kernel.h"   // the shared kernel (Expr/), its names in `storylets`, and kernelCall
#include "Storylets/LoadReport.h"
#include "Storylets/Properties.h"
#include "Storylets/Scopes.h"
#include "Storylets/StoryletValue.h"
#include "Storylets/Types.h"

namespace storylets
{
    class Flow;
    using FlowPtr = std::shared_ptr<Flow>;

    /** The world and flow manager (the shape is Patter's): owns the bundle, every lookup built from it, the SHARED property
     *  partitions and the host scopes; ALL play happens on a Flow from
     *  openFlow(id). Every bag that declares something is registered in the
     *  game's one ScopeRegistry (EngineOptions::registry) or the engine's own. */
    class Engine
    {
    public:
        /** Throws, leaving the game's registry as it was, when a token this
         *  engine registers (`story`, or a host scope it binds) is already
         *  another's: the error names who holds it. */
        explicit Engine(BundlePtr bundle, const EngineOptions& opts = {});

        /** Closes every flow and takes this engine's bags out of the registry
         *  (an engine goes away: its bags go with it). */
        ~Engine();

        Engine(const Engine&) = delete;
        Engine& operator=(const Engine&) = delete;

        /** The registry this engine's bags live in: the game's, or the one it
         *  made because it was given none. */
        const std::shared_ptr<ScopeRegistry>& registry() const { return registry_; }

        /** True when the engine made its registry itself (no registry option):
         *  it is then its own game, and saveGame() carries the values. */
        bool ownsRegistry() const { return ownsRegistry_; }

        /** Open (or REPLACE) the named flow. An existing id's flow is closed
         *  first: re-opening a name is a reset of that name's whole
         *  per-flow state; shared state is untouched. There is no default
         *  flow: "main" is a caller convention, not an engine rule. */
        FlowPtr openFlow(const std::string& id, const OpenFlowOptions& opts = {});

        FlowPtr getFlow(const std::string& id) const
        {
            const FlowPtr* found = flows_.get(id);
            return found ? *found : nullptr;
        }

        /** Every live flow, open order. */
        std::vector<FlowPtr> flows() const
        {
            std::vector<FlowPtr> out;
            for (const auto& pair : flows_) out.push_back(pair.second);
            return out;
        }

        /** Close the named flow: its handle goes INERT (every verb throws).
         *  Unknown ids are a quiet no-op. */
        void closeFlow(const std::string& id);

        /** Close every flow (their bags leave the registry), forget spent cards
         *  and the run's log, and reseed the shared state to its defaults in
         *  place (the self-backed host scopes included; a host-bound one is
         *  the host's). Values loaded into the registry for this engine's bags and
         *  not yet claimed are dropped; every other engine's stay. */
        void reset();

        // --- shared scarcity ---------------------------------------------------------

        /** Cards a shared `redraw: never` has taken out of the world, by card
         *  id. The claim ledger is DERIVED from live boards and needs no
         *  storage; this one is durable, so it rides the save. */
        bool isTaken(const std::string& cardId) const { return spent_.count(cardId) > 0; }

        /** Shared claims across every LIVE flow, card id -> holders. Derived,
         *  which is what makes closeFlow and the openFlow replace release what
         *  a flow was holding: its board leaves the map with it. */
        std::unordered_map<std::string, int> sharedClaims() const;

        /** The same ledger with one name left out: what the REST of the world
         *  holds, which is the question a resume under that name has to ask. */
        std::unordered_map<std::string, int> sharedClaimsExcept(const std::string& id) const;

    private:
        /** The one walk behind both: every live flow's board, but `except`. */
        std::unordered_map<std::string, int> claimsHeld(const std::string* except) const;

        /** Internal: take a shared one-shot out of the world, as its play does
         *  (a Flow, which is a friend, calls it). Keyed by internal id. A host
         *  carries spends across a run with saveDurable and loadDurable, which
         *  speak gameIds and check that the card is still one that may be
         *  carried. */
        void markTaken(const std::string& cardId) { spent_.insert(cardId); }

    public:

        // --- the run's log -----------------------------------------------------------

        /** Every flow's events in one ordered stream, each tagged with its flow.
         *  Opt in with the same `log` option the flow logs use; capped the same.
         *
         *  This exists because a flow's own log can't answer the question a run
         *  raises: when a story action in ANOTHER flow moves shared state, your
         *  flow's log says nothing and your value simply changes. */
        const std::vector<EngineLogEntry>& log() const { return engineLog_; }
        void clearLog() { engineLog_.clear(); }

        /** Read shared state by path: "world.x", "story.gold" (when shared),
         *  "box.village.heat" (when shared). The owner segment is its GAMEID;
         *  its internal id is accepted for this release with a diagnostic
         *  naming the address to move to. A ref
         *  that resolves PER-FLOW throws, naming the fix (Patter's teaching
         *  rule). Another engine's game-wide scope in the registry reads by its
         *  path too ("patter.gold"): every engine reads every scope. */
        StoryletValue getProperty(const std::string& path) const;

        void setProperty(const std::string& path, const StoryletValue& value);

        /** The shared surface as examiner rows: the host scopes (read through
         *  their resolvers) then the shared partitions. */
        std::vector<PropertyRow> listProperties() const;

        /** The SHARED kernel bags with their store path prefixes (the state
         *  logger's mount surface). The @world container is the host's own. */
        std::vector<BagMount> listBags() const
        {
            std::vector<BagMount> mounts;
            mounts.push_back({"story", shared_.story});
            for (const auto& pair : shared_.box) mounts.push_back({addressOf("box", pair.first), pair.second});
            for (const auto& pair : shared_.deck) mounts.push_back({addressOf("deck", pair.first), pair.second});
            for (const auto& pair : shared_.hand) mounts.push_back({addressOf("hand", pair.first), pair.second});
            for (const auto& pair : shared_.value) mounts.push_back({addressOf("value", pair.first), pair.second});
            return mounts;
        }

        /** Every flow's trace, one stream, each event tagged with its flow id:
         *  the tools' one stream. Returns the unsubscribe.
         *
         *  The unsubscribe captures this engine by raw pointer: call it while
         *  the engine is alive, or not at all (an engine that goes away takes
         *  its handlers with it). It is safe from inside a handler, since
         *  delivery runs over a copy of the handler list.
         *
         *  The same handler subscribed twice is registered once (JS keeps its
         *  handlers in a Set). A std::function has no identity to
         *  compare (and target() needs RTTI, which Unreal builds without), so
         *  the handler's identity is the caller's to give: `identity`, any
         *  address that stands for the handler (the object it belongs to, the
         *  function it wraps). Subscribing an identity already registered
         *  hands back an unsubscribe for that one registration, and either
         *  unsubscribe removes it. Without one, every subscribe is its own
         *  registration, as each new closure is its own handler in JS. */
        std::function<void()> subscribeTrace(std::function<void(const std::string&, const TraceEvent&)> handler,
            const void* identity = nullptr)
        {
            uint64_t id = detail::RegisteredAs(engineTraceIdentities_, identity);
            if (id == 0)
            {
                id = nextEngineTraceId_++;
                engineTraceHandlers_.push_back({id, std::move(handler)});
                if (identity) engineTraceIdentities_.emplace_back(identity, id);
            }
            return [this, id]()
            {
                detail::ForgetIdentity(engineTraceIdentities_, id);
                engineTraceHandlers_.erase(
                    std::remove_if(engineTraceHandlers_.begin(), engineTraceHandlers_.end(),
                        [id](const EngineTraceHandler& h) { return h.first == id; }),
                    engineTraceHandlers_.end());
            };
        }

        /** The whole engine's NON-property state, one envelope
         *  (storylets/save@3): the spent cards once, then every live flow
         *  (board, clocks, cooldowns, PRNG, play log) keyed by its id, each
         *  card, hand and box in it named by its Game ID. The
         *  property values are the registry's: a standalone engine (one that
         *  made its own registry) carries them here under `registry`,
         *  self-backed host scopes included; a game that passed a registry saves it
         *  once itself, beside each engine's envelope. */
        SaveEnvelope saveGame() const;

        /** ONE flow's blob, to park a visit that is walking away: the shape
         *  the envelope carries per flow, plus the flow's properties, and the
         *  same shape openFlow's `restore` option takes back. Parked whole, properties included: a
         *  parked flow's bags leave the registry when it closes, so its values
         *  have to travel with it. Saving the whole envelope to park one of
         *  four hundred players is wrong in cost and in meaning. Throws for a
         *  name that isn't open: a closed flow has nothing left to save. */
        FlowSave saveFlow(const std::string& id) const;

        /** What loadGame(envelope) would do that isn't a plain restore, without
         *  doing any of it. Pure: nothing on this engine moves. A project
         *  mismatch is refused here exactly as loadGame refuses it: it's the one
         *  thing neither call will tolerate. */
        LoadReport previewLoad(const SaveEnvelope& envelope) const;

        /** What openFlow(id, { restore: saved }) would do to a flow of that
         *  name, without doing it: the same report shape, since a visit parked
         *  under one build and resumed under the next raises the same questions.
         *  Pure. */
        LoadReport previewFlowRestore(const std::string& id, const FlowSave& saved) const;

        /** Restore: shared state once, then every flow REBUILT from its
         *  blob. Handles held from before the load are closed and inert;
         *  take fresh ones from getFlow()/flows(). Takes storylets/save@3,
         *  @2 and @1 alike: every saved key is read as a Game ID first and an
         *  internal id second, so a save from before version 3 still loads.
         *
         *  Property values come from the registry. An envelope that carries
         *  them (a standalone engine's, or a version 1 envelope) has them
         *  walked, cleaned, and moved into the registry here, over fresh
         *  defaults. Otherwise the game loads its registry itself, before or
         *  after this call: each flow's bags are handed back to the registry
         *  with their values, and the restored flows claim them. The report then
         *  covers only what this envelope holds; the registry's own load rule
         *  applies to the values.
         *
         *  Returns the report previewLoad would have given for this envelope:
         *  the drift tolerance that makes a load forgiving is what hides its
         *  cost, so the cost comes back with the load whether or not anybody
         *  looked first. */
        LoadReport loadGame(const SaveEnvelope& envelope);
    private:
        /** loadGame's work; loadGame reports the refits after it. */
        LoadReport loadGameInto(const SaveEnvelope& envelope);
    public:

        // --- durable state -------------------------------------------------------------

        /** The engine's DURABLE HALF, the installation's memory: every shared
         *  `durable` property's value by its address, and every shared durable
         *  one-shot that has been spent, by card gameId. What a new run starts
         *  from, through loadDurable; a flow's own half is
         *  Flow::saveDurable. */
        DurableSave saveDurable() const;

        /**
         * Write the engine's durable half into this engine, a fresh one at the
         * top of a new run. Every shared durable property takes the memory's
         * value, or its default where the memory carries none that fits, and
         * every spend the memory lists is taken out of the world. Nothing else
         * is touched: not a run-scoped value, not a flow, not a spend the
         * memory does not name.
         *
         * Returns the report loadGame would give, for this half: an address
         * this build does not declare durable and shared is dropped, a value
         * its declaration no longer takes is retyped, a durable declaration the
         * memory lacks is defaulted, and a spend for a card that is no longer a
         * shared durable one-shot is a dropped spent card. Another project's
         * memory, or an unknown schema, is refused before anything moves.
         */
        LoadReport loadDurable(const DurableSave& memory);

        // --- the host-scope seam (used by flows and hosts alike) -------------

        /** A host scope the bundle declares, by token (case-sensitive); null
         *  when it declares none by that token. */
        const HostScopeSpec* hostScope(const std::string& token) const
        {
            return FindHostScope(*bundle_, token);
        }

        /** A host scope's value, read through the registry by name (the
         *  scope's own normalisation), so a scope the game registered folded to
         *  lower case still answers the names as authored. Nothing registered
         *  under the token reads as unset. */
        std::optional<StoryletValue> hostGet(const std::string& token, const std::string& name) const
        {
            return registry_->get(token, name);
        }

        /** The story's promise about a host scope's value (`writable: false` on
         *  its declaration, or on its scope), kept at runtime as the compiler
         *  keeps it at publish. Asked by a flow's outcome write; the host's own
         *  setProperty never asks. */
        bool hostReadOnly(const std::string& token, const std::string& name) const
        {
            const HostScopeSpec* spec = hostScope(token);
            return spec && HostScopeReadOnly(*spec, name);
        }

        /** Can the scope be written at all: false only for a resolver bound
         *  with no `set`. */
        bool hostCanSet(const std::string& token) const
        {
            auto it = boundHosts_.find(token);
            return it == boundHosts_.end() || static_cast<bool>(it->second.set);
        }

        /** A host scope's WRITE seam, through the registry. `host` says the
         *  caller is the GAME's own surface (setProperty and the tooling built
         *  on it), which the shared kernel lets past a `writable: false`: that
         *  flag is the story's promise, not the game's. The story's refusal is
         *  hostReadOnly, asked before this seam is reached. A BOUND resolver is
         *  opaque (it takes a name and a value and keeps whatever rule the game
         *  has), so it's always written as
         *  the host, and the flag only reaches a scope the registry stores. A
         *  refusal is the kernel's RegistryError, rethrown as StoryletError. */
        void hostSet(const std::string& token, const std::string& name, const StoryletValue& value, bool host = false)
        {
            const bool bound = boundHosts_.count(token) > 0;
            kernelCall([&] { registry_->set(token, name, value, bound ? true : host); });
        }

        /** @world's value: hostGet("world", name). Kept for callers from before
         *  host scopes. */
        std::optional<StoryletValue> worldGet(const std::string& name) const { return hostGet("world", name); }

        /** What hotSwap hands back: the replacement engine, and the report its
         *  load produced. */
        struct HotSwapResult
        {
            std::unique_ptr<Engine> engine;
            LoadReport report;
        };

        /**
         * Live bundle refresh: rebuild on an edited bundle with the whole run
         * carried over, and return the replacement with the report its load
         * produced. The replacement is built from a copy of the options this
         * engine was built with (seed, log, hostScopes, onReplacedFlow); `change`,
         * when given, edits that copy first, so only what it changes differs
         * (`[](EngineOptions& o) { o.seed = 7; }` keeps the rest). It always
         * lands on this engine's registry, or a new one of its own when this
         * engine made its own: the registry is not the caller's to change here,
         * so a `registry` that `change` sets is ignored.
         *
         * Standalone, that is a save and a load into a new engine, and this one
         * is left untouched (discard it). With the game's registry the two cannot
         * both hold the same keys, so this engine is spent afterwards (its flows
         * closed, the replacement holding everything on the same registry): it
         * carries its own values into the snapshot, steps out of the registry,
         * and the replacement loads them the way a standalone save loads: so the
         * report covers the properties the edit dropped, defaulted, or retyped,
         * and a dropped property is dropped rather than kept. Values the game
         * loaded that were still waiting for a flow of this engine carry across
         * as they were, and nothing belonging to any other engine is touched. A
         * save for another project is refused before anything moves; if the
         * rebuild fails for any other reason, this engine takes its
         * registrations back and is left exactly as it was. A refusal is a
         * StoryletError (or the replacement's own EvalError), never the kernel's.
         */
        HotSwapResult hotSwap(BundlePtr bundle, const std::function<void(EngineOptions&)>& change = {});

    private:
        friend class Flow;

        using EngineTraceHandler = std::pair<uint64_t, std::function<void(const std::string&, const TraceEvent&)>>;

        /** A hand's declarations: its template's, or its own. */
        const std::vector<PropertyDecl>& handDecls(const Hand& hand) const
        {
            return detail::HandDecls(templatesById_, hand);
        }

        /** One owned property's ADDRESS, owner segment and all: "box.village"
         *  (detail::AddressOf). */
        std::string addressOf(const std::string& kind, const std::string& id) const
        {
            return detail::AddressOf(owners_, kind, id);
        }

        /** Resolve or refuse an owned-scope address's owner segment
         *  (detail::OwnerOrThrow). */
        std::string ownerOrThrow(const std::string& kind, const std::string& segment,
            const std::string& name, bool& outLegacy) const
        {
            return detail::OwnerOrThrow(owners_, kind, segment, name, outLegacy);
        }

        /** What an address in the old internal-id form is told
         *  (detail::LegacyAddressMessage). */
        std::string legacyAddressMessage(const std::string& kind, const std::string& segment,
            const std::string& name) const
        {
            return detail::LegacyAddressMessage(owners_, kind, segment, name);
        }

        /** The engine's own surface has no flow, so an engine-level diagnostic
         *  carries the EMPTY flow id, the same way a LoadReport's shared half
         *  carries no flow. It reaches the run log and the engine tap; there's
         *  nowhere else for it to go, and it fires only on an address in the
         *  old internal-id form. const because getProperty is, with
         *  Flow::diagnose's own const_cast and for the same reason. */
        void diagnose(const std::string& message) const
        {
            TraceEvent evt;
            evt.kind = TraceEvent::Kind::Diagnostic;
            evt.where = "property address";
            evt.message = message;
            const_cast<Engine*>(this)->emitEngine("", evt, std::nullopt);
        }

        /** One owned-scope address, resolved: the store's internal id, and
         *  whether the caller spelled the owner the old way. Resolved ONCE
         *  per call and handed to whichever half needs it, so the read that
         *  refuses a write and the write itself can never disagree about which
         *  store an address names. */
        struct OwnedAddress
        {
            std::string kind;
            std::string segment;
            std::string id;
            std::string name;
            bool legacy = false;
        };

        /** Resolve an owned-scope path ("box.village.heat") for both property
         *  verbs, diagnostic and all. Throws for an owner segment that names
         *  nothing at all, and for a short-form value segment that names a tag
         *  in more than one box. */
        OwnedAddress resolveOwned(const std::vector<std::string>& parts) const
        {
            OwnedAddress owned;
            owned.kind = parts[0];
            owned.segment = parts[1];
            owned.name = parts[2];
            owned.id = ownerOrThrow(owned.kind, owned.segment, owned.name, owned.legacy);
            if (owned.legacy) diagnose(legacyAddressMessage(owned.kind, owned.segment, owned.name));
            return owned;
        }

        /** The read half of getProperty, over an owner segment already
         *  resolved. setProperty routes its refusals through this same call. */
        StoryletValue readShared(const std::string& path, const std::vector<std::string>& parts,
            const std::optional<OwnedAddress>& owned) const;

        /** Mount the shared bags and the host scopes in the registry. On a throw
         *  (a token another engine or the game already holds), whatever this
         *  registered comes out again, keeping its values, so a clash leaves
         *  the game's registry as it was; then the error goes on, as the
         *  kernel's RegistryError rethrown as StoryletError. */
        void mountSharedScopes()
        {
            ScopeRegistry& reg = *registry_;
            std::vector<std::string> registered;
            try
            {
                mountSharedBags(reg, registered);
                mountBoundScopes(reg, registered);
                selfBackHostScopes(reg, registered);
            }
            catch (...)
            {
                for (const auto& key : registered) reg.remove(key, /*keep=*/true);
                rethrowKernelError();
            }
            registered_ = std::move(registered);
        }

        /** The shared @story under `story`, and every shared bag that declares
         *  something under its own key. `story` is this engine's token whether
         *  or not the bundle declares a shared @story property: registering it
         *  is what makes a clash show at once. Each bag claims values the game
         *  loaded first. */
        void mountSharedBags(ScopeRegistry& reg, std::vector<std::string>& registered)
        {
            reg.mountOwned("story", shared_.story, std::string(detail::RegistryOwner));
            registered.push_back("story");
            for (const char* kind : {"box", "deck", "hand", "value"})
            {
                for (const auto& pair : detail::KindOf(shared_, kind))
                {
                    if (pair.second->declarations().empty()) continue;   // holds nothing: not registered
                    const std::string key = detail::SharedKey(kind, pair.first);
                    reg.mountOwned(key, pair.second, std::string(detail::RegistryOwner));
                    registered.push_back(key);
                }
            }
        }

        /** Each scope the game binds, as EXTERNAL: the game keeps the values,
         *  and the registry never saves them. Its declarations (types,
         *  read-only) come from the bundle. */
        void mountBoundScopes(ScopeRegistry& reg, std::vector<std::string>& registered)
        {
            for (const auto& pair : boundHosts_)
            {
                const std::string& token = pair.first;
                const HostScopeSpec* spec = hostScope(token);
                std::vector<ScopeDeclaration> decls;
                if (spec) decls = detail::PlainDecls(spec->declarations);
                ForeignScopeOptions options;
                options.normalise = &detail::IdentityName;
                options.writable = spec && spec->writable.has_value() ? *spec->writable : true;
                options.owner = std::string(detail::RegistryOwner);
                reg.defineForeign(token, detail::WithDeclaredDefaults(std::make_shared<detail::HostScopeResolver>(pair.second), decls),
                    spec && !spec->opaque ? &decls : nullptr, options);
                registered.push_back(token);
            }
        }

        /** Each declared host scope nobody bound. A standalone engine is its
         *  own game, so it self-backs the scope from its declared defaults,
         *  DECLARATIONS AND ALL, as a property the registry stores and SAVES
         *  (only a resolver the game binds is external). The bag keeps
         *  `writable: false` so an examiner still reads it there, and the kernel
         *  lets a host write past it, which is what the game's own surface
         *  passes. Given the GAME's registry, the engine registers nothing
         *  here: those scopes are the game's to register. */
        void selfBackHostScopes(ScopeRegistry& reg, std::vector<std::string>& registered)
        {
            if (!ownsRegistry_) return;
            for (const HostScopeSpec& spec : bundle_->hostScopes)
            {
                const std::string& token = spec.token;
                const bool mine = std::find(selfBacked_.begin(), selfBacked_.end(), token) != selfBacked_.end();
                if (token.empty() || boundHosts_.count(token) || (!mine && reg.has(token))) continue;
                OwnedScopeOptions options;
                options.normalise = &detail::IdentityName;
                options.pathPrefix = token + ".";
                options.owner = std::string(detail::RegistryOwner);
                reg.defineOwned(token, detail::SelfBackedDecls(spec), options);
                registered.push_back(token);
                if (!mine) selfBacked_.push_back(token);
            }
        }

        /** Every shared bag back to its declared defaults, in place (the
         *  registry keeps them registered), the self-backed host scopes included. */
        void reseedShared()
        {
            const std::vector<ScopeDeclaration> story = detail::PlainDecls(sharedDecls_.story);
            shared_.story->reseed(&story);
            for (const char* kind : {"box", "deck", "hand", "value"})
            {
                const OrderedMap<std::string, std::vector<PropertyDecl>>& decls = detail::KindOf(sharedDecls_, kind);
                for (const auto& pair : detail::KindOf(shared_, kind))
                {
                    const std::vector<PropertyDecl>* found = decls.get(pair.first);
                    const std::vector<ScopeDeclaration> plain = found ? detail::PlainDecls(*found) : std::vector<ScopeDeclaration>();
                    pair.second->reseed(&plain);
                }
            }
            for (const std::string& token : selfBacked_)
            {
                if (const HostScopeSpec* spec = hostScope(token)) registry_->reseedOwned(token, detail::SelfBackedDecls(*spec));
            }
        }

        /** Every OTHER scope in the registry, as an eval context sees it (instance
         *  keys left out: `storylets/deck/x`, another engine's, is no expression
         *  token), rebuilt only when the registry's set of scopes moves. The
         *  values stay live: a context holds the bags, not copies. */
        struct RegistryView
        {
            std::unordered_map<std::string, std::shared_ptr<const IScopeSource>> scopes;
            std::function<const std::vector<std::string>*(const std::string&, const std::string&)> qualities;
        };

        const RegistryView& registryView() const
        {
            if (registry_->revision() != viewRevision_)
            {
                EvalContext ctx = registry_->toEvalContext();
                RegistryView view;
                for (const auto& pair : ctx.scopes)
                {
                    if (pair.first.find('/') == std::string::npos) view.scopes.emplace(pair.first, pair.second);
                }
                view.qualities = ctx.qualities;
                view_ = std::move(view);
                viewRevision_ = registry_->revision();
            }
            return view_;
        }

        /** openFlow, and loadGame's rebuild. `claim` says the new flow's bags
         *  take the values the registry holds for them (a load); a fresh open
         *  is a reset of that name, so anything waiting for it is discarded
         *  first. */
        FlowPtr open(const std::string& id, const OpenFlowOptions& opts, bool claim);

        /** A pocket for openFlow's `durable`: checked and planned before the
         *  name is touched, so a refusal leaves the flow already open as it
         *  was. */
        struct PocketPlan
        {
            detail::DurablePlan plan;
            detail::ReportDraft draft;
        };
        PocketPlan planPocket(const std::string& id, const DurableSave& save) const;

        /** Close the open flow of this name, if there is one. It keeps its
         *  place in the order: open() sets the replacement in the same slot. */
        void retire(const std::string& id);

        /** End the run: clear the log, close every flow, forget spent cards.
         *  Each flow's bags leave the registry; `keepFlows` names the flows
         *  whose values are kept there for the flow that replaces them (a load
         *  into the game's registry). */
        void dropRun(const std::unordered_set<std::string>* keepFlows);

        /** The construction steps, in the order the constructor takes them. */
        void bindHostScopes(const EngineOptions& opts);
        void indexBundle();
        void buildDeclSets();

        /** Content that names another engine's scope (`@patter.visits`) runs
         *  only where that engine is on this registry: without it every read
         *  would answer false and every write fail, so the flow is refused as it
         *  opens (loadGame's rebuild included) and a save as it loads, before
         *  anything changes. By then a game has built all of its engines,
         *  whatever order it built them in. The same message on every runtime. */
        void assertExternalScopes() const
        {
            for (const std::string& token : bundle_->externalScopes)
            {
                if (!registry_->has(token))
                {
                    throw StoryletError("this content names @" + token
                        + ", which no engine on this registry registered: give every engine the game's one registry");
                }
            }
        }

        void emitEngine(const std::string& flowId, const TraceEvent& evt, std::optional<double> turn)
        {
            // Retain first, then notify: the run's log is the record,
            // subscribers are the live view, and a handler that reads log()
            // should see its own event.
            if (logCap_.has_value())
            {
                // Clamped as the flow log is: a negative cap empties the log, as
                // JS's slice does, where the bare cast read it as a size beyond
                // any vector and never trimmed at all.
                const size_t cap = static_cast<size_t>(std::max(*logCap_, 0));
                EngineLogEntry entry;
                entry.event = evt;
                entry.flow = flowId;
                entry.seq = engineSeq_++;
                entry.turn = turn;
                engineLog_.push_back(std::move(entry));
                if (engineLog_.size() > cap)
                {
                    engineLog_.erase(engineLog_.begin(),
                        engineLog_.begin() + static_cast<ptrdiff_t>(engineLog_.size() - cap));
                }
            }
            std::vector<EngineTraceHandler> handlers = engineTraceHandlers_;
            for (const auto& handler : handlers) handler.second(flowId, evt);
        }

        bool engineTracing() const { return !engineTraceHandlers_.empty(); }

        BundlePtr bundle_;
        /** The options this engine was built with: hotSwap builds its replacement from them. */
        EngineOptions creationOptions_;
        double seed_ = 0;
        std::function<void(const std::string&, int)> onReplacedFlow_;
        /** The game's onError (EngineOptions), or the std::cerr warning. */
        std::function<void(const PlayError&)> onError_;
        /** The game's onRefit (EngineOptions), or null for the std::cerr warning. */
        std::function<void(const std::vector<LoadMisfit>&)> onRefit_;
        /** Take this engine's share of the registry's refits (its own keys and
         *  the host scopes it self-backs; another engine's stay for it) and
         *  tell the game: onRefit, or a warning per value. */
        void reportRefits()
        {
            std::vector<LoadMisfit> misfits = registry_->takeMisfits([this](const std::string& scope)
            {
                return scope == "story" || scope.rfind("storylets/", 0) == 0
                    || std::find(selfBacked_.begin(), selfBacked_.end(), scope) != selfBacked_.end();
            });
            if (misfits.empty()) return;
            if (onRefit_) { onRefit_(misfits); return; }
            for (const LoadMisfit& m : misfits)
            {
                const std::string line = "Storylet Engine: the save's " + m.scope + "." + m.name + " was " + m.value.toJsonString()
                    + ", which no longer fits its declaration; it is back at its default\n";
                std::fputs(line.c_str(), stderr);
            }
        }
        std::optional<int> logCap_;
        /** The host scopes the game bound (EngineOptions::hostScopes): they
         *  outlive reset and loads (the game's stores are the game's). */
        std::map<std::string, HostScope> boundHosts_;
        /** The game's one registry (or the engine's own, when it is standalone). */
        std::shared_ptr<ScopeRegistry> registry_;
        /** True when the engine made the registry: saveGame() then carries its values. */
        bool ownsRegistry_ = false;
        /** The declared host scopes this engine self-backed (standalone, no
         *  resolver bound), in bundle order. */
        std::vector<std::string> selfBacked_;
        /** Set-up problems found while building (a host scope the bundle
         *  doesn't declare), by node then message: reported as the
         *  constructor ends, when the engine can report. */
        std::vector<std::pair<std::string, std::string>> setup_;
        /** Report a set-up problem (a `setup` PlayError, which belongs to no
         *  flow): to the game's onError, and to the run log and engine tap. */
        void reportSetup(const std::string& node, const std::string& message)
        {
            PlayError error;
            error.flow = "";
            error.kind = "setup";
            error.node = node;
            error.message = message;
            onError_(error);
            if (logCap_.has_value() || engineTracing())
            {
                TraceEvent evt;
                evt.kind = TraceEvent::Kind::Diagnostic;
                evt.where = "setup";
                evt.message = message;
                emitEngine("", evt, std::nullopt);
            }
        }
        /** The keys the engine itself registered (flows keep their own), in order. */
        std::vector<std::string> registered_;
        /** The host-scope rows that open both listProperties, the engine's and
         *  a flow's: every declared host scope's properties read through its
         *  resolver, in bundle order (an opaque scope declares none, so lists
         *  none). */
        void addHostRows(std::vector<PropertyRow>& rows) const;
        /** saveGame's `registry` section, in the order a load rebuilds it. */
        OrderedMap<std::string, OrderedMap<std::string, StoryletValue>> registrySection() const;
        mutable int viewRevision_ = -1;
        mutable RegistryView view_;
        /** The walk both entry points share, and what the apply half writes. */
        struct LoadPlan
        {
            LoadReport report;
            /** The cleaned property values to move into the registry, when the
             *  envelope carries any. */
            std::optional<detail::Sections> sections;
            std::vector<std::string> spent;
            OrderedMap<std::string, FlowSave> flows;
        };
        void assertSameProject(const SaveEnvelope& envelope) const;
        /** Refuse a game's write that doesn't fit what the content declared
         *  (detail::CheckHostWrite). */
        void checkHostWrite(const std::vector<std::string>& parts, const std::string& path,
            const StoryletValue& value, const std::string& ownerId) const
        {
            detail::CheckHostWrite(*bundle_, sharedDecls_, flowDecls_, parts, path, value, ownerId);
        }
        /** The walk over a whole envelope (SaveState.h). */
        LoadPlan planLoad(const SaveEnvelope& envelope) const;

        // --- save keys ---------------------------------------------------------
        //
        // A save names cards, hands and boxes by GAME ID from version 3, as its
        // play log always did: a card deleted and made again under the same
        // Game ID is the same card to a game, so it keeps its cooldown and its
        // place as well as its play count. Earlier saves name them by internal
        // id, so a saved key is read as a Game ID first and an internal id
        // second; the two never collide, ids being generated.

        const detail::CardEntry* savedCard(const std::string& key) const
        {
            const detail::CardEntry* entry = cardsByGameId_.get(key);
            return entry ? entry : cardsById_.get(key);
        }
        const detail::HandInBox* savedHand(const std::string& key) const
        {
            const detail::HandInBox* found = handsByGameId_.get(key);
            return found ? found : handsById_.get(key);
        }
        const Box* savedBox(const std::string& key) const
        {
            const Box* const* box = boxesByGameId_.get(key);
            if (!box) box = boxesById_.get(key);
            return box ? *box : nullptr;
        }
        /** The Game ID a save names a card by; the id itself for one the build
         *  no longer has, which is all there is to name it by. */
        std::string cardKey(const std::string& id) const
        {
            const detail::CardEntry* entry = cardsById_.get(id);
            return entry ? EffectiveGameId(*entry->card) : id;
        }
        /** cardKey for a hand. */
        std::string handKey(const std::string& id) const
        {
            const detail::HandInBox* found = handsById_.get(id);
            return found ? EffectiveGameId(*found->hand) : id;
        }
        /** cardKey for a box. */
        std::string boxKey(const std::string& id) const
        {
            const Box* const* box = boxesById_.get(id);
            return box ? EffectiveGameId(**box) : id;
        }

        /** One flow's walk (SaveState.h). `otherClaims` is the rest of the
         *  world's shared ledger and is present only for a SINGLE-flow restore
         *  into a live engine: a whole-envelope load rebuilds every flow from
         *  one consistent moment, so there's nobody else to compete with. */
        FlowSave planFlowRestore(const std::string& id, const FlowSave& saved,
            const std::unordered_map<std::string, int>* otherClaims, detail::ReportDraft& draft) const;
        /** planFlowRestore's steps: the cooldowns, the board, and the clocks,
         *  each keyed by this build's internal ids. */
        OrderedMap<std::string, double> restoredCooldowns(const std::string& id, const FlowSave& saved,
            detail::ReportDraft& draft) const;
        OrderedMap<std::string, std::vector<std::string>> restoredBoard(const std::string& id, const FlowSave& saved,
            const std::unordered_map<std::string, int>* otherClaims, detail::ReportDraft& draft) const;
        OrderedMap<std::string, double> restoredTurns(const FlowSave& saved) const;

        /** Put this engine back in the registry after a failed hot swap. */
        void takeBack(std::unique_ptr<Engine>& failed, const ScopeRegistry::SaveBlob& mine);

        /** The durable declarations and durable cards on each side, built once
         *  at construction (a bundle never changes). */
        detail::DurableIndex durable_;

        detail::Partition shared_;
        detail::FlowDecls flowDecls_;
        /** The shared halves, the same way. The shared bags are built from
         *  these once, and a load report
         *  has to say what the shared side WOULD hold without building a bag,
         *  which is what makes previewLoad pure. */
        detail::FlowDecls sharedDecls_;
        OrderedMap<std::string, FlowPtr> flows_;
        /** The shared spend ledger; see isTaken / markTaken. */
        std::unordered_set<std::string> spent_;
        std::vector<EngineLogEntry> engineLog_;
        int64_t engineSeq_ = 0;
        /** The spent cards as a save names them: by Game ID, sorted (save
         *  version 3). */
        std::vector<std::string> spentIds() const;
        std::vector<EngineTraceHandler> engineTraceHandlers_;
        detail::TraceIdentities engineTraceIdentities_;
        uint64_t nextEngineTraceId_ = 1;

        // Lookups (bundle is immutable; built once). Shared with every flow.
        OrderedMap<std::string, detail::CardEntry> cardsById_;
        /** Does ANY deck or card in the bundle opt into shared scarcity? False
         *  for the overwhelming majority of projects, and when it is false the
         *  two claim-ledger walks in dealing are skipped entirely. That matters
         *  most here: sharedClaims walks every live flow's board and copies each
         *  held card id, so an unshared bundle was paying two heap allocations
         *  per held card per flow on every deal for a feature it never used. */
        bool hasShared_ = false;
        OrderedMap<std::string, detail::CardEntry> cardsByGameId_;
        OrderedMap<std::string, const Box*> boxesByGameId_;
        OrderedMap<std::string, const Box*> boxesById_;
        OrderedMap<std::string, detail::HandInBox> handsById_;
        OrderedMap<std::string, detail::HandInBox> handsByGameId_;
        /** The owner segment of a property address, both ways round. */
        detail::OwnerIndexes owners_;
        OrderedMap<std::string, const HandTemplate*> templatesById_;
        OrderedMap<std::string, detail::GroupInBox> groupsById_;
        std::unordered_set<std::string> requiredGroups_;

        /** The quality ladders, declaration-level, so they don't care which
         *  side of the sharing flag a property is on. */
        detail::Ladders ladders_;
        /** Does the bundle declare any quality? Without one, a condition
         *  evaluates with no quality channel at all. */
        bool hasQualities_ = false;
    };
}

// The Engine class is whole: a Flow can be defined, and then the Engine methods that need a whole Flow.
#define STORYLETS_ENGINE_CLASS_DEFINED
#include "Storylets/Flow.h"
#include "Storylets/SaveState.h"

namespace storylets
{
    // --- construction --------------------------------------------------------------

    inline Engine::Engine(BundlePtr bundle, const EngineOptions& opts)
        : bundle_(std::move(bundle)), creationOptions_(opts), seed_(opts.seed), onReplacedFlow_(opts.onReplacedFlow),
          onError_(opts.onError ? opts.onError : [](const PlayError& e)
          {
              const std::string line = e.kind == "setup" ? "Storylet Engine: " + e.message + "\n"
                  : "Storylet Engine: the condition on " + e.node + " in flow '" + e.flow
                  + "' failed, counted as false: " + e.message + "\n";
              std::fputs(line.c_str(), stderr);
          }),
          onRefit_(opts.onRefit)
    {
        // First, before anything is indexed or registered, so a refusal leaves
        // the game's registry untouched.
        if (!bundle_) throw StoryletError("the engine needs a bundle");
        detail::RefuseUnreadableBundle(*bundle_);
        if (opts.log) logCap_ = opts.logCap;
        bindHostScopes(opts);
        registry_ = opts.registry ? opts.registry : std::make_shared<ScopeRegistry>();
        ownsRegistry_ = !opts.registry;
        indexBundle();
        hasQualities_ = detail::BuildLadders(*bundle_, templatesById_, ladders_);
        buildDeclSets();
        durable_.shared = detail::DurableProps(owners_, sharedDecls_);
        durable_.flow = detail::DurableProps(owners_, flowDecls_);
        // The shared stores, once, for the engine's life: a reset or a load
        // reseeds the bags in place, so the registry never sees them come and go.
        shared_ = detail::BuildPartition(owners_, sharedDecls_);
        mountSharedScopes();
        // The shared bags claimed values the game may have loaded first.
        reportRefits();
        // Last, so the game's handler and the run log hear about an engine that
        // is ready to be asked.
        for (const auto& problem : setup_) reportSetup(problem.first, problem.second);
    }

    /** Each host scope the game bound; an empty binding (no get, no set) binds
     *  nothing. Tokens are case-sensitive everywhere, so a near miss is
     *  reported, never folded: folding would make a second spelling of the
     *  scope. Another engine's scope the content names is that engine's to
     *  declare. */
    inline void Engine::bindHostScopes(const EngineOptions& opts)
    {
        for (const auto& pair : opts.hostScopes)
        {
            if (!pair.second.get && !pair.second.set) continue;
            boundHosts_.insert(pair);
            const std::string& token = pair.first;
            const std::vector<std::string>& external = bundle_->externalScopes;
            if (FindHostScope(*bundle_, token) || std::find(external.begin(), external.end(), token) != external.end()) continue;
            const HostScopeSpec* near = nullptr;
            for (const HostScopeSpec& spec : bundle_->hostScopes)
            {
                if (wildwinter::expr::LowercaseName(spec.token) == wildwinter::expr::LowercaseName(token)) { near = &spec; break; }
            }
            setup_.emplace_back(token, near
                ? "hostScopes binds \"" + token + "\", which this bundle doesn't declare: it declares \"" + near->token + "\", and a scope's token is case-sensitive"
                : "hostScopes binds \"" + token + "\", which this bundle doesn't declare");
        }
    }

    /** The lookups over the bundle, built once: a bundle never changes. */
    inline void Engine::indexBundle()
    {
        // The value scope's segments come off the whole bundle at once (a tag
        // gameId is only unique within its group), so they're built before the
        // walk rather than tag by tag inside it.
        detail::IndexValueOwners(owners_.value, *bundle_);
        for (const auto& box : bundle_->boxes)
        {
            boxesById_.set(box.id, &box);
            boxesByGameId_.set(EffectiveGameId(box), &box);
            detail::IndexOwner(owners_.box, box);
            for (const auto& group : box.tagGroups)
            {
                groupsById_.set(group.id, detail::GroupInBox{&group, &box});
                if (group.required) requiredGroups_.insert(group.id);
            }
            for (const auto& deck : box.decks)
            {
                detail::IndexOwner(owners_.deck, deck);
                // TRUE, not merely present: a deck that says `shared: false`
                // shares nothing, and mustn't cost every deal the ledger walks.
                if (deck.shared.has_value() && *deck.shared) hasShared_ = true;
                for (const auto& card : deck.cards)
                {
                    detail::CardEntry entry{&card, &deck, &box};
                    cardsById_.set(card.id, entry);
                    cardsByGameId_.set(EffectiveGameId(card), entry);
                    if (card.shared.has_value() && *card.shared) hasShared_ = true;
                    if (detail::CardIsDurable(card, deck))
                    {
                        const bool shared = detail::CardIsShared(card, deck.shared.has_value() && *deck.shared);
                        (shared ? durable_.sharedCards : durable_.flowCards).push_back(entry);
                    }
                }
            }
            for (const auto& t : box.handTemplates)
            {
                templatesById_.set(t.id, &t);
            }
            for (const auto& hand : box.hands)
            {
                detail::HandInBox entry{&hand, &box};
                handsById_.set(hand.id, entry);
                handsByGameId_.set(EffectiveGameId(hand), entry);
                detail::IndexOwner(owners_.hand, hand);
            }
        }
        // The project map's group: by id like any group, so a hand's binding, a
        // filled hole and tag matching need no logic of their own for it. Which
        // boxes may NAME it is Flow::groupInBox's business; which may reference
        // it at all was settled by the refusal at construction.
        if (bundle_->map.has_value())
        {
            const TagGroup& group = bundle_->map->group;
            groupsById_.set(group.id, detail::GroupInBox{&group, nullptr});
            if (group.required) requiredGroups_.insert(group.id);
        }
    }

    /** Both halves of every declaration list, worked out once: each openFlow
     *  builds its bags from the per-flow half, and a load report asks either
     *  half what it declares without building anything at all. The zones come
     *  once, after every box: the order the bags are built in. */
    inline void Engine::buildDeclSets()
    {
        for (const bool shared : {false, true})
        {
            detail::FlowDecls& decls = shared ? sharedDecls_ : flowDecls_;
            decls.story = detail::Half("story", bundle_->story.properties, shared);
            for (const auto& box : bundle_->boxes)
            {
                decls.box.set(box.id, detail::Half("box", box.properties, shared));
                for (const auto& deck : box.decks) decls.deck.set(deck.id, detail::Half("deck", deck.properties, shared));
                for (const auto& hand : box.hands) decls.hand.set(hand.id, detail::Half("hand", handDecls(hand), shared));
                for (const auto& group : box.tagGroups)
                {
                    for (const auto& tag : group.tags) decls.value.set(tag.id, detail::Half("value", tag.properties, shared));
                }
            }
            if (bundle_->map.has_value())
            {
                for (const auto& tag : bundle_->map->group.tags) decls.value.set(tag.id, detail::Half("value", tag.properties, shared));
            }
        }
    }

    // --- flows and the run --------------------------------------------------------

    inline Engine::~Engine()
    {
        // An engine goes away: its bags go with it, so the game's registry never
        // holds a scope nobody answers for, and a flow handle still held reads
        // as closed rather than reaching into a dead engine.
        for (const auto& pair : flows_) pair.second->markClosed();
        flows_.clear();
        for (const auto& key : registered_)
        {
            if (registry_->has(key)) registry_->remove(key);
        }
        registered_.clear();
    }

    inline FlowPtr Engine::openFlow(const std::string& id, const OpenFlowOptions& opts)
    {
        return open(id, opts, false);
    }

    inline FlowPtr Engine::open(const std::string& id, const OpenFlowOptions& opts, bool claim)
    {
        if (opts.durable.has_value() && opts.restore.has_value())
        {
            throw StoryletError("openFlow \"" + id
                + "\": restore and durable cannot be given together; a restore already carries the flow's durable state");
        }
        std::optional<PocketPlan> pocket;
        if (opts.durable.has_value()) pocket = planPocket(id, *opts.durable);
        assertExternalScopes();
        // The world's claims WITHOUT this name, taken before the replace: a
        // resume competes with the other flows, never with the flow it's
        // replacing (which is about to release everything it holds).
        std::unordered_map<std::string, int> otherClaims;
        if (opts.restore.has_value()) otherClaims = sharedClaimsExcept(id);
        retire(id);
        // A fresh open is a reset of that name: values a load left waiting for
        // it aren't this flow's.
        if (!claim) registry_->discardParked(detail::FlowPrefix(id));
        FlowPtr flow = std::make_shared<Flow>(this, id, opts.seed.has_value() ? *opts.seed : seed_);
        flows_.set(id, flow);
        if (opts.restore.has_value())
        {
            detail::ReportDraft draft;
            const FlowSave clean = planFlowRestore(id, *opts.restore, &otherClaims, draft);
            flow->restore(clean);
            if (opts.onRestoreReport)
            {
                opts.onRestoreReport(detail::FinishReport(bundle_->content, bundle_->content, {id}, draft));
            }
        }
        if (pocket.has_value())
        {
            flow->writeDurable(pocket->plan);
            if (opts.onRestoreReport)
            {
                opts.onRestoreReport(detail::FinishReport(bundle_->content, opts.durable->content, {id}, pocket->draft));
            }
        }
        return flow;
    }

    inline Engine::PocketPlan Engine::planPocket(const std::string& id, const DurableSave& save) const
    {
        detail::AssertDurable(bundle_->content, save);
        PocketPlan pocket;
        pocket.plan = detail::PlanDurable(cardsByGameId_, durable_.flow, durable_.flowCards, save, id, pocket.draft);
        return pocket;
    }

    inline void Engine::retire(const std::string& id)
    {
        const FlowPtr* existing = flows_.get(id);
        if (!existing) return;
        // Said BEFORE the old flow goes inert, while its board can still be read.
        const int dealt = static_cast<int>((*existing)->heldCardIds().size());
        if (dealt > 0 && onReplacedFlow_) onReplacedFlow_(id, dealt);
        (*existing)->markClosed();
    }

    inline void Engine::closeFlow(const std::string& id)
    {
        const FlowPtr* found = flows_.get(id);
        if (!found) return;
        FlowPtr flow = *found;
        flows_.remove(id);
        flow->markClosed();
    }

    inline void Engine::reset()
    {
        dropRun(nullptr);
        reseedShared();
        // Values loaded for bags nobody has claimed yet are the old run's too: a
        // flow opened after the reset must not pick them up. Other engines' stay.
        registry_->discardParked(std::string("storylets/"));
    }

    inline void Engine::dropRun(const std::unordered_set<std::string>* keepFlows)
    {
        // The log is a run-lifetime utility and is not saved; a reset is a new run.
        engineLog_.clear();
        for (const auto& pair : flows_)
        {
            pair.second->releaseBags(keepFlows != nullptr && keepFlows->count(pair.first) > 0);
            pair.second->markClosed();
        }
        flows_.clear();
        spent_.clear();
    }

    inline std::vector<std::string> Engine::spentIds() const
    {
        std::vector<std::string> ids;
        ids.reserve(spent_.size());
        for (const auto& id : spent_) ids.push_back(cardKey(id));
        std::sort(ids.begin(), ids.end());
        return ids;
    }

    inline std::unordered_map<std::string, int> Engine::sharedClaims() const
    {
        return claimsHeld(nullptr);
    }

    inline std::unordered_map<std::string, int> Engine::sharedClaimsExcept(const std::string& id) const
    {
        return claimsHeld(&id);
    }

    inline std::unordered_map<std::string, int> Engine::claimsHeld(const std::string* except) const
    {
        // Read straight off each board rather than through heldCardIds, which
        // copies every held id into a fresh vector per flow per deal.
        std::unordered_map<std::string, int> counts;
        for (const auto& pair : flows_)
        {
            if (except && pair.first == *except) continue;
            for (const auto& hand : pair.second->boardContents_)
            {
                for (const auto& cardId : hand.second) ++counts[cardId];
            }
        }
        return counts;
    }

    inline StoryletValue Engine::getProperty(const std::string& path) const
    {
        const std::vector<std::string> parts = detail::SplitPath(path);
        // The owner segment is resolved ONCE, here, and handed on: setProperty
        // reads through the same call with the same answer, so the read that
        // refuses a write and the write itself can never disagree about which
        // store an address names.
        std::optional<OwnedAddress> owned;
        if (parts.size() == 3 && detail::IsOwnedScope(parts[0])) owned = resolveOwned(parts);
        return readShared(path, parts, owned);
    }

    inline StoryletValue Engine::readShared(const std::string& path, const std::vector<std::string>& parts,
        const std::optional<OwnedAddress>& owned) const
    {
        if (parts.size() == 2 && hostScope(parts[0]))
        {
            std::optional<StoryletValue> hv = hostGet(parts[0], parts[1]);
            if (!hv.has_value()) throw StoryletError("no property at \"" + path + "\"");
            return *hv;
        }
        // Another engine's game-wide scope (`patter.gold`): every engine reads every scope.
        if (parts.size() == 2 && parts[0] != "story" && registry_->has(parts[0]))
        {
            std::optional<StoryletValue> v = registry_->get(parts[0], parts[1]);
            if (!v.has_value()) throw StoryletError("no property at \"" + path + "\"");
            return *v;
        }
        if (parts.size() == 2 && parts[0] == "story")
        {
            std::optional<StoryletValue> sv = shared_.story->get(parts[1]);
            if (sv.has_value()) return *sv;
            for (const auto& d : flowDecls_.story)
            {
                if (d.name == parts[1])
                {
                    throw StoryletError("\"" + path + "\" is per-flow state - read it on a Flow, not the Engine");
                }
            }
            throw StoryletError("no property at \"" + path + "\"");
        }
        if (owned.has_value())
        {
            const std::string& kind = owned->kind;
            const OrderedMap<std::string, std::shared_ptr<PropertyBag>>& sharedKind = detail::KindOf(shared_, kind);
            const OrderedMap<std::string, std::vector<PropertyDecl>>& flowKind = detail::KindOf(flowDecls_, kind);
            const std::shared_ptr<PropertyBag>* bag = sharedKind.get(owned->id);
            if (bag)
            {
                std::optional<StoryletValue> v = (*bag)->get(owned->name);
                if (v.has_value()) return *v;
            }
            const std::vector<PropertyDecl>* decls = flowKind.get(owned->id);
            if (decls)
            {
                for (const auto& d : *decls)
                {
                    if (d.name == owned->name)
                    {
                        throw StoryletError("\"" + path + "\" is per-flow state - read it on a Flow, not the Engine");
                    }
                }
            }
            // The error names the segment the CALLER wrote, never the id it
            // resolved to: an address the reader did not type teaches nothing.
            if (!bag && !decls) throw StoryletError("no " + kind + " store \"" + owned->segment + "\"");
            throw StoryletError("no property at \"" + path + "\"");
        }
        throw StoryletError("bad property path \"" + path + "\"");
    }

    inline void Engine::setProperty(const std::string& path, const StoryletValue& value)
    {
        const std::vector<std::string> parts = detail::SplitPath(path);
        if (parts.size() == 2 && hostScope(parts[0]))
        {
            checkHostWrite(parts, path, value, std::string());
            if (!hostCanSet(parts[0])) throw StoryletError("@" + parts[0] + " is read-only here: the host bound no write");
            hostSet(parts[0], parts[1], value, /*host=*/true);
            return;
        }
        if (parts.size() == 2 && parts[0] != "story" && registry_->has(parts[0]))
        {
            // Another engine's game-wide scope, written as the host. A refusal (a scope
            // lent with no setter) is the kernel's RegistryError, rethrown as StoryletError.
            kernelCall([&] { registry_->set(parts[0], parts[1], value, /*host=*/true); });
            return;
        }
        // Resolved once, then reused for both halves, so the write lands in the
        // store the read checked.
        std::optional<OwnedAddress> owned;
        if (parts.size() == 3 && detail::IsOwnedScope(parts[0])) owned = resolveOwned(parts);
        // Reuse the read-side routing: a per-flow or unknown ref throws the
        // same message before anything is written.
        readShared(path, parts, owned);
        checkHostWrite(parts, path, value, owned.has_value() ? owned->id : std::string());
        PropertyBag* bag = shared_.story.get();
        if (owned.has_value())
        {
            const std::shared_ptr<PropertyBag>* found = detail::KindOf(shared_, owned->kind).get(owned->id);
            if (!found) throw StoryletError("no " + owned->kind + " store \"" + owned->segment + "\"");
            bag = found->get();
        }
        // A HOST write, in any scope: silent under the firing rule, visible to the
        // audit hook, and never refused by a `writable: false`: that flag is the
        // story's promise about its own outcomes, and this is the game speaking.
        bag->set(parts.back(), value, /*silent=*/true, "host setProperty", /*host=*/true);
    }

    inline void Engine::addHostRows(std::vector<PropertyRow>& rows) const
    {
        for (const HostScopeSpec& spec : bundle_->hostScopes)
        {
            for (const auto& d : spec.declarations)
            {
                PropertyRow r;
                r.path = spec.token + "." + d.name;
                r.name = d.name;
                r.type = d.type;
                std::optional<StoryletValue> value = hostGet(spec.token, d.name);
                r.value = value.has_value() ? *value : d.defaultOrTypeDefault();
                r.defaultValue = d.defaultOrTypeDefault();
                r.values = d.values;
                r.stages = d.stages;
                // Whether the resolver can be written at all AND what the declaration
                // says, which is the kernel's own rule for a foreign scope: a row is
                // where `writable: false` is meant to SHOW.
                r.writable = hostCanSet(spec.token) && !HostScopeReadOnly(spec, d.name);
                rows.push_back(std::move(r));
            }
        }
    }

    inline std::vector<PropertyRow> Engine::listProperties() const
    {
        std::vector<PropertyRow> rows;
        addHostRows(rows);
        // No path prefix passed in: the bag composes the address from its own
        // pathPrefix, so the row arrives complete.
        auto add = [&rows](const PropertyBag& bag)
        {
            for (const auto& row : bag.rows()) rows.push_back(row);
        };
        add(*shared_.story);
        for (const auto& pair : shared_.box) add(*pair.second);
        for (const auto& pair : shared_.deck) add(*pair.second);
        for (const auto& pair : shared_.hand) add(*pair.second);
        for (const auto& pair : shared_.value) add(*pair.second);
        return rows;
    }

    inline SaveEnvelope Engine::saveGame() const
    {
        SaveEnvelope envelope;
        envelope.schema = SAVE_SCHEMA;
        envelope.content = bundle_->content;
        if (ownsRegistry_) envelope.registry = registrySection();
        envelope.shared.spent = spentIds();
        // JS object order: integer-like flow ids first. The
        // reference writes `flows` as an object, so this is the order its
        // bytes have and the order any load reopens them in.
        for (const auto& id : detail::JsKeyOrder(flows_.keys())) envelope.flows.set(id, (*flows_.get(id))->snapshot(false));
        return envelope;
    }

    /** The registry's values in CANONICAL order, the order a load rebuilds
     *  them in: the engine-wide keys as the constructor registered them, then
     *  each flow's keys in the order the save's `flows` lists them, JS object
     *  order (each flow's own registration order within it),
     *  then anything else the registry holds (values still waiting for a key),
     *  as the registry lists it. The registry itself lists keys in
     *  registration order, and a flow replaced in place (open() keeps its slot
     *  in flows_) re-registers its keys at the END, so openFlow("a");
     *  openFlow("b"); openFlow("a") saved b's keys before a's while a load
     *  rebuilt a's first: the same run, different .storyletsave bytes, and a
     *  save loaded and saved again no longer equal to itself. Order doesn't
     *  matter on READ, so a save written in the old order loads
     *  as before. */
    inline OrderedMap<std::string, OrderedMap<std::string, StoryletValue>> Engine::registrySection() const
    {
        const OrderedMap<std::string, OrderedMap<std::string, StoryletValue>> all = registry_->save();
        OrderedMap<std::string, OrderedMap<std::string, StoryletValue>> out;
        auto take = [&all, &out](const std::string& key)
        {
            const OrderedMap<std::string, StoryletValue>* found = all.get(key);
            if (found && !out.contains(key)) out.set(key, *found);
        };
        for (const auto& key : registered_) take(key);
        // The flows in the order the save's `flows` lists them.
        for (const auto& id : detail::JsKeyOrder(flows_.keys()))
        {
            for (const auto& key : (*flows_.get(id))->registered_) take(key);
        }
        for (const auto& pair : all) take(pair.first);
        return out;
    }

    inline FlowSave Engine::saveFlow(const std::string& id) const
    {
        const FlowPtr* found = flows_.get(id);
        if (!found) throw StoryletError("unknown flow \"" + id + "\"");
        // Parked whole, properties included: a parked flow's bags leave the
        // registry when it closes, so its values have to travel with it.
        return (*found)->snapshot(true);
    }

    inline void Engine::assertSameProject(const SaveEnvelope& envelope) const
    {
        if (envelope.content.project != bundle_->content.project)
        {
            throw StoryletError("save is for project \"" + envelope.content.project
                + "\", bundle is \"" + bundle_->content.project + "\"");
        }
    }

    inline LoadReport Engine::previewLoad(const SaveEnvelope& envelope) const
    {
        detail::RefuseUnreadableSave(envelope);
        assertSameProject(envelope);
        LoadPlan plan = planLoad(envelope);
        if (!plan.sections.has_value()) return std::move(plan.report);
        // The held cards are checked against the values the envelope carries,
        // which only a load puts in place: so the load runs on a scratch engine
        // of its own, with its own registry, and this one is left as it was.
        EngineOptions opts;
        opts.seed = creationOptions_.seed;
        opts.hostScopes = creationOptions_.hostScopes;
        opts.onError = [](const PlayError&) {};
        try
        {
            Engine scratch(bundle_, opts);
            return scratch.loadGame(envelope);
        }
        catch (...)
        {
            return std::move(plan.report);
        }
    }

    inline LoadReport Engine::previewFlowRestore(const std::string& id, const FlowSave& saved) const
    {
        detail::ReportDraft draft;
        const std::unordered_map<std::string, int> otherClaims = sharedClaimsExcept(id);
        planFlowRestore(id, saved, &otherClaims, draft);
        return detail::FinishReport(bundle_->content, bundle_->content, {id}, draft);
    }

    inline LoadReport Engine::loadGame(const SaveEnvelope& envelope)
    {
        // The game's own refitting load of its registry lands before this one:
        // reported as the load ends, whether it returned or threw.
        LoadReport report;
        try { report = loadGameInto(envelope); }
        catch (...) { reportRefits(); throw; }
        reportRefits();
        return report;
    }

    inline LoadReport Engine::loadGameInto(const SaveEnvelope& envelope)
    {
        detail::RefuseUnreadableSave(envelope);
        assertSameProject(envelope);
        assertExternalScopes();
        LoadPlan plan = planLoad(envelope);
        if (plan.sections.has_value())
        {
            // The envelope carries the values: every bag of this engine back to
            // its defaults, then the cleaned values over them.
            reset();
            // The engine's own registry takes the save wholesale. A game's
            // registry may hold values the game loaded for other engines, still
            // waiting: add to those, never replace them.
            registry_->load(*plan.sections, /*keepParked=*/!ownsRegistry_);
        }
        else
        {
            std::unordered_set<std::string> keep;
            for (const auto& pair : plan.flows) keep.insert(pair.first);
            dropRun(&keep);
        }
        for (const auto& id : plan.spent) spent_.insert(id);
        for (const auto& pair : plan.flows)
        {
            open(pair.first, OpenFlowOptions(), /*claim=*/true)->restore(pair.second);
        }
        if (!plan.sections.has_value()) return std::move(plan.report);
        // With the values in place, every held card is checked as a deal
        // checks it, and what no longer qualifies goes, in the report: a save
        // from before a content edit could otherwise put back a card whose
        // condition is now false. A game that loads its own registry has no
        // values here yet: its next deal does the same.
        std::vector<LoadEviction> dropped;
        for (const auto& pair : plan.flows)
        {
            const FlowPtr* flow = flows_.get(pair.first);
            if (!flow) continue;
            for (auto& e : (*flow)->dropUnqualified()) dropped.push_back(std::move(e));
        }
        if (dropped.empty()) return std::move(plan.report);
        LoadReport report = std::move(plan.report);
        report.exact = false;
        for (auto& e : dropped) report.evicted.push_back(std::move(e));
        detail::SortEvictions(report.evicted);
        return report;
    }

    inline DurableSave Engine::saveDurable() const
    {
        DurableSave memory;
        memory.content = bundle_->content;
        memory.values = detail::DurableValues(shared_, durable_.shared);
        for (const detail::CardEntry& entry : durable_.sharedCards)
        {
            if (spent_.count(entry.card->id) > 0) memory.spent.push_back(EffectiveGameId(*entry.card));
        }
        std::sort(memory.spent.begin(), memory.spent.end());
        return memory;
    }

    inline LoadReport Engine::loadDurable(const DurableSave& memory)
    {
        detail::AssertDurable(bundle_->content, memory);
        detail::ReportDraft draft;
        const detail::DurablePlan plan = detail::PlanDurable(cardsByGameId_, durable_.shared, durable_.sharedCards, memory,
            std::nullopt, draft);
        // Every shared durable property takes the memory's value or, where the
        // memory has none that fits, its default: the memory is the whole of
        // this half, so a value it lacks is not left as this run found it.
        std::vector<const StoryletValue*> planned(durable_.shared.size(), nullptr);
        for (const auto& pair : plan.values) planned[pair.first] = &pair.second;
        for (size_t i = 0; i < durable_.shared.size(); ++i)
        {
            const detail::DurableProp& prop = durable_.shared[i];
            detail::PutDurable(detail::DurableBag(shared_, prop), prop.decl.name,
                planned[i] ? *planned[i] : prop.decl.defaultOrTypeDefault());
        }
        for (const std::string& cardId : plan.cards) spent_.insert(cardId);
        return detail::FinishReport(bundle_->content, memory.content, {}, draft);
    }

    inline Engine::HotSwapResult Engine::hotSwap(BundlePtr bundle, const std::function<void(EngineOptions&)>& change)
    {
        if (!bundle) throw StoryletError("hotSwap needs a bundle");
        // A load's project refusal, asked before anything moves.
        if (bundle->content.project != bundle_->content.project)
        {
            throw StoryletError("hotSwap: the bundle is for project \"" + bundle->content.project
                + "\", this engine runs \"" + bundle_->content.project + "\"");
        }
        // The options this engine was built with, and only what `change` edits differs.
        EngineOptions opts = creationOptions_;
        if (change) change(opts);
        SaveEnvelope snapshot = saveGame();
        HotSwapResult result;
        if (ownsRegistry_)
        {
            // Its own registry: a save and a load into a new engine, as it always
            // was, and this engine is left untouched.
            EngineOptions own = opts;
            own.registry = nullptr;
            result.engine = std::make_unique<Engine>(std::move(bundle), own);
            result.report = result.engine->loadGame(snapshot);
            return result;
        }
        ScopeRegistry& reg = *registry_;
        // This engine's own values, registered or still waiting for a flow.
        ScopeRegistry::SaveBlob mine;
        for (const auto& section : reg.save())
        {
            if (section.first == "story" || section.first.compare(0, 10, "storylets/") == 0) mine.set(section.first, section.second);
        }
        std::unordered_set<std::string> held(registered_.begin(), registered_.end());
        for (const auto& pair : flows_) held.insert(pair.second->registered_.begin(), pair.second->registered_.end());
        ScopeRegistry::SaveBlob waiting;
        for (const auto& section : mine)
        {
            if (!held.count(section.first)) waiting.set(section.first, section.second);
        }
        // Step out of the registry. The bags keep their values, so stepping back in is exact.
        for (const auto& key : registered_)
        {
            if (reg.has(key)) reg.remove(key);
        }
        registered_.clear();
        for (const auto& pair : flows_) pair.second->releaseBags(false);
        EngineOptions next = opts;
        next.registry = registry_;
        std::unique_ptr<Engine> replacement;
        try
        {
            replacement = std::make_unique<Engine>(std::move(bundle), next);
            snapshot.registry = mine;
            result.report = replacement->loadGame(snapshot);
            // Values that were waiting for a flow wait on, for the replacement's flow of that name.
            ScopeRegistry::SaveBlob stillWaiting;
            for (const auto& section : waiting)
            {
                if (!reg.has(section.first)) stillWaiting.set(section.first, section.second);
            }
            if (!stillWaiting.empty()) reg.load(stillWaiting, /*keepParked=*/true);
            dropRun(nullptr);
            result.engine = std::move(replacement);
            return result;
        }
        catch (...)
        {
            takeBack(replacement, mine);
            rethrowKernelError();
        }
    }

    /** The replacement goes, and its registrations with it (a constructor
     *  that failed part way already took its own out, parking what it had
     *  claimed), so this engine's keys are cleared of anything waiting,
     *  registered again, and its own values laid back over them (the waiting
     *  ones parked again). */
    inline void Engine::takeBack(std::unique_ptr<Engine>& failed, const ScopeRegistry::SaveBlob& mine)
    {
        ScopeRegistry& reg = *registry_;
        failed.reset();
        reg.discardParked(std::string("storylets/"));
        mountSharedScopes();
        for (const auto& pair : flows_) pair.second->registerBags();
        // `story` may have claimed what the failed replacement parked there:
        // back to its declarations, then this engine's own values over it.
        reseedShared();
        reg.load(mine, /*keepParked=*/true);
    }
}
