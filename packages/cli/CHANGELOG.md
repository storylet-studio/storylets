# @storylet-studio/cli

From 1.2.0 the Storylets tools (`model`, `core`, `with-patter`, `ops`, and `cli`) share one version and release together.

## [Unreleased]

## [1.2.0] - 2026-12-13

### Changed

- **Three fewer packages to install.** The dialect is now part of `@storylet-studio/model`, the compiler is `@storylet-studio/core`, and the JS helpers are part of `@storylet-studio/runtime`, so an install of the CLI brings fewer packages with it. Every command works as before.
- **The Storylets tools now share one version.** A change to one of `model`, `core`, `with-patter`, `ops`, and `cli` has usually meant releasing the others. From 1.2.0 they carry the same number, so you can tell at a glance that a set of them matches.

## 1.1.3

### Patch Changes

- 619dd8c: **A merge lists only the files it changed.** `unpack --merge` names each shard the returned pack changed and ends with how many of the project's shards that was ("1 of 9 shard(s) changed"), where before it listed every shard as merged.

## 1.1.2

### Patch Changes

- 77a4aa4: **Published from CI, with provenance.** The first versions the release workflow builds and publishes through npm trusted publishing, so each carries a provenance attestation. The code is the same as the previous version, which was published by hand.
- Updated dependencies [77a4aa4]
  - @storylet-studio/ops@1.0.1

## 1.1.1

### Patch Changes

- **On npm.** Run it with `npx @storylet-studio/cli`, or install it with `npm install -g @storylet-studio/cli`, beside the
  standalone binaries. From here on Changesets writes this file, as it does Patter's CLI changelog; the entries below
  1.1.1 are the hand-written history from when the CLI shipped as binaries only.
- **Runs the Storylet Engine 1.1.1**, where a bound scope's unset names read their declared defaults, and exported
  playable pages run Patterplay 1.0.5.
- **`export-xlsx` exports an outcome with no changes** instead of failing. An outcome that only names a choice
  could leave `changes` out and still validate, and the workbook export stopped on it.

## [1.1.0] - 2026-11-17

### Changed

- **A hand's own slots can be unbounded.** `compile` and `validate` accept `slots: "unbounded"` on a hand, as on a
  template or a rule, for runtimes 1.1.0 and later.
- **A slot count that isn't a whole number is an error.** On a template, a rule or a hand, slots must be a whole
  number from 0 up or `"unbounded"`.

## [1.0.1] - 2026-11-10

### Changed

- **Extension manifests can say a group of fields starts closed.** `validate` checks a manifest's `groups`
  as Storyletter does, instead of warning that it's an unknown key.
- **Exported playable pages run the Storylet Engine and Patterplay 1.0.1**, where joining strings with `+` is an
  error at play, as it already was at compile.

## [1.0.0] - 2026-11-08

### Changed

- **The first stable release.** From 1.0.0 the CLI follows semver: see
  [Versions and compatibility](https://storylets.dev/compatibility/#versions-and-compatibility).
- **Exported playable pages play Patter scenes on Patterplay 1.0.0.**

### Removed

- **`copies` is refused.** A card that still says `copies` is an error naming Across hands, and `storyletengine format`
  rewrites it (1 is one hand, more is any). Compiled bundles no longer carry `copies`.
- **A box's old view map is gone.** Map positions left in `view.storyletview` from before map files are no longer
  read, and `format` drops them rather than moving them. The workbook's dealing columns are Weight, In one hand and
  Across hands.

## [0.20.6] - 2026-11-06

### Changed

- **`export-html` plays Patter scenes on Patterplay 0.46.0**, in place of 0.45.0. Nothing changes how a scene plays.

## [0.20.5] - 2026-11-05

### Changed

- **`export-html` plays Patter scenes on Patterplay 0.45.0**, in place of 0.38.0: a page made from a project with
  Patter scenes plays them as the Patter runtimes do now. Nothing changes how a scene plays.

## [0.20.4] - 2026-10-30

### Changed

- **`export-html` plays Patter scenes on Patterplay 0.38.0**: a page made from a
  project with Patter scenes plays them as the Patter runtimes do now. Nothing changes how a scene plays.

## [0.20.3] - 2026-10-30

### Changed

- **`export-html` plays Patter scenes on Patterplay 0.37.0**: a page made from a
  project with Patter scenes plays them as the Patter runtimes do now. Nothing changes how a scene plays.

## [0.20.2] - 2026-10-29

### Fixed

- **`new box` reuses a folder that holds only empty folders.** Storyletter now moves a box's folder when the box
  is renamed, and undoing that leaves the old folder empty; `new box` no longer counts it as taken.

## [0.20.1] - 2026-10-29

### Changed

- **`export-html` plays Patter scenes on Patterplay 0.36.0**: a page made from a
  project with Patter scenes plays them as the Patter runtimes do now.


## [0.20.0] - 2026-10-29

### Added

- **A card's dealing rules.** `validate` checks a card's `weight` (a number above 0), `inOneHand` (a whole
  number, 1 or more) and `acrossHands` (`"one"` or `"any"`), and `export` carries them, with a box's
  `cardDefaults` for the cards that leave them unset. A box's `turn` without `seconds` exports a clock the game
  moves.

- **Host scopes, any game scope beside `@world`.** A project declares the game's own scopes in `scopeRegistry`
  (`@world`, `@player`, ...), and `validate` and `export` check references into each as `@world`'s are checked:
  names, types, stage ladders, and a read-only name or scope an outcome writes. A coverage driver can feed any
  of them, `--set player.hp=3` writes one, and `share-scopes` puts each into `game.scopes.json`, where the shared
  file wins over the project's copy as it does for `@world`.

### Changed

- **`format` replaces a card's `copies` with `acrossHands`** (and `inOneHand` where it held more than one), and
  `validate` warns of a card that still sets `copies` beside `acrossHands`, where `copies` does nothing.
- **Coverage runs the Storylet Engine 0.15.0**, so it deals as the runtimes now do: a hand is ranked afresh at
  each deal, and only a clock the game moves advances on a play.
- **`format` moves the project's `world` block into `scopeRegistry`**, as the scope `world` (an empty block just
  goes). A project not yet formatted still validates and exports as before.
- **Bundles are `storylets/bundle@2`**: the game's scopes are `scopeRegistry`, with no `world` block, so a runtime
  from before host scopes refuses one by its schema. Today's runtimes read `@2`, `@1` and `@0`.

## [0.19.0] - 2026-10-22

### Added

- **An extension's requirements.** An extension's manifest can name other extensions it needs (`requires`), and
  `storyletengine validate` warns of a project that takes one without them, naming what to add. A field can
  also name one of the extension's views as its editor (`editor`), which validation checks.

### Removed

- **Claims and settings for Storylet extensions.** An extension can no longer claim a card or outcome field a
  box declares, and has no settings to name one with. `validate` warns about a manifest that still declares
  `settings` or a target's `claims`, and once per extension about a project that still holds settings for it,
  and ignores them; the bundle no longer carries an extension's settings.

## [0.18.0] - 2026-10-20

### Added

- **An extension's pick field** is checked: `validate` reports a value that isn't one of its choices (its words,
  the project's nodes of a kind, the extension's own project lists, read from its project entry wherever it sits),
  a value two sources hold, and, once for the project, a name two of a pick's sources share.

## [0.17.0] - 2026-10-19

### Added

- **Version control beyond git, as Patter has it.** `init --vcs git|perforce|plastic|svn|none` sets a project
  up for its system and records it: git's `.gitattributes` and `.gitignore`, Perforce's `.p4ignore`, Plastic's
  `ignore.conf`, and a `vcs-setup.md` with that system's one-time steps (the git config lines, the Perforce
  typemap, SVN's auto-props and ignore property, the merge tool to set). `--bundle ignore` keeps the compiled
  bundle out of version control, to build it in CI.
- **`storyletengine mergetool BASE THEIRS OURS OUT [--fallback "tool args"]`**: the one global merge tool
  Perforce, Plastic SCM and SVN allow. Storylet Studio files get the structured merge, anything else goes to
  your usual tool. The setup and the wrapper are Patter's, shared through `@wildwinter/toolkit`.
- **`storyletengine usage <property> [path] [--json]`**: every place a property is read (a When, a priority, a
  deck's gate, an outcome's When or change value) or written (an outcome's change), one line each with the item's
  trail and id. The list Storyletter's Find window shows on its Property tab, from the terminal, as `patter usage`
  is for Patter.

### Changed

- **`init` with no `--vcs` writes no git files.** It used to write `.gitattributes` and `.gitignore` always;
  now, as Patter's does, it writes only `vcs-setup.md`, covering every system. Pass `--vcs git` for the git files.
- **`merge` keeps the order of declarations.** Property and field lists (the Card template's fields, a box's
  outcome fields, the project's `@story` and `@world` properties) came back sorted by name from every merge,
  undoing Move up and Move down. They now keep the author's order: the side that reordered wins, and both
  reordering differently is a conflict.
- **`merge` merges replies to one comment thread.** Two people replying to the same thread was a conflict; both
  replies now land, in time order. A withdrawn message stays withdrawn, and a thread's anchor, marker and
  resolved state merge one by one. The same rule as Patter's, shared through `@wildwinter/toolkit`.

## [0.16.0] - 2026-10-18

### Added

- **Storylet extensions**: a project can take an extension (the project shard's `extensions`, with the
  extension's manifest in `extensions/<id>.extension.json`) and keep its data in one
  `<id>.storyletextension` shard per box plus one at the project root. `validate` checks every value
  against the manifest, reports data for a node that has gone (a warning per entry, kept, never dropped),
  data for an extension the project does not take, and a project whose manifest is missing; `export`
  compiles the values onto each node, editor-only fields left out; `merge` merges an extension shard
  field by field by the manifest it finds in the working tree; `format` takes a new extension version,
  renaming the stages the extension renamed. `pack` carries the manifests.
- **`validate` warns about entries in view and map shards for a card, deck or hand that has gone**, one
  warning each. The entries are kept.
- **`validate` checks an extension's claims on a box's fields**: a box that declares a claimed field with
  another type is an error naming the box, a claimed field's values are checked against the claim, and a
  claim on a field no box declares is a warning. A claim may leave out an enum's values (or a quality's
  stages), and then the box's own are the vocabulary. `export` writes each extension's settings into the
  bundle, resolved.

### Changed

- **`export-html` plays Patter scenes on Patterplay 0.30.0**, in place of 0.28.0.
- **An unresolved merge is marked in the shard itself**, under `unresolved`, naming each clash with both
  sides' values, in every shard type. `validate`, `export` and `pack` refuse a shard carrying the mark, so
  an unresolved merge cannot reach CI from any machine. Resolve the clash, then remove the entry. The
  `.storyletconflict` file is still written beside the shard for the editor, and still never committed.

## [0.15.0] - 2026-10-18

### Changed

- **`export-html` plays Patter scenes on Patterplay 0.28.0**, in place of 0.23.0. A Patter save holding a stage or value its scene no longer has is put back to the default as it loads.
- **`validate` and `build` refuse a quality with fewer than two stages**, or with a stage that has
  no name, by the rule Patter checks too.
- **Field declarations are checked**: a name, used once in its template; a type from `text`,
  `multiline`, `number`, `boolean`, `enum`, `flags` and `quality` (`string` still reads as
  `text`); values for `enum` and `flags`; a default that fits; and a quality field's stages. A
  card's or outcome's value for a quality field must be one of its stages.
- **The codex kit's `body` field is `multiline`.**
- **A default is optional**, on every property and field: left out, the type's holds (false, 0, "",
  the first value or stage) and `build` writes it into the bundle. A field's missing default is no
  longer an error. One that is given must fit its type, on a property too; an enum property left at
  `""` (what Storyletter wrote for "(none)") is a warning, not an error.
- **A change that sets a quality to a name that is not one of its stages is refused**, as a
  condition comparing it with one always was. So is a change that sets it to another quality.
- **A tag that starts a quality on a stage it no longer has** says so in its own words, with the
  stages to choose from in Storyletter.

### Fixed

- **Moving a hand's pin on the project map now makes a published bundle stale.** The content
  hash left out where a box's hands are placed on the map, so with `export.map` on, a bundle could
  carry pins in the wrong place and `storyletengine validate` still called it fresh. Pins on boxes
  that use the project map now count toward the hash whether or not `export.map` is on, so
  re-export any project that places hands on its map after upgrading.

## [0.14.0] - 2026-10-11

### Added

- **`storyletengine licences`** (also `licenses`) prints the Storylet Engine's licence and, in a
  standalone binary, the licence and copyright notice of every library compiled into it. The binary
  carries their code, so it now carries their notices too.

### Changed

- **`dist/cli.js` is now a thin build,** as Patter's is: the CLI's own code, with its libraries
  resolved from `node_modules` beside it. The standalone binaries are still one self-contained file
  each, and their build now runs the binary once (scaffold, validate, list the licences) before it
  signs it.

## [0.13.4] - 2026-10-10

### Changed

- **`export-html` plays Patter scenes on Patterplay 0.23.0**, in place of 0.19.0. Nothing changes in how they play.

## [0.13.3] - 2026-10-10

### Fixed

- **Plastic SCM: writing a file already checked out, again.** 0.13.2 misread what Plastic reports about a checked-out file, so it still tried to check the file out on every write and was refused as locked. It now reads Plastic's report correctly (simple-vc-lib 0.5.2).

## [0.13.2] - 2026-10-10

### Fixed

- **Plastic SCM: writing a file already checked out.** In a workspace that keeps files read-only, a command that wrote a file you already had checked out was refused as locked by your own checkout. It now writes it, and an unchanged file is properly checked out first (simple-vc-lib 0.5.1).

## [0.13.1] - 2026-10-07

### Fixed

- **The playable page and a new project's files name the family again**: the page's credit and its fallback title say Storylet Studio, and so do the header comments in the `.editorconfig`, `.gitattributes` and `.gitignore` that `init` writes, and the merge driver's name. 0.13.0 changed them to Storyletter in error: Storylet Studio is the whole (the format, the engine, the editor), and Storyletter is the editor alone.

## [0.13.0] - 2026-10-06

### Added

- **`<command> --help`** prints that command's usage and exits 0, as does `help <command>`.
- **A flag that takes a value takes it inline**: `--runs=50`, `--where=area=docks`, as
  Storyletter's own `--at=` does.

### Changed

- **`export` and `export-html` refuse a project with a load error.** A shard that does not parse
  used to be dropped and the rest exported, exit 0, so a bundle shipped without that deck's cards.
  Now nothing is written, the error says which shard, and the exit is 1. A load warning still
  exports.
- **`links`, `coverage` and `share-scopes` exit 1 on a load error**, and print the project's
  load issues whatever happens, as `format` now does too.
- **`format` on a folder with no project fails** with the loader's error, where it used to say
  "all shards canonical".
- **Usage errors all start `usage: `** and end on the command's whole usage line, every flag
  included.
- **A flag and its opposite together are refused** (`--map --no-map`, `--assets --no-assets`),
  as are a `--runs` or `--max-turns` that is not a positive whole number.
- **`coverage --propose` warns about the flags it ignores** (`--runs`, `--json` and the rest)
  instead of dropping them in silence.
- **`coverage`'s `unprovided:` and `warning (...)` lines go to standard error**, where every
  other command's warnings go, so `--fail-on-gap`'s reasons do not mix into the report.
- **The playable page says Storyletter**, not the retired name, under the project's title.
- **`play`, `peek`, `deal` and `coverage` run the Storylet Engine 0.11.1**, the October engine
  review: a peek draws no random numbers, a play is all-or-nothing, a taken shared one-shot leaves
  other hands, and a NaN priority is not dealt. Patter-paired projects run Patter 0.19.0.
- **`coverage` plays a dealt card that has no outcomes** with `""`, as a game does, so it no longer
  holds its hand's slot for the whole run; it is still never counted as dealt and never played.
- **`coverage`'s "gated on" hint reads a card's condition, its deck's gate and a computed
  priority**, and no longer an outcome's gate, which never stops a deal.
- **`coverage` names a hand whose own condition uses an @hand name it never has**, and an outcome
  that writes one (`unprovided: ... uses ...`).
- **`links` draws a write of exactly the threshold as enabling** a `>=` or `<=` condition, and
  says each warning once per card, naming the card.
- **`validate` refuses two decks sharing a gameId** anywhere in the project, as it does for every
  other gameId: a deck's address names no box. It no longer says a card can never be dealt
  because of @hand state, and counts `@y = set_flags(@x, +a)` as setting y's flag.
- **`unpack` writes only a project's own files**: shards, pictures directly in `assets/` and
  `game-scopes/*.scopes.json`. A pack with a dot-file or dot-folder entry (a `.git/config`, say)
  is refused whole, and anything else is left out, including a server's `storylets.server.json`,
  which `unpack` used to write into the project.
- **`unpack --merge` writes only the shards the merge changed**, reads each pack once, and writes
  conflict sidecars before their shards.
- **`init` writes the project file last** and takes back what it wrote if a write fails; its editor
  and git files say Storyletter and cover every shard type.

### Fixed

- **Piped output is no longer cut short.** On macOS, `export -o -`, `--json` and the merge
  driver's output stopped at 64 KB when stdout was a pipe, because the process exited before the
  pipe drained.
- **`-o -` writes the file exactly**, with no newline added after it.
- **`--where` takes its value as written.** `--where area=1.0` asked for the tag `1`.
- **`coverage` no longer stops when the engine refuses a play** (an outcome writing an @hand
  name the hand does not have); the refusal is listed as a warning and the run carries on.
- **`unpack` of a file that is not a pack says so**, rather than printing a stack trace.
- **`merge`: two people moving different zones of the project map merge cleanly.** The map was
  merged as if it were the project file, and conflicted.
- **`new box` never writes over a box that was renamed and kept its folder**, and refuses any file
  that already exists; a kit added twice names its second copy's decks apart.
- **`format` never moves a map background whose name points outside the project**, and warns.
- **`export-xlsx` no longer hangs** when two deck titles share their first 31 characters.
- **`pack`, `export-xlsx` and `export --map` create the `-o` folder** when it is not there yet,
  as the text writes always did.
- **`format` says when it cannot delete** a file it moved or emptied, and exits 1, instead of
  carrying on as though it had.
- **`export` writes in one order**, the same as Storyletter's Publish Bundle: the map pictures,
  then the bundle that names them, then the game's scopes file.

## [0.12.0] - 2026-10-02

### Added

- **`format` upgrades a project to the project map.** A project whose boxes each kept a copy of
  the map is folded into one map above the boxes, and the boxes that had hands on it are put on
  it. Pictures move to the project's `assets/` folder. Where the copies disagree, or a name would
  clash once they are one, `format` refuses and says what to change first.

### Changed

- **Bundles are `storylets/bundle@1`**, carrying the project map once, with zones addressed as
  `value.<zone>.<name>`. Runtimes from 0.9.0 read them.
- **`coverage` leads with the cards it reached least.** After the summary, a table lists every
  card under headed columns, **runs dealt**, **dealt**, and **played**, with the never dealt
  first, then the rarest, down to the ones every run deals. `--order deck` lists them deck by
  deck instead. A card dealt in fewer than 5% of runs is marked `~`, and one dealt but never
  played is marked `!`. The reasons a never-dealt card gives now sit under its row. A new line
  counts the never dealt, the rarely dealt, and the dealt but never played, and another says how
  the runs ended. Each hand is counted out of the cards that could come up there, not out of its
  whole box. `--json` gains `dealtRuns`, `playedRuns`, `rare`, `deckName`, and
  `boxName` on each card, and `totals` and `rareThresholdPct` on the report.

## [0.11.0] - 2026-09-26

### Added

- **`export-html` carries the dialogue** for a project paired with Patter that names the boxes
  Patter performs (`patterBoxes`): the page plays those cards' Patter scenes, from the Patter
  project's published bundle.

## [0.10.0] - 2026-09-26

### Added

- **`validate` checks cards against their Patter scenes** when the project names its Patter
  project (the project file's `patter`, a path relative to it). It reads the Patter project's
  published bundle and reports, on each card with a scene of its name, an outcome the scene names
  that the card doesn't have, or a branch that can't say which of several outcomes it reached
  (errors), and an outcome no branch reaches or a scene no card plays (warnings). An unpublished
  or missing Patter project is a warning, and the check waits.

## [0.9.0] - 2026-09-25

### Added

- **`share-scopes`**, the terminal's version of Storyletter's File > Share Scopes with Other Tools: makes the game's `game-scopes/` folder (in `--at DIR`, else at the version-control root above the project) with `storylets.scopes.json` and a `game.scopes.json` holding the project's `@world`. A folder another tool already made is joined, never replaced, and the project names a folder it wouldn't find by looking up.

## [0.8.0] - 2026-09-24

### Added

- **Shared game scopes.** Where the game keeps a `game-scopes/` folder (found by looking in the project folder and each folder above, up to the repository root, or named by the project's new `gameScopes` field), the CLI reads every `*.scopes.json` in it. `export` writes `game-scopes/storylets.scopes.json`, the project's `@story` declarations for the other tools, and only when it changed; it never creates the folder. `validate` warns when that file is out of date, reports a scopes file that won't parse or a scope two files declare as an error, and checks references into the other tools' scopes as warnings: a name their file doesn't declare, a type mismatch, or an outcome writing a property it marks read-only. `@world` comes from `game.scopes.json` when that declares it, with a warning if the project's copy differs. A game's own scope such as `@player` compiles once the folder declares it.
- **`peek`, `deal` and `coverage` play content that names another engine**, where the game shares its scopes: the other engines are stood in from the defaults their files declare. Without the folder, such content is still refused, as before.
- **Packs carry the game's shared scopes.** Where the project has a `game-scopes/` folder, `pack` carries a read-only copy of every `*.scopes.json` in it, listed in the manifest's new `gameScopes`, and `unpack` writes it to `game-scopes/` inside the unpacked project, so `validate`, `peek`, `deal` and `coverage` there know the other tools' names. `unpack --merge` never writes the returned copy back. If the other author changed the World properties, it writes the merged list to your `game.scopes.json` too and prints `updated the game's World properties`, since your next save would otherwise copy the old list back into the project; if that file won't parse, it warns and leaves it alone. A project with no folder packs to the same bytes as before, and older packs unpack as they always did.

## [0.7.0] - 2026-09-24

### Changed

- **The Storylet Engine 0.8.0 inside.** `peek`, `deal`, `coverage`, and `export-html` run the engine games ship with this release: one property registry per game, shared with Patter, and the new save format. A playable page exported before still plays, and a save it wrote still loads.

### Added

- **A card can name Patter's shared properties.** `validate` and `export` accept `@patter.visits` in a condition and `@patter.gold` in an outcome's changes, with no project setting, and leave checking the name to Patter. The bundle records which other engines its content names. `peek`, `deal`, and `coverage` run the Storylet Engine on its own, so they refuse such content with a message naming the scope, rather than quietly reading false.

## [0.6.0] - 2026-09-13

### Added

- **Outcome fields.** A box may declare `outcomeFields` beside its card template, and an
  outcome fills them in `fields`, exactly as a card fills the card template: the one line a
  press shows without spending a card on it. `validate` and `export` hold them to the card
  template's rule, so an outcome field the box does not declare, or one of the wrong type,
  is a publish error naming the outcome (`field: "outcomeFields"`). A stripped bundle keeps
  them, since they are game data and not author metadata, and a project that declares none
  compiles to the bytes it did. `contract show` lists the outcome fields a venue reads beside
  the card fields it reads, and `validate` refuses to drop a declared one a contract names.

### Changed

- **`contract show` says `dealt here` against a hand a venue depends on**, in place of a sentence
  about what deals it. What the far end runs is the far end's business; what the contract records is
  that this hand is dealt at that installation.

- **The box map moved into a shard of its own, `map.storyletmap`.** Where a box's hands stand
  used to sit inside `view.storyletview` beside the deck canvases. It does not any more: a
  hand's position ships in the bundle's `maps` block and is where a screen or a kiosk stands,
  which makes it the designer's shape, while a deck's canvas is the author's working drawing.
  One file could not be both. The compiled bundle is unchanged, byte for byte, so nothing a
  game loads moved.

  `storyletengine format` **is the migration**: it moves a map it finds in a view shard into
  the box's map shard, and deletes a view shard that held nothing else. The compiler reads the
  old address for one release and warns, naming that command; after the next release a map
  left in a view shard is ignored. `pack`, `unpack --merge` and the merge driver all carry the
  new extension, and `init` registers it in `.gitattributes`, `.editorconfig` and the VS Code
  file associations it writes.

### Fixed

- **`unpack --merge` no longer refuses the whole return leg over a file both authors created.**
  A shard present in the working copy and in the returned pack, but absent from the pack that
  was sent, has no common ancestor, so the merge sees an empty base. The three-way merge read
  that empty base as version skew and threw, which failed every other shard in the pack along
  with it. An absent ancestor is now what it says it is: the shard merges as "added on both
  sides", agreeing content merging cleanly and a real disagreement landing in a
  `.storyletconflict` sidecar like any other. A base that genuinely names a different schema
  version is still refused, and so is a base with content but no schema at all.

## [0.5.0] - 2026-09-06

### Added

- **`contract show`**: what each installation contract in `contracts/` depends on, entity by entity (design/engine-server.md 4.11). A venue's server writes the contract; `validate` refuses a build that breaks one, and every message names the venue that cares.

- **`validate` warns about content above the project's play rung** (design/engine-server.md 4.10): a shared declaration or deck in a solo project, durable content below venue, each warning naming a way out the editor can actually take.

- **`coverage` reads a timed box's budget as time** when every box in the project agrees on a unit, and the sweep ticks a timed box itself, since the harness is the host (design/engine-server.md 4.8).

### Changed

- **`--set` takes the address `listProperties()` prints, by gameId** (design/engine-server.md 4.4): `box.village.mood`, `hand.the-elder.zone`. The internal-id form still works this release and prints a diagnostic naming the address to move to; it is refused after the next runtime release. A tag two boxes both name is addressed by its box, `value.harbour/docks.danger`, and the ambiguous short form is refused with both candidates named.

- **`--set` can write a read-only `@world` value.** `writable: false` is the story's promise not to write a value, never the host's, and the CLI is a host.

- **A tag's `gameId` is now unique within its box**, across all of that box's tag groups, and
  `validate` says so. A tag's properties are addressed as `value.<box>/<tag>.<name>`, which
  qualifies by box and no further, so two groups in one box that both name a tag `docks` share
  one address: the first answers to it and the second cannot be addressed at all. This release
  warns, naming the box, both groups and the shared name; the next refuses it. The fix is to
  rename one of the two tags, or to pin a distinct `gameId` on one of them.

## [0.4.0] - 2026-09-04

### Changed

- **`init` publishes beside the project, never inside it**: a new project's `export.bundle` is `../storylet-dist/<name>.storyletsc`, and `export` on a project that pins none writes there too (it was `dist/` inside the `.storylets` folder, which is the document). Patterpad's `../patter-dist/<name>.patterc`, name for name.

## [0.3.0] - 2026-09-01

### Changed

- **Compiled bundles carry the aligned expression semantics.** A bare condition passes on a
  non-empty string or flag list as well as a boolean or number, and flags compare as a set rather
  than by the order they were added. Both come from the engine the CLI compiles against, and both
  mean a condition can change its answer, so a project compiled with this release may play
  differently from one compiled before it. The four runtimes agree with each other and with
  Storyletter about all of it.

- Packing is unchanged in behaviour, but its zip-slip guards and deterministic-archive settings now
  come from `@wildwinter/toolkit`, shared with Patterplay rather than kept as a second copy here.


## [0.2.0] - 2026-08-31

### Fixed

- **`validate` no longer reports playable cards as impossible.** The reachability
  check argues that one latch can only become true after another, which is only sound
  when becoming true requires something to have written it. It was making that
  argument about state that needs no writer: a property whose declared default already
  holds it, a property written somewhere in a shape the check cannot read, and a
  `@world` ref the game owns and can change in either direction whenever it likes.

  This matters more from the CLI than from the editor, because `validate` is what
  gates a build. A false "this card can never be dealt" in CI fails a pull request
  over content that plays perfectly well.

## [0.1.0] - 2026-08-30

The first public release, shipping as a standalone executable per platform: no Node, no npm,
nothing to install alongside it.

### Added

- **Project lifecycle**: `init` scaffolds a project (starter box, editor associations, git
  config) and `new box` adds a box from a kit.
- **The publish gate**: `validate` (bundle staleness and canonical form), `format` with a
  `--check` mode that writes nothing, for CI.
- **Compiling and publishing**: `export` to the `.storyletsc` bundle your game loads, with
  `--map` / `--no-map` overriding the project's map setting; `export-html` for one
  self-contained playable page; `export-xlsx` for the whole project as a readable workbook.
- **Playing without a game**: `peek` looks at the stock through the reference runtime and
  `deal` refreshes a hand, both with `--set`, `--seed` and `--deal-all`, so a scripted run can
  ask "what would come up here?" and get the same answer the engine gives.
- **Sending a project**: `pack` and `unpack`, including `unpack --merge --base` to fold a
  returned pack back into the project it came from.
- **Version control**: `merge`, a 3-way merge of storylets source by immutable id, resolving to
  OURS and leaving a `.storyletconflict` sidecar. `--path` names where that sidecar belongs
  when `-o` is a VCS temp file, which is what git's `%P` gives you.
- **Reading a project**: `resolve` finds an item by gameId, id or title and says which box, deck
  and shard holds it (the same lookup as Storyletter's `--at`); `links` reports which cards can
  turn which others on and off, from conditions and outcomes alone with no playthrough.
- **Coverage**: seeded random playthroughs reporting what your content can actually reach.

macOS binaries are Developer ID signed. Windows ships unsigned by policy, so SmartScreen asks
for "More info" then "Run anyway" on first run.

- **`--version`** (also `-v`, and a bare `version` command). A standalone binary has no
  package.json beside it and no npm to ask, so without this there is no way to answer "what are
  you running?". The number is inlined from the manifest at build time by both shipping paths,
  so it cannot drift from the tag the release is named for.
