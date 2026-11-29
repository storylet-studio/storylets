// Verify the four Storylet Engine runtimes share ONE minor, and each says one version of itself.
//
// The four share MAJOR.MINOR and each has its own PATCH (Ian 2026-11-29, as Patterplay): Unity 1.1.3 beside Godot
// 1.1.0 is right, Unity 1.2.0 beside Godot 1.1.0 is not. A minor moves all four together through `bump:play`, so a
// split minor means something moved one runtime by hand, or a Changesets cascade bumped the JS runtime on its own.
// Run in CI (`npm run lockstep`) and by `npm test` (scripts/runtime-lockstep.test.ts).
//
// It also holds each runtime's version constant (STORYLET_ENGINE_VERSION and its ports' spellings) to that runtime's
// manifest, since game code reads the constant to check the Storylet Engine it's running on, and play-helpers to the
// JS runtime's number, since they ship together. (Patter's check-runtime-lockstep.mjs, carried across.)

import { RUNTIMES, lockstepReport } from "./lib/storylet-engine-runtimes.mjs";

const { problems, rows, minor } = lockstepReport();
if (problems.length) {
  console.error("The four Storylet Engine runtimes are OUT OF LOCKSTEP:\n");
  console.error(rows.join("\n"));
  console.error("");
  for (const p of problems) console.error(`  - ${p}`);
  console.error("\nThe four share MAJOR.MINOR, and each runtime's manifest and constant carry its one version. Realign them with");
  console.error("`npm run bump:play` (a Changesets cascade may have bumped the JS runtime on its own).");
  process.exit(1);
}
console.log(`Storylet Engine runtimes in lockstep on ${minor}: ${RUNTIMES.map((r) => `${r.name} ${r.readManifest()}`).join(", ")}`);
