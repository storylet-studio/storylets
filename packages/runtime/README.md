# @storylet-studio/runtime

The Storylet Engine **JS reference runtime**: the Engine and Flow surface of [the bundle format](https://storylets.dev/format/bundle/) section 5 - the engine (`openFlow` / `getFlow` / `flows` / `closeFlow` / `reset` / `saveGame` / `loadGame` / `saveFlow` / `previewLoad` / `previewFlowRestore` / `subscribeTrace` / `log` / `clearLog` / `getProperty` / `setProperty` / `listProperties` / `listBags` / `sharedClaims`) and the flow it hands back (`peek` / `deal` / `dealMany` / `board` / `outcomes` / `play` / `advanceTurns` / `listBoxes` / `listProperties` / `listBags` / `log` / `subscribeTrace`), implementing the dealing semantics of section 3 exactly.

Held to the conformance corpus (`@storylet-studio/conformance`): every behaviour here is pinned by a case with hand-written expectations, and the native ports must reproduce this runtime's results bit-for-bit where the PRNG is involved (mulberry32, `src/prng.ts`).

`STORYLET_ENGINE_VERSION` is this runtime's version, as in its `package.json`. Something that ships apart from the engine checks it at start-up with `versionInRange(STORYLET_ENGINE_VERSION, "1.0.0", "2.0.0")` (at least the first version, below the second).

## One registry per game

Every property value lives in a `ScopeRegistry` (`@wildwinter/scoperegistry`), one per game. Pass the game's as `new Engine(bundle, { registry })` to share it with any other engine (Patter, say): the engine registers `@story` under `story` and every other bag under a key starting `storylets/`, the host scopes the bundle declares (`@world`, `@player`, ...) are the game's to register, and `saveGame()` leaves the values to the game, which saves the registry once. Without one the engine makes its own registry, self-backs every host scope you don't bind through `hostScopes`, and `saveGame()` carries every value, so one call is still the whole run. Version 1 envelopes still load. See [Running it with Patter](https://storylets.dev/play/with-patter/#one-registry).

## The helpers: `@storylet-studio/runtime/helpers`

The engine deals cards; nothing in it touches a file, a socket, or the DOM. Everything that does is in a second entry, `@storylet-studio/runtime/helpers`, so the engine stays the pure, corpus-pinned thing every port is transliterated from, and a game that wants none of it never loads it. (Until 1.1.2 this was a separate package, `@storylet-studio/play-helpers`.)

Each helper has a counterpart in the Unity, Godot, and Unreal runtimes under the same name, so an integration reads the same in every engine (`scripts/check-runtime-api-parity.mjs` holds all four to it).

- **The save boundary**: `saveState` / `loadState` over the parsed file, `serializeState` / `deserializeState` over text. Patterplay's pairing, so a project running both engines saves and loads the same way in each. The `.storyletsave` string form of a whole run: the shared state plus every flow. Your game decides where the bytes go; this decides what they are.
- **The state logger**: `createStateLogger`, `snapshotState`, `diffState`. A running account of what the story changed, as it changes, for a debug overlay or a console. `createKernelStateLogger` is the product-agnostic core if you are mounting your own bags.
- **Live Link**: `createLiveLink`, `applyLiveBundle`. Joins a running game to Storyletter over a loopback WebSocket, so the editor's Board shows the real run, and a save in the editor swaps the new bundle in underneath it without a restart. Attach the **engine**, not a flow: the link discovers your flows itself and announces them as they open and close. See [Live Link](https://storylets.dev/play/live-link/).
- **The examiners**: `createPropertyInspector`, `createBundleInspector`. A DOM panel showing live state, the run log, and what a bundle offers. The web equivalent of the Runtime State window each engine runtime ships.
- **`createWorldContainer`**: a ready-made `@world` resolver (or any host scope's, by token) for a game with no state store of its own to bind, as `hostScopes: { world: container.resolver }`.

```ts
import { Engine } from "@storylet-studio/runtime";
import { createLiveLink, serializeState } from "@storylet-studio/runtime/helpers";

const engine = new Engine(bundle, { seed: 7, log: true });
const flow = engine.openFlow("main");

// Debug builds only: inert when no editor is listening, and it never throws
// into your game.
const link = createLiveLink({ build: bundle.content.hash, project: "My Game" });
link.attach(engine);

const saved = serializeState(engine);   // hand the string to your save system
```

For a page with no build step, `dist/storyletengine.min.js` is the engine and the helpers in one classic script that defines a `StoryletEngine` global.

The demo in [`demo/`](./demo) wires all of it together against the Hamlet bundle and is the shortest complete example.

Full documentation: [storylets.dev/play/javascript](https://storylets.dev/play/javascript/)
