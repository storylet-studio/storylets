---
title: Dev tools
description: Meet the four development surfaces every Storylet Engine runtime includes, the property examiner, the bundle inspector, the state logger, and the Board demo.
sidebar:
  label: Dev tools
---

Every runtime includes the same four development surfaces, each in its own engine's idiom. If
one runtime has a surface, they all do, as [Compatibility](/compatibility/) explains.

## The property examiner

A live view of a running flow's state, editable in place.

One widget per engine: the **Runtime State** window in Unity (**Window ▸ Storylet Engine ▸
Runtime State**, its tab reading **Storylet State**), the **Runtime State** panel in
Unreal, the in-game `StoryletStatePanel` in Godot, and `createPropertyInspector` in
JavaScript. All four show the same thing:

- Each row is one declared property from `listProperties()`, path-addressed with the owner
  named as you name it, so a row reads `hand.the-elder.zone` and the address it shows is the
  one `setProperty` takes.
- Editors are type-aware, with a boolean toggle, a number field, a string field, an enum
  picker, flags, and a quality stage picker.
- Each row has a reset to default, disabled while the value is already at its default.
- The view refreshes a few times a second, skipping whichever control has focus so a
  half-typed value survives.
- The per-box turn clocks and the current board are shown too.
- The retained log is there, with **Save State…** and **Load State…** buttons (**Save state**
  and **Load state** in JavaScript).

There are **two logs**, and the difference matters once a run has more than one
flow. Each flow's section has its own log of what that participant did. The
engine keeps the **run log**, every flow's events in one order, with each line
naming the flow that caused it. You need both, because a story action in one
flow can change state that another flow reads, and the second flow's own log
would show the value changing with nothing to explain it. Read the run log to
follow a whole run.

In the three native runtimes your game finds the panel through a small static registry,
**`StoryletDebug`**. Register your **engine** under a label and the panel picks it up. You
register the engine, not each flow, so the panel puts Save/Load and the shared state under the
engine's name and then draws a section per open flow, and a flow you open later shows up on
its own with nothing to remember. The registry holds engines weakly, and in Unreal it compiles
to no-ops in Shipping builds.

JavaScript runs in-process and needs no registry, so hand `createPropertyInspector` the engine
and the flow you want to watch. It draws that one flow's merged view (its own properties plus
the shared ones and `@world`), so a game running several flows mounts one panel per flow
rather than getting the sections for free.

Edits commit through `setProperty`, the same call your game uses, so the logger sees them
too.

## The bundle inspector

The examiner needs a live flow. This one doesn't.

It answers the integrator's question: **"I dropped a `.storyletsc` into my project. What can
my game code call?"** It works from the imported asset alone, without running the game or
opening Storyletter, and shows:

- The bundle's identity, which is its schema, project name, version, content hash, and
  whether metadata is full or stripped.
- The hands, each with its gameId, title, box, slots, and template, and, for a hand that
  moves, the property that moves it. This is what you can `deal()`.
- The boxes, tag groups, and tags by gameId, plus each box's ranking policy and, for a timed
  box, how long its turn is. This is what you can `peek()`.
- The declared properties per scope with their types, what conditions read and what your game
  may set, with the
  [durable](/play/world-state/#durable-state-that-outlives-a-run) ones marked, since those are
  the values somebody will expect back after a restart.
- The **project map**, when the bundle has one: its zone group and zones, the boxes that use
  it, and how much of the drawing the build kept (zones, pictures, and hands placed on the
  map, per box), which the engine ignores. A zone's properties are listed with the rest, under
  its own name.
- **Counts** of decks, cards, and templates, for orientation, plus how many of a box's cards are
  durable. Not card lists, because cards are the engine's business.

The runtime half is `describeBundle(bundle)`, a bundle-level function in all four languages.
The view sits on the imported asset, read-only, where each engine makes it natural: Unity's
Inspector, Unreal's Details panel, Godot's Inspector, and `createBundleInspector` in
the JS runtime's helpers. The sections are the same in all four, in the same order: identity, hands, tags
by box, declared properties, the project map when there is one, and counts.

It serves everyone. An integrator reads the callable names. A designer debugging "why can't I
deal that hand" sees that the name they typed isn't in the list.

## The state logger

Each flow keeps a trace of everything it does, and the engine keeps the interleaved stream of
all of them. The logger turns them into something you read.

Every write arrives as it happens, whether the engine or your own code made it, carrying the
previous value and a reason, alongside the events that aren't property writes: deals, peeks,
plays, turns, cooldowns, and the board.

Everything a trace event names, it names by gameId: the hand a deal filled, the box a peek
read, the card a play spent, the card an eviction dropped and every card in an ask's verdicts.
So a log line reads back against the shards you wrote, and a tool over the trace needs no
translation table of its own.

Every engine's examiner renders the retained log with per-kind filters, Autoscroll, Copy, and
Clear. Peek entries file under the Deal filter.

To retain the log, create the engine with logging on. Without a subscriber and without a
retained log, a flow does no trace work at all, so leaving it off costs nothing.

## The Board demo

This is the whole play loop as one clickable board, in all four runtimes. Each has the same
content, the same control labels in the same order, and the same transcript, written in its
own engine's idiom. The Unity, Unreal, and Godot zips include theirs, and the JavaScript demo
is in the [repository](https://github.com/storylet-studio/storylets).

- Every hand from `board()` is a labelled group of card buttons. An empty hand says
  `(nothing here right now)`.
- Clicking a card reveals its outcomes beneath it. Available outcomes are clickable, and
  unavailable ones are still shown, disabled, and labelled `(locked)`. A card with no outcomes
  shows one **Done** control instead, which plays it with no outcome. Only one card is open at
  a time.
- The three controls are **Deal all hands**, **Next turn**, and **Restart**.
- A transcript records one line per action, newest last.
- The engine is created with the log on, and in the three native runtimes it's registered with
  `StoryletDebug`, so the examiner fills as you play.

Every Board demo uses seed 7 over the same compiled Hamlet bundle, so all four runtimes deal
the same cards in the same order. You can watch cross-runtime determinism instead of taking it
on trust.

If you want the smallest possible integration, each demo's source has a few lines that load
the bundle, open a flow, deal, and read `board()`. Everything else is UI.

## The editor, joined

The in-engine surfaces above are how you inspect a running game from inside it. To watch it
from Storyletter instead, and to push saves into it without a restart, connect the
[Live Link](/play/live-link/).
