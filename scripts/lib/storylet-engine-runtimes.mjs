// The four Storylet Engine runtimes, and how a release of some or all of them is worked out.
//
// The versioning rule (Ian 2026-11-29, as Patterplay's: patterkit design/proposals/per-runtime-patch-versions.md):
// the four runtimes share MAJOR.MINOR, and each has its own PATCH. A minor or a major moves all four together, each
// to X.Y.0; a patch moves only the runtimes it names, each to its own next number. So Unity 1.1.3 and Godot 1.1.0
// are both Storylet Engine 1.1: the same features, API, bundle and save formats, and corpus, with three Unity fixes
// Godot didn't need. The JS runtime is two npm packages, @storylet-studio/runtime and @storylet-studio/play-helpers,
// which always share the JS runtime's number.
//
// Shared by `bump:play` (which writes the versions), `release:play` (which tags them), the lockstep check (which
// holds each runtime's manifest and constant together and the four to one minor), and `release:status`.
// (Patter's scripts/lib/patterplay-runtimes.mjs, carried across.)

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION_CONSTANTS, readVersionConstant } from "./storylet-engine-version-constants.mjs";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const json = (rel) => JSON.parse(read(rel));

/**
 * Each runtime: its key (as typed on the command line and in its tag), its name, its manifest and how to read the
 * version from it, its CHANGELOG, and the folders whose change means it has something unreleased.
 */
export const RUNTIMES = [
  {
    key: "js", name: "JS", manifest: "packages/runtime/package.json",
    readManifest: () => json("packages/runtime/package.json").version,
    changelog: "packages/runtime/CHANGELOG.md", source: ["packages/runtime", "packages/play-helpers"],
  },
  {
    key: "unity", name: "Unity", manifest: "ports/unity/StoryletEngine/package.json",
    readManifest: () => json("ports/unity/StoryletEngine/package.json").version,
    changelog: "ports/unity/StoryletEngine/CHANGELOG.md", source: ["ports/unity/StoryletEngine", "ports/unity/StoryletEngineDemo"],
  },
  {
    key: "unreal", name: "Unreal", manifest: "ports/unreal/StoryletEngine/StoryletEngine.uplugin",
    readManifest: () => json("ports/unreal/StoryletEngine/StoryletEngine.uplugin").VersionName,
    changelog: "ports/unreal/StoryletEngine/CHANGELOG.md", source: ["ports/unreal/StoryletEngine", "ports/unreal/StoryletEngineDemo"],
  },
  {
    key: "godot", name: "Godot", manifest: "ports/godot/addons/storyletengine/plugin.cfg",
    readManifest: () => (read("ports/godot/addons/storyletengine/plugin.cfg").match(/^version="([^"]+)"/m) ?? [])[1],
    changelog: "ports/godot/addons/storyletengine/CHANGELOG.md", source: ["ports/godot/addons/storyletengine"],
  },
];
export const KEYS = RUNTIMES.map((r) => r.key);
export const byKey = (key) => RUNTIMES.find((r) => r.key === key);
export const tagOf = (key, version) => `play-${key}-v${version}`;

/** The conformance corpora: a change to one since a runtime's last tag is what makes leaving that runtime out risky. */
export const CORPUS = ["packages/conformance/corpus.json", "packages/conformance/expr-corpus.json", "packages/conformance/registry-corpus.json"];

/** A runtime's version as its manifest says, and as its constant says (the lockstep check holds them equal). */
export function versionsOf(key) {
  const r = byKey(key);
  const constant = VERSION_CONSTANTS.find((c) => c.runtime === key);
  return { manifest: r.readManifest(), constant: constant ? readVersionConstant(read(constant.rel), constant) : undefined };
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;
export const parse = (v) => {
  const m = SEMVER.exec(v ?? "");
  return m ? { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ?? "" } : null;
};
const minorOf = (v) => { const p = parse(v); return p ? `${p.major}.${p.minor}` : undefined; };

/**
 * The release asked for, as { [key]: newVersion }. Throws with a message for the person when it can't be made.
 *
 *   ["minor"]                    all four to X.(Y+1).0
 *   ["major"]                    all four to (X+1).0.0
 *   ["patch", "unreal", ...]     the runtimes named, each to its own next patch
 *   ["1.2.0"]                    all four to that version (a prerelease, or a minor typed out)
 *   ["1.1.4", "unity", ...]      the runtimes named to that version, which must keep the shared minor
 *
 * `current` maps each key to its version today (the manifests, by default).
 */
export function planRelease(args, current = Object.fromEntries(KEYS.map((k) => [k, byKey(k).readManifest()]))) {
  const [level, ...rest] = args;
  const unknown = rest.filter((k) => !KEYS.includes(k));
  if (unknown.length) throw new Error(`not a Storylet Engine runtime: ${unknown.join(", ")} (they are ${KEYS.join(", ")})`);
  if (new Set(rest).size !== rest.length) throw new Error("a runtime is named twice");
  const minors = new Set(Object.values(current).map(minorOf));
  if (minors.size !== 1 || minors.has(undefined)) {
    throw new Error(`the runtimes don't share one minor today (${KEYS.map((k) => `${k} ${current[k]}`).join(", ")}): fix that first`);
  }
  const [shared] = minors;
  const [major, minor] = shared.split(".").map(Number);
  const all = (v) => Object.fromEntries(KEYS.map((k) => [k, v]));

  if (level === "minor" || level === "major") {
    if (rest.length) throw new Error(`a ${level} moves all four runtimes; don't name any`);
    return all(level === "minor" ? `${major}.${minor + 1}.0` : `${major + 1}.0.0`);
  }
  if (level === "patch") {
    if (!rest.length) throw new Error(`name the runtimes the patch is for: patch ${KEYS.join(" | ")} ...`);
    return Object.fromEntries(rest.map((k) => {
      const p = parse(current[k]);
      if (p.pre) throw new Error(`${k} is on a prerelease (${current[k]}): give its version explicitly`);
      return [k, `${p.major}.${p.minor}.${p.patch + 1}`];
    }));
  }
  const v = parse(level);
  if (!v) throw new Error(`expected minor, major, patch <runtimes>, or a version, not "${level ?? ""}"`);
  const keys = rest.length ? rest : KEYS;
  if (keys.length < KEYS.length && `${v.major}.${v.minor}` !== shared) {
    throw new Error(`${level} isn't on the shared minor ${shared}: a new minor or major moves all four runtimes`);
  }
  for (const k of keys) {
    if (current[k] === level) throw new Error(`${k} is already ${level}`);
  }
  return Object.fromEntries(keys.map((k) => [k, level]));
}

/** How a plan reads in a commit message: "Storylet Engine 1.2.0", or "Storylet Engine Unreal 1.1.2, Godot 1.1.1". */
export function describePlan(plan) {
  const keys = Object.keys(plan);
  const versions = new Set(Object.values(plan));
  if (keys.length === KEYS.length && versions.size === 1) return `Storylet Engine ${[...versions][0]}`;
  return `Storylet Engine ${keys.map((k) => `${byKey(k).name} ${plan[k]}`).join(", ")}`;
}

const git = (cmd) => execSync(`git ${cmd}`, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** A runtime's newest release tag, or undefined if it has none. */
export function lastTag(key) {
  try {
    return git(`tag -l "play-${key}-v*" --sort=-v:refname`).split("\n").filter(Boolean)[0];
  } catch {
    return undefined;
  }
}

/** Whether any of these paths changed between a tag and HEAD (undefined when the tag can't be read). Markdown
 *  doesn't count: a CHANGELOG or README edit isn't a runtime change waiting to ship, and counting one would make the
 *  corpus guard refuse a patch over a wording change. (Patter's does the same.) */
export function changedSince(tag, paths) {
  if (!tag) return undefined;
  try {
    return git(`diff --name-only ${tag} HEAD -- ${paths.join(" ")} ":(exclude,glob)**/*.md"`).length > 0;
  } catch {
    return undefined;
  }
}

/**
 * The runtimes a patch leaves out that it shouldn't: each one whose own source AND a corpus have both moved since
 * its last tag. CI holds every runtime to the corpus at HEAD, so a runtime whose source hasn't moved still passes the
 * new corpus as released; one whose source has moved alongside the corpus probably carries the other half of a shared
 * fix (the risk this guards: a fix meant for all four going out in one). `held` names runtimes left out on purpose.
 */
export function leftBehind(plan, held = []) {
  const out = [];
  for (const r of RUNTIMES) {
    if (r.key in plan || held.includes(r.key)) continue;
    const tag = lastTag(r.key);
    if (changedSince(tag, r.source) && changedSince(tag, CORPUS)) out.push({ key: r.key, tag });
  }
  return out;
}

/** The runtimes a release leaves out whose source has moved since their last tag (worth a mention, not a refusal). */
export function unreleasedElsewhere(plan) {
  return RUNTIMES.filter((r) => !(r.key in plan) && changedSince(lastTag(r.key), r.source)).map((r) => r.key);
}

/**
 * The lockstep invariant under the shared-minor rule: every runtime's manifest holds a version, its constant says
 * the same, play-helpers carries the JS runtime's number, and the four share one MAJOR.MINOR. Returns the problems
 * (empty when all is well) and a line per runtime, for the check and its test.
 */
export function lockstepReport() {
  const problems = [];
  const rows = [];
  const minors = new Set();
  for (const r of RUNTIMES) {
    const { manifest, constant } = versionsOf(r.key);
    rows.push(`  ${String(manifest ?? "(unreadable)").padEnd(12)} ${r.name.padEnd(7)} ${r.manifest}; constant ${constant ?? "(unreadable)"}`);
    const p = parse(manifest);
    minors.add(p ? `${p.major}.${p.minor}` : "?");
    if (!p) problems.push(`${r.name}: the manifest's version (${manifest ?? "none"}) isn't one`);
    else if (constant !== manifest) problems.push(`${r.name}: the constant says ${constant ?? "nothing"}, the manifest ${manifest}`);
  }
  const helpers = json("packages/play-helpers/package.json").version;
  const js = byKey("js").readManifest();
  if (helpers !== js) problems.push(`play-helpers is ${helpers}, the JS runtime ${js}: they ship together and share its number`);
  if (minors.size !== 1) problems.push(`the runtimes are on ${minors.size} minors (${[...minors].join(", ")}); they must share one`);
  return { problems, rows, minor: [...minors][0] };
}
