// The lockstep check under `npm test`, so a runtime manifest or version constant that's drifted fails locally,
// not only in CI. It reads through the check's own report rather than running the script in a child process.
import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs module, shared with the release scripts
import { lockstepReport } from "./lib/storylet-engine-runtimes.mjs";

describe("the Storylet Engine runtimes", () => {
  it("share one minor, and each runtime's manifest and version constant agree", () => {
    expect(lockstepReport().problems).toEqual([]);
  });
});
