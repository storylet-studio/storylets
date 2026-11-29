// Bump some or all of the Storylet Engine runtimes (JS / Unity / Unreal / Godot).
//
//   npm run bump:play -- minor                 all four to X.(Y+1).0
//   npm run bump:play -- major                 all four to (X+1).0.0
//   npm run bump:play -- patch unreal [godot]  only those, each to its own next patch
//   npm run bump:play -- 1.2.0-rc.1            all four to that version (a prerelease, or a minor typed out)
//   npm run bump:play -- 1.1.4 unity           the runtimes named to that version, on the shared minor
//   ... --hold <runtime>                       leave a runtime out that the corpus guard would refuse to (below)
//
// The four share MAJOR.MINOR and each has its own PATCH (Ian 2026-11-29, as Patterplay; the plan is worked out in
// scripts/lib/storylet-engine-runtimes.mjs). For each runtime released this script:
//
//   1. writes the version into its manifest
//        packages/runtime/package.json                       "version" (the JS runtime, with
//        packages/play-helpers/package.json                  "version"  play-helpers at the same number)
//        ports/unity/StoryletEngine/package.json             "version"
//        ports/unreal/StoryletEngine/StoryletEngine.uplugin  "VersionName" (+ "Version"++)
//        ports/godot/addons/storyletengine/plugin.cfg        version=
//      and into its version constant, the one game code reads
//      (scripts/lib/storylet-engine-version-constants.mjs); for JS it also refreshes the in-repo exact pins on the
//      runtime and the lockfile
//   2. stamps today's date into its CHANGELOG.md: the "## [Unreleased]" section (which must have content) becomes
//      "## [<version>] - <date>" and a fresh empty "## [Unreleased]" goes in above it
//   3. prints the tag commands that trigger the release pipelines
//
// A Unity, Unreal or Godot patch touches npm not at all. Only a JS release moves the runtime and play-helpers, which
// reach npm through the Release workflow once the version is on main: a bump:play release needs no changeset, and an
// empty one stops the publish.
//
// The corpus guard: a patch refuses to leave out a runtime whose own source AND a conformance corpus have both
// changed since its last tag, since that runtime probably carries the other half of a shared fix. `--hold <runtime>`
// leaves it out anyway, on purpose.
//
// The release workflows refuse a tag whose version does not match its manifest, AND refuse one whose changelog has
// no dated section, so this script is the one route to a release. All-or-nothing: every file is worked out first,
// and nothing is written unless all of them transformed cleanly. (Patter's bump-play-version.mjs, carried across.)

import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION_CONSTANTS, writeVersionConstant } from "./lib/storylet-engine-version-constants.mjs";
import { changelogProblems } from "@wildwinter/app-shell/changelog";
import { SHIPPED_MARKDOWN, unwrapMarkdown } from "./unwrap-markdown.mjs";
import { RUNTIMES, KEYS, planRelease, describePlan, tagOf, leftBehind, unreleasedElsewhere } from "./lib/storylet-engine-runtimes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const held = [];
for (let i = argv.indexOf("--hold"); i !== -1; i = argv.indexOf("--hold")) {
  held.push(argv[i + 1]);
  argv.splice(i, 2);
}
let plan;
try {
  plan = planRelease(argv);
  if (held.some((k) => !KEYS.includes(k) || k in plan)) throw new Error(`--hold names a runtime that isn't being left out: ${held.join(", ")}`);
} catch (err) {
  console.error(`bump:play: ${err.message}`);
  console.error("usage: npm run bump:play -- minor | major | patch <js|unity|unreal|godot ...> | <version> [runtimes...]");
  process.exit(1);
}
const released = RUNTIMES.filter((r) => r.key in plan);
const has = (key) => key in plan;

// The corpus guard (see the header): only a release that leaves a runtime out can leave half a fix behind.
const behind = leftBehind(plan, held);
if (behind.length) {
  console.error(`bump:play: a conformance corpus has changed since ${behind.map((b) => b.tag).join(", ")}, and so has ${behind.length === 1 ? "that runtime's" : "those runtimes'"} own source.`);
  console.error(`  A change the corpus pins probably reaches ${behind.map((b) => b.key).join(" and ")} too: release ${behind.length === 1 ? "it" : "them"} in the same patch,`);
  console.error(`  or leave ${behind.length === 1 ? "it" : "them"} out on purpose with ${behind.map((b) => `--hold ${b.key}`).join(" ")}.`);
  process.exit(1);
}
const elsewhere = unreleasedElsewhere(plan).filter((k) => !held.includes(k));

const at = (p) => resolve(ROOT, p);
const read = (p) => readFileSync(at(p), "utf8");
const pending = []; // computed first, written only when EVERY file transformed cleanly
const failures = [];
function edit(rel, fn) {
  try {
    const queued = pending.find((p) => p.rel === rel);
    const before = queued ? queued.after : read(rel);
    const after = fn(before, rel);
    if (queued) queued.after = after;
    else if (after !== before) pending.push({ rel, after });
  } catch (err) {
    failures.push(err.message);
  }
}

// --- 0. the notes read as written for a game developer ------------------------

// The zips (and Storyletter's bundled examples) carry these files, which are read as plain text as often as
// rendered: each paragraph on one line (scripts/unwrap-markdown.mjs).
{
  const wrapped = SHIPPED_MARKDOWN.filter((rel) => unwrapMarkdown(readFileSync(resolve(ROOT, rel), "utf8")).joined.length);
  if (wrapped.length) {
    console.error(`hard-wrapped Markdown in what ships:\n${wrapped.map((r) => `  - ${r}`).join("\n")}\n  Fix: node scripts/unwrap-markdown.mjs`);
    process.exit(1);
  }
}


// The site's What's new page shows each entry's bold lede and the start of its first paragraph, so the section
// being released needs a short lede and a sentence saying what it means.
{
  const refused = [];
  for (const { changelog: p, key } of released) {
    const s = read(p);
    if (s.includes(`## [${plan[key]}]`)) continue; // already bumped: a re-run
    for (const { entry, problem } of changelogProblems(s, "Unreleased")) refused.push(`  ${p}\n  - ${entry.text.slice(0, 80)}\n      ${problem}`);
  }
  if (refused.length) {
    console.error(`What's new can't show ${refused.length === 1 ? "an entry" : `${refused.length} entries`} as written:\n${refused.join("\n")}`);
    process.exit(1);
  }
}

// --- 1. the manifests ------------------------------------------------------

const setJsonVersion = (version) => (s, rel) => {
  if (!/"version":\s*"[^"]*"/.test(s)) throw new Error(`${rel}: no "version" field to change`);
  return s.replace(/"version":\s*"[^"]*"/, `"version": "${version}"`);
};

if (has("js")) {
  const version = plan.js;
  edit("packages/runtime/package.json", setJsonVersion(version));
  // The play helpers ship inside the JS runtime's zip, pin the runtime exactly, and publish to npm at the SAME
  // version: the JS runtime is two packages.
  edit("packages/play-helpers/package.json", setJsonVersion(version));

  // The JS runtime is a WORKSPACE package that its siblings depend on by EXACT version, so bumping it without
  // refreshing those pins leaves them asking for a version no longer in the tree. npm then concludes the dependency
  // must be on a registry, and `npm ci` dies with
  //   404 '@storylet-studio/runtime@0.0.0' is not in this registry
  // (the version a stale pin asks for was never published). That failure landed in a release run rather than
  // locally, because an existing node_modules keeps working and only a clean install re-resolves.
  const name = JSON.parse(read("packages/runtime/package.json")).name;
  const pin = new RegExp(`("${name.replace("/", "\\/")}":\\s*")[^"]*(")`);
  for (const p of ["packages/ops/package.json", "packages/play-helpers/package.json", "packages/studio/package.json"]) {
    edit(p, (s) => (pin.test(s) ? s.replace(pin, `$1${version}$2`) : s));
  }

  // package-lock.json carries its own copy of the two workspace versions and of the exact pins the siblings hold
  // on the runtime. npm only rewrites it on install, so a bump that stops at the manifests leaves the lock one
  // release behind until the next unrelated `npm install` drags the correction into somebody else's commit. npm
  // writes the lock as two-space JSON with a trailing newline, so a parse and stringify round-trip changes nothing
  // but the fields we set.
  edit("package-lock.json", (s) => {
    const lock = JSON.parse(s);
    for (const dir of ["packages/runtime", "packages/play-helpers"]) {
      if (lock.packages?.[dir]) lock.packages[dir].version = version;
    }
    for (const dir of ["packages/ops", "packages/play-helpers", "packages/studio"]) {
      const deps = lock.packages?.[dir]?.dependencies;
      if (deps && name in deps) deps[name] = version;
    }
    return JSON.stringify(lock, null, 2) + "\n";
  });
}

if (has("unity")) edit("ports/unity/StoryletEngine/package.json", setJsonVersion(plan.unity));

// Unreal carries two: VersionName is the human one the tag is checked against, Version is an integer Epic wants
// incremented on every release.
if (has("unreal")) {
  edit("ports/unreal/StoryletEngine/StoryletEngine.uplugin", (s, rel) => {
    const current = JSON.parse(s);
    if (current.VersionName === plan.unreal) return s;
    const out = s
      .replace(/"VersionName":\s*"[^"]*"/, `"VersionName": "${plan.unreal}"`)
      .replace(/"Version":\s*\d+/, `"Version": ${Number(current.Version) + 1}`);
    if (out === s) throw new Error(`${rel}: nothing changed`);
    return out;
  });
}

// Godot's plugin.cfg is ini, not JSON.
if (has("godot")) {
  edit("ports/godot/addons/storyletengine/plugin.cfg", (s, rel) => {
    if (!/^version=".*"$/m.test(s)) throw new Error(`${rel}: no version= line to change`);
    return s.replace(/^version=".*"$/m, `version="${plan.godot}"`);
  });
}

// Each released runtime's version constant, the one game code reads (STORYLET_ENGINE_VERSION,
// StoryletEngineVersion.Current, storylets::StoryletEngineVersion, StoryletEngineVersion.CURRENT). The lockstep
// check fails when one differs from its runtime's manifest.
for (const c of VERSION_CONSTANTS) {
  if (has(c.runtime)) edit(c.rel, (s) => writeVersionConstant(s, c, plan[c.runtime]));
}

// --- 2. the changelogs -----------------------------------------------------

// Only the runtimes released get a section: a runtime with nothing new keeps its number and writes nothing (the
// "Nothing new in this runtime" entries of the lockstep years stay as history). Date in the repo's timezone, not
// UTC: the heading is read by people, and a release cut in the evening should not be dated tomorrow.
const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
for (const { changelog: rel, key } of released) {
  const version = plan[key];
  edit(rel, (s) => {
    if (s.includes(`## [${version}]`)) return s; // already bumped: a re-run
    const m = s.match(/^## \[Unreleased\]\s*\n([\s\S]*?)(?=^## \[|\s*$(?![\s\S]))/m);
    if (!m) throw new Error(`${rel}: no "## [Unreleased]" section to date`);
    if (!m[1].trim()) throw new Error(`${rel}: the Unreleased section is empty - write the changelog first`);
    return s.replace(/^## \[Unreleased\]/m, `## [Unreleased]\n\n## [${version}] - ${today}`);
  });
}

// --- 3. write + report (all-or-nothing: nothing was written before this point) ---

if (failures.length) {
  console.error(`bump:play: nothing written.\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}

console.log(`${describePlan(plan)}\n`);
if (!pending.length) console.log("  nothing to change: already bumped");
for (const { rel, after } of pending) {
  writeFileSync(at(rel), after);
  console.log("  wrote", rel);
}
if (elsewhere.length) {
  console.log(`\n  Not in this release, with changes since their last tag: ${elsewhere.join(", ")}. Fine if they're not ready.`);
}
const tags = released.map((r) => tagOf(r.key, plan[r.key]));
console.log(`
Next steps (review the diffs first; \`npm run release:play\` does all of this):
  git add <the files above>
  git commit -m "${describePlan(plan)}"
  git push

${tags.map((t) => `  git tag ${t} && git push origin refs/tags/${t}`).join("\n")}

  # ONE AT A TIME, never "git push --tags": GitHub creates no workflow run for tags pushed together beyond the
  # first few. Each tag is checked against its manifest AND its changelog, so a half-done bump fails at the tag.${has("js") ? `
  # The runtime and play-helpers reach npm through the Release workflow once this is on main.` : `
  # No JS runtime in this release, so nothing goes to npm.`}
`);
