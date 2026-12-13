import { defineConfig } from "tsup";

// Two entries, the engine (`.`) and its helpers (`./helpers`), in three builds, the same shape as Patter's
// runtime:
//
//   1. The npm library (dist/) - ESM + CJS + types, dependencies left EXTERNAL,
//      so npm resolves them. `@wildwinter/scoperegistry` above all: it is a peer
//      dependency, a game holds ONE registry that every engine in it shares, and
//      a runtime carrying its own copy would not be on it.
//   2. The zip library (dist-zip/) - the same modules with every dependency
//      INLINED, for the release zip. play/javascript.md tells the reader to copy
//      the zip's folders into their project and import from them, with no npm
//      behind it, so anything they cannot resolve has to be inside. It carries its
//      own registry as a result, which the docs say.
//   3. The browser drop-in (storyletengine.min.js): a single self-contained minified IIFE with
//      EVERYTHING inlined (the engine, the helpers, every dependency), exposing
//      `window.StoryletEngine` (src/helpers/browser.ts). The release zip and the loose GitHub
//      asset ship it; unpkg / jsDelivr serve it from this package.
//
// The helpers import the engine as `@storylet-studio/runtime`, this package's own name, and builds 1
// and 2 leave that import EXTERNAL: the helpers wrap a LIVE engine, and a private copy of it inside
// helpers.js would give the host two runtimes and a save written by one that the other has never
// heard of. (They were the separate @storylet-studio/play-helpers until Storylet Engine JS 1.1.2,
// which pinned the runtime for the same reason.) The helpers' one editor-shell import (app-shell's
// value-control, for the inspector) is inlined in every build, so the package takes no dependency
// on the shell.
//
// Until 2026-09-27 there was one library build, inlined for the zip and published
// to npm as well, so npm users ran a private registry fixed at build time.
//
// Both libraries publish their types with `@internal` members STRIPPED: the
// engine's own plumbing (`Flow.markClosed`, `Engine.sharedClaims` and the rest)
// is reachable from JS, but a host typing against the package does not see it,
// so it cannot be called by accident around the checks the public verbs make.
const dts = { compilerOptions: { stripInternal: true } };
const entry = { index: "src/index.ts", helpers: "src/helpers/index.ts" };
const self = ["@storylet-studio/runtime"];

export default defineConfig([
  {
    entry,
    format: ["esm", "cjs"],
    dts,
    clean: true,
    sourcemap: true,
    external: self,
    noExternal: [/^@wildwinter\/app-shell/],
  },
  {
    entry,
    outDir: "dist-zip",
    format: ["esm", "cjs"],
    dts,
    clean: true,
    sourcemap: true,
    external: self,
    noExternal: [/^@storylet-studio\/(?!runtime$)/, /^@wildwinter\//],
  },
  {
    entry: { storyletengine: "src/helpers/browser.ts" },
    format: ["iife"],
    globalName: "StoryletEngine",
    platform: "browser",
    minify: true,
    sourcemap: true,
    noExternal: [/.*/], // inline EVERYTHING so the script needs no loader, no import map and no network
    // The engine from source, not from this package's own (possibly unbuilt) dist.
    esbuildOptions(options) { options.alias = { ...options.alias, "@storylet-studio/runtime": "./src/index.ts" }; },
    outExtension: () => ({ js: ".min.js" }),
  },
]);
