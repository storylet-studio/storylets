# How the runtime is built

The Storylet Engine plays compiled bundles through four runtimes, for JavaScript, Unity (C#), Unreal (C++), and Godot (GDScript). They present the same API and behave the same way, which the conformance corpus in `packages/conformance` checks. The JavaScript runtime in `packages/runtime` is the reference, and the file names on this page are its own.

The shape is Patterplay's, on purpose, so a game that runs both engines holds two objects with the same grammar.

## Engine and flows

An `Engine` is made from one compiled bundle. It owns the bundle, every lookup built from it, the shared half of every property, the host scopes (`@world`, `@player` and so on), and a set of named flows. A `Flow` is one playthrough. It has its own random number generator, its own clock for each box, its own cooldowns, board and play history, and its own half of every property. All play happens on a flow: `peek`, `deal`, `play`, `discard`, and reading and writing properties.

There's no default flow and no current flow. `engine.openFlow(id)` is the only way in. Opening a name that's already open replaces that flow, and the old one closes. A closed flow's handle is inert, so every call on it throws, and a handle a game has forgotten about can never write shared state. Flows meet only through shared state.

As it's constructed, the engine builds one `Internals` (`internals.ts`) and hands the same object to every flow it opens. Most of it is read only: the bundle and the indexes built from it. The shared property bags are reseeded in place by a reset or a load, so a flow's reference to them never goes stale.

## Properties and the registry

Every property lives in one `ScopeRegistry` per game, from `@wildwinter/scoperegistry`, the kernel Patterplay uses too. A game can hand the engine its registry with the `registry` option, and should when it runs more than one engine. Otherwise the engine makes its own and acts as its own game.

Each declaration has a `shared` flag. `@story` defaults to shared, because it holds the playthrough family's globals. Box, deck, hand and tag properties default to per flow, because they're about places, and "this flow's danger in the docks" needs to be something a story can say. So every name is either shared or per flow, never both, which means a read looks in two bags and a write goes to the one that declares the name. `properties.ts` holds that rule.

The shared `@story` is registered as `story`, and every other bag under a key starting `storylets/`, which no expression can name (`keys.ts`). The keys use internal ids, so a save survives a rename, and the ids are escaped, so a flow called `npc/bob` can't collide with anything else. The keys are in every save, so every runtime writes the same ones.

A game addresses a property by gameId: `box.village.mood`, `value.docks.danger`. A tag's gameId is unique only within its group, so where two boxes name a tag alike, its address takes the box as well (`value.harbour/docks.lamps`), and the short form is refused. `addresses.ts` turns an address into the internal id the bags use, and back.

A host scope is the game's own state (`scopes.ts`). When the game binds a resolver for one with the `hostScopes` option, the game keeps the values and the registry never saves them. A standalone engine backs any declared host scope that nobody bound with a bag of its own, which the registry stores and saves. Given the game's registry, an unbound host scope is the game's to register.

The story's writes and the game's writes follow different rules. A declaration marked `writable: false` refuses the story's writes but never the game's. A game's own write must fit what the content declared, so a game can't set a value a save couldn't carry.

## Dealing

`flow.deal(hand)` claims cards for a hand; `flow.peek(box, criteria)` only looks, and you can never play a card you only peeked. Both run an ask (`Flow.runAsk` in `flow.ts`, with the rules in `dealing.ts`):

1. The hand's condition, once. If it's false, nothing is available.
2. Each deck's gate, once per deck.
3. Each card, in this order: its deck's gate, whether a shared one-shot has been taken, its cooldown, its tags, its condition, then the claims. The first that fails is the card's verdict on the trace.
4. The cards that pass are ranked by priority, then by specificity when the box ranks by it, and then each run of equal cards is shuffled with the flow's generator (or drawn by weight, when the cards carry weights). Cards the hand already holds win ties, so a deal never swaps a card for an equal one.

A deal makes the hand right. It ranks everything available, including what the hand holds, and the hand becomes the top of that ranking, full or not. A held card that something better displaces goes back to the stock as `outranked`. `dealMany` shuffles the hands first, so no hand always deals first.

The hand's `@hand` is built for each ask in three layers: every bound tag's properties, then the asking hand's own, then the chosen tags and criteria by group name. Each name remembers where it came from, so an outcome writing `@hand.x` writes back to that tag or that hand. A chosen tag or a criterion can't be written.

A tag group can be bound from state with `boundBy`, and a hand's hole can be filled from a property. Either way, a value that names no tag leaves the group unbound, which is a wildcard, and reports a diagnostic: the ask still deals.

Each flow has one random number generator. `random()` in an expression, tie shuffles and the batch deal's hand order all draw from it, and its state is in the save. A peek draws nothing: it runs on a copy, so looking at the stock leaves the next deal as it was. The conformance corpus fixes how many numbers each ask draws, so every runtime deals the same cards from the same seed.

## Claims and shared cards

Within a flow, claims are physical. A card sits in at most as many hands as it allows (one, by default) and at most `inOneHand` times in any one hand. The ledger is worked out from what's on the board, so it needs no storage, and closing a flow releases what it held.

A card marked `shared` (on its deck, or on itself) is also scarce across flows: at most `sharedCopies` hands anywhere hold it, counted over every live flow's board. A shared card with `redraw: "never"` is spent for everyone the first time anyone plays it. A finite redraw stays per flow even on a shared card, because a cooldown is a turn of the flow's own clock and there's no shared clock to compare it with.

## Playing a card

`flow.play(card, outcome, hand)` plays a dealt card. It's all or nothing (`writes.ts`). Every change target is resolved and checked first, so a refusal the engine can know in advance lands nothing. Then every value is worked out against the state before the play. Then the writes land, and if one is refused as it lands, the earlier ones are put back.

The play moves the card's box's clock on (by the bundle's `playAdvancesTurns`, unless the call says otherwise), records the play, starts the card's redraw, and takes it out of its hand. A timed box's clock is time, which the game ticks, so a play there moves it nothing. A card with no outcomes is played with the outcome "", which does everything a play does but write.

Outcome availability is never kept from the deal: `outcomes()` and `play()` check each outcome's condition against the state as it is then.

## The project map

The project map is one tag group above the boxes, in `bundle.map.group` and in no box's own groups. A box that opts in (`usesMap`) sees the map's name beside its own groups, so its hands bind zones and its cards are tagged with them, as they would be with a box's own group. Each zone is one value bag, so a zone property is one value whichever box deals to it. Play history stays the asking box's own (`play-history.ts`), and a hand deals only from its own box's decks. A bundle that breaks the map's rules is refused when the engine is built (`inputs.ts`), rather than half played.

## The trace and the logs

Each flow reports what it does as trace events: a deal or a peek with every card's verdict, an eviction, a play, each write, a clock moved, and each expression that failed. Every event fires after the state it reports has landed, so a handler that reads the flow sees the effect. Every id on an event is a gameId.

`subscribeTrace` on a flow hears that flow, and on the engine hears every flow with each event tagged by flow. With the `log` option the engine keeps both logs: a flow's own, and the engine's, which is the only place a run can be read in one order, since a flow's log can't show what another flow did to shared state. Neither log is saved.

A condition that fails to evaluate counts as false, and the game hears of it through `onError` whether or not anything is tracing.

## Saving, loading, and live refresh

A save holds what isn't a property: each flow's board, clocks, cooldowns, generator and play log, and the spent shared cards once. Property values belong to the registry. A standalone engine puts its registry's values in its save, under `registry`. A game that passed in a registry saves that registry once, beside each engine's save. A save names cards, hands and boxes by gameId, so a card deleted and made again under the same gameId keeps its place.

A save is often loaded into a different build from the one that wrote it. One walk (`save-state.ts`, `load-report.ts`) works out what fits: a card or hand that's gone is evicted, a property that's gone is dropped, one that's new keeps its default, and a value that no longer fits its declaration is put back to its default. `loadGame` returns that report and applies the cleaned state; `previewLoad` returns the same report and changes nothing. After a load, every held card is checked as a deal would check it, and one that no longer qualifies leaves its hand, in the report.

`engine.saveFlow(id)` saves one flow, and `openFlow(id, { restore })` brings it back, so a game can park one visitor among many. A restore into a live engine can't put back a shared card that other flows now hold all the copies of.

A durable half (`durable.ts`) is what outlives a run. The engine's half, from `engine.saveDurable()`, is the installation's memory: the shared `durable` properties and the shared one-shots spent. A flow's half, from `flow.saveDurable()`, is the player's pocket. Both are keyed by address and gameId, so a person can read them, and both load with a report like a save's.

`engine.hotSwap(bundle)` rebuilds on an edited bundle with the whole run carried over, and returns the new engine and the load's report. If the rebuild fails, the old engine is left exactly as it was.

## Where each part lives

Each runtime splits the same way and names its files after the JS ones, in its own idiom. Unity splits the two big classes into partial classes (`Engine.Save.cs`, `Flow.Asks.cs` and so on). Godot keeps its types as dictionaries, so it needs no types or internals script, and the engine itself is what JS calls the internals. Unreal is header-only: `Engine.h` includes the whole runtime. The JS paths are under `packages/runtime/src`, Unity's under `ports/unity/StoryletEngine/Runtime`, Godot's under `ports/godot/addons/storyletengine/runtime`, and Unreal's under `ports/unreal/StoryletEngine/Source/StoryletEngineRuntime/Public/Storylets`.

| What it holds | JS | Unity | Godot | Unreal |
| --- | --- | --- | --- | --- |
| The engine: construction, flows, shared state and the run's log | `engine.ts` | `Engine.cs` | `engine.gd` | `Engine.h` |
| Saving, loading and live refresh | `engine.ts` | `Engine.Save.cs` | `engine.gd` | `Engine.h` |
| The flow: asks, deals, peeks, plays and discards, and its trace | `flow.ts` | `Flow.cs` | `flow.gd` | `Flow.h` |
| What an ask binds, and the `@hand` it builds | `flow.ts` | `Flow.Asks.cs` | `flow.gd` | `Flow.h` |
| What an expression sees, and evaluating it | `flow.ts` | `Flow.Evaluation.cs` | `flow.gd` | `Flow.h` |
| A flow's own property bags, and reading and writing them | `flow.ts` | `Flow.Bags.cs` | `flow.gd` | `Flow.h` |
| A flow's snapshot, restore and durable half | `flow.ts` | `Flow.Save.cs` | `flow.gd` | `Flow.h` |
| The public types: options, dealt cards, outcomes, durable halves, trace events and log entries | `types.ts` | `Types.cs` | (dictionaries) | `Types.h` |
| What an engine shares with its flows, and the shapes inside it | `internals.ts` | `Internals.cs` | `engine.gd` | `Internals.h` |
| The options, bundle and save checks, and their refusals | `inputs.ts` | `Engine.Inputs.cs` | `inputs.gd` | `Inputs.h` |
| The indexes over a bundle, and each scope's quality ladders | `bundle-index.ts` | `Engine.BundleIndex.cs` | `bundle_index.gd` | `BundleIndex.h`, `Engine.h` |
| Property addresses: an owner's gameId to its internal id and back | `addresses.ts` | `Engine.Addresses.cs` | `addresses.gd` | `Addresses.h` |
| The registry keys the bags live under, and a save's sections sorted back into sides | `keys.ts` | `Engine.Keys.cs` | `keys.gd` | `Keys.h` |
| The sharing flag, building each side's bags, and checking a game's write | `properties.ts` | `Engine.Properties.cs` | `properties.gd` | `Properties.h` |
| Host scopes, and mounting the engine's shared scopes in the registry | `scopes.ts` | `Engine.Scopes.cs` | `scopes.gd` | `Scopes.h` |
| Copies, claims, tag matching, ranking and tie order, and the hand a deal makes | `dealing.ts` | `Dealing.cs` | `dealing.gd` | `Dealing.h` |
| A flow's play history, and the history functions conditions call | `play-history.ts` | `PlayHistory.cs` | `play_history.gd` | `PlayHistory.h` |
| Planning, landing and undoing an outcome's writes | `writes.ts` | `Flow.Writes.cs` | `writes.gd` | `Writes.h` |
| Reading a save's keys, and planning a load or one flow's restore | `save-state.ts` | `Engine.SaveState.cs` | `save_state.gd` | `SaveState.h` |
| The load report | `load-report.ts` | `Engine.LoadReport.cs` | `load_report.gd` | `LoadReport.h` |
| Durable halves: what they hold, and planning a load of one | `durable.ts` | `Engine.Durable.cs` | `durable.gd` | `Durable.h` |
| What a bundle offers a game, with no engine | `describe.ts` | `DescribeBundle.cs` | `describe_bundle.gd` | `DescribeBundle.h` |
| Fields and extension values, with their defaults filled in | `fields.ts` | `Bundle.cs` | `engine.gd` | `Bundle.h` |
| The seeded random number generator | `prng.ts` | `Expr/Mulberry32.cs` | `mulberry32.gd` | `Mulberry32.h` |
| The runtime's version, and the check an extension makes against it | `version.ts` | `StoryletEngineVersion.cs` | `storylet_engine_version.gd` | `Version.h` |

In JS, `index.ts` holds the package's public exports, and the optional helpers (the state logger, the save file, the host's `@world` container, the Live Link, live refresh, and the inspectors) are in `helpers/`. Each port carries the same helpers in its own idiom, beside the runtime.
