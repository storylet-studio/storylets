import { configDefaults, defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

// During dev/test, resolve workspace packages to their TS source (no build step).
//
// @wildwinter/expr (+ scoperegistry) live in the sibling repo github.com/wildwinter/expr.
// When a `../expr` checkout exists (maintainers, CI), alias to its source so the repos can
// evolve together; otherwise fall back to the published npm packages in node_modules, so a
// plain clone runs the whole suite with no sibling checkout. (The Patter pattern, verbatim.)
const expr = (pkg: string, entry = "index"): string | undefined => {
  const src = new URL(`../expr/packages/${pkg}/src/${entry}.ts`, import.meta.url);
  return existsSync(src) ? fileURLToPath(src) : undefined;
};

// @patterkit/* live in the sibling repo github.com/wildwinter/patter. The combined proof - a
// Patter engine and a Storylet Engine on one registry, with one save - runs against its source
// when a `../patter` checkout exists (maintainers, CI). Without one it is left out, so a plain
// clone still runs the whole of the rest of the suite.
const patter = (pkg: string): string | undefined => {
  const src = new URL(`../patter/packages/${pkg}/src/index.ts`, import.meta.url);
  return existsSync(src) ? fileURLToPath(src) : undefined;
};
const PATTER_PACKAGES = ["model", "core", "runtime"];
const withPatter = PATTER_PACKAGES.every((pkg) => patter(pkg) !== undefined);

export default defineConfig({
  resolve: {
    alias: {
      "@storylet-studio/model": fileURLToPath(new URL("./packages/model/src/index.ts", import.meta.url)),
      "@storylet-studio/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
      // The subpath BEFORE the package (an alias matches as a prefix): the engine's helpers.
      "@storylet-studio/runtime/helpers": fileURLToPath(new URL("./packages/runtime/src/helpers/index.ts", import.meta.url)),
      "@storylet-studio/runtime": fileURLToPath(new URL("./packages/runtime/src/index.ts", import.meta.url)),
      "@storylet-studio/with-patter": fileURLToPath(new URL("./packages/with-patter/src/index.ts", import.meta.url)),
      // The subpath BEFORE the package (see scoperegistry below): the one file of
      // ops the Coverage window's renderer loads, since it cannot take the rest.
      "@storylet-studio/ops/coverage-order": fileURLToPath(new URL("./packages/ops/src/coverage-order.ts", import.meta.url)),
      "@storylet-studio/ops": fileURLToPath(new URL("./packages/ops/src/index.ts", import.meta.url)),
      "@storylet-studio/conformance": fileURLToPath(new URL("./packages/conformance/src/index.ts", import.meta.url)),
      // The subpath BEFORE the package, as for scoperegistry below.
      ...(expr("expr", "specificity") ? { "@wildwinter/expr/specificity": expr("expr", "specificity")! } : {}),
      ...(expr("expr") ? { "@wildwinter/expr": expr("expr")! } : {}),
      // The subpath BEFORE the package: an alias matches as a prefix, so the package's key would
      // otherwise turn `@wildwinter/scoperegistry/scopes` into `.../index.ts/scopes`.
      ...(expr("scoperegistry", "scopes") ? { "@wildwinter/scoperegistry/scopes": expr("scoperegistry", "scopes")! } : {}),
      ...(expr("scoperegistry") ? { "@wildwinter/scoperegistry": expr("scoperegistry")! } : {}),
      // The subpath BEFORE the package, as above: Patter's helpers ship inside its runtime package.
      ...(withPatter ? { "@patterkit/runtime/helpers": fileURLToPath(new URL("../patter/packages/runtime/src/helpers/index.ts", import.meta.url)) } : {}),
      ...(withPatter ? Object.fromEntries(PATTER_PACKAGES.map((pkg) => [`@patterkit/${pkg}`, patter(pkg)!])) : {}),
    },
  },
  test: {
    exclude: [...configDefaults.exclude, ...(withPatter ? [] : ["packages/runtime/test/with-patter/**"])],
    // No test reaches a real Perforce server (test-support/no-p4.ts says why; Patter f2540de1).
    setupFiles: ["./test-support/no-p4.ts"],
  },
});
