# Releasing

One repo, several deliverables, each on its own cadence. The **npm packages** are driven by
Changesets; everything else is tag-triggered: push a tag, a workflow builds and publishes it.

**Read [CONTRIBUTING.md](CONTRIBUTING.md) first** for the repo's shape. This file is for
whoever is shipping.

## The tag families

| Tag | Ships | Workflow | State |
|---|---|---|---|
| `vX.Y.Z` | Storyletter, the desktop editor | `storyletter.yml` | built |
| `cli-vX.Y.Z` | the standalone `storyletengine` binaries (the CLI's npm package is Changesets') | `cli.yml` | built |
| `play-<engine>-vX.Y.Z` | one of the four Storylet Engine runtimes | `play-<engine>.yml` | built |
| `village-vX.Y.Z` | the Village browser client | `village.yml` | built |
| `hamlet-vX.Y.Z` | the Hamlet: its project with a playable page, and the Patter Version's web, Godot, Unity and Unreal zips | `hamlet.yml` | built |

**The eight `@storylet-studio/*` npm packages are deliberately not in that table.** They are
the one deliverable not driven by a tag: Changesets publishes them when it notices a change.
See "The npm packages" below.

**Bare `v*` tags belong to Storyletter alone, and this is load-bearing rather than tidiness.**
electron-builder's GitHub publisher can only target a `v<version>` tag, and electron-updater
walks the releases feed skipping any tag that is not plain semver, so `cli-v*` releases are
invisible to it. That is exactly what we want. Never give another deliverable a bare `v*` tag:
a non-Storyletter release would take GitHub's "Latest" badge, it would have no `latest.yml`,
and Check for Updates would then 404. Patterpad learned this the hard way.

## Before you start: `npm run release:status`

```sh
npm run release:status
```

One read-only summary of every train: each published package's repo version against the registry,
Storyletter's version and the CLI's, and whether each is tagged, unpushed commits, pending changesets,
an open "Version Packages" PR, and the last few pipeline runs. Run it before and after anything below.
It queries npm with `--prefer-online` on purpose: see "Checking a release afterwards".

## The usual one: `npm run ship:npm`

**Committed some library work? This is the command.** From a clean tree it pushes, waits for the
bot to open the Version Packages PR, approves and waits for that PR's parked CI run, shows exactly
what it would publish, asks once, merges, and waits until the registry actually serves the new
versions.

```sh
npm run ship:npm               # push -> wait -> show -> ask -> merge -> verify
npm run ship:npm -- --dry-run  # plan only: pushes nothing, merges nothing
npm run ship:npm -- --yes      # no prompt
```

Cut any runtime release (`bump:play` and its tags) BEFORE this: every push to main makes the bot
re-version the PR, and `ship:npm` follows the moving head rather than merging past it.

It does NOT commit, and refuses a dirty tree while listing what is still loose. So the cadence for
ordinary work is two steps, one of them yours: commit your work with explicit paths, then
`npm run ship:npm`. If it says no changeset is pending, stop and read that sentence: a change to a
published package that ships without one publishes nothing at all.

## Publishing a PR that is already open: `npm run release:npm`

The back half on its own, for when the push already happened and a "Version Packages" PR is open:

```sh
npm run release:npm             # shows the bumps, asks, merges, waits, verifies
npm run release:npm -- --dry-run
npm run release:npm -- --yes
```

**Merging with YOUR credentials is load-bearing, which is why this is a local script and not a
workflow step.** A push made with `GITHUB_TOKEN` does not trigger further workflow runs, so a
pipeline that merged its own Version Packages PR would land the bumped manifests on main and never
publish them. With no PR open it says which state you are in: unpushed commits, changesets on main
with the workflow still running, or genuinely nothing pending.

`ship:npm`, `release:npm` and `ship:cli` share `scripts/lib/version-pr.mjs`, and all of them are
ported from Patter's scripts of the same names: a fix in one family's copy belongs in the other's.

## Before the first release

Five signing secrets must exist on the repo, or the macOS builds fail:

`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.

Two more are optional and only affect CI, not releases: `UNITY_LICENSE` with `UNITY_EMAIL` and
`UNITY_PASSWORD`. Without them the Unity demo job skips itself with a notice rather than
failing, so a break there reaches a human by hand instead of going red.

## Storyletter: `vX.Y.Z`

1. Update `packages/studio/package.json`'s version.
2. Write the matching section in `packages/studio/CHANGELOG.md`, headed `## [X.Y.Z]`. **The
   workflow reads this section as the release notes and fails if it is missing**, which is
   deliberate: a release with no notes is not finished.
3. Tag and push:

   ```sh
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```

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
"Latest". Make it on a commit off main that sets the studio's version to match and dates a
changelog section for it, push only the tag, check the draft, then delete the draft and the
tag. Used to prove the by-id upload on 2026-10-22.

**The mac job failing at `security set-key-partition-list` with "The user name or passphrase
you entered is not correct"** is electron-builder, not the secrets (2026-09-13, v0.7.0). Up to
26.16.0 it unlocked its throwaway keychain with the certificate's password instead of the
keychain's own, which macOS let pass until GitHub's `macos-26` image of 7 September 2026
started checking; 26.16.1 carries the fix, and the studio pins at or above it. Re-running
changes nothing: the same secrets signed 0.6.0 a week earlier on the older image.

## The four runtimes: `play-<engine>-vX.Y.Z`

The four runtimes share MAJOR.MINOR, and each has its own PATCH (Ian, 2026-11-29, as Patterplay). A
minor or a major moves all four together, each to X.Y.0; a patch moves only the runtimes it names,
each to its own next number. So a fix in one engine releases that engine alone, and unless that engine
is JS, nothing goes to npm. `@storylet-studio/play-helpers` always carries the JS runtime's number.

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

A JS release also reaches npm, but not from its tag: `changeset publish` ships any public package
whose version is ahead of the registry, so the runtime and the play helpers go out with the next
Version Packages merge after the bump. A Unity, Unreal, or Godot release touches npm not at all. Merge that PR after `bump:play`, so the model bump that
the runtime needs and the runtime itself publish in one run.

### The publish check

`npm run release`, which the Release workflow runs to publish, checks npm before `changeset
publish` (`scripts/check-published-manifests.mjs`, vendored from `expr/tooling`). For every public
package whose version is already on npm, it compares the dependency fields with the repo's and
refuses to publish anything while one differs: the fix is a new version for that package (a
changeset, or `bump:play` for the runtime and the play helpers). It exists because a range can move
in the repo under a version npm already has, and then npm serves the old range beside packages that
need the new one (2026-09-27, the registry split). `npm run check:published` runs it by hand, and the
changeset guard now counts a dependency change under an unchanged version as a change.

## The CLI: npm, then `cli-vX.Y.Z`

A CLI release is really two releases, as Patter's is: the npm package `@storylet-studio/cli`
(Changesets) and the standalone executables (a `cli-v*` tag). The binaries take their version from
the manifest the npm side bumps, **so the npm half must land first**: tag early and you ship binaries
labelled with one version and built from another.

```sh
npm run ship:cli -- patch      # the whole chain, with one confirmation before it publishes
npm run ship:cli -- minor --yes
npm run ship:cli -- patch --dry-run
```

`ship:cli` writes the changeset, commits, pushes, waits for the "Version Packages" PR, **stops and
asks**, merges, waits for the registry to serve the new version, pulls, then tags `cli-v<ver>`.

When the CLI moved because `ops` or `compiler` did, Changesets has already bumped it in the same
Version Packages PR (their pins are exact, as Patter's are), so after `ship:npm` only the tag is
left:

```sh
npm run release:cli            # tags cli-v<ver> from @storylet-studio/cli's package.json
npm run release:cli -- 1.2.0   # or an explicit version
```

`cli.yml` refuses a tag that disagrees with the manifest or has no section in the CLI's
CHANGELOG.md, which Changesets now writes. There is no `bump:cli` any more.

Two jobs: macOS builds and signs the two Darwin binaries, Ubuntu cross-compiles the Linux and
Windows ones, and both upload to the release for that tag. The CLI bundle inlines the
expression engine's source, so both jobs check out `@wildwinter/expr` alongside.

## The npm packages: Changesets

Eight packages are published to npm under `@storylet-studio`: `model`, `dialect`, `compiler`,
`runtime`, `play-helpers`, `with-patter`, `ops` and `cli` (the last three since 2026-11-22, the same
shape as Patter's). Everything else is `private: true` and in the Changesets `ignore` list:
`conformance`, `studio`, `hamlet-client` and `village-client`. Storyletter pins `ops` and `compiler`
exactly, as Patterpad pins Patter's, and Changesets moves those pins when they bump.

**The npm libraries are the one deliverable NOT driven by a tag.** Everything above ships
because you pushed a tag; the packages ship because Changesets noticed a change. Keeping that
distinction is the point of the arrangement rather than an accident of it.

### How it works

`release.yml` runs on **every push to main** and hands to `changesets/action`, which does one
of two things:

- Changesets are pending, so it opens or updates a **"Version Packages" PR** that consumes
  them, bumps the versions and writes the changelogs.
- That PR has just been merged, so it builds and publishes the bumped packages.

There is no publish tag and no manual version bump. The obligation on ordinary work is one
command beside it:

```sh
npm run changeset      # describe the change and which packages it affects
```

**A change to a published package that ships without a changeset publishes nothing at all.**
That is the failure mode to watch for, and it is silent. So is its opposite: an EMPTY changeset
(`---` `---` and a note) makes the action log "All changesets are empty" and skip the publish
step as well, so a `bump:play` version already ahead of npm sits unpublished with every run
green. A `bump:play` release needs no changeset at all. After any release that should reach npm,
check it with `npm view <package> version`.

### Authentication: no npm token, anywhere

Publish over **npm trusted publishing (OIDC)**. Each package trusts this repo and this specific
workflow file on npmjs.com, so no secret is stored and provenance is attested automatically.
The job needs `id-token: write`, and an OIDC-aware npm.

**Pin npm to the 11.x line.** npm 12.0.0 ships a broken provenance path
(`Cannot find module 'sigstore'`, npm/cli#9722) which aborts every publish once `@latest` rolls
over to it. Patter hit this.

### Every public package carries the LICENSE

npm only packs a package's own LICENSE, and the MIT licence asks for its text to travel with each copy,
so every public package keeps a copy of the root `LICENSE` (as Patter's do).
`scripts/package-licences.test.ts` keeps the copies identical; a new public package needs one. The
runtime's and the helpers' copies reach npm with their next `bump:play` release.

### The runtime pair and a model bump

`@storylet-studio/runtime` and `@storylet-studio/play-helpers` depend on `@storylet-studio/model`
through the wide range `>=0.1.0 <1.0.0`, not a caret, so a model MINOR does not cascade a patch
bump into them: their versions are the four runtimes' version and come only from `npm run
bump:play`. A caret let the first Version Packages PR (2026-09-04) propose runtime 0.4.1 with an
empty changelog, which the lockstep forbids. The runtime's dependency on `@storylet-studio/dialect`
is the wide range `>=0.1.0 <1.0.0` for the same reason: on a 0.x caret every minor is out of range,
which is how Patter's dialect 0.2.0 tried to bump its runtime off the lockstep (2026-09-24). Patter's
`packages/runtime` carries the same ranges. Any internal dependency the runtime gains takes a wide
range too, and the exact pin of the helpers on the runtime is rewritten by `bump:play`.

`@wildwinter/scoperegistry` is a **peer dependency** of both, with the wide range `>=0.9.0 <1.0.0`
(and a dev dependency with the same range for building here), for a different reason: a game running
this engine and Patter shares ONE registry, so an install must hold exactly one copy. The npm build
(`dist/`) therefore leaves it external; the zip's build (`dist-zip/`, the same modules with every
dependency inlined) is what the release zip carries, since nothing in the zip has npm behind it. Runtime 0.8.0 shipped `^0.7.0` while Patter's packages needed 0.8, and a combined
game got two copies, so its `ScopeRegistry` was not the type this runtime used (fixed in 0.8.1). A 0.x
caret splits the copies on every additive registry release.

### Three settings that are not optional

- **Allow GitHub Actions to create and approve pull requests**, under Settings > Actions >
  General > Workflow permissions. The changesets action opens the Version Packages PR, and
  without this the first changeset fails the Release run with "GitHub Actions is not permitted
  to create or approve pull requests" (2026-09-04, the model's `writable` changeset).

- **`createGithubReleases: false`** in the changesets action. Its default creates an empty
  GitHub Release per published package, and those releases take GitHub's "Latest" badge. That
  badge is what electron-updater reads, so a package release becoming "Latest" leaves Check for
  Updates fetching a release with no `latest.yml`, which 404s. This is the same hazard the tag
  families section describes, arriving by a different route. Patterpad broke this way.
- **An `ignore` list** covering every private package. They are `private: true` so they will
  never publish, but `ignore` also stops Changesets bumping their versions, and the app, the
  CLI and the Hamlet are versioned by their own tag families instead.

The live settings are in `.changeset/config.json`.

### A new public package needs hand-work on the registry

**Trusted publishing must be registered for each package on npmjs.com before its first
publish**, or its publish step fails to authenticate. So a new package starts `private: true`
and in the `ignore` list, and goes public only once its registration is in place.

## Not built yet

These are written down so nobody has to rediscover them.

- Nothing at present: the runtime workflows and the Village client's have both shipped.
  `ports.yml` stays the CI gate on every push; the `play-<engine>.yml` four do the releases.

## Checking a release afterwards

- The release exists, is not a draft, and carries every OS's installers.
- For a `v*` release only: `latest-mac.yml`, `latest.yml` and `latest-linux.yml` are attached.
  Without them Check for Updates cannot work.
- GitHub's "Latest" badge is on the Storyletter release, not on a `cli-v*` one.

**npm caches package metadata**, so if you ever do publish to the registry, a plain `npm view`
can report the version you just replaced for a few minutes afterwards. Use `--prefer-online`
when checking by hand. This has twice made a successful publish look like a failed one on the
Patter side. And it is not only npm's cache: on 2026-09-13 the registry's own package document,
fetched directly, showed the runtime and the play helpers untouched since the week before for
more than ten minutes after `changeset publish` had listed both under "Successfully published",
with their tarballs answering 404, while the model published in the same run was there within
seconds. The publish was fine. Give the registry a quarter of an hour before reading anything
into it.
