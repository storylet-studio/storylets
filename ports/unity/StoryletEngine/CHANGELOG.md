# Changelog

All notable changes to Storylet Engine for Unity are documented here. The
Storylet Engine runtimes (JS, Unity, Unreal, Godot) share their first two version
numbers, which name the features, API, and formats they all have. The last number
is each runtime's own fixes, so this runtime releases only when it has something new.

## [Unreleased]

## [1.1.1] - 2026-11-21

### Fixed

- **A bound scope's unset names read their declared defaults.** A name your game hasn't set yet in a scope you bind
  through `HostScopes` (your `@world`, say) now reads the default the project declares for it, as it would with nothing
  bound, where it used to read as unset (false in a condition, a failed sum). A name your game has set reads your
  value, a story's write still lands in your store, and reading a default writes nothing to it. Patterplay reads a
  bound World the same way from 1.0.5, so when both engines share one `@world` they agree about every name.

## [1.1.0] - 2026-11-17

### Added

- **A hand can set its own slots to unbounded.** A hand made from a template could override the template's slot
  count with a number only; it now takes `"unbounded"` too, as a template and a hand's own rule already did, so one
  hand can hold everything its template would cap. Before, a bundle with a hand-level `"unbounded"` dealt that
  hand nothing in the JS, Godot and Unreal runtimes and was refused by Unity's loader. A bundle that uses it needs
  1.1.0 or later.

## [1.0.3] - 2026-11-15

### Changed

- **Nothing new in this runtime.** 1.0.3 is the Godot runtime's fix (a C# game no longer crashes as it quits),
  released in lockstep so every runtime keeps one version.

## [1.0.2] - 2026-11-12

### Changed

- **Nothing new in this runtime.** 1.0.2 is the JS play helpers' release (they take app-shell 2.0), released in
  lockstep so every runtime keeps one version.

## [1.0.1] - 2026-11-10

### Changed

- **`+` on two strings is now an error at play**, as it already was at compile. Text built from pieces can't be
  translated, so put the value into the line's own text instead. It comes from expr 1.0.1, on every runtime.

## [1.0.0] - 2026-11-08

### Changed

- **Every 1.x plays the bundles and loads the saves you have today.** From 1.0.0 a patch fixes, a minor
  adds, and only a major may change behaviour your game relies on, with its notes saying what and why. Every 1.x
  reads `storylets/bundle@2`, `@1` and `@0` bundles. See
  [Versions and compatibility](https://storylets.dev/compatibility/#versions-and-compatibility).
- **Now needs Unity 6**, the editor it's tested on (6000.4). The package declares `"unity": "6000.0"`; it said 2021.3,
  which was never tested. Beside Patterplay it needs Patterplay 0.28.0 or newer, as the compile check already said.


## [0.17.0] - 2026-11-06

### Changed

- **The Live Link reconnects.** While the game has it open, `StoryletLiveLink` tries a socket that closed or never
  opened again after 1 s, doubling to 10 s, and back to 1 s once a hello goes; each new socket says hello again with
  the current build and open flows, then every open flow's board, all from the game-thread snapshot. It logs one line
  when an open link is lost and one when it is back (nothing per attempt, nothing for a link that never opened), and
  queues nothing while the editor is away. The editor closes a game it replaced with another with code 4000, and that
  link stays closed. `State` reads `Connecting` while it retries, so a refused first connect is `Connecting`, not
  `Closed`. The rule Patterplay's `PatterDebugLink` follows.

### Added

- `StoryletLiveLink.DefaultLog`, where the link's lost, back and replaced lines go: standard error, which the Unity
  layer points at `Debug.Log`.

## [0.16.0] - 2026-11-05

### Added

- **The Storylet Engine version, in code.** `StoryletEngineVersion.Current` is this runtime's version, as in its
  package manifest, and `StoryletEngineVersion.InRange(version, min, maxExclusive)` is true when `version` is at least
  `min` and below `maxExclusive` by semantic-version precedence (a prerelease comes before its release, and build
  metadata is ignored), false when any of the three isn't a version. A game, a tool or an extension that ships apart
  from the engine checks the one it finds at start-up with
  `StoryletEngineVersion.InRange(StoryletEngineVersion.Current, "0.15.0", "0.16.0")`, the same check on every engine,
  since Unreal's and Godot's plugin files can't declare a version range. Patterplay's `PatterplayVersion`, the same
  pair. The conformance corpus is version 26, with the section `versions`.

## [0.15.0] - 2026-10-29

### Added

- **`EngineOptions.OnRefit`: the game hears what a refitting load put back.** A game that loads its own registry
  with `refit: true` has a saved value that no longer fits its declaration (a stage, an enum value or a flag deleted
  since the save, or a value of another type) put back to its default. `OnRefit` (`Action<List<LoadMisfit>>`) hears
  this engine's share of those, each with its `Scope`, `Name` and the `Value` the save held, as the engine's bags
  claim them: as the engine is made, as a flow opens, and after `LoadGame`. Only this engine's keys (`story`,
  `storylets/...` and the host scopes it backs itself). Left unset, each goes to `Engine.DefaultOnRefit`, a warning
  that the Unity layer points at `Debug.LogWarning` (`StoryletUnityLog.LogRefit`). Patterplay's `OnRefit`, the same
  shape.
- **Property paths in Patter's form too.** `GetProperty` and `SetProperty`, on the engine and on a flow take a leading `@`, as Patter's do: `@story.gold` is
  `story.gold`, `@world.clock` is `world.clock`, and a bare `@gold` is the story's, as it is in an expression. The
  plain form is unchanged. Corpus 25 pins it in every runtime.
- **Any game scope, not only `@world`.** A project can declare its own scopes beside `@world` (`@player`, say), in
  Patter's shape: a token, a scope-level `Writable`, and declarations, or none for an opaque scope that takes any
  name. The bundle carries them as `ScopeRegistry` (`HostScopeRegistry`, `HostScopeSpec`, `HostScopeDecl`), and an
  engine on its own backs each one from its defaults, stores it, saves it and reseeds it on a reset, as it did
  `@world`. Every `@world` path works for any of them: `GetProperty` and `SetProperty` on `player.hp`,
  `ListProperties` rows, the host-write check, and a story write refused on a read-only name. `DescribeBundle` lists
  each (`PropertyScopeKinds.Host`, the token as `Owner`, `Opaque` for a scope that declares no names).
  `Model.BundleHostScopes(bundle)` and `Model.HostScopeDecls(bundle, token)` read a bundle's scopes whatever its
  schema. The conformance corpus (version 23) checks it in every runtime.
- **`PlayError.Kind` "setup".** `OnError` hears how the engine was set up as the constructor ends: a host scope the
  bundle doesn't declare, naming the declared spelling when only the case differs, since a token is case-sensitive.
  Patterplay's report, word for word (`HostScopes binds "Player", which this bundle doesn't declare: it declares
  "player", and a scope's token is case-sensitive`).
- **`EngineOptions.OnError`** is told of every condition the engine couldn't evaluate and counted as false, as a
  `PlayError` (`Flow`, `Kind`, `Node` such as `card lantern`, `Source`, `Message`), whether or not anything is
  tracing. Left unset, each goes to `Engine.DefaultOnError`, a warning that the Unity layer points at
  `Debug.LogWarning`. Patterplay's `OnError`, the same shape.
- **`Flow.Discard(card, hand)`.** Takes a card out of a hand without playing it, when the player turns it down or
  the game wants the room: no outcome, no move of the clock, nothing in the play log. Its Redraw starts as a play's
  would, so the next deal doesn't hand it straight back. A `DiscardEvent` trace event says so, and the state
  window's log files it with the plays (`discard <card> from <hand>`).
- **Weights, In one hand, and Across hands, in place of copies.** A card's `Weight` (default 1) orders a run of
  cards of equal rank: weight 2 comes up ahead twice as often as weight 1, and a run whose weights are all equal
  shuffles exactly as before. `InOneHand` lets a card fill up to that many slots of one hand. `AcrossHands` "any"
  lets any number of hands hold it at once; the default "one" keeps a one-off in one place. A bundle that still
  says `copies` deals as it did.
- **A box whose clock the game moves.** A box with `turn` and no `seconds` advances nothing on a play, as a timed
  box doesn't: a calendar, ticked by the game. `TurnUnit.Seconds` is now nullable, and the bundle description's
  `BoxSummary.GameClock` says which boxes the game must tick.

### Changed

- **`EngineOptions.World` has gone: bind your game's scopes through `HostScopes`.** One dictionary of token to
  resolver, `HostScopes = new Dictionary<string, IHostScope> { ["world"] = myWorld }`, binds `@world` and any other
  scope the bundle declares, named and shaped as Patterplay's option. `IHostScope` is an `IScopeResolver` (`Get`,
  `CanSet`, `Set`), so a resolver you bound as `World` binds unchanged once it says so, and one object can be
  Patter's `IHostScope` too. A scope you leave out is backed by the engine as before.
- **Bundles are `storylets/bundle@2`.** The game's scopes are `ScopeRegistry`, and the `world` block is gone. `@1`
  and `@0` bundles still load, their `world.properties` read as the scope `world`; an older runtime refuses an `@2`
  bundle by its schema rather than misreading it. `Bundle.World` is null on an `@2` bundle the loader reads.
- **A deal allocates far less.** `DealMany` reuses its evaluation contexts and working lists from one deal to the
  next, sorts without LINQ, and builds trace and diagnostic text only while something is tracing: The Hamlet's deal
  went from about 58 KB to about 5 KB, and what it deals is unchanged.
- **A deal makes the hand right.** A deal ranks everything eligible, including what the hand holds, and the hand
  becomes the top of that ranking, full or not. A better card that has become eligible takes the place of a worse
  one, which goes back to the stock (an `EvictEvent`, reason `outranked`); a held card wins a tie, so an equal card
  never swaps in. A hand used to keep every card it held while it stayed eligible, so a newly eligible better card
  waited for a free slot. `Play` takes one copy out of the hand, for a card it holds more than once. The
  conformance corpus (version 21) checks it in every runtime.

- **Saves name cards by Game ID.** A save (now `storylets/save@3`, `Model.SAVE_SCHEMA`) keys a flow's board,
  cooldowns and box clocks, and the spent shared cards, by Game ID, as its play log always did. A card deleted and
  made again under the same Game ID keeps its place, its cooldown and its play count, where it used to keep only the
  count. Older saves still load (`storylets/save@2`, now `Model.SAVE_SCHEMA_V2`, and `storylets/save@1`), and so do
  flows parked before, every key read as a Game ID first and an internal id second; a load report names a card or
  hand the build no longer has by the key the save carries. The state logger's `turn:`, `cooldown:` and `board:`
  lines name Game IDs too. The conformance corpus (version 19) checks it in every runtime.

- **A load drops a held card that no longer qualifies.** When the save carries the property values (a standalone
  engine's, or a version 1 save), `LoadGame` checks every card it put back on a board as a deal would, once the
  values are in place, and drops what no longer qualifies: a card whose condition is now false after a content
  edit, say, or whose deck moved to another box. Each one is in the report's `Evicted` with the deal's reason
  (`hand-condition`, `vanished`, `deck-gate`, `taken`, `cooldown`, `tags` or `condition`, now on
  `EvictionReasons`), and the report is not `Exact`. The check draws nothing, so the next deal is what it would
  have been, and emits no trace events. `PreviewLoad` gives the same answer without touching the engine. A game
  that loads its own registry has no values at the load, so its next deal does the same. The conformance corpus
  (version 20) checks it in every runtime.

### Fixed

- **A load checks the hand against the saved world, not the old one.** `StoryletSave.LoadState` and
  `DeserializeState` take a `world`, the host's `IWorldContainer` (`Snapshot()` and `Load(values)`;
  `StoryletSave.WorldOf(bag)` wraps a kernel `PropertyBag`), and put the file's @world values into it before the
  engine loads, so a held card gated on @world isn't dropped for a world the save no longer has. A refused load
  leaves the container as it was.
- **A refitting load keeps "none chosen".** When a game loads the shared registry itself with refit on
  (`registry.Load(blob, refit: true)`), as a game that also runs Patterplay may, a saved `""` on an enum whose own
  default is `""` (none chosen) now comes back as saved, instead of being reported as a misfit that never happened.
  It's the rule a host write already follows. That covers every Storylet Engine declaration in the registry: `@world`
  and any other game scope, `@story`, and each box's, deck's, hand's and value's own properties. Any other enum still
  refits `""`. The engine's own loads don't refit, so a game on the Storylet Engine alone sees no change. The registry
  corpus checks it in every runtime.

- **What the game hands in is checked.** `SetProperty` on an engine or a flow refuses a value that doesn't fit
  its declaration, saying what the property takes (`"story.gold" takes a number; "5" doesn't fit`), and a
  `@world` name the content never declared. An enum whose own default is "" (none chosen) takes "" back, so a game
  can put its default back, and the state window's Reset to default works for one. A bundle that isn't an object,
  or lacks one of its parts, is refused naming what it lacks, from `BundleLoader.Parse` and the `Engine` constructor
  alike; `PreviewLoad` and `LoadGame` refuse an envelope that isn't a save, has an unknown schema or has no content,
  before reading anything else. The conformance corpus (versions 18 and 19) checks it in every runtime.

- **What a game is handed is its own.** A dealt card's fields, an outcome's, and a field's structured default are
  copies: a game that changed one used to change it in the bundle for every later deal, in every engine on that
  bundle, and in Unity in the cached asset across play sessions. Extension values are the exception, as in Patter:
  they're the extension's own data, handed out uncopied and read-only by contract, because they can be large and a
  copy per deal would cost every game. The conformance corpus checks it in every runtime.

## [0.14.0] - 2026-10-21

### Removed

- **Storylet extension settings.** `FieldHelpers.ExtensionSettings(bundle, extension)` goes, with the bundle's `extensions[id].settings`: extensions no
  longer have settings, which only named the host field a claim presented, and claims are gone too. A bundle
  that still carries settings loads as before and they're ignored. An extension that wants a value on a card or
  an outcome declares a field of its own.

## [0.13.0] - 2026-10-18

### Added

- **Storylet extension values reach the game.** A bundle's `extensions` section and every node's `extensions`
  are read, raw, as neutral JSON trees, and never interpreted. `DealtCard.Extensions`, `OutcomeView.Extensions`
  and `BoxView.Extensions` carry a node's values by extension id (null when it has none).
  `FieldHelpers.ExtensionDecls(bundle, extension, kind)` gives an extension's declarations for a node kind, every
  default resolved, and the new `FieldValue` / `TryFieldValue` / `EffectiveFields` overloads fill in what a node
  leaves out. `FieldHelpers.ExtensionsOf(bundle, kind, address)` reads the values of a node no view carries.
  `FieldHelpers.ExtensionSettings(bundle, extension)` reads the extension's settings as the project resolved
  them, empty when it has none.

## [0.12.0] - 2026-10-18

### Added

- **`FieldHelpers`**: `FieldDecls(bundle, box)`, `OutcomeFieldDecls`, `FieldValue` and
  `EffectiveFields`, which fill in every declared default a card or outcome leaves out. A
  card's `Fields` stay exactly as the bundle wrote them.
- **`Wildwinter.Expr.Stages`** (the shared kernel, `k1a333a0e`): `Index`, `Compare` and `Next`
  order a quality's stages outside a condition, from a ladder or a declaration.
- **A field declaration carries its stages.** A card or outcome field of type `quality` lists
  its ladder in the bundle, and the box's field declarations now read it, as property
  declarations always have.

### Changed

- **A saved value the build no longer takes is put back by the kernel's one check.** A stage or a
  flag deleted since the save (as an enum value already was) is reported as retyped and takes its
  default, by the shared kernel's value check, which Patterplay's loads use too. The engine's own copy of the check is gone: it calls `Wildwinter.Expr.ValueFit.Fits`.
- **Kernel `k1a333a0e`; beside Patterplay, 0.28.0 or newer.** Installed beside Patterplay, this package
  still switches its own kernel off and runs on Patterplay's, but only on Patterplay 0.28.0 or newer,
  the first whose kernel has the value check; beside an older one the compile stops with an error that
  says to update it.

## [0.11.2] - 2026-10-10

### Changed

- **No change in this runtime.** 0.11.2 is the Unreal plugin's fix for building on Unreal 5.8, released in lockstep, as every runtime version is.

## [0.11.1] - 2026-10-06

### Fixed

- **A closed flow lets go of its trace handlers**, as on the other three runtimes. It never emits again, so nothing changes in C#; in Godot and C++ a handler holding its own flow kept that flow alive for good.

## [0.11.0] - 2026-10-06

### Added

- **Durable state is a feature.** `Engine.SaveDurable()` returns the installation's memory (every shared `durable` property's value, and every shared durable one-shot that has been spent) and `Flow.SaveDurable()` one player's pocket (the same for the per-flow half), in one shape, `DurableSave`: `Schema` (`Model.DURABLE_SCHEMA`, `"storylets/durable@1"`), `Content`, `Values` keyed by property address and `Spent` by card gameId. `Engine.LoadDurable(memory)` writes a memory into the next run's engine and `OpenFlow(id, new OpenFlowOptions { Durable = pocket })` opens a flow with its pocket in. Both report what no longer fits the build (an address no longer declared durable on that side, a value its declaration no longer takes, a card that is gone) as a `LoadReport`, returned by `LoadDurable` and handed to `OnRestoreReport` by `OpenFlow`. `Durable` and `Restore` together are refused, as are another project's state and an unknown schema, before anything changes. `StoryletSave.ToJson(DurableSave)` and `StoryletSave.DurableFromJson` carry a half as JSON, the same text the JS reference writes. A value in a half that no property can hold (a null, an object, an array of anything but strings) is reported, not refused: retyped where the address is durable on that side, dropped where it is not, and never written; and a missing or non-string schema or project is quoted as JS prints it (`unsupported durable schema: undefined`, `durable state is for project "undefined"`). `MarkTaken`, `Flow.Snapshot` and `Flow.Restore` stay internal, as they have always been in this runtime: the durable verbs are the public way to carry state across a run.
- **`Engine.Registry`**, read-only: the `ScopeRegistry` the engine's bags live in, the very object `EngineOptions.Registry` passed in, or the one the engine made because it was given none. The same object for the engine's life; a `HotSwap` replacement on the game's registry answers that same registry. Parity with Unreal's `registry()`.

### Changed

- **Kernel `k492cf234`**: a listener's error is no longer reported as a read-only refusal (a game's own hook that throws now reaches you as its own exception), every listener registered when a write starts hears it once, and fewer allocations on the hot path. Keep Patterplay on the same kernel.

## [0.10.0] - 2026-10-06

### Added

- **The load report is never thrown away**: `StoryletSave.LoadState` and `DeserializeState` take an optional `Action<LoadReport> onReport`.

### Changed

- **A peek consumes no random draws.** It ranks on a copy of the flow's generator, so looking at the stock, any number of times, no longer changes what the next deal gives.
- **A play is all-or-nothing.** Every change target is checked before any write lands, and a refusal only the landing can meet puts back what had already landed; a refused play changes nothing. Write events now fire after every write has landed. A bag property declared `writable: false` is refused as `'<name>' is read-only`.
- **A taken card is evicted.** A shared, never-redraw card that another playthrough has taken is evicted from this one's hand at its next deal, with the new evict reason `taken`.
- **A card whose deck now sits in another box is evicted as `vanished`** at the next deal, after a load, resume or hot swap that moved it.
- **Flow ids and hand ids that look like integers come first**, ascending, in a save's flows and registry section, in the order flows reopen after a load, and in `dealMany` and `board()` results: the order a JS object gives, so every runtime writes the same save bytes.
- **A priority that evaluates to NaN is not dealt**: it gets the verdict `priority`, as a priority that is not a number does.
- **A trace handler fires once each, from a snapshot.** Subscribing the same handler twice registers it once, and a handler added or removed during an event takes effect from the next one.
- A hot swap's wrong-project refusal reads `hotSwap: the bundle is for project "<new>", this engine runs "<old>"`.
- `StoryletBundleAsset.CreateEngine(double? seed = null, opts)` no longer overwrites a seed already set in `opts`.

### Fixed

- **A deal no longer throws** when a card on the board belongs to a deck in another box: it is evicted as `vanished`.
- A value that binds a tag group or fills a hole becomes text as JS's `String()` makes it, so a list of flags binds its tag; the change-target, hole, boundBy and gameId grammars no longer accept a trailing newline.
- The Runtime State window no longer rewrites an enum or quality value merely by drawing it, no longer keeps engines alive once none is registered, and names its reset button "Reset to default".
- The Live Link's socket is disposed when it closes, and sending waits on a signal rather than polling every 15 ms.
- A deal caches its scope views per flow instead of rebuilding them per deck and per card.

## [0.9.1] - 2026-10-02

### Changed

- **The release zip carries the demo project again**, `StoryletEngineDemo/` beside the package, as the Unreal and Godot zips do.
- **The bundle inspector counts hands on the map**, where it said "sites", in line with the editor.

## [0.9.0] - 2026-10-02

### Changed

- **Breaking: the project map** (2026-10-01, design/project-map-contract.md). A project has at most
  one map, above the boxes: `Bundle.Map` is a `ProjectMap` whose `Group` is the zone tag group (read
  by the engine) and whose `Geometry` is the inert drawing (zones, pictures, and sites keyed by box
  gameId), null unless the build asked for it. `Bundle.Maps` and `BundleMap` are gone. A box that
  opts in has `Box.UsesMap`; it sees the map's group name beside its own groups, and its hands and
  cards reference the zones by id as with any group. Each zone is one value bag whichever boxes use
  it, addressed `value.<zone>.<name>`; a box-qualified address naming a zone is refused, naming the
  short form. Play history stays box-specific. `Model.GroupsOfBox`, `GroupById` and `AllTagGroups`
  answer where a group lives. `DescribeBundle` gains `BoxSummary.UsesMap` and `BundleDescription.Map`
  (replacing `Maps`), lists each zone's properties once with no box, and resolves a movable hole
  that names a zone; the bundle inspector shows a Project map section. Bundle schema
  `storylets/bundle@1`.
- **The engine refuses an unreadable bundle at construction**: a schema other than
  `storylets/bundle@0` or `@1`, or a bundle that breaks the project map's rules (a box off the map
  referencing its group, a box on it with no map or with a group of the map's name, a zone sharing a
  box tag's name, a map group called `place`). One `StoryletError` starting `bundle refused: ` names
  every problem. Corpus version 10.

### Fixed

- **A save no longer depends on the road taken to it** (2026-10-01). A standalone engine's
  `SaveGame()` wrote its `Registry` section in the order the keys were registered, and a flow
  replaced in place (`OpenFlow` on an open id, with or without `Restore`) re-registered its keys
  last, while a load rebuilds them in `Flows()` order. So the same run saved different bytes, and a
  save loaded and saved again was not equal to itself. The section is now written in that canonical
  order: the engine-wide keys, then each flow's in `Flows()` order, then anything still waiting. A
  save written in the old order loads exactly as before. Corpus version 11.

## [0.8.2] - 2026-09-27

### Changed

- Version bump only, to keep the four Storylet Engine runtimes in lockstep. The change in this release
  is the JS runtime's: from npm it now shares your game's registry, as a peer dependency, instead of
  carrying its own copy. Nothing in this runtime changed.

## [0.8.1] - 2026-09-27

### Changed

- Version bump only, to keep the four Storylet Engine runtimes in lockstep. The change in this release
  is the JS runtime's: it accepts any `@wildwinter/scoperegistry` from 0.7.0 up to 1.0, so a game
  running Patter as well no longer ends up with two copies of the registry. Nothing in this runtime
  changed.

## [0.8.0] - 2026-09-24

### Changed

- **Breaking: one expression kernel, shared with Patterplay** (2026-09-24). `StoryletValue` and `StoryletKind` are now `ExprValue` and `ExprKind`, in the `Wildwinter.Expr` namespace with the rest of the shared kernel (`ScopeRegistry`, `PropertyBag`, `OrderedMap`, `Mulberry32`, and the evaluator), which now has its own assembly definition, `StoryletEngine.Expr`. Patterplay carries the same kernel: installed beside Patterplay 0.14.0 or newer, this package's copy switches itself off and both engines run on Patterplay's, so one `ScopeRegistry` is the same type to both; beside an older Patterplay the compile stops with an error that says to update it. On its own the package compiles its own copy, as before. The engine's API still throws `StoryletError` (a registry refusal) and `EvalError` (an expression), with the same messages; a call straight to the registry or a property bag throws the kernel's `RegistryError`, and `Expr.Evaluate` its `ExprError`. **To migrate:** rename `StoryletValue` to `ExprValue` and `StoryletKind` to `ExprKind`, and add `using Wildwinter.Expr;`. A game assembly definition that references `StoryletEngine.Runtime` must also reference `StoryletEngine.Expr` and `Patterplay.Expr` (Unity ignores whichever is not installed); scripts with no assembly definition need nothing more.
- **One registry per game** (2026-09-24). Every property bag now lives in a `ScopeRegistry` instead of standing alone: the shared `@story` under `story`, and every other bag that declares something under a key starting `storylets/` (`storylets/deck/<id>`, `storylets/flow/<flow>/story`, `storylets/flow/<flow>/deck/<id>`, and so on, keyed by internal id, with `%` and `/` in an id escaped as `%25` and `%2F`). A bag that declares nothing is not registered; `story` always is, so a clash shows at once. Everything is registered with the owner label `Storylet Engine`. The new `EngineOptions.Registry` takes the game's own registry, shared with any other engine in the game, Patter included; without one the engine makes its own and acts as its own game, so a single-engine game needs no change. Parity with the JS runtime.
- **The save is `storylets/save@2`** (`Model.SAVE_SCHEMA`). `SaveGame()` holds what is not a property (boards, clocks, cooldowns, PRNGs, play logs, spent cards). An engine built without a registry also carries that registry's values on `SaveEnvelope.Registry` (`"registry"` in the JSON), so one call is still the whole run, and the `LoadReport` still walks them; an engine given the game's registry leaves `Registry` null and the game saves the registry once, beside the envelope. `LoadGame` and `PreviewLoad` accept `storylets/save@1` envelopes (`Model.SAVE_SCHEMA_V1`) too, their values moving into the registry, and refuse any other schema. `StoryletSave.DeserializeState` reads a `.storyletsave` whose envelope is either version, and `StoryletSave.FromJson` now keeps the envelope's `schema`. `SaveFlow` still carries the parked flow's properties. **Breaking for code that reads the envelope directly:** `SharedSave.Props` and `FlowSave.Props` are null in a version 2 envelope (they are set in a version 1 envelope and in a `SaveFlow` blob).
- **Loading works in either order.** With the game's registry, `registry.Load(values)` and `engine.LoadGame(envelope)` can come in either order: a flow's values wait in the registry until the restored flow claims them. A flow opened fresh with `OpenFlow` never claims values a load left for its name, `Reset()` drops only this engine's waiting values, and closing a flow takes its bags out of the registry.
- **A self-backed `@world` is saved.** When the game binds no resolver, `@world` is a property the engine's registry stores, so a save and load keeps it where it used to fall back to its defaults. A resolver the game binds (`EngineOptions.World`) is still external and never saved; it is registered in the registry as a foreign scope. Given the game's registry and no resolver, the engine self-backs nothing: `@world` is the game's to register there.
- **Every expression reads every registered scope**, and `GetProperty` / `SetProperty` on the engine and on a flow take another engine's game-wide path (`patter.gold`, a host write). A token two engines both want fails as the second is built, naming the first, and leaves the registry as it was.

- **`ScopeRegistry` is the shared registry, one per game** (2026-09-24). The hand-ported `Runtime/ScopeRegistry.cs` is gone; `Runtime/Expr/ScopeRegistry.cs` is vendored from `expr/ports/unity`, the same source Patterplay ships, and is held to the registry conformance corpus (`packages/conformance/registry-corpus.json`, which the TestHost runs). It matches `@wildwinter/scoperegistry` 0.7:
  - `DefineOwned(token, decls, new OwnedScopeOptions { PathPrefix, Normalise, Owner })`, where rows address themselves as `<token>.name` unless `PathPrefix` says otherwise and names fold to lower case unless `Normalise` says otherwise; `MountOwned(token, bag, owner)`; `DefineForeign(token, resolver, decls, new ForeignScopeOptions { Writable, Normalise, Owner })`. The two-argument `DefineOwned` and the `bool` form of `DefineForeign` still work.
  - `Remove(token, keep)`, `DiscardParked(prefix)`, and `Revision`, a counter that moves on each registration or removal and at no other time.
  - `Load(blob, keepParked)` parks a section for a key nobody has registered, the next registration of that key claims it, and `Save()` includes what is still parked. **Breaking:** such sections used to be dropped.
  - `ToEvalContext(host, aliases)` points an expression token at a registered key, for scopes and quality ladders alike.
  - `ListProperties()` rows carry `Owner`, `Path`, and `Stages`, and a clash error names the owner that got there first.
  - **Breaking:** `SaveFragment`, `LoadFragment`, `OwnedStateFragment`, and `SAVE_FRAGMENT_VERSION` are removed. Nothing called them; embed `Save()` in your own versioned save.

### Added

- **Other engines' scopes, with no setting** (2026-09-24). A card can name another engine's game-wide scope from the family's shared list (`@patter.visits` in a condition, `@patter.gold` in an outcome's changes); the compiler records the ones the content names in the bundle as `externalScopes`, which `BundleLoader` now reads into `Bundle.ExternalScopes`. An outcome writes such a scope through the game's registry, as a story write under that engine's rules (a read-only property is refused); `OpenFlow` and `LoadGame` refuse content that names one no engine on the registry has registered, before anything changes, with a `StoryletError`: `this content names @patter, which no engine on this registry registered: give every engine the game's one registry`. If the other engine takes its scope away mid-game, a write to it fails with `@patter.gold cannot be written: no engine on this registry registered @patter`. Parity with the JS runtime.
- **`Engine.HotSwap(bundle, change)`** (2026-09-24), live bundle refresh as an engine method, returning a `HotSwapResult` (the replacement `Engine` and the `LoadReport` its load gave). A standalone engine is saved and loaded into a new one and left untouched. On the game's registry the old engine hands its keys over: it carries its own values (`story` and `storylets/*`, registered or still waiting for a flow) into the snapshot and steps out of the registry, the replacement is built on the same registry and loads them, so the report covers the properties the edit dropped, defaulted, or retyped and a dropped property is really dropped; values that were waiting for a flow wait on, nothing belonging to another engine is touched, and the old engine is spent (its flows closed). A bundle for another project is refused before anything moves, and a rebuild that fails for any other reason leaves the old engine and the registry exactly as they were. The engine now remembers the options it was built with, and the replacement is built with a copy of them; `change`, an optional `Action<EngineOptions>`, edits that copy first, so only what it sets differs (`HotSwap(bundle, o => o.Log = true)` keeps the seed and the `World` resolver; a `Registry` it sets is ignored). Parity with the JS and Godot runtimes, which merge the options passed over the ones remembered.
- **`StoryletLiveBundle.Apply` swaps through `HotSwap`** (2026-09-24), so a Live Link refresh works when the game owns the registry, where it used to be refused with a `story` clash. It takes the same optional `change` callback in place of `opts` (the engine's own options are used, with only what the callback changes differing), and `StoryletLiveBundleResult.Report` carries the load report. The demo's `BoardDemo` no longer passes its options again.

## [0.7.0] - 2026-09-14

### Added

- **A card with no outcomes is played with none** (2026-09-14). `Flow.Play(cardId, "", from)` plays a card whose `Outcomes` list is empty, naming the outcome "" because that is the one spelling all four runtimes can express (a Blueprint pin cannot be absent). A masthead, a notice or a codex entry, whose play means "shown", no longer needs an outcome invented for it. It is everything a play is except the writes: a `PlayRecord` with `Outcome = ""` lands in the play log and the history functions count it, the box's turn moves by the usual rule (nothing in a timed box, `Settings.PlayAdvancesTurns` otherwise, an explicit `PlayOptions.AdvanceTurns` still honoured), the redraw rests it (a cooldown, a `never` spent, a shared one-shot taken), it leaves its hand, and the `PlayEvent` carries `Outcome = ""`. There is no gate to check and nothing to write. Only the empty-for-empty case is new: "" on a card that HAS outcomes is refused before anything changes (`card "c" has outcomes (a, b); name the one played`), and a named outcome on a card with none is refused as before. The Board demo draws one "Done" button under an open card with no outcomes, and the Hamlet demo resolves a scene whose card declares none to "". Parity with the JS runtime, corpus-pinned (corpus version 9).

## [0.6.0] - 2026-09-13

### Added

- **An outcome carries fields, declared by its box** (2026-09-13). A box may now declare `outcomeFields` beside the card template it already declares, and an outcome fills them the way a card fills `fields`: `Box.OutcomeFields` is a `List<FieldDecl>`, empty when the box declares none, and `Outcome.Fields` is a field name -> value map, null when the outcome carries none. `Flow.Outcomes` hands them straight out on `OutcomeView.Fields`, exactly as the bundle wrote them, alongside the title. INERT: the engine never reads a field and none of them is addressable from an expression, so a press can say one line ("The notice is in your pocket") without spending a card on it. A bundle with neither key parses and behaves as before. Parity with the JS runtime, corpus-pinned (corpus version 8).

## [0.5.0] - 2026-09-06

### Added

- **Hand positions carried in a bundle's `maps` block** (2026-09-05). `BundleMap.Sites` is a list of `MapSite` (a hand gameId and a point), parsed and handed over like the zones and the pictures beside it, and reported as `MapSummary.Sites` (design/engine-server.md 4.3). Still INERT PAYLOAD: nothing in the engine reads any of it. The bundle inspector counts it on the map's line ("village - zone: zones 1, pictures 1, sites 2"). No corpus change: a position is not a behaviour.

- **`Durable` carried on declarations, decks and cards** (2026-09-05). The durability axis (design/engine-server.md 4.2): `Durable` says whether a value, or a `redraw: "never"` spend, survives the end of a RUN, where `Shared` says whose it is within one. INERT in the engine, which partitions by `Shared` alone and never reads the flag; a server lifts and restores durable values across a run boundary through `GetProperty` / `SetProperty`, and durable spends through `OpenFlow(id, restore)` and `MarkTaken`. `BundleLoader` carries it, `DescribeBundle` marks a durable declaration on `PropertySummary.Durable` and counts a box's durable cards on `BoxSummary.DurableCards`, and the asset Inspector shows "(durable)" on the property row and "durable cards N" on the box's counts line. No corpus change: nothing about play is different.

- **A box that counts in time: `turn: { seconds: N }`** (2026-09-05). A box may declare that its turns are TIME rather than plays, and `Box.Turn` carries the unit. In such a box `Play` advances the clock by 0 by default instead of `Settings.PlayAdvancesTurns`; a call that sets `PlayOptions.AdvanceTurns` still gets what it asked for, and `AdvanceTurns` is unchanged, because the host is what ticks a timed box. `redraw: N` on its cards then reads as N x `seconds`, which the tools say and the engine does not act on. `DescribeBundle` reports it as `BoxSummary.TurnSeconds`, and the bundle inspector shows `turn = 60s` on the box's counts line. Parity with the JS runtime, corpus-pinned (corpus version 5).

- **A hole filled from a property: the hand that moves** (2026-09-05). A hand's `Chosen` value (or a standalone hand's rule binding) may be a property reference (`"@hand.zone"`, `"@story.where"`, `"@world.place"`) rather than a tag id; the engine resolves it at ask time and binds the hole to the tag it names, so moving a hand is `SetProperty` and the next deal follows. Parity with the JS runtime, corpus-pinned. A value naming no tag leaves the hole unbound (a wildcard) with a diagnostic, never a silently empty hand. `DescribeBundle` reports the holes as `HandSummary.Movable`, and the bundle inspector shows them on the hand's own line.

- **`SaveFlow(id)` and `OpenFlow(id, new OpenFlowOptions { Restore = blob })`: park one flow, and open it as it was** (2026-09-05). Parity with the JS runtime's `saveFlow` / `openFlow(restore)`, corpus-pinned. Closing a parked flow releases its shared claims; on the way back, a shared card the world has since given out is dropped as `claimed-elsewhere` rather than double-claimed. `OnRestoreReport` hands out what the restore did.

- **`PreviewLoad(envelope)`, `PreviewFlowRestore(id, blob)`, and a `LoadReport` returned by `LoadGame`.** What a save load would drop, default or reset, and whether its build is this one - answered before the load as well as by it. The previews change nothing; a project mismatch is still the one refusal.

### Changed

- **A tag two boxes both name is addressed by its box: `value.<boxGameId>/<tagGameId>.<name>`** (2026-09-06; design/engine-server.md 4.4). The one hole the change above left. Box, deck, hand and card gameIds are unique across a bundle, so their owner segment names exactly one thing; a TAG's is unique only within its group, and a group's only within its box, so a harbour box and a cellar box may each have a `docks`, and `value.docks.danger` then named two stores. It resolved to the first in bundle order, silently, which is the bug this removes. The qualified form carries the box, with the slash INSIDE the owner segment so an address still splits into three on the dot, and it is accepted whether or not it is needed. The short form resolves while exactly one tag in the bundle carries that gameId and is REFUSED when more do, through the channel an unknown owner segment already uses, naming every candidate: `"value.docks.danger" names a tag in 2 boxes; write "value.harbour/docks.danger" or "value.cellar/docks.danger"`. What the engine PRINTS - `ListProperties()`, `ListBags()`, the `write` trace event's `Path`, `StoryletStateLogger`'s snapshot and a `LoadReport`'s paths - is qualified ONLY for a repeated gameId, so a project whose tag names happen to be unique sees no change at all. The value scope's internal-id form is therefore on the same timetable as the other three now rather than exempt from it, refused after the next lockstep release, and its diagnostic names the qualified address wherever that is the one that works. Parity with the JS runtime, corpus-pinned (corpus version 7).

- **Identity by gameId: the trace, and a property's address** (2026-09-06). One vocabulary now reaches everything outside the engine (design/engine-server.md 4.4). On the trace, `EvictEvent.Hand`, `EvictEvent.Card`, `PlayEvent.Card` and every `TraceCard.Id` on a `DealEvent` or a `PeekEvent` are gameIds, joining the three that always were, so a consumer no longer maps one form to the other itself; a card the build has deleted keeps the id the board carried, since there is no gameId left to give it. A property address takes the owner's gameId too - `box.village.heat`, `deck.wares.n`, `hand.the-elder.zone`, `value.docks.danger` - wherever an address is printed or accepted: `ListProperties()`, `ListBags()`, the `write` trace event's `Path`, a `@hand` write's routed destination, and a `LoadReport`'s dropped, defaulted and retyped property paths. The internal-id form still resolves for THIS release and raises a `DiagnosticEvent` naming the address to move to, and IS REFUSED AFTER THE NEXT LOCKSTEP RELEASE; a tag gameId is only unique within its group, so where two boxes each name a tag "docks" the short form named the first of them; the entry below settles that. Saves are unaffected: the stores, the envelope and the ladders key by internal id and stay that way, because a save has to survive a rename. Parity with the JS runtime, corpus-pinned at corpus version 6.

- **Read-only `@world` properties honour the game's own writes** (2026-09-05). `Writable == false` on a `@world` declaration is the STORY's promise not to write that value, so it binds an outcome and nobody else: `Engine.SetProperty` and `Flow.SetProperty` pass the kernel's host flag (in every scope, not just `@world`) and are never refused, while an outcome is still refused against the engine's read-only table before the write reaches a bag or a bound resolver. `ScopeRegistry.Set` takes the same `host` argument, and a `world.*` examiner row reports `Writable = false` whether or not the game has just written it. Parity with the JS runtime.

- **A load now prunes what it reports**: a property the build no longer declares, a cooldown or spent entry for a deleted card, and a saved value that no longer fits its declaration (a struck-out enum value, an edited quality ladder) are dropped rather than carried, and named in the report.

### Fixed

- **A `writable: false` declaration is refused by Unity's own `PropertyBag` again** (2026-09-05). `PropertyDecl` re-declared `Writable`, HIDING `ScopeDeclaration`'s: the bundle loader filled the derived field while `PropertyBag.Set` read the base one, so a bag seeded from a bundle's declarations refused nothing at all - the C# compiler had been saying so, as CS0108, for as long as the field existed. The field is gone, so there is one `Writable`; `Engine.WorldReadOnly` reads it unchanged, and the TestHost now seeds a bag from the loader's own declarations and holds it to both halves of the rule (a plain write refused, a host write taken) before anything else runs.

## [0.4.1] - 2026-09-04

### Changed

- **Lockstep with the Godot addon's 0.4.1**, which could not open a project. No change of its own: one version number means one runtime behaviour across all four.

## [0.4.0] - 2026-09-04

### Added

- **Read-only `@world` refused at runtime**: an outcome writing a `writable: false` property throws `'@world.x' is read-only`; the loader now reads the flag. Parity with the JS runtime and with Patterplay, corpus-pinned.

- **`EngineOptions.OnReplacedFlow`** (`Action<string, int>`): fired when `OpenFlow`
  replaces a flow that still held dealt cards, naming the flow and the count.
  Parity with the JS runtime's `onReplacedFlow`, added the same day, and for the
  same reason: a host calling `OpenFlow` instead of `GetFlow` after `LoadGame`
  silently discards the restored hand. Zero cost when unset.

## [0.3.0] - 2026-09-02

### Changed

- **BREAKING: `PropertyView` is gone; `ListProperties()` returns `List<PropertyRow>`.** It was
  `PropertyRow` plus a `Path`, and `Path` is on the shared row now. C# has no type alias to keep
  the old name alive with, and an empty subclass would be a type a bag's own row could never
  satisfy. `ScopePropertyRow` (which adds the scope token) is unaffected.
- **A property bag composes its rows' addresses.** Each bag is built knowing the path it answers
  to (`story.`, `box.<id>.`, `deck.<id>.`, `hand.<id>.`, `value.<id>.`, `world.`), so a row
  arrives addressed instead of having a prefix pasted onto it by each caller. **The addresses are
  unchanged** - this is where they are composed, not what they are.

### Fixed

- **A quality row carries its ladder.** `stages` was on the examiner row so an editor could
  offer the stages instead of a free-text box, and the shared code that builds rows never filled
  it in - on this runtime and two others. Every quality row came out without one.

- **`@world` rows report `writable`.** They are built by hand rather than by a bag (a host
  resolver backs them) and were pushed through a cast that hid the missing field, which the row
  type has always required. They now say whether the resolver can be written at all - the shared
  registry's own rule for a foreign scope.

## [0.2.0] - 2026-09-01

### Changed

- **BREAKING: a bare non-boolean condition now passes when it is non-empty.** A
  condition that resolves to a string or a flag list previously always FAILED;
  it now passes when the string is non-empty or the list has members, which is
  what Patterplay has always done and what JavaScript coerces.

  This is a behaviour change to existing content: a card gated on a bare
  `@story.title` was unreachable and now is not. Booleans and numbers are
  unaffected.

  The two engines share a property registry, so the same value read from the
  same registry answered a condition differently depending on which engine
  asked. That was drift from writing them at different times rather than a
  decision, and this is the side that was wrong.

- **Flags compare as a SET.** `==` and `!=` on a flags value now ignore order.
  They are compared as multisets, so a duplicated flag still counts. The stored
  order was an artefact of the order somebody happened to add things in, and
  `set_flags` sorting its result only held while every producer sorted, which a
  declared default or a host-supplied list does not. `set_flags` still sorts, now
  purely so a save is byte-reproducible.

### Fixed

- **Numbers render the way JavaScript's `String(n)` renders them.** This is
  described as the cross-runtime number-rendering contract and it did not hold.
  `JsNumber` cast to `long`, so `1e20` printed as `9223372036854775807`.
- **The PRNG seed is coerced the way JavaScript coerces it** (ECMA-262 ToUint32)
  in every runtime, so all four land on the same first draw for every seed.

### Changed

- `StoryletValue`, `StoryletKind`, `Mulberry32` and `Specificity` moved to
  `Runtime/Expr/`, generated from a single shared source also used by
  Patterplay. The types, namespace and members are unchanged; only the files
  moved.


## [0.1.0] - 2026-08-30

### Added

- Shared scarcity (design/shared-scarcity.md): `Shared` on `Deck` and `Card` plus
  `SharedCopies`, so a pile (or one card) is scarce across flows rather than
  one each per participant. Claims count every live flow's board; a shared
  `redraw: never` is spent for everyone on the first play; a finite `redraw`
  stays personal, because a cooldown is an absolute turn of a per-flow clock.
  Two new trace verdicts, `ClaimedElsewhere` and `Taken`, because "claimed"
  and "cooldown" would point a participant at their own board and their own
  clock, neither of which has anything to do with it.
- `Engine.Log()` / `ClearLog()`: the RUN's log, every flow's events in one
  order with each entry naming its `Flow`. A flow's own log cannot show a
  story action in another flow moving shared state. The Runtime State window
  draws it under the engine's name, above the per-flow sections.
- The save's shared half is now `{ props, spent }` rather than a bare
  `PropsPartition`, carrying what a shared one-shot took out of the world.
- Flows (design/flows.md): `Engine` owns the bundle, the shared state and
  `@world`; a `Flow` is one playthrough across it, and every play verb lives
  there. `OpenFlow` / `GetFlow` / `Flows` / `CloseFlow` / `Reset` manage them,
  re-opening a name replaces that flow, and a closed handle is inert. Named
  after Patter's `Engine` / `Flow` so a project running both engines reads the
  same. `StoryletBundleAsset.CreateSession` is now `CreateEngine`, and
  `StoryletDebug` keys on the ENGINE (`Register(engine, label)`): the Runtime
  State window asks each engine for its open flows, so a flow opened or closed
  later appears and disappears without a registry call.
  This REPLACES the `session` of the entries below, which was engine and
  single flow in one object: everything they say about a "session" is now
  split between the two, with the play verbs on the flow and the bundle,
  shared state and save on the engine.
- The pure C# runtime layer, transliterated from the TS reference runtime:
  `StoryletValue`, `Mulberry32` (+ the contractual shuffle), the state kernel
  (`PropertyBag`, `ScopeRegistry`), expression AST + evaluator + storylets
  dialect + matched-constraint specificity, the compiled bundle model and
  save envelope, and the full `Session` (deal / dealMany with the dealt
  slice, peek, play, outcomes, board, per-box turns, cooldowns, claims and
  copies, the home group, hand templates with holes and the composed @hand
  environment with write-back routing, ranking with stable sorts and seeded
  tie shuffles, save/load with the drifted-content contract, retained log +
  trace events, property rows and path-addressed get/set).
- The Newtonsoft JSON layer (`StoryletEngine.Runtime.Json`): compiled-bundle
  loading into the pure model.
- The dotnet TestHost (repo-side, never ships): replays the whole
  conformance corpus (expressions, specificity, peek, scripted) through the
  C# runtime.
- `StoryletSave` in the Json layer: the `.storyletsave` string boundary over
  the runtime's own save envelope (`SerializeState` /
  `DeserializeState` / `LoadState`; foreign or malformed blobs throw),
  mirroring the play-helpers save API.
- The UnityEngine-touching runtime layer (`StoryletEngine.Runtime.Unity`):
  `StoryletBundleAsset` (raw `.storyletsc` JSON persisted verbatim, compiled
  bundle rebuilt lazily, parse failures readable on `LoadError`,
  `CreateSession(seed)`), and the `StoryletDebug` session registry (weakly
  held, `OnChanged` event) the examiner reads.
- The editor layer (`StoryletEngine.Editor`): `StoryletBundleImporter`
  (ScriptedImporter for `.storyletsc`; a broken bundle still imports with
  the error readable on the asset) and the Runtime State window
  (Window > Storylet Engine > Runtime State): per-session Save/Load of
  `.storyletsave` files, the type-aware property examiner / editor with
  per-row reset and a ~4 Hz refresh that spares the focused control, and
  read-only per-box turns + board contents.
- The Board demo, as a committed Unity project beside this package
  (`../StoryletEngineDemo`): open it and press Play, no package install and no
  sample import, because its manifest references this folder by relative path.
  The exported Hamlet bundle dealt onto a playable board (hands as groups,
  cards as buttons, outcomes beneath their card, a transcript of every deal,
  play and turn), registered with `StoryletDebug`. The same demo ships for
  Godot, Unreal and JavaScript. It replaces the `Samples~/BoardDemo` UPM
  sample, which is retired: one home for the demo, so the two copies cannot
  drift.
- `.meta` files for every shipped file and folder (generated by Unity
  6000.4.6f1 against an embedded checkout of this package).
- Live Link went to protocol **v2** (design/live-link.md): a client now
  attaches to the **ENGINE**, not to one flow. `hello` carries `flows`, new
  `flowOpen` / `flowClose` frames announce participants joining and leaving,
  and every `trace` and `board` frame names its `flow`. The client discovers
  flows itself by diffing the engine's list before each forwarded event, so a
  multi-participant run needs nothing extra from the host. The editor's Board
  follows one flow at a time and remembers the last board per flow. Held to
  the shared fixture in `packages/conformance/live-link/`, which now scripts a
  second participant opening, playing and closing.
- Live Link: `StoryletLiveLink` (Runtime) joins a running game to
  Storyletter over a loopback WebSocket on a worker thread: `Attach(engine)`
  streams the session's trace and board snapshots to the editor's Board,
  `TryReceive` (drained from `Update()`) hands back pushed bundles, which
  `StoryletLiveBundle.TryParsePush` + `Apply` (Json layer) swap in under the
  run, state kept; `SetBuild` re-hellos. `StoryletDebug.RegisterLink` lets
  the Runtime State window show the link's state. The demo wires it behind
  `#if UNITY_EDITOR || DEVELOPMENT_BUILD`; the TestHost replays the shared
  fixture (`packages/conformance/live-link/`) against it. Trace events now
  fire after the state they report has landed (deal, evict, play, turns), as
  the reference runtime does.
