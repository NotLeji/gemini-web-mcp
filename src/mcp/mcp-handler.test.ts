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
      assert.match(text, /"readOnlyHint":true/);
      assert.match(text, /Always reply in English/);
      assert.ok(mcp.getActiveSessionCount() >= 1);
    } finally {
      server.close();
      await runner.shutdownAll();
      await manager.closeAll();
      db.close();
    }
  });

  it("enforces command guard, logs audit verdicts, and applies rolling read budget", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-mcp-guard-"));
    const bigFile = join(dir, "big.txt");
    writeFileSync(bigFile, Array.from({ length: 400 }, (_, i) => `line-${i}: ${"x".repeat(60)}`).join("\n"), "utf8");

    const configStore = new ConfigStore(dir);
    configStore.save({
      ...configStore.load(),
      commandGuard: {
        mode: "enforce",
        stripSecretEnv: true,
        denyRules: ["echo custom-audit-hit"],
        allowRules: [],
      },
      context: {
        ...configStore.load().context,
        readBudgetWindowMs: 120_000,
        readBudgetSoftChars: 10_000,
        readBudgetHardChars: 20_000,
      },
    });
    const db = new StateDb(configStore.paths.dbFile);
    const runner = new CommandRunner(() => ({
      defaultCwd: dir,
      holdMs: 5000,
      maxOutputBytes: 10_240,
      stripSecretEnv: configStore.load().commandGuard.stripSecretEnv,
    }));
    const manager = new UpstreamManager({});
    const mcp = createMcpHandler({ configStore, db, commandRunner: runner, upstreamManager: manager });
    const app = express();
    app.use(express.json());
    app.use("/mcp", mcp.router);

    const server = await new Promise<import("node:http").Server>((res) => {
      const s = app.listen(0, "127.0.0.1", () => res(s));
    });
    const port = (server.address() as import("node:net").AddressInfo).port;
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-session-id": "guard-test-session",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      assert.equal(res.status, 200);
      return (await res.json()) as { result: { content: Array<{ type: string; text?: string }>; isError?: boolean } };
    };

    try {
      // Enforce mode blocks destructive git and rtk-wrapped sudo
      const blockedGit = await callTool("run_command", { CommandLine: "git push --force origin main" });
      assert.equal(blockedGit.result.isError, true);
      assert.match(blockedGit.result.content[0]?.text ?? "", /BLOCKED/i);

      const blockedRtk = await callTool("run_command", { CommandLine: "rtk sudo rm -rf /" });
      assert.equal(blockedRtk.result.isError, true);
      assert.match(blockedRtk.result.content[0]?.text ?? "", /BLOCKED/i);

      // Audit mode logs verdict in activity_log while allowing execution
      configStore.save({
        ...configStore.load(),
        commandGuard: { ...configStore.load().commandGuard, mode: "audit" },
      });
      const audited = await callTool("run_command", { CommandLine: "echo custom-audit-hit" });
      assert.equal(audited.result.isError, undefined);
      assert.match(audited.result.content[0]?.text ?? "", /custom-audit-hit/);
      const latestActivity = db.listActivity(1)[0];
      assert.match(latestActivity?.resultPreview ?? "", /\[AUDIT/);

      // Read budget: first full read (~28k chars) exceeds soft (10k) and hard (20k)
      const firstRead = await callTool("read_file", { Path: bigFile });
      const firstText = firstRead.result.content[0]?.text ?? "";
      assert.match(firstText, /read budget/i);

      // Subsequent full read while over hard cap is downgraded to compact head+tail preview
      const secondRead = await callTool("read_file", { Path: bigFile });
      const secondText = secondRead.result.content[0]?.text ?? "";
      assert.ok(secondText.length < firstText.length / 2, "hard budget should downgrade full read to compact preview");
      assert.match(secondText, /Read budget hard limit/i);
    } finally {
      server.close();
      await runner.shutdownAll();
      await manager.closeAll();
      db.close();
    }
  });
});
