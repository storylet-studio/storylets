# @storylet-studio/ops

From 1.2.0 the Storylets tools (`model`, `core`, `with-patter`, `ops`, and `cli`) share one version and release together.

## [Unreleased]

## [1.2.0] - 2026-12-13

### Changed

- **Three fewer packages to install.** The dialect is now part of `@storylet-studio/model`, the compiler is `@storylet-studio/core`, and the JS helpers are part of `@storylet-studio/runtime`, so an install of this package brings fewer with it. Nothing you call has changed.
- **A runtime fix no longer needs a new version of this package.** It takes any Storylet Engine JS runtime from the one it was built with up to the next major, where it used to pin one exactly.
- **Exported pages that play Patter scenes carry Patterplay 1.1.2.** They carried 1.0.6.
- **The Storylets tools now share one version.** A change to one of `model`, `core`, `with-patter`, `ops`, and `cli` has usually meant releasing the others. From 1.2.0 they carry the same number, so you can tell at a glance that a set of them matches.

## 1.0.1

### Patch Changes

- 77a4aa4: **Published from CI, with provenance.** The first versions the release workflow builds and publishes through npm trusted publishing, so each carries a provenance attestation. The code is the same as the previous version, which was published by hand.
- Updated dependencies [77a4aa4]
  - @storylet-studio/compiler@1.0.1

## 1.0.0

### Major Changes

- First release on npm, so the CLI can install from npm as Patter's does. Until now it was private, built into the
  CLI's binaries and Storyletter.
