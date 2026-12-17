// The registry keys the engine keeps its bags under, and a save's registry sections sorted back into sides.
// The keys are in every save, so every runtime writes the same ones. Owners are keyed by INTERNAL id, so a
// save survives a rename, and an id is escaped (`%` and `/`) so no two keys can meet.

import type { PropertyBag, PropsPartition } from "@storylet-studio/model";
import { OWNED_SCOPES } from "./properties.js";
import type { FlaggedScope, OwnedScope } from "./properties.js";

const esc = (id: string): string => id.replace(/%/g, "%25").replace(/\//g, "%2F");
const unesc = (id: string): string => id.replace(/%2F/g, "/").replace(/%25/g, "%");

/** A shared owned bag's key. The shared `@story` is registered as `story`. */
export const sharedKey = (kind: OwnedScope, id: string): string => `storylets/${kind}/${esc(id)}`;
/** The start of every key a flow's bags use. */
export const flowPrefix = (flowId: string): string => `storylets/flow/${esc(flowId)}/`;
export const flowKey = (flowId: string, kind: FlaggedScope, id?: string): string =>
  kind === "story" ? `${flowPrefix(flowId)}story` : `${flowPrefix(flowId)}${kind}/${esc(id!)}`;

/** A registry section's values: registry key -> name -> value. */
export type Sections = Record<string, PropertyBag>;

export const emptyPartitionValues = (): PropsPartition => ({ story: {}, box: {}, deck: {}, hand: {}, value: {} });

/** Sort a registry save's sections back into sides, for the load's walk: the
 *  shared side, each flow's (only the flows the save restores; the rest are
 *  dropped), and everything that isn't this engine's, passed through. */
export function partitionsFromSections(sections: Sections, flowIds: Set<string>): {
  shared: PropsPartition; flows: Map<string, PropsPartition>; rest: Sections;
} {
  const shared = emptyPartitionValues();
  const flows = new Map<string, PropsPartition>();
  const rest: Sections = {};
  const flowOf = (escaped: string): PropsPartition | undefined => {
    const id = unesc(escaped);
    if (!flowIds.has(id)) return undefined;
    let p = flows.get(id);
    if (!p) { p = emptyPartitionValues(); flows.set(id, p); }
    return p;
  };
  for (const [key, values] of Object.entries(sections)) {
    let m: RegExpExecArray | null;
    if (key === "story") shared.story = values;
    else if ((m = /^storylets\/(box|deck|hand|value)\/([^/]+)$/.exec(key))) shared[m[1] as OwnedScope][unesc(m[2]!)] = values;
    else if ((m = /^storylets\/flow\/([^/]+)\/story$/.exec(key))) { const p = flowOf(m[1]!); if (p) p.story = values; }
    else if ((m = /^storylets\/flow\/([^/]+)\/(box|deck|hand|value)\/([^/]+)$/.exec(key))) {
      const p = flowOf(m[1]!); if (p) p[m[2] as OwnedScope][unesc(m[3]!)] = values;
    } else if (!key.startsWith("storylets/")) rest[key] = values;
  }
  return { shared, flows, rest };
}

/** A cleaned side as registry sections, keyed the way its bags register.
 *  Empty sections are left out: they'd load nothing, and a section for a bag
 *  that never registers would wait in the registry for ever. */
export function sectionsOf(p: PropsPartition, keyOf: (kind: FlaggedScope, id?: string) => string, out: Sections): void {
  if (Object.keys(p.story).length > 0) out[keyOf("story")] = p.story;
  for (const kind of OWNED_SCOPES) {
    for (const [id, values] of Object.entries(p[kind])) if (Object.keys(values).length > 0) out[keyOf(kind, id)] = values;
  }
}
