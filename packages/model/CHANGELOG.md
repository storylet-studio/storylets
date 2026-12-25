# @storylet-studio/model

From 1.2.0 the Storylets tools (`model`, `core`, `with-patter`, `ops`, and `cli`) share one version and release together.

## [Unreleased]

### Added

- **`settle` and `zoneStack`, for keeping a stack in order as it changes.** `settle` gives the `z` values a list of
  zones, pictures or frames needs when something is added or removed, so a new item lands in front and nothing else
  changes place. `zoneStack` lists a map group's drawn zones as that stack.

## [1.2.0] - 2026-12-13

### Changed

- **The storylets dialect is now part of this package.** Everything `@storylet-studio/dialect` exported (the dialect itself, its scopes, `NEVER_PLAYED`, and the `StoryletsHost` callbacks) is exported from here under the same names. Change the import to `@storylet-studio/model` and remove `@storylet-studio/dialect`, which isn't published any more.
- **The Storylets tools now share one version.** A change to one of `model`, `core`, `with-patter`, `ops`, and `cli` has usually meant releasing the others. From 1.2.0 they carry the same number, so you can tell at a glance that a set of them matches.

## 1.1.0

### Minor Changes

- 6654677: **A hand's own slots can be unbounded.** `Hand.slots` takes `"unbounded"` as well as a count, as a template's and a rule's already did. Runtimes 1.1.0 and later deal it as unbounded.

## 1.0.1

### Patch Changes

- 4877ce9: **`+` on two strings is now refused at play too**, as it already was at compile, because text built from pieces can't be translated. `@wildwinter/expr` moves to `^1.0.1`.

## 1.0.0

### Major Changes

- 1f035ef: The first stable release: from 1.0.0 the model follows semver, and a minor never breaks a project, a bundle or a save (see Versions and compatibility on storylets.dev). Two deprecated fields go. `ViewShard.map`, the box map's address before the MAP shard, is no longer part of the model: a map left in a view shard is ignored, and `storyletengine format` drops it. `copies` leaves the source card: `Card<string>` is now `CardFields<string>`, and only a bundle card (`Card<Expression>`) may still carry an old bundle's `copies`, through the new `LegacyBundleCard`, for a runtime to read. Depends on `@wildwinter/expr` and `@wildwinter/toolkit` ^1.0.0.

## 0.14.0

### Minor Changes

- ffcc83a: Host scopes like Patter's: `HostScopeDecl`, `HostScopeSpec` and `HostScopeRegistry`, and `scopeRegistry` on the project shard and the bundle, in place of `world`. `BUNDLE_SCHEMA` is `storylets/bundle@2`; `BUNDLE_SCHEMA_V1` names the @1 bundle, which with @0 is still read, its `world` block (`LegacyWorldBlock`, now optional on `Bundle` and `ProjectShard`) read as the host scope `world`. Helpers: `bundleHostScopes`, `hostScopeSpec`, `hostScopeDecls`, `setHostScopeDecls` and `migrateLegacyWorld`.
- add4116: Saves name cards, hands and boxes by Game ID: `SAVE_SCHEMA` is `storylets/save@3`, and `SAVE_SCHEMA_V2` names the version 2 envelope, keyed by internal id, which still loads. A load report's `evicted` can also carry a deal's reasons (`condition`, `deck-gate`, `hand-condition`, `cooldown`, `tags`, `taken`), for a held card a load drops because it no longer qualifies.
  
  A card's dealing rules: `weight` (how often among cards of equal rank), `inOneHand` (how many copies one hand may hold) and `acrossHands` (`"one"` hand at a time, or `"any"`) replace `copies`, which is deprecated and migrated by `format`. A box's `cardDefaults` declares the Card template's defaults for Redraw and these three, live as field defaults are, so a card's `redraw` is optional in source. A box's `turn` takes an optional `seconds`: without it the game moves the clock.

### Patch Changes

- dad1c60: `gameIdify` and `isValidGameId` are now `@wildwinter/toolkit`'s, the one rule the family shares with Patter, and re-exported here unchanged, so nothing that imports them from this package has to move. The package depends on `@wildwinter/toolkit` ^0.4.0.

## 0.13.0

### Minor Changes

- 431356a: `ProjectExtension.settings` and `BundleExtension.settings` are removed: Storylet extensions no longer have settings, which only named the host field a claim presented, and claims are gone too. A project or bundle that still carries them reads as before, and they're ignored.

## 0.12.0

### Minor Changes

- 2c197e7: The project's version control system: `ProjectShard.vcs` (`VcsKind`, `"git"`, `"perforce"`, `"plastic"` or `"svn"`, or `"none"`), authoring config that is never compiled. Absent means not chosen, which every project made before it is. Patter's `ProjectFile.vcs`, except that Patter reads absent as none.

## 0.11.0

### Minor Changes

- 6da8421: Storylet extensions (phase 3 of the extensions proposal): the extension data shard (`.storyletextension`, `EXTENSION_SCHEMA`, `ExtensionShard`), the project's opt-in (`ProjectShard.extensions`, `ProjectExtension`), the manifest's place in a project (`MANIFEST_EXTENSION`, `EXTENSIONS_DIR`, `SOURCE_EXTENSIONS`), the reserved `UNRESOLVED_KEY` an unresolved merge writes into any shard, and in the bundle each node's `extensions` values and the `extensions` section with each extension's compiled declarations (`BundleExtension`, `ExtensionFieldDecl`, `NodeExtensions`), the section carrying each extension's settings as the project resolved them (`BundleExtension.settings`). Bundles without extensions are unchanged.

## 0.10.0

### Minor Changes

- abe401f: A declaration's `default` is optional, on `PropertyDecl` and `FieldDecl` alike (the family's rule, ruled 2026-10-18): left out, the type's default holds (false, 0, "", the first enum value, no flags, the first stage), and the compiler writes it onto every declaration in the bundle, so a bundle's declaration always has one.
- c520d2b: Field declarations take the family's one type list, shared with Patter's game data: `FieldType` is `text`, `multiline`, `number`, `boolean`, `enum`, `flags` or `quality`, with `string` read as a synonym of `text`. `FieldDecl` gains `stages` for a quality field, and `FIELD_TYPES` and `isTextFieldType` are exported.

### Patch Changes

- 6a0c9c1: Each package now carries the MIT licence text (LICENSE) in its own folder, so the licence travels with every install.

## 0.9.1

### Patch Changes

- e67f29a: The `durable` flag's doc comments on a property declaration and a card now describe the runtime's durable verbs (`saveDurable`, `loadDurable`, `openFlow`'s `durable`), instead of calling the flag inert to the runtime.

## 0.9.0

### Minor Changes

- 54ca941: The project map: a project has at most one map, above the boxes. `Bundle.map` (a `ProjectMap`) replaces `Bundle.maps`; `Box.usesMap` opts a box in; zones are one value bag each, addressed `value.<zone>.<name>`; bundle schema `storylets/bundle@1` (`@0` still read). New source shapes: the root `map.storyletmap` (`ProjectMapShard`, `PROJECTMAP_SCHEMA`), `BoxShard.box.usesMap`, `BoxMap` holding sites only, and `bundleAssetPath(file)` in the root `assets/` folder. Helpers `groupsOfBox`, `groupById`, `allTagGroups`, `propertyAddresses`. Upgrade a project with `storyletengine format`. The view sidecar gains an optional `colour` (a palette slot for a box's layer on the map), never compiled.

## 0.8.1

### Patch Changes

- a7b7a7d: The README's documentation links go to storylets.dev, where the docs now live. No change to the code.

## 0.8.0

### Minor Changes

- c4d60b9: `ProjectShard.patterBoxes` optionally names, by box id, the boxes the game performs through the paired Patter project (`patter`). Authoring config, never compiled: `validate` then checks only those boxes and reports a card in one with no scene of its name, and Storyletter's Board plays their cards' scenes.

## 0.7.0

### Minor Changes

- 4e4ca45: `ProjectShard.patter` optionally names the Patter project this one is paired with, as a `.patter` folder relative to the project file. It is authoring config and never compiled: with it, `validate` checks each card against the scene of the same name in that project's published bundle, and Storyletter can open Patterpad at a card's scene.

## 0.6.0

### Minor Changes

- 52b550d: Shared game scopes (patterkit design/shared-scopes.md). `ProjectShard.gameScopes` optionally names the game's shared scopes folder, relative to the project file, for a folder the tools would not find by looking up from the project; it is authoring config and never compiled. `@storylet-studio/dialect` exports `storyletsDialectWith(tokens)`: the dialect, also accepting the given game-wide scope tokens (every token a game's `game-scopes/` folder declares, such as a game's own `@player`), and `storyletsDialect` itself when there is nothing new to add.

## 0.5.0

### Minor Changes

- 882bfcb: One registry per game. `SAVE_SCHEMA` is `storylets/save@2`: `SaveEnvelope` holds what is not a property, plus the engine's own registry's values under an optional `registry`, and `SharedSave.props` and `FlowSave.props` are optional (a flow parked by `saveFlow` still carries its own). The version 1 shape is kept as `SaveEnvelopeV1` with `SAVE_SCHEMA_V1` for readers, and `SaveFile.engine` takes either. Registry keys for the engine's bags are documented beside the types.
- 0f5311a: Other engines' scopes, with no setting. `@storylet-studio/dialect` accepts every game-wide scope token in the family's shared list other than its own (`@patter`), with the Storylet Engine's missing-property policy, and exports `ENGINE_SCOPES`, `EXTERNAL_SCOPES`, and `OWN_SCOPES`. `Bundle.externalScopes` records the other engines' tokens the content names.

## 0.4.1

### Patch Changes

- 3a195ca: `PlayRecord.outcome` documents the empty outcome: `""` for a card with no outcomes, played with none (the no-outcome-play brief, 2026-09-14). The key is always present, so a save's shape does not depend on the card.
  
  Documentation only. The type is unchanged: `outcome` was already a `string`, and `""` is one. What gives the empty string its meaning is the runtime's `play(card, "", hand)`, which ships with the four runtimes' lockstep release, not with this package.

## 0.4.0

### Minor Changes

- b2222e4: Outcomes gain fields (design/outcome-fields-brief.md, 2026-09-13).
  
  `Outcome.fields?: Record<string, ScalarValue>` is template data as `Card.fields` is: field name to value, validated at publish, handed to the host with the outcome, never read by the engine. `Box.outcomeFields?: FieldDecl[]` declares which fields an outcome may carry, beside the card template and in the same shape, and `BoxShard.box.outcomeFields` is the source of it. Both are optional and absent when a box declares none, so a bundle from a project without them is byte for byte what it was, and `FieldDecl`'s comment now says it serves both templates.
  
  `ContractShard.outcomeFields?: string[]` lets a venue name the outcome fields its crew read, as `fields` names the card fields: a station showing an outcome's after-line is then a dependency `validate` refuses to break.
- 7682cd8: `MapShard`: the box map gets a shard of its own, `map.storyletmap` (design/engine-server.md 9.1 point 5).
  
  Hand and zone placement used to sit in `view.storyletview` under `map`, beside the deck canvases. The two halves had stopped sharing an owner. A hand's position ships in the bundle's `maps` block, which since 4.3 makes it the thing a venue provisions its kiosks against: it is SHAPE, and a server's author key may not change it. A deck's node canvas is a working drawing that never leaves the project folder, and refusing an author their own canvas would be refusing them nothing the designer cares about. One file could not be both, and the ruling splits it.
  
  `MAP_SCHEMA` is `storylets/map@0`, `SHARD_EXTENSIONS` gains `map: ".storyletmap"`, and `MapShard` is `{ schema, map: BoxMap }`. The block is NESTED rather than flattened to the top level, and deliberately: its bytes are then exactly what the view shard held, so the migration is a move of a value rather than a reshaping of it, the merge strategy carries over word for word, and a reader that has to look in both places is one expression.
  
  `ViewShard.map` is deprecated and read-only for one release. It is still typed, so a reader that meets a project written before the split finds the map where it is; nothing writes it, `storyletengine format` moves it, and the compiler warns once per box naming that command. `ViewShard` itself now documents what it is left holding, which is the canvases.
  
  Nothing in the compiled bundle changed. The `maps` block is byte for byte what it was, so none of the four runtimes moved and no corpus case did either.

## 0.3.0

### Minor Changes

- 73db45c: Hand positions in the bundle's `maps` block (design/engine-server.md 4.3).
  
  `BundleMap.sites` carries where each placed hand stands, by hand gameId, under the same `export.map` opt-in as the zones and the background pictures. It is sorted by gameId so the bytes do not move when somebody reorders a shard, absent entirely on a map nobody has placed a hand on, and it never repeats the zone a hand binds: the hand's own binding is what the runtime deals from, and a second copy could only go on to disagree with it.
  
  **This reverses a ruling.** `BundleMap`'s doc comment used to say sites were deliberately not there, because a position was where an author parked a hand while working. That held for a game, where a hand's zone is its only real-world meaning. It does not hold for a physical experience, where the position IS content: it is where the kiosk stands, and a producer's map is wrong without it. The alternative was a second file beside the bundle, which would cost a format the four inspectors do not read and would put the view sidecar into the shipping path by the back door.
  
  Derived in `compileMaps`, from the view sidecar the compiler has always parsed (`SourceBox.view`), so nothing had to be threaded through to reach it. Per box rather than per group, which is where the positions live: a box with two spatial groups ships the same sites on both, exactly as the editor and the playable page already draw them.
  
  `describeBundle`'s `MapSummary` gains `sites`, and the four bundle inspectors count it beside the zones and the pictures. The three native runtimes parse it and hand it over; the Unreal inspector gains the Maps section the other three already had. No runtime behaviour, no corpus case, no `CORPUS_VERSION` bump: the block is inert payload and stays inert.
  
  `playableMaps` still derives its own sites from the sidecar, because the playable page needs a label and the bound zone beside each position and the block carries neither.
- 73db45c: The play ladder: one project setting that decides how much of the editor you see (design/engine-server.md 4.10).
  
  `ProjectShard.settings.play` is `"solo"`, `"shared"` or `"venue"`, absent meaning `"solo"`. Storyletter offers TWO of those: `solo` and `shared`, which are about simplifying the editor and are the author's to pick. `venue` is the third, written by a licensed Storylet Server into the projects it seeds and hands back; the model keeps it a valid value and the editor honours a project that carries it, but no surface offers it. A timed box and a hole filled from a property are governed by no rung at all: they are engine features any game may want.
  
  **The engine and the bundle never see it.** `BundleSettings` is unchanged and the compiler still emits exactly `playAdvancesTurns`; the rung stays in the project shard beside `coverage` and `export`, which the model already marks as authoring config. A solo project plays on the same `Engine` as a venue one.
  
  `contentAboveRung(source, rung)` is the one implementation of "what does this project contain that the rung would hide", and `summariseLadder` phrases the answer ("3 declarations are shared, 1 deck is durable"). It counts the two flags and nothing else: `shared` content above `solo`, `durable` content above either. The compiler calls it to raise a validate WARNING per item; Storyletter calls the same function to REFUSE a move down the ladder. Two copies of that rule would let the editor and the file disagree in silence, which is the thing the setting exists to prevent.
  
  The warning names a way out that Storyletter can actually take. Shared content above `solo` may move the rung or drop the flag, and the message says both. Durable content says only "Remove the flag": setting `venue` is the server's, so naming it would send an author to a control that is not there.
  
  `runInit` lands the starter project on `"solo"`, written rather than left absent: a shard that names its rung is one an author can read.
- 73db45c: A box that counts in time: `turn: { seconds: N }` (design/engine-server.md 4.8).
  
  A box may declare that its turns are TIME rather than plays. `Box.turn` is the declaration, written in `box.storyletbox` and compiled into the bundle unchanged, and a box that carries it is a timed box.
  
  One branch in `play` is the whole of it in the engine: a play in a timed box defaults to advancing 0 rather than `settings.playAdvancesTurns`, so a designer cannot declare the convention and then forget to switch play-advance off. A call that names `advanceTurns` still gets what it asked for, in either kind of box, because the call says otherwise. The host ticks a timed box with `advanceTurns` exactly as it always could: the runtime has no clock and gains none here, and the seconds are never read by it.
  
  What does change is what the tools SAY. `redraw: N` on a card in a timed box means N x `seconds`, so `redraw: 30` in a sixty-second box is half an hour: the card editor labels the field in the box's unit and converts as the designer types, the box page's new Turns section states the consequence in plain words, and the Board shows the unit beside the counter with advance buttons scaled to it. `describeBundle` reports the unit on `BoxSummary`, and the four bundle inspectors show `turn = 60s` on a timed box and nothing at all on an ordinary one. The coverage report reads its turn budget as time when every box in the project agrees on a unit, and the sweep ticks a timed box itself, since the harness is the host.
  
  The compiler refuses a `seconds` that is not a positive integer, and warns about a timed box whose every card says `redraw: "always"`, since nothing in it then rests and being timed buys the box nothing. `turnSpan` in `model` is the one conversion the four surfaces quote.
  
  Corpus first, as ever: six cases and corpus version 5, passing in all four runtimes.
- 73db45c: The installation contract: what an author may not break (design/engine-server.md 4.11, net 1).
  
  A new shard kind, `contracts/<installation>.storyletcontract`, JSON5 and canonical like every other. A venue is provisioned against NAMES - the hands its stations deal, the boxes its scheduler ticks, the properties its clocks drive, the fields its crew and its bridges read - and a rename that reaches the venue is a dark kiosk on the night. So the venue's server writes those names down, one file per installation, in its own folder because its owner is the venue and not the author, and `validate` refuses a build that breaks one.
  
  `ContractShard` in `model`, `SourceProject.contracts` in the compiler, and `contractIssues` in ops, which raises an ERROR for each break: a contracted hand gameId that no longer exists, a contracted box whose turn is no longer that many seconds (or is no longer timed at all), a contracted property that has gone or whose type changed, a contracted card field no box declares any more, and two files claiming the same installation. Every message names the dependency and the venue, because a refusal that does not say who cares is one that gets worked around. Each is anchored to the shard that would fix it wherever the entity is still there to be fixed, and to the contract when the name has gone entirely.
  
  Property paths use the engine's own address grammar with no `@` ("world.time_wall", "story.visits"), which is how `listProperties()` prints them, and the owner segment is accepted as either the gameId or the internal id. A property may be written as a bare path or as `{ path, type }`; only the second form can catch a type change, which is the break that costs a producer most.
  
  **The contract never compiles.** It is project-side config like `coverage` and `export`: the server does not need its own contract back, it needs the bundle to still honour it. It merges as one atomic file, because the server rewrites it whole from provisioning and interleaving two halves would synthesise a contract no venue was ever provisioned against.
  
  `contractNotes` is the one derivation of "what depends on this entity", so `storyletengine contract show`, the editor's quiet line and the errors cannot come to disagree. The server that writes these does not exist yet: a project either has none, which is the normal state and changes nothing, or one written by hand.
  
  A box may still be CALLED contracts - Port Meridian's is - so the registry is recognised by extension inside that folder, not by the folder alone.
- 73db45c: Park one flow, and price a load before you take it (design/engine-server.md 4.1 and 4.9).
  
  `Engine.saveFlow(id)` takes one flow's state and `openFlow(id, { restore })` opens that name as it was. An option on `openFlow` rather than a `restore` verb, because restoring INTO a running flow is the trap replace semantics set. Closing a parked flow releases its shared claims, so a card it held can be dealt elsewhere while it is away; on the way back, a shared card the world has since given out is dropped as `claimed-elsewhere` rather than double-claimed.
  
  `previewLoad(envelope)` and `previewFlowRestore(id, save)` say what a restore would change without changing it, and `loadGame` now returns the same `LoadReport` (new, in `model`): cards evicted and why, cooldowns and spent entries for cards the build no longer has, properties dropped, defaulted or retyped, and `version` / `hash` drift, which used to load in silence. A save for another project is still the one refusal.
  
  A load also prunes what it reports now: an undeclared property, a cooldown for a deleted card, and a saved value that no longer fits its declaration are dropped rather than carried into the next save.
- c561a76: `valueAddresses(bundle)`: the owner segment of a tag's property address, box-qualified where it has to be (design/engine-server.md 4.4).
  
  Every other owned scope names its owner with a gameId that is unique across the bundle. A TAG's is unique only within its group, and a group's only within its box, so a harbour box and a cellar box may each have a `docks`, and `value.docks.danger` named two stores at once. The rule now: `value.<boxGameId>/<tagGameId>.<name>` wherever a tag gameId repeats in the bundle, with the slash INSIDE the owner segment so an address still splits into three on the dot and every parser keeps its shape; the qualified form is accepted always, the short form only while one tag carries that gameId, and refused rather than guessed at when more do.
  
  `valueAddresses` returns the three answers that rule needs: `print` (tag id to the segment an address shows), `accept` (every segment an address takes, back to the tag id) and `repeated` (a gameId more than one box uses, to its candidates). `ambiguousValueAddressMessage` is the refusal's wording, candidates and all, because "that names two tags" without them leaves a host reading a bundle it did not write to find out which boxes.
  
  It is here rather than in the runtime because two programs answer the same question from different sides: the engine builds its owner index once from the bundle it was given, and the Board draws the same addresses straight off the bundle to label its state strip. Two implementations would drift, and the drift shows up as an address the editor prints and the engine refuses, which is the fault the whole gameId pass exists to remove. The three native runtimes mirror it, held by the corpus.
  
  The compiler refuses a `/` anywhere in an effective address. A pinned gameId could never contain one (the address grammar has always refused it) and `gameIdify` cannot produce one; an entity with neither a gameId nor a title takes its own id, and an id is not shape-checked, which was the one route a slash could reach a bundle by and split an owner segment in two.
- 73db45c: The durability axis: `durable` on a declaration, a deck and a card (design/engine-server.md 4.2).
  
  `shared` says whose a value is WITHIN a run. `durable` says whether it survives the run at all, and the two are independent: shared and durable is the installation's memory (trolls defeated since it opened), per-flow and durable is the player's pocket (visits, allegiance, what they earned).
  
  `PropertyDecl.durable` is valid wherever `shared` is, and is a compile error on a `@world` declaration for the reason `shared` is: `@world` is the game's own state, and how long the game keeps it is the game's business.
  
  `Deck.durable` and `Card.durable` mean one thing: the card's `redraw: "never"` spend survives the run. A card takes its deck's flag unless it sets its own, exactly as `shared` already works between the two. Only `"never"` can cross a run boundary, for the reason only `"never"` crosses the flow boundary in shared-scarcity 9.3.2 - a finite cooldown is an absolute turn of a box clock, and the clock resets with the run - so `durable` on any other redraw is a compile warning, said on the card that set it, and a durable deck with nothing spent for good in it is warned about once, on the deck.
  
  **The runtime is INERT.** The engine partitions by `shared` alone and never reads the flag. Durability is what a server does at a run boundary, entirely on the public surface: read the declarations, lift the values with `getProperty` and the spends out of `saveGame`, then put them back with `setProperty`, `openFlow(id, { restore })` and `markTaken`. No corpus case, because nothing about play is different.
  
  The four bundle parsers carry the flag so the four inspectors can report it: `describeBundle` marks a durable declaration with `durable: true` on `PropertySummary` and counts a box's durable cards as `BoxSummary.durableCards`, and each inspector shows "(durable)" on the property row and "durable cards N" on the box's counts line.
- 73db45c: A hole filled from a property: the hand that moves (design/engine-server.md 4.6).
  
  A hand's `chosen` value, or a standalone hand's `rule.bindings` value, may be a property reference (`"@hand.zone"`, `"@story.where"`, `"@world.place"`) instead of a tag. The engine resolves it at ask time and binds the hole to the tag the value names, so moving the Elder to the forest is `setProperty("hand.the-elder.zone", "forest")` and the next deal follows: forest-tagged cards become available at his hand, village-tagged ones are evicted with reason `tags`. No new verb, no new save shape, no new trace kind, and the on-disk form is still a plain string, so the canonical serialiser and the shard merge are untouched.
  
  The semantics are `boundBy`'s, word for word, applied per hole rather than per group: a value naming no tag leaves the hole UNBOUND, which is a wildcard, with a `diagnostic` rather than a silently empty hand. The added scope is `@hand`, the asking hand's own declared state, read from the flow's merged view BEFORE tag composition, so a movable hole can never depend on the tags it is choosing; `shared: true` on the declaration moves the hole for every flow and a per-flow one moves it for that flow alone.
  
  The compiler validates the reference as it validates `boundBy`: it must name a property this hand or its template declares (or a declared `@story` / `@world` one), of type string or enum, and an enum whose values can never name a tag is an error while one that may hold a stray value is a warning. `place` cannot be filled this way (it is the hand's own name), and neither can a hand template's own bindings, which are the same for every instance.
  
  `describeBundle` reports a hand's movable holes as `movable: [{ group, from }]` on `HandSummary`, and `parseHoleRef` / `isHoleRef` in `model` are how the string is read.

### Patch Changes

- 4ad8933: `LoadProperty.path` is documented as the gameId form (design/engine-server.md 4.4).
  
  No type changed. What changed is what the string in it says: a load report's property address now names its owner by gameId (`box.village.mood`), the way `listProperties()` prints it and the way `getProperty` and `setProperty` take it, where all three used to say the owner's internal id. The doc comment carried a note that the gap was uniform and would be closed by 4.4 across all four runtimes; it has been, so the note is replaced by the rule. An owner the build no longer has keeps the id the save carried, since there is no gameId left to give it, which is the rule the eviction list beside it has always used.

## 0.2.0

### Minor Changes

- d7e55c9: `@world` declarations carry an optional `writable` flag (`writable: false` is the story's promise that only the game moves the value), name for name with Patter's `HostScopeDecl.writable`. The compiler refuses a card that writes such a property and every runtime refuses one at run time; Storyletter shows it as the Read-only switch.
