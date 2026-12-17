// The load report: what a load, a restore or a durable half had to change to fit this build. One walk serves
// both entry points. `previewLoad` runs it and returns the report; `loadGame` runs it, returns the same report,
// and applies the CLEANED state the walk produced, so the two can never disagree about what a save costs.

import { valueFits } from "@wildwinter/expr";
import type { BundleContent, LoadEviction, LoadProperty, LoadReport, PropertyBag, PropertyDecl, PropsPartition } from "@storylet-studio/model";
import { addressOf } from "./addresses.js";
import type { DeclSet, Internals } from "./internals.js";
import { OWNED_SCOPES } from "./properties.js";

/** The report under construction, unsorted until `finishReport` orders it. */
export interface ReportDraft {
  evicted: LoadEviction[];
  droppedCooldowns: { flow: string; card: string }[];
  droppedSpent: string[];
  droppedProperties: LoadProperty[];
  defaultedProperties: LoadProperty[];
  retypedProperties: LoadProperty[];
}

export const emptyDraft = (): ReportDraft => ({
  evicted: [], droppedCooldowns: [], droppedSpent: [],
  droppedProperties: [], defaultedProperties: [], retypedProperties: [],
});

/** The sort key separator, a UNIT SEPARATOR, which can't occur in an id, a
 *  gameId or a property name. */
const SORT_SEP = "\u001f";

/** Sort by a string key, by code unit, the same on every runtime. */
export const byKey = <T>(items: T[], key: (item: T) => string): T[] =>
  [...items].map((item) => ({ item, k: key(item) }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0))
    .map((e) => e.item);

const propKey = (p: LoadProperty): string => `${p.flow ?? ""}${SORT_SEP}${p.path}`;

/** Evictions in report order: by flow, hand, card, then reason. */
export const sortEvictions = (evicted: LoadEviction[]): LoadEviction[] =>
  byKey(evicted, (e) => [e.flow, e.hand, e.card, e.reason].join(SORT_SEP));

/** Walk one bag's saved values against one bag's declarations: report the
 *  values with no declaration, the declarations with no value and the values
 *  that no longer fit, and return the values that survive. Whether a value
 *  fits is the kernel's `valueFits`, which Patterplay's loads use too: the
 *  type first, then the declaration's own vocabulary, so an enum value or a
 *  stage the edit struck out no longer fits though it's still a string. */
function walkScope(
  decls: PropertyDecl[] | undefined,
  saved: PropertyBag | undefined,
  path: (name: string) => string,
  flow: string | undefined,
  draft: ReportDraft,
): PropertyBag {
  const at = (name: string): LoadProperty =>
    ({ ...(flow !== undefined ? { flow } : {}), path: path(name) });
  const byName = new Map((decls ?? []).map((d) => [d.name, d]));
  const values = saved ?? {};
  const clean: PropertyBag = {};
  for (const [name, value] of Object.entries(values)) {
    const decl = byName.get(name);
    if (decl === undefined) { draft.droppedProperties.push(at(name)); continue; }
    if (!valueFits(decl, value)) { draft.retypedProperties.push(at(name)); continue; }
    clean[name] = value;
  }
  for (const decl of decls ?? []) {
    if (!(decl.name in values)) draft.defaultedProperties.push(at(decl.name));
  }
  return clean;
}

/** The same walk over all five scopes of one side. An owner the save carries
 *  and the build no longer has drops whole, since its bag is gone; an owner
 *  the build has and the save lacks keeps every default. Each `path` is the
 *  address `listProperties()` prints and `setProperty` takes, so someone
 *  reading a report can paste it straight back in. */
export function walkPartition(
  internals: Internals,
  decls: DeclSet,
  values: PropsPartition | undefined,
  flow: string | undefined,
  draft: ReportDraft,
): PropsPartition {
  const out: PropsPartition = {
    story: walkScope(decls.story, values?.story, (n) => `story.${n}`, flow, draft),
    box: {}, deck: {}, hand: {}, value: {},
  };
  for (const kind of OWNED_SCOPES) {
    const savedKind = values?.[kind] ?? {};
    const ids = [...new Set([...decls[kind].keys(), ...Object.keys(savedKind)])].sort();
    for (const id of ids) {
      const owner = addressOf(internals, kind, id);
      out[kind][id] = walkScope(decls[kind].get(id), savedKind[id],
        (n) => `${owner}.${n}`, flow, draft);
    }
  }
  return out;
}

/** Order the draft and answer the identity questions. `saved` is the content
 *  block the save carries; a single-flow restore has none, so its caller
 *  passes the bundle's own and no drift is reported. */
export function finishReport(bundle: BundleContent, saved: BundleContent, flows: string[], draft: ReportDraft): LoadReport {
  const drift = saved.version !== bundle.version || saved.hash !== bundle.hash;
  const evicted = sortEvictions(draft.evicted);
  const droppedCooldowns = byKey(draft.droppedCooldowns, (c) => `${c.flow}${SORT_SEP}${c.card}`);
  const droppedSpent = [...draft.droppedSpent].sort();
  const droppedProperties = byKey(draft.droppedProperties, propKey);
  const defaultedProperties = byKey(draft.defaultedProperties, propKey);
  const retypedProperties = byKey(draft.retypedProperties, propKey);
  return {
    // `flows` is what the load restores, not something it had to change, so
    // it never makes a report inexact.
    exact: !drift && evicted.length === 0 && droppedCooldowns.length === 0 && droppedSpent.length === 0
      && droppedProperties.length === 0 && defaultedProperties.length === 0 && retypedProperties.length === 0,
    project: bundle.project,
    version: { saved: saved.version, bundle: bundle.version },
    hash: { saved: saved.hash, bundle: bundle.hash },
    flows,
    evicted, droppedCooldowns, droppedSpent,
    droppedProperties, defaultedProperties, retypedProperties,
  };
}
