# Changelog

All notable changes to Storylet Engine for Unreal are documented here. The Storylet Engine runtimes (JS, Unity, Unreal, Godot) share their first two version numbers, which name the features, API, and formats they all have. The last number is each runtime's own fixes, so this runtime releases only when it has something new.

## [Unreleased]

## [1.1.4] - 2026-12-17

### Changed

- **The runtime's code is split into smaller files.** Nothing changes for your game, since the API, saves, and behaviour are the same. If you've changed a copy of the runtime yourself, the code you changed may now be in a different file. `docs/architecture.md` in the Storylets repository shows where each part lives.

## [1.1.3] - 2026-12-11

### Fixed

- **Packaging a game works again.** 1.1.2 added a line that only compiled in the editor, so packaging a game (for Windows, Mac, or any platform) stopped with a compile error in the bundle code, `use of undefined type 'FAssetRegistryTagsContext'`. Playing in the editor wasn't affected.

## [1.1.2] - 2026-11-29

### Fixed

- **Reimport shows on a bundle's menu in the Content Browser.** Right-click a Storylet bundle and the Imported Asset section offers Reimport, Reimport With New File, and Open Source Location, as it does for a mesh or a sound. Before, the editor didn't know a bundle was an imported asset, so the only way to update one was to delete it and import it again. Bundles also show as Storylet Bundle, in the Storylet Engine's amber. A bundle imported with an earlier version needs saving once before its Reimport is enabled.

## [1.1.1] - 2026-11-21

### Fixed

- **A bound scope's unset names read their declared defaults.** A name your game hasn't set yet in a scope you bind through `hostScopes` (your `@world`, say) now reads the default the project declares for it, as it would with nothing bound, where it used to read as unset (false in a condition, a failed sum). A name your game has set reads your value, a story's write still lands in your store, and reading a default writes nothing to it. Patterplay reads a bound World the same way from 1.0.5, so when both engines share one `@world` they agree about every name.

## [1.1.0] - 2026-11-17

### Added

- **A hand can set its own slots to unbounded.** A hand made from a template could override the template's slot count with a number only; it now takes `"unbounded"` too, as a template and a hand's own rule already did, so one hand can hold everything its template would cap. Before, a bundle with a hand-level `"unbounded"` dealt that hand nothing in the JS, Godot and Unreal runtimes and was refused by Unity's loader. A bundle that uses it needs 1.1.0 or later.

## [1.0.3] - 2026-11-15

### Changed

- **Nothing new in this runtime.** 1.0.3 is the Godot runtime's fix (a C# game no longer crashes as it quits), released in lockstep so every runtime keeps one version.

## [1.0.2] - 2026-11-12

### Changed

- **Nothing new in this runtime.** 1.0.2 is the JS play helpers' release (they take app-shell 2.0), released in lockstep so every runtime keeps one version.

## [1.0.1] - 2026-11-10

### Changed

- **`+` on two strings is now an error at play**, as it already was at compile. Text built from pieces can't be translated, so put the value into the line's own text instead. It comes from expr 1.0.1, on every runtime. The plugin's expr kernel id moves to `ke14a776a`, the same as Patterplay 1.0.1's, so a project with both plugins needs both from this release: with Patterplay 1.0.0 beside it, it won't build.

## [1.0.0] - 2026-11-08

### Changed

- **Every 1.x plays the bundles and loads the saves you have today.** From 1.0.0 a patch fixes, a minor adds, and only a major may change behaviour your game relies on, with its notes saying what and why. Every 1.x reads `storylets/bundle@2`, `@1` and `@0` bundles. See [Versions and compatibility](https://storylets.dev/compatibility/#versions-and-compatibility).
- **The plugin's links point at storylets.dev**: `CreatedByURL` and `DocsURL` were empty.

### Removed

- **Thirteen old Blueprint and C++ names are gone**, each with a replacement named as Patterplay's is. A game still calling one stops compiling until it moves to the new name. The old names are `UStoryletSave`'s `SaveStateToJson`, `LoadStateFromJson`, `LoadStateFromJsonWithReport` and `PreviewLoadFromJson`; `UStoryletEngine`'s `GetBoundWorld`, `OpenFlowFromJson`, `PreviewFlowRestoreJson`, `LoadDurableFromJson`, `OpenFlowWithDurableJson`, `OpenFlowWithDurableJsonSeeded` and `ApplyLiveBundleWithReport`; and `FStoryletLiveLink::ApplyLiveBundle`'s overload that handed the report back as JSON text. Use `SerializeState`, `DeserializeState`, `DeserializeStateWithReport`, `PreviewLoad`, `GetHostScope("world")`, `OpenFlowRestoring`, `PreviewFlowRestore`, `LoadDurable`, `OpenFlowWithDurable`, `OpenFlowWithDurableSeeded`, `ApplyLiveBundleWithLoadReport` and the `FStoryletLoadReport` overload, which hand the report back as a struct.

## [0.17.0] - 2026-11-06

### Changed

- **The Live Link reconnects**, by the rule Patterplay's debug link shares. Until the game closes it, a socket that closes or never opens is tried again after 1 s, doubling to at most 10 s, and back to 1 s once a hello goes. Each new socket says hello again with the build as `SetBuild` last left it and the open flows, then every flow's board. `LinkState()` reads `connecting` while it retries (a refused first connect too) and `closed` only after `Close()`, when the editor replaced this game with another (close code 4000, which is not retried), or with no WebSockets at all. It logs one Display line on `LogStoryletEngine` when an open link is lost and one when it is back, nothing per attempt and nothing for a link that has never opened. Frames queue only while the first socket connects; the queue is dropped on every close, so a game whose editor is away does no work per event. The rule lives in the std-only `storylets::LiveLinkClient` (`onClose(code)` returns the wait before the next attempt, `beginAttempt`, `state`, `setLog`), and the TestHost holds it.

## [0.16.0] - 2026-11-05

### Added

- **The Storylet Engine version, and a check against it.** `storylets::StoryletEngineVersion` (Blueprint: `UStoryletVersion::GetStoryletEngineVersion`) is this runtime's version, as in its `.uplugin`, and `storylets::versionInRange(Version, Min, MaxExclusive)` (Blueprint: `UStoryletVersion::StoryletEngineVersionInRange`) says whether a version is at least `Min` and below `MaxExclusive`, by semantic-version precedence. It's false when any of the three isn't a version. A game, a tool or an extension that ships apart from the engine checks `storylets::versionInRange(storylets::StoryletEngineVersion, "0.15.0", "0.16.0")` at start-up, since a `.uplugin` can't declare the range of Storylet Engine versions it needs. Both are in `Storylets/Version.h`. The conformance corpus is version 26 (the section `versions`).

## [0.15.0] - 2026-10-29

### Added

- **`OnRefit` on the engine.** A game on its own registry (`CreateWithRegistry`) that loads it with refit has a saved value that no longer fits its declaration (a stage, an enum value or a flag deleted since the save, or a value of another type) put back to its default. `OnRefit` (`FStoryletRefitEvent`: `Scope`, `Name`, `Saved`) fires for each value of this engine's share as its bags claim them: as a flow opens, and as a save loads. With nothing bound, each is logged as a Warning. One the registry held before the engine was made is claimed while `CreateWithRegistry` builds it, before the event can be bound, so it is logged, as Patterplay's is. The core's `EngineOptions::onRefit` (`std::vector<LoadMisfit>`) is the C++ form, a warning on stderr when unset. Patterplay's `OnRefit`, the same shape.
- **Property paths in Patter's form too.** `GetProperty*` and `SetProperty*`, on the engine and on a flow, and the core's `getProperty` and `setProperty`, take a leading `@`, as Patter's do: `@story.gold` is `story.gold`, `@world.clock` is `world.clock`, and a bare `@gold` is the story's, as it is in an expression. The plain form is unchanged. Corpus 25 pins it in every runtime.
- **Patterplay's names for save and load.** `UStoryletSave::SerializeState(Engine)` and `DeserializeState(Engine, Json)` are `UPatterSave`'s pair, name and shape, and `DeserializeStateWithReport(Engine, Json, Report)` loads and hands back what the load cost.
- **`OnTrace` on the engine.** A Blueprint event that fires with each trace event of every flow as it happens, whether or not the log is kept: an `FStoryletLogEntry` naming its `Flow`, with the kind and the fields that kind carries (hand, card, outcome, turn, target, path, the value and the one it replaced, where and message, and the cards a deal or peek considered). Patterplay's `OnTrace`, the same shape. The engine traces only while something is bound or subscribed, so an unwatched run still does no trace work. `SubscribeTrace` stays as the C++ form.
- **`FStoryletLoadReport`.** The load report as a Blueprint struct, field for field the core's `LoadReport`: `bExact`, `Project`, `Version` and `Hash` (`Saved` and `Bundle`), `Flows`, `Evicted` (`Flow`, `Hand`, `Card`, `Reason`), `DroppedCooldowns`, `DroppedSpent`, and `DroppedProperties`, `DefaultedProperties` and `RetypedProperties` (`Flow`, `Path`). Every call that reported as JSON text has a form that fills one: `UStoryletSave::DeserializeStateWithReport` and `PreviewLoad`, and on the engine `OpenFlowRestoring`, `PreviewFlowRestore`, `LoadDurable`, `OpenFlowWithDurable`, `OpenFlowWithDurableSeeded` and `ApplyLiveBundleWithLoadReport`, with `FStoryletLiveLink::ApplyLiveBundle` taking one in place of the string.

- **Any game scope, not only `@world`.** A project can declare its own scopes beside `@world` (`@player`, say), in Patter's shape: a token, a scope-level `writable`, and declarations, or none for an opaque scope that takes any name. The bundle carries them as `scopeRegistry`, and an engine on its own backs each one from its defaults, stores it, saves it and reseeds it on a reset, as it did `@world`. Every `@world` path works for any of them: `GetProperty*` and `SetProperty*` on `player.hp`, `ListProperties` rows, the host-write check, and a story write refused on a read-only name, whether the name or its whole scope says `writable: false`. `DescribeBundle` lists each (`EStoryletScopeKind::Host`, the token as `Owner`, `bOpaque` for a scope that declares no names). The conformance corpus (version 23) checks it in every runtime.
- **`GetHostScope(Token)`** on `UStoryletEngine`: the container bound at Create under that token, or null when none is. Case-sensitive, as the engine matches a token. Patterplay's `GetHostScope`.
- **`CreateWithOptions(Bundle, Options, HostScopes)`** and **`FStoryletEngineOptions`** (`Seed`, `bLog`): how an engine plays, as Patterplay's `CreateWithOptions` and `FPatterEngineOptions`.
- **Set-up reports.** `FStoryletPlayError::Kind` can now be `setup`: a host scope bound under a token the bundle doesn't declare is reported, naming the declared spelling when only the case differs (`hostScopes binds "Player", which this bundle doesn't declare: it declares "player", and a scope's token is case-sensitive`), Patterplay's text word for word. One found while the engine is made comes before `OnError` can be bound, so it's logged as a Warning at once, recorded in the retained log, and delivered to `OnError` on the first `OpenFlow`, as in Patterplay. In the core: `PlayError::kind` `"setup"`, reported through `EngineOptions::onError` as the constructor ends.

- **`OnError` on the engine.** A condition the engine can't evaluate (a host value of the wrong type, a resolver that throws, a division by zero) still counts as false, and now the game hears of it whether or not anything is tracing: `UStoryletEngine::OnError` fires with an `FStoryletPlayError` (flow, kind, node such as `card broken`, source and message). With nothing bound, each is logged as a Warning. In the engine-free core: `EngineOptions::onError` and `PlayError`, Patterplay's shape; unset, the core writes the warning to `stderr`.
- **Weights, In one hand and Across hands.** A card's `weight` (default 1) says how often it comes up beside cards of equal rank: priority, then specificity, still decide between ranks, and within a run of equal cards a card of weight 2 is drawn ahead twice as often as one of weight 1. A run whose weights are all equal shuffles exactly as before. `inOneHand` (default 1) is how many slots of one hand a card may fill; `acrossHands` is `"one"` (the default) or `"any"`, whether several hands of a flow may hold it at once. `copies` is still read when `acrossHands` is absent, and a shared card's `sharedCopies` now defaults to the per-flow limit.
- **Discard.** `Flow::discard(card, from)`, and `Discard` on `UStoryletFlow` (refused the way `Play` is), takes a card out of a hand unplayed: no outcome, no play in the log, no move of the clock. It starts its Redraw from the current turn, as a play would, so the next deal doesn't hand it straight back; a `never` card is gone for good, for everyone when it's shared. It emits a `discard` trace event (`EStoryletLogKind::Discard`), the examiner's log prints `discard <card> from <hand>` under Play, and the Live Link sends a board after it.
- **Refusals the game can see.** A Blueprint can't catch what the core throws, so the wrapper hands every refusal back, by one convention shared with Patterplay. The setters return it: `SetPropertyNumber`, `SetPropertyBool`, `SetPropertyString` and `SetPropertyFlags`, on the engine and on a flow, and a flow's `AdvanceTurns`, now return an `FString`, empty when the call landed and the refusal otherwise (`"story.gold" takes a number; "5" doesn't fit`), with nothing changed. Every other refusing call, which already returns something, keeps the message for `GetLastError()`, new on `UStoryletEngine` and `UStoryletFlow`: set on a refusal and cleared by the next call that succeeds. On a flow that's `Deal`, `DealMany`, `DealAllHands`, `Peek`, `PeekAll`, `Outcomes`, `Play`, `PlayAdvancing`, `Discard`, `SaveDurableToJson`, `ClearLog` and `Close`; on the engine the opens (`OpenFlow`, `OpenFlowSeeded`, `OpenFlowFromJson`, `OpenFlowWithDurableJson` and its seeded form), `SaveFlowToJson`, `PreviewFlowRestoreJson`, `SaveDurableToJson`, `LoadDurableFromJson`, `CloseFlow`, `Reset`, `ApplyLiveBundle` and `UStoryletSave`'s four, which keep theirs on the engine they were given. `Play`, `Discard` and `ApplyLiveBundle` still fill `OutError` too. Reads (`GetProperty*`, `Board`, `GetTurn`) don't touch it. Every refusal is logged at Error, a `Play` or `Discard` refusal now included, to the plugin's own category, `LogStoryletEngine` (in `StoryletLog.h`), in place of `LogTemp`, so a game can filter or silence it. A game that called a setter or `AdvanceTurns` as a statement needs no change.
- **The game's clock.** A box's `turn` may now come without `seconds`: the game moves that clock (a calendar, its own beat), so a play there advances nothing, as in a timed box. The bundle reader, `describeBundle` (`gameClock`) and the Blueprint box summary (`bGameClock`) carry it, and the bundle's details panel says `turn = the game's clock`.

### Changed

- **Nodes that build a list now take an exec wire.** A pure node runs again for every pin wired to it, so a list it builds was built again per pin. These are now callable nodes (`BlueprintCallable`, `BlueprintPure = false`): on `UStoryletFlow`, `Board`, `BoardForBox`, `ListBoxes`, `ListProperties`, `GetPropertyFlags` and `Log`; on `UStoryletEngine`, `Flows`, `ListProperties`, `GetPropertyFlags` and `GetRunLog`; on `UStoryletBundle`, `GetEffectiveCardFields`, `GetEffectiveOutcomeFields`, `GetEffectiveExtensionValues` and `ExtensionsOf`. An existing Blueprint graph that uses one needs an exec wire added through it. Nodes that return one value, and helpers that only search a list they are given (`FindExtensionValue`), stay pure.

- **Bind your game's scopes through `HostScopes`.** `UStoryletEngine::Create(Bundle, HostScopes)` takes one map of token (without the `@`) to `UStoryletWorld`, `{ { TEXT("world"), World } }` for `@world`, and binds any scope the bundle declares the same way; a scope you leave out is self-backed as before. The signatures are Patterplay's: `Create(Bundle, HostScopes)`, `CreateWithOptions(Bundle, Options, HostScopes)`, and, in C++ only, `CreateWithRegistry(Bundle, Registry, HostScopes = {}, Options = {})`. The old `Create(Bundle, Seed, bRetainLog, World)` and `CreateWithRegistry(Bundle, Registry, Seed, bRetainLog, World)` have gone, since a Blueprint node can't keep its name with new pins: `Create(Bundle, {})` is the plain engine, and the seed and log move to `FStoryletEngineOptions`. `GetBoundWorld()` is kept, deprecated, as `GetHostScope("world")`, and `UStoryletWorld::MakeResolver` as `MakeHostScope`. In the core, `EngineOptions::world` is now `EngineOptions::hostScopes`, a `std::map` of token to `HostScope` (`WorldResolver` is kept as its old name).
- **Bundles are `storylets/bundle@2`.** The game's scopes are `scopeRegistry`, and the `world` block has gone. `@1` and `@0` bundles still load, their `world.properties` read as the scope `world`.

- **A deal makes the hand right.** Every hand a deal reaches is re-ranked whole, full or not: the hand becomes the top of the ranking, held cards included, each card up to its `inOneHand`. A held card wins a tie, so an equal never displaces it and keeps its place; a better card takes the place of a worse one, which goes back to the stock with an `evict` trace event, reason `outranked`. A card the game has just made eligible therefore shows up at the next deal rather than waiting for a slot to free. A play takes one copy out of the hand. The conformance corpus (version 21) checks it in every runtime.

- **What a game is handed is its own, but for extension values.** A dealt card's fields and an outcome's are copies the game may change without touching the bundle; this runtime's views are value structs, so they always were. Extension values are the exception, as in Patter: they're the extension's own data, read-only by contract, which the other runtimes hand out uncopied because they can be large. Here the core's view still carries them by value (a copy C++ makes as it fills the struct) and the Blueprint structs as JSON text, so nothing changes in use; the contract is documented on `DealtCard`, `OutcomeView`, `BoxView` and `ExtensionsOf`. The conformance corpus (version 22) defaces only the fields it was handed.
- **Saves name cards by Game ID.** A save is now `storylets/save@3`: a flow's turns, cooldowns and board, and the cards a shared `redraw: never` has spent, name boxes, cards and hands by Game ID, as the play log always did. A card deleted and made again under the same Game ID keeps its place, its cooldown and its play count. Old saves still load: `storylets/save@1` and `@2`, and flows parked before, read each key as a Game ID first and an internal id second. A load report names a vanished card or hand by the key the save carries, so by its Game ID from now on.
- **A load drops a held card that no longer qualifies.** When the save carries the property values (a standalone engine's, or a version 1 save), `loadGame` checks every card it put back on a board as a deal would, once the values are in place, and drops what no longer qualifies: a card whose condition is now false after a content edit, say, or whose deck moved to another box. Each one is in the report's `evicted` with the deal's reason (`hand-condition`, `vanished`, `deck-gate`, `taken`, `cooldown`, `tags` or `condition`), and the report is not `exact`; the Blueprint load report (`LoadStateFromJsonWithReport`, `PreviewLoadFromJson`) carries the same. The check draws nothing, so the next deal is what it would have been, and emits no trace events. `previewLoad` gives the same answer without touching the engine. A game that loads its own registry has no values at the load, so its next deal does the same. The conformance corpus (version 20) checks it in every runtime.
- **The Hamlet demo reads its hand, and a refused load leaves it as it was.** The hand on screen is read from the board rather than dealt: arriving, finishing a card and waiting already deal, so a redraw changes nothing and a save holds the hand that was showing. A load puts the saved `@world` in first, since the load now checks the hand against it, and puts the old world back if the storylets half is refused.

### Deprecated

- The names before Patterplay's, which still work: `UStoryletSave::SaveStateToJson` (use `SerializeState`) and `LoadStateFromJson` (use `DeserializeState`).
- Every call that hands a load report back as JSON text, which still works: `LoadStateFromJsonWithReport` (use `DeserializeStateWithReport`), `PreviewLoadFromJson` (`PreviewLoad`), `OpenFlowFromJson` (`OpenFlowRestoring`), `PreviewFlowRestoreJson` (`PreviewFlowRestore`), `LoadDurableFromJson` (`LoadDurable`), `OpenFlowWithDurableJson` and `OpenFlowWithDurableJsonSeeded` (`OpenFlowWithDurable` and `OpenFlowWithDurableSeeded`), `ApplyLiveBundleWithReport` (`ApplyLiveBundleWithLoadReport`), and `FStoryletLiveLink::ApplyLiveBundle` with an `FString` report (pass an `FStoryletLoadReport`). Blueprint marks each one deprecated, naming its replacement; the Live Link overload is deprecated in C++.

### Fixed

- **A load checks the hand against the saved world, not the old one.** `UStoryletSave::LoadStateFromJson` put the file's @world values into the bound `UStoryletWorld` after the engine loaded, so the load's check of each held card read the old world and could drop a card the save still held. They go in first now, and a refused load puts back what was there. The core's `loadState` and `deserializeState` take a `beforeLoad` callback for the same.
- **A refitting load keeps "none chosen".** When a game loads the shared registry itself with refit on (`Registry.load(Blob, false, true)`), as a game that also runs Patterplay may, a saved `""` on an enum whose own default is `""` (none chosen) now comes back as saved, instead of being reported as a misfit that never happened. It's the rule a host write already follows. That covers every Storylet Engine declaration in the registry: `@world` and any other game scope, `@story`, and each box's, deck's, hand's and value's own properties. Any other enum still refits `""`. The engine's own loads don't refit, so a game on the Storylet Engine alone sees no change. The registry corpus checks it in every runtime.

- **A host write that doesn't fit its declaration is refused.** `SetProperty` on an engine or a flow refuses a string for a number, a value an enum or quality doesn't list, a flag a flags property doesn't, or an undeclared `@world` name, saying what the property takes, and leaves the value alone. An enum whose own default is "" takes "" back. Another engine's scope is that engine's to check.
- **A bundle or a save that isn't one is refused by name.** A bundle that isn't a JSON object, or one missing its content, settings, story or world properties or boxes, is refused naming what's wrong, rather than playing as an empty story. A save envelope that isn't an object, has a schema this runtime doesn't read, or has no content is refused the same way, before anything is read.

## [0.14.0] - 2026-10-21

### Removed

- **Storylet extension settings.** `ExtensionSettings`, on the bundle asset and in the core, goes, with the bundle's `extensions[id].settings`: extensions no longer have settings, which only named the host field a claim presented, and claims are gone too. A bundle that still carries settings loads as before and they're ignored. An extension that wants a value on a card or an outcome declares a field of its own.

## [0.13.0] - 2026-10-18

### Added

- **Storylet extension values reach the game.** A bundle's `extensions` section and every node's `extensions` are read, raw, and never interpreted. A dealt card, an outcome and a box view carry theirs as `Extensions` (`FStoryletExtensionValues`: the extension id and its values, each an `FStoryletExtensionEntry` of name and JSON text, since a value may be a record, a map or a list). On the bundle asset: `GetEffectiveExtensionValues` fills in the declared defaults, `ExtensionsOf` reads the nodes no view carries (a deck, a hand, a tag) by address, `GetExtensionFieldDecl` reads a declaration for the stage functions, `FindExtensionValue` picks one value out, and `ExtensionValueToScalar` turns a scalar's text into an `FStoryletValue`. `FStoryletFieldDecl` gains `DefaultJson`. In the engine-free core (`Storylets/Bundle.h`): `NodeExtensions`, `ExtensionFieldDecl`, `BundleExtension`, `ExtensionDecls`, `ExtensionsOf`, and `FieldValue` and `EffectiveFields` over extension values; `JsonText` writes a `JsonValue` back as strict JSON. A bundle without extensions behaves exactly as before. `ExtensionSettings` (on the bundle asset, a `TMap<FString, FString>`, and in the core) reads the extension's settings as the project resolved them, empty when it has none.

## [0.12.0] - 2026-10-18

### Added

- **Field read helpers**, in Blueprint on the bundle asset: `GetEffectiveCardFields` and `GetEffectiveOutcomeFields` fill in every declared default a card or outcome leaves out (a dealt card's `Fields` stay exactly as the bundle wrote them), and `GetFieldDecl` reads a field's declaration (`FStoryletFieldDecl`: type, values, stages and default). In the engine-free core (`Storylets/Bundle.h`): `FieldDecls`, `OutcomeFieldDecls`, `FieldValue` and `EffectiveFields`.
- **Storylet stage functions in Blueprint** (`UStoryletStages`): `StageIndex`, `CompareStages` and `NextStage` over a field's declaration, as the C#, GDScript and C++ ones take one, the last two returning false with the reason for a value that is not a stage.
- **`StageIndex`, `CompareStages` and `NextStage`** in the shared kernel (`k1a333a0e`), for a quality's stages outside a condition, also as `storylets::` names in C++. The kernel id changes, so Patterplay must ship the same kernel in the same release round.
- **A saved stage or flag the build no longer has is put back**, by the shared kernel's value check (`wildwinter::expr::ValueFits`), as an enum value already was: reported as retyped, at its default. The engine's own copy of the check is gone.
- **A field declaration carries its stages.** A card or outcome field of type `quality` lists its ladder in the bundle, and the box's field declarations now read it, as property declarations always have.

## [0.11.2] - 2026-10-10

### Fixed

- **Builds on Unreal 5.8 as well as 5.7.** 5.8 keys a JSON object's fields by a shared string type rather than `FString`, so the bundle bridge's key read no longer compiled. Keys are now read through one overload pair that takes either, with no engine-version check; the plugin and its demo build, and every `StoryletEngine.*` test passes, on both. The Hamlet demo's `@world` load reads its keys the same way.

## [0.11.1] - 2026-10-06

### Fixed

- **A flow whose own trace handler holds it is freed.** A handler capturing its flow's `FlowPtr` (one that reads the board, say) kept that flow, and its bags, alive for good, even after `closeFlow` or the engine going. A closed flow now lets go of its handlers, so the loop breaks either way.

## [0.11.0] - 2026-10-06

### Added

- **`FStoryletLogEntry` carries the event**, as every other runtime's log entry does (ruling I): `Hand`, `Box`, `Card`, `Outcome`, `Reason`, `Target`, `Path`, `Where` and `Message` as gameId strings, a peek's `Criteria` as a map, a write's value and the value it replaced as `ValueJson` / `PrevJson` (JSON text; `PrevJson` empty when there was none), and a deal's or peek's per-card verdicts as `Cards`, an array of the new **`FStoryletTraceCard`** (`GameId`, `Verdict` by its wire name, and `Priority` / `Specificity` behind `bHasPriority` / `bHasSpecificity`). Only the fields the `Kind` names are filled. Both `Log` and `GetRunLog` fill them; `Summary` is unchanged.
- **Durable state is a feature** (ruling H). The core's `Engine::saveDurable()` returns the installation's memory (every shared `durable` property's value, and every shared durable one-shot that has been spent) and `Flow::saveDurable()` one player's pocket (the same for the per-flow half), in one shape: `DurableSave` (`schema` = `DURABLE_SCHEMA`, `"storylets/durable@1"`, `content`, `values`, `spent`), values keyed by property address and spends by card gameId. `Engine::loadDurable(memory)` writes a memory into the next run's engine and returns its `LoadReport`; `OpenFlowOptions::durable` opens a flow with its pocket in, the report through `onRestoreReport`. What no longer fits the build is reported (an address no longer declared durable on that side, a value its declaration no longer takes, a card that is gone), and `durable` with `restore`, another project's state and an unknown schema are refused before anything changes. `serializeDurable` / `deserializeDurable` in `Storylets/Save.h` are the string pair; a value the half carries that no property can hold (a null, an object, an array of anything but strings) is kept in `DurableSave::unreadable` and reported, retyped or dropped, never written, and a missing or non-string schema or project is quoted as JS prints it (`unsupported durable schema: undefined`). Blueprint carries a half as JSON text: **`SaveDurableToJson`** on `UStoryletEngine` and on `UStoryletFlow`, **`LoadDurableFromJson(Json, OutReportJson)`** and **`OpenFlowWithDurableJson(Id, Json, OutReportJson)`** and its seeded twin **`OpenFlowWithDurableJsonSeeded(Id, Json, Seed, OutReportJson)`** on `UStoryletEngine`; a refusal logs and returns false or null.

### Changed

- **`Engine::markTaken`, `Flow::snapshot` and `Flow::restore` are internal** (private, reached by the engine and its flows as friends). Carry spends across a run with `saveDurable` and `loadDurable`, and resume a flow with `openFlow`'s `restore`.
- **Kernel `k492cf234`**: a listener's error is no longer reported as a read-only refusal (a game's own hook that throws now reaches you as its own exception), every listener registered when a write starts hears it once, and fewer allocations on the hot path. A game module that includes Patterplay too needs it on `k492cf234` as well, or the kernel check stops the build.

## [0.10.0] - 2026-10-06

### Added

- **`UStoryletEngine::OnReplacedFlow`**, a BlueprintAssignable delegate fired (flow id, dealt cards) when an open replaces a flow that still held cards, the core's `onReplacedFlow`. **`OpenFlowSeeded(Id, Seed)`** opens a flow on its own PRNG seed. **`OpenFlowFromJson`** gains an `OutReportJson` out-param, the restore's LoadReport. **`ApplyLiveBundleWithReport`**, **`UStoryletSave::LoadStateFromJsonWithReport`** and a four-argument **`FStoryletLiveLink::ApplyLiveBundle`** hand back the load's report as JSON, and the core's `loadState` / `deserializeState` take an optional `onReport`. **`PeekAll`** is the uncapped peek.
- `subscribeTrace` on the core engine and flow takes an optional `identity`: the same identity subscribed twice is registered once (ruling F).

### Changed

- **A peek consumes no random draws** (ruling A). **A play is all-or-nothing** (ruling B): every target is checked before any write lands, a refusal the landing meets puts back what had landed, and a `writable: false` bag property is refused as `'<name>' is read-only` before anything moves. **A taken shared card is evicted** from another flow's hand as `taken` (ruling C), and **a seated card whose deck is now in another box as `vanished`** (ruling D). **Integer-like flow ids and hand gameIds come first**, ascending, in a save's flows, the order a load reopens them, the registry section, the dealt slice and the board (ruling E). **A NaN priority is not dealt** (ruling G). A value binding a tag group becomes text as JS `String()` makes it. `hotSwap`'s wrong-project refusal reads `hotSwap: the bundle is for project "<new>", this engine runs "<old>"`.
- `Peek` with a `MaxCards` below one returns nothing, as everywhere else; `PeekAll` replaces the old `-1` default. Const reads (`Board`, `BoardForBox`, `ListBoxes`, `ListProperties`, `Log`, `GetRunLog`, `GetFlow`, `Flows`, `GetBoundWorld`, `SaveFlowToJson`, `PreviewFlowRestoreJson`) are BlueprintPure.
- Every verb on a closed flow logs `flow "<id>" is closed`, the core's refusal, and no engine error escapes a Blueprint call.

### Fixed

- A negative log cap empties the engine's run log, as it does a flow's. A deck that says `shared: false` no longer costs every deal the shared-claim walks. A saved PRNG state is read through `ToUint32`. A host @world resolver that throws while binding a `boundBy` group or filling a hole is the "not declared" diagnostic rather than an escaping exception. The eviction pass no longer reads a board vector a re-entrant trace handler can replace.
- The editor's Runtime State panel reads each flow's board once per poll instead of once per hand per paint.

## [0.9.1] - 2026-10-02

### Changed

- **The bundle inspector counts hands on the map**, where it said "sites", in line with the editor.

## [0.9.0] - 2026-10-02

### Added

- **The project map** (design/project-map-contract.md). A bundle may carry one zone group above the boxes, `Bundle::map` (a `ProjectMap`: the `group`, always, and inert `geometry` with zones, pictures and sites keyed by box, only when the build asked for it), and a box opts in with `Box::usesMap`. An opted-in box sees the map's group name beside its own groups' names, in peek criteria, `boundBy`, and `count_played_in` / `turns_since_played_in`; its hands bind zones and its cards are tagged with them by id, as with any group. Each zone is ONE value bag, so a zone property written by one box's outcome is the value every opted-in box reads through `@hand`; the `shared` flag still decides per flow against one for the engine. A zone's address is `value.<zone>.<name>` whichever boxes use it, and the box-qualified form is refused naming that address (`"value.box/quay.danger": "quay" is a zone of the project map, which belongs to no box; write "value.quay.danger"`). A hand still deals only from its own box's decks, and play history stays the asking box's own: a play of another box's card at the same zone does not count. `GroupsOfBox(bundle, box)` and `AllTagGroups(bundle)` in `Storylets/Bundle.h` answer which groups a box sees and which groups own value bags.
- **The engine refuses, at construction, a bundle it cannot read faithfully**, throwing one `StoryletError` that starts `bundle refused: ` and names every problem: a box not on the map that names the map's group (card tags, template bindings or chooses, a hand's chosen tags, a rule's bindings), a box on the map in a bundle with no map, a box on the map with its own group of the map's name, a zone sharing a tag name with any box tag, and a map group called `place`. `UStoryletEngine::Create` returns null and logs it, as it does any refused construction.
- **`describeBundle` reports the map**: `BundleDescription::map` (the group, its zones, the opted-in boxes, and the geometry counted, sites per box), `BoxSummary::usesMap`, each zone's declarations once as a tag scope with a group and no box, the project group counted once in `totals.tagGroups`, and a movable hole on a zone reported rather than skipped. The UE description carries it as `bHasMap` and `Map` (`FStoryletMapSummary`, with `FStoryletMapSites` per box) and `FStoryletBoxSummary::bUsesMap`; the bundle's Details panel shows a "Project map" section when there is one.

### Changed

- **The bundle schema is `storylets/bundle@1`**, and this runtime reads `@0` and `@1` and refuses any other, by name, at construction and as an asset (`UStoryletBundle` now accepts either). A bundle with no schema tag is refused rather than read as the current one.
- **`Bundle::maps` is gone**, replaced by `Bundle::map`; `BundleMap` with it, and `MapSummary` and `FStoryletMapSummary` have the new shape. Nothing in the engine read the old block.

### Fixed

- **A save no longer depends on the road taken to it** (2026-10-01). A standalone engine's `saveGame()` wrote its `registry` section in the order the keys were registered, and a flow replaced in place (`openFlow` on an open id, with or without `restore`) re-registered its keys last, while a load rebuilds them in `flows()` order. So the same run saved different bytes, and a save loaded and saved again was not equal to itself. The section is now written in that canonical order: the engine-wide keys, then each flow's in `flows()` order, then anything still waiting. A save written in the old order loads exactly as before. Corpus version 11.

## [0.8.2] - 2026-09-27

### Changed

- Version bump only, to keep the four Storylet Engine runtimes in lockstep. The change in this release is the JS runtime's: from npm it now shares your game's registry, as a peer dependency, instead of carrying its own copy. Nothing in this runtime changed.

## [0.8.1] - 2026-09-27

### Changed

- Version bump only, to keep the four Storylet Engine runtimes in lockstep. The change in this release is the JS runtime's: it accepts any `@wildwinter/scoperegistry` from 0.7.0 up to 1.0, so a game running Patter as well no longer ends up with two copies of the registry. Nothing in this runtime changed.

## [0.8.0] - 2026-09-24

### Added

- **A registry option: one `ScopeRegistry` per game** (patterkit design/one-registry-handover.md, 2026-09-24). `EngineOptions::registry` takes the game's registry as a `std::shared_ptr<storylets::ScopeRegistry>`, shared with any other engine the game runs; `UStoryletEngine::CreateWithRegistry(Bundle, Registry, Seed, bRetainLog, World)` is the same for the UE wrapper, C++ only, because a std object shared by pointer crosses no Blueprint pin. Without one, the engine makes its own registry and acts as its own game, so a single-engine game needs no change. `Engine::registry()`, `Engine::ownsRegistry()` and `UStoryletEngine::GetRegistry()` say which registry an engine is using, and `saveRegistry(registry)` / `loadRegistry(registry, json)` in `Storylets/Save.h` are the registry's text door, for the game's half of a combined save.
- **Other engines' scopes, with no setting.** A card can name another engine's game-wide scope from the family's shared list (`@patter.visits` in a condition, `@patter.gold` in an outcome's changes). The compiler lets it through unchecked and records the tokens a bundle names in `externalScopes`, which the bundle reader now reads (`Bundle::externalScopes`). An outcome change targeting another registered scope writes it through the game's registry, as a story write under that engine's rules (a property it declares read-only is refused with a `StoryletError`), and shows on the trace as a `Write` to `patter.gold`; Content that names a scope no engine on the registry registered cannot run, so `openFlow` (and a load's rebuild) and `loadGame` refuse it before anything changes, checking the bundle's `externalScopes` in order and throwing a `StoryletError` on the first missing one: `this content names @patter, which no engine on this registry registered: give every engine the game's one registry` (the same message on every runtime). `loadGame` checks right after the project check, so a refused load leaves every flow as it was. The UE wrapper reports it the way it reports any refused open or load: `OpenFlow` returns null and `UStoryletSave::LoadStateFromJson` returns false, each logging the message as an error. A write can still meet an unregistered scope when another engine takes its scope away mid-game, and fails naming it (`@patter.gold cannot be written: no engine on this registry registered @patter`); a token the bundle does not list is still a bad change target.
- **`Engine::hotSwap(bundle, change)`**, live bundle refresh on the core, returning the replacement and its load report (`Engine::HotSwapResult`). The replacement is built from a copy of the options this engine was built with (seed, log, `world`, `onReplacedFlow`), which the optional `change` callback (`std::function<void(EngineOptions&)>`) edits first, so only what it changes differs, as the JS `hotSwap(bundle, opts)` merges `opts` over them: `engine.hotSwap(bundle, [](storylets::EngineOptions& o) { o.log = true; })` keeps the seed and the `@world` binding. It always lands on this engine's registry (a `registry` the callback sets is ignored). Standalone it is a save and a load into a new engine, and this one is left untouched. On the game's registry this engine carries its own values (`story` and every `storylets/` key, registered or waiting) into the snapshot, steps out of the registry, and the replacement loads them the way a standalone save loads, so the report covers the properties the edit dropped, defaulted, or retyped, and a dropped property is really dropped rather than left in the registry. Values the game loaded that were still waiting for a flow of this engine carry across as they were, nothing belonging to another engine is touched, and this engine is spent afterwards (its flows closed; destroying it removes nothing of the replacement's). A save for another project is refused before anything moves; a rebuild that fails for any other reason puts this engine and the registry back exactly as they were.

### Changed

- **Every property bag lives in the registry.** The shared `@story` registers under `story`, and every other bag that declares something under a key starting `storylets/`: `storylets/<kind>/<id>` for a shared box, deck, hand, or value bag, and `storylets/flow/<flow>/story` or `storylets/flow/<flow>/<kind>/<id>` for a flow's own, keyed by internal id with `%` and `/` escaped. A bag that declares nothing is not registered. Everything carries the owner label `Storylet Engine`. The five tokens a card reads stay the flow's merged views over its bags; every other scope in the registry reaches the evaluation context too, quality ladders included, and `getProperty` / `setProperty` on the engine and on a flow take another engine's game-wide path (`patter.gold`). A token another engine already holds is refused as the engine is built, naming the holder, and the registry is left as it was.
- **The save is `storylets/save@2`.** The envelope holds what is not a property: boards, clocks, cooldowns, PRNGs, play logs, and spent cards. An engine on its own registry also carries that registry's values under `registry`, so one call is still the whole run, and the load report still walks them. An engine on the game's registry leaves them to the game, which saves the registry once, beside the envelope, and loads it before or after the engine: each flow's bags wait in the registry for the flow that claims them. `storylets/save@1` envelopes still load, on the core, through `loadState` / `deserializeState`, and through `UStoryletSave`, their values moving into the registry, into the game's without disturbing what it already loaded. `saveFlow` still carries the parked flow's properties. `FlowSave::props` and `SharedSave::props` are `std::optional` now, and `SaveEnvelope` has an optional `registry`.
- **A self-backed `@world` is saved.** With no resolver bound, `@world` is a property the engine's own registry stores, so a save and load keeps it where it used to fall back to its defaults. A bound `UStoryletWorld` (or `WorldResolver`) is still the game's, registered as a foreign scope and never saved by the engine. On the game's registry and with no world bound, the engine registers nothing for `@world`: it is the game's to register.
- **`reset()` reseeds in place.** The shared bags keep their identity, so the registry never sees them come and go; each flow's bags leave the registry as the flow closes; and values loaded for this engine's bags and not yet claimed are dropped, where another engine's stay. A fresh `openFlow` drops any values waiting for that flow's name, while a load's flows claim them.
- **An engine that goes away takes its bags with it**: the destructor closes every flow and removes what the engine registered, so a game can build a new engine on the same registry.
- **`ApplyLiveBundle` is the core's `hotSwap`**, so it works on the game's registry as on the engine's own: the new core carries the run across, a property the edit dropped leaves the registry, a new one takes its default, another engine's values are never touched, and a refused or failed swap leaves the engine and the registry as they were.
- **`ScopeRegistry` is the shared one, vendored from expr, and brought up to `@wildwinter/scoperegistry` 0.7** (2026-09-24). The hand-ported `Storylets/ScopeRegistry.h` is gone; include `Storylets/Expr/ScopeRegistry.h`, which Patterplay vendors too and which the registry corpus (`packages/conformance/registry-corpus.json`) now pins on this port, run by the TestHost. The calls it already had keep their forms and their behaviour, `defineForeign(token, resolver, &decls, scopeWritable)` and `set(scope, name, value, host)` included. What is new: `mountOwned` and `defineOwned` take an owner label, and `defineOwned` takes `OwnedScopeOptions` (a path prefix, which defaults to `<token>.`, a name normalisation, and an owner) or a path prefix alone; `defineForeign` takes `ForeignScopeOptions` (writable, normalise, and owner), and a foreign scope's normalisation now applies to its declarations, reads, writes, and ladders, where the old port always lower-cased; `remove(token, keep)` unregisters a scope, parking an owned scope's values for the next registration of the key when `keep` is set; `load(blob, keepParked)` parks the sections for keys nobody has registered yet, hands them over on registration, and keeps them in the next `save()`, where the old port dropped them; `discardParked(prefix)` drops what nobody claimed; `revision()` moves on each registration and removal; `toEvalContext(host, aliases)` points an expression token at a registered key for one context, ladders included; a clash names the owner that got there first; and `listProperties()` rows carry `owner`, `path`, and `stages`, which the old port's rows left out. The spec reader is a template over the JSON node, so it reads a `JsonValue` as before and reads `stages` now too.

- **One kernel type, shared with Patterplay** (2026-09-24). The expression and state kernel vendored as `Storylets/Expr/` (the evaluator, the AST, `OrderedMap`, `PropertyBag`, the state logger core, `ScopeRegistry`) is now `wildwinter::expr`, byte-identical to Patterplay's copy, and a game module that includes both plugins compiles it once. So a C++ game running both makes ONE registry and hands the same `std::shared_ptr` to `UStoryletEngine::CreateWithRegistry` and to `UPatterEngine::CreateWithRegistry`; until now the two plugins' registries were two types. Game code does not change: `storylets::StoryletValue`, `storylets::StoryletKind`, `storylets::ScopeRegistry`, `storylets::PropertyBag` and every other kernel name still resolve, as aliases of the kernel's (`ExprValue`, `ExprKind`, and the rest), declared in `Storylets/StoryletValue.h` and `Storylets/Kernel.h`. **Both plugins must carry the same kernel**: their headers are compiled into your game module, and a game module that includes both built from different kernels stops at a compile error saying so, so update the older plugin; the two products release a kernel change together. **Errors**: the kernel throws its own `wildwinter::expr::ExprError` and `RegistryError`; the engine catches them where it calls the kernel and rethrows its own, as it threw before (an `ExprError` as `storylets::EvalError`, a `RegistryError` as `storylets::StoryletError`, same message), so a `catch (const storylets::StoryletError&)` still catches everything the engine raises and no kernel exception leaves the plugin. A game calling the registry itself sees `RegistryError`. A module that makes a registry includes `Storylets/Kernel.h` and sets `bEnableExceptions = true` in its Build.cs, as the kernel throws; one that only passes a registry along through `StoryletEngine.h` does not. A game that forward-declared `storylets::ScopeRegistry` itself now includes `Storylets/StoryletValue.h` instead, since it is an alias.

### Removed

- **The owned-state fragment** (`saveFragment`, `loadFragment`, `OwnedStateFragment`, `SAVE_FRAGMENT_VERSION`), deprecated in the TypeScript package and not ported: versioning belongs to the save that embeds `save()`. Nothing in this plugin called it. `qualityLadders()` is private now; `toEvalContext` is how a host gets the ladders.

### Fixed

- **`UStoryletEngine::GetFlow` answers with every flow a load restored.** It looked only among the wrappers `OpenFlow` had handed out, so after `UStoryletSave::LoadStateFromJson` into an engine that never opened the flow (a fresh engine, the usual way to load a game) it answered null, and `Flows()` left the flow out. The example on the Unreal page did exactly that. It now wraps a restored flow the first time it is asked for, as the JS `getFlow` answers. With it, a wrapper whose flow was replaced or closed stays closed: a load re-bound every wrapper by name and brought the old one back to life on the restored flow, where `GetFlow` could then hand it out instead of the live one.
- **`writable: false` on a `@story` (or other owned) property is enforced.** `storylets::PropertyDecl` declared its own `writable`, which hid the kernel's `ScopeDeclaration::writable`: the bundle reader filled the copy and the property bag read the other, so a story write to a read-only property went through. The story's write is now refused with a `StoryletError` (`'gold' is read-only`), as in JS and C#, and the game's own `SetProperty` still lands, since the flag is the story's promise, not a lock on the game. `@world` was not affected: the engine checks its declarations itself.

## [0.7.0] - 2026-09-14

### Added

- **A card with no outcomes is played with none** (2026-09-14). A masthead, a notice, a codex entry: a card whose play means "shown" has nothing to choose between, and until now it could not be played at all. `Flow::play(cardId, "", from)` on a card whose `outcomes` is empty now does everything a play does except the writes: it appends a `PlayRecord` whose `outcome` is "", so the play log and the history functions count it, advances the box's turn by the usual rule (nothing in a timed box, `settings.playAdvancesTurns` otherwise, an explicit `PlayOptions::advanceTurns` still honoured), applies the redraw policy (a cooldown, `never` spent, a shared one-shot marked taken), evicts the card from its hand, and emits the `Play` trace event with an empty `outcome`. There is no gate to check and nothing is written. "" is the spelling because it is the one every runtime can express, a Blueprint pin included: `UStoryletFlow::Play` and `PlayAdvancing` take an empty `OutcomeGameId` for it, and the log line reads `play <card>`. Two refusals, both before anything mutates: "" on a card that HAS outcomes (`card "<gameId>" has outcomes (<o1>, <o2>); name the one played`), and a named outcome on a card with none, refused as it always was. The Board demo draws one plain **Done** button where an open card's outcome buttons would be when it has none, and the Hamlet demo plays a scene whose card declares no outcome with "". Parity with the JS runtime, corpus-pinned (corpus version 9).

## [0.6.0] - 2026-09-13

### Added

- **An outcome carries fields, declared by its box** (2026-09-13). A box already declares the card template every card in it fills in; it may now declare an outcome template beside it, `outcomeFields`, and an outcome may fill that in with `fields`. The engine never reads either: `Outcome::fields` is parsed as a card's fields are, `Box::outcomeFields` as the card template is, and `OutcomeView::fields` hands the values to the game with the outcome exactly as the bundle wrote them, the way a title is handed over. Blueprint reads them as `FStoryletOutcomeView::Fields`, the same `FStoryletFieldEntry` rows `FStoryletDealtCard::Fields` already carries. A box that declares no outcome template, and an outcome that fills nothing in, read as empty, so a bundle written before this is unchanged. Parity with the JS runtime, corpus-pinned (corpus version 8). What it is for: the line a phone shows the moment a press lands, without spending a card on it.

## [0.5.0] - 2026-09-06

### Added

- **Hand positions carried in a bundle's `maps` block** (2026-09-05). `BundleMap::sites` is a list of `MapSite` (a hand gameId and a point), parsed and handed over like the zones and the pictures beside it, and reported as `MapSummary::sites` (design/engine-server.md 4.3). Still INERT PAYLOAD: nothing in the engine reads any of it. The asset Inspector gains the **Maps (carried, not read)** section the other three inspectors already had, counting zones, pictures and sites, and `FStoryletBundleDescription` gains `Maps` so Blueprint can read the same. No corpus change: a position is not a behaviour.

- **`durable` carried on declarations, decks and cards** (2026-09-05). The durability axis (design/engine-server.md 4.2): `durable` says whether a value, or a `redraw: "never"` spend, survives the end of a RUN, where `shared` says whose it is within one. INERT in the engine, which partitions by `shared` alone and never reads the flag; a server lifts and restores durable values across a run boundary through `GetProperty` / `SetProperty`, and durable spends through `OpenFlow(Id, Restore)` and `MarkTaken`. The bundle parser carries it, `DescribeBundle` marks a durable declaration on `FStoryletPropertySummary::bDurable` and counts a box's durable cards on `FStoryletBoxSummary::DurableCards`, and the asset Details panel shows "(durable)" on the property row and "durable cards N" on the box's counts line. No corpus change: nothing about play is different.

- **A box that counts in time: `turn: { seconds: N }`** (2026-09-05). A box may declare that its turns are TIME rather than plays, and `Box::turnSeconds` carries the unit. In such a box `play` advances the clock by 0 by default instead of `settings.playAdvancesTurns`; a call that sets `PlayOptions::advanceTurns` still gets what it asked for, and `advanceTurns` is unchanged, because the host is what ticks a timed box. `redraw: N` on its cards then reads as N x `seconds`, which the tools say and the engine does not act on. `DescribeBundle` reports it as `BoxSummary::turnSeconds`, Blueprint reads it as `FStoryletBoxSummary::TurnSeconds` (0 on an untimed box), and the bundle's Details view shows `turn = 60s` on the box's counts line. Parity with the JS runtime, corpus-pinned (corpus version 5).

- **A hole filled from a property: the hand that moves** (2026-09-05). A hand's `chosen` value (or a standalone hand's rule binding) may be a property reference (`"@hand.zone"`, `"@story.where"`, `"@world.place"`) rather than a tag id; the engine resolves it at ask time and binds the hole to the tag it names, so moving a hand is `SetProperty` and the next deal follows. Parity with the JS runtime, corpus-pinned. A value naming no tag leaves the hole unbound (a wildcard) with a diagnostic, never a silently empty hand. `describeBundle` reports the holes as `HandSummary::movable`, surfaced to Blueprint as `FStoryletHandSummary::Movable` and shown on the hand's own line in the bundle details panel. No new verb, so no new Blueprint node.

- **`saveFlow(id)` and `openFlow(id, { .restore })` on the C++ core, `SaveFlowToJson` / `OpenFlowFromJson` / `PreviewFlowRestoreJson` on `UStoryletEngine`** (2026-09-05): park one flow and open it as it was. Parity with the JS runtime's `saveFlow` / `openFlow(restore)`, corpus-pinned. Closing a parked flow releases its shared claims; on the way back, a shared card the world has since given out is dropped as `claimed-elsewhere` rather than double-claimed. Blueprint takes the blob as JSON, as `UStoryletSave` does the envelope: no `FlowSave` struct crosses a pin.

- **`previewLoad(envelope)` and a `LoadReport` returned by `loadGame` on the core; `UStoryletSave::PreviewLoadFromJson` for Blueprint.** What a save load would drop, default or reset, and whether its build is this one - answered before the load as well as by it. The report crosses a pin as JSON (`storylets::reportToJson`, in the pure core, so the clang TestHost exercises it).

### Changed

- **A tag two boxes both name is addressed by its box: `value.<boxGameId>/<tagGameId>.<name>`** (2026-09-06; design/engine-server.md 4.4). The one hole the change above left. Box, deck, hand and card gameIds are unique across a bundle, so their owner segment names exactly one thing; a TAG's is unique only within its group, and a group's only within its box, so a harbour box and a cellar box may each have a `docks`, and `value.docks.danger` then named two stores. It resolved to the first in bundle order, silently, which is the bug this removes. The qualified form carries the box, with the slash INSIDE the owner segment so an address still splits into three on the dot, and it is accepted whether or not it is needed. The short form resolves while exactly one tag in the bundle carries that gameId and is REFUSED when more do, through the channel an unknown owner segment already uses, naming every candidate: `"value.docks.danger" names a tag in 2 boxes; write "value.harbour/docks.danger" or "value.cellar/docks.danger"`. What the engine PRINTS - `listProperties()`, a `BagMount`'s label, the `write` event's `path`, the state logger's snapshot and a `LoadReport`'s paths - is qualified ONLY for a repeated gameId, so a project whose tag names happen to be unique sees no change at all. The value scope's internal-id form is therefore on the same timetable as the other three now rather than exempt from it, refused after the next lockstep release, and its diagnostic names the qualified address wherever that is the one that works. Parity with the JS runtime, corpus-pinned (corpus version 7).

- **Identity on the trace, and a property address, take the owner's gameId** (2026-09-06). Design change 4.4 (design/engine-server.md). Every id a trace event carries is now the gameId the rest of the API already spoke: `TraceEvent::hand` on an evict, `TraceEvent::card` on an evict and on a play, and every `TraceCard::id` on a deal or a peek were the engine's own internal ids until now, so each consumer outside the engine mapped one vocabulary to the other itself. Property addresses move with them, which is why the two are one change: `box.<boxGameId>.`, `deck.<deckGameId>.`, `hand.<handGameId>.` and `value.<tagGameId>.` are what `getProperty` and `setProperty` take, what `listProperties()` prints, what a `write` event's `path` reports (a routed `@hand` write included), what a `BagMount` is labelled with, and what a `LoadReport`'s dropped, defaulted and retyped property paths carry; `story.` and `world.` are unchanged, and an owner this build no longer has keeps the id its save arrived with, because there is no gameId left to give it. The internal-id form still resolves for this release and SAYS SO, raising a `diagnostic` whose `where` is "property address" and whose message names the address to move to, and it IS REFUSED AFTER THE NEXT LOCKSTEP RELEASE; one spelling needed a second pass before it could go on that timetable, a tag gameId being unique only within its group, so `value.docks` named the first such tag in bundle order; the entry below settles that. Saves are unaffected: an envelope keys its property bags, cooldowns, board and turns by internal id and stays that way, because a save has to survive a rename. The state logger's `snapshotState` now reads the BAGS rather than the envelope for the same reason, so its snapshot and the live logger's lines stay in one path space. Parity with the JS runtime, corpus-pinned at corpus version 6.

- **Read-only `@world` properties honour the game's own writes** (2026-09-05). `writable: false` on a `@world` declaration is the STORY's promise not to write that value, so it binds an outcome and nobody else: `Engine::setProperty` and `Flow::setProperty` pass the kernel's host flag (in every scope, not just `@world`) and are never refused, while an outcome is still refused against the engine's read-only table before the write reaches a bag or a bound resolver. `ScopeRegistry::set` takes the same `host` argument, and a `world.*` examiner row reports `writable = false` whether or not the game has just written it. `UStoryletWorld`'s own split is untouched: its Set* calls were never bound by either rule. Parity with the JS runtime.

- **A load now prunes what it reports**: a property the build no longer declares, a cooldown or spent entry for a deleted card, and a saved value that no longer fits its declaration (a struck-out enum value, an edited quality ladder) are dropped rather than carried, and named in the report.

## [0.4.1] - 2026-09-04

### Changed

- **Lockstep with the Godot addon's 0.4.1**, which could not open a project. No change of its own: one version number means one runtime behaviour across all four.

## [0.4.0] - 2026-09-04

### Added

- **`UStoryletWorld`, the game's `@world` container, bound at `UStoryletEngine::Create(Bundle, Seed, bRetainLog, World)`**: Blueprint-callable typed `Set*`/`Get*`, `Names`, an `OnChanged` event (host writes and story writes told apart), and `SetReadOnly` for the GAME's policy (a story write to such a name is refused with `@world.x is the game's alone`, surfacing as `Play` returning false). The engine reads and writes `@world` through it, so the game, the story and anything else bound to the same object (Patterplay's host scope, in the Hamlet demo) share one set of values. `GetBoundWorld()` returns it; the binding survives `ApplyLiveBundle`. Without one the engine self-backs `@world` exactly as before. The last of the four runtimes to gain a host binding; `StoryletEngine.World` is the automation case.
- **A load restores a bound container directly**: `UStoryletSave::LoadStateFromJson` hands the file's `@world` values to the bound `UStoryletWorld` as the host (its read-only policy binds the story, not a load); a self-backed engine is written through `setProperty` as before. Saves already carried the values, read through whichever backing the engine has.

- **Read-only `@world` refused at runtime**: an outcome writing a `writable: false` property throws `'@world.x' is read-only`; the loader now reads the flag. Parity with the JS runtime and with Patterplay, corpus-pinned.

- **`EngineOptions::onReplacedFlow`** (`std::function<void(const std::string&, int)>`): fired when `openFlow` replaces a flow that still held dealt cards, naming the flow and the count. Parity with the JS runtime's `onReplacedFlow`, added the same day, and for the same reason: a host calling `openFlow` instead of `getFlow` after `loadGame` silently discards the restored hand. Zero cost when unset.

## [0.3.0] - 2026-09-02

### Changed

- **BREAKING: the C++ core's `storylets::PropertyView` is gone; `listProperties()` returns `storylets::PropertyRow`.** It was the shared row plus a `path`, and `path` is on the shared row now. The Blueprint-facing `FStoryletPropertyView` is unchanged.
- **A property bag composes its rows' addresses.** Each bag is built knowing the path it answers to (`story.`, `box.<id>.`, `deck.<id>.`, `hand.<id>.`, `value.<id>.`, `world.`), so a row arrives addressed instead of having a prefix pasted onto it by each caller. **The addresses are unchanged** - this is where they are composed, not what they are.

### Fixed

- **A quality row carries its ladder.** `stages` was on the examiner row so an editor could offer the stages instead of a free-text box, and the shared code that builds rows never filled it in - on this runtime and two others. Every quality row came out without one.

- **`@world` rows report `writable`.** They are built by hand rather than by a bag (a host resolver backs them) and were pushed through a cast that hid the missing field, which the row type has always required. They now say whether the resolver can be written at all - the shared registry's own rule for a foreign scope.

## [0.2.0] - 2026-09-01

### Changed

- **BREAKING: a bare non-boolean condition now passes when it is non-empty.** A condition that resolves to a string or a flag list previously always FAILED; it now passes when the string is non-empty or the list has members, which is what Patterplay has always done and what JavaScript coerces.

  This is a behaviour change to existing content: a card gated on a bare `@story.title` was unreachable and now is not. Booleans and numbers are unaffected.

  The two engines share a property registry, so the same value read from the same registry answered a condition differently depending on which engine asked. That was drift from writing them at different times rather than a decision, and this is the side that was wrong.

- **Flags compare as a SET.** `==` and `!=` on a flags value now ignore order. They are compared as multisets, so a duplicated flag still counts. The stored order was an artefact of the order somebody happened to add things in, and `set_flags` sorting its result only held while every producer sorted, which a declared default or a host-supplied list does not. `set_flags` still sorts, now purely so a save is byte-reproducible.

### Fixed

- **Numbers render the way JavaScript's `String(n)` renders them.** This is described as the cross-runtime number-rendering contract and it did not hold. The C++ runtime was already correct here, and is what the shared implementation now carries for every runtime.
- **A bundle that did not compile now says so in the Inspector, whatever the reason.** The details view tested `LoadError` alone, so an asset that never parsed and carried an empty one fell through to a default-constructed description and showed BLANK fields rather than a fault. Patterplay's equivalent already distinguished the two.

### Changed

- `StoryletValue`, `StoryletKind`, `Mulberry32`, the AST node and the evaluator moved to `Public/Storylets/Expr/`, generated from a single shared source also used by Patterplay. Types, namespace and members are unchanged.
- `Mulberry32` takes a `double` seed rather than an `int64_t`, matching the JS API, so the coercion happens once rather than at every call site.


## [0.1.0] - 2026-08-30

### Added

- Shared scarcity (design/shared-scarcity.md): `shared` on a `Deck` and a `Card` plus `sharedCopies`, so a pile (or one card) is scarce across flows. Claims count every live flow's board; a shared `redraw: never` is spent for everyone on the first play; a finite `redraw` stays personal. Two new trace verdicts, `ClaimedElsewhere` and `Taken`.
- `UStoryletEngine::GetRunLog()` / `ClearRunLog()` and `storylets::Engine::log()`: the RUN's log, every flow's events in one order, each `FStoryletLogEntry` carrying the `Flow` it happened in. The Runtime State panel draws it under the engine's name, above the per-flow sections.
- The save's shared half is now `{ props, spent }`, carrying what a shared one-shot took out of the world.
- Flows (design/flows.md): the plugin is now `UStoryletEngine` (the bundle, the shared state, `@world`, and `OpenFlow` / `GetFlow` / `Flows` / `CloseFlow` / `Reset`) plus `UStoryletFlow` (one playthrough: the play verbs, the merged property view, the log, `Close` / `IsClosed` / `GetFlowId`), both Blueprint-callable and both named after Patterplay's `UPatterEngine` / `UPatterFlow` so a project running both engines reads the same. This REPLACES the `UStoryletSession` of the entries below, which was engine and single flow in one object. Flow wrappers the game holds re-bind by name across a save load or a live bundle push, so a Blueprint variable pointing at a flow survives both.
- `UStoryletSave` (`SaveStateToJson` / `LoadStateFromJson`, Blueprint function library, the shape of Patterplay's `UPatterSave`): the `.storyletsave` string boundary moved off the session object. The file is `storylets/savefile@1` - the engine's envelope, every live flow inside it, and the current `@world` values beside it.
- `Storylets/Save.h`: the save/restore code is now pure std C++ in the core, with the UE layer a thin FString shim over it, so the clang TestHost exercises a real round trip (it could not reach the FString version).
- Live Link went to protocol **v2** (design/live-link.md): a client now attaches to the **ENGINE**, not to one flow. `hello` carries `flows`, new `flowOpen` / `flowClose` frames announce participants joining and leaving, and every `trace` and `board` frame names its `flow`. The client discovers flows itself by diffing the engine's list before each forwarded event, so a multi-participant run needs nothing extra from the host. The editor's Board follows one flow at a time and remembers the last board per flow. Held to the shared fixture in `packages/conformance/live-link/`, which now scripts a second participant opening, playing and closing.
- Live Link (design/live-link.md): `FStoryletLiveLink` (Create / Attach / Detach / SetBuild / Close, `OnBundle` on the game thread, the static `ApplyLiveBundle(Engine, Data, Error)` helper), the std-only `storylets::LiveLinkClient` and frame builders in `Storylets/LiveLink.h` it rides on, `UStoryletFlow::SubscribeTrace` / `UnsubscribeTrace` (C++ only, held at the wrapper so it survives a swap), `UStoryletEngine:: ApplyLiveBundle` (in place; Blueprint-callable) and `UStoryletBundle::GetBuildId`. The WebSockets dependency is dropped in Shipping, where the link compiles to no-ops. The TestHost replays the shared fixture `packages/conformance/live-link/` byte for byte.
- The core's `deal`, `evict`, `play` and `turns` trace events now fire AFTER the state they report has landed (the reference's reorder, pinned by the Live Link fixture: a board read inside a trace handler shows the event's effect).
- The UE wrapper layer (stage 2): `UStoryletBundle` (UDataAsset holding the raw `.storyletsc` JSON verbatim, compiled behind a Pimpl in PostLoad, with `LoadError` readable on a broken asset and the BP-callable `LoadFromJsonString` side door), the session object since split into `UStoryletEngine` + `UStoryletFlow` above (deal / dealMany / dealAllHands / peek / board / outcomes / play / playAdvancing / advanceTurns / getTurn / listBoxes / listProperties, typed property accessors only across the Blueprint boundary; core exceptions caught here and surfaced as error strings/logs), the BP view structs (`StoryletTypes.h`), `FStoryletDebug` (the live-engine registry, no-ops in Shipping), and the one UE-JSON-meets-the-core bridge (`StoryletJsonBridge`).
- The `StoryletEngineEditor` module: the `.storyletsc` UFactory + FReimportHandler (a broken bundle still imports, error on the asset), and the "Storylet Engine Runtime State" nomad tab (Window > Tools) - per registered engine: Save State... / Load State... file dialogs and the shared properties, then per open flow the property examiner with type-aware editors (toggle / number / text / enum / flags) behind a search filter, per-row reset disabled at default, and read-only per-box turns (title-or-gameId, from ListBoxes) and board sections; ~4 Hz refresh with a signature rebuild gate and PIE attach/detach.
- `StoryletEngine.Smoke` (runtime module automation test): the UObject-boundary seams headless - JSON -> bundle -> engine -> flow -> deal -> outcomes -> play -> typed access -> save/load round trip -> foreign-blob rejection.
- The sample project (`../StoryletEngineDemo`): map-free, finds the plugin as a sibling via AdditionalPluginDirectories, loads the exported village example from `Demos/` and plays a storylet on BeginPlay.
- `Config/FilterPlugin.ini` (LICENSE / README / CHANGELOG ship in the packaged plugin).

### Added (stage 1)

- The pure C++ runtime core (`Source/StoryletEngineRuntime/Public/Storylets/`, std-only header-implemented C++17, no Unreal types), transliterated from the TS reference runtime: `StoryletValue` (+ the port's error types), `Mulberry32` (+ the contractual shuffle), the insertion-ordered map (JS Map semantics), the state kernel (`PropertyBag`, `ScopeRegistry`), the neutral `JsonValue` tree, expression AST + evaluator + storylets dialect + matched-constraint specificity, the compiled bundle model + loader + save envelope, and the full `Session` (deal / dealMany with the dealt slice, peek, play, outcomes, board, listBoxes, per-box turns, cooldowns, claims and copies, the home group, hand templates with holes and the composed @hand environment with write-back routing, ranking with stable sorts and seeded tie shuffles, save/load with the drifted-content contract, retained log + trace events, property rows and path-addressed get/set).
- The plugin scaffold: `StoryletEngine.uplugin` (Runtime module only for now; the Editor module joins in stage 2 with the Slate examiner and the `.storyletsc` factory), `StoryletEngineRuntime.Build.cs` and the minimal module pair.
- The clang TestHost (repo-side, `ports/unreal/TestHost/`, never ships): replays the whole conformance corpus (expressions, specificity, peek, scripted) through the C++ core with its own tiny JSON parser feeding the core's neutral `JsonValue`.
