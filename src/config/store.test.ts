import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigStore } from "./store.js";

describe("ConfigStore", () => {
  it("creates default config and 0600 auth.json on first load", () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-cfg-"));
    const store = new ConfigStore(dir);
    const cfg = store.load();
    assert.equal(cfg.port, 7676);
    assert.deepEqual(cfg.mcpServers, {});
    assert.equal(cfg.commandGuard.mode, "enforce");
    assert.equal(cfg.commandGuard.stripSecretEnv, true);
    assert.deepEqual(cfg.commandGuard.denyRules, []);
    assert.deepEqual(cfg.commandGuard.allowRules, []);
    assert.equal(cfg.context.injectInDescriptions, true);
    assert.equal(cfg.context.allowLegacyEditFallback, false);
    assert.equal(cfg.context.maxRulesChars, 3000);
    assert.equal(cfg.context.maxMcpChars, 1500);
    assert.equal(cfg.context.maxActiveWorkChars, 1500);
    assert.equal(cfg.context.recentActionsCount, 8);
    assert.equal(cfg.context.readBudgetWindowMs, 120_000);
    assert.equal(cfg.context.readBudgetSoftChars, 120_000);
    assert.equal(cfg.context.readBudgetHardChars, 250_000);
    assert.ok(cfg.context.activeWorkFile.endsWith("active-work.md"));

    const token = store.getOwnerToken();
    assert.ok(token.length >= 24);
    assert.equal(store.verifyOwnerToken(token), true);
    assert.equal(store.verifyOwnerToken("wrong-token"), false);
    assert.equal(statSync(store.paths.authFile).mode & 0o777, 0o600);
  });

  it("saves config atomically, normalizes trailing slashes, and rotates owner token", () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-cfg-"));
    const store = new ConfigStore(dir);
    const cfg = store.load();
    const saved = store.save({
      ...cfg,
      port: 8765,
      publicBaseUrl: "https://example.ts.net///",
      mcpServers: {
        demo: { enabled: true, transport: "stdio", command: "node", args: ["-v"] },
      },
    });
    assert.equal(saved.publicBaseUrl, "https://example.ts.net");
    assert.equal(store.load().port, 8765);
    assert.equal(store.load().mcpServers.demo?.command, "node");

    const oldToken = store.getOwnerToken();
    const nextToken = store.rotateOwnerToken();
    assert.notEqual(oldToken, nextToken);
    assert.equal(store.verifyOwnerToken(oldToken), false);
    assert.equal(store.verifyOwnerToken(nextToken), true);
  });

  it("loads legacy config.json without commandGuard or context fields using defaults", () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-cfg-legacy-"));
    const store = new ConfigStore(dir);
    writeFileSync(
      store.paths.configFile,
      JSON.stringify({ port: 7777, host: "127.0.0.1", mcpServers: {} }),
      "utf8",
    );
    const loaded = store.load();
    assert.equal(loaded.port, 7777);
    assert.equal(loaded.commandGuard.mode, "enforce");
    assert.equal(loaded.commandGuard.stripSecretEnv, true);
    assert.equal(loaded.context.injectInDescriptions, true);
    assert.equal(loaded.context.allowLegacyEditFallback, false);
    assert.equal(loaded.context.readBudgetHardChars, 250_000);
  });
});
