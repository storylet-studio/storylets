// ---------------------------------------------------------------------------
// The storylets state logger: an ADAPTER over the kernel logger in
// @wildwinter/scoperegistry (design/engine-runtimes.md 3.4 is the design of
// record). The kernel does the work - push-based property logging on the
// PropertyBag audit hook, so a write logs the moment it lands, plus a diff of
// everything that has no audit hook - and this supplies the two product-shaped
// pieces: which bags to watch, and the non-property state (turns / cooldowns /
// board) as flattened paths.
//
// The core lived here, marked "moves into the kernel package wholesale when the
// vendor-sync slice lands". It has. Patterplay's logger, which diffed save
// snapshots and so could not see a value that changed and changed back, is an
// adapter over the same core now.
//
// Flattened path scheme:
//   world.x / story.x / box.<gameId>.x / deck.<gameId>.x / hand.<gameId>.x /
//   value.<tagGameId>.x, and value.<boxGameId>/<tagGameId>.x for a tag gameId
//   two boxes share (4.4)
//   turn:<boxGameId>       per-box clocks
//   cooldown:<cardGameId>  next-eligible turns
//   board:<handGameId>     hand contents (card Game IDs, dealt order)
// (Game IDs as the save keys them from version 3; internal ids before.)
// Line format: `${label}${path}: ${from} -> ${to}`, `<unset>` for undefined.
// ---------------------------------------------------------------------------

import type { Engine, Flow } from "@storylet-studio/runtime";
import type { FlowSave, ScalarValue } from "@storylet-studio/model";
import {
  createStateLogger as createKernelStateLogger, diffState,
} from "@wildwinter/scoperegistry";
import type {
  StateSnapshot, StateChange, StateLogger, StateLoggerAdapter, StateLoggerOptions,
} from "@wildwinter/scoperegistry";

// Re-exported: these were declared here, and a host importing them from
// @storylet-studio/runtime/helpers should not have to care that they moved.
export { createKernelStateLogger, diffState };
export type { StateSnapshot, StateChange, StateLogger, StateLoggerAdapter, StateLoggerOptions };

/** The full flattened snapshot of ONE FLOW's view - the shared partitions
 *  plus that flow's own - plus its turns / cooldowns / board. @world is not
 *  here for the same reason it is not in a save envelope: the host owns that
 *  container and mounts/saves it itself (createWorldContainer).
 *
 *  Taken off the BAGS, which is what a save envelope is made of, rather than
 *  off the envelope itself. The two used to be interchangeable; from 4.4 they
 *  are not, because a property ADDRESS names its owner by gameId while the
 *  envelope stays keyed by internal id (a save has to survive a rename). The
 *  bags carry the address, so reading them is what keeps this snapshot and
 *  the live logger's lines in ONE path space - which is the invariant the
 *  whole diff rests on. */
export function snapshotState(engine: Engine, flow: Flow): StateSnapshot {
  const out: StateSnapshot = {};
  // Shared under the flow's own: names are disjoint (shared XOR per-flow by
  // declaration), so one path space holds both without collision.
  for (const { bag } of [...engine.listBags(), ...flow.listBags()]) {
    for (const row of bag.rows()) {
      if (row.value !== undefined) out[row.path] = row.value as ScalarValue;
    }
  }
  Object.assign(out, extraState(flowBlob(engine, flow.id)));
  return out;
}

/** ONE flow's blob, or undefined for a flow that is not open (a just-closed
 *  one: no paths). `saveFlow` clones that flow alone, where reading it out of
 *  `saveGame()` cloned the whole engine, every flow and every property, on
 *  each capture. */
function flowBlob(engine: Engine, id: string): FlowSave | undefined {
  return engine.getFlow(id) !== undefined ? engine.saveFlow(id) : undefined;
}

/** The storylets path-provider adapter for non-property state (design 3.4):
 *  one flow's turns / cooldowns / board as flattened paths, off its blob
 *  (absent for a just-closed flow: no paths). */
function extraState(saved: FlowSave | undefined): StateSnapshot {
  const out: StateSnapshot = {};
  if (saved === undefined) return out;
  for (const [boxId, turn] of Object.entries(saved.turns)) out[`turn:${boxId}`] = turn;
  for (const [cardId, at] of Object.entries(saved.cooldowns)) out[`cooldown:${cardId}`] = at;
  for (const [handId, cards] of Object.entries(saved.board)) out[`board:${handId}`] = [...cards];
  return out;
}

/** The storylets state logger: the kernel core mounted on the SHARED bags
 *  (engine.listBags()) and one flow's own (flow.listBags()) - the same
 *  prefixes, one path space, names disjoint - plus the flow's turns /
 *  cooldowns / board adapter. A host that wants @world lines mounts its
 *  world container's bag through createKernelStateLogger itself. */
export function createStateLogger(engine: Engine, flow: Flow, opts: StateLoggerOptions = {}): StateLogger {
  // By NAME, not by handle: loadGame rebuilds every flow and the handle we
  // were given goes inert; capture()'s re-mount picks up the rebuilt one.
  const id = flow.id;
  const live = (): Flow | undefined => engine.getFlow(id);
  return createKernelStateLogger({
    // A BagMount's `prefix` ("story", "deck.<id>") is the engine's label for the mount;
    // the kernel composes paths from the BAG's own pathPrefix ("story.", "deck.<id>.")
    // and needs none passed. Same strings, one owner.
    mounts: () => [...engine.listBags(), ...(live()?.listBags() ?? [])].map(({ bag }) => ({ bag })),
    extra: () => extraState(flowBlob(engine, id)),
  }, opts);
}
