# Releasing

One repo, several deliverables, each on its own cadence, and every one of them tag-triggered: a
command bumps the version, commits, tags, and pushes, and the tag's workflow builds and publishes.

**Read [CONTRIBUTING.md](CONTRIBUTING.md) first** for the repo's shape. This file is for
whoever is shipping.

## The tag families

| Tag | Ships | Workflow | State |
|---|---|---|---|
| `vX.Y.Z` | Storyletter, the desktop editor | `storyletter.yml` | built |
| `tools-vX.Y.Z` | the Storylets tools on npm (`model`, `core`, `with-patter`, `ops`, `cli`) | `release.yml` | built |
| `cli-vX.Y.Z` | the standalone `storyletengine` binaries | `cli.yml` | built |
| `play-<engine>-vX.Y.Z` | one of the four Storylet Engine runtimes. `play-js-v*` also publishes `@storylet-studio/runtime` to npm | `play-<engine>.yml` (and `release.yml`) | built |
| `village-vX.Y.Z` | the Village browser client | `village.yml` | built |
| `hamlet-vX.Y.Z` | the Hamlet: its project with a playable page, and the Patter Version's web, Godot, Unity and Unreal zips | `hamlet.yml` | built |

Older tags of the form `@storylet-studio/<pkg>@<ver>` are from the Changesets days, up to December 2026.

**Bare `v*` tags belong to Storyletter alone, and this is load-bearing rather than tidiness.**
electron-builder's GitHub publisher can only target a `v<version>` tag, and electron-updater
walks the releases feed skipping any tag that isn't plain semver, so `cli-v*` releases are
invisible to it. That is exactly what we want. Never give another deliverable a bare `v*` tag:
a non-Storyletter release would take GitHub's "Latest" badge, it would have no `latest.yml`,
and Check for Updates would then 404. Patterpad learned this the hard way.

## Before you start: `npm run release:status`

```sh
npm run release:status
```

One read-only summary of every train: each published package's repo version against the registry,
Storyletter's version and the CLI's, and whether each is tagged, each runtime's, the tools' version and
what's written for their next release, unpushed commits, and the last few pipeline runs. Run it before
and after anything below. It queries npm with `--prefer-online` on purpose: see "Checking a release
afterwards".

**A green run is not proof that anything was published.** After any release that should reach npm, run
`release:status` and see the versions there.

## The Storylets tools: `npm run release:tools`

`@storylet-studio/model`, `@storylet-studio/core`, `@storylet-studio/with-patter`, `@storylet-studio/ops`, and
`@storylet-studio/cli` share **one version** and release together. They pin each other exactly, so a change to
one has always meant a new version of the rest; sharing the number says so.

**As you work:** write what changed under `## [Unreleased]` in the CHANGELOG of the package it changes, in the
family's changelog style (a short bold lede in the reader's words, then what it means).

**To release:**

```sh
npm run release:tools -- patch            # or minor, major, or an explicit 1.3.0
npm run release:tools -- patch --dry-run  # the bump, shown and then put back; nothing kept or pushed
npm run release:tools -- patch --cli      # and the standalone CLI executables, from the same commit
```

It refuses unless you're on `main` with a clean tree, level with origin. Then it runs `bump:tools`, commits
"Storylets tools X.Y.Z", tags `tools-vX.Y.Z`, and pushes. The tag starts the **Release** workflow, which
typechecks, builds, tests, and publishes.

`bump:tools` by itself (`npm run bump:tools -- patch`) writes the same changes and stops, for a look first:

- the version in the five manifests, and every exact pin on a tools package (theirs on each other, and
  Storyletter's)
- the floor of ops's range on `@storylet-studio/runtime`, moved up to the runtime in the workspace
- the same in `package-lock.json`
- each CHANGELOG: `## [Unreleased]` becomes `## [X.Y.Z] - <date>`. A package with nothing of its own gets a line
  saying it has no changes. If none of the five has an entry, the bump is refused.

### What the Release workflow publishes

`.github/workflows/release.yml` runs on a `tools-v*` or a `play-js-v*` tag, and publishes **every package
whose version npm doesn't have yet**, in dependency order: model, core, runtime, with-patter, ops, cli
(`scripts/publish-npm.mjs`). Not "what the tag names", on purpose: the tools and the JS runtime depend on each
other across the two tags, and this way neither can go out against a version of the other that isn't there.
A run with nothing new says so and passes. A tag that doesn't match the manifests is refused before anything
publishes.

If a run fails part-way, fix the cause and run the workflow again by hand (Actions, Release, Run workflow, with
the tag as the ref). It skips what npm already has.

`npm run publish:npm -- --dry-run` runs the same steps locally and publishes nothing.

No GitHub Release is made for a `tools-v*` tag. An empty one would take GitHub's "Latest" badge, which
Storyletter's updater reads (`scripts/latest-release.test.ts` holds every workflow to that).

### A tools release beside a JS runtime release

When both are going out, the runtime needs the new `model` as its floor and ops needs the new runtime as its
floor, so bump the tools first and let the runtime's release carry both to npm:

```sh
npm run bump:tools -- minor          # writes the tools' version; commit it ("Storylets tools X.Y.Z")
npm run release:play -- patch js     # bumps the runtime against that model, moves ops's floor to it, tags, pushes
npm run release:tools                # no version: tags the tools version already committed
```

The `play-js-v*` tag publishes all six packages in order. The `tools-v*` tag that follows finds nothing left to
publish, and is there so the tools' release has its tag.

## The release-notes guard

A push that changes the source of a tools package is refused when none of the five CHANGELOGs has anything under
`## [Unreleased]`, by a pre-push hook (`scripts/git-hooks/pre-push`) and again by CI on `main`
(`scripts/release-guard.mjs`). Without it, source can sit on `main` for weeks with nothing saying it will ever be
released, while npm serves an older build under the version number the repo shows.

```sh
npm run release:guard         # check origin/main..HEAD by hand
```

- Tests, a README, and the CHANGELOG itself don't count as source. A manifest whose **dependencies** change under an
  unchanged version does: it changes what installs under a version npm already has.
- A change that ships nothing a user would notice (a comment, a refactor) says so in a commit message, on a line
  of its own: `No release notes: <why>`.
- The release commit itself passes: the version moved.
- So does anything pushed between `bump:tools` and the `tools-v` tag: a release is under way, the entries are
  dated, and the JS runtime's release lands there when the two go out together.
- `@storylet-studio/runtime` isn't one of the tools. A change to it gets a note from the guard, not a refusal, and
  releases with the runtime set.

`npm run check:published` compares, for every public package whose version is already on npm, the dependency
fields npm has with the repo's (`scripts/check-published-manifests.mjs`). A difference means a dependency changed
with no release since. It exists because of 2026-09-27, when one package's range on `@wildwinter/scoperegistry`
moved and published and another's didn't, and every install got two copies of the registry. It's a report, not a
gate: a tag-driven release always publishes a new version, and between releases a difference is normal.

## Where the release scripts live

The scripts that bump, tag, publish, and guard a release are shared with Patter. They have one home,
`expr/tooling/release`, and are copied into `scripts/` here by expr's `scripts/vendor-ports.mjs`; each copy says so
on its first line. To change one, edit it in expr, run `node scripts/vendor-ports.mjs` there, and commit both
repos. The CI workflow fails on a copy edited in place.

What's particular to this repo is in `release.config.json` at the root: the npm scope, which packages are the
tools, the order they publish in, the four runtimes and where each keeps its version, Storyletter's folder and
workflow, and the Markdown files the release zips carry. A new tools package, or a file added to a zip, is an edit
there, not to a script.

## Before the first release

Five signing secrets must exist on the repo, or the macOS builds fail:

`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.

Two more are optional and only affect CI, not releases: `UNITY_LICENSE` with `UNITY_EMAIL` and
`UNITY_PASSWORD`. Without them the Unity demo job skips itself with a notice rather than
failing, so a break there reaches a human by hand instead of going red.

## Storyletter: `vX.Y.Z`

1. Write what changed under `## [Unreleased]` in `packages/storyletter/CHANGELOG.md`. **The workflow
   reads the dated section as the release notes and fails if it is missing**, which is deliberate: a
   release with no notes isn't finished.
2. One command does the rest (bump, commit, tag `vX.Y.Z`, push):

   ```sh
   npm run release:app -- X.Y.Z
   ```

   `npm run bump:app -- X.Y.Z` writes the bump and stops, for a look first.

The pipeline runs three jobs:

- **`notes`** runs the tests, then creates the release as a **draft**, with that changelog
  section as its body, and hands the draft's id to the other jobs.
- **`build`** runs the OS matrix, checks the tag matches the app version (a mismatch fails
  here rather than publishing the wrong thing), then builds, signs and notarises with
  electron-builder's `--publish never`, and uploads the installers, their blockmaps and the
  updater feeds (`latest-mac.yml`, `latest.yml`, `latest-linux.yml`) to the draft **by its id**.
- **`publish`** checks the draft holds all ten files, the three feeds among them, and flips it
  live.

**Why by id.** electron-builder used to publish, finding the draft by listing the releases. On
0.26.0 (2026-10-22) that list didn't show the notes draft for minutes: the Linux and Windows
builds each made a draft of their own, the files split across two, and publish made the empty
notes draft live, so Check for Updates found no feed. Nothing now looks a release up by its tag.

The draft is a staging area, so a half-built release is never visible. If one OS fails, fix it
and re-run the failed jobs: they reuse the first run's draft id, and an upload replaces a file
of the same name already there.
When the fix is a commit, move the tag to it (delete it on the remote, tag again, push once)
rather than spending a version on a release nobody received. Delete that run's draft first.

**Rehearsing the pipeline.** A tag with a hyphen, such as `v0.26.1-rehearsal.1`, runs every job
but `publish`: the ten files land on a draft marked pre-release, which never goes live or takes
"Latest". Make it on a commit off main that sets Storyletter's version to match and dates a
changelog section for it, push only the tag, check the draft, then delete the draft and the
tag. Used to prove the by-id upload on 2026-10-22.

**The mac job failing at `security set-key-partition-list` with "The user name or passphrase
you entered is not correct"** is electron-builder, not the secrets (2026-09-13, v0.7.0). Up to
26.16.0 it unlocked its throwaway keychain with the certificate's password instead of the
keychain's own, which macOS let pass until GitHub's `macos-26` image of 7 September 2026
started checking; 26.16.1 carries the fix, and Storyletter pins at or above it. Re-running
changes nothing: the same secrets signed 0.6.0 a week earlier on the older image.

## The four runtimes: `play-<engine>-vX.Y.Z`

The four runtimes share MAJOR.MINOR, and each has its own PATCH (as Patterplay's do). A
minor or a major moves all four together, each to X.Y.0; a patch moves only the runtimes it names,
each to its own next number. So a fix in one engine releases that engine alone, and unless that engine
is JS, nothing goes to npm. The JS helpers are part of the runtime package, so they carry its number.

```sh
npm run release:play -- patch unreal   # the Unreal runtime alone, to its next patch
npm run release:play -- minor          # all four, to X.(Y+1).0
npm run release:status                 # each runtime's version, tag, and changes since its tag
```

`release:play` checks the tree (main, clean, level with origin), runs `bump:play` with the same
arguments (each released runtime's manifest, version constant, and changelog, all-or-nothing),
commits it as `Storylet Engine Unreal 1.1.2` (or `Storylet Engine 1.2.0` for all four), pushes, and
tags only the runtimes released, one tag per push. `bump:play` alone takes the same arguments and
prints the commands instead. A version can still be typed out (`1.2.0-rc.1` for all four, or
`1.1.4 unity` on the shared minor).

**The corpus guard.** A patch refuses to leave out a runtime whose own source AND a conformance
corpus have both changed since its last tag, since it probably carries the other half of a shared
fix: release it in the same patch, or leave it out on purpose with `--hold <runtime>`. CI holds every
runtime to the corpus at every commit, so a runtime whose source hasn't moved passes the new corpus
as released. A patch may carry an engine's own convenience (an Inspector component, an editor menu)
when nothing it adds is shared API or format; anything shared is a minor on all four.

**Push the tags one at a time, exactly as printed.** GitHub raises no push event for a push
that carries more than three tags, so `git push origin t1 t2 t3 t4` creates all four tags on
the remote and starts nothing (2026-09-06, 0.5.0: the fix was to delete the remote tags and push
them singly). Each workflow refuses a tag whose version disagrees with its manifest or whose
changelog has no dated section, which is why `bump:play` is the one route.

A JS release also reaches npm: its `play-js-v*` tag starts `release.yml` beside `play-js.yml`, and
`@storylet-studio/runtime` publishes with anything else npm lacks. A Unity, Unreal, or Godot release
doesn't touch npm.

## The CLI: `cli-vX.Y.Z`

The standalone executables are built from the `cli` package, so their version is the tools' version, and
they release from the commit that version was released at. Usually that's one command, with the tools:

```sh
npm run release:tools -- patch --cli   # the npm tools and the executables: tags tools-v<ver> and cli-v<ver>
```

Or by themselves, when the tools are already released and only the executables are wanted:

```sh
npm run release:cli            # tags cli-v<ver> from @storylet-studio/cli's package.json
npm run release:cli -- 1.2.0   # or an explicit version
```

`cli.yml` refuses a tag that disagrees with the manifest or has no section in the CLI's CHANGELOG.md,
which `bump:tools` writes.

Two jobs: macOS builds and signs the two Darwin binaries, Ubuntu cross-compiles the Linux and
Windows ones, and both upload to the release for that tag. The CLI bundle inlines the
expression engine's source, so both jobs check out `@wildwinter/expr` alongside.

## The npm packages

Six packages are published to npm under `@storylet-studio`: `model`, `core`, `with-patter`, `ops`, and
`cli` (the tools), and `runtime` (the JS runtime). Until December 2026 there were two more, and one had
another name: `dialect` is now part of `model`, `compiler` is now `core`, and `play-helpers` is part of
`runtime`, at `@storylet-studio/runtime/helpers`. Everything else is `private: true` and never
published: `conformance`, `storyletter`, `hamlet-client`, and `village-client`. Storyletter pins the
tools and the runtime exactly, as Patterpad pins Patter's, and `bump:tools` and `bump:play` move those
pins.

### Authentication: no npm token, anywhere

Publish over **npm trusted publishing (OIDC)**. Each package trusts this repo and
`.github/workflows/release.yml` on npmjs.com, so no secret is stored and provenance is attested
automatically. The job needs `id-token: write`, and an OIDC-aware npm. The workflow's file name is
part of that trust, so don't rename it.

**Pin npm to the 11.x line.** npm 12.0.0 ships a broken provenance path
(`Cannot find module 'sigstore'`, npm/cli#9722) which aborts every publish once `@latest` rolls
over to it. Patter hit this.

### Every public package carries the LICENSE

npm only packs a package's own LICENSE, and the MIT licence asks for its text to travel with each copy,
so every public package keeps a copy of the root `LICENSE` (as Patter's do).
`scripts/package-licences.test.ts` keeps the copies identical; a new public package needs one.

### The runtime's ranges

`@storylet-studio/runtime` depends on `@storylet-studio/model` through a wide range (a floor, below the
next major), not an exact pin, so a tools release doesn't force a runtime release: its version is the
four runtimes' version and comes only from `npm run bump:play`, which moves the floor up to the model
in the workspace. `ops` takes the runtime the same way, from the one it was built with up to the next
major, and `bump:tools` and `bump:play` keep that floor current. Patter's `packages/runtime` carries
the same ranges.

`@wildwinter/scoperegistry` is a **peer dependency** of the runtime, with a wide range (and a dev
dependency with the same range for building here), for a different reason: a game running this engine
and Patter shares ONE registry, so an install must hold exactly one copy. The npm build (`dist/`)
therefore leaves it external; the zip's build (`dist-zip/`, the same modules with every dependency
inlined) is what the release zip carries, since nothing in the zip has npm behind it. Runtime 0.8.0
shipped `^0.7.0` while Patter's packages needed 0.8, and a combined game got two copies, so its
`ScopeRegistry` was not the type this runtime used (fixed in 0.8.1).

### A new public package needs hand-work on the registry

**Trusted publishing must be registered for each package on npmjs.com before its first
publish**, or its publish step fails to authenticate. So a new package starts `private: true`,
and goes public (and into `release.config.json`) only once its registration is in place.

## Not built yet

These are written down so nobody has to rediscover them.

- Nothing at present: the runtime workflows and the Village client's have both shipped.
  No engine or port core runs on push: the ports are tested locally before a push, and the
  `play-<engine>.yml` four gate and do the releases.

## Checking a release afterwards

- The release exists, is not a draft, and carries every OS's installers.
- For a `v*` release only: `latest-mac.yml`, `latest.yml` and `latest-linux.yml` are attached.
  Without them Check for Updates can't work.
- GitHub's "Latest" badge is on the Storyletter release, not on a `cli-v*` or `play-*` one.

**npm caches package metadata**, so after a publish a plain `npm view`
can report the version you just replaced for a few minutes afterwards. Use `--prefer-online`
when checking by hand. This has twice made a successful publish look like a failed one on the
Patter side. And it is not only npm's cache: on 2026-09-13 the registry's own package document,
fetched directly, showed the runtime untouched since the week before for
more than ten minutes after the publish had reported success,
with its tarball answering 404, while the model published in the same run was there within
seconds. The publish was fine. Give the registry a quarter of an hour before reading anything
into it.
