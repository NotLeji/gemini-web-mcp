import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDirectLoopback, SESSION_TTL_MS, signSessionCookie, verifySessionCookie } from "./auth-middleware.js";
import { createApp } from "../server.js";

describe("web auth middleware & Express server", () => {
  it("allows direct loopback and rejects proxied tunnel headers", () => {
    assert.equal(isDirectLoopback({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }), true);
    assert.equal(isDirectLoopback({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "203.0.113.42" } }), false);
    assert.equal(isDirectLoopback({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-real-ip": "203.0.113.42" } }), false);

    const token = "owner-secret-token-value-1234";
    const now = Date.now();
    const fresh = signSessionCookie(token, now);
    const expired = signSessionCookie(token, now - SESSION_TTL_MS - 1000);
    assert.equal(verifySessionCookie(fresh, token, now), true);
    assert.equal(verifySessionCookie(expired, token, now), false);
    assert.equal(verifySessionCookie("v1.not-a-timestamp.sig", token, now), false);
  });

  it("enforces Bearer + WWW-Authenticate on /mcp and cookie login on proxied /api/*", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-srv-"));
    const ctx = createApp({ baseDir: dir });
    const server = await new Promise<import("node:http").Server>((res) => {
      const s = ctx.app.listen(0, "127.0.0.1", () => res(s));
    });
    const port = (server.address() as import("node:net").AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      // Unauthorized /mcp returns 401 + RFC 9728 WWW-Authenticate header
      const mcpRes = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(mcpRes.status, 401);
      assert.match(mcpRes.headers.get("www-authenticate") ?? "", /resource_metadata=/);

      // Direct loopback /api/status succeeds without login
      const localRes = await fetch(`${base}/api/status`);
      assert.equal(localRes.status, 200);

      // Review Focus #3: Proxied request to /api/status gets 401 until logged in via /api/auth/login
      const remoteBlocked = await fetch(`${base}/api/status`, { headers: { "x-forwarded-for": "198.51.100.7" } });
      assert.equal(remoteBlocked.status, 401);

      const loginRes = await fetch(`${base}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.7" },
        body: JSON.stringify({ password: ctx.configStore.getOwnerToken() }),
      });
      assert.equal(loginRes.status, 200);
      const cookie = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
      assert.ok(cookie.startsWith("gwmcp_session="));

      const remoteAllowed = await fetch(`${base}/api/status`, {
        headers: { "x-forwarded-for": "198.51.100.7", cookie },
      });
      assert.equal(remoteAllowed.status, 200);

      // Malformed percent-encoded cookie must return 401, not 500
      const malformed = await fetch(`${base}/api/status`, {
        headers: { "x-forwarded-for": "198.51.100.7", cookie: "bad=%ZZ; gwmcp_session=%E0%A4%A" },
      });
      assert.equal(malformed.status, 401);

      // GET /api/settings redacts ownerToken and exposes commandGuard + context
      const getSettingsRes = await fetch(`${base}/api/settings`);
      assert.equal(getSettingsRes.status, 200);
      const settingsJson = (await getSettingsRes.json()) as Record<string, unknown>;
      assert.equal("ownerToken" in settingsJson, false, "GET /api/settings must not expose ownerToken");
      assert.equal(settingsJson.ownerTokenPresent, true);
      assert.equal((settingsJson.commandGuard as Record<string, unknown>)?.mode, "enforce");
      assert.equal((settingsJson.context as Record<string, unknown>)?.injectInDescriptions, true);
      assert.equal((settingsJson.context as Record<string, unknown>)?.allowLegacyEditFallback, false);
      assert.equal((settingsJson.media as Record<string, unknown>)?.deliveryMode, "url");
      assert.equal((settingsJson.media as Record<string, unknown>)?.maxWidth, 1280);
      assert.equal((settingsJson.media as Record<string, unknown>)?.jpegQuality, 72);
      assert.equal((settingsJson.media as Record<string, unknown>)?.ttlMs, 600_000);

      // PUT /api/settings persists commandGuard + context and stays redacted
      const putSettingsRes = await fetch(`${base}/api/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          commandGuard: {
            mode: "audit",
            stripSecretEnv: false,
            denyRules: ["docker system prune"],
            allowRules: ["git push --force-with-lease"],
          },
          context: {
            injectInDescriptions: false,
            allowLegacyEditFallback: true,
            recentActionsCount: 5,
            readBudgetSoftChars: 80_000,
            readBudgetHardChars: 160_000,
          },
          media: {
            deliveryMode: "both",
            maxWidth: 960,
            jpegQuality: 65,
            ttlMs: 300_000,
            maxItems: 32,
            maxTotalBytes: 16_777_216,
          },
        }),
      });
      assert.equal(putSettingsRes.status, 200);
      const putJson = (await putSettingsRes.json()) as Record<string, unknown>;
      assert.equal("ownerToken" in putJson, false, "PUT /api/settings must not expose ownerToken");
      assert.equal(putJson.ownerTokenPresent, true);
      assert.equal((putJson.commandGuard as Record<string, unknown>)?.mode, "audit");
      assert.equal((putJson.context as Record<string, unknown>)?.recentActionsCount, 5);

      const reloadedRes = await fetch(`${base}/api/settings`);
      const reloadedJson = (await reloadedRes.json()) as Record<string, unknown>;
      assert.deepEqual((reloadedJson.commandGuard as Record<string, unknown>)?.denyRules, ["docker system prune"]);
      assert.equal((reloadedJson.context as Record<string, unknown>)?.injectInDescriptions, false);
      assert.equal((reloadedJson.context as Record<string, unknown>)?.allowLegacyEditFallback, true);
      assert.deepEqual(reloadedJson.media, {
        deliveryMode: "both",
        maxWidth: 960,
        jpegQuality: 65,
        ttlMs: 300_000,
        maxItems: 32,
        maxTotalBytes: 16_777_216,
      });

      // Rotate endpoint still returns newly minted token once
      const rotateRes = await fetch(`${base}/api/auth/rotate-owner-token`, { method: "POST" });
      assert.equal(rotateRes.status, 200);
      const rotateJson = (await rotateRes.json()) as { ownerToken?: string };
      assert.ok(typeof rotateJson.ownerToken === "string" && rotateJson.ownerToken.length >= 16);
    } finally {
      server.closeAllConnections();
      server.close();
      await ctx.shutdown();
    }
  });
});
