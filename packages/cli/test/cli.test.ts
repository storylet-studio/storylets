// ---------------------------------------------------------------------------
// Drives the CLI through run() (no subprocess): usage errors, then the full
// lifecycle in a temp dir - init, validate, deal, export, staleness, format -
// and asks against the saltmarsh example (claims visible via peek).
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";
import { hostScopeDecls } from "@storylet-studio/model";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalStringify, loadProject, parseSource, runExport } from "@storylet-studio/ops";
import { run } from "../src/main.js";

const exampleDir = fileURLToPath(new URL("../../../examples/saltmarsh.storylets", import.meta.url));

interface Capture {
  out: string[];
  err: string[];
  io: { log: (l: string) => void; error: (l: string) => void };
}
const capture = (): Capture => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { log: (l) => out.push(l), error: (l) => err.push(l) } };
};
const call = async (...argv: string[]): Promise<Capture & { code: number }> => {
  const c = capture();
  const code = await run(argv, c.io);
  return { ...c, code };
};

describe("usage", () => {
  it("no command prints usage and exits 2", async () => {
    const r = (await call());
    expect(r.code).toBe(2);
    expect(r.out.join("\n")).toContain("Usage:");
  });

  it("help exits 0", async () => {
    expect((await call("help")).code).toBe(0);
  });

  it("unknown command exits 2", async () => {
    expect((await call("frobnicate")).code).toBe(2);
  });

  it("unknown flag exits 2", async () => {
    expect((await call("validate", "--frob")).code).toBe(2);
  });

  it("peek without a box exits 2", async () => {
    expect((await call("peek")).code).toBe(2);
  });

  it("new without 'box' exits 2, as does an unknown kit", async () => {
    expect((await call("new")).code).toBe(2);
    expect((await call("new", "deck")).code).toBe(2);
    expect((await call("new", "box", ".", "--kit", "space-opera")).code).toBe(2);
  });

  it("deal without a hand exits 2", async () => {
    expect((await call("deal")).code).toBe(2);
  });
});

describe("lifecycle: init -> draw -> export -> validate -> format", () => {
  const tmp = mkdtempSync(join(tmpdir(), "storyletengine-"));
  const dir = join(tmp, "demo.storylets");

  it("init scaffolds a project", async () => {
    const r = (await call("init", join(tmp, "demo"), "--name", "Demo", "--vcs", "git"));
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "demo.storyletproj"))).toBe(true);
    expect(existsSync(join(dir, ".gitattributes"))).toBe(true);
    expect(existsSync(join(dir, ".vscode", "settings.json"))).toBe(true);
  });

  it("re-init refuses to overwrite", async () => {
    const r = (await call("init", join(tmp, "demo")));
    expect(r.code).toBe(1);
    expect(r.err.join()).toContain("already exists");
  });

  it("the fresh scaffold validates clean (and canonical)", async () => {
    const r = (await call("validate", dir));
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
  });

  it("new box scaffolds a blank box that validates clean; a second dedupes", async () => {
    const r = (await call("new", "box", dir));
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "new-box", "box.storyletbox"))).toBe(true);
    expect(existsSync(join(dir, "new-box", "tags.storylettags"))).toBe(true);
    expect(existsSync(join(dir, "new-box", "hands.storylethands"))).toBe(true);
    expect((await call("validate", dir)).code).toBe(0);
    const second = (await call("new", "box", dir));
    expect(second.code).toBe(0);
    expect(existsSync(join(dir, "new-box-2", "box.storyletbox"))).toBe(true);
  });

  it("new box --kit rpg lands the narrated starter, valid and dealable", async () => {
    const r = (await call("new", "box", dir, "--kit", "rpg"));
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    const hands = readFileSync(join(dir, "new-box-3", "hands.storylethands"), "utf8");
    expect(hands).toContain('gameId: "encounters-at"');
    expect(hands).toContain('title: "Tavern encounters"');
    expect((await call("validate", dir)).code).toBe(0);
    // The kit's hand deals its sample card straight away (deal by name).
    const dealt = (await call("deal", "tavern-encounters", dir));
    expect(dealt.code).toBe(0);
    expect(dealt.out.join("\n")).toContain("a-strangers-wager");
  });

  it("the starter hand deals the welcome card", async () => {
    const r = (await call("deal", "whats-next", dir));
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toContain("welcome");
    expect(r.out.join("\n")).not.toContain("what-now");   // gated until started
    const started = (await call("deal", "whats-next", dir, "--set", "story.started=true"));
    expect(started.out.join("\n")).toContain("what-now");
  });

  it("export writes the bundle; validate stays clean", async () => {
    expect((await call("export", dir)).code).toBe(0);
    expect(existsSync(join(dir, "..", "storylet-dist", "demo.storyletsc"))).toBe(true);   // published BESIDE the project
    expect((await call("validate", dir)).code).toBe(0);
  });

  // The geometry opt-in, end to end: a project with a drawn map, exported both
  // ways. The picture has to land BESIDE the bundle at the path the bundle
  // names, which is the half a unit test of the op cannot see.
  it("export --map carries the map and writes its pictures beside the bundle", async () => {
    // The rpg kit made this project's map (the kit's zones, at the root). A
    // picture goes behind it, in the project's one assets folder.
    const mapPath = join(dir, "map.storyletmap");
    const map = parseSource(readFileSync(mapPath, "utf8")) as { group: { templates: { spatial: Record<string, unknown> } } };
    map.group.templates.spatial["backgrounds"] = [{ id: "g_1", file: "plan.png", x: 0, y: 0, width: 8, height: 8 }];
    writeFileSync(mapPath, canonicalStringify(map));
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", "plan.png"), Buffer.from("89504e470d0a1a0a", "hex"));

    const off = (await call("export", dir));
    expect(off.code).toBe(0);
    const bundlePath = join(dir, "..", "storylet-dist", "demo.storyletsc");
    const plain = JSON.parse(readFileSync(bundlePath, "utf8"));
    expect(plain.map.group.gameId).toBe("area");
    expect(plain.map.geometry).toBeUndefined();
    expect(existsSync(join(dir, "..", "storylet-dist", "assets"))).toBe(false);

    const on = (await call("export", dir, "--map"));
    expect(on.err).toEqual([]);
    expect(on.code).toBe(0);
    expect(on.out.join("\n")).toContain("1 map picture(s)");
    const geometry = JSON.parse(readFileSync(bundlePath, "utf8")).map.geometry;
    expect(geometry.zones.map((z: { tag: string }) => z.tag).sort()).toEqual(["market", "tavern"]);
    expect(geometry.backgrounds[0].file).toBe("assets/plan.png");
    expect(existsSync(join(dir, "..", "storylet-dist", "assets", "plan.png"))).toBe(true);

    // Put the project back the way the rest of this lifecycle expects it.
    (await call("export", dir));
  });

  it("editing a shard trips the staleness gate; export clears it", async () => {
    const deckPath = join(dir, "main", "decks", "starter.storyletdeck");
    const edited = readFileSync(deckPath, "utf8").replace("priority: 1,", "priority: 5,");
    expect(edited).not.toBe(readFileSync(deckPath, "utf8"));   // the edit must actually land
    writeFileSync(deckPath, edited);
    const stale = (await call("validate", dir));
    expect(stale.code).toBe(1);
    expect(stale.err.join()).toContain("stale");
    expect((await call("export", dir)).code).toBe(0);
    expect((await call("validate", dir)).code).toBe(0);
  });

  it("format --check flags drift, format fixes it", async () => {
    const boxPath = join(dir, "main", "box.storyletbox");
    const canonical = readFileSync(boxPath, "utf8");
    writeFileSync(boxPath, canonical.replace(/\n/g, "\n\n"));   // still JSON5, no longer canonical
    expect((await call("format", dir, "--check")).code).toBe(1);
    expect((await call("format", dir)).code).toBe(0);
    expect(readFileSync(boxPath, "utf8")).toBe(canonical);
    expect((await call("format", dir, "--check")).code).toBe(0);
  });
});

// The project map migration from the terminal (design/project-map-contract.md
// 4.2): an old project's map group and its picture move to the root, which is
// the one thing a planned write cannot do on its own (the picture is bytes).
describe("format moves a project from before the project map onto it", () => {
  const tmp = mkdtempSync(join(tmpdir(), "storyletengine-pm-"));
  const dir = join(tmp, "old.storylets");

  it("is refused by export until format has run, then moves the map and its picture", async () => {
    expect((await call("init", dir)).code).toBe(0);
    writeFileSync(join(dir, "main", "tags.storylettags"), canonicalStringify({
      schema: "storylets/tags@0",
      groups: [{
        id: "d_zone", gameId: "zone",
        tags: [{ id: "v_yard", gameId: "yard", templates: { spatial: { polygon: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }] } } }],
        templates: { spatial: { map: true, backgrounds: [{ id: "g_1", file: "plan.png", x: 0, y: 0, width: 8, height: 8 }] } },
      }],
    }));
    mkdirSync(join(dir, "main", "assets"), { recursive: true });
    writeFileSync(join(dir, "main", "assets", "plan.png"), Buffer.from("89504e470d0a1a0a", "hex"));

    const refused = await call("export", dir);
    expect(refused.code).toBe(1);
    expect(refused.err.join("\n")).toContain("run `storyletengine format` to move it");
    expect((await call("format", dir, "--check")).code).toBe(1);

    const moved = await call("format", dir);
    expect(moved.err).toEqual([]);
    expect(moved.code).toBe(0);
    expect(moved.out).toContain('the map of "main" is the project map ("zone", 1 zones)');
    expect(moved.out.at(-1)).toBe("formatted 3 shard(s), moved 1 picture(s)");
    expect(existsSync(join(dir, "map.storyletmap"))).toBe(true);
    expect(existsSync(join(dir, "assets", "plan.png"))).toBe(true);
    expect(existsSync(join(dir, "main", "assets"))).toBe(false);

    expect((await call("format", dir, "--check")).code).toBe(0);
    expect((await call("export", dir, "--map")).code).toBe(0);
  });
});

describe("init --vcs and --bundle: the family's version control setup", () => {
  const tmp = mkdtempSync(join(tmpdir(), "storyletengine-vcs-"));

  it("--vcs perforce writes .p4ignore and the Perforce guide, and records the system", async () => {
    const r = await call("init", join(tmp, "p4"), "--vcs", "perforce", "--bundle", "ignore");
    expect(r.code).toBe(0);
    const dir = join(tmp, "p4.storylets");
    expect(existsSync(join(dir, ".p4ignore"))).toBe(true);
    expect(readFileSync(join(dir, ".p4ignore"), "utf8")).toMatch(/^\*\.storyletsc$/m);
    expect(existsSync(join(dir, ".gitattributes"))).toBe(false);
    expect(readFileSync(join(dir, "vcs-setup.md"), "utf8")).toContain("## Perforce");
    expect((parseSource(readFileSync(join(dir, "p4.storyletproj"), "utf8")) as { vcs?: string }).vcs).toBe("perforce");
  });

  it("with no --vcs, only the guide (every system) and no system recorded", async () => {
    expect((await call("init", join(tmp, "plain"))).code).toBe(0);
    const dir = join(tmp, "plain.storylets");
    expect(existsSync(join(dir, ".gitattributes"))).toBe(false);
    expect(existsSync(join(dir, ".gitignore"))).toBe(false);
    expect(readFileSync(join(dir, "vcs-setup.md"), "utf8")).toContain("## SVN");
  });

  it("an unknown --vcs or --bundle is a usage error", async () => {
    expect((await call("init", join(tmp, "bad1"), "--vcs", "hg")).code).toBe(2);
    expect((await call("init", join(tmp, "bad2"), "--bundle", "maybe")).code).toBe(2);
  });
});

describe("mergetool: the one global merge tool, BASE THEIRS OURS OUT", () => {
  const tmp = mkdtempSync(join(tmpdir(), "storyletengine-mergetool-"));
  const deck = (cards: string): string => `{ schema: "storylets/deck@0", deck: { id: "k_1", gameId: "main", properties: [] }, cards: [${cards}] }\n`;
  const card = (id: string, extra = ""): string => `{ id: "${id}", gameId: "${id.slice(2)}", priority: 0, redraw: "always", outcomes: []${extra} }`;

  it("storylets source gets the structured merge, written to OUT, no sidecar when clean", async () => {
    const [b, t, o, out] = ["base", "theirs", "ours", "out"].map((n) => join(tmp, `${n}.storyletdeck`)) as [string, string, string, string];
    writeFileSync(b, deck(card("c_1", ', title: "Old"')));
    writeFileSync(o, deck(`${card("c_1", ', title: "New"')}, ${card("c_2")}`));
    writeFileSync(t, deck(card("c_1", ', title: "Old", condition: "@story.go"')));
    const r = await call("mergetool", b, t, o, out);
    expect(r.code).toBe(0);
    const merged = readFileSync(out, "utf8");
    expect(merged).toContain('title: "New"');
    expect(merged).toContain('condition: "@story.go"');
    expect(merged).toContain('id: "c_2"');
    expect(existsSync(`${out}.storyletconflict`)).toBe(false);
  });

  it("a clash exits 1 with the sidecar beside OUT, the real file", async () => {
    const [b, t, o, out] = ["cb", "ct", "co", "cout"].map((n) => join(tmp, `${n}.storyletdeck`)) as [string, string, string, string];
    writeFileSync(b, deck(card("c_1", ', title: "Old"')));
    writeFileSync(o, deck(card("c_1", ', title: "Ours"')));
    writeFileSync(t, deck(card("c_1", ', title: "Theirs"')));
    expect((await call("mergetool", b, t, o, out)).code).toBe(1);
    expect(existsSync(`${out}.storyletconflict`)).toBe(true);
  });

  it("anything else goes to --fallback, with the four files in order, and returns its code", async () => {
    const record = join(tmp, "argv.json");
    const script = join(tmp, "fallback.cjs");
    writeFileSync(script, `require("fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2))); process.exit(4);`);
    const files = ["b.txt", "t.txt", "o.txt", "out.txt"].map((n) => join(tmp, n));
    const r = await call("mergetool", ...files, "--fallback", `${process.execPath} ${script}`);
    expect(r.code).toBe(4);
    expect(JSON.parse(readFileSync(record, "utf8"))).toEqual(files);
  });

  it("anything else with no --fallback exits 2; fewer than four files is a usage error", async () => {
    expect((await call("mergetool", ...["b.txt", "t.txt", "o.txt", "out.txt"].map((n) => join(tmp, n)))).code).toBe(2);
    expect((await call("mergetool", "a", "b")).code).toBe(2);
  });
});

describe("merge: the git-driver flow", () => {
  const tmp = mkdtempSync(join(tmpdir(), "storyletengine-merge-"));
  // A deck shard in three versions: BASE, OURS (title edit + a new card),
  // THEIRS (condition edit on the same card).
  const deckShard = (cards: string): string => `{
  schema: "storylets/deck@0",
  deck: { id: "k_1", gameId: "main", properties: [] },
  cards: [${cards}],
}
`;
  const cardSrc = (id: string, extra = ""): string =>
    `{ id: "${id}", gameId: "${id.slice(2)}", priority: 0, redraw: "always", outcomes: []${extra} }`;

  const basePath = join(tmp, "base.storyletdeck");
  const oursPath = join(tmp, "ours.storyletdeck");
  const theirsPath = join(tmp, "theirs.storyletdeck");

  it("a clean structured merge writes canonical output, exit 0", async () => {
    writeFileSync(basePath, deckShard(cardSrc("c_1", ', title: "Old"')));
    writeFileSync(oursPath, deckShard(`${cardSrc("c_1", ', title: "New"')}, ${cardSrc("c_2")}`));
    writeFileSync(theirsPath, deckShard(cardSrc("c_1", ', title: "Old", condition: "@story.go"')));
    const r = (await call("merge", basePath, oursPath, theirsPath, "-o", oursPath));
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    const merged = readFileSync(oursPath, "utf8");
    expect(merged).toContain('title: "New"');
    expect(merged).toContain('condition: "@story.go"');
    expect(merged).toContain('id: "c_2"');
    expect(existsSync(`${oursPath}.storyletconflict`)).toBe(false);
  });

  it("a conflicted merge keeps OURS, writes the sidecar, exit 1", async () => {
    writeFileSync(basePath, deckShard(cardSrc("c_1", ", priority: 0")));
    writeFileSync(oursPath, deckShard(cardSrc("c_1", ", priority: 5")));
    writeFileSync(theirsPath, deckShard(cardSrc("c_1", ", priority: 9")));
    const r = (await call("merge", basePath, oursPath, theirsPath, "-o", oursPath));
    expect(r.code).toBe(1);
    expect(readFileSync(oursPath, "utf8")).toContain("priority: 5");
    const sidecar = JSON.parse(readFileSync(`${oursPath}.storyletconflict`, "utf8"));
    expect(sidecar.conflicts).toHaveLength(1);
    expect(sidecar.conflicts[0]).toMatchObject({ id: "c_1", kind: "both-changed", ours: 5, theirs: 9 });
  });

  it("a lingering sidecar blocks validate until resolved", async () => {
    // Plant the conflicted state inside a real project.
    const projTmp = mkdtempSync(join(tmpdir(), "storyletengine-sidecar-"));
    expect((await call("init", join(projTmp, "demo"))).code).toBe(0);
    const dir = join(projTmp, "demo.storylets");
    const sidecar = join(dir, "main", "decks", "starter.storyletdeck.storyletconflict");
    writeFileSync(sidecar, '{ "type": "deck", "conflicts": [], "warnings": [] }\n');
    const blocked = (await call("validate", dir));
    expect(blocked.code).toBe(1);
    expect(blocked.err.join()).toContain("unresolved merge sidecar");
    // Resolving = deleting the sidecar; a clean re-merge would do the same.
    rmSync(sidecar);
    expect((await call("validate", dir)).code).toBe(0);
  });

  it("schema version skew exits 2 (the VCS falls back)", async () => {
    writeFileSync(basePath, deckShard(cardSrc("c_1")).replace("deck@0", "deck@1"));
    writeFileSync(oursPath, deckShard(cardSrc("c_1")));
    writeFileSync(theirsPath, deckShard(cardSrc("c_1")));
    const r = (await call("merge", basePath, oursPath, theirsPath, "-o", oursPath));
    expect(r.code).toBe(2);
    expect(r.err.join()).toContain("skew");
  });

  it("unparseable input exits 2", async () => {
    writeFileSync(basePath, "not json5 {{{");
    const r = (await call("merge", basePath, oursPath, theirsPath, "-o", oursPath));
    expect(r.code).toBe(2);
  });
});

describe("asks against the saltmarsh example", () => {
  it("peeks the docks stock, ranked", async () => {
    const r = (await call("peek", "encounters", exampleDir,
      "--where", "area=docks", "--set", "value.docks.danger=3"));
    expect(r.code).toBe(0);
    expect(r.out).toEqual([
      '1. ambush-at-the-ford  "Ambush at the ford"',
      '2. rat-job  "A rat job"',
      '3. mysterious-stranger  "The mysterious stranger"',
    ]);
  });

  it("deal refreshes the hand; --deal-all makes claims visible to a peek", async () => {
    const dealt = (await call("deal", "docks-street", exampleDir, "--set", "value.docks.danger=3"));
    expect(dealt.code).toBe(0);
    // Two slots, by priority: the ambush (p2) and the rat job (p1).
    expect(dealt.out).toEqual([
      '1. ambush-at-the-ford  "Ambush at the ford"',
      '2. rat-job  "A rat job"',
    ]);
    // --set applies before --deal-all, so the hand seats the same two; the
    // peek respects the claims and only the stranger is left.
    const r = (await call("peek", "encounters", exampleDir,
      "--where", "area=docks", "--set", "value.docks.danger=3", "--deal-all"));
    expect(r.code).toBe(0);
    expect(r.out).toEqual(['1. mysterious-stranger  "The mysterious stranger"']);
  });

  it("--set writes a read-only @world property: the promise binds the story, not the host", async () => {
    // Reboot.md 10. The declaration says the STORY never writes @world.danger;
    // `--set` is the host speaking, and a host tool that cannot set the value
    // it is testing against is no use. Rewritten through the parser and the
    // canonical formatter, never by patching the shard text.
    const dir = join(mkdtempSync(join(tmpdir(), "storyletengine-readonly-")), "copy.storylets");
    cpSync(exampleDir, dir, { recursive: true });
    const projPath = join(dir, "saltmarsh.storyletproj");
    const shard = parseSource(readFileSync(projPath, "utf8")) as Parameters<typeof hostScopeDecls>[0];
    for (const d of hostScopeDecls(shard, "world")) if (d.name === "danger") Object.assign(d, { writable: false });
    writeFileSync(projPath, canonicalStringify(shard));

    const r = (await call("deal", "docks-street", dir, "--set", "world.danger=3"));
    expect(r.code).toBe(0);
    expect(r.err).toEqual([]);
  });

  it("an unknown hand reports and exits 1", async () => {
    const r = (await call("deal", "no-such-hand", exampleDir));
    expect(r.code).toBe(1);
    expect(r.err.join()).toContain("no-such-hand");
  });
});

describe("coverage against the saltmarsh example", () => {
  it("finds the ambush gap (a chicken-and-egg gate) and reports per hand", async () => {
    const r = (await call("coverage", exampleDir, "--runs", "15", "--max-turns", "20", "--seed", "1"));
    expect(r.code).toBe(0);   // gaps report, but only --fail-on-gap gates
    const out = r.out.join("\n");
    // The ambush needs @hand.danger >= 2, and only its own outcome lowers
    // danger - nothing raises it, so it is honestly never dealt.
    expect(out).toMatch(/^ {2}\? +0% +0 +0 {2}\[Docks\] ambush-at-the-ford$/m);
    // Out of the three cards the hand's tags admit, not the box's four.
    expect(out).toMatch(/hand docks-street: saw 2\/3 cards that can come up here, over \d+ deal\(s\) in all runs/);
  });

  it("counts the three kinds worth a look, and says how the runs ended", async () => {
    const out = (await call("coverage", exampleDir, "--runs", "15", "--max-turns", "20", "--seed", "1")).out.join("\n");
    expect(out).toContain("never dealt 2, rarely dealt 0 (under 5% of runs), dealt but never played 0");
    expect(out).toMatch(/^runs ended: \d+ saw everything, \d+ ran to the turn cap, \d+ stuck$/m);
  });

  it("leads with the least reached, under headed columns and a key to the marks", async () => {
    const lines = (await call("coverage", exampleDir, "--runs", "15", "--max-turns", "20", "--seed", "1")).out;
    expect(lines).toContain("runs dealt = share of runs that dealt the card at least once; dealt, played = times across all runs; n/a = no outcomes");
    expect(lines).toContain("‼ never dealt   ? never dealt, gated on state nothing sets   ~ rarely dealt (under 5% of runs)   ! dealt, never played");
    const heading = lines.indexOf("    runs dealt   dealt  played  card");
    expect(lines[heading - 1]).toBe("least reached first");
    // Both never dealt first, in deck order between them, each with its gate
    // line under it, since each waits on cards that never came up either.
    // (The pickpocket's is its deck's gate; the ambush's outcome gates no
    // longer count against it: the CLI review, October 2026, item 11.)
    expect(lines[heading + 1]).toMatch(/^ {2}\? +0% .*ambush-at-the-ford$/);
    expect(lines[heading + 2]).toMatch(/^ {8}gated on @hand\.danger, written only by ambush-at-the-ford, which never came up either$/);
    expect(lines[heading + 3]).toMatch(/^ {2}\? +0% .*\[Market\] pickpocket$/);
    expect(lines[heading + 4]).toMatch(/^ {8}gated on @story\.reputation, written only by ambush-at-the-ford, pickpocket, which never came up either$/);
    expect(lines[heading + 5]).toMatch(/^ {4} +100% .*mysterious-stranger$/);
    expect(lines[heading + 6]).toMatch(/^ {4} +100% .*rat-job$/);
  });

  it("--order deck lists the cards deck by deck, as authored, each deck counting its gaps", async () => {
    const lines = (await call("coverage", exampleDir, "--runs", "15", "--max-turns", "20", "--seed", "1", "--order", "deck")).out;
    expect(lines).not.toContain("least reached first");
    const docks = lines.indexOf("Docks  (1 never dealt)");
    const market = lines.indexOf("Market  (1 never dealt)");
    expect(docks).toBeGreaterThan(0);
    expect(market).toBeGreaterThan(docks);
    expect(lines[docks + 1]).toBe("    runs dealt   dealt  played  card");
    expect(lines[docks + 2]).toMatch(/ambush-at-the-ford$/);
    expect(lines[market + 2]).toMatch(/^ {2}\? .* pickpocket$/);
    expect(lines[market + 3]).toMatch(/^ {8}gated on @story\.reputation/);
    expect(lines[market + 4]).toMatch(/100% .* mysterious-stranger$/);
  });

  it("--order takes least or deck, and nothing else", async () => {
    const r = await call("coverage", exampleDir, "--runs", "1", "--order", "script");
    expect(r.code).toBe(2);
    expect(r.err.join()).toContain("--order must be least or deck");
  });

  it("--fail-on-gap turns the gap into an exit code for CI", async () => {
    const r = (await call("coverage", exampleDir, "--runs", "5", "--max-turns", "10", "--fail-on-gap"));
    expect(r.code).toBe(1);
  });

  it("--propose prints a coverage block", async () => {
    const r = (await call("coverage", exampleDir, "--propose"));
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toContain("coverage:");
  });
});

describe("pack / unpack: the send envelope", () => {
  const tmp = mkdtempSync(join(tmpdir(), "storyletengine-pack-"));
  const packFile = join(tmp, "sent.storyletpack");

  it("packs a project into one file", async () => {
    const r = (await call("pack", exampleDir, "-o", packFile));
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toContain(`packed ${packFile}`);
    expect(existsSync(packFile)).toBe(true);
    // A zip, so it opens with anything: the local-file-header magic.
    expect(readFileSync(packFile).subarray(0, 2).toString("latin1")).toBe("PK");
  });

  it("needs -o, and says so rather than guessing a filename", async () => {
    const r = (await call("pack", exampleDir));
    expect(r.code).toBe(2);
    expect(r.err.join("\n")).toContain("usage: storyletengine pack [path] -o FILE");
  });

  // The handler read these from the day they were designed and the flag spec
  // never declared them, so every use was an "unknown flag" and the override
  // was unreachable. Pinned so it cannot go quiet again.
  it("takes --assets and --no-assets", async () => {
    for (const flag of ["--assets", "--no-assets"]) {
      const r = (await call("pack", exampleDir, "-o", join(tmp, `flag${flag}.storyletpack`), flag));
      expect(r.err.join("\n")).not.toContain("unknown flag");
      expect(r.code).toBe(0);
    }
  });

  it("refuses a directory that is not a project", async () => {
    const r = (await call("pack", tmpdir(), "-o", join(tmp, "nope.storyletpack")));
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("not a storylets project");
  });

  it("unpacks into a directory that then validates", async () => {
    const target = join(tmp, "received");
    const r = (await call("unpack", packFile, "-o", target));
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toContain("shard(s) ->");
    expect(existsSync(join(target, "saltmarsh.storyletproj"))).toBe(true);
    // The real proof that the envelope is lossless: the round trip is a
    // project the validator accepts, not just a pile of files.
    expect((await call("validate", target)).code).toBe(0);
  });

  it("unpack needs both a file and -o", async () => {
    expect((await call("unpack")).code).toBe(2);
    expect((await call("unpack", packFile)).code).toBe(2);
  });

  it("reports a missing pack rather than throwing", async () => {
    const r = (await call("unpack", join(tmp, "absent.storyletpack"), "-o", join(tmp, "out")));
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("cannot read");
  });

  it("merges a returned pack back into the project", async () => {
    // The whole round trip through the CLI: pack, someone edits their copy,
    // they pack it back, we merge it in against the pack we sent.
    const project = join(tmp, "ours");
    expect((await call("unpack", packFile, "-o", project)).code).toBe(0);

    const theirs = join(tmp, "theirs");
    expect((await call("unpack", packFile, "-o", theirs)).code).toBe(0);
    const theirDeck = join(theirs, "encounters", "decks", "docks.storyletdeck");
    writeFileSync(theirDeck, readFileSync(theirDeck, "utf8").replace('gameId: "rat-job"', 'gameId: "dock-work"'));
    const returned = join(tmp, "returned.storyletpack");
    expect((await call("pack", theirs, "-o", returned)).code).toBe(0);

    const r = (await call("unpack", returned, "-o", project, "--merge", "--base", packFile));
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toMatch(/merged: encounters\/decks\/docks\.storyletdeck/);
    // Only the shard that changed is listed, and the summary says one of how many,
    // as Patter's CLI does: a line for every shard read as every file changed.
    expect(r.out.filter((line) => line.startsWith("merged: "))).toHaveLength(1);
    expect(r.out.join("\n")).toMatch(/\n1 of \d+ shard\(s\) changed in /);
    expect(r.out.join("\n")).toContain("0 conflict(s)");
    expect(readFileSync(join(project, "encounters", "decks", "docks.storyletdeck"), "utf8")).toContain("dock-work");
    expect((await call("validate", project)).code).toBe(0);
  });

  it("--merge without --base is a usage error, not a two-way guess", async () => {
    // Without the pack we sent there is no common ancestor, and a two-way
    // merge would silently overwrite rather than merge.
    const r = (await call("unpack", packFile, "-o", join(tmp, "ours"), "--merge"));
    expect(r.code).toBe(2);
    expect(r.err.join("\n")).toContain("--base");
  });

  it("exits 1 when the returned pack conflicts with our own edit", async () => {
    const project = join(tmp, "conflict-ours");
    expect((await call("unpack", packFile, "-o", project)).code).toBe(0);
    const theirs = join(tmp, "conflict-theirs");
    expect((await call("unpack", packFile, "-o", theirs)).code).toBe(0);

    const relDeck = join("encounters", "decks", "docks.storyletdeck");
    const edit = (dir: string, to: string): void => {
      const p = join(dir, relDeck);
      writeFileSync(p, readFileSync(p, "utf8").replace('title: "A rat job"', `title: "${to}"`));
    };
    edit(theirs, "Their title");
    edit(project, "Our title");
    const returned = join(tmp, "conflict-returned.storyletpack");
    expect((await call("pack", theirs, "-o", returned)).code).toBe(0);

    const r = (await call("unpack", returned, "-o", project, "--merge", "--base", packFile));
    expect(r.code).toBe(1);
    expect(r.out.join("\n")).toMatch(/conflict\(s\)/);
    expect(existsSync(join(project, `${relDeck}.storyletconflict`))).toBe(true);
  });

  it("advertises pack and unpack in the usage text", async () => {
    // The help has lied before: every flag named here is one the parser takes.
    const usage = (await call("help")).out.join("\n");
    expect(usage).toContain("storyletengine pack");
    expect(usage).toContain("storyletengine unpack");
    expect((await call("pack", exampleDir, "-o", join(tmp, "flagcheck.storyletpack"))).code).toBe(0);
    expect((await call("unpack", packFile, "-o", join(tmp, "flagcheck"), "--merge", "--base", packFile)).code).not.toBe(2);
  });
});

describe("links: the influence graph", () => {
  it("prints the graph with a class summary", async () => {
    const r = (await call("links", exampleDir));
    expect(r.code).toBe(0);
    const out = r.out.join("\n");
    expect(out).toMatch(/^links: 4 card\(s\), \d+ edge\(s\) - \d+ enable/m);
    expect(out).toMatch(/enable|disable/);
  });

  it("names the writing outcome, so an enable and a disable between one pair read as sense", async () => {
    // The ambush raises reputation on one outcome and lowers it on another, so
    // both edges are correct; without the outcome named it looks like a bug.
    const out = (await call("links", exampleDir)).out.join("\n");
    expect(out).toContain("by stand-and-fight");
    expect(out).toContain("by flee");
  });

  it("scopes to one deck, and a deck whose influence is all outward shows none", async () => {
    // The docks deck holds 2 of saltmarsh's 4 cards, and every edge it takes
    // part in crosses into the market deck. So a deck-scoped analysis of it is
    // legitimately EMPTY - the narrowing that keeps a node canvas readable can
    // also hide everything, which is a real tension recorded in
    // design/graphical-views.md rather than a bug here.
    const r = (await call("links", exampleDir, "--deck", "docks"));
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toMatch(/^links: 2 card\(s\), 0 edge\(s\)/m);
    // Whole-project, the same cards are busy.
    expect((await call("links", exampleDir)).out.join("\n")).toMatch(/^links: 4 card\(s\), [1-9]/m);
  });

  it("warns about @hand rather than guessing at it", async () => {
    // The caveat has to say what is MISSING, not merely mention @hand: it is read
    // by authors in the Links window as well as at the CLI.
    const err = (await call("links", exampleDir)).err.join("\n");
    expect(err).toContain("Links through @hand are not included");
  });

  it("--json gives the whole graph", async () => {
    const r = (await call("links", exampleDir, "--json"));
    expect(r.code).toBe(0);
    const graph = JSON.parse(r.out.join("\n"));
    expect(graph.nodes.length).toBe(4);
    expect(graph.countsByClass).toHaveProperty("enable");
    expect(graph.edges[0].via[0]).toHaveProperty("property");
  });

  it("rejects an unknown flag rather than ignoring it", async () => {
    expect((await call("links", exampleDir, "--frobnicate")).code).toBe(2);
  });
});

describe("usage: where a property is read and written", () => {
  it("lists every read and write of a property, one per line, with the item's trail and id", async () => {
    const r = await call("usage", "@story.reputation", exampleDir);
    expect(r.code).toBe(0);
    expect(r.out.length).toBeGreaterThan(1);
    for (const line of r.out) expect(line).toMatch(/^(read |write)  @story\.reputation  .+: .+  .+  \(\S+\)$/);
    expect(r.out.some((l) => l.startsWith("write"))).toBe(true);
    expect(r.out.some((l) => l.startsWith("read "))).toBe(true);
  });

  it("a bare name finds the same uses as the scoped one", async () => {
    expect((await call("usage", "reputation", exampleDir)).out).toEqual((await call("usage", "@story.reputation", exampleDir)).out);
  });

  it("--json prints the uses as data", async () => {
    const r = await call("usage", "@story.reputation", exampleDir, "--json");
    expect(r.code).toBe(0);
    const uses = JSON.parse(r.out.join("\n")) as { property: string; use: string; item: { id: string } }[];
    expect(uses.length).toBeGreaterThan(1);
    expect(uses.every((u) => u.property === "@story.reputation" && typeof u.item.id === "string")).toBe(true);
  });

  it("a property nothing uses is an answer, not a failure", async () => {
    const r = await call("usage", "@story.nobody_uses_this", exampleDir);
    expect(r.code).toBe(0);
    expect(r.out).toEqual([]);
    expect(r.err.join("\n")).toContain("no uses of '@story.nobody_uses_this'");
  });

  it("no property, or something that is not one, is a usage error", async () => {
    expect((await call("usage")).code).toBe(2);
    expect((await call("usage", "not a property", exampleDir)).code).toBe(2);
  });
});

describe("resolve: the --at lookup from the terminal", () => {
  it("prints where a gameId lives: id, kind, title, gameId, trail, shard", async () => {
    const r = (await call("resolve", "ambush-at-the-ford", exampleDir));
    expect(r.code).toBe(0);
    expect(r.out).toHaveLength(1);
    expect(r.out[0]).toMatch(/^\S+  \[card\]  "Ambush at the ford"  ambush-at-the-ford  Encounters > Docks  \(encounters\/decks\/docks\.storyletdeck\)$/);
  });

  it("names hand templates and tag groups in product words", async () => {
    expect((await call("resolve", "docks-street", exampleDir)).out[0]).toContain("[hand]");
    expect((await call("resolve", "street-hands", exampleDir)).out[0]).toContain("[hand template]");
  });

  it("a partial match lists every hit, one per line", async () => {
    const r = (await call("resolve", "ambush", exampleDir));
    expect(r.code).toBe(0);
    expect(r.out.length).toBeGreaterThanOrEqual(1);
    for (const line of r.out) expect(line.toLowerCase()).toContain("ambush");
  });

  it("no match says so on stderr and exits 1", async () => {
    const r = (await call("resolve", "no_such_thing_xyz", exampleDir));
    expect(r.code).toBe(1);
    expect(r.err).toEqual(["no match for 'no_such_thing_xyz'"]);
  });

  it("no query is a usage error", async () => {
    expect((await call("resolve")).code).toBe(2);
  });
});

// The venue's file (design/engine-server.md 4.11). Read-only: `contract show`
// lists what a venue depends on, and the errors this material raises belong to
// `validate`, which is why there is no verb for them.
describe("contract show", () => {
  const withContract = (): string => {
    const dir = join(mkdtempSync(join(tmpdir(), "contract-")), "copy.storylets");
    cpSync(exampleDir, dir, { recursive: true });
    mkdirSync(join(dir, "contracts"));
    writeFileSync(join(dir, "contracts", "the-park.storyletcontract"),
      // Written in canonical form (schema hoisted, the rest sorted), the way
      // the server would write it and `format` would leave it.
      `{\n  schema: "storylets/contract@0",\n  by: "Storylet Server 0.1.0",\n`
      + `  hands: [\n    "docks-street",\n  ],\n  installation: "the-park",\n`
      + `  properties: [\n    "story.reputation",\n  ],\n  revision: 12,\n}\n`);
    return dir;
  };

  it("lists what each installation depends on, one line each", async () => {
    const r = await call("contract", "show", withContract());
    expect(r.code).toBe(0);
    expect(r.out[0]).toContain("the-park  (Storylet Server 0.1.0, revision 12)");
    expect(r.out.join("\n")).toContain("hand      docks-street   dealt here");
    expect(r.out.join("\n")).toContain("property  story.reputation");
  });

  it("takes an installation name and shows only that one", async () => {
    const dir = withContract();
    expect((await call("contract", "show", "the-park", dir)).code).toBe(0);
    const missing = await call("contract", "show", "the-pier", dir);
    expect(missing.code).toBe(1);
    expect(missing.err.join("\n")).toContain('no contract for installation "the-pier"');
  });

  it("says so and exits 1 on a project with no contract", async () => {
    const r = await call("contract", "show", exampleDir);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("no installation contracts");
  });

  it("without 'show' is a usage error", async () => {
    expect((await call("contract")).code).toBe(2);
    expect((await call("contract", "export")).code).toBe(2);
  });
});

describe("export-html: the playable page", () => {
  const villageDir = fileURLToPath(new URL("../../ops/test/fixtures/the-hamlet.storylets", import.meta.url));

  it("writes one self-contained page to -o and reports its size", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "html-")), "The Hamlet.html");
    const r = await call("export-html", villageDir, "-o", out);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    const html = readFileSync(out, "utf8");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>The Hamlet</title>");
    expect(html).toContain("window.STORYLET_BUNDLE=");
    // The SVG namespace IDENTIFIER (the map renderer) is not a request.
    expect(html.replaceAll("http://www.w3.org/2000/svg", "")).not.toMatch(/\bsrc=|href=|https?:\/\//);
    expect(r.out).toHaveLength(1);
    expect(r.out[0]).toMatch(/^wrote .*The Hamlet\.html \(\d+ KB\)$/);
  });

  it("-o - streams the page to stdout", async () => {
    const r = await call("export-html", villageDir, "-o", "-");
    expect(r.code).toBe(0);
    expect(r.out.join("\n").startsWith("<!doctype html>")).toBe(true);
  });

  it("a folder with no project is exit 1 with the load issue", async () => {
    const r = await call("export-html", mkdtempSync(join(tmpdir(), "noproj-")), "-o", "x.html");
    expect(r.code).toBe(1);
    expect(r.err[0]).toContain("no .storylets project");
  });
});

describe("export-xlsx: the readable workbook", () => {
  const villageDir = fileURLToPath(new URL("../../ops/test/fixtures/the-hamlet.storylets", import.meta.url));

  it("writes the workbook to -o and reports what it holds", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "xlsx-")), "The Hamlet.xlsx");
    const r = await call("export-xlsx", villageDir, "-o", out);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    expect(existsSync(out)).toBe(true);
    // An .xlsx is a zip: the local file header signature.
    expect(readFileSync(out).subarray(0, 2).toString("latin1")).toBe("PK");
    expect(r.out).toHaveLength(1);
    expect(r.out[0]).toMatch(/^wrote .*The Hamlet\.xlsx: \d+ card\(s\) on 5 deck sheet\(s\), \d+ outcome\(s\), 3 hand\(s\), 1 tag group\(s\)$/);
  });

  it("-o is required", async () => {
    const r = await call("export-xlsx", villageDir);
    expect(r.code).toBe(2);
    expect(r.err[0]).toBe("usage: storyletengine export-xlsx [path] -o FILE");
  });

  it("a folder with no project is exit 1 with the load issue", async () => {
    const r = await call("export-xlsx", mkdtempSync(join(tmpdir(), "noproj-")), "-o", "x.xlsx");
    expect(r.code).toBe(1);
    expect(r.err[0]).toContain("no .storylets project");
  });
});

// --- box-unique tag gameIds -------------------------------------------------
// The compile-time check landed for question 16 (design/engine-server.md 4.4,
// ruled 2026-09-06). It is a WARNING for this release and an error for the
// next, so what matters here is that validate SAYS it and still exits 0: an
// author meets this check through the CLI or through Storyletter's problems
// bar and nowhere else.

describe("a tag gameId used by two groups in one box", () => {
  const tmp = mkdtempSync(join(tmpdir(), "storyletengine-tagids-"));
  const dir = join(tmp, "demo.storylets");

  it("validate reports it as a warning, and the project still builds", async () => {
    expect((await call("init", join(tmp, "demo"), "--name", "Demo")).code).toBe(0);
    // Through the parser and the canonical formatter, never by hand: a shard is
    // bytes with a contract on them.
    const tagsPath = join(dir, "main", "tags.storylettags");
    const tags = parseSource(readFileSync(tagsPath, "utf8")) as {
      groups: { id: string; gameId: string; tags: { id: string; gameId: string }[] }[];
    };
    tags.groups.push(
      { id: "d_berths", gameId: "berths", tags: [{ id: "v_docks", gameId: "docks" }] },
      { id: "d_quays", gameId: "quays", tags: [{ id: "v_docks_2", gameId: "docks" }] },
    );
    writeFileSync(tagsPath, canonicalStringify(tags));
    // Export first, so the staleness gate is not what is being read below.
    expect((await call("export", dir)).code).toBe(0);
    const r = await call("validate", dir);
    expect(r.code).toBe(0);                       // a warning, not a refusal
    const said = r.err.join("\n");
    expect(said).toContain("warning: main/tags [docks]:");
    expect(said).toContain('tag gameId "docks" is used by group "berths" and by group "quays" in box "main"');
    expect(said).toContain("A warning in this release, and an error in the next.");
  });
});

describe("every loading command reports the project's issues", () => {
  // The convention, made a test 2026-08-29. Most commands printed
  // `loaded.issues` unconditionally and four did not: `new box` only inside
  // its catch, `export-xlsx` and `resolve` only when the project failed to
  // load at all, and `pack` never - so an author scaffolding a box or sending
  // a pack was told nothing about a project that already had warnings, and
  // learned about them next time they happened to run validate.
  //
  // Driven through a project with a REAL warning rather than a mocked one, so
  // the test breaks if the warning stops being produced as well as if a
  // command stops reporting it.

  /** A copy of the example with a stray file inside a box folder: parse
   *  reports it as a WARNING and ignores it, so the project still loads and
   *  every command still succeeds. The only thing under test is whether each
   *  one said so.
   *
   *  A load issue specifically, not a validate one: `loaded.issues` is what
   *  every command has in hand without doing extra work, which is why the
   *  convention is about those. */
  const withWarning = (): string => {
    const dir = join(mkdtempSync(join(tmpdir(), "storyletengine-issues-")), "copy.storylets");
    cpSync(exampleDir, dir, { recursive: true });
    // A deck shard at the box ROOT rather than in decks/: the loader ignores
    // it and warns. A .txt would not do - the walker only collects shard
    // extensions, so it never reaches the parser and produces no issue.
    writeFileSync(join(dir, "encounters", "stray.storyletdeck"), "{}\n");
    return dir;
  };

  it("validate reports it (the baseline: the warning is real)", async () => {
    const r = await call("validate", withWarning());
    expect(r.err.join("\n")).toMatch(/unrecognised file/i);
  });

  // links, coverage, share-scopes and format joined 2026-10-06 (CLI review,
  // item 13): each printed the load issues only when the project failed to
  // load at all, or never.
  for (const [name, argv] of [
    ["new box", (d: string) => ["new", "box", d]],
    ["resolve", (d: string) => ["resolve", "docks", d]],
    ["pack", (d: string) => ["pack", d, "-o", join(d, "out.storyletpack")]],
    ["links", (d: string) => ["links", d]],
    ["coverage", (d: string) => ["coverage", d, "--runs", "5"]],
    ["share-scopes", (d: string) => ["share-scopes", d]],
    ["format", (d: string) => ["format", d, "--check"]],
  ] as [string, (d: string) => string[]][]) {
    it(`${name} reports it too`, async () => {
      const dir = withWarning();
      const r = await call(...argv(dir));
      expect(r.err.join("\n"), `${name} said nothing about a project with a warning`)
        .toMatch(/unrecognised file/i);
    });
  }
});

// --- `--version` ------------------------------------------------------------
// The number is inlined from package.json at build time, so the risk is not that
// it drifts but that the wiring quietly stops working: a bundler that fails to
// inline the JSON, or a dispatch change that swallows the flag, both turn this
// into "unknown command" without anything else noticing. The release asset is
// named from the TAG and the manifest is what the tag is checked against, so a
// binary that disagrees with its own filename is the failure worth preventing.
describe("--version", () => {
  it("prints the manifest version, on all three spellings", async () => {
    const manifest = JSON.parse(
      readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
    ) as { version: string };
    for (const spelling of ["--version", "-v", "version"]) {
      const out: string[] = [];
      const code = await run([spelling], { log: (m) => out.push(String(m)), error: () => {} });
      expect(code, `"${spelling}" should exit 0`).toBe(0);
      expect(out.join("\n").trim(), `"${spelling}" should print the manifest version`)
        .toBe(manifest.version);
    }
  });

  it("is discoverable from the usage text", async () => {
    const out: string[] = [];
    await run(["--help"], { log: (m) => out.push(String(m)), error: () => {} });
    expect(out.join("\n")).toContain("--version");
  });
});

// The Storylet Engine run on its own refuses content that names another engine's scope, as a
// flow opens. peek, deal, and coverage say so as an error and exit 1, and never crash.
describe("content that names another engine's scope", () => {
  const withPatter = (): string => {
    const dir = join(mkdtempSync(join(tmpdir(), "storyletengine-patter-")), "copy.storylets");
    cpSync(exampleDir, dir, { recursive: true });
    const deckPath = join(dir, "encounters", "decks", "docks.storyletdeck");
    const swap = (v: unknown): unknown =>
      v === "@story.reputation >= 0" ? "@patter.visits >= 0"
        : Array.isArray(v) ? v.map(swap)
        : v !== null && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x)]))
        : v;
    writeFileSync(deckPath, canonicalStringify(swap(parseSource(readFileSync(deckPath, "utf8")))));
    return dir;
  };
  const refusal = "this content names @patter, which no engine on this registry registered: give every engine the game's one registry";

  it("validates clean: Patter writes @patter.visits, so nothing here calls it dead", async () => {
    const r = await call("validate", withPatter());
    expect(r.code).toBe(0);
    expect(r.err.join("\n")).not.toContain("@patter");
  });

  for (const argv of [["peek", "encounters"], ["deal", "docks-street"], ["coverage"]]) {
    it(`${argv[0]} reports the refusal and exits 1`, async () => {
      const r = await call(...argv, withPatter());
      expect(r.code).toBe(1);
      expect(r.err.join("\n")).toContain(refusal);
    });
  }
});

// The game's shared scopes folder (patterkit design/shared-scopes.md): export brings the
// Storylet Engine's file up to date and leaves it alone when it is, validate says when it is
// stale, and the previews stand Patter in from its file, so the same content that is refused
// above plays.
describe("a game that shares its scopes", () => {
  const PATTER = { version: 1, owner: "Patter", scopes: [{ token: "patter", declarations: [
    { name: "visits", type: "number", default: 0 },
    { name: "gold", type: "number", default: 3, writable: false },
  ] }] };
  const game = (): { root: string; dir: string } => {
    const root = mkdtempSync(join(tmpdir(), "storyletengine-scopes-"));
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, "game-scopes"));
    writeFileSync(join(root, "game-scopes", "patter.scopes.json"), `${JSON.stringify(PATTER, null, 2)}\n`);
    const dir = join(root, "copy.storylets");
    cpSync(exampleDir, dir, { recursive: true });
    const deckPath = join(dir, "encounters", "decks", "docks.storyletdeck");
    writeFileSync(deckPath, readFileSync(deckPath, "utf8").replace('"@story.reputation >= 0"', '"@patter.visits >= 0"'));
    return { root, dir };
  };

  it("export writes storylets.scopes.json, and a second export leaves it byte-identical", async () => {
    const { root, dir } = game();
    const ours = join(root, "game-scopes", "storylets.scopes.json");
    const first = await call("export", dir, "-o", join(root, "out.storyletsc"));
    expect(first.code).toBe(0);
    expect(first.out).toContain(`wrote ${ours}`);
    const text = readFileSync(ours, "utf8");
    expect(JSON.parse(text).owner).toBe("Storylet Engine");
    const second = await call("export", dir, "-o", join(root, "out.storyletsc"));
    expect(second.out.join("\n")).not.toContain("wrote");
    expect(readFileSync(ours, "utf8")).toBe(text);
  });

  it("validate warns while the file is stale", async () => {
    const { dir } = game();
    const r = await call("validate", dir);
    expect(r.err.join("\n")).toContain("game-scopes/storylets.scopes.json is out of date: save the project in Storyletter or run export");
  });

  for (const argv of [["peek", "encounters"], ["deal", "docks-street"], ["coverage"]]) {
    it(`${argv[0]} plays content naming @patter, standing Patter in`, async () => {
      const r = await call(...argv, game().dir);
      expect(r.err.join("\n")).not.toContain("this content names");
      expect(r.code).toBe(0);
    });
  }

  // A pack carries a snapshot of the folder; unpack lands it inside the project;
  // a returned pack's copy is never written back, but a World edit is.
  const GAME = { version: 1, owner: "Game", scopes: [{ token: "world", declarations: [{ name: "danger", type: "number", default: 0 }] }] };
  /** Pack the game's project, unpack it for the other author, let them work, and pack it back. */
  const roundTrip = async (work: (theirs: string) => void) => {
    const { root, dir } = game();
    writeFileSync(join(root, "game-scopes", "game.scopes.json"), `${JSON.stringify(GAME, null, 2)}\n`);
    const sent = join(root, "sent.storyletpack");
    expect((await call("pack", dir, "-o", sent)).code).toBe(0);
    const theirs = join(mkdtempSync(join(tmpdir(), "storyletengine-theirs-")), "theirs");
    const unpacked = await call("unpack", sent, "-o", theirs);
    expect(unpacked.code).toBe(0);
    work(theirs);
    const returned = join(root, "returned.storyletpack");
    expect((await call("pack", theirs, "-o", returned)).code).toBe(0);
    return { root, dir, sent, returned, theirs, unpacked };
  };
  const worldEdit = (theirs: string): void => {
    const proj = join(theirs, "saltmarsh.storyletproj");
    const shard = parseSource(readFileSync(proj, "utf8")) as Parameters<typeof hostScopeDecls>[0];
    hostScopeDecls(shard, "world").push({ name: "tide", type: "number", default: 3 });
    writeFileSync(proj, canonicalStringify(shard));
  };

  it("unpack lands the pack's scopes in the project, and validate there checks @patter names", async () => {
    const { theirs, unpacked } = await roundTrip((t) => {
      const deck = join(t, "encounters", "decks", "docks.storyletdeck");
      writeFileSync(deck, readFileSync(deck, "utf8").replace('"@patter.visits >= 0"', '"@patter.visitz >= 0"'));
    });
    expect(unpacked.out).toContain(`unpacked: ${join(theirs, "game-scopes", "patter.scopes.json")}`);
    expect(unpacked.out.at(-1)).toContain("2 game scopes file(s)");
    expect(readFileSync(join(theirs, "game-scopes", "patter.scopes.json"), "utf8")).toBe(`${JSON.stringify(PATTER, null, 2)}\n`);
    expect((await call("validate", theirs)).err.join("\n")).toContain("visitz");
  });

  it("unpack --merge writes a returned World edit to game.scopes.json, and says so", async () => {
    const { root, dir, sent, returned } = await roundTrip(worldEdit);
    const r = await call("unpack", returned, "-o", dir, "--merge", "--base", sent);
    expect(r.code).toBe(0);
    const gameFile = join(root, "game-scopes", "game.scopes.json");
    expect(r.out).toContain(`updated the game's World properties: ${gameFile}`);
    expect(readFileSync(gameFile, "utf8")).toContain("tide");
  });

  it("unpack --merge never writes the returned snapshot, and leaves game.scopes.json alone with World unchanged", async () => {
    const { root, dir, sent, returned } = await roundTrip((t) => {
      writeFileSync(join(t, "game-scopes", "patter.scopes.json"), `${JSON.stringify({ ...PATTER, owner: "Somebody else" }, null, 2)}\n`);
    });
    const before = readFileSync(join(root, "game-scopes", "game.scopes.json"), "utf8");
    const r = await call("unpack", returned, "-o", dir, "--merge", "--base", sent);
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).not.toContain("World properties");
    expect(readFileSync(join(root, "game-scopes", "patter.scopes.json"), "utf8")).toBe(`${JSON.stringify(PATTER, null, 2)}\n`);
    expect(readFileSync(join(root, "game-scopes", "game.scopes.json"), "utf8")).toBe(before);
    expect(existsSync(join(dir, "game-scopes"))).toBe(false);
  });

  it("unpack --merge warns, and writes nothing there, when game.scopes.json won't parse", async () => {
    const { root, dir, sent, returned } = await roundTrip(worldEdit);
    writeFileSync(join(root, "game-scopes", "game.scopes.json"), "{ not json");
    const r = await call("unpack", returned, "-o", dir, "--merge", "--base", sent);
    expect(r.err.join("\n")).toContain("warning: the returned World properties could not be written to");
    expect(readFileSync(join(root, "game-scopes", "game.scopes.json"), "utf8")).toBe("{ not json");
  });
});

// share-scopes: the terminal's twin of Storyletter's File > Share Scopes with Other Tools, on the same plan.
describe("share-scopes", () => {
  const game = (): { gameDir: string; dir: string } => {
    const gameDir = mkdtempSync(join(tmpdir(), "storyletengine-share-"));
    mkdirSync(join(gameDir, ".git"));
    const dir = join(gameDir, "saltmarsh.storylets");
    cpSync(exampleDir, dir, { recursive: true });
    return { gameDir, dir };
  };

  it("makes game-scopes/ at the version-control root with the Storylet Engine's file and the game's @world, and won't do it twice", async () => {
    const { gameDir, dir } = game();
    const r = await call("share-scopes", dir);
    expect(r.code).toBe(0);
    const gameFile = JSON.parse(readFileSync(join(gameDir, "game-scopes", "game.scopes.json"), "utf8")) as { scopes: { token: string }[] };
    expect(gameFile.scopes.map((s) => s.token)).toEqual(["world"]);
    expect(existsSync(join(gameDir, "game-scopes", "storylets.scopes.json"))).toBe(true);
    const again = await call("share-scopes", dir);
    expect(again.code).toBe(1);
    expect(again.err.join("\n")).toContain("already shares its scopes");
  });

  it("joins a folder another tool made, keeping its @world, and names a folder the project wouldn't find", async () => {
    const { gameDir, dir } = game();
    const shared = join(gameDir, "..", `${basename(gameDir)}-shared`);
    mkdirSync(join(shared, "game-scopes"), { recursive: true });
    const theirs = { version: 1, owner: "Game", scopes: [{ token: "world", declarations: [{ name: "alarm", type: "number", default: 0 }] }] };
    writeFileSync(join(shared, "game-scopes", "game.scopes.json"), JSON.stringify(theirs, null, 2));
    const r = await call("share-scopes", dir, "--at", shared);
    expect(r.code).toBe(0);
    expect(JSON.parse(readFileSync(join(shared, "game-scopes", "game.scopes.json"), "utf8"))).toEqual(theirs);
    expect(existsSync(join(shared, "game-scopes", "storylets.scopes.json"))).toBe(true);
    const project = parseSource(readFileSync(join(dir, "saltmarsh.storyletproj"), "utf8")) as { gameScopes?: string };
    expect(project.gameScopes).toBeDefined();
  });
});

// --- the CLI review, October 2026 ---------------------------------------------
// The command layer's findings (storylet-studio design/cli-review-2026-10.md),
// each test named for what triggers it.

/** A copy of the example with one deck that does not parse: the loader drops
 *  it with an error and the project still loads, which is exactly the case
 *  that used to export a gutted bundle with exit 0 (ruling M). */
const withLoadError = (): string => {
  const dir = join(mkdtempSync(join(tmpdir(), "storyletengine-loaderr-")), "copy.storylets");
  cpSync(exampleDir, dir, { recursive: true });
  writeFileSync(join(dir, "encounters", "decks", "market.storyletdeck"), "{ not json");
  return dir;
};

describe("a project with a load error (ruling M)", () => {
  it("export refuses, writes nothing, and says why", async () => {
    const dir = withLoadError();
    const out = join(dir, "..", "out.storyletsc");
    const r = await call("export", dir, "-o", out);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toMatch(/error: encounters\/decks\/market\.storyletdeck: unparseable JSON5/);
    expect(existsSync(out)).toBe(false);
    expect((await call("export", dir, "-o", "-")).out).toEqual([]);
  });

  it("export-html refuses too", async () => {
    const dir = withLoadError();
    const out = join(dir, "..", "out.html");
    const r = await call("export-html", dir, "-o", out);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain("unparseable JSON5");
    expect(existsSync(out)).toBe(false);
  });

  for (const argv of [["links"], ["coverage", "--runs", "5"], ["coverage", "--propose"], ["share-scopes"]]) {
    it(`${argv.join(" ")} prints it and exits 1`, async () => {
      const dir = withLoadError();
      const r = await call(argv[0]!, dir, ...argv.slice(1));
      expect(r.code).toBe(1);
      expect(r.err.join("\n")).toContain("unparseable JSON5");
      expect(existsSync(join(dir, "..", "game-scopes"))).toBe(false);
    });
  }

  it("format prints it once, not twice", async () => {
    const r = await call("format", withLoadError(), "--check");
    expect(r.code).toBe(1);
    expect(r.err.filter((l) => l.includes("unparseable JSON5"))).toHaveLength(1);
  });
});

describe("format on a path with no project", () => {
  for (const argv of [["format"], ["fmt", "--check"]]) {
    it(`${argv.join(" ")} fails rather than calling it canonical`, async () => {
      const r = await call(argv[0]!, mkdtempSync(join(tmpdir(), "noproj-")), ...argv.slice(1));
      expect(r.code).toBe(1);
      expect(r.err.join("\n")).toContain("no .storylets project");
      expect(r.out.join("\n")).not.toContain("all shards canonical");
    });
  }
});

describe("usage errors and help", () => {
  it("every usage error line has one prefix, and ends on the command's whole short form", async () => {
    for (const [argv, short] of [
      [["peek"], "storyletengine peek <box> [path] [--where group=tag ...] [--n N] [--set path=value ...] [--seed N] [--deal-all]"],
      [["deal"], "storyletengine deal <hand> [path] [--set path=value ...] [--seed N] [--deal-all]"],
      [["merge", "a"], "storyletengine merge BASE OURS THEIRS [-o out] [--json] [--path realfile]"],
      [["export-xlsx"], "storyletengine export-xlsx [path] -o FILE"],
      [["pack"], "storyletengine pack [path] -o FILE [--assets|--no-assets]"],
      [["unpack", "x.storyletpack"], "storyletengine unpack FILE -o DIR [--merge --base SENT.storyletpack]"],
      [["resolve"], "storyletengine resolve <query> [path]"],
      [["contract"], "storyletengine contract show [installation] [path]"],
      [["new", "deck"], "storyletengine new box [path] [--kit "],
      [["coverage", "--order", "random"], "storyletengine coverage [path] [--runs N]"],
      [["validate", "--frob"], "storyletengine validate [path]"],
    ] as [string[], string][]) {
      const r = await call(...argv);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.err.length, argv.join(" ")).toBeGreaterThan(0);
      for (const line of r.err) expect(line, argv.join(" ")).toMatch(/^usage: /);
      expect(r.err.at(-1), argv.join(" ")).toContain(`usage: ${short}`);
    }
  });

  it("--help after a command prints that command's usage and exits 0", async () => {
    const r = await call("export", "--help");
    expect(r.code).toBe(0);
    const said = r.out.join("\n");
    expect(said).toContain("storyletengine export [path]");
    expect(said).toContain("[--map|--no-map]");
    expect(said).not.toContain("storyletengine init");
    expect((await call("new", "box", "-h")).out.join("\n")).toContain("storyletengine new box [path]");
    expect((await call("help", "coverage")).out.join("\n")).toContain("[--propose]");
    expect((await call("fmt", "--help")).out.join("\n")).toContain("storyletengine format [path]");
  });

  it("takes --flag=value wherever a flag takes a value", async () => {
    const spaced = await call("coverage", exampleDir, "--runs", "5", "--seed", "3", "--order", "deck");
    const joined = await call("coverage", exampleDir, "--runs=5", "--seed=3", "--order=deck");
    expect(joined.code).toBe(0);
    expect(joined.out).toEqual(spaced.out);
    const peeked = await call("peek", "encounters", exampleDir, "--where=area=docks", "--set=story.reputation=2");
    expect(peeked.code).toBe(0);
    expect(peeked.out).toEqual((await call("peek", "encounters", exampleDir, "--where", "area=docks", "--set", "story.reputation=2")).out);
    const boolean = await call("format", exampleDir, "--check=yes");
    expect(boolean.code).toBe(2);
    expect(boolean.err[0]).toBe("usage: --check takes no value");
  });

  it("refuses a flag and its opposite together", async () => {
    for (const argv of [["export", exampleDir, "-o", "-", "--map", "--no-map"], ["pack", exampleDir, "-o", "x.storyletpack", "--assets", "--no-assets"]]) {
      const r = await call(...argv);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.err[0]).toMatch(/^usage: --(map|assets) and --no-(map|assets) contradict each other$/);
    }
  });

  it("refuses --runs and --max-turns that are not positive", async () => {
    for (const argv of [["--runs", "0"], ["--max-turns", "-3"], ["--runs=0"]]) {
      const r = await call("coverage", exampleDir, ...argv);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.err[0]).toMatch(/^usage: --(runs|max-turns) must be a positive integer$/);
    }
  });

  it("coverage --propose warns about the flags it ignores, and still proposes", async () => {
    const r = await call("coverage", exampleDir, "--propose", "--runs", "9", "--json");
    expect(r.code).toBe(0);
    expect(r.err).toEqual(["warning: --runs and --json do nothing with --propose"]);
    expect(r.out.join("\n")).toContain("coverage:");
  });

  it("--where takes its value as written: 1.0 is the tag 1.0, not the number 1", async () => {
    const r = await call("peek", "encounters", exampleDir, "--where", "area=1.0");
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain('unknown tag "1.0"');
  });
});

describe("writes", () => {
  it("export -o - writes the bundle raw, with no newline added", async () => {
    const chunks: string[] = [];
    const code = await run(["export", exampleDir, "-o", "-"], { log: () => { throw new Error("logged"); }, error: () => {}, write: (t) => chunks.push(t) });
    expect(code).toBe(0);
    expect(chunks).toEqual([runExport(loadProject(exampleDir), "-").text]);
  });

  it("export-xlsx and pack create the -o folder, as the text writes do", async () => {
    const base = join(mkdtempSync(join(tmpdir(), "storyletengine-outdir-")), "not", "yet");
    const hamlet = fileURLToPath(new URL("../../ops/test/fixtures/the-hamlet.storylets", import.meta.url));
    const xlsx = await call("export-xlsx", hamlet, "-o", join(base, "book.xlsx"));
    expect(xlsx.err).toEqual([]);
    expect(xlsx.code).toBe(0);
    expect(existsSync(join(base, "book.xlsx"))).toBe(true);
    const pack = await call("pack", exampleDir, "-o", join(base, "deeper", "p.storyletpack"));
    expect(pack.code).toBe(0);
    expect(existsSync(join(base, "deeper", "p.storyletpack"))).toBe(true);
  });

  it("unpack of a file that is not a pack says so, naming it, with no stack trace", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "storyletengine-notapack-"));
    const bogus = join(tmp, "notes.storyletpack");
    writeFileSync(bogus, "these are not the shards you are looking for");
    const r = await call("unpack", bogus, "-o", join(tmp, "out"));
    expect(r.code).toBe(1);
    expect(r.err).toEqual([`unpack refused: ${bogus} is not a .storyletpack`]);
    const sent = join(tmp, "sent.storyletpack");
    expect((await call("pack", exampleDir, "-o", sent)).code).toBe(0);
    const merged = await call("unpack", sent, "-o", join(tmp, "out"), "--merge", "--base", bogus);
    expect(merged.code).toBe(1);
    expect(merged.err.at(-1)).toBe(`unpack refused: ${bogus} is not a .storyletpack`);
  });

  it("format says so, and exits 1, when it cannot delete what it moved", async () => {
    // A project from before the project map, whose old picture folder will not
    // let go of the picture once it has been copied to the root.
    const dir = join(mkdtempSync(join(tmpdir(), "storyletengine-nodelete-")), "old.storylets");
    expect((await call("init", dir)).code).toBe(0);
    writeFileSync(join(dir, "main", "tags.storylettags"), canonicalStringify({
      schema: "storylets/tags@0",
      groups: [{
        id: "d_zone", gameId: "zone",
        tags: [{ id: "v_yard", gameId: "yard", templates: { spatial: { polygon: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }] } } }],
        templates: { spatial: { map: true, backgrounds: [{ id: "g_1", file: "plan.png", x: 0, y: 0, width: 8, height: 8 }] } },
      }],
    }));
    const old = join(dir, "main", "assets");
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, "plan.png"), Buffer.from("89504e470d0a1a0a", "hex"));
    chmodSync(old, 0o555);
    try {
      const r = await call("format", dir);
      expect(r.code).toBe(1);
      expect(r.err.join("\n")).toMatch(/delete failed .*plan\.png/);
    } finally {
      chmodSync(old, 0o755);
    }
  });
});
