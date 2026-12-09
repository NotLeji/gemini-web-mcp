import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { ConfigStore } from "../config/store.js";
import { StateDb } from "../db/state-db.js";
import { CommandRunner } from "../tools/command-runner.js";
import { UpstreamManager } from "../aggregator/manager.js";
import { buildInstructions } from "./instructions.js";
import { createMcpHandler, EXPOSED_TOOL_DEFINITIONS } from "./mcp-handler.js";

describe("MCP handler & instructions", () => {
  it("exposes exactly 6 fixed tools and handles stale Mcp-Session-Id seamlessly", async () => {
    assert.deepEqual(
      EXPOSED_TOOL_DEFINITIONS.map((t) => t.name),
      ["read_file", "write_file", "edit_file", "run_command", "manage_task", "mcp"],
    );

    const dir = mkdtempSync(join(tmpdir(), "gwmcp-mcp-"));
    const instrFile = join(dir, "GEMINI.md");
    writeFileSync(instrFile, "Always reply in English.");
    const configStore = new ConfigStore(dir);
    configStore.save({ ...configStore.load(), instructionsFile: instrFile });
    const db = new StateDb(configStore.paths.dbFile);
    const runner = new CommandRunner(() => configStore.load());
    const manager = new UpstreamManager({});

    assert.match(buildInstructions(configStore.load(), manager), /Always reply in English/);

    const mcp = createMcpHandler({ configStore, db, commandRunner: runner, upstreamManager: manager });
    const app = express();
    app.use(express.json());
    app.use("/mcp", mcp.router);

    const server = await new Promise<import("node:http").Server>((res) => {
      const s = app.listen(0, "127.0.0.1", () => res(s));
    });
    const port = (server.address() as import("node:net").AddressInfo).port;
    try {
      // Stale session ID (simulating post-restart Gemini subagent) must succeed without 404 or -32000
      const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-session-id": "stale-session-from-before-restart",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.match(text, /"read_file"/);
      assert.match(text, /"mcp"/);
      assert.ok(mcp.getActiveSessionCount() >= 1);
    } finally {
      server.close();
      await runner.shutdownAll();
      await manager.closeAll();
      db.close();
    }
  });
});
