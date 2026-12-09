import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StateDb } from "./state-db.js";

describe("StateDb", () => {
  it("persists OAuth clients across re-open, revokes refresh tokens, and caps activity log", () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), "gwmcp-db-")), "state.db");
    const db = new StateDb(dbPath, 5);
    db.saveClient({ clientId: "c1", clientName: "Gemini", redirectUris: ["https://gemini.google.com/cb"], createdAt: 100 });
    db.saveRefreshToken({ tokenHash: "rh1", clientId: "c1", scope: "mcp", expiresAt: 9999999999999 });
    assert.ok(db.findRefreshToken("rh1"));
    db.revokeRefreshToken("rh1");
    assert.equal(db.findRefreshToken("rh1"), undefined);

    for (let i = 0; i < 8; i++) {
      db.recordActivity({
        id: `a${i}`,
        timestamp: 1000 + i,
        sessionId: "s1",
        toolName: "read_file",
        upstreamServer: null,
        upstreamTool: null,
        durationMs: 12,
        status: "ok",
        argsSummary: "{}",
        resultPreview: "ok",
      });
    }
    db.close();

    const reopened = new StateDb(dbPath, 5);
    assert.equal(reopened.getClient("c1")?.clientName, "Gemini");
    assert.equal(reopened.listActivity(10).length, 5);
    assert.equal(reopened.listActivity(10)[0]?.id, "a7");
    reopened.close();
  });
});
