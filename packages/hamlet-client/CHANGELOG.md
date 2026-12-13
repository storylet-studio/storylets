# Changelog

The Hamlet client is released by tagging `hamlet-vX.Y.Z`, which builds it and attaches one zip to the matching GitHub Release, with `make_latest: false` so it never takes Storyletter's Latest badge from electron-updater. The release job reads the section for the tagged version out of this file.

## [Unreleased]

### Changed

- **The Hamlet (Patter Version) on Patterplay 1.1** (web 1.1.3, Godot 1.1.2, Unity 1.1.1, Unreal 1.1.2), in place of 1.0.5. The Unreal project now packages a Game target, and a bundle reimports from the Content Browser again. Nothing changes how the Hamlet plays.

## [1.0.2] - 2026-11-21

### Changed

- **The Godot, Unity and Unreal projects on Patterplay 1.0.5**, in place of 1.0.3 (Godot) and 1.0.1 (Unity and Unreal), so a C# Godot game built from the demo no longer crashes as it quits. Nothing changes how the Hamlet plays.

## [1.0.1] - 2026-11-10

### Changed

- **The Hamlet on the Storylet Engine 1.0.1 and Patterplay 1.0.1 everywhere**, in place of 1.0.0, so the Unreal project builds with both plugins on one expr kernel. Nothing changes how the Hamlet plays.

## [1.0.0] - 2026-11-08

### Changed

- **The Hamlet 1.0, on the Storylet Engine 1.0.0 and Patter 1.0.0 on every host**, in place of 0.17.0 and 0.46.0, and the cross-host saves, regenerated on them, come out unchanged. Nothing changes how the Hamlet plays.

## [0.11.0] - 2026-11-06

### Changed

- **Live Link reconnects on every host.** The Storylet Engine 0.17.0 and Patterplay 0.46.0 both try the editor again when it restarts or turns its link on after the game started, by one rule, so the Hamlet's two links come back together. Nothing changes how the Hamlet plays.

## [0.10.4] - 2026-11-05

### Changed

- **Every host runs Patter 0.45.0**, in place of 0.38.0, and the cross-host saves are regenerated on it (Patter's save format 4). Nothing changes how the Hamlet plays: every host shows a scene as a transcript with a Continue button.

## [0.10.3] - 2026-10-30

### Changed

- **Every host runs Patter 0.38.0**, in place of 0.37.0. Nothing changes how the Hamlet plays.

## [0.10.2] - 2026-10-30

### Changed

- **Every host runs Patter 0.37.0**, in place of 0.36.0. Nothing changes how the Hamlet plays.

## [0.10.1] - 2026-10-29

### Changed

- **Every host runs Patter 0.36.0**, in place of 0.35.0. Nothing changes how the Hamlet plays.


## [0.10.0] - 2026-10-29

### Changed

- **Every host runs the Storylet Engine 0.15.0 and Patter 0.35.0.** The Unreal Hamlet builds again: it binds the world through Patterplay's `Create(Bundle, HostScopes)` and saves with `SerializeState` and `DeserializeState`.
- **The Patter project names its start scene**, the gate, where the Hamlet already opens; the bundle is re-exported with Patter's CLI 0.14.0.
- **Both engines bind the shared world through `hostScopes`** (`{ world: world.resolver }`), the one option each runtime now takes for a game's own scopes, in place of the retired `world` option. The bundles are re-exported as `storylets/bundle@2`.

### Fixed

- **The save carries @world in the Storylet half's file, and the helper puts it back.** The Hamlet saved @world beside both engines' halves and restored it by hand; it now rides in the `.storyletsave` text and the load hands the helper its world, so the example shows the call a game should make. The same on all four hosts, and the cross-host saves were regenerated. A save from an earlier version loads without its @world.
- **A save holds the hand on screen.** Every host dealt the place's hand each time it drew the screen, after the game had saved, so a save never held the hand the player was looking at and a load dealt a different one. The hand is now read from the board, and only the game's actions deal (arriving, a card played, time passing), in all four hosts.
- **A refused load leaves the game as it was.** A save the engine refused still replaced the world first; the old world now goes back.

## [0.9.1] - 2026-10-27

### Fixed

- **The projects in the zips validate clean.** The Hamlet's Storylet projects carried a canvas position for a card that had left its deck, so Storyletter warned about it on open; it is gone. The Patter project's compiled bundle predated Patter 0.13's compiler, so `patter validate` and Patterpad called it stale; it is re-exported with the current Patter. Neither changed how the Hamlet plays.

## [0.9.0] - 2026-10-22

### Changed

- **Patterplay 0.34.0 in every host.** The web client, and the Godot, Unity and Unreal zips, which were on 0.32.0: one Patter version everywhere again. None of Patter's changes since changes how the Hamlet plays.
- **The Storylet Engine 0.14.0 in all four hosts**, which no longer carries extension settings. The Hamlet takes none, so it plays as it did.

## [0.8.0] - 2026-10-19

### Changed

- **Patterplay 0.32.0 in every host.** The web client, and the Godot, Unity and Unreal zips, which were on 0.30.0: one Patter version everywhere again. A card finds its Patter scene by Patter's own rule (the scene's address first, then its internal id), and in the web client an off-screen or voice-over speaker reads as Patter names it, "Tam (O.S.)".

## [0.7.0] - 2026-10-18

### Changed

- **Patterplay 0.30.0 in all four hosts.** The web client, and the Godot, Unity and Unreal projects, pin Patter's released 0.30.0 in place of 0.28.0, on the same expression kernel. Patter's additions since come with it, among them Patter extension values and game data on options; none changes how the Hamlet plays.
- **The Storylet Engine 0.13.0 in all four hosts**, which can carry Storylet extension values. The Hamlet takes none, so it plays as it did.
- **The cross-host saves are current.** The two saves the web client writes for the other hosts' tests were regenerated on these versions, and came out the same.

## [0.6.0] - 2026-10-18

### Changed

- **Patterplay 0.28.0 in all four hosts.** The web client, and the Godot, Unity and Unreal projects, pin Patter's released 0.28.0 in place of 0.23.0, on the shared expression kernel `k1a333a0e`, the one the Storylet Engine now ships. Patter's additions since come with it, among them saves that are put back to a default where a stage or value has gone; none changes how the Hamlet plays.
- **The Storylet Engine 0.12.0 in all four hosts**, on the same kernel as Patterplay 0.28.0.
- **The cross-host saves are current.** The two saves the web client writes for the other hosts' tests were regenerated on these versions, and every host loads both.

## [0.5.1] - 2026-10-10

### Changed

- **Patterplay 0.23.0 in all four hosts.** The web client, and the Godot, Unity and Unreal projects, pin Patter's released 0.23.0 in place of 0.19.0, on the same expression kernel `k492cf234`. Patter's additions since come with it; none changes how the Hamlet plays.
- **The cross-host saves are current.** The two saves the web client writes for the other hosts' tests were regenerated on these versions (a pending choice's prompt now carries Patter's `padAfter`), and every host loads both.
- **The Unreal project builds on Unreal 5.8 as well as 5.7.** Patterplay 0.19.0's bundle reader did not compile on 5.8, and neither did the project's own `@world` load; both read a JSON object's keys in a way 5.8 changed, and both now build on either.

## [0.5.0] - 2026-10-06

### Changed

- **Patterplay 0.19.0 and the Storylet Engine 0.11.1 in all four hosts.** The web client, and the Godot, Unity and Unreal projects, pin Patter's released 0.19.0 in place of 0.14.0, on the shared expression kernel `k492cf234`. Patter's play rules since 0.14.0 come with it: an option greyed out by its condition cannot be chosen, and a choice whose every option is greyed out runs dry.
- **The cross-host saves are current.** The two saves the web client writes for the other hosts' tests were regenerated on these versions, and every host loads both.

### Fixed

- **The Godot project shows each option's words.** It read the option text Patterplay 0.17.0 moved into the option's `prompt`, so on a newer Patterplay every option showed its id.
- **The Godot project frees both engines when the game goes.** Its `@world` resolver held the game object, which holds the engines, so neither was ever freed.

## [0.4.1] - 2026-09-30

### Added

- **The game plays the Patter version of the Hamlet**, `examples/the-hamlet-patter.storylets`: the same cards as the Hamlet, paired with `the-hamlet.patter`, publishing to `storylet-dist/the-hamlet-patter.storyletsc`, which the three engine demos copy too. The Hamlet itself, Storyletter's first example, stays free of Patter.
- **Both source projects are in the zip**, under `projects/`: `the-hamlet-patter.storylets` for Storyletter and `the-hamlet.patter` for Patterpad, side by side, paired, with what each publishes. Open either and it finds the other with nothing to set up: Storyletter checks every card against its scene and plays the scenes on its Board, and each app jumps to the matching card or scene in the other.

### Fixed

- **The zip plays from a double-click.** 0.4.0 and earlier drew an empty frame when `dist/index.html` was opened from the folder, because the page fetched its own bundle and a browser refuses that on a page opened from disk. The build now also writes the data as a plain script beside the page, which a browser does run, and the page falls back on it only when that fetch is refused, so a served page still plays the files beside it. The `index.html` at the top of the zip now opens the game in `dist/` rather than being a page with no script beside it.

## [0.4.0] - 2026-09-26

### Changed

- **The handoff is `@storylet-studio/with-patter` now.** `performance.js` is gone: the page loads the helper's browser drop-in (`with-patter.min.js`) and plays each card through its `Performer`, the same code as Storyletter's Board and playable page. The build checks the two bundles with the helper's `checkPairing`; the `@world` check stays in `scripts/pairing.mjs`. Nothing a player sees changes, and a save is the same shape on all four hosts, so one made here still resumes in Godot, Unity and Unreal, and theirs here.

## [0.3.0] - 2026-09-24

### Changed

- **Patterplay 0.14.0 in all four hosts.** The web client, and the Godot, Unity, and Unreal projects, pin Patter's released 0.14.0 in place of 0.12.0, beside the Storylet Engine 0.8.0. The Unity world is one Get and one Set on the expression kernel the two engines now share. Saves carry the new formats (Patter's version 3, `storylets/save@2`), and a save written by an earlier Hamlet still loads.
- **The cross-host saves are the current formats.** The two saves the web client writes for the other hosts' tests were regenerated on 0.14.0 and 0.8.0, and every host loads both, the mid-scene one included, which brings the conversation back with its choices.

## [0.2.0] - 2026-09-14

### Added

- **A card with no outcomes is played with none, in all four hosts.** The web client and the Godot, Unity and Unreal projects resolve the outcome a scene reached in four steps now: a `gameEvent`, else the outcome named on the option taken, else the card's only outcome, else no outcome when the card declares none, which plays it with `""`. A card with several outcomes that a scene ends without naming still stops with an error. The Hamlet's 17 cards all have outcomes, so none takes the new step today.

### Changed

- **The Storylet Engine 0.7.0 in all four zips, up from 0.4.1**: the browser drop-in, and the Godot addon, the Unity package and the Unreal plugin copied into their projects. Since 0.4.1 the runtime gained outcome fields, timed boxes, a hole filled from a property, parking and restoring one flow, and a report of what a load dropped; the runtime's changelog has the detail.

## [0.1.0] - 2026-09-04

### Added

- **A gated outcome greys its option, in all four hosts.** An option is offered only when Patter calls it eligible AND the Storylet Engine reports the outcome it leads to as available; the rest are shown unclickable with a reason. Nothing showed the storylet side's gate before, so a player could take a branch the engine would then refuse, and only the developer console said so.
- **The outcome a scene reached is resolved in three steps, last word wins**: a `gameEvent`, else the outcome named on the option the player took, else the card's only outcome. A card with one outcome needs no Game Data at all, which is ten of the Hamlet's seventeen scenes; a card with several is answered by labelling its options. The host throws, naming card and scene, when none of the three answers.
- **Three build checks for the rule**: an option that names no outcome and fires no event on a multi-outcome card, a name the card does not declare, and an outcome nothing can ever reach.


### Changed

- **Plain JavaScript, no build step.** The page is `index.html`, two script tags for the runtimes' browser files (`storyletengine.min.js`, `patterplay.min.js` from Patterplay 0.12.0, both carrying their save helpers) and three plain scripts, `world.js`, `performance.js`, `main.js`. `npm run build` only copies; esbuild and the bundled `hamlet.js` are gone.
- **The demo reads published bundles, not shards.** `examples/storylet-dist/the-hamlet.storyletsc` (Storyletter, Project Settings > Project > Publish) and `examples/patter-dist/the_hamlet.patterc` (Patterpad, the same) are committed, each at its editor's default place beside the project; the build copies them in and checks the pairing on them, and the three engine demos copy the same pair with no node step. Nothing compiles a project any more, which is how a game consumes a bundle, and the client lost its compilers, its source-level check and a short-lived watcher for it. `npm run serve` reads the two files fresh on every request: Publish, then refresh.

- **One Patter flow per performed box, never re-opened.** The host opened a fresh `performance` flow for every card, which restarted Patter's seeded random sequence and forgot its visit counts: Market Bustle showed the same shuffle entry every visit. The flow is now opened once, named after the box (`village`), found again with `getFlow` after a load, and each card is a `goto` on it. Same on all four hosts; the cross-host fixtures were regenerated with the new flow name.
- **The clock is no longer read-only**: `time_of_day` lost its `writable: false` in both projects, so a scene or a card may move time, and the four hosts no longer hold it read-only on the game's side either. The scene ends with a **Continue** button: the outcome plays, and the hands refresh, when the player has read what the scene said, instead of the instant it ended (which took a one-outcome scene's whole text with it).
- **Patter 0.11.0** (`@patterkit/runtime` ^0.11.0, `@patterkit/play-helpers` ^0.5.1): Patter's save now crosses engines, so the two cross-host fixtures this client writes for the Godot, Unity and Unreal demos were regenerated in the shared `patter/save@0` shape, and every host's mid-scene assertion now holds.


### Added

- **The joint demo.** The Storylet Engine choosing the beat, Patter performing it, one host, one `@world` resolver handed to both, one save that restores both engines and a scene paused mid-choice. The handoff is by name and validated in the build. Seventeen cards, seventeen stub scenes.
