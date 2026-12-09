import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { ConfigStore } from "../config/store.js";
import { StateDb } from "../db/state-db.js";
import { OAuthService } from "./provider.js";
import { createOAuthRouter } from "./routes.js";

describe("OAuthService & OAuth routes", () => {
  it("enforces PKCE S256, Owner Password, 300s concurrent refresh grace, and >300s rejection", () => {
    let nowMs = 1_700_000_000_000;
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-oauth-"));
    const configStore = new ConfigStore(dir);
    const db = new StateDb(configStore.paths.dbFile);
    const oauth = new OAuthService(db, configStore, () => nowMs);

    const client = oauth.registerClient({ client_name: "Gemini Web", redirect_uris: ["https://gemini.google.com/cb"] });
    const verifier = "test-pkce-verifier-string-1234567890";
    const challenge = createHash("sha256").update(verifier).digest("base64url");

    // Reject wrong redirect_uri or non-S256
    assert.throws(() => oauth.createPendingAuth({ clientId: client.client_id, redirectUri: "https://evil.example/cb", codeChallenge: challenge, codeChallengeMethod: "S256", state: "s", scope: "mcp" }));
    assert.throws(() => oauth.createPendingAuth({ clientId: client.client_id, redirectUri: "https://gemini.google.com/cb", codeChallenge: challenge, codeChallengeMethod: "plain", state: "s", scope: "mcp" }));

    const pendingId = oauth.createPendingAuth({
      clientId: client.client_id,
      redirectUri: "https://gemini.google.com/cb",
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
      state: "xyz",
      scope: "mcp",
    });

    assert.throws(() => oauth.approvePendingAuth(pendingId, "wrong-password"));
    const { code } = oauth.approvePendingAuth(pendingId, configStore.getOwnerToken());

    // Wrong PKCE verifier fails; valid verifier succeeds once; replay fails
    assert.throws(() => oauth.exchangeCode({ code, clientId: client.client_id, redirectUri: "https://gemini.google.com/cb", codeVerifier: "wrong-verifier" }));
    const initial = oauth.exchangeCode({ code, clientId: client.client_id, redirectUri: "https://gemini.google.com/cb", codeVerifier: verifier });
    assert.throws(() => oauth.exchangeCode({ code, clientId: client.client_id, redirectUri: "https://gemini.google.com/cb", codeVerifier: verifier }));

    // Review Focus #1: concurrent subagents rotate the exact same refresh token within 300s grace
    const subagentA = oauth.exchangeRefreshToken({ refreshToken: initial.refresh_token, clientId: client.client_id });
    nowMs += 50_000;
    const subagentB = oauth.exchangeRefreshToken({ refreshToken: initial.refresh_token, clientId: client.client_id });

    assert.ok(oauth.verifyAccessToken(subagentA.access_token));
    assert.ok(oauth.verifyAccessToken(subagentB.access_token));
    assert.ok(oauth.verifyAccessToken(initial.access_token));

    // After 300s grace expires, reusing initial refresh token fails
    nowMs += 300_000;
    assert.throws(() => oauth.exchangeRefreshToken({ refreshToken: initial.refresh_token, clientId: client.client_id }));
    db.close();

    // Persistence across restart
    const db2 = new StateDb(configStore.paths.dbFile);
    const oauth2 = new OAuthService(db2, configStore, () => nowMs);
    assert.ok(oauth2.verifyAccessToken(subagentB.access_token));
    db2.close();
  });

  it("handles form-urlencoded /oauth/token and /oauth/revoke over HTTP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-oauth-http-"));
    const configStore = new ConfigStore(dir);
    const db = new StateDb(configStore.paths.dbFile);
    const oauth = new OAuthService(db, configStore);
    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: false }));
    app.use(createOAuthRouter(oauth, configStore));

    const server = await new Promise<import("node:http").Server>((res) => {
      const s = app.listen(0, "127.0.0.1", () => res(s));
    });
    const port = (server.address() as import("node:net").AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const metaRes = await fetch(`${base}/.well-known/oauth-authorization-server`);
      assert.equal(metaRes.status, 200);
      const regRes = await fetch(`${base}/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_name: "Test", redirect_uris: ["https://gemini.google.com/cb"] }),
      });
      assert.equal(regRes.status, 201);
      const reg = (await regRes.json()) as { client_id: string };
      const verifier = "http-pkce-verifier-1234567890";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const pendingId = oauth.createPendingAuth({
        clientId: reg.client_id,
        redirectUri: "https://gemini.google.com/cb",
        codeChallenge: challenge,
        codeChallengeMethod: "S256",
        state: "st",
        scope: "mcp",
      });
      const { code } = oauth.approvePendingAuth(pendingId, configStore.getOwnerToken());

      const tokRes = await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: reg.client_id,
          redirect_uri: "https://gemini.google.com/cb",
          code_verifier: verifier,
        }),
      });
      assert.equal(tokRes.status, 200);
      const tok = (await tokRes.json()) as { access_token: string; refresh_token: string };
      assert.ok(oauth.verifyAccessToken(tok.access_token));

      const revRes = await fetch(`${base}/oauth/revoke`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: tok.refresh_token }),
      });
      assert.equal(revRes.status, 200);
    } finally {
      server.close();
      db.close();
    }
  });
});
