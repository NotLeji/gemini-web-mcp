import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanStalePid, readPidRecord } from "./daemon.js";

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
});
