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
import { createMediaRouter, MediaStore } from "../media/media-store.js";
import { buildInstructions } from "./instructions.js";
import { createMcpHandler, EXPOSED_TOOL_DEFINITIONS } from "./mcp-handler.js";

describe("MCP handler & instructions", () => {
  it("exposes exactly 7 fixed tools and handles stale Mcp-Session-Id seamlessly", async () => {
    assert.deepEqual(
      EXPOSED_TOOL_DEFINITIONS.map((t) => t.name),
      ["read_file", "write_file", "edit_file", "run_command", "manage_task", "mcp", "inspect_image"],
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
    assert.match(buildInstructions(configStore.load(), manager), /Media Delivery[\s\S]*text-only/);
    assert.equal(
      buildInstructions(
        { ...configStore.load(), media: { ...configStore.load().media, deliveryMode: "inline" } },
        manager,
      ).includes("Media Delivery"),
      false,
    );
    assert.equal(
      buildInstructions(
        { ...configStore.load(), media: { ...configStore.load().media, deliveryMode: "both" } },
        manager,
      ).includes("Media Delivery"),
      false,
    );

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
      assert.equal(
        res.headers.get("mcp-session-id"),
        null,
        "stateless /mcp must not emit Mcp-Session-Id response header",
      );
      const text = await res.text();
      assert.match(text, /"read_file"/);
      assert.match(text, /"mcp"/);
      assert.match(text, /"readOnlyHint":true/);
      assert.match(text, /Always reply in English/);
      assert.ok(mcp.getActiveSessionCount() >= 1);
      const initialList = JSON.parse(text) as { result: { tools: Array<{ name: string; description: string }> } };
      const initialManageTaskDesc = initialList.result.tools.find((t) => t.name === "manage_task")?.description;
      assert.ok(initialManageTaskDesc);

      // Stateless run_command + manage_task without Mcp-Session-Id shares stable session key
      const startRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "run_command", arguments: { CommandLine: "sleep 15", WaitMsBeforeAsync: 100, IsDaemon: true } },
        }),
      });
      assert.equal(startRes.status, 200);
      assert.equal(startRes.headers.get("mcp-session-id"), null);
      const startBody = (await startRes.json()) as { result: { content: Array<{ text?: string }> } };
      const taskId = startBody.result.content[0]?.text?.match(/TaskId:\s*(\S+)/)?.[1];
      assert.ok(taskId, "expected TaskId from daemon run_command");

      const killRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "manage_task", arguments: { Action: "kill", TaskId: taskId } },
        }),
      });
      assert.equal(killRes.status, 200);
      const killBody = (await killRes.json()) as { result: { content: Array<{ text?: string }>; isError?: boolean } };
      assert.equal(killBody.result.isError, undefined);
      assert.match(killBody.result.content[0]?.text ?? "", /CANCELED/i);

      // manage_task.description stays identical after tool calls so clients keep Always Allow valid
      const listAfterRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} }),
      });
      assert.equal(listAfterRes.status, 200);
      const listAfterBody = (await listAfterRes.json()) as {
        result: { tools: Array<{ name: string; description: string }> };
      };
      const afterManageTaskDesc = listAfterBody.result.tools.find((t) => t.name === "manage_task")?.description;
      assert.equal(afterManageTaskDesc, initialManageTaskDesc);

      // manage_task(Action="list") includes [Recent Actions] in tool output instead of description
      const taskListRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "manage_task", arguments: { Action: "list" } },
        }),
      });
      assert.equal(taskListRes.status, 200);
      const taskListBody = (await taskListRes.json()) as { result: { content: Array<{ text?: string }> } };
      assert.match(taskListBody.result.content[0]?.text ?? "", /\[Recent Actions\]/);
      assert.match(taskListBody.result.content[0]?.text ?? "", /run_command/);

      // 7 parallel stateless read_file calls all succeed with HTTP 200 and no Mcp-Session-Id
      const parallelResults = await Promise.all(
        Array.from({ length: 7 }, (_, i) =>
          fetch(`http://127.0.0.1:${port}/mcp`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 10 + i,
              method: "tools/call",
              params: { name: "read_file", arguments: { Path: instrFile } },
            }),
          }).then(async (r) => ({
            status: r.status,
            sessionHeader: r.headers.get("mcp-session-id"),
            body: await r.text(),
          })),
        ),
      );
      for (const item of parallelResults) {
        assert.equal(item.status, 200);
        assert.equal(item.sessionHeader, null);
        assert.match(item.body, /Always reply in English/);
      }
    } finally {
      server.close();
      await runner.shutdownAll();
      await manager.closeAll();
      db.close();
    }
  });

  it("caps initialize instructions payload size even with large GEMINI.md and many skills", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-mcp-cap-"));
    const instrFile = join(dir, "GEMINI.md");
    const skillsDir = join(dir, "skills");
    writeFileSync(instrFile, "Rule line: always verify before claiming.\n".repeat(500), "utf8");
    const { mkdirSync } = await import("node:fs");
    for (let i = 0; i < 80; i++) {
      const sDir = join(skillsDir, `skill-${i}`);
      mkdirSync(sDir, { recursive: true });
      writeFileSync(
        join(sDir, "SKILL.md"),
        `---\nname: skill-${i}\ndescription: ${"Long skill description text ".repeat(20)}\n---\nBody`,
        "utf8",
      );
    }
    const configStore = new ConfigStore(dir);
    configStore.save({
      ...configStore.load(),
      instructionsFile: instrFile,
      skillDirs: [skillsDir],
    });
    const db = new StateDb(configStore.paths.dbFile);
    const runner = new CommandRunner(() => configStore.load());
    const manager = new UpstreamManager({});
    const mcp = createMcpHandler({ configStore, db, commandRunner: runner, upstreamManager: manager });
    const app = express();
    app.use(express.json());
    app.use("/mcp", mcp.router);

    const server = await new Promise<import("node:http").Server>((res) => {
      const s = app.listen(0, "127.0.0.1", () => res(s));
    });
    const port = (server.address() as import("node:net").AddressInfo).port;
    try {
      const initRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } },
        }),
      });
      assert.equal(initRes.status, 200);
      const text = await initRes.text();
      assert.ok(text.length < 8_000, `initialize response too large: ${text.length} bytes`);
      assert.match(text, /always verify before claiming/);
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
    const mediaStore = new MediaStore(configStore.load().media);
    const mcp = createMcpHandler({ configStore, db, commandRunner: runner, upstreamManager: manager, mediaStore });
    const app = express();
    app.use(express.json());
    app.use("/media", createMediaRouter(mediaStore));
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

      // End-to-end hashline edit_file and allowLegacyEditFallback gate over /mcp
      const editTarget = join(dir, "sample.ts");
      writeFileSync(editTarget, "const a = 1;\nconst b = 2;\n", "utf8");
      const readSample = await callTool("read_file", { Path: editTarget, StartLine: 1, EndLine: 2 });
      const sampleText = readSample.result.content[0]?.text ?? "";
      const anchorA = sampleText.match(/(1#[A-Z]{2})\|const a = 1;/)?.[1];
      assert.ok(anchorA, `expected hashline anchor in:\n${sampleText}`);

      const hashEdit = await callTool("edit_file", {
        Path: editTarget,
        Edits: [{ Op: "replace", Pos: anchorA, Lines: ["const a = 42;"] }],
      });
      assert.equal(hashEdit.result.isError, undefined);
      assert.match(hashEdit.result.content[0]?.text ?? "", /1#[A-Z]{2}\|const a = 42;/);

      // Legacy Target/Replacement blocked by default
      const legacyBlocked = await callTool("edit_file", {
        Path: editTarget,
        Target: "const b = 2;",
        Replacement: "const b = 99;",
      });
      assert.equal(legacyBlocked.result.isError, true);
      assert.match(legacyBlocked.result.content[0]?.text ?? "", /fallback is disabled/i);

      // Legacy Target/Replacement succeeds once allowLegacyEditFallback is enabled
      configStore.save({
        ...configStore.load(),
        context: { ...configStore.load().context, allowLegacyEditFallback: true },
      });
      const legacyAllowed = await callTool("edit_file", {
        Path: editTarget,
        Target: "const b = 2;",
        Replacement: "const b = 99;",
      });
      assert.equal(legacyAllowed.result.isError, undefined);
      assert.match(legacyAllowed.result.content[0]?.text ?? "", /\+1\/-1/);

      // End-to-end read_file on PNG returns compact text + Markdown URL (no raw base64)
      const imgFile = join(dir, "sample.png");
      const pngBuf = Buffer.alloc(24);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngBuf, 0);
      pngBuf.writeUInt32BE(13, 8);
      pngBuf.write("IHDR", 12, "ascii");
      pngBuf.writeUInt32BE(64, 16);
      pngBuf.writeUInt32BE(48, 20);
      writeFileSync(imgFile, pngBuf);

      const imgRead = await callTool("read_file", { Path: imgFile });
      assert.equal(imgRead.result.isError, undefined);
      const imgBlock = imgRead.result.content[0];
      assert.equal(imgBlock?.type, "text");
      const imgText = imgBlock?.text ?? "";
      assert.match(imgText, /\[Image: sample\.png \|/);
      const mediaUrl = imgText.match(/URL: (http:\/\/[^\s]+\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+)/)?.[1];
      assert.ok(mediaUrl, `expected ephemeral URL in:\n${imgText}`);
      assert.match(imgText, /!\[sample\.png\]\(http:\/\/[^\s]+\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+\)/);
      assert.equal(imgText.includes(pngBuf.toString("base64")), false, "must not leak raw base64");

      const fetched = await fetch(mediaUrl);
      assert.equal(fetched.status, 200);
      assert.equal(fetched.headers.get("x-content-type-options"), "nosniff");
      assert.ok((await fetched.arrayBuffer()).byteLength > 0);

      // End-to-end inspect_image returns ephemeral URL + sandbox curl/view_file workflow on PNG
      const inspectPng = await callTool("inspect_image", { Path: imgFile });
      assert.equal(inspectPng.result.isError, undefined);
      const inspectText = inspectPng.result.content[0]?.text ?? "";
      assert.match(inspectText, /\[Image: sample\.png \|/);
      assert.match(
        inspectText,
        /curl -fsSL "http:\/\/[^\s"]+\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+" -o \/tmp\/gwmcp-[A-Za-z0-9_-]{8}\.[a-z0-9]+/,
      );
      assert.match(inspectText, /view_file/);

      // inspect_image rejects non-image text files
      const inspectTextFile = await callTool("inspect_image", { Path: editTarget });
      assert.equal(inspectTextFile.result.isError, true);
      assert.match(inspectTextFile.result.content[0]?.text ?? "", /not a supported image file/i);

      // End-to-end read_file on PNG under inline mode returns metadata text + image block
      configStore.save({
        ...configStore.load(),
        media: { ...configStore.load().media, deliveryMode: "inline" },
      });
      const inlineRead = await callTool("read_file", { Path: imgFile });
      assert.equal(inlineRead.result.isError, undefined);
      assert.equal(inlineRead.result.content[0]?.type, "text");
      assert.match(inlineRead.result.content[0]?.text ?? "", /\[Image: sample\.png \|/);
      assert.equal((inlineRead.result.content[0]?.text ?? "").includes("URL:"), false);
      assert.equal(inlineRead.result.content[1]?.type, "image");
      assert.ok(
        typeof (inlineRead.result.content[1] as { data?: string }).data === "string" &&
          ((inlineRead.result.content[1] as { data?: string }).data?.length ?? 0) > 0,
      );

      // inspect_image still emits /media/ URL + curl/view_file even when global deliveryMode is "inline"
      const inspectUnderInline = await callTool("inspect_image", { Path: imgFile });
      assert.equal(inspectUnderInline.result.isError, undefined);
      assert.equal(inspectUnderInline.result.content[0]?.type, "text");
      assert.match(
        inspectUnderInline.result.content[0]?.text ?? "",
        /curl -fsSL "http:\/\/[^\s"]+\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+" -o \/tmp\/gwmcp-[A-Za-z0-9_-]{8}\.[a-z0-9]+/,
      );
      assert.match(inspectUnderInline.result.content[0]?.text ?? "", /view_file/);

      // End-to-end read_file on PNG under both mode returns URL text + image block
      configStore.save({
        ...configStore.load(),
        media: { ...configStore.load().media, deliveryMode: "both" },
      });
      const bothRead = await callTool("read_file", { Path: imgFile });
      assert.equal(bothRead.result.isError, undefined);
      assert.equal(bothRead.result.content[0]?.type, "text");
      assert.match(
        bothRead.result.content[0]?.text ?? "",
        /URL: http:\/\/[^\s]+\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+/,
      );
      assert.equal(bothRead.result.content[1]?.type, "image");
    } finally {
      server.close();
      await runner.shutdownAll();
      await manager.closeAll();
      mediaStore.clear();
      db.close();
    }
  });

  it("serves SSE keep-alive stream on GET /mcp with periodic pings and clean disconnect", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-mcp-sse-"));
    const configStore = new ConfigStore(dir);
    const db = new StateDb(configStore.paths.dbFile);
    const runner = new CommandRunner(() => configStore.load());
    const manager = new UpstreamManager({});
    const mcp = createMcpHandler({
      configStore,
      db,
      commandRunner: runner,
      upstreamManager: manager,
      sseKeepAliveMs: 25,
    });
    const app = express();
    app.use(express.json());
    app.use("/mcp", mcp.router);

    const server = await new Promise<import("node:http").Server>((res) => {
      const s = app.listen(0, "127.0.0.1", () => res(s));
    });
    const port = (server.address() as import("node:net").AddressInfo).port;
    const controller = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "GET",
        headers: { accept: "text/event-stream" },
        signal: controller.signal,
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/i);
      assert.match(res.headers.get("cache-control") ?? "", /no-cache/i);
      assert.equal(res.headers.get("x-accel-buffering"), "no");
      assert.ok(res.body, "expected readable SSE stream body");

      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let received = "";
      const deadline = Date.now() + 2_000;
      while (Date.now() < deadline && !(received.includes(": connected") && received.includes(": ping"))) {
        const chunk = await reader.read();
        if (chunk.done) break;
        received += decoder.decode(chunk.value, { stream: true });
      }
      assert.match(received, /: connected\n\n/);
      assert.match(received, /: ping\n\n/);
    } finally {
      controller.abort();
      await reader?.cancel().catch(() => {});
      await new Promise<void>((res) => server.close(() => res()));
      await runner.shutdownAll();
      await manager.closeAll();
      db.close();
    }
  });
});
