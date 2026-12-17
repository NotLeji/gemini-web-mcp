import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyHashlineEdits,
  computeLineHash,
  formatHashLines,
  parseAnchor,
  type HashlineEdit,
} from "./hashline.js";

describe("hashline engine", () => {
  it("computes deterministic 2-char OMP alphabet hashes and disambiguates blank/brace lines by line number", () => {
    const h1 = computeLineHash(1, "export function alpha() {");
    const h2 = computeLineHash(1, "export function alpha() {\r");
    const h3 = computeLineHash(1, "  export   function alpha() { ");
    assert.match(h1, /^[ZPMQVRWSNKTXJBYH]{2}$/);
    assert.equal(h1, h2);
    assert.equal(h1, h3);

    const blankA = computeLineHash(2, "");
    const blankB = computeLineHash(3, "");
    assert.notEqual(blankA, blankB);

    const braceA = computeLineHash(5, "}");
    const braceB = computeLineHash(12, "}");
    assert.notEqual(braceA, braceB);
  });

  it("formats lines as LINE#HASH|content and parses anchors tolerantly", () => {
    const formatted = formatHashLines(["const a = 1;", "const b = 2;"], 10);
    const lines = formatted.split("\n");
    assert.equal(lines.length, 2);
    assert.match(lines[0]!, /^10#[ZPMQVRWSNKTXJBYH]{2}\|const a = 1;$/);
    assert.match(lines[1]!, /^11#[ZPMQVRWSNKTXJBYH]{2}\|const b = 2;$/);

    const anchor = lines[0]!.split("|")[0]!;
    assert.deepEqual(parseAnchor(anchor), { line: 10, hash: anchor.split("#")[1]! });
    assert.deepEqual(parseAnchor(`  ${anchor.toLowerCase()}|const a = 1; `), {
      line: 10,
      hash: anchor.split("#")[1]!,
    });
    assert.throws(() => parseAnchor("bad-anchor"), /Invalid anchor/);
    assert.throws(() => parseAnchor("0#VR"), /Invalid anchor/);
  });

  it("applies single-line replace, range replace, delete, append, and prepend atomically in one call", () => {
    const src = ["line1", "line2", "line3", "line4", "line5"];
    const tag = (n: number) => `${n}#${computeLineHash(n, src[n - 1]!)}`;

    const edits: HashlineEdit[] = [
      { Op: "prepend", Pos: tag(1), Lines: ["header"] },
      { Op: "replace", Pos: tag(2), End: tag(3), Lines: ["merged-2-3"] },
      { Op: "replace", Pos: tag(4), Lines: [] },
      { Op: "append", Pos: tag(5), Lines: ["footer"] },
    ];

    const res = applyHashlineEdits(src, edits);
    assert.deepEqual(res.lines, ["header", "line1", "merged-2-3", "line5", "footer"]);
    assert.equal(res.addedLines, 3);
    assert.equal(res.removedLines, 3);
    assert.match(res.contextPreview, /1#[ZPMQVRWSNKTXJBYH]{2}\|header/);
    assert.match(res.contextPreview, /3#[ZPMQVRWSNKTXJBYH]{2}\|merged-2-3/);
  });

  it("supports EOF append and BOF prepend when Pos is omitted", () => {
    const src = ["middle"];
    const res = applyHashlineEdits(src, [
      { Op: "prepend", Lines: ["top"] },
      { Op: "append", Lines: ["bottom"] },
    ]);
    assert.deepEqual(res.lines, ["top", "middle", "bottom"]);
  });

  it("rejects stale hash atomically and returns fresh LINE#HASH context with >>> marker", () => {
    const src = ["alpha", "beta", "gamma", "delta"];
    const validTag1 = `1#${computeLineHash(1, src[0]!)}`;
    const realHash3 = computeLineHash(3, src[2]!);
    const wrongHash3 = realHash3 === "ZZ" ? "PP" : "ZZ";

    assert.throws(
      () =>
        applyHashlineEdits(src, [
          { Op: "replace", Pos: validTag1, Lines: ["ALPHA"] },
          { Op: "replace", Pos: `3#${wrongHash3}`, Lines: ["GAMMA"] },
        ]),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Hash mismatch/);
        assert.match(err.message, new RegExp(`>>> 3#${realHash3}\\|gamma`));
        return true;
      },
    );
    // Input array must remain untouched
    assert.deepEqual(src, ["alpha", "beta", "gamma", "delta"]);
  });

  it("rejects overlapping ranges, inverted ranges, and out-of-bounds lines", () => {
    const src = ["a", "b", "c", "d"];
    const tag = (n: number) => `${n}#${computeLineHash(n, src[n - 1]!)}`;

    assert.throws(
      () =>
        applyHashlineEdits(src, [
          { Op: "replace", Pos: tag(1), End: tag(3), Lines: ["x"] },
          { Op: "replace", Pos: tag(2), End: tag(4), Lines: ["y"] },
        ]),
      /Overlapping/,
    );

    assert.throws(
      () => applyHashlineEdits(src, [{ Op: "replace", Pos: tag(3), End: tag(2), Lines: ["x"] }]),
      /End line/,
    );

    assert.throws(
      () => applyHashlineEdits(src, [{ Op: "replace", Pos: "99#ZZ", Lines: ["x"] }]),
      /out of range/,
    );
  });

  it("preserves caller order for multiple appends targeting the same anchor", () => {
    const src = ["base"];
    const tag1 = `1#${computeLineHash(1, src[0]!)}`;
    const res = applyHashlineEdits(src, [
      { Op: "append", Pos: tag1, Lines: ["first"] },
      { Op: "append", Pos: tag1, Lines: ["second"] },
    ]);
    assert.deepEqual(res.lines, ["base", "first", "second"]);
  });

  it("strips accidentally echoed LINE#HASH| prefixes from replacement Lines", () => {
    const src = ["const x = 1;", "const y = 2;"];
    const tag1 = `1#${computeLineHash(1, src[0]!)}`;
    const res = applyHashlineEdits(src, [
      {
        Op: "replace",
        Pos: tag1,
        Lines: ["1#ZZ|const x = 10;", "2#PP|const z = 30;"],
      },
    ]);
    assert.deepEqual(res.lines, ["const x = 10;", "const z = 30;", "const y = 2;"]);
  });
});
