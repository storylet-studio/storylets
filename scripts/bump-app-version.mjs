// Bump one of the tag-released apps to a new version.
//
//   npm run bump:app -- 0.4.0     # Storyletter (the desktop app)
//
// Storyletter has its own tag-driven pipeline, separate from the runtimes'
// lockstep `bump:play`: it ships on a bare `v*` tag (bare v* is Storyletter's
// alone, because electron-builder and electron-updater can only target plain
// semver tags). The pipeline REFUSES a tag whose version disagrees with the
// manifest, or one with no dated changelog section, so this script is the one
// route to a release.
//
// The CLI used to be a second target here (`bump:cli`). Since 2026-11-22 it is
// on npm, versioned by Changesets as Patter's is, and released by `ship:cli`
// or `release:cli`. The table stays so the shape matches Patterpad's script.
//
// It:
//   1. writes the version into the app's package.json and package-lock.json
//   2. stamps today's date into its CHANGELOG.md: an existing
//        "## [<version>] - Unreleased" heading is dated in place; otherwise the
//        "## [Unreleased]" section (which must have content) becomes
//        "## [<version>] - <date>" and a fresh empty "## [Unreleased]" goes above it
//   3. prints the tag command that triggers the pipeline
//
// Modelled on Patterplay's scripts/bump-patterpad-version.mjs. The two families
// solved this once; the second should not solve it again differently.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { changelogProblems } from "@wildwinter/app-shell/changelog";
import { SHIPPED_MARKDOWN, unwrapMarkdown } from "./unwrap-markdown.mjs";

const TARGETS = {
  app: {
    label: "Storyletter",
    dir: "packages/studio",
    tag: (v) => `v${v}`,
    // What's New headlines each entry of this changelog by its bold lead (app-shell whats-new.ts).
    whatsNew: true,
    note: "builds + signs mac/win/linux, publishes the installers\n"
        + "                                         # + the electron-updater feeds to the GitHub Release",
  },
};

const which = process.argv[2];
const version = process.argv[3];
const target = TARGETS[which ?? ""];
if (!target || !version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`usage: npm run bump:<${Object.keys(TARGETS).join(" | ")}> -- <semver>   e.g. npm run bump:app -- 0.4.0`);
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const today = new Date().toISOString().slice(0, 10);
const pending = []; // computed first, written only when EVERY file transformed cleanly

function edit(rel, fn) {
  const path = resolve(root, rel);
  const before = readFileSync(path, "utf8");
  const after = fn(before, rel);
  if (after !== before) pending.push({ path, rel, after });
}

// --- 1. the manifest ---------------------------------------------------------

// Line-targeted replace (not a JSON rewrite) to keep the file's formatting.
edit(`${target.dir}/package.json`, (s, rel) => {
  if (!/^  "version": "[^"]+",$/m.test(s)) throw new Error(`${rel}: no version line found`);
  return s.replace(/^  "version": "[^"]+",$/m, `  "version": "${version}",`);
});

// --- 1b. the lockfile ------------------------------------------------------------

// package-lock.json carries its own copy of every workspace package's version. npm only
// rewrites it on install, so a bump that stops at package.json leaves the lock one release
// behind until the next unrelated `npm install` drags the correction into somebody else's
// commit. npm writes the lock as two-space JSON with a trailing newline, so a parse and
// stringify round-trip changes nothing but the field we set.
edit("package-lock.json", (s, rel) => {
  const lock = JSON.parse(s);
  const entry = lock.packages?.[target.dir];
  if (!entry) throw new Error(`${rel}: no workspace entry for ${target.dir}`);
  entry.version = version;
  return JSON.stringify(lock, null, 2) + "\n";
});

// --- 2. the changelog --------------------------------------------------------

edit(`${target.dir}/CHANGELOG.md`, (s, rel) => {
  // What's New shows each entry's bold lede and the start of its first paragraph (app-shell's changelog.ts),
  // so every entry being released has to read as written for the person using it: a short lede, then a
  // sentence saying what it means.
  if (target.whatsNew) {
    const releasing = s.includes(`## [${version}] - Unreleased`) ? version : "Unreleased";
    const problems = changelogProblems(s, releasing);
    if (problems.length) {
      throw new Error(`${rel}: What's New can't show ${problems.length === 1 ? "an entry" : `${problems.length} entries`} as written:\n${problems.map((p) => `  - ${p.entry.text.slice(0, 80)}\n      ${p.problem}`).join("\n")}`);
    }
  }
  if (s.includes(`## [${version}] - Unreleased`)) {
    // The pending section already carries this version: just date it.
    return s.replace(`## [${version}] - Unreleased`, `## [${version}] - ${today}`);
  }
  if (new RegExp(`^## \\[${version.replace(/\./g, "\\.")}\\] - \\d{4}`, "m").test(s)) {
    throw new Error(`${rel}: ${version} is already released`);
  }
  const m = s.match(/^## \[Unreleased\]\s*\n([\s\S]*?)(?=^## \[|\s*$(?![\s\S]))/m);
  if (!m) throw new Error(`${rel}: no "## [Unreleased]" section to promote`);
  if (!m[1].trim()) {
    throw new Error(`${rel}: the Unreleased section is empty - write the changelog first`);
  }
  return s.replace(/^## \[Unreleased\]/m, `## [Unreleased]\n\n## [${version}] - ${today}`);
});

// The zips (and Storyletter's bundled examples) carry these files, which are read as plain text as often as
// rendered: each paragraph on one line (scripts/unwrap-markdown.mjs).
{
  const wrapped = SHIPPED_MARKDOWN.filter((rel) => unwrapMarkdown(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", rel), "utf8")).joined.length);
  if (wrapped.length) {
    console.error(`hard-wrapped Markdown in what ships:\n${wrapped.map((r) => `  - ${r}`).join("\n")}\n  Fix: node scripts/unwrap-markdown.mjs`);
    process.exit(1);
  }
}

// --- 3. write + report (all-or-nothing: nothing was written before this point) ---

console.log(`${target.label} -> ${version}\n`);
for (const { path, rel, after } of pending) {
  writeFileSync(path, after);
  console.log(`  updated ${rel}`);
}

// ONE tag, pushed BY NAME. Never `git push --tags`: that pushes every local tag
// GitHub has not seen, and GitHub creates no workflow run at all for tags pushed
// together beyond the first few. Patterplay lost a whole release to it on
// 2026-09-01 - four correct tags on the remote, no pipelines, and a tag ruleset
// forbidding the delete that would let them be pushed again.
console.log(`
Next steps (review the diffs first):
  git add ${target.dir}/package.json ${target.dir}/CHANGELOG.md package-lock.json
  git commit -m "${target.label} ${version}"
  git push
  git tag ${target.tag(version)} && git push origin ${target.tag(version)}
                                         # the tag triggers the pipeline
                                         # (${target.note})
`);
