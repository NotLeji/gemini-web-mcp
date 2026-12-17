import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editFileTool, readFileTool, writeFileTool } from "./file-tools.js";

describe("file-tools", () => {
  it("writes, refuses unintended overwrite, reads with line pagination, and preserves CRLF on edit_file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-fs-"));
    const file = join(dir, "nested", "sample.txt");

    await writeFileTool({ Path: file, Content: "alpha\r\nbeta\r\ngamma\r\n" });
    await assert.rejects(() => writeFileTool({ Path: file, Content: "clobber" }));

    const read = await readFileTool({ Path: file, StartLine: 1, EndLine: 2 });
    assert.equal(read[0]?.type, "text");
    const readText = (read[0] as { text: string }).text;
    assert.match(readText, /Showing lines 1-2 of 3/);
    const anchor1 = readText.match(/(1#[A-Z]{2})\|alpha/)?.[1];
    const anchor2 = readText.match(/(2#[A-Z]{2})\|beta/)?.[1];
    assert.ok(anchor1 && anchor2, `expected LINE#HASH|content anchors in:\n${readText}`);

    // Hashline range replace against CRLF file preserves CRLF and trailing newline
    const edited = await editFileTool({
      Path: file,
      Edits: [{ Op: "replace", Pos: anchor1, End: anchor2, Lines: ["ALPHA", "BETA"] }],
    });
    const editText = (edited[0] as { text: string }).text;
    assert.match(editText, /\+2\/-2/);
    assert.match(editText, /1#[A-Z]{2}\|ALPHA/);
    assert.equal(readFileSync(file, "utf8"), "ALPHA\r\nBETA\r\ngamma\r\n");

    // Stale anchor rejects atomically with updated anchor hints
    await assert.rejects(
      () => editFileTool({ Path: file, Edits: [{ Op: "replace", Pos: anchor1, Lines: ["NOPE"] }] }),
      /Hash mismatch/,
    );
    assert.equal(readFileSync(file, "utf8"), "ALPHA\r\nBETA\r\ngamma\r\n");

    // Legacy Target/Replacement fallback works only when explicitly enabled
    await assert.rejects(
      () => editFileTool({ Path: file, Target: "gamma", Replacement: "GAMMA" }),
      /fallback is disabled/i,
    );
    const legacy = await editFileTool(
      { Path: file, Target: "ALPHA\nBETA", Replacement: "one\ntwo" },
      { allowLegacyFallback: true },
    );
    assert.match((legacy[0] as { text: string }).text, /\+2\/-2/);
    assert.equal(readFileSync(file, "utf8"), "one\r\ntwo\r\ngamma\r\n");

    // Empty target or missing match errors cleanly in legacy mode
    await assert.rejects(() => editFileTool({ Path: file, Target: "", Replacement: "x" }, { allowLegacyFallback: true }));
    await assert.rejects(() =>
      editFileTool({ Path: file, Target: "not-present", Replacement: "x" }, { allowLegacyFallback: true }),
    );
  });

  it("returns inline image block when reading a PNG file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-img-"));
    const pngPath = join(dir, "dot.png");
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    writeFileSync(pngPath, pngHeader);

    const blocks = await readFileTool({ Path: pngPath });
    assert.equal(blocks[0]?.type, "image");
    assert.equal((blocks[0] as { mimeType: string }).mimeType, "image/png");
  });
});
