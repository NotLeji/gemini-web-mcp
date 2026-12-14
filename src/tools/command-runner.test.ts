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

  it("handles send_input against an already-exiting process without uncaught EPIPE", async () => {
    const runner = new CommandRunner(() => ({
      defaultCwd: process.cwd(),
      holdMs: 5000,
      maxOutputBytes: 4096,
    }));
    const fast = await runner.runCommand("s1", { CommandLine: "sleep 0.05", WaitMsBeforeAsync: 50, IsDaemon: true });
    const taskId = fast.match(/TaskId:\s*(\S+)/)?.[1];
    assert.ok(taskId);
    await new Promise((r) => setTimeout(r, 150));
    await assert.rejects(() => runner.manageTask("s1", { Action: "send_input", TaskId: taskId, Input: "hello\n" }));
    await runner.shutdownAll();
  });

  it("strips secret env vars and injects safe git env when stripSecretEnv is enabled", async () => {
    const prevSecret = process.env.TEST_DUMMY_API_KEY;
    const prevGwmcpSecret = process.env.GWMCP_SECRET_CHECK;
    process.env.TEST_DUMMY_API_KEY = "super-secret-value";
    process.env.GWMCP_SECRET_CHECK = "internal-secret";
    try {
      const runner = new CommandRunner(() => ({
        defaultCwd: process.cwd(),
        holdMs: 5000,
        maxOutputBytes: 4096,
        stripSecretEnv: true,
      }));
      const out = await runner.runCommand("s1", {
        CommandLine:
          'node -e "console.log(\'API=\' + (process.env.TEST_DUMMY_API_KEY || \'EMPTY\') + \' INT=\' + (process.env.GWMCP_SECRET_CHECK || \'EMPTY\') + \' GW=\' + (process.env.GWMCP || \'\') + \' GITC=\' + (process.env.GIT_CONFIG_COUNT || \'\'))"',
      });
      assert.match(out, /API=EMPTY/);
      assert.match(out, /INT=EMPTY/);
      assert.match(out, /GW=1/);
      assert.match(out, /GITC=[2-9]/);
      await runner.shutdownAll();

      const runnerAllow = new CommandRunner(() => ({
        defaultCwd: process.cwd(),
        holdMs: 5000,
        maxOutputBytes: 4096,
        stripSecretEnv: false,
      }));
      const outAllow = await runnerAllow.runCommand("s1", {
        CommandLine:
          'node -e "console.log(\'API=\' + (process.env.TEST_DUMMY_API_KEY || \'EMPTY\'))"',
      });
      assert.match(outAllow, /API=super-secret-value/);
      await runnerAllow.shutdownAll();
    } finally {
      if (prevSecret === undefined) delete process.env.TEST_DUMMY_API_KEY;
      else process.env.TEST_DUMMY_API_KEY = prevSecret;
      if (prevGwmcpSecret === undefined) delete process.env.GWMCP_SECRET_CHECK;
      else process.env.GWMCP_SECRET_CHECK = prevGwmcpSecret;
    }
  });
});
