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
    assert.match((read[0] as { text: string }).text, /1: alpha/);

    // Review Focus #4: LF Target against CRLF file preserves CRLF
    const edited = await editFileTool({ Path: file, Target: "alpha\nbeta", Replacement: "ALPHA\nBETA" });
    assert.match((edited[0] as { text: string }).text, /\+2\/-2/);
    assert.equal(readFileSync(file, "utf8"), "ALPHA\r\nBETA\r\ngamma\r\n");

    // Empty target or missing match errors cleanly
    await assert.rejects(() => editFileTool({ Path: file, Target: "", Replacement: "x" }));
    await assert.rejects(() => editFileTool({ Path: file, Target: "not-present", Replacement: "x" }));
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
