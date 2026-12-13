---
title: JavaScript
description: Play a .storyletsc bundle in a browser or Node app with the reference runtime, from install and load to deal, play, save, and the in-page dev tools.
sidebar:
  label: JavaScript
---

<p><img class="sy-engine" src="/plugin-javascript.svg" alt="" width="48" height="48" />The reference runtime, in pure TypeScript, with no DOM, no filesystem, and no engine. It runs in any browser or Node app, and every native port reproduces its results exactly.</p>

## Install

Download the JavaScript zip from the [download page](/download/). It includes one package and a
drop-in:

- **`@storylet-studio/runtime`** is the interpreter. It's pure, so it embeds anywhere,
  whether a browser, a server, or a test harness.
- **`@storylet-studio/runtime/helpers`**, in the same package, is everything that touches the
  browser or the host, meaning the save-file plumbing, the state logger, the in-page property
  examiner, and the bundle inspector. Import it only where you want those.
- A browser drop-in, `storyletengine.min.js`, is the runtime and the helpers in one
  classic script that defines a `StoryletEngine` global. Two script tags and no build step:

  ```html
  <script src="storyletengine.min.js"></script>
  <script>
    const engine = new StoryletEngine.Engine(bundle, { seed: 7 });
    const text = StoryletEngine.serializeState(engine);   // the save helpers are on it too
  </script>
  ```

The package folder has a `dist/` with the engine (`index.js`, `index.cjs`, `index.d.ts`) and
the helpers (`helpers.js`, `helpers.cjs`, `helpers.d.ts`). Copy the folder into your project
and import from it with your bundler, or with a plain path import. The zip's builds have
everything they need built in, so nothing else has to be installed. The package is also on npm
as `@storylet-studio/runtime`, and the drop-in is on a CDN, straight from the npm package:

```html
<script src="https://unpkg.com/@storylet-studio/runtime/dist/storyletengine.min.js"></script>
```

```js
import { Engine } from "@storylet-studio/runtime";
```

### npm or the zip

The two are built differently in one respect, which is how they handle the registry, the
store every engine in your game keeps its properties in (see
[Running it with Patter](/play/with-patter/)).

- **From npm**, the packages take `@wildwinter/scoperegistry` as a peer dependency, so your game
  and every engine in it, Patter's included, share the one copy in your install. npm installs it
  for you; with a package manager that doesn't install peer dependencies, add it yourself
  (`npm install @wildwinter/scoperegistry`). If two packages ever need versions that can't be one
  copy, the install stops and says why.
- **From the zip**, and in the drop-in, each build has its own registry built in, because
  there is no install to share one from. A game with only this engine won't notice. A game that
  also runs Patter from its zip or its drop-in has one registry per engine, so for two engines
  sharing one store, install both from npm.

## Load a bundle

The runtime takes a parsed bundle object. It does no I/O, so load the `.storyletsc` however
suits you: `fetch()` it, `import` it, or read it from disk in Node.

```js
const bundle = await fetch("the-hamlet.storyletsc").then((r) => r.json());
```

## Build an engine, open a flow

```js
const engine = new Engine(bundle, { seed: 7, log: true });
let flow = engine.openFlow("main");
```

The engine is the world. It holds the bundle, the shared state, and your game's host
scopes (`@world`, and any others the project declares). Every play call lives on a **flow** (one playthrough) opened by name. A
single-player game opens `"main"` and never thinks about it again. An experience with many
participants opens one flow each, all over the same shared world
([the sharing rules](/play/world-state/)). Re-opening a name replaces that flow with a fresh
one, and a closed flow's handle refuses every call.

`new Engine` throws if the bundle is one this runtime can't read: an unknown schema
(`unsupported bundle schema`), or a project map whose rules the bundle breaks
(`bundle refused:`, naming every problem). Nothing is registered or changed when it does.

`seed` defaults to 0 and seeds each flow's own generator (override per flow:
`openFlow("bob", { seed: 3 })`), so the same seed always deals the same cards. `log: true`
keeps each flow's trace events so you can read them back later (capped at 1000, oldest
dropped first; `{ cap: n }` sets your own). It's off by default, and with no subscribers and
no retained log the flow does no trace work at all.

`hostScopes` binds your game's own state, one resolver per scope the project declares:

```js
const engine = new Engine(bundle, {
  hostScopes: { world: { get: (name) => state[name], set: (name, value) => { state[name] = value; } } },
  onError: (e) => console.warn(e.kind, e.node, e.message),
});
```

Leave a scope out and the engine backs it itself, from its declared defaults
([Your game's state](/play/world-state/#binding-it)). `onError` hears about every problem the engine
played through, both a condition it couldn't evaluate and a problem with how it was set up
(`kind: "setup"`), such as a token the bundle doesn't declare or an option it doesn't take,
which is reported as the constructor ends. Without one, each goes to `console.warn`.

`onRefit` hears what a refitting load put back. When a game loads its own registry with
`registry.load(saved, { refit: true })`, any saved value that no longer fits its declaration
(an enum value, a stage or a flag deleted since the save) goes back to its default. The engine
passes on its own share as `{ scope, name, value }`, with what the save held, at the moment it
claims them, which is as it's built, as a flow opens, and after `loadGame`. Without one, each goes to `console.warn`.

## Deal, peek, outcomes, play

```js
// Deal every hand. Returns what was dealt, keyed by hand gameId. Each hand becomes the
// top of everything eligible; a card it holds wins a tie, so equals don't swap.
const dealt = flow.dealMany();

// Or one hand by name.
const cards = flow.deal("the-inn");

// What's out right now, across the whole board or one box's hands.
const board = flow.board();
const barks = flow.board("barks");

// Look at what a box would deal, without dealing anything.
const looks = flow.peek("village", { area: "forest" }, 3);
```

A dealt card is `{ id, gameId, title?, purpose?, fields? }`. `fields` is your handoff: the
scene id, the animation reference, whatever the box's card template declared.

`fields` holds only what the card sets, so a card that leaves a field out doesn't carry its
default. To get every declared field, filled from its default where the card is silent:

```js
import { effectiveFields, fieldDecls, compareStages } from "@storylet-studio/runtime";

const decls = fieldDecls(bundle, "village");          // the box's card template
const values = effectiveFields(decls, card.fields);   // every field, defaults filled in
const act = decls.find((f) => f.name === "act");      // a quality field
if (compareStages(act, values.act, "act-1") >= 0) { /* at or past act-1 */ }
```

`outcomeFieldDecls(bundle, box)` is the same for outcome fields, and `fieldValue(decls,
values, name)` reads one. `compareStages`, `stageIndex` and `nextStage` order a quality's
stages outside a condition, from a ladder or the declaration that carries one.

Ask for outcomes when you're about to show them, because a dealt card doesn't carry them:

```js
for (const o of flow.outcomes(card.id, "the-inn")) {
  if (o.available) offer(o.title ?? o.gameId, () =>
    flow.play(card.id, o.gameId, "the-inn"));
}
```

A card with no outcomes gets an empty list. Play it with `""` once your game has shown it,
`flow.play(card.id, "", "the-inn")`, and it counts as played, so its cooldown starts, it
leaves the hand, and nothing is written.

An outcome view is `{ id, gameId, title?, purpose?, fields?, available }`. Its `fields` are
the outcome's own handoff, there when the box declares outcome fields, such as the line to
show once the press lands.

`play` throws before changing anything if the outcome is gated shut or the card isn't in that
hand. You can only play a card that's on the board.

## Your game's state

```js
flow.setProperty("world.time_of_day", "night");   // write before you deal
flow.getProperty("story.reputation");
flow.listProperties();                             // every declared property: path, type, value, default

flow.advanceTurns("village", 1);                   // one box's clock
flow.turn("village");                              // read it
flow.listBoxes();                                  // every box: id, gameId, title, turn
```

[Your game's state](/play/world-state/) has the paths, and when to write them.

## Save and load

```js
const envelope = engine.saveGame();   // a plain object: the whole run, every flow
const report = engine.loadGame(envelope);
const again = engine.getFlow("main"); // loadGame rebuilds every flow: re-take your handles
```

### Look before you load

A load is forgiving. A card your edit deleted drops off the board, a property you added takes
its default, and a save from an older build goes in without a word. `previewLoad` tells you
what a load would lose before you commit to it, and changes nothing. `loadGame` returns the
same report after loading.

```js
const report = engine.previewLoad(envelope);
if (!report.exact) {
  console.log(report.evicted);              // cards that will not go back, and why
  console.log(report.defaultedProperties);  // declared here, absent from the save
  console.log(report.version);              // { saved, bundle } - drift is reported, not refused
}
```

Both calls refuse a save for a different `project`, or in a save schema this runtime doesn't
read. `loadGame` also refuses content that names another engine's scope when no engine on the
registry provides it.

### Parking one flow

`saveFlow(id)` takes one flow's state (not the whole engine) and `openFlow(id, { restore })`
puts it back. Closing the flow in between is what releases the cards it was holding, so
another flow can be dealt them while it's away. On the way back, a shared card somebody else
now holds is dropped and reported.

```js
const parked = engine.saveFlow("visitor-7");
engine.closeFlow("visitor-7");            // the claims are released here

const report = engine.previewFlowRestore("visitor-7", parked);   // optional; changes nothing
const flow = engine.openFlow("visitor-7", {
  restore: parked,
  onRestoreReport: (r) => console.log(r.evicted),
});
```

An engine built on its own carries every property value in its envelope, its self-backed host
scopes included, so the two lines above are the whole run. A host scope you bind to a resolver
is your game's state, and your game saves it ([why](/play/world-state/)). A game that hands the engine
its own registry saves that registry once, beside the envelope
([Running it with Patter](/play/with-patter/#one-registry)). For files, the helpers give you
the string boundary, which wraps the envelope together with your world values:

```js
import { Engine } from "@storylet-studio/runtime";
import { serializeState, deserializeState, createWorldContainer } from "@storylet-studio/runtime/helpers";

const world = createWorldContainer(bundle);                  // or bind your own resolver
const engine = new Engine(bundle, { seed: 7, hostScopes: { world: world.resolver } });
let flow = engine.openFlow("main");

const text = serializeState(engine, world.values());   // write this to a .storyletsave
deserializeState(engine, text, { world });            // read one back, the world half first
flow = engine.getFlow("main");                         // and RE-TAKE your handles: a load rebuilds every flow
```

Passing `world` puts the saved world into your container before the engine loads, because the load
checks every card it puts back in a hand against the world as it will be, and drops one whose
condition no longer holds. A refused load leaves the container as it was. If you keep @world
yourself, `deserializeState` returns the values instead, and you apply them before loading.

Two things about that last line. The `flow` you held before the load is now inert, so
you must take a fresh one. And take it with `getFlow`, **not `openFlow`**, because `openFlow`
on an id that exists *replaces* it, which here discards the hand the file just restored, and
you find out later when `play()` refuses the card as not dealt. The engine can tell you
when that happens. Pass `onReplacedFlow: (id, dealt) => console.warn(...)` in its
options during development, and leave it unset in a shipped game.

A foreign, malformed, or wrong-project blob is refused, so a bad file can't corrupt a run.

## The trace

```js
const unsubscribe = flow.subscribeTrace((event) => console.log(event));
```

Events are `deal`, `peek`, `evict`, `play`, `write`, `turns`, and `diagnostic`. A `deal` or
`peek` event lists every card that was considered and why it was or wasn't dealt (`dealt`,
`capped`, `cooldown`, `deck-gate`, `tags`, `condition`, `priority`, `claimed`,
`claimed-elsewhere`, `taken`). A `write`
carries the path and the previous value, so a log line reads "0 -> 1".

Everything an event names, it names by **gameId**: the hand, the box, the played card, the
evicted card, and every card in an ask's verdicts. So a trace reads back against the shards
you wrote, and a tool over it needs no translation table of its own.

If you created the engine with `log: true`, `flow.log()` gives you the same events, each
stamped with a sequence number and the turn of the box it happened in. The log lives for the
flow and never rides a save. The durable play history is in the save's `playLog`.

When you run several flows, **`engine.log()` is the run's log**, every flow's events in one
order, each entry carrying the `flow` it happened in. You want it because a flow's own log
can't show a story action in *another* flow changing shared state, so that participant's value
changes with nothing in their log to explain it. `engine.subscribeTrace((flowId,
event) => ...)` is the same stream live, and `engine.clearLog()` drops the retained one.

## Dev tools

```js
import {
  createPropertyInspector, createBundleInspector, createStateLogger,
} from "@storylet-studio/runtime/helpers";

createPropertyInspector(engine, flow, { container: document.getElementById("state") });
createBundleInspector(bundle, { container: document.getElementById("bundle") });
```

The property examiner shows and edits a running flow's state, turns, and board, with
**Save state** and **Load state** buttons. The bundle inspector shows what a bundle offers your
code, with no flow running. Leave both out of a shipping build. [Dev tools](/play/dev-tools/)
describes what each one shows.

The same package ships `createLiveLink` and `applyLiveBundle`, which connect the running game
to Storyletter, so saves reach the run without a restart while the Board shows the game's
deals. [Live Link](/play/live-link/) has the wiring and the protocol.

## Which Storylet Engine is this?

**`STORYLET_ENGINE_VERSION`** is the runtime's version, as in its package (`"1.0.0"`). A game, a tool or an
extension that ships apart from the engine checks it at start-up with
**`versionInRange(STORYLET_ENGINE_VERSION, "1.0.0", "2.0.0")`**, which passes for at least the first version and
below the second, by semantic-version order. Every runtime has the same pair, and Patterplay has its own.

## The Board demo

The repository has the JavaScript Board demo, in `packages/runtime/demo`. It's the whole
play loop as one clickable page, with every hand a labelled group of card buttons, outcomes
revealed beneath the open card, a transcript, and both examiners mounted beside the board. Its
README has the two commands that build and serve it. It isn't in the zip or the npm package.

The Unity, Unreal, and Godot runtimes have the same Board demo, with the same content, the
same control labels, and the same transcript, each in its own engine's idiom.

**The Hamlet on the web** is the second demo, the same project with [Patter](https://patterkit.dev)
performing each card's dialogue, two engines in one game. It ships as a project zip on the
[download page](/download/#the-hamlet-patter-version-two-engines-in-one-game); `src/world.js` is the world both
engines share and `src/main.js` the game around them, handing each card to Patter, and [Running it with Patter](/play/with-patter/) explains the handoff.

## Next

- [Dev tools](/play/dev-tools/) covers what every runtime shares.
- [Compatibility & conformance](/compatibility/) explains why it matches the other engines
  exactly.
