import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CommandRunner } from "./command-runner.js";

describe("CommandRunner", () => {
  it("completes fast command within hold window, isolates sessions, and kills detached process group safely", async () => {
    const runner = new CommandRunner(() => ({
      defaultCwd: process.cwd(),
      holdMs: 5000,
      maxOutputBytes: 10240,
    }));
    const fast = await runner.runCommand("s1", { CommandLine: "echo hello-gwmcp" });
    assert.match(fast, /hello-gwmcp/);
    assert.match(fast, /Exit code: 0/);

    const slow = await runner.runCommand("s1", { CommandLine: "sleep 30", WaitMsBeforeAsync: 200, IsDaemon: true });
    const taskId = slow.match(/TaskId:\s*(\S+)/)?.[1];
    assert.ok(taskId);

    const listS2 = await runner.manageTask("s2", { Action: "list" });
    assert.doesNotMatch(listS2, new RegExp(taskId));

    const killed = await runner.manageTask("s1", { Action: "kill", TaskId: taskId });
    assert.match(killed, /CANCELED|cancelled/i);
    await runner.shutdownAll();
  });
});
