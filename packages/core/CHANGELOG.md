# @storylet-studio/core

Until 1.0.1 this package was published as `@storylet-studio/compiler`. It's the same code under the name both families use for their authoring core.

From 1.2.0 the Storylets tools (`model`, `core`, `with-patter`, `ops`, and `cli`) share one version and release together.

## [Unreleased]

## [1.2.0] - 2026-12-13

### Changed

- **This is the compiler under a new name.** `@storylet-studio/compiler` is now `@storylet-studio/core`, the name Patter uses for the same job. Everything it exported (`compileProject`, `parseSource`, `canonicalStringify`, and the rest) is here unchanged. Change the import to `@storylet-studio/core` and remove `@storylet-studio/compiler`, which isn't published any more.
- **Ids and slugs are exported here too.** `newId` and `slug` are available from this package as well as from `@storylet-studio/ops`, so a tool that only compiles doesn't need ops for them.
- **The Storylets tools now share one version.** A change to one of `model`, `core`, `with-patter`, `ops`, and `cli` has usually meant releasing the others. From 1.2.0 they carry the same number, so you can tell at a glance that a set of them matches.

## 1.0.1

### Patch Changes

- 77a4aa4: **Published from CI, with provenance.** The first versions the release workflow builds and publishes through npm trusted publishing, so each carries a provenance attestation. The code is the same as the previous version, which was published by hand.

## 1.0.0

### Major Changes

- First release on npm, so the CLI can install from npm as Patter's does. Until now it was private, built into the
  CLI's binaries and Storyletter.
