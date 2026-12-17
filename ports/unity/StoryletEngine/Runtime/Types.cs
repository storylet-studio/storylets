// The types a game uses with the engine: the options it builds an engine and opens a flow with, what a deal
// and a peek hand back, the trace events, saves and load reports, and the property rows the examiners read.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace StoryletStudio.StoryletEngine
{
    /// <summary>A host scope's resolver: what the game binds through
    /// <see cref="EngineOptions.HostScopes"/> so the story can read (and, where
    /// CanSet, write) values the game owns, `@world.*` among them, at run
    /// time. Property metadata (types, read-only) comes from the compiled
    /// bundle's declarations; the values themselves live in the game and are
    /// never stored or saved by this engine. Patterplay's IHostScope, Get and
    /// Set by the same names, so one object can serve both engines; CanSet
    /// false binds the scope read-only for everyone, as a JS resolver with no
    /// `set` does.</summary>
    public interface IHostScope : IScopeResolver
    {
    }

    public sealed class EngineOptions
    {
        /// <summary>Default seed for each flow's random numbers; override it per
        /// flow in OpenFlow. The same seed deals the same on every runtime.
        /// Default 0.</summary>
        public double Seed = 0;
        /// <summary>Retain each flow's event log for introspection: every trace
        /// event, sequence-stamped and turn-stamped where the event has a box
        /// context. Off by default; SubscribeTrace is the stream that keeps nothing.</summary>
        public bool Log = false;
        /// <summary>Retained log cap (oldest dropped first) when Log is on.</summary>
        public int LogCap = 1000;
        /// <summary>The host scopes the game binds, by token: for each, a
        /// resolver over values the game owns and the story reads (and, where
        /// CanSet, writes), such as <c>["world"] = myWorld</c> for `@world.*`.
        /// A declared scope left unbound is self-backed from its defaults, as a
        /// property the registry stores and saves. Engine-level, shared by all
        /// flows, never saved: the game keeps these values. A game running
        /// several engines registers its scopes in its registry itself instead,
        /// and binds none here. Tokens are case-sensitive: a token the bundle
        /// doesn't declare is reported ("setup", through OnError), naming the
        /// declared spelling when only the case differs. Patterplay's option,
        /// name for name.</summary>
        public Dictionary<string, IHostScope> HostScopes = null;
        /// <summary>The game's registry: ONE per game, holding every engine's
        /// properties except those the game keeps itself, saved once. Given
        /// one, the engine registers its own scopes in it (@story under
        /// `story`, every other bag under a key starting `storylets/`, and
        /// each scope HostScopes binds), reads every other scope from it, and
        /// SaveGame() leaves the property values to the game. The host scopes
        /// the bundle declares are then the game's to register: owned if the
        /// registry should store them, foreign if the game keeps them. Null =
        /// the engine makes its own registry and acts as its own game: it
        /// self-backs every host scope the bundle declares and HostScopes
        /// doesn't bind, and SaveGame() carries the registry's values too.</summary>
        public ScopeRegistry Registry = null;
        /// <summary>Diagnostics hook (opt-in, dev only): fired when OpenFlow
        /// REPLACES a flow that still had cards dealt (flow id, count). The
        /// behaviour is unchanged; this makes observable the host that calls
        /// OpenFlow straight after LoadGame and discards the restored hand -
        /// GetFlow is the call. Parity with the JS runtime's onReplacedFlow.
        /// Zero cost when unset.</summary>
        public Action<string, int> OnReplacedFlow = null;
        /// <summary>Told of every condition the engine could not evaluate and
        /// counted as false (see <see cref="PlayError"/>), whether or not
        /// anything is tracing, and of each set-up problem (reported as the
        /// constructor ends). Unset, each goes to
        /// <see cref="Engine.DefaultOnError"/>, so a content bug is never
        /// silent. Parity with the JS runtime's onError and Patterplay's
        /// OnError, the same shape.</summary>
        public Action<PlayError> OnError = null;
        /// <summary>Told what the registry's refitting loads put back for this
        /// engine: a saved value that no longer fits its declaration (a stage,
        /// an enum value or a flag deleted since the save, or a value of
        /// another type) goes back to its default, and each one comes here
        /// with what the save held. A game that loads its own registry passes
        /// refit (<c>Load(blob, refit: true)</c>) and hears its Storylets share
        /// here as the engine's bags claim it: at construction, as a flow
        /// opens, and as a save loads. Only this engine's keys (<c>story</c>,
        /// <c>storylets/...</c>, the host scopes it self-backs): the other
        /// engines on the registry take theirs. Unset, each goes to
        /// <see cref="Engine.DefaultOnRefit"/>, so a drifted save is never
        /// silent. Parity with the JS runtime's onRefit and Patterplay's
        /// OnRefit, the same shape.</summary>
        public Action<List<LoadMisfit>> OnRefit = null;

        /// <summary>A copy, for a HotSwap replacement: the engine keeps the
        /// options it was built with, and a caller that changes its own
        /// EngineOptions afterwards changes nothing here.</summary>
        internal EngineOptions Copy() => (EngineOptions)MemberwiseClone();
    }

    /// <summary>A content error the engine played through. Content can fail at
    /// run time in ways the compiler cannot see: a host value of the wrong
    /// type, a resolver that throws, a division by zero. A deal never stops for
    /// one: the condition counts as false, so the card, deck or hand is not
    /// available, and the error is reported through
    /// <see cref="EngineOptions.OnError"/> and as a DiagnosticEvent. The same
    /// rule and the same shape as Patterplay's, on all four runtimes. Without
    /// it, with tracing off, a resolver typo would look like a card that never
    /// came up.</summary>
    public sealed class PlayError
    {
        /// <summary>The flow it happened in; "" for a "setup" report, which
        /// belongs to no flow.</summary>
        public string Flow;
        /// <summary>What failed: "condition" (a Storylets deal evaluates only
        /// conditions), or "setup", how the engine was set up (a host scope the
        /// bundle doesn't declare), reported as the constructor ends.</summary>
        public string Kind;
        /// <summary>Whose condition: "card &lt;gameId&gt;", "deck &lt;gameId&gt;",
        /// "hand &lt;gameId&gt;" or "outcome &lt;card gameId&gt;/&lt;outcome gameId&gt;".
        /// For "setup", the host-scope token at fault.</summary>
        public string Node;
        /// <summary>The expression's source text, when the bundle carries it;
        /// null otherwise.</summary>
        public string Source;
        public string Message;

        /// <summary>One line for a console: what failed, where, and why.</summary>
        public override string ToString()
            => Kind == "setup" ? Message
            : $"the {Kind} on {Node} in flow '{Flow}' failed, counted as false: {Message}";
    }

    /// <summary>What Engine.HotSwap produced: the replacement engine, and the
    /// report its load gave (the properties the edit dropped, defaulted or
    /// retyped, the cards it evicted, and the drift between the two
    /// builds).</summary>
    public sealed class HotSwapResult
    {
        public Engine Engine;
        public LoadReport Report;
    }

    public sealed class OpenFlowOptions
    {
        /// <summary>Seed for this flow's random numbers (null: the engine's Seed).</summary>
        public double? Seed = null;
        /// <summary>Open this flow AS IT WAS: a blob from SaveFlow, applied to
        /// the freshly opened (or replaced) flow before the handle comes back.
        ///
        /// An option on OpenFlow rather than a Flow.Restore verb on purpose:
        /// restoring INTO a running flow is the trap hosts keep falling into
        /// (OpenFlow REPLACES), and "open this flow as it was" is one act.
        /// Drift is tolerated exactly as LoadGame tolerates it, with one
        /// addition, because this restore lands in a LIVE engine: a shared card
        /// whose world copies are all held by the OTHER open flows is not put
        /// back, and is reported as claimed-elsewhere. Ask PreviewFlowRestore
        /// first to see that coming.</summary>
        public FlowSave Restore = null;
        /// <summary>Open this flow with its POCKET in: a durable half from
        /// Flow.SaveDurable, written into the fresh flow before the handle comes
        /// back. The flow starts as any new flow does, on its own
        /// seed and clocks, with the pocket's values laid over its defaults and
        /// its durable spends spent. What no longer fits this build is reported
        /// through OnRestoreReport, as LoadDurable reports the engine's half.
        ///
        /// Refused together with Restore: a restore already carries the flow's
        /// durable values, so a pocket beside it would be a second answer for
        /// the same property, and which one won would be a rule nobody could
        /// see.</summary>
        public DurableSave Durable = null;
        /// <summary>Handed the report of a Restore or a Durable as it happens.
        /// For a restore it's the same report PreviewFlowRestore returns for the
        /// same blob. Ignored without either; the report has nowhere else to go,
        /// since OpenFlow returns the handle.</summary>
        public Action<LoadReport> OnRestoreReport = null;
    }

    /// <summary>One DURABLE HALF: what outlives a run.
    /// The engine's half (Engine.SaveDurable) is the installation's memory, a
    /// flow's half (Flow.SaveDurable) is the player's pocket, and the two have
    /// one shape.
    ///
    /// Keyed the way everything host-facing is, because a half is meant to
    /// cross builds: a value by its property ADDRESS, exactly as
    /// ListProperties() prints it and SetProperty takes it ("story.souls",
    /// "hand.the-elder.met", "value.harbour/docks.lamps"), and a spend by the
    /// card's GAMEID. A save's property values key by internal id so they
    /// survive a rename; a durable half keys by name so a person can read it,
    /// and a rename shows up in the report instead.
    /// StoryletSave.SerializeDurable writes it as the same JSON every runtime
    /// writes.</summary>
    public sealed class DurableSave
    {
        /// <summary>Model.DURABLE_SCHEMA.</summary>
        public string Schema = Model.DURABLE_SCHEMA;
        /// <summary>The build it was taken from: a load reports drift against
        /// it, and refuses another project's.</summary>
        public BundleContent Content = new BundleContent();
        /// <summary>Every durable property on this half, by address, keys
        /// sorted.</summary>
        public OrderedMap<string, ExprValue> Values = new OrderedMap<string, ExprValue>();
        /// <summary>The durable redraw:never spends on this half, by card
        /// gameId, sorted.</summary>
        public List<string> Spent = new List<string>();
    }

    /// <summary>A card view in a dealt hand or a peeked list. It carries NO
    /// outcome availability: ask Outcomes() for that, as it stands now.</summary>
    public sealed class DealtCard
    {
        public string Id;
        public string GameId;
        public string Title;
        public string Purpose;
        public OrderedMap<string, ExprValue> Fields;
        /// <summary>The card's Storylet extension values, by extension id,
        /// exactly as the bundle wrote them: raw and sparse, any JSON as the
        /// neutral tree. Null when it has none.
        /// FieldHelpers.EffectiveFields(FieldHelpers.ExtensionDecls(...), ...)
        /// fills in the declared defaults. READ-ONLY: these are the bundle's own
        /// values, handed out uncopied (unlike Fields), so changing them changes
        /// them for every later deal.</summary>
        public OrderedMap<string, OrderedMap<string, object>> Extensions;
    }

    public sealed class OutcomeView
    {
        public string Id;
        public string GameId;
        public string Title;
        public string Purpose;
        /// <summary>The outcome's fields, exactly as the bundle carries them:
        /// game data declared by the box's OutcomeFields, never read by the
        /// engine.</summary>
        public OrderedMap<string, ExprValue> Fields;
        /// <summary>The outcome's Storylet extension values, by extension id,
        /// raw and read-only, as DealtCard.Extensions. Null when it has none.</summary>
        public OrderedMap<string, OrderedMap<string, object>> Extensions;
        /// <summary>Evaluated against CURRENT state at the moment of the ask.</summary>
        public bool Available;
    }

    /// <summary>What a peek returns: the top of the stock, looked at and put
    /// back. The engine never picks a card for the game: what's played is the
    /// game's choice.</summary>
    public sealed class RankedList
    {
        public string Box;
        public List<DealtCard> Cards = new List<DealtCard>();
    }

    public sealed class PlayOptions
    {
        /// <summary>Turn advance override; default Settings.PlayAdvancesTurns.</summary>
        public double? AdvanceTurns;
    }

    // --- the trace: what each deal and play did, for tools -------------------

    /// <summary>Why a card did or didn't make an ask.</summary>
    public enum TraceVerdict
    {
        Dealt,          // in the hand / the returned list
        Capped,         // eligible, ranked below the size cap
        Cooldown,       // still resting from its last play
        DeckGate,       // its deck's condition is false
        Tags,           // its tags don't match what the ask binds (home group included)
        Condition,      // its condition is false, or errored
        Priority,       // a priority expression errored or wasn't a number
        Claimed,        // no free copy on YOUR board
        ClaimedElsewhere, // another flow holds the world's copies
        Taken,          // a shared redraw:never was spent, by anyone, for everyone
    }

    public sealed class TraceCard
    {
        /// <summary>The card's GAMEID.</summary>
        public string Id;
        public TraceVerdict Verdict;
        public double? Priority;
        public double? Specificity;
    }

    /// <summary>One event on the deal/play log. The verb is the event type, so a
    /// peek is distinguishable from a deal when reading a run back.
    ///
    /// IDENTITY IS BY GAMEID throughout, the name a game and every tool knows
    /// a thing by, so nothing reading the trace has to map internal ids
    /// back.</summary>
    public abstract class TraceEvent { }

    public sealed class DealEvent : TraceEvent
    {
        /// <summary>Hand gameId.</summary>
        public string Hand;
        public List<TraceCard> Cards;
    }

    public sealed class PeekEvent : TraceEvent
    {
        /// <summary>Box gameId.</summary>
        public string Box;
        public OrderedMap<string, string> Criteria;
        public List<TraceCard> Cards;
    }

    /// <summary>Hand and card gameIds. A card the build no longer has (Reason
    /// "vanished") has no gameId left and is named by the id the board
    /// carried.</summary>
    public sealed class EvictEvent : TraceEvent
    {
        public string Hand;
        public string Card;
        /// <summary>A verdict wire name, or "hand-condition" / "vanished", or
        /// "outranked": a deal re-ranked the hand and better cards took the
        /// slot.</summary>
        public string Reason;
    }

    /// <summary>A card the game took out of a hand without playing it
    /// (Discard): card and hand gameIds.</summary>
    public sealed class DiscardEvent : TraceEvent
    {
        public string Hand;
        public string Card;
        public double Turn;
    }

    /// <summary>Card and outcome gameIds.</summary>
    public sealed class PlayEvent : TraceEvent
    {
        public string Card;
        public string Outcome;
        public double Turn;
    }

    /// <summary>One landed outcome change. Path is where it landed, in the
    /// address grammar GetProperty takes, with the owner's gameId (so a
    /// routed @hand write shows where it actually went).
    /// Prev is the value it replaced, so a log can read "0 -> 1".</summary>
    public sealed class WriteEvent : TraceEvent
    {
        public string Target;
        public string Path;
        public ExprValue Value;
        public ExprValue Prev;
    }

    /// <summary>A clock moved on by AdvanceTurns; Turn is
    /// the box's new value. Plays stamp their own turn on the play event.</summary>
    public sealed class TurnsEvent : TraceEvent
    {
        public string Box;
        public double Turn;
    }

    /// <summary>Something the engine noticed, such as an expression that
    /// errored. An error is never a silent pass: it always shows here.</summary>
    public sealed class DiagnosticEvent : TraceEvent
    {
        public string Where;
        public string Message;
    }

    /// <summary>A retained log entry: the trace event plus its place in the
    /// flow's time. Seq orders the whole flow (monotonic; survives ClearLog). Turn is
    /// the clock of the box the event happened in when it fired. Diagnostics
    /// carry no turn.</summary>
    public sealed class LogEntry
    {
        public TraceEvent Event;
        public long Seq;
        public double? Turn;
    }

    /// <summary>One entry on the ENGINE's log: the same event, plus the flow it
    /// happened in. A run is several flows over shared state, so "what happened
    /// in this run" is only answerable in one ordered stream, and only if each
    /// line says who.</summary>
    public sealed class EngineLogEntry
    {
        public TraceEvent Event;
        public string Flow;
        public long Seq;
        public double? Turn;
    }

    /// <summary>One property bag with its address prefix (world, story,
    /// box.&lt;gameId&gt;, deck.&lt;gameId&gt;, hand.&lt;gameId&gt; or
    /// value.&lt;gameId&gt;), for the state logger. The logger builds on the
    /// bag's audit hook, so it needs the bags themselves, not just their rows.
    /// A load replaces the flows' bags, so list them again after one.</summary>
    public sealed class BagMount
    {
        public string Prefix;
        public PropertyBag Bag;
    }

    /// <summary>One box on the enumeration surface (examiners, hosts):
    /// identity plus its clock.</summary>
    public sealed class BoxView
    {
        public string Id;
        public string GameId;
        /// <summary>Null when the box has no title.</summary>
        public string Title;
        public double Turn;
        /// <summary>The box's Storylet extension values, by extension id, raw
        /// and read-only, as DealtCard.Extensions. Null when it has none.</summary>
        public OrderedMap<string, OrderedMap<string, object>> Extensions;
    }
}
