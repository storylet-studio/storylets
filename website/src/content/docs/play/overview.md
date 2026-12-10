---
title: Playing in your game
description: Load a compiled bundle in JavaScript, Unity, Unreal, or Godot and deal your first hand with the Storylet Engine runtime for your engine.
sidebar:
  label: Overview
---

Your designers' cards reach the player through a Storylet Engine runtime. You publish the
project to one `.storyletsc` [bundle](/format/bundle/), drop it into your engine, and the
runtime loads it and deals from it. Your game asks for a hand, gets back ranked cards, shows
them however it likes, and plays the outcome the player picks.

There's one runtime per engine, for JavaScript, Unity, Unreal, and Godot. Every one is
checked against the same [test suite](/compatibility/), so the same bundle deals the same
cards everywhere, right down to the random draws. All four ship today.

## Pick your engine

| Engine | Language | What you get | Getting started |
|---|---|---|---|
| **JavaScript / Web** | TS/JS | A release zip with the runtime build, the play-helpers build, and a browser drop-in | [JavaScript](/play/javascript/) |
| **Unity** | C# | A package folder for `Packages/`, with a `.storyletsc` importer, the Runtime State window, and a demo project | [Unity](/play/unity/) |
| **Unreal** | C++ / Blueprint | A source plugin for `Plugins/`, with a `.storyletsc` factory, an editor state panel, and a demo project | [Unreal](/play/unreal/) |
| **Godot** | GDScript | An addon for `addons/`, with a `.storyletsc` importer, an in-game state panel, and a demo scene | [Godot](/play/godot/) |

Every runtime is a zip on [GitHub Releases](https://github.com/storylet-studio/storylets/releases),
linked from the [download page](/download/). The JavaScript runtime and its helpers are also
on npm. Nothing is published to UPM, Fab, or the Godot Asset Library. Each zip includes
everything it needs, licence and all, so you don't need a package manager.

## The shape of an integration

It's the same five steps in all four engines. Learn them once here and each engine page is
mostly install notes and the local spelling.

1. Load a bundle. Every engine imports `.storyletsc` files as assets, and a broken file still
   imports, with the error readable on the asset. A bundle the runtime can't read (a schema it
   doesn't know, or a project map whose rules the bundle breaks) is refused when you build the
   engine, with one error naming every problem, before anything changes.
2. Create an engine over the bundle, with a seed, and open a flow on it by name.
3. Deal a hand by name, or peek at a box by tag. You get back ranked card views, each with an
   id, a gameId, a title and purpose (unless the bundle was stripped), and the card's fields.
4. Read the card's fields and do whatever your game does with them. Play a scene, run an
   animation, put text on screen.
5. Ask for the outcomes, offer the available ones, and play the one the player picks. Its
   changes are written, the cooldown starts, and the clock advances. When the box declares
   outcome fields, each outcome has its own, so the line you show after the player picks it can
   come with the outcome. A card with no outcomes at all (a notice, a codex entry, a headline on
   a screen) is played with none. Pass `""` as the outcome once it has been shown.

Then save and load the whole run through one call.

All of this happens on a **flow**, one playthrough over the engine's world. You open one by
name (`"main"` is the usual name for a single-player game) and every play call lives on it.
One engine can run several flows at once, as parallel personal playthroughs over the same
shared state, which is what an interactive experience with many participants needs. A game
that wants one playthrough opens one flow and never thinks about it again.

## Your game's state

Before you deal, there's one thing to wire up. **`@world`** is the set of properties your game
owns and the story's conditions read. A game can declare others beside it, such as `@player`,
and together they're its **host scopes**. It works the same way in all four runtimes, so it has
[a page of its own](/play/world-state/). Read it before you pick an engine.

## The API, in one table

Names follow each language's idiom, but the surface is the same everywhere.

On the **engine** (the world):

| Call | Does |
|---|---|
| `new Engine(bundle, { seed, log, hostScopes, registry, onError })` | Build the engine. `hostScopes` binds your game's own scopes, one resolver per token (`{ world: ... }`), `registry` hands it your game's registry, and `onError` hears what it played through, set-up problems included. A bundle it can't read is refused here |
| `openFlow(id, { seed, restore, durable })` | Open (or replace) a named flow. All play happens on the flow it returns; `restore` opens it as it was, and `durable` opens it fresh with its [pocket](/play/world-state/#durable-state-that-outlives-a-run) in |
| `getFlow(id)` / `flows()` / `closeFlow(id)` | Find, list, and close flows; a closed flow's handle refuses every call |
| `reset()` | Close every flow and reseed shared state |
| `hotSwap(bundle, options)` | A new engine over an edited bundle, carrying the run; returns it with the load report ([Live Link](/play/live-link/#live-refresh)) |
| `saveGame()` / `loadGame(envelope)` | The whole run (shared state plus every flow) in and out. The load returns a report |
| `saveFlow(id)` | One flow's state on its own, to park a playthrough that is stepping away |
| `saveDurable()` / `loadDurable(memory)` | The shared [durable](/play/world-state/#durable-state-that-outlives-a-run) state, to carry into a new run. The load returns a report |
| `previewLoad(envelope)` / `previewFlowRestore(id, save)` | What that load would change, without changing it |
| `getProperty(path)` / `setProperty(path, value)` | Shared state and host scopes (`@world`, ...) only; a per-flow path is refused |
| `subscribeTrace(handler)` | Every flow's events, one stream, tagged with the flow id |
| `log()` / `clearLog()` | The run's retained log, if you asked for one: every flow's entries in one order, each naming its flow |
| `listProperties()` / `listBags()` | Every shared property, and the shared bags behind them |
| `sharedClaims()` | How many copies of each card the world's flows are holding (shared scarcity) |
| `registry` | The scope registry the engine reads, whether you handed it in or the engine made its own |

On a **flow** (one playthrough):

| Call | Does |
|---|---|
| `peek(box, criteria, n)` | Look at the top of a box through tag criteria, without dealing anything |
| `deal(hand)` | Deal one hand; returns its new contents. The hand becomes the top of everything eligible, so a newly eligible better card takes the place of a worse one; a held card wins a tie |
| `discard(card, hand)` | Take a card out of a hand without playing it: no outcome, no clock, no play count. Its Redraw starts |
| `dealMany(hands?)` | Refresh several or all hands, same rule; returns what was dealt, keyed by hand |
| `board(box?)` | The current contents of every hand, or of one box's hands |
| `outcomes(card, hand)` | This card's outcomes with availability, evaluated against current state, and each one's fields |
| `play(card, outcome, hand, { advanceTurns })` | Apply an outcome, or play a card that has none with `""` |
| `advanceTurns(box, n)` | Advance one box's clock |
| `turn(box)` | Read one box's clock |
| `listBoxes()` | Every box: id, gameId, title, current turn |
| `listProperties()` | Every declared property: path, type, value, default, enum values |
| `getProperty(path)` / `setProperty(path, value)` | Read and write state by path (the flow's merged view) |
| `subscribeTrace(handler)` | Stream every deal, peek, evict, play, write, turn, and diagnostic |
| `log()` / `clearLog()` | The retained flow log, if you asked for one |
| `saveDurable()` | This flow's durable state, its pocket, for `openFlow`'s `durable` in a new run |

And beside both, a free function rather than a method on a flow or an engine. `describeBundle(bundle)`
tells you what a bundle offers (its boxes, hands, decks, and declared properties) without
building an engine or running anything. It's described with the rest of the
[dev tools](/play/dev-tools/).

Three things are worth holding on to.

A dealt card doesn't carry outcome availability. A card can sit on the board for many turns
while the world moves, so ask `outcomes()` when you're about to show them and you get the
current answer.

A card with no outcomes is still played. `outcomes()` returns an empty list for it. Play it
with `""` and everything a play does happens except the writes. It counts in the play history,
its cooldown starts, the clock advances, and it leaves its hand. `""` on a card that has
outcomes is refused.

You only play cards that are in a hand. `play` needs the card to be on the board in the hand
you name. Peeking shows you what a box would deal; it doesn't let you play from it.

## Property paths

`getProperty` and `setProperty` address state by path.

```
world.gold
player.hp
story.reputation
box.village.heat
deck.arrival.visits
hand.the-inn.owner
value.forest.peril
```

Patter's form works too: a leading `@` is accepted, so `@world.gold` is `world.gold`, and a bare
`@reputation` is the story's, as it is in an expression. `listProperties()` returns rows with
the plain paths, and the in-engine examiners are built on those rows. The full list is on [Your
game's state](/play/world-state/).

## Determinism

The random generator is mulberry32, bit for bit in all four languages, and its position is stored
in the save. Same bundle, same seed, same sequence of calls means the same cards, in every
runtime. [Compatibility & conformance](/compatibility/) says how that's checked.

## Shared dev tools

Every runtime includes the same four development tools: a property examiner and editor, a
bundle inspector, a state logger, and a Board demo. They're the same everywhere, so they're
documented together on [Dev tools](/play/dev-tools/). Every runtime also includes a [Live
Link](/play/live-link/) client. When you connect your running game to Storyletter, what you save
there reaches the game without a restart, and the Board shows the game's deals as they happen.

## Where to go next

If you just want it running, jump to your engine's page in the table above. If you're wiring
up your state first, start with [Your game's state](/play/world-state/). To see the whole
loop, open the Board demo for your runtime and press Play. To see why it behaves the same
everywhere, read [Compatibility & conformance](/compatibility/).
