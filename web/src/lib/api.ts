export interface AuthStatus {
  authenticated: boolean;
  directLoopback: boolean;
}

export interface RunningTask {
  taskId: string;
  command: string;
  startedAt: number;
}

export interface DaemonStatus {
  pid: number;
  port: number;
  uptimeSec: number;
  localMcpUrl: string;
  publicMcpUrl: string;
  activeSessions: number;
  upstreamCount: number;
  connectedUpstreams: number;
  runningTasks: RunningTask[];
}

export interface UpstreamServerItem {
  id: string;
  enabled: boolean;
  transport: "stdio" | "http";
  description: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
  url?: string;
  headers: Record<string, string>;
  timeoutMs: number;
  status: "idle" | "connected" | "offline" | "error";
  lastError?: string;
  toolCount: number | null;
}

export interface ServerTestResult {
  ok: boolean;
  status: string;
  tools: Array<{ name: string; description: string; inputSchema: unknown }>;
  error?: string;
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

export interface CommandGuardSettings {
  mode: "enforce" | "audit" | "off";
  stripSecretEnv: boolean;
  denyRules: string[];
  allowRules: string[];
}

export interface ContextSettings {
  injectInDescriptions: boolean;
  allowLegacyEditFallback: boolean;
  maxRulesChars: number;
  maxMcpChars: number;
  activeWorkFile: string;
  maxActiveWorkChars: number;
  recentActionsCount: number;
  readBudgetWindowMs: number;
  readBudgetSoftChars: number;
  readBudgetHardChars: number;
}

export interface MediaSettings {
  deliveryMode: "url" | "inline" | "both";
  maxWidth: number;
  jpegQuality: number;
  ttlMs: number;
  maxItems: number;
  maxTotalBytes: number;
}

export interface SettingsPayload {
  port: number;
  host: string;
  publicBaseUrl: string;
  defaultCwd: string;
  holdMs: number;
  maxOutputBytes: number;
  maxUpstreamOutputBytes: number;
  instructionsFile: string;
  skillDirs: string[];
  commandGuard: CommandGuardSettings;
  context: ContextSettings;
  media: MediaSettings;
  ownerTokenPresent: boolean;
}

export interface OAuthClientItem {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: number;
}

export class ApiUnauthorizedError extends Error {
  constructor() {
    super("Authentication required");
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    throw new ApiUnauthorizedError();
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export const api = {
  authStatus: () => requestJson<AuthStatus>("/api/auth/status"),
  login: (password: string) =>
    requestJson<{ ok: boolean }>("/api/auth/login", { method: "POST", body: JSON.stringify({ password }) }),
  logout: () => requestJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  status: () => requestJson<DaemonStatus>("/api/status"),
  killTask: (id: string) => requestJson<{ ok: boolean }>(`/api/tasks/${encodeURIComponent(id)}/kill`, { method: "POST" }),
  servers: () => requestJson<{ servers: UpstreamServerItem[] }>("/api/servers"),
  createServer: (id: string, server: Record<string, unknown>) =>
    requestJson<{ id: string }>("/api/servers", { method: "POST", body: JSON.stringify({ id, server }) }),
  updateServer: (id: string, server: Record<string, unknown>) =>
    requestJson<{ id: string }>(`/api/servers/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ server }) }),
  deleteServer: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/servers/${encodeURIComponent(id)}`, { method: "DELETE" }),
  testServer: (id: string) =>
    requestJson<ServerTestResult>(`/api/servers/${encodeURIComponent(id)}/test`, { method: "POST" }),
  activity: (limit = 100) => requestJson<{ items: ActivityEntry[] }>(`/api/activity?limit=${limit}`),
  settings: () => requestJson<SettingsPayload>("/api/settings"),
  saveSettings: (patch: Partial<SettingsPayload>) =>
    requestJson<SettingsPayload>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }),
  rotateOwnerToken: () => requestJson<{ ownerToken: string }>("/api/auth/rotate-owner-token", { method: "POST" }),
  oauthClients: () => requestJson<{ clients: OAuthClientItem[] }>("/api/oauth/clients"),
  revokeClient: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/oauth/clients/${encodeURIComponent(id)}`, { method: "DELETE" }),
};
