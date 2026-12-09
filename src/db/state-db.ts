import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface OAuthClientRecord {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: number;
}

export interface OAuthCodeRecord {
  codeHash: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  expiresAt: number;
}

export interface OAuthAccessTokenRecord {
  tokenHash: string;
  clientId: string;
  scope: string;
  expiresAt: number;
}

export interface OAuthRefreshTokenRecord {
  tokenHash: string;
  clientId: string;
  scope: string;
  expiresAt: number;
  rotatedAt?: number | null;
}

export interface ActivityEntry {
  id: string;
  timestamp: number;
  sessionId: string;
  toolName: string;
  upstreamServer: string | null;
  upstreamTool: string | null;
  durationMs: number;
  status: "ok" | "error";
  argsSummary: string;
  resultPreview: string;
}

export function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

type SqlRow = Record<string, unknown>;

export class StateDb {
  private readonly db: DatabaseSync;
  private readonly maxActivityRows: number;

  constructor(dbPath: string, maxActivityRows = 500) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.maxActivityRows = maxActivityRows;
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS oauth_clients (
        client_id TEXT PRIMARY KEY,
        client_name TEXT NOT NULL,
        redirect_uris TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS oauth_codes (
        code_hash TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        code_challenge TEXT NOT NULL,
        scope TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS oauth_access_tokens (
        token_hash TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS oauth_refresh_tokens (
        token_hash TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        rotated_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS activity_log (
        id TEXT PRIMARY KEY,
        timestamp INTEGER NOT NULL,
        session_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        upstream_server TEXT,
        upstream_tool TEXT,
        duration_ms INTEGER NOT NULL,
        status TEXT NOT NULL,
        args_summary TEXT NOT NULL,
        result_preview TEXT NOT NULL
      );
    `);
  }

  saveClient(client: OAuthClientRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO oauth_clients (client_id, client_name, redirect_uris, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(client.clientId, client.clientName, JSON.stringify(client.redirectUris), client.createdAt);
  }

  getClient(clientId: string): OAuthClientRecord | undefined {
    const row = this.db
      .prepare("SELECT client_id, client_name, redirect_uris, created_at FROM oauth_clients WHERE client_id = ?")
      .get(clientId) as SqlRow | undefined;
    return row ? this.mapClient(row) : undefined;
  }

  listClients(): OAuthClientRecord[] {
    const rows = this.db
      .prepare("SELECT client_id, client_name, redirect_uris, created_at FROM oauth_clients ORDER BY created_at DESC")
      .all() as SqlRow[];
    return rows.map((row) => this.mapClient(row));
  }

  deleteClient(clientId: string): void {
    this.revokeTokensByClient(clientId);
    this.db.prepare("DELETE FROM oauth_clients WHERE client_id = ?").run(clientId);
  }

  saveAuthCode(record: OAuthCodeRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(record.codeHash, record.clientId, record.redirectUri, record.codeChallenge, record.scope, record.expiresAt);
  }

  consumeAuthCode(codeHash: string): OAuthCodeRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT code_hash, client_id, redirect_uri, code_challenge, scope, expires_at
         FROM oauth_codes WHERE code_hash = ?`,
      )
      .get(codeHash) as SqlRow | undefined;
    if (!row) return undefined;
    this.db.prepare("DELETE FROM oauth_codes WHERE code_hash = ?").run(codeHash);
    return {
      codeHash: String(row.code_hash),
      clientId: String(row.client_id),
      redirectUri: String(row.redirect_uri),
      codeChallenge: String(row.code_challenge),
      scope: String(row.scope),
      expiresAt: Number(row.expires_at),
    };
  }

  saveAccessToken(record: OAuthAccessTokenRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO oauth_access_tokens (token_hash, client_id, scope, expires_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(record.tokenHash, record.clientId, record.scope, record.expiresAt);
  }

  findAccessToken(tokenHash: string): OAuthAccessTokenRecord | undefined {
    const row = this.db
      .prepare("SELECT token_hash, client_id, scope, expires_at FROM oauth_access_tokens WHERE token_hash = ?")
      .get(tokenHash) as SqlRow | undefined;
    if (!row) return undefined;
    return {
      tokenHash: String(row.token_hash),
      clientId: String(row.client_id),
      scope: String(row.scope),
      expiresAt: Number(row.expires_at),
    };
  }

  revokeAccessToken(tokenHash: string): void {
    this.db.prepare("DELETE FROM oauth_access_tokens WHERE token_hash = ?").run(tokenHash);
  }

  saveRefreshToken(record: OAuthRefreshTokenRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO oauth_refresh_tokens (token_hash, client_id, scope, expires_at, rotated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(record.tokenHash, record.clientId, record.scope, record.expiresAt, record.rotatedAt ?? null);
  }

  findRefreshToken(tokenHash: string): OAuthRefreshTokenRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT token_hash, client_id, scope, expires_at, rotated_at
         FROM oauth_refresh_tokens WHERE token_hash = ?`,
      )
      .get(tokenHash) as SqlRow | undefined;
    if (!row) return undefined;
    return {
      tokenHash: String(row.token_hash),
      clientId: String(row.client_id),
      scope: String(row.scope),
      expiresAt: Number(row.expires_at),
      rotatedAt: row.rotated_at === null ? null : Number(row.rotated_at),
    };
  }

  markRefreshTokenRotated(tokenHash: string, rotatedAt: number): void {
    this.db
      .prepare("UPDATE oauth_refresh_tokens SET rotated_at = COALESCE(rotated_at, ?) WHERE token_hash = ?")
      .run(rotatedAt, tokenHash);
  }

  revokeRefreshToken(tokenHash: string): void {
    this.db.prepare("DELETE FROM oauth_refresh_tokens WHERE token_hash = ?").run(tokenHash);
  }

  revokeTokensByClient(clientId: string): void {
    this.db.prepare("DELETE FROM oauth_codes WHERE client_id = ?").run(clientId);
    this.db.prepare("DELETE FROM oauth_access_tokens WHERE client_id = ?").run(clientId);
    this.db.prepare("DELETE FROM oauth_refresh_tokens WHERE client_id = ?").run(clientId);
  }

  recordActivity(entry: ActivityEntry): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO activity_log
         (id, timestamp, session_id, tool_name, upstream_server, upstream_tool, duration_ms, status, args_summary, result_preview)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.timestamp,
        entry.sessionId,
        entry.toolName,
        entry.upstreamServer,
        entry.upstreamTool,
        entry.durationMs,
        entry.status,
        entry.argsSummary,
        entry.resultPreview,
      );
    this.db
      .prepare(
        `DELETE FROM activity_log WHERE id NOT IN (
           SELECT id FROM activity_log ORDER BY timestamp DESC, rowid DESC LIMIT ?
         )`,
      )
      .run(this.maxActivityRows);
  }

  listActivity(limit = 100): ActivityEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, timestamp, session_id, tool_name, upstream_server, upstream_tool, duration_ms, status, args_summary, result_preview
         FROM activity_log ORDER BY timestamp DESC, rowid DESC LIMIT ?`,
      )
      .all(limit) as SqlRow[];
    return rows.map((row) => ({
      id: String(row.id),
      timestamp: Number(row.timestamp),
      sessionId: String(row.session_id),
      toolName: String(row.tool_name),
      upstreamServer: row.upstream_server === null ? null : String(row.upstream_server),
      upstreamTool: row.upstream_tool === null ? null : String(row.upstream_tool),
      durationMs: Number(row.duration_ms),
      status: row.status === "error" ? "error" : "ok",
      argsSummary: String(row.args_summary),
      resultPreview: String(row.result_preview),
    }));
  }

  close(): void {
    this.db.close();
  }

  private mapClient(row: SqlRow): OAuthClientRecord {
    return {
      clientId: String(row.client_id),
      clientName: String(row.client_name),
      redirectUris: JSON.parse(String(row.redirect_uris)) as string[],
      createdAt: Number(row.created_at),
    };
  }
}
