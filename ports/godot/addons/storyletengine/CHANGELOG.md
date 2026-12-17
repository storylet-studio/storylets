# Changelog

All notable changes to Storylet Engine for Godot are documented here. The Storylet Engine runtimes (JS, Unity, Unreal, Godot) share their first two version numbers, which name the features, API, and formats they all have. The last number is each runtime's own fixes, so this runtime releases only when it has something new.

## [Unreleased]

## [1.1.3] - 2026-12-17

### Changed

- **The runtime's code is split into smaller files.** Nothing changes for your game, since the API, saves, and behaviour are the same. If you've changed a copy of the runtime yourself, the code you changed may now be in a different file. `docs/architecture.md` in the Storylets repository shows where each part lives.
- **The Live Link's example connects a method.** The usage example at the top of `live_link.gd` connected `bundle_pushed` to an inline lambda. A lambda kept connected can crash a .NET build of Godot as the game quits, so it now connects a method, as the website's example already did.

## [1.1.2] - 2026-11-29

### Fixed

- **The bundle's Inspector shows the new bundle after a Reimport.** When you reimported a bundle that was open in the Inspector, its summary (the hash, boxes, and counts) kept showing the old one until you restarted the editor, though the Json Text below it had changed. It now redraws as soon as the bundle reimports. Games and the bundle itself were never affected.

## [1.1.1] - 2026-11-21

### Fixed

- **A bound scope's unset names read their declared defaults.** A name your game hasn't set yet in a scope you bind through `host_scopes` (your `@world`, say) now reads the default the project declares for it, as it would with nothing bound, where it used to read as unset (false in a condition, a failed sum). A name your game has set reads your value, a story's write still lands in your store, and reading a default writes nothing to it. Patterplay reads a bound World the same way from 1.0.5, so when both engines share one `@world` they agree about every name.

## [1.1.0] - 2026-11-17

### Added

- **A hand can set its own slots to unbounded.** A hand made from a template could override the template's slot count with a number only; it now takes `"unbounded"` too, as a template and a hand's own rule already did, so one hand can hold everything its template would cap. Before, a bundle with a hand-level `"unbounded"` dealt that hand nothing in the JS, Godot and Unreal runtimes and was refused by Unity's loader. A bundle that uses it needs 1.1.0 or later.

## [1.0.3] - 2026-11-15

### Fixed

- **A C# game no longer crashes as it quits.** In Godot's .NET build, a game whose C# scripts gave the engine its own registry, ran it beside Patterplay on one registry, kept hold of the function `subscribe_trace` (the engine's or a flow's) or a bag's `subscribe` hands back, or made a state logger, played correctly but aborted on quit. Neither the engine nor the shared expression kernel keeps GDScript lambdas any more, which Godot 4.7 can't free safely once their script has gone (godotengine/godot#122532, fixed for Godot 4.8). A state logger also no longer keeps itself alive through the bags it watches.

## [1.0.2] - 2026-11-12

### Changed

- **Nothing new in this runtime.** 1.0.2 is the JS play helpers' release (they take app-shell 2.0), released in lockstep so every runtime keeps one version.

## [1.0.1] - 2026-11-10

### Changed

- **`+` on two strings is now an error at play**, as it already was at compile. Text built from pieces can't be translated, so put the value into the line's own text instead. It comes from expr 1.0.1, on every runtime.

## [1.0.0] - 2026-11-08

### Changed

- **Every 1.x plays the bundles and loads the saves you have today.** From 1.0.0 a patch fixes, a minor adds, and only a major may change behaviour your game relies on, with its notes saying what and why. Every 1.x reads `storylets/bundle@2`, `@1` and `@0` bundles. See [Versions and compatibility](https://storylets.dev/compatibility/#versions-and-compatibility).


## [0.17.0] - 2026-11-06

### Changed

- **The Live Link reconnects.** While the game has `StoryletLiveLink` on, a socket that closes or never opens is tried again after 1 s, doubling to at most 10 s, and back to 1 s once a hello goes. Each reconnect says hello again with the current build (as `set_build` last left it) and the open flows, then sends every open flow's board. It prints one line when an open link is lost and one when it is back, nothing per attempt, and nothing for a link that never opened. Frames queue only while the first socket connects; after a close, nothing queues until a socket is open again. The editor closes a game it replaced with another (close code 4000), and that link stays closed until the game calls `open()` again. `link_state()` reads `"connecting"` while it retries, so a refused first connect is `"connecting"` now, not `"closed"`. The same rule as the JS client and Patterplay's debug link.

## [0.16.0] - 2026-11-05

### Added

- **Which Storylet Engine this is.** `StoryletEngineVersion.CURRENT` is the runtime's version, as in its `plugin.cfg`, and `StoryletEngineVersion.in_range(version, min, max_exclusive)` says whether a version is at least `min` and below `max_exclusive`, by semantic-version order (a prerelease before its release, build metadata ignored, and anything that isn't a version out of range). A game, a tool or an extension that ships apart from the engine checks the Storylet Engine it's running on at start-up: `StoryletEngineVersion.in_range(StoryletEngineVersion.CURRENT, "0.15.0", "0.16.0")`. JS, Unity and Unreal have the same pair, as Patterplay's runtimes do. `npm run bump:play` writes the version. The conformance corpus is version 26, with the section `versions`.

## [0.15.0] - 2026-10-29

### Added

- **`"on_refit"`: the game hears what a refitting load put back.** A game that loads its own registry with `{"refit": true}` has a saved value that no longer fits its declaration (a stage, an enum value or a flag deleted since the save, or a value of another type) put back to its default. A new `"on_refit"` option to `StoryletEngine.create` takes a `Callable(misfits: Array)`, told this engine's share of those, each `{"scope", "name", "value"}` with what the save held, as the engine's bags claim them: as the engine is made, as a flow opens, and after `load_game`. Only this engine's keys (`story`, `storylets/...` and the host scopes it backs itself). Without one, a `push_warning` per value. Patterplay's `on_refit`, the same shape.
- **Property paths in Patter's form too.** `get_property` and `set_property`, on the engine and on a flow take a leading `@`, as Patter's do: `@story.gold` is `story.gold`, `@world.clock` is `world.clock`, and a bare `@gold` is the story's, as it is in an expression. The plain form is unchanged. Corpus 25 pins it in every runtime.
- **Any game scope, not only `@world`.** A project can declare its own scopes beside `@world` (`@player`, say), in Patter's shape: a token, a scope-level `writable`, and declarations, or none for an opaque scope that takes any name. The bundle carries them as `scopeRegistry`, and an engine on its own backs each one from its defaults, stores it, saves it and reseeds it on a reset, as it did `@world`. Every `@world` path works for any of them: `get_property` and `set_property` on `player.hp`, `list_properties` rows, the host-write check, and a story write refused on a read-only name, the scope's own `writable: false` included. `describe_bundle` lists each (`"scope": "host"`, the token as `"owner"`, `"opaque": true` for a scope with no declarations), and `StoryletBundle.host_scopes(bundle)`, `host_scope_spec` and `host_scope_decls` read them off any bundle. The conformance corpus (version 23) checks it in every runtime.
- **Set-up reports.** `"on_error"` hears how the engine was set up as `create` ends, as `{"flow": "", "kind": "setup", "node", "message"}`: a `"host_scopes"` token the bundle doesn't declare (naming the declared spelling when only the case differs, since a token is case-sensitive) and an option `create` doesn't take. Patterplay's report, word for word. Without an `"on_error"`, a `push_warning` says it, and a logging engine's run log carries it as a `"diagnostic"` with `"where": "setup"`.

- **The game hears of a condition that failed.** A new `"on_error"` option to `StoryletEngine.create` takes a `Callable(error: Dictionary)`, told of every card, deck, hand or outcome condition the engine could not evaluate (a host value of the wrong type, a division by zero) and counted as false, whether or not anything is tracing: `{"flow", "kind": "condition", "node", "source", "message"}`, Patterplay's `on_error` shape, with `node` such as `card <gameId>` or `outcome <card>/<outcome>`. Without one, a `push_warning` says it. It used to reach only a trace, so with tracing off a typo in a condition looked like a card that never came up.
- **Weights, In one hand and Across hands.** A card's `weight` (default 1) says how often it comes up beside cards of equal rank: priority, then specificity, still decide between ranks, and within a run of equal cards one of weight 2 is drawn ahead twice as often as one of weight 1. A run whose weights are all equal shuffles exactly as before. `inOneHand` (default 1) lets a card fill up to that many slots of one hand, a pickup or a piece of equipment, and a play takes one copy. `acrossHands` is `"one"` (the default: one hand of a flow at a time) or `"any"` (interchangeable filler), in place of `copies`, which a bundle from before it still uses; `sharedCopies` defaults to that limit.
- **Discard.** `StoryletFlow.discard(card_id, from)` takes a card out of a hand without playing it: no outcome, no play in the log, no move of the clock. It starts its Redraw from the current turn, as a play would, so the next deal doesn't hand it straight back, and a shared `"never"` card is spent for everyone. One copy leaves. It returns `""`, or the refusal, as `play` does, and the trace gains a `"discard"` event (`{"hand", "card", "turn"}`), which the state panel's log files with the plays.
- **The game's clock.** A box's `turn` may now come with no `seconds`: the game moves that box's clock on its own beat (a calendar), so a play advances nothing, as in a timed box. `describe_bundle` gives such a box an empty `"turn"`, and the bundle inspector says "turn moved by the game".

### Changed

- **The `"world"` option has gone: bind your game's scopes through `"host_scopes"`.** One Dictionary of token to resolver, `StoryletEngine.create(bundle, {"host_scopes": {"world": {"get": ..., "set": ...}}})`, binds `@world` and any other scope the bundle declares, named and shaped as Patterplay's option. A scope you leave out is backed by the engine as before. Passing `"world"` is reported (`the engine option "world" has gone: bind the scope as "host_scopes": {"world": ...}`) and binds nothing, and any other key `create` doesn't take is reported and ignored where it used to make `create` return null; a known option of the wrong shape still does. The engine's `@world` seam is now one per scope: `host_get(token, name)`, `host_set(token, name, value, host)`, `host_can_set(token)` and `host_read_only(token, name)` replace `world_get`, `world_set`, `world_can_set` and `world_read_only`.
- **Bundles are `storylets/bundle@2`.** The game's scopes are `scopeRegistry`, and the `world` block is gone. `@1` and `@0` bundles still load, their `world.properties` read as the scope `world` (an empty block, none); `StoryletBundle.BUNDLE_SCHEMA` is `@2` and `BUNDLE_SCHEMA_V1` names `@1`. An older runtime refuses an `@2` bundle by its schema rather than misreading it.
- **Refusals the game can see.** GDScript can't usefully throw, so every refusal is `push_error`'d and handed to the game as well, as Patterplay's are. A setter returns it (`""` on success): `set_property` and `play` already did, `discard` does, and `advance_turns` now returns a String where it returned nothing. A call that already returns something (`deal`, `deal_many`, `peek`, `outcomes`, `board`, `turn`, `get_property`, the `list_` calls and `save_durable` on a flow; `open_flow`, `get_property`, `hot_swap`, `save_flow`, `load_durable`, `preview_load` and `load_game` on the engine) returns its empty shape as before and keeps the message for a new `last_error()`, on the engine and on the flow, cleared to `""` by the next such call that succeeds. `StoryletSave.load_state` and `deserialize_state` keep theirs on the engine, and `load_state` now returns null when `load_game` refuses the envelope, where it handed back the file's `@world` values as if it had loaded.
- **A deal makes the hand right.** Every hand a deal reaches is re-ranked whole, full or not: everything eligible, the cards it holds included, and the hand becomes the top of that ranking. A held card wins a tie, so an equal card never displaces it, and keeps its place; a card a better one displaces goes back to the stock with an `"evict"` trace event, reason `"outranked"`. A full hand used to keep what it held until a play or an eviction made room, so a better card that became eligible waited. The conformance corpus (version 21) checks it in every runtime.

- **Saves name cards by Game ID.** A save (now `storylets/save@3`, `StoryletBundle.SAVE_SCHEMA`) keys a flow's board, cooldowns and box clocks, and the spent shared cards, by Game ID, as its play log always did. A card deleted and made again under the same Game ID keeps its place, its cooldown and its play count, where it used to keep only the count. Older saves still load (`SAVE_SCHEMA_V2` names version 2), and a load report names a card the build no longer has by the key the save carries. The state logger's `turn:`, `cooldown:` and `board:` lines follow. The conformance corpus (version 19) checks it in every runtime.
- **A load drops a held card that no longer qualifies.** When the save carries the property values (a standalone engine's, or a version 1 envelope), `load_game` checks every card it puts back on a board as a deal would, with those values in place, and drops one whose condition, deck gate, hand condition, cooldown, tags or spent shared copy now rules it out, or whose deck has moved to another box. Each goes in the report's `evicted` with its reason (`"condition"`, `"deck-gate"`, `"hand-condition"`, `"cooldown"`, `"tags"`, `"taken"` or `"vanished"`), and the report is not `exact`. The check draws nothing, so the next deal is the one it would have been, and fires no trace events. `preview_load` gives the same answer without touching the engine. A save from before a content edit used to put such a card back silently. A game that loads its own registry has no values yet at the load: its next deal does the same. The conformance corpus (version 20) checks it in every runtime.

### Fixed

- **A load checks the hand against the saved world, not the old one.** `StoryletSave.load_state` and `deserialize_state` take `{"world": world}`, a Dictionary updated in place or an object with `values()` and `load(values)`, and put the file's @world values into it before the engine loads, so a held card gated on @world isn't dropped for a world the save no longer has. A refused load leaves the world as it was.
- **An exported game can `load()` an imported bundle again.** The export hook skipped the imported product and its import remap, so in a build `load("res://story.storyletsc")` returned null and a scene holding the bundle as a resource failed to load (the editor had both files, so only builds broke). It now ships a small stand-in that reads the raw file, and the remap, so `load()` gives a `StoryletBundleResource` and the bundle ships once.
- **A refitting load keeps "none chosen".** When a game loads the shared registry itself with refit on (`registry.load(blob, {"refit": true})`), as a game that also runs Patterplay may, a saved `""` on an enum whose own default is `""` (none chosen) now comes back as saved, instead of being reported as a misfit that never happened. It's the rule a host write already follows. That covers every Storylet Engine declaration in the registry: `@world` and any other game scope, `@story`, and each box's, deck's, hand's and value's own properties. Any other enum still refits `""`. The engine's own loads don't refit, so a game on the Storylet Engine alone sees no change. The registry corpus checks it in every runtime.

- **What a game is handed is its own.** A dealt card's fields, an outcome's, and a field's structured default are copies: a game that changed one used to change it in the bundle for every later deal, in every engine on that bundle. Extension values are the exception, as in Patter: they're the extension's own data, handed out uncopied and read-only by contract, because they can be large and a copy per deal would cost every game. The conformance corpus checks it in every runtime.
- **What a game hands in is checked.** `set_property`, on the engine or a flow, refuses a value that doesn't fit its declaration, saying what it takes (`"story.gold" takes a number; "5" doesn't fit`), and refuses a `@world` name the content never declared; another engine's scope is that engine's to check. An enum whose own default is `""` (none chosen) takes `""` back, so a game can put its default back. `create` refuses a bundle that is not a Dictionary, or lacks one of its parts, by what is wrong with it, and `load_game` and `preview_load` refuse an envelope that is not a save, has a schema this runtime doesn't read, or carries no content, before reading anything. Each used to fail later as a script error, or not at all. The conformance corpus (version 18, and 19 for the enum) checks it in every runtime.

## [0.14.0] - 2026-10-21

### Removed

- **Storylet extension settings.** `StoryletEngine.extension_settings(bundle, extension)` goes, with the bundle's `extensions[id].settings`: extensions no longer have settings, which only named the host field a claim presented, and claims are gone too. A bundle that still carries settings loads as before and they're ignored. An extension that wants a value on a card or an outcome declares a field of its own.

## [0.13.0] - 2026-10-18

### Added

- **Storylet extension values reach the game.** A bundle's `extensions` section and every node's `extensions` pass through raw and are never interpreted. A dealt card, an outcome and an entry of `list_boxes()` carry `extensions` by extension id when the node has any. `StoryletEngine.extension_decls(bundle, extension, kind)` gives an extension's declarations for a node kind, every default resolved, so `effective_fields` fills in what a node leaves out, and `StoryletEngine.extensions_of(bundle, kind, address)` reads the values of a node no view carries. `StoryletEngine.extension_settings(bundle, extension)` reads the extension's settings as the project resolved them, `{}` when it has none.

## [0.12.0] - 2026-10-18

### Added

- **Field read helpers**: `StoryletEngine.field_decls(bundle, box)`, `outcome_field_decls`, `field_value` and `effective_fields`, which fill in every declared default a card or outcome leaves out. A card's `fields` stay exactly as the bundle wrote them.
- **`StoryletExpression.stage_index`, `compare_stages` and `next_stage`**, the shared kernel's ladder helpers, for a quality's stages outside a condition.

### Changed

- **A saved value the build no longer takes is put back by the kernel's one check.** A stage or a flag deleted since the save (as an enum value already was) is reported as retyped and takes its default, by the shared kernel's value check, which Patterplay's loads use too. The engine's own copy of the check is gone: it calls `StoryletPropertyBag.value_fits`.

## [0.11.2] - 2026-10-10

### Changed

- **No change in this runtime.** 0.11.2 is the Unreal plugin's fix for building on Unreal 5.8, released in lockstep, as every runtime version is.

## [0.11.1] - 2026-10-06

### Fixed

- **A flow whose own trace handler holds it is freed.** A handler reading its flow (the board, say) captured it, and reference counting kept that flow and its bags alive for good, even after `close()` or the engine being freed. A closed flow now lets go of its handlers, so the loop breaks either way. The docs say what the engine cannot break for you: a `@world` resolver or engine handler that captures the object holding the engine.

## [0.11.0] - 2026-10-06

### Added

- **`engine.registry()`**: the scope registry the engine's bags live in, the very object create's `"registry"` option passed in, or the one the engine made because it was given none. The same object for the engine's life; a `hot_swap` replacement on the game's registry answers that same registry. Parity with Unreal's `registry()`.
- **Durable state is a feature**: each half of what outlives a run has one call to take it and one to put it back. `engine.save_durable()` is the installation's memory (every shared `durable` value by its property address, every spent shared durable one-shot by card gameId), `flow.save_durable()` one player's pocket (the per-flow half, the same shape), `engine.load_durable(memory)` writes the memory into the next run's fresh engine, and `open_flow(id, {"durable": pocket})` opens a flow with its pocket in. Each half is plain data, `{"schema": "storylets/durable@1", "content", "values", "spent"}`, made to cross builds: `load_durable` returns the load report, and `open_flow` hands it to `"on_restore_report"`, naming a value at an address no longer durable on that side (`droppedProperties`), one its declaration no longer takes (`retypedProperties`), a durable declaration the half lacks (`defaultedProperties`), and a spend for a card that is gone (`droppedSpent` for the memory, `droppedCooldowns` for a pocket). Another project's half, an unknown schema, and `"durable"` given with `"restore"` are refused before anything changes, with `push_error`, a missing or non-string schema or project quoted as JS prints it (`unsupported durable schema: undefined`, not `<null>`). A null, an object, or an array of anything but strings in a half's values is retyped or dropped, never written.

### Changed

- **`mark_taken`, and the flow's `snapshot` and `restore`, are internal.** A game carries durable spends with `save_durable` and `load_durable`, parks a flow with `save_flow`, and resumes it with `open_flow`'s `"restore"`.
- **Kernel `k492cf234`**: a listener's error is no longer reported as a read-only refusal, every listener registered when a write starts hears it once (a listener whose object has been freed is dropped), and fewer allocations on the hot path. An evaluation no longer keeps its context alive after it returns.

## [0.10.0] - 2026-10-06

### Added

- **The load report is never thrown away**: `apply_live_bundle`'s result carries `"report"`, and `StoryletSave.load_state` and `deserialize_state` take `{"on_report": Callable}`.

### Changed

- **A peek consumes no random draws.** It ranks on a copy of the flow's generator, so looking at the stock, any number of times, no longer changes what the next deal gives.
- **A play is all-or-nothing.** Every change target is checked before any write lands, and a refusal only the landing can meet puts back what had already landed; a refused play changes nothing. Write events now fire after every write has landed. A bag property declared `writable: false` is refused as `'<name>' is read-only`.
- **A taken card is evicted.** A shared, never-redraw card that another playthrough has taken is evicted from this one's hand at its next deal, with the new evict reason `taken`.
- **A card whose deck now sits in another box is evicted as `vanished`** at the next deal, after a load, resume or hot swap that moved it.
- **Flow ids and hand ids that look like integers come first**, ascending, in a save's flows and registry section, in the order flows reopen after a load, and in `dealMany` and `board()` results: the order a JS object gives, so every runtime writes the same save bytes.
- **A priority that evaluates to NaN is not dealt**: it gets the verdict `priority`, as a priority that is not a number does.
- **A trace handler fires once each, from a snapshot.** Subscribing the same handler twice registers it once, and a handler added or removed during an event takes effect from the next one.
- A hot swap's wrong-project refusal reads `hotSwap: the bundle is for project "<new>", this engine runs "<old>"`.
- **A flow holds its engine weakly**, so an engine and its flows are freed once the game lets go of the engine. Keep the engine for as long as you play: a flow whose engine has been freed is closed, and says so.
- A flow's `id` is read-only.

### Fixed

- **Engines and flows were never freed**: cached host functions held their flow, and a flow and its engine held each other. A test now proves a dropped engine, a closed flow and a hot-swapped engine are all freed.
- **A deal no longer stops with a script error** when a card on the board belongs to a deck in another box: it is evicted as `vanished`.
- **Saves write whole numbers as JS does** (`3`, not `3.0`), so a save is byte-for-byte the same on every runtime.
- A number that binds a tag group or fills a hole becomes text as JS's `String()` makes it (`2`, not `2.0`), so it binds its tag; the grammars no longer accept a trailing newline; seeds of 2^63 and more reduce as JS's do; `peek` with a `null` count returns nothing.
- `list_boxes`, `list_bags` and `list_properties` refuse on a closed flow, and `play()` reports a bad reference with `push_error` as well as returning it.
- The Runtime State panel refreshes quality dropdowns.
- The `boundBy` pattern is compiled once, a deal reuses its scope readers, and a full log is trimmed once per cap's worth of events rather than on every one.

## [0.9.1] - 2026-10-02

### Changed

- **The bundle inspector counts hands on the map**, where it said "sites", in line with the editor.

## [0.9.0] - 2026-10-02

### Changed

- **Breaking: the project map** (2026-10-01). A project has at most one map, above the boxes: `bundle.map` is a `ProjectMap` whose `group` is the zone tag group (read by the engine) and whose `geometry` is the inert drawing (zones, pictures, and sites keyed by box gameId), present only when the build asked for it. `bundle.maps` is gone. A box that opts in has `usesMap: true`; it sees the map's group name beside its own groups, and its hands and cards reference the zones by id as with any group. Each zone is one value bag whichever boxes use it, addressed `value.<zone>.<name>`; a box-qualified address naming a zone is refused, naming the short form. Play history (`count_played_in`, `turns_since_played_in`) stays box-specific. `describe_bundle` gains `usesMap` on each box and `map` (replacing `maps`), lists each zone's properties once with no box, and resolves a movable hole that names a zone. Bundle schema `storylets/bundle@1`; `@0` is still read.
- **The engine refuses an unreadable bundle at construction**: a schema other than `storylets/bundle@0` or `@1`, or a bundle that breaks the project map's rules (a box off the map referencing its group, a box on it with no map or with a group of the map's name, a zone sharing a box tag's name, a map group called `place`). `StoryletEngine.create` returns null and reports one error starting `bundle refused: ` names every problem. Corpus version 10.

### Fixed

- **A save no longer depends on the road taken to it** (2026-10-01). A standalone engine's `save_game()` wrote its `registry` section in the order the keys were registered, and a flow replaced in place (`open_flow` on an open id, with or without `restore`) re-registered its keys last, while a load rebuilds them in `flows()` order. So the same run saved different bytes, and a save loaded and saved again was not equal to itself. The section is now written in that canonical order: the engine-wide keys, then each flow's in `flows()` order, then anything still waiting. A save written in the old order loads exactly as before. Corpus version 11.

## [0.8.2] - 2026-09-27

### Changed

- Version bump only, to keep the four Storylet Engine runtimes in lockstep. The change in this release is the JS runtime's: from npm it now shares your game's registry, as a peer dependency, instead of carrying its own copy. Nothing in this runtime changed.

## [0.8.1] - 2026-09-27

### Changed

- Version bump only, to keep the four Storylet Engine runtimes in lockstep. The change in this release is the JS runtime's: it accepts any `@wildwinter/scoperegistry` from 0.7.0 up to 1.0, so a game running Patter as well no longer ends up with two copies of the registry. Nothing in this runtime changed.

## [0.8.0] - 2026-09-24

### Added

- **Other engines' scopes, with no setting.** A card can name another engine's game-wide scope from the family's shared list (`@patter.visits` in a condition, `@patter.gold` in an outcome's changes). The compiler lets it through unchecked and records it in the bundle (`externalScopes`, which `StoryletBundle.load_from_dict` checks and `StoryletBundle.external_scopes(bundle)` reads); an outcome writes it through the game's registry under that engine's rules. Content that names one runs only where that engine is on the same registry: without it, `open_flow` and `load_game` refuse before anything changes, checking `externalScopes` in order and refusing on the first token the registry does not have, the way they refuse anything else (`push_error`, then `open_flow` returns null and `load_game` an empty Dictionary) with the same message as every runtime: `this content names @patter, which no engine on this registry registered: give every engine the game's one registry`. `load_game` checks right after the same-project check, so a refused load leaves every flow as it was. An outcome can still meet an unregistered scope when another engine takes its scope away mid-game, and fails with `@patter.gold cannot be written: no engine on this registry registered @patter`.
- **`StoryletEngine.hot_swap(bundle, opts = {})`**, live bundle refresh as an engine method. Returns `{"ok": true, "engine", "report"}` (the replacement and its load report) or `{"ok": false, "error"}` with `push_error`. On the game's registry the old engine hands its keys over: it carries its own values into the snapshot, so the report covers property drift and a dropped property is dropped, values waiting for one of its flows wait on, and nothing belonging to another engine is touched; the old engine is spent (its flows closed). A bundle for another project is refused before anything moves, and a failed rebuild puts everything back. Standalone, it is a save and a load into a new engine, as before. The engine remembers the options it was built with, so `opts` only overrides one of them. `StoryletLiveLink.apply_live_bundle` now calls it, so a Live Link refresh works when the game owns the registry, where it used to be refused; its `opts` are now overrides too, and it still never `push_error`s a refusal.

### Changed

- **`StoryletScopeRegistry` is the shared registry, one per game** (2026-09-24). The class is now a thin shim over `runtime/expr/scope_registry.gd`, vendored from expr and shared with Patterplay, so a game that runs both engines can hand them one registry. It matches `@wildwinter/scoperegistry` 0.7.0 and runs that package's registry corpus. New: `define_owned(token, declarations, {"path_prefix", "normalise", "owner"})` (rows default to the `<token>.` prefix; the two-argument form still works), an `owner` on `mount_owned` and `define_foreign` that a clash error names and every `list_properties()` row carries, `define_foreign(..., {"writable", "normalise", "owner"})` beside the old bool form, `remove(token, {"keep": true})`, `discard_parked(prefix)`, a read-only `revision`, and `to_eval_context(host, {"aliases": {token: key}})`. A `load()` section for a key nobody has registered is now PARKED, handed to the scope when that key registers and kept in the next `save()`, where it used to be dropped; pass `{"keep_parked": true}` to keep what an earlier load parked. `list_properties()` rows now carry `path` and `stages` on foreign scopes too. **Breaking**: `define_owned`, `mount_owned`, `define_foreign`, and `reseed_owned` return an error String ("" on success) in place of the registry, so they no longer chain; and `save_fragment`, `load_fragment`, and `SAVE_FRAGMENT_VERSION` are gone, since versioning belongs to the save that embeds `save()`. The engine itself does not use the registry yet, so a game that never touched `StoryletScopeRegistry` sees no change.
- **One registry per game** (2026-09-24). Every property bag now lives in a `StoryletScopeRegistry` instead of standing alone: the shared `@story` under `story`, and every other bag that declares something under a key starting `storylets/` (`storylets/deck/<id>`, `storylets/flow/<flow>/story`, `storylets/flow/<flow>/deck/<id>`, and so on, keyed by internal id with `%` and `/` escaped). A new `"registry"` option on `StoryletEngine.create` takes the game's own registry, shared with any other engine in the game, Patterplay included; without one the engine makes its own and acts as its own game, so a single-engine game needs no change. A token another engine already holds refuses the engine: `create` returns null, the error names the holder, and the registry is left as it was. Everything the engine registers carries the owner label "Storylet Engine".
- **The save is `storylets/save@2`.** The envelope holds what is not a property (boards, clocks, cooldowns, PRNGs, play logs, spent cards). An engine created without a registry also carries that registry's values under `"registry"`, so one call is still the whole run, and the load report still walks them; an engine given the game's registry leaves them to the game, which saves `registry.save()` once and can load it before or after `load_game`. `storylets/save@1` envelopes still load, their values moving into the registry, and `StoryletSave.load_state` / `deserialize_state` accept a file holding either. `save_flow` still carries the parked flow's properties. `StoryletBundle.SAVE_SCHEMA` is now `"storylets/save@2"`, and `SAVE_SCHEMA_V1` names the old one.
- **A self-backed `@world` is saved.** When the game binds no `"world"` resolver, `@world` is a property the engine's registry stores, so a save and load keeps it where it used to fall back to its defaults. A resolver the game binds is still external and never saved. Given the game's registry, the engine self-backs nothing: `@world` is the game's to register there.
- **Every expression reads every registered scope**, and `get_property` / `set_property` on the engine and on a flow take another engine's game-wide path (`patter.gold`).
- `StoryletEngine.world_set` now returns an error String ("" on success), and the new `world_get(name)` is the read side of the same seam. `reset()` and `load_game` reseed the shared bags in place rather than building new ones, so a subscription on a bag from `list_bags()` survives them.

## [0.7.0] - 2026-09-14

### Added

- **A card with no outcomes is played with none** (2026-09-14). A masthead, a notice, a codex entry: a card whose play means "shown". `flow.play(card_id, "", hand_id)` on a card whose `outcomes` is empty does everything a play does except the writes: the play log records it with `"outcome": ""` and the history functions count it, the box's clock moves by the usual rule (nothing in a timed box, `playAdvancesTurns` otherwise, an explicit `advance_turns` still honoured), the redraw rests it (a cooldown, or never again, a shared one-shot marked taken), it leaves its hand, and the play trace event carries `"outcome": ""`. There is no gate to check and nothing is written. "" is the one spelling every runtime can express. Two refusals, both before any mutation: "" on a card that HAS outcomes returns `card "<id>" has outcomes (<o1>, <o2>); name the one played`, and a named outcome on a card with none is refused as before (`card "<id>" has no outcome "<name>"`). A save whose play record lacks `"outcome"` now loads it as "" rather than failing. The Board demo shows one "Done" button on an open card that has no outcomes, and the state panel logs such a play as `play <card>`. Parity with the JS runtime, corpus-pinned (corpus version 9).

## [0.6.0] - 2026-09-13

### Added

- **An outcome carries fields, and they reach the game with the outcome** (2026-09-13). A box declares `outcomeFields` beside the card template it already declares, and an outcome fills them the way a card fills its own: `flow.outcomes(card_id, hand_id)` hands each view's `"fields"` over exactly as the bundle wrote it, present only where the outcome has any. That is the line a venue's phone shows after a press ("The notice is in your pocket.") without spending a card on it. The engine never reads them, as it never reads a card's: they are game data, validated at publish and inert here. Parity with the JS runtime, corpus-pinned (corpus version 8).

## [0.5.0] - 2026-09-06

### Added

- **Hand positions carried in a bundle's `maps` block** (2026-09-05). A map may carry `sites`, a list of `{hand, x, y}` saying where each placed hand stands, and `describe_bundle` counts it beside the zones and the pictures (design/engine-server.md 4.3). The parsed Dictionary IS the bundle here, so a host reads the positions straight off it. Still INERT PAYLOAD: nothing in the engine reads any of it. The bundle view counts it on the map's line. No corpus change: a position is not a behaviour.

- **`durable` carried on declarations, decks and cards** (2026-09-05). The durability axis (design/engine-server.md 4.2): `durable` says whether a value, or a `redraw: "never"` spend, survives the end of a RUN, where `shared` says whose it is within one. INERT in the engine, which partitions by `shared` alone and never reads the flag; a server lifts and restores durable values across a run boundary through `get_property` / `set_property`, and durable spends through `open_flow(id, {"restore": blob})` and `mark_taken`. The bundle carries it through, `describe_bundle` marks a durable declaration with `"durable": true` and counts a box's durable cards as `"durableCards"`, and the addon's bundle view shows "(durable)" on the property row and "durable cards N" on the box's counts line. No corpus change: nothing about play is different.

- **A box that counts in time: `turn: { seconds: N }`** (2026-09-05). A box may declare that its turns are TIME rather than plays. In such a box `play` advances the clock by 0 by default instead of `settings.playAdvancesTurns`; a call passing `advance_turns` still gets what it asked for, and `advance_turns` is unchanged, because the host is what ticks a timed box. `redraw: N` on its cards then reads as N x `seconds`, which the tools say and the engine does not act on. `describe_bundle` reports it as `turn: {"seconds"}` on the box summary, and the addon's bundle view shows `turn = 60s` on the box's counts line. Parity with the JS runtime, corpus-pinned (corpus version 5).

- **A hole filled from a property: the hand that moves** (2026-09-05). A hand's `chosen` value (or a standalone hand's rule binding) may be a property reference (`"@hand.zone"`, `"@story.where"`, `"@world.place"`) rather than a tag id; the engine resolves it at ask time and binds the hole to the tag it names, so moving a hand is `set_property` and the next deal follows. Parity with the JS runtime, corpus-pinned. A value naming no tag leaves the hole unbound (a wildcard) with a diagnostic, never a silently empty hand. `StoryletBundleInspector.describe_bundle` reports the holes as a hand row's `"movable"`, and the bundle view shows them on the hand's own line.

- **`engine.save_flow(id)` and `engine.open_flow(id, {"restore": blob})`: park one flow, and open it as it was** (2026-09-05). Parity with the JS runtime's `saveFlow` / `openFlow(restore)`, corpus-pinned. Closing a parked flow releases its shared claims; on the way back, a shared card the world has since given out is dropped as `claimed-elsewhere` rather than double-claimed. `{"on_restore_report": Callable}` hands out what the restore did.

- **`engine.preview_load(envelope)` and `engine.preview_flow_restore(id, blob)`.** What a save load would drop, default or reset, and whether its build is this one - answered before the load. Both change nothing.

### Changed

- **A tag two boxes both name is addressed by its box: `value.<boxGameId>/<tagGameId>.<name>`** (2026-09-06; design/engine-server.md 4.4). The one hole the change above left. Box, deck, hand and card gameIds are unique across a bundle, so their owner segment names exactly one thing; a TAG's is unique only within its group, and a group's only within its box, so a harbour box and a cellar box may each have a `docks`, and `value.docks.danger` then named two stores. It resolved to the first in bundle order, silently, which is the bug this removes. The qualified form carries the box, with the slash INSIDE the owner segment so an address still splits into three on the dot, and it is accepted whether or not it is needed. The short form resolves while exactly one tag in the bundle carries that gameId and is REFUSED when more do, through the channel an unknown owner segment already uses, naming every candidate: `"value.docks.danger" names a tag in 2 boxes; write "value.harbour/docks.danger" or "value.cellar/docks.danger"`. What the engine PRINTS - `list_properties()`, a `write` event's `path`, `list_bags`'s mount prefixes, `StoryletStateLogger`'s snapshot, a load report's paths and the Runtime State panel - is qualified ONLY for a repeated gameId, so a project whose tag names happen to be unique sees no change at all. The value scope's internal-id form is therefore on the same timetable as the other three now rather than exempt from it, refused after the next lockstep release, and its diagnostic names the qualified address wherever that is the one that works. The addon's own surfaces follow it: nothing in the state panel or the bundle view builds an address of its own. Parity with the JS runtime, corpus-pinned (corpus version 7).

- **Identity by gameId: trace events and property addresses** (2026-09-06). One vocabulary, in two places that used to have two (design/engine-server.md 4.4). On the TRACE, `evict.hand`, `evict.card`, `play.card` and every `cards[].id` on a `deal` or a `peek` are gameIds now, joining `deal.hand`, `peek.box`, `play.outcome` and `turns.box`, which always were: a refresh used to report the hand it filled by name and the cards it dropped by internal id in the same breath, so the state panel, the Live Link and every host handler kept a translation table of its own. A card the build no longer has is the one exception, named by the id the board carried, because there is no gameId left to give it. On an ADDRESS, the owner segment is its gameId too: `list_properties()` prints `box.village.heat`, `deck.wares.n`, `hand.the-elder.zone` and `value.docks.danger`, and `get_property` and `set_property` (on the engine and on a flow), the `write` event's `path` including a routed `@hand` write, `list_bags`'s mount prefixes, `StoryletStateLogger`'s snapshot and a load report's `droppedProperties` / `defaultedProperties` / `retypedProperties` all speak that form. **The internal-id form is still accepted on input for this release**, resolving as before and raising a `diagnostic` whose `where` is "property address" and which names the address to move to, so a host can find its old ones by running once with the trace on; it is REFUSED AFTER THE NEXT LOCKSTEP RELEASE. Saves are untouched: the bags, the envelope and the ladders stay keyed by internal id, because a save has to survive a rename, which is the whole reason ids exist. One scope needed a second pass: a tag's gameId is unique only within its group, and a group's only within its box, so two boxes may each name a tag "docks", and `value.docks` named the first in bundle order. The entry below settles that and puts the value scope back on the same timetable as the other three. Parity with the JS runtime, corpus-pinned (corpus version 6), with two new assertions in the corpus runner: `expectTrace` on a deal or a play, and `expectDiagnostic` on a `setState`.

- **Read-only `@world` properties honour the game's own writes** (2026-09-05). `writable: false` on a `@world` declaration is the STORY's promise not to write that value, so it binds an outcome and nobody else: `set_property` on the engine and on a flow passes the kernel's `{"host": true}` (in every scope, not just `@world`) and is never refused, while an outcome is still refused against the engine's read-only table before the write reaches a bag or a bound resolver. `StoryletScopeRegistry.set_value` takes the same option, `StoryletEngine.world_set` / `world_can_set` are the seam the flows write through, and the engine's own `list_properties` now carries `writable` on its `world.*` rows, which only the flow's rows had. Parity with the JS runtime.

- **BREAKING: `load_game` returns the load report Dictionary, not an error String.** It answers with the same report `preview_load` gives, and refuses a save for another project the way the rest of the addon refuses things: `{}` and a `push_error`. `StoryletSave.load_state` and `StoryletLiveLink.apply_live_bundle` still report a foreign project by message, asked for by name before the load.

- **A load now prunes what it reports**: a property the build no longer declares, a cooldown or spent entry for a deleted card, and a saved value that no longer fits its declaration (a struck-out enum value, an edited quality ladder) are dropped rather than carried, and named in the report.

## [0.4.1] - 2026-09-04

### Fixed

- **The Board demo would not parse, so a project carrying this addon failed to open.** `board_demo.gd` held a statement at column 0 inside `_on_bundle_pushed`, which GDScript reads as an identifier in the class body: `Unexpected identifier "StoryletDebug" in class body`. Godot parses every script in a project when it opens, so this broke the whole project for anyone who dropped the addon in, and it has shipped that way since 2026-08-29. The headless suites run named scripts and never touched the demo, so nothing caught it; CI now parses every script in the addon.
- The same botched edit had added `StoryletDebug.unregister_link(_link)` to the live-refresh path, where it would have dropped the Live Link from the state panel for good: the link object survives a refresh and nothing re-registers it. Removed; the old engine is still unregistered, as it was before.


## [0.4.0] - 2026-09-04

### Added

- **Read-only `@world` refused at runtime**: an outcome writing a `writable: false` property is refused with `'@world.x' is read-only`. Parity with the JS runtime and with Patterplay, corpus-pinned.

- **`on_replaced_flow`** create option, a `Callable(id: String, dealt: int)`: fired when `open_flow` replaces a flow that still held dealt cards. Parity with the JS runtime's `onReplacedFlow`, added the same day, and for the same reason: a host calling `open_flow` instead of `get_flow` after `load_game` silently discards the restored hand. Zero cost when unset.

## [0.3.0] - 2026-09-02

### Changed
- **A property bag composes its rows' addresses.** Each bag is built knowing the path it answers to (`story.`, `box.<id>.`, `deck.<id>.`, `hand.<id>.`, `value.<id>.`, `world.`), so a row arrives addressed instead of having a prefix pasted onto it by each caller. **The addresses are unchanged** - this is where they are composed, not what they are.

### Fixed

- **A quality row carries its ladder.** `stages` was on the examiner row so an editor could offer the stages instead of a free-text box, and the shared code that builds rows never filled it in - on this runtime and two others. Every quality row came out without one.

## [0.2.0] - 2026-09-01

### Removed

- **BREAKING: the `StoryletAst` class is gone.** The evaluator now walks the tagged-tuple form a bundle already carries, so there is no deserialisation step and nothing to expose. It was an internal detail and is not referenced anywhere in the addon; if you called `StoryletAst.deserialise`, the compiled `ast` array is now what the evaluator takes directly.

### Changed

- **BREAKING: a bare non-boolean condition now passes when it is non-empty.** A condition that resolves to a string or a flag list previously always FAILED; it now passes when the string is non-empty or the list has members, which is what Patterplay has always done and what JavaScript coerces.

  This is a behaviour change to existing content: a card gated on a bare `@story.title` was unreachable and now is not. Booleans and numbers are unaffected.

  The two engines share a property registry, so the same value read from the same registry answered a condition differently depending on which engine asked. That was drift from writing them at different times rather than a decision, and this is the side that was wrong.

- **Flags compare as a SET.** `==` and `!=` on a flags value now ignore order. They are compared as multisets, so a duplicated flag still counts. The stored order was an artefact of the order somebody happened to add things in, and `set_flags` sorting its result only held while every producer sorted, which a declared default or a host-supplied list does not. `set_flags` still sorts, now purely so a save is byte-reproducible.

### Fixed

- **Numbers render the way JavaScript's `String(n)` renders them.** This is described as the cross-runtime number-rendering contract and it did not hold. `js_number` used a 1e15 cutoff and `String.num`'s 14-decimal default, so `0.1 + 0.2` showed as `0.3`, `1e16` as `10000000000000000.0` with a trailing `.0`, and `1/3` lost two digits.
- **The PRNG seed is coerced the way JavaScript coerces it** (ECMA-262 ToUint32). `StoryletMulberry32` took an `int`, so seeds outside 64-bit integer range (`1e19`, `Infinity`) both answered `4294967295` rather than `2313682944` and `0`. The other three runtimes were already correct, which is why nothing noticed.

### Changed

- The evaluator, the specificity scorer, the value helpers, the PRNG and both bundle plugins moved to `runtime/expr/`, generated from a single shared source also used by Patterplay. `StoryletExpression`, `StoryletValues`, `StoryletMulberry32` and `StoryletSpecificity` are unchanged as names and members; they are now thin wrappers over that source.


## [0.1.0] - 2026-08-30

### Added
- Shared scarcity (design/shared-scarcity.md): `shared` on a deck (or a card, overriding its deck) plus `sharedCopies`, so a pile is scarce across flows rather than one each per participant. Claims count every live flow's board; a shared `redraw: "never"` is spent for everyone on the first play; a finite `redraw` stays personal, because a cooldown is an absolute turn of a per-flow clock. Two new trace verdicts, `claimed-elsewhere` and `taken`.
- `engine.log()` / `clear_log()`: the RUN's log, every flow's events in one order with each entry naming its `flow`. The state panel draws it under the engine's name, above the per-flow sections.
- The save's shared half is now `{props, spent}`, carrying what a shared one-shot took out of the world.
- Flows (design/flows.md): `StoryletEngine` owns the bundle, the shared state and `@world`; a `StoryletFlow` is one playthrough across it, and every play verb lives there. `open_flow` / `get_flow` / `flows` / `close_flow` / `reset` manage them, re-opening a name replaces that flow, and a closed handle is inert. Named after Patter's engine / flow so a project running both engines reads the same. `StoryletDebug` keys on the ENGINE (`register(engine, "label")`): the Runtime State panel asks each engine for its open flows, so a flow opened or closed later appears and disappears without a registry call. Covered headlessly by `test/test_state_panel.gd`. This REPLACES the `session` of the entries below, which was engine and single flow in one object: everything they say about a "session" is now split between the two, with the play verbs on the flow and the bundle, shared state and save on the engine.
- The pure GDScript runtime: bundle loading (`.storyletsc`), sessions (deal / peek / play / outcomes / board / per-box turns / cooldowns / claims and copies / templates and the composed `@hand`), the storylets expression dialect, matched-constraint specificity ranking, the mulberry32 per-flow PRNG, and the save envelope with the `.storyletsave` string boundary (`StoryletSave`).
- The shared state kernel pieces: `StoryletPropertyBag` (typed declared properties, the firing rule, audit hook, one clone door) and `StoryletScopeRegistry` (owned / foreign scopes, save fragments).
- The `.storyletsc` EditorImportPlugin and `StoryletBundleResource` (raw JSON held verbatim, lazily parsed; a broken bundle still imports with its error readable on the asset).
- `StoryletStatePanel`, the in-game property examiner / editor with per-box turns, board contents and Save/Load state, plus the `StoryletDebug` session registry it reads.
- The Hamlet demo scene and the headless corpus / smoke TestHosts (maintainers; not shipped).
- Live Link went to protocol **v2** (design/live-link.md): a client now attaches to the **ENGINE**, not to one flow. `hello` carries `flows`, new `flowOpen` / `flowClose` frames announce participants joining and leaving, and every `trace` and `board` frame names its `flow`. The client discovers flows itself by diffing the engine's list before each forwarded event, so a multi-participant run needs nothing extra from the host. The editor's Board follows one flow at a time and remembers the last board per flow. Held to the shared fixture in `packages/conformance/live-link/`, which now scripts a second participant opening, playing and closing.
- Live Link: `StoryletLiveLink` streams the attached engine's trace and board snapshots to Storyletter (`storyletengine/debug@1`) and takes edited bundles back into the running game (`bundle_pushed` then `StoryletLiveLink.apply_live_bundle`, the run carried across). Debug builds only. Trace events now fire after the state they report has landed, so a handler reading the session inside one sees the effect.
