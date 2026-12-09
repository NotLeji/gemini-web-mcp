import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ConfigStore } from "../config/store.js";
import { sha256Hex, type OAuthAccessTokenRecord, type StateDb } from "../db/state-db.js";

export const ACCESS_TTL_SEC = 30 * 24 * 60 * 60;
export const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;
export const REFRESH_GRACE_MS = 300_000;
const PENDING_AUTH_TTL_MS = 300_000;
const AUTH_CODE_TTL_MS = 300_000;

export class OAuthError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface PendingAuthRequest {
  id: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  scope: string;
  expiresAt: number;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
}

export class OAuthService {
  private readonly pending = new Map<string, PendingAuthRequest>();

  constructor(
    private readonly db: StateDb,
    private readonly configStore: ConfigStore,
    private readonly now: () => number = Date.now,
  ) {}

  registerClient(input: { client_name?: unknown; redirect_uris?: unknown }): {
    client_id: string;
    client_name: string;
    redirect_uris: string[];
    token_endpoint_auth_method: "none";
    grant_types: string[];
    response_types: string[];
  } {
    const redirectUris = Array.isArray(input.redirect_uris)
      ? input.redirect_uris.filter((u): u is string => typeof u === "string" && u.length > 0)
      : [];
    if (redirectUris.length === 0) {
      throw new OAuthError("invalid_client_metadata", "redirect_uris must be a non-empty array");
    }
    const clientName = typeof input.client_name === "string" && input.client_name.trim()
      ? input.client_name.trim()
      : "MCP Client";
    const clientId = `gwmcp_${randomUUID().replace(/-/g, "")}`;
    this.db.saveClient({ clientId, clientName, redirectUris, createdAt: this.now() });
    return {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    };
  }

  createPendingAuth(input: {
    clientId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    state: string;
    scope: string;
  }): string {
    this.prunePending();
    const client = this.db.getClient(input.clientId);
    if (!client) {
      throw new OAuthError("invalid_client", "Unknown client_id");
    }
    if (!client.redirectUris.includes(input.redirectUri)) {
      throw new OAuthError("invalid_request", "redirect_uri is not registered for this client");
    }
    if (input.codeChallengeMethod !== "S256" || !input.codeChallenge) {
      throw new OAuthError("invalid_request", "PKCE S256 code_challenge is required");
    }
    const id = randomBytes(16).toString("base64url");
    this.pending.set(id, {
      id,
      clientId: client.clientId,
      clientName: client.clientName,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      state: input.state,
      scope: input.scope || "mcp",
      expiresAt: this.now() + PENDING_AUTH_TTL_MS,
    });
    return id;
  }

  getPendingAuth(pendingId: string): PendingAuthRequest | undefined {
    this.prunePending();
    return this.pending.get(pendingId);
  }

  approvePendingAuth(pendingId: string, ownerPassword: string): { code: string; redirectUri: string; state: string } {
    this.prunePending();
    const req = this.pending.get(pendingId);
    if (!req) {
      throw new OAuthError("invalid_request", "Authorization request expired or not found");
    }
    if (!this.configStore.verifyOwnerToken(ownerPassword)) {
      throw new OAuthError("access_denied", "Invalid Owner Password", 401);
    }
    this.pending.delete(pendingId);
    const code = randomBytes(24).toString("base64url");
    this.db.saveAuthCode({
      codeHash: sha256Hex(code),
      clientId: req.clientId,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      scope: req.scope,
      expiresAt: this.now() + AUTH_CODE_TTL_MS,
    });
    return { code, redirectUri: req.redirectUri, state: req.state };
  }

  exchangeCode(input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
  }): TokenResponse {
    const record = this.db.consumeAuthCode(sha256Hex(input.code));
    if (!record || record.expiresAt <= this.now()) {
      throw new OAuthError("invalid_grant", "Authorization code is invalid or expired");
    }
    const computedChallenge = createHash("sha256").update(input.codeVerifier, "utf8").digest("base64url");
    if (
      record.clientId !== input.clientId ||
      record.redirectUri !== input.redirectUri ||
      computedChallenge !== record.codeChallenge
    ) {
      this.db.saveAuthCode(record);
      throw new OAuthError("invalid_grant", "PKCE verification or client binding failed");
    }
    return this.issueTokenPair(record.clientId, record.scope);
  }

  exchangeRefreshToken(input: { refreshToken: string; clientId?: string }): TokenResponse {
    const now = this.now();
    const record = this.db.findRefreshToken(sha256Hex(input.refreshToken));
    if (!record || record.expiresAt <= now) {
      throw new OAuthError("invalid_grant", "Refresh token is invalid or expired");
    }
    if (input.clientId && record.clientId !== input.clientId) {
      throw new OAuthError("invalid_grant", "Refresh token does not belong to this client");
    }
    if (record.rotatedAt !== null && record.rotatedAt !== undefined && now - record.rotatedAt > REFRESH_GRACE_MS) {
      this.db.revokeRefreshToken(record.tokenHash);
      throw new OAuthError("invalid_grant", "Refresh token rotation grace window expired");
    }
    this.db.markRefreshTokenRotated(record.tokenHash, now);
    return this.issueTokenPair(record.clientId, record.scope);
  }

  verifyAccessToken(rawToken: string): OAuthAccessTokenRecord | undefined {
    const record = this.db.findAccessToken(sha256Hex(rawToken));
    if (!record || record.expiresAt <= this.now()) {
      return undefined;
    }
    return record;
  }

  revokeToken(rawToken: string): void {
    const hash = sha256Hex(rawToken);
    this.db.revokeAccessToken(hash);
    this.db.revokeRefreshToken(hash);
  }

  revokeClient(clientId: string): void {
    this.db.deleteClient(clientId);
  }

  private issueTokenPair(clientId: string, scope: string): TokenResponse {
    const now = this.now();
    const accessToken = randomBytes(32).toString("base64url");
    const refreshToken = randomBytes(32).toString("base64url");
    this.db.saveAccessToken({
      tokenHash: sha256Hex(accessToken),
      clientId,
      scope,
      expiresAt: now + ACCESS_TTL_SEC * 1000,
    });
    this.db.saveRefreshToken({
      tokenHash: sha256Hex(refreshToken),
      clientId,
      scope,
      expiresAt: now + REFRESH_TTL_SEC * 1000,
      rotatedAt: null,
    });
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "Bearer",
      expires_in: ACCESS_TTL_SEC,
      scope,
    };
  }

  private prunePending(): void {
    const now = this.now();
    for (const [id, req] of this.pending) {
      if (req.expiresAt <= now) {
        this.pending.delete(id);
      }
    }
  }
}
