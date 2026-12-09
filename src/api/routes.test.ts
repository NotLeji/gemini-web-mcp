import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDirectLoopback } from "./auth-middleware.js";
import { createApp } from "../server.js";

describe("web auth middleware & Express server", () => {
  it("allows direct loopback and rejects proxied tunnel headers", () => {
    assert.equal(isDirectLoopback({ socket: { remoteAddress: "127.0.0.1" }, headers: {} }), true);
    assert.equal(isDirectLoopback({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "203.0.113.42" } }), false);
    assert.equal(isDirectLoopback({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-real-ip": "203.0.113.42" } }), false);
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
    } finally {
      server.closeAllConnections();
      server.close();
      await ctx.shutdown();
    }
  });
});
