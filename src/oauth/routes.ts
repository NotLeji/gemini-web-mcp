import { Router, type Request, type Response } from "express";
import type { ConfigStore } from "../config/store.js";
import { OAuthError, type OAuthService } from "./provider.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function resolvePublicBaseUrl(req: Request, configStore: ConfigStore): string {
  const configured = configStore.load().publicBaseUrl;
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto = typeof protoHeader === "string" ? protoHeader.split(",")[0]?.trim() || req.protocol : req.protocol;
  const hostHeader = req.headers["x-forwarded-host"];
  const host = typeof hostHeader === "string" ? hostHeader.split(",")[0]?.trim() : req.get("host");
  return `${proto}://${host ?? "127.0.0.1:7676"}`.replace(/\/+$/, "");
}

function renderApprovePage(pendingId: string, clientName: string, scope: string, errorMessage?: string): string {
  const errHtml = errorMessage
    ? `<p style="color:#b3261e;background:#f9dedc;padding:10px 14px;border-radius:12px;margin:0 0 16px;">${escapeHtml(errorMessage)}</p>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize Gemini Web MCP</title>
</head>
<body style="font-family:system-ui,sans-serif;background:#faf8f5;color:#1d1b18;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;">
  <main style="background:#ffffff;border:1px solid #e5dfd6;border-radius:24px;max-width:420px;width:100%;padding:28px;box-sizing:border-box;">
    <h1 style="margin:0 0 8px;font-size:1.35rem;">Authorize MCP Client</h1>
    <p style="margin:0 0 20px;color:#57524b;line-height:1.5;">
      <strong>${escapeHtml(clientName)}</strong> requests scope <code>${escapeHtml(scope)}</code>.
      Enter your Owner Password to approve access.
    </p>
    ${errHtml}
    <form method="POST" action="/oauth/approve">
      <input type="hidden" name="req" value="${escapeHtml(pendingId)}" />
      <label for="password" style="display:block;font-weight:600;margin-bottom:8px;">Owner Password</label>
      <input id="password" name="password" type="password" required autofocus
        style="width:100%;box-sizing:border-box;padding:12px 14px;border-radius:14px;border:1px solid #c9c0b5;font-size:1rem;margin-bottom:16px;" />
      <button type="submit"
        style="width:100%;padding:12px 18px;border:none;border-radius:999px;background:#7c4a2d;color:#ffffff;font-size:1rem;font-weight:600;cursor:pointer;">
        Approve Access
      </button>
    </form>
  </main>
</body>
</html>`;
}

function sendOAuthError(res: Response, err: unknown): void {
  if (err instanceof OAuthError) {
    res.status(err.status).json({ error: err.code, error_description: err.message });
    return;
  }
  res.status(400).json({ error: "invalid_request", error_description: err instanceof Error ? err.message : "OAuth error" });
}

export function createOAuthRouter(oauth: OAuthService, configStore: ConfigStore): Router {
  const router = Router();

  router.get("/.well-known/oauth-protected-resource", (req, res) => {
    const base = resolvePublicBaseUrl(req, configStore);
    res.json({
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp"],
    });
  });

  router.get("/.well-known/oauth-authorization-server", (req, res) => {
    const base = resolvePublicBaseUrl(req, configStore);
    res.json({
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["mcp"],
    });
  });

  router.post("/oauth/register", (req, res) => {
    try {
      const body = (req.body ?? {}) as { client_name?: unknown; redirect_uris?: unknown };
      const registered = oauth.registerClient(body);
      res.status(201).json(registered);
    } catch (err) {
      sendOAuthError(res, err);
    }
  });

  router.get("/oauth/authorize", (req, res) => {
    try {
      const q = req.query;
      const pendingId = oauth.createPendingAuth({
        clientId: String(q.client_id ?? ""),
        redirectUri: String(q.redirect_uri ?? ""),
        codeChallenge: String(q.code_challenge ?? ""),
        codeChallengeMethod: String(q.code_challenge_method ?? ""),
        state: String(q.state ?? ""),
        scope: String(q.scope ?? "mcp"),
      });
      res.redirect(302, `/oauth/approve?req=${encodeURIComponent(pendingId)}`);
    } catch (err) {
      sendOAuthError(res, err);
    }
  });

  router.get("/oauth/approve", (req, res) => {
    const pendingId = String(req.query.req ?? "");
    const pending = oauth.getPendingAuth(pendingId);
    if (!pending) {
      res.status(400).type("html").send("<p>Authorization request expired or invalid.</p>");
      return;
    }
    res.status(200).type("html").send(renderApprovePage(pending.id, pending.clientName, pending.scope));
  });

  router.post("/oauth/approve", (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const pendingId = String(body.req ?? "");
    const password = String(body.password ?? "");
    const pending = oauth.getPendingAuth(pendingId);
    if (!pending) {
      res.status(400).type("html").send("<p>Authorization request expired or invalid.</p>");
      return;
    }
    try {
      const { code, redirectUri, state } = oauth.approvePendingAuth(pendingId, password);
      const target = new URL(redirectUri);
      target.searchParams.set("code", code);
      if (state) {
        target.searchParams.set("state", state);
      }
      res.redirect(302, target.toString());
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid Owner Password";
      res.status(401).type("html").send(renderApprovePage(pending.id, pending.clientName, pending.scope, message));
    }
  });

  router.post("/oauth/token", (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const grantType = String(body.grant_type ?? "");
      if (grantType === "authorization_code") {
        const result = oauth.exchangeCode({
          code: String(body.code ?? ""),
          clientId: String(body.client_id ?? ""),
          redirectUri: String(body.redirect_uri ?? ""),
          codeVerifier: String(body.code_verifier ?? ""),
        });
        res.json(result);
        return;
      }
      if (grantType === "refresh_token") {
        const result = oauth.exchangeRefreshToken({
          refreshToken: String(body.refresh_token ?? ""),
          clientId: body.client_id ? String(body.client_id) : undefined,
        });
        res.json(result);
        return;
      }
      throw new OAuthError("unsupported_grant_type", "Supported grant types: authorization_code, refresh_token");
    } catch (err) {
      sendOAuthError(res, err);
    }
  });

  router.post("/oauth/revoke", (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = typeof body.token === "string" ? body.token : "";
    if (token) {
      oauth.revokeToken(token);
    }
    res.status(200).json({ revoked: true });
  });

  return router;
}
