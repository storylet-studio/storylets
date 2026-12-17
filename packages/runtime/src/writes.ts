// An outcome's writes. A play is all or nothing, so each change target is resolved and checked first
// (`planWrite`), writing nothing; then every value is worked out against the state before the play; then the
// writes land (`landWrite`). A refusal only the landing can meet puts back what the earlier writes replaced
// (`undoWrite`).

import type { ScalarValue } from "@wildwinter/expr";
import type { PropertyBag as StateBag, ScopeRegistry } from "@wildwinter/scoperegistry";
import { addressOf } from "./addresses.js";
import type { HandEnv } from "./dealing.js";
import type { CardEntry, HostScopeState, Internals, Partition, PartitionKind } from "./internals.js";
import { ownValue } from "./properties.js";
import { hostReadOnly } from "./scopes.js";
import { StoryletError } from "./types.js";

/** One change, resolved and checked but not yet landed. `path` is where it
 *  will land, in the address grammar, for the trace. */
export type WritePlan =
  | { kind: "host"; host: HostScopeState; name: string; path: string }
  | { kind: "bag"; bag: StateBag; name: string; path: string }
  | { kind: "scope"; scope: string; name: string; path: string };

/** Resolve and check one change target, writing nothing. Every refusal the
 *  engine can know in advance is met here, so a play checks all its targets
 *  before any write lands. `stores` is the playing flow's own side. */
export function planWrite(internals: Internals, stores: Partition, target: string, entry: CardEntry, handEnv: HandEnv): WritePlan {
  const match = /^@([a-z][a-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_-]*)$/.exec(target);
  if (!match) throw new StoryletError(`bad change target "${target}"`);
  const [, scope, name] = match as unknown as [string, string, string];
  const host = internals.hostScopes.get(scope);
  if (host !== undefined) {
    if (!host.set) throw new StoryletError(`@${scope}.${name} cannot be written: the host bound @${scope} read-only`);
    // The story's own promise, kept here because here is where the story
    // writes. It's asked before the seam, so an outcome never reaches a
    // self-backed bag (which would let a host write past it) or a bound
    // resolver (which can't tell the two apart). The game's `setProperty`
    // never comes this way. Patterplay refuses the same write.
    if (hostReadOnly(host.spec, name)) throw new StoryletError(`'@${scope}.${name}' is read-only (writable: false)`);
    return { kind: "host", host, name, path: `${scope}.${name}` };
  }
  const bagAt = (kind: PartitionKind, id: string | undefined, path: string): WritePlan =>
    planBag(internals, stores, kind, id, name, path);
  switch (scope) {
    case "story": return bagAt("story", undefined, `story.${name}`);
    case "box": return bagAt("box", entry.box.id, `${addressOf(internals, "box", entry.box.id)}.${name}`);
    case "deck": return bagAt("deck", entry.deck.id, `${addressOf(internals, "deck", entry.deck.id)}.${name}`);
    case "hand": {
      // A composed @hand name writes back to where it came from. A chosen tag
      // or a criterion is a tag's name, not state, so it can't be written.
      const source = handEnv.sources.get(name);
      if (!source) throw new StoryletError(`@hand.${name} is not composed in this ask`);
      if (source.kind === "criteria") throw new StoryletError(`@hand.${name} is a chosen tag / criteria name and cannot be written`);
      return bagAt(source.kind, source.id, `${addressOf(internals, source.kind, source.id)}.${name}`);
    }
    default: {
      // Another engine's game-wide scope (`@patter.x`): a card may write it,
      // and the registry keeps that engine's rules. A read-only property is
      // refused as the write lands, and the play then puts back what it had
      // written. This is the story writing, so it isn't flagged as the host.
      if (internals.registry.has(scope)) return { kind: "scope", scope, name, path: `${scope}.${name}` };
      if (internals.bundle.externalScopes?.includes(scope)) {
        throw new StoryletError(`@${scope}.${name} cannot be written: no engine on this registry registered @${scope}`);
      }
      throw new StoryletError(`bad change target scope "@${scope}"`);
    }
  }
}

/** The bag that declares one change's name: the flow's own when the property
 *  is per flow, the shared one when it's shared. Read by OWN value, so a name
 *  Object.prototype carries is no property. Throws when no bag declares it
 *  or its declaration is `writable: false`; the kernel would refuse that as
 *  it lands, with the same words, but by then other writes would have landed. */
function planBag(internals: Internals, stores: Partition, kind: PartitionKind, id: string | undefined, name: string, path: string): WritePlan {
  const own = kind === "story" ? stores.story : id !== undefined ? stores[kind].get(id) : undefined;
  const shared = kind === "story" ? internals.shared.story : id !== undefined ? internals.shared[kind].get(id) : undefined;
  const bag = ownValue(own, name) !== undefined ? own
    : ownValue(shared, name) !== undefined ? shared
    : undefined;
  if (bag === undefined) throw new StoryletError(`no property at "${path}"`);
  if (bag.declarations().some((d) => d.name === name && d.writable === false)) {
    throw new StoryletError(`'${name}' is read-only`);
  }
  return { kind: "bag", bag, name, path };
}

/** Land one planned change, as the story, so the bag's subscribers hear it.
 *  Returns the value it replaced, for the log's "0 -> 1". */
export function landWrite(registry: ScopeRegistry, plan: WritePlan, value: ScalarValue): ScalarValue | undefined {
  switch (plan.kind) {
    case "host": {
      const prev = plan.host.resolver.get(plan.name);
      plan.host.set!(plan.name, value);
      return prev;
    }
    case "bag": return plan.bag.set(plan.name, value).prev;
    case "scope": {
      const prev = registry.get(plan.scope, plan.name);
      registry.set(plan.scope, plan.name, value);
      return prev;
    }
  }
}

/** Put back what one landed change replaced, when a LATER change in the same
 *  play was refused as it landed (another engine's read-only property, or a
 *  host resolver that throws). Silently and as the host, since this is the
 *  engine undoing itself, not the story writing. */
export function undoWrite(registry: ScopeRegistry, plan: WritePlan, prev: ScalarValue | undefined): void {
  if (prev === undefined) return;
  switch (plan.kind) {
    case "host": plan.host.set!(plan.name, prev, true); return;
    case "bag": plan.bag.set(plan.name, prev, { silent: true, reason: "play refused", host: true }); return;
    case "scope": registry.set(plan.scope, plan.name, prev, { host: true }); return;
  }
}
