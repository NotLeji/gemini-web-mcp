import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { ConfigStore } from "../config/store.js";
import { cleanStalePid, readPidRecord, startDaemon } from "./daemon.js";

describe("daemon PID lifecycle", () => {
  it("detects and cleans stale daemon.pid pointing to a guaranteed-dead process", () => {
    const exited = spawnSync(process.execPath, ["-e", ""]);
    const deadPid = exited.pid;
    assert.ok(deadPid && deadPid > 0);

    const dir = mkdtempSync(join(tmpdir(), "gwmcp-pid-"));
    const pidFile = join(dir, "daemon.pid");
    writeFileSync(pidFile, JSON.stringify({ pid: deadPid, port: 7676, startedAt: Date.now() }));

    assert.equal(readPidRecord(pidFile)?.pid, deadPid);
    const cleaned = cleanStalePid(pidFile);
    assert.equal(cleaned, true);
    assert.equal(existsSync(pidFile), false);
  });

  it("rejects startDaemon and cleans daemon.pid when port is already owned by another server", async () => {
    const foreign = createServer();
    await new Promise<void>((resolve) => foreign.listen(0, "127.0.0.1", () => resolve()));
    const occupiedPort = (foreign.address() as import("node:net").AddressInfo).port;
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-eaddrinuse-"));
    const store = new ConfigStore(dir);
    try {
      await assert.rejects(() => startDaemon(store, { port: occupiedPort }));
      assert.equal(existsSync(store.paths.pidFile), false);
    } finally {
      foreign.close();
    }
  });
});
