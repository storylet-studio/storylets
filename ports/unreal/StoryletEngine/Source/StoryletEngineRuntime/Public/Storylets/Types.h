// The public types: host scopes, the engine's options, the problems it plays through, durable halves, the
// views a deal and a peek hand back, and the trace and its log entries. Mirrors the JS runtime's types.ts.
#pragma once

#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "Storylets/Bundle.h"
#include "Storylets/Kernel.h"   // the shared kernel (Expr/), its names in `storylets`, and kernelCall
#include "Storylets/StoryletValue.h"

namespace storylets
{
    /** A host scope's resolver: a `get` and an optional `set` the game
     *  provides so the story can read (and, if you allow it, write) values the
     *  game owns, `@world.*` among them, at run time. Property metadata (types,
     *  read-only) comes from the compiled bundle's declarations; the values
     *  live in the game and are never stored or saved by this engine. `set`
     *  may be left empty for a read-only binding. Patterplay's HostScope. */
    struct HostScope
    {
        std::function<std::optional<StoryletValue>(const std::string&)> get;
        std::function<void(const std::string&, const StoryletValue&)> set;
    };

    /** The name before host scopes, when @world was the one scope a game
     *  could bind. Deprecated: bind it as EngineOptions::hostScopes["world"]. */
    using WorldResolver = HostScope;

    /**
     * A content error the engine played through. Content can fail at run time
     * in ways the compiler can't see: a host value of the wrong type, a
     * resolver that throws, a division by zero. A deal never stops for one: the
     * condition counts as false, so the card, deck or hand isn't available,
     * and the error is reported through EngineOptions::onError and as a
     * `diagnostic` trace event, so with tracing off a resolver typo still
     * doesn't look like a card that never came up. The same rule and the same
     * shape as Patterplay's, on all four runtimes.
     */
    struct PlayError
    {
        /** The flow it happened in; empty for a `setup` report, which belongs
         *  to no flow. */
        std::string flow;
        /** What failed: "condition" (a Storylets deal evaluates only
         *  conditions), or "setup" (how the engine was set up: a host scope
         *  the bundle doesn't declare, reported as the constructor ends). */
        std::string kind = "condition";
        /** Whose condition: `card <gameId>`, `deck <gameId>`, `hand <gameId>`
         *  or `outcome <card gameId>/<outcome gameId>`. For `setup`, the
         *  host-scope token at fault. */
        std::string node;
        /** The expression's source text, when the bundle carries it; empty
         *  when it doesn't. */
        std::string source;
        std::string message;
    };

    struct EngineOptions
    {
        /** Default seed for each flow's PRNG; override per flow in openFlow.
         *  The same seed deals the same cards on every runtime. Default 0. */
        double seed = 0;
        /** Retain each flow's event log for introspection. Off by default;
         *  subscribeTrace stays the zero-retention stream. */
        bool log = false;
        /** Retained log cap (oldest dropped first) when log is on. */
        int logCap = 1000;
        /** The host scopes the game binds, by token without the `@`: for
         *  each, a resolver over values the game owns and the story reads (and,
         *  where `set` is given, writes), such as `hostScopes["world"]` for
         *  `@world.*`. A declared scope left unbound is self-backed by a
         *  standalone engine from its defaults, as a property the registry
         *  stores and saves. Engine-level, shared by all flows, never saved:
         *  the game keeps these values. A game running several engines
         *  registers its scopes in its registry itself instead, and binds none
         *  here. Tokens are case-sensitive: a token the bundle doesn't declare
         *  is reported (`setup`, through onError as the constructor ends),
         *  naming the declared spelling when only the case differs.
         *  Patterplay's option, name for name, on every runtime. */
        std::map<std::string, HostScope> hostScopes;
        /** The game's registry: ONE per game, holding every engine's
         *  properties except those the game keeps itself, saved once. Given
         *  one, the engine registers its own scopes in it (@story under
         *  `story`, every other bag under a key starting `storylets/`, and
         *  each scope `hostScopes` binds), reads every other scope from it,
         *  and saveGame() leaves the property values to the game. The host
         *  scopes the bundle declares are then the game's to register: owned
         *  if the registry should store them, foreign if the game keeps them.
         *  Null, the engine makes its own registry and acts as its own game: it
         *  self-backs every host scope the bundle declares and nobody bound,
         *  and saveGame() carries the registry's values too. Held shared, so a
         *  game and each engine it runs keep the one registry alive between
         *  them. */
        std::shared_ptr<ScopeRegistry> registry;
        /** Diagnostics hook (opt-in, dev only): fired when openFlow REPLACES a
         *  flow that still had cards dealt (flow id, count). Behaviour is
         *  unchanged; this makes observable the host that calls openFlow straight
         *  after loadGame and discards the restored hand (getFlow is the call).
         *  Parity with the JS runtime's onReplacedFlow. Zero cost when unset. */
        std::function<void(const std::string&, int)> onReplacedFlow;
        /** Told of every condition the engine couldn't evaluate and counted as
         *  false (see PlayError), whether or not anything is tracing, and of
         *  each set-up problem (kind "setup", reported as the constructor
         *  ends). Unset: a warning on std::cerr. The UE wrapper always sets it
         *  (the OnError event, or a Warning in the log). Patterplay's onError,
         *  the same shape; parity with the JS runtime's. */
        std::function<void(const PlayError&)> onError;
        /** Told what the registry's refitting loads put back for this engine:
         *  a saved value that no longer fits its declaration (a stage, an enum
         *  value or a flag deleted since the save, or a value of another type)
         *  goes back to its default, and each one comes here with what the save
         *  held. A game that loads its own registry passes refit
         *  (`load(blob, false, true)`) and hears its Storylets share here as
         *  the engine's bags claim it: at construction, as a flow opens, and as
         *  a save loads. Only this engine's keys (`story`, `storylets/...`, the
         *  host scopes it self-backs): the other engines on the registry take
         *  theirs. Unset: a warning per value on std::cerr, so a drifted save is
         *  never silent. The UE wrapper always sets it (the OnRefit event, or a
         *  Warning in the log). Patterplay's onRefit, the same shape; parity
         *  with the JS runtime's. */
        std::function<void(const std::vector<LoadMisfit>&)> onRefit;
    };

    /** The schema tag every durable half carries, so the shape can change later
     *  and a runtime can tell which one it was given. */
    inline const char* const DURABLE_SCHEMA = "storylets/durable@1";

    /**
     * One DURABLE HALF: what outlives a run. The engine's half
     * (Engine::saveDurable) is the installation's memory, a flow's half
     * (Flow::saveDurable) is the player's pocket, and the two have one shape.
     *
     * Keyed the way everything host-facing is, because a half is meant to
     * cross builds: a value by its property ADDRESS, exactly as
     * listProperties() prints it and setProperty takes it (`story.souls`,
     * `hand.the-elder.met`, `value.harbour/docks.lamps`), and a spend by the
     * card's GAMEID. A save keys its property values by internal id so they
     * survive a rename; a durable half keys by name so a person can read it,
     * and a rename shows up in the report instead. serializeDurable /
     * deserializeDurable (Storylets/Save.h) are its string boundary.
     */
    struct DurableSave
    {
        /** DURABLE_SCHEMA when written; anything else is refused on load. */
        std::string schema = DURABLE_SCHEMA;
        /** The build it was taken from: a load reports drift against it, and
         *  refuses another project's. */
        BundleContent content;
        /** Every durable property on this half, by address, keys sorted. */
        OrderedMap<std::string, StoryletValue> values;
        /** The durable `redraw: never` spends on this half, by card gameId,
         *  sorted. */
        std::vector<std::string> spent;
        /** Addresses this half carries with a value no property can hold: a
         *  JSON null, an object, or an array of anything but strings. Only
         *  deserializeDurable fills it (saveDurable never writes one), so that
         *  a hand-edited or foreign half is reported rather than refused: a
         *  load files each one as JS files a value its declaration doesn't
         *  take, retyped where the address is durable on that side and dropped
         *  where it isn't, and writes nothing for it. */
        std::vector<std::string> unreadable;
    };

    struct OpenFlowOptions
    {
        /** Seed for this flow's PRNG (absent = the engine's seed). */
        std::optional<double> seed;
        /**
         * Open this flow AS IT WAS: a blob from saveFlow, applied to the freshly
         * opened (or replaced) flow before the handle comes back.
         *
         * An option on openFlow rather than a Flow::restore verb on purpose:
         * restoring INTO a running flow is the trap hosts keep falling into
         * (openFlow REPLACES), and "open this flow as it was" is one act. Drift
         * is tolerated exactly as loadGame tolerates it, with one addition,
         * because this restore lands in a LIVE engine: a shared card whose world
         * copies are all held by the OTHER open flows isn't put back, and is
         * reported as claimed-elsewhere. Ask previewFlowRestore first to see
         * that coming.
         */
        std::optional<FlowSave> restore;
        /**
         * Open this flow with its POCKET in: a durable half from
         * Flow::saveDurable, written into the fresh flow before the handle
         * comes back. The flow starts as any new flow does, on its own seed and
         * clocks, with the pocket's values laid over its defaults and its
         * durable spends spent. What no longer fits this build is reported
         * through onRestoreReport, as loadDurable reports the engine's half.
         *
         * Refused together with `restore`: a restore already carries the
         * flow's durable values, so a pocket beside it would be a second answer
         * for the same property, and which one won would be a rule nobody could
         * see.
         */
        std::optional<DurableSave> durable;
        /** Handed the report of a `restore` or a `durable` as it happens. For a
         *  restore it's the same report previewFlowRestore returns for the
         *  same blob. Ignored without either; the report has nowhere else to
         *  go, since openFlow returns the handle. */
        std::function<void(const LoadReport&)> onRestoreReport;
    };

    /** A card view in a dealt hand or a peeked list. Carries NO outcome
     *  availability: ask outcomes() for the current answer. */
    struct DealtCard
    {
        std::string id;
        std::string gameId;
        std::string title;
        std::string purpose;
        OrderedMap<std::string, StoryletValue> fields;
        /** The card's Storylet extension values, raw as the bundle wrote them,
         *  by extension id; empty when it has none. Never read by the engine.
         *  READ-ONLY by contract, unlike `fields`: they're the extension's own
         *  data, which the other runtimes hand out uncopied, as Patterplay
         *  does. A view here is a value struct, so this member is a copy the
         *  engine makes as it fills the view; that changes nothing about the
         *  contract: a game written for every runtime treats it as the
         *  bundle's. */
        NodeExtensions extensions;
    };

    struct OutcomeView
    {
        std::string id;
        std::string gameId;
        std::string title;
        std::string purpose;
        /** Evaluated against CURRENT state at the moment of the ask. */
        bool available = false;
        /** Outcome-template data, the names declared by the box's
         *  outcomeFields. Handed over as the bundle wrote it, never read by
         *  the engine; empty when the outcome carries none. */
        OrderedMap<std::string, StoryletValue> fields;
        /** The outcome's Storylet extension values, raw and read-only, as a
         *  card's are (DealtCard::extensions); empty when none. */
        NodeExtensions extensions;
    };

    /** What a peek returns: the top of the stock, looked at and put back. The
     *  engine has no pick policy: which card to use is the game's choice. */
    struct RankedList
    {
        std::string box;
        std::vector<DealtCard> cards;
    };

    struct PlayOptions
    {
        /** Turn advance override; default settings.playAdvancesTurns. */
        std::optional<double> advanceTurns;
    };

    // --- the trace: the deal and play log for tooling ----------------------------

    /** Why a card did or didn't make an ask, in the order an ask checks. */
    enum class TraceVerdict
    {
        Dealt,          // in the hand / the returned list
        Capped,         // available, ranked below the size cap
        Cooldown,       // still resting after its last play
        DeckGate,       // its deck's condition is false
        Tags,           // its tags don't match the ask (the home group's inverted default included)
        Condition,      // its condition is false, or failed to evaluate
        Priority,       // a priority expression failed or wasn't a number
        Claimed,          // no free copy on YOUR board
        ClaimedElsewhere, // another flow holds the world's copies
        Taken,            // a shared redraw:never was spent, by anyone, for everyone
    };

    struct TraceCard
    {
        /** The card's GAMEID. */
        std::string id;
        TraceVerdict verdict = TraceVerdict::Dealt;
        std::optional<double> priority;
        std::optional<double> specificity;
    };

    /** One event on the deal and play log, as a single tagged struct (the C++
     *  shape of the reference's event-type union; the kind is the verb, so a
     *  peek is distinguishable from a deal when reading a run back). Only
     *  the fields the kind names are meaningful.
     *
     *  Every id on an event is a GAMEID, so nothing outside the engine (the
     *  Board, the examiners, the Live Link, a wire a kiosk reads) has to map
     *  internal ids itself. */
    struct TraceEvent
    {
        enum class Kind { Deal, Peek, Evict, Play, Write, Turns, Diagnostic, Discard };

        Kind kind = Kind::Deal;
        /** Deal / Evict / Discard: hand gameId. */
        std::string hand;
        /** Peek / Turns: box gameId. */
        std::string box;
        /** Evict / Play / Discard: card gameId. A card the build no longer has (Evict's
         *  "vanished") has no gameId left, so it's named by the id the board
         *  carried, the rule a load report uses too. */
        std::string card;
        /** Play: outcome gameId. */
        std::string outcome;
        /** Evict: a verdict wire name, or "hand-condition" / "vanished", or
         *  "outranked" (a re-ranking deal gave its place to a better card). */
        std::string reason;
        /** Write: the authored target and the resolved store location, in the
         *  address grammar getProperty takes, the owner segment its gameId. A
         *  routed @hand write shows where it actually went. */
        std::string target;
        std::string path;
        /** Write: the landed value and the value it replaced ("0 -> 1"). */
        std::optional<StoryletValue> value;
        std::optional<StoryletValue> prev;
        /** Diagnostic: an expression that failed to evaluate. Never a silent
         *  pass: always a visible diagnostic. */
        std::string where;
        std::string message;
        /** Peek: the ask's criteria. */
        OrderedMap<std::string, std::string> criteria;
        /** Deal / Peek: per-card verdicts. */
        std::vector<TraceCard> cards;
        /** Play / Turns: the box's (new) turn. Discard: the box's turn, which
         *  a discard doesn't move. */
        double turn = 0;
    };

    /** A retained log entry: the trace event plus its place in the flow's time.
     *  seq orders the whole flow (monotonic; survives clearLog). turn is
     *  the clock of the box the event happened in when it fired. Diagnostics
     *  carry no turn. */
    struct LogEntry
    {
        TraceEvent event;
        int64_t seq = 0;
        std::optional<double> turn;
    };

    /** One entry on the ENGINE's log: the same event, plus the flow it happened
     *  in. A run is several flows over shared state, so "what happened in this
     *  run" is only answerable in one ordered stream, and only if each line says
     *  who. */
    struct EngineLogEntry
    {
        TraceEvent event;
        std::string flow;
        int64_t seq = 0;
        std::optional<double> turn;
    };

    /** One kernel bag with its store path prefix (world / story /
     *  box.<gameId> / deck.<gameId> / hand.<gameId> / value.<gameId>, the
     *  owner named as an address names it): the state logger's mount surface.
     *  The logger builds on the PropertyBag audit hook, so it needs the bags
     *  themselves, not just their rows. load() replaces the flow's bags, so
     *  re-enumerate after a load. */
    struct BagMount
    {
        std::string prefix;
        std::shared_ptr<PropertyBag> bag;
    };

    /** One box on the enumeration surface (examiners, hosts): identity plus
     *  its clock. */
    struct BoxView
    {
        std::string id;
        std::string gameId;
        /** Empty when the box has no title. */
        std::string title;
        double turn = 0;
        /** The box's Storylet extension values, raw and read-only, as a
         *  card's are (DealtCard::extensions); empty when none. */
        NodeExtensions extensions;
    };

    /** A verdict as the trace's wire format spells it. */
    inline const char* VerdictWire(TraceVerdict v)
    {
        switch (v)
        {
            case TraceVerdict::Dealt: return "dealt";
            case TraceVerdict::Capped: return "capped";
            case TraceVerdict::Cooldown: return "cooldown";
            case TraceVerdict::DeckGate: return "deck-gate";
            case TraceVerdict::Tags: return "tags";
            case TraceVerdict::Condition: return "condition";
            case TraceVerdict::Priority: return "priority";
            case TraceVerdict::ClaimedElsewhere: return "claimed-elsewhere";
            case TraceVerdict::Taken: return "taken";
            default: return "claimed";
        }
    }
}
