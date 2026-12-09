import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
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
});
