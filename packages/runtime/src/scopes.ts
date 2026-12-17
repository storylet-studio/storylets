// Scopes in the registry: the host scopes a bundle declares (`@world`, `@player`, ...), and mounting the
// engine's own shared scopes as it's built. A host scope the game binds is foreign (the game keeps the values);
// one it doesn't bind, on a standalone engine, is self-backed by a bag the registry stores and saves.

import type { EvalContext, ScalarValue, ScopeResolver } from "@wildwinter/expr";
import { defaultFor } from "@wildwinter/scoperegistry";
import type { PropertyRow, ScopeDeclaration, ScopeRegistry } from "@wildwinter/scoperegistry";
import { bundleHostScopes } from "@storylet-studio/model";
import type { HostScopeDecl, HostScopeSpec } from "@storylet-studio/model";
import { OWNER, identity } from "./internals.js";
import type { HostScopeState, Internals } from "./internals.js";
import { sharedKey } from "./keys.js";
import { OWNED_SCOPES } from "./properties.js";
import type { HostScope } from "./types.js";

/** How to register one shared scope again. The engine keeps these in
 *  registration order, so a failed hot swap can put it back exactly as it was. */
export interface SharedMount {
  key: string;
  mount: () => void;
}

/** A set-up problem, reported as the constructor ends. */
export interface SetupProblem {
  node: string;
  message: string;
}

/** Is a host scope's property read-only TO THE STORY? Its own `writable:
 *  false`, or its scope's: the story's promise, kept at run time as the
 *  compiler keeps it at publish. */
export const hostReadOnly = (spec: HostScopeSpec, name: string): boolean =>
  (spec.declarations?.find((d) => d.name === name)?.writable ?? spec.writable) === false;

/** A host scope declaration as the registry takes it, for a foreign scope. */
const toForeignDecl = (d: HostScopeDecl): ScopeDeclaration => ({
  name: d.name, type: d.type,
  ...(d.values !== undefined ? { values: d.values } : {}),
  ...(d.stages !== undefined ? { stages: d.stages } : {}),
  ...(d.default !== undefined ? { default: d.default } : {}),
  ...(d.writable !== undefined ? { writable: d.writable } : {}),
});

/** A bound host scope's resolver, reading a declared name the game hasn't set
 *  as its declared default: the value the story would read with nothing bound
 *  (the declaration's `default`, else its type's), so binding a scope never
 *  turns a default into unset. Writes, and every name the game has set, go
 *  straight through; the game's own store is never written. With no
 *  declarations, the resolver is used as given. Patterplay's rule, the same
 *  on every runtime. */
function withDeclaredDefaults(resolver: ScopeResolver, decls: ScopeDeclaration[]): ScopeResolver {
  if (decls.length === 0) return resolver;
  const byName = new Map(decls.map((d) => [d.name, d]));
  const get = (name: string): ScalarValue | undefined => {
    const v = resolver.get(name);
    if (v !== undefined && v !== null) return v;
    const d = byName.get(name);
    return d ? structuredClone(d.default ?? defaultFor(d)) as ScalarValue : v;
  };
  return resolver.set ? { get, set: (name, value) => resolver.set!(name, value) } : { get };
}

/** A self-backed host scope's declarations: the scope's own `writable`
 *  folded into each, since an owned bag reads writability per declaration. */
export const selfBackedDecls = (spec: HostScopeSpec): ScopeDeclaration[] =>
  (spec.declarations ?? []).map((d) => {
    const decl = toForeignDecl(d);
    const writable = d.writable ?? spec.writable;
    return writable === undefined ? decl : { ...decl, writable };
  });

/** Every declared host scope's properties as examiner rows, read through its
 *  resolver, in bundle order (an opaque scope declares none, so lists none). */
export const hostRows = (internals: Internals): PropertyRow[] => {
  const out: PropertyRow[] = [];
  for (const host of internals.hostScopes.values()) {
    for (const d of host.spec.declarations ?? []) {
      const value = host.resolver.get(d.name);
      out.push({
        path: `${host.spec.token}.${d.name}`, name: d.name, type: d.type,
        value: value ?? defaultFor(d), default: defaultFor(d),
        ...(d.values !== undefined ? { values: d.values } : {}),
        ...(d.stages !== undefined ? { stages: d.stages } : {}),
        // A host scope is foreign, so it's writable when its resolver can be
        // written at all AND its declaration allows it: the registry's own
        // rule for a foreign scope. `writable: false` shows here so a state
        // panel can tell the game's value from the story's; the panel can
        // still edit it, since the host's `setProperty` writes as the host.
        writable: host.set !== undefined && !hostReadOnly(host.spec, d.name),
      });
    }
  }
  return out;
};

/** Every other scope in the registry as an eval context sees it, rebuilt only
 *  when the registry's revision moves. An instance key (`storylets/deck/x`,
 *  or another engine's) is no expression token, so it's left out. */
export function cachedRegistryView(registry: ScopeRegistry): () => { scopes: EvalContext["scopes"]; qualities: EvalContext["qualities"] } {
  let revision = -1;
  let cache: { scopes: EvalContext["scopes"]; qualities: EvalContext["qualities"] } = { scopes: {}, qualities: undefined };
  return () => {
    if (registry.revision !== revision) {
      const ctx = registry.toEvalContext();
      const scopes: EvalContext["scopes"] = {};
      for (const [k, v] of Object.entries(ctx.scopes)) if (!k.includes("/")) scopes[k] = v;
      cache = { scopes, qualities: ctx.qualities };
      revision = registry.revision;
    }
    return cache;
  };
}

/**
 * Register the engine's shared bags and the host scopes, and set up each host
 * scope's read and write seams. Once, for the engine's life: a reset or a load
 * reseeds the bags in place, so the registry never sees them come and go.
 * Each registration is remembered in `mounts`. A clash part way through takes
 * back everything this call registered, so the game's registry is left as it
 * was.
 */
export function mountSharedScopes(
  internals: Internals, bound: Record<string, HostScope>, setup: SetupProblem[], mounts: SharedMount[],
): void {
  const reg = internals.registry;
  const declared = bundleHostScopes(internals.bundle);
  const registered: string[] = [];
  const mount = (key: string, register: () => void): void => {
    register();
    registered.push(key);
    mounts.push({ key, mount: register });
  };
  try {
    mountSharedBags(internals, mount);
    mountBoundScopes(internals, bound, declared, setup, mount);
    selfBackHostScopes(internals, bound, declared, mounts, registered);
  } catch (e) {
    for (const k of registered) reg.remove(k, { keep: true });
    throw e;
  }
  serveHostScopes(internals, bound, declared, mounts);
}

/** `story`, then every shared owned bag that declares something. `story` is
 *  registered whether or not the bundle declares a shared @story property,
 *  because registering the token is what makes a clash show straight away.
 *  Each bag claims the values the game loaded into the registry first. */
function mountSharedBags(internals: Internals, mount: (key: string, register: () => void) => void): void {
  const reg = internals.registry;
  const story = internals.shared.story;
  mount("story", () => { reg.mountOwned("story", story, { owner: OWNER }); });
  for (const kind of OWNED_SCOPES) {
    for (const [id, bag] of internals.shared[kind]) {
      if (bag.declarations().length === 0) continue; // holds nothing: not registered
      mount(sharedKey(kind, id), () => { reg.mountOwned(sharedKey(kind, id), bag, { owner: OWNER }); });
    }
  }
}

/** Each scope the game binds, as a foreign scope: the game keeps the values,
 *  and the registry never saves them. Its declarations (types, read-only)
 *  come from the bundle. A token the bundle doesn't declare is reported,
 *  never folded to a declared spelling, since folding would make a second
 *  spelling of the scope. Another engine's scope the content names is that
 *  engine's to declare. */
function mountBoundScopes(
  internals: Internals, bound: Record<string, HostScope>, declared: HostScopeSpec[], setup: SetupProblem[],
  mount: (key: string, register: () => void) => void,
): void {
  const reg = internals.registry;
  for (const [token, resolver] of Object.entries(bound)) {
    if (resolver === undefined) continue;
    const spec = declared.find((s) => s.token === token);
    if (spec === undefined && !(internals.bundle.externalScopes ?? []).includes(token)) {
      const near = declared.find((s) => s.token.toLowerCase() === token.toLowerCase());
      setup.push({ node: token, message: near
        ? `hostScopes binds "${token}", which this bundle doesn't declare: it declares "${near.token}", and a scope's token is case-sensitive`
        : `hostScopes binds "${token}", which this bundle doesn't declare` });
    }
    const decls = spec?.declarations?.map(toForeignDecl);
    const reader = withDeclaredDefaults(resolver, decls ?? []);
    mount(token, () => { reg.defineForeign(token, reader, decls, { normalise: identity, writable: spec?.writable ?? true, owner: OWNER }); });
  }
}

/** Each declared host scope nobody bound, on a standalone engine. It's its
 *  own game, so it self-backs the scope from its declared defaults,
 *  declarations and all, as a property the registry stores and SAVES. The
 *  bag keeps `writable: false`, so an examiner still shows it, and the kernel
 *  lets a host write past it. Given the GAME's registry, the engine registers
 *  nothing here: those scopes are the game's to register. Each token it
 *  registers goes on `registered` straight away, so a clash later on takes it
 *  back. */
function selfBackHostScopes(
  internals: Internals, bound: Record<string, HostScope>, declared: HostScopeSpec[], mounts: SharedMount[],
  registered: string[],
): void {
  const reg = internals.registry;
  for (const spec of internals.ownsRegistry ? declared : []) {
    const token = spec.token;
    if (bound[token] !== undefined || reg.has(token)) continue;
    reg.defineOwned(token, selfBackedDecls(spec), { normalise: identity, pathPrefix: `${token}.`, owner: OWNER });
    const bag = reg.ownedBag(token);
    registered.push(token);
    mounts.push({ key: token, mount: () => { reg.mountOwned(token, bag, { owner: OWNER }); } });
  }
}

/** The engine's view of each declared host scope: reads and writes through
 *  the registry. A bound resolver is opaque and keeps whatever rule the game
 *  has, so the story's `writable: false` is kept by `hostReadOnly` before
 *  this seam is reached. */
function serveHostScopes(
  internals: Internals, bound: Record<string, HostScope>, declared: HostScopeSpec[], mounts: SharedMount[],
): void {
  const reg = internals.registry;
  internals.hostScopes = new Map();
  internals.hostResolvers = {};
  for (const spec of declared) {
    const token = spec.token;
    const resolver = bound[token];
    const isBound = resolver !== undefined;
    const state: HostScopeState = {
      spec,
      resolver: {
        get: (n) => reg.get(token, n),
        set: (n, v) => { reg.set(token, n, v); },
      },
      ...(isBound
        ? resolver!.set !== undefined ? { set: (n: string, v: ScalarValue): void => { reg.set(token, n, v, { host: true }); } } : {}
        : { set: (n: string, v: ScalarValue, host?: boolean): void => { reg.set(token, n, v, host === true ? { host: true } : undefined); } }),
      selfBacked: !isBound && mounts.some((m) => m.key === token),
    };
    internals.hostScopes.set(token, state);
    internals.hostResolvers[token] = state.resolver;
  }
}
