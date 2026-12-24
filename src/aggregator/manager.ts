import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { UpstreamServerConfig } from "../config/schema.js";
import { sanitizeGeminiSchema } from "../mcp/schema-sanitizer.js";
import type { ToolResultBlock } from "../tools/file-tools.js";

export type UpstreamConnectionStatus = "idle" | "connected" | "offline" | "error";

export interface UpstreamServerSummary {
  id: string;
  enabled: boolean;
  transport: "stdio" | "http";
  description: string;
  status: UpstreamConnectionStatus;
  lastError: string | null;
  toolCount: number | null;
}

export interface SanitizedToolInfo {
  name: string;
  description: string;
  inputSchema: unknown;
}

interface ManagedUpstream {
  id: string;
  config: UpstreamServerConfig;
  configHash: string;
  client: Client | null;
  status: UpstreamConnectionStatus;
  lastError: string | null;
  toolCount: number | null;
  connecting: Promise<Client> | null;
}

const DEFAULT_TIMEOUT_MS = 45_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function mapContentBlocks(rawContent: unknown): ToolResultBlock[] {
  if (!Array.isArray(rawContent)) {
    return [{ type: "text", text: JSON.stringify(rawContent ?? "") }];
  }
  const blocks: ToolResultBlock[] = [];
  for (const item of rawContent) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec.type === "text" && typeof rec.text === "string") {
      blocks.push({ type: "text", text: rec.text });
    } else if (rec.type === "image" && typeof rec.data === "string" && typeof rec.mimeType === "string") {
      blocks.push({ type: "image", data: rec.data, mimeType: rec.mimeType });
    } else if (rec.type === "resource" && rec.resource && typeof rec.resource === "object") {
      const r = rec.resource as Record<string, unknown>;
      if (typeof r.uri === "string" && typeof r.blob === "string") {
        blocks.push({
          type: "resource",
          resource: { uri: r.uri, mimeType: typeof r.mimeType === "string" ? r.mimeType : "application/octet-stream", blob: r.blob },
        });
      } else if (typeof r.text === "string") {
        blocks.push({ type: "text", text: r.text });
      }
    } else {
      blocks.push({ type: "text", text: JSON.stringify(rec) });
    }
  }
  return blocks.length > 0 ? blocks : [{ type: "text", text: "(empty result)" }];
}

export class UpstreamManager {
  private readonly servers = new Map<string, ManagedUpstream>();

  constructor(initialServers: Record<string, UpstreamServerConfig> = {}) {
    for (const [id, config] of Object.entries(initialServers)) {
      this.servers.set(id, {
        id,
        config,
        configHash: JSON.stringify(config),
        client: null,
        status: "idle",
        lastError: null,
        toolCount: null,
        connecting: null,
      });
    }
  }

  async syncConfig(nextServers: Record<string, UpstreamServerConfig>): Promise<void> {
    const closePromises: Promise<void>[] = [];
    for (const [id, entry] of this.servers) {
      const next = nextServers[id];
      const nextHash = next ? JSON.stringify(next) : null;
      if (!next || !next.enabled || nextHash !== entry.configHash) {
        closePromises.push(this.disconnectEntry(entry));
      }
      if (!next) {
        this.servers.delete(id);
      }
    }
    await Promise.allSettled(closePromises);

    for (const [id, config] of Object.entries(nextServers)) {
      const existing = this.servers.get(id);
      const hash = JSON.stringify(config);
      if (!existing || existing.configHash !== hash) {
        this.servers.set(id, {
          id,
          config,
          configHash: hash,
          client: null,
          status: "idle",
          lastError: null,
          toolCount: null,
          connecting: null,
        });
      }
    }
  }

  listServers(options?: { includeDisabled?: boolean }): UpstreamServerSummary[] {
    const includeDisabled = options?.includeDisabled ?? false;
    return [...this.servers.values()]
      .filter((entry) => includeDisabled || entry.config.enabled)
      .map((entry) => ({
        id: entry.id,
        enabled: entry.config.enabled,
        transport: entry.config.transport,
        description: entry.config.description ?? "",
        status: entry.status,
        lastError: entry.lastError,
        toolCount: entry.toolCount,
      }));
  }

  async listTools(serverId: string, query?: string): Promise<SanitizedToolInfo[]> {
    const entry = this.requireEnabledEntry(serverId);
    const timeoutMs = entry.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const client = await this.ensureConnected(entry, timeoutMs);
    try {
      const result = await withTimeout(client.listTools(), timeoutMs, `listTools(${serverId})`);
      const sanitized: SanitizedToolInfo[] = result.tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        inputSchema: sanitizeGeminiSchema(tool.inputSchema),
      }));
      entry.toolCount = sanitized.length;
      entry.status = "connected";
      entry.lastError = null;
      if (!query || !query.trim()) {
        return sanitized;
      }
      const needle = query.trim().toLowerCase();
      return sanitized.filter(
        (t) => t.name.toLowerCase().includes(needle) || t.description.toLowerCase().includes(needle),
      );
    } catch (err) {
      entry.status = "error";
      entry.lastError = err instanceof Error ? err.message : String(err);
      await this.disconnectEntry(entry);
      throw err;
    }
  }

  async callToolWithStatus(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<{ blocks: ToolResultBlock[]; isError: boolean }> {
    const entry = this.requireEnabledEntry(serverId);
    const timeoutMs = entry.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const client = await this.ensureConnected(entry, timeoutMs);
    try {
      const result = await withTimeout(
        client.callTool({ name: toolName, arguments: args }),
        timeoutMs,
        `callTool(${serverId}:${toolName})`,
      );
      entry.status = "connected";
      entry.lastError = null;
      return {
        blocks: mapContentBlocks(result.content),
        isError: Boolean(result.isError),
      };
    } catch (err) {
      entry.status = "error";
      entry.lastError = err instanceof Error ? err.message : String(err);
      await this.disconnectEntry(entry);
      throw err;
    }
  }

  async callTool(serverId: string, toolName: string, args: Record<string, unknown>): Promise<ToolResultBlock[]> {
    const res = await this.callToolWithStatus(serverId, toolName, args);
    return res.blocks;
  }

  async testServer(serverId: string): Promise<{
    ok: boolean;
    status: UpstreamConnectionStatus;
    tools: SanitizedToolInfo[];
    error?: string;
  }> {
    const entry = this.servers.get(serverId);
    if (!entry) {
      return { ok: false, status: "error", tools: [], error: `Unknown server: ${serverId}` };
    }
    try {
      const timeoutMs = entry.config.timeoutMs ?? 15_000;
      const client = await this.ensureConnected(entry, timeoutMs);
      const result = await withTimeout(client.listTools(), timeoutMs, `testServer(${serverId})`);
      const tools = result.tools.map((tool) => ({
        name: tool.name,
        description: tool.description ?? "",
        inputSchema: sanitizeGeminiSchema(tool.inputSchema),
      }));
      entry.toolCount = tools.length;
      entry.status = "connected";
      entry.lastError = null;
      return { ok: true, status: "connected", tools };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (entry.status !== "offline") {
        entry.status = "error";
        entry.lastError = message;
      }
      await this.disconnectEntry(entry);
      return { ok: false, status: entry.status, tools: [], error: message };
    }
  }

  async closeAll(): Promise<void> {
    const closing = Promise.allSettled([...this.servers.values()].map((entry) => this.disconnectEntry(entry)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        closing,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 2000);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private requireEnabledEntry(serverId: string): ManagedUpstream {
    const entry = this.servers.get(serverId);
    if (!entry) {
      throw new Error(`Unknown upstream server: ${serverId}`);
    }
    if (!entry.config.enabled) {
      throw new Error(`Upstream server "${serverId}" is disabled`);
    }
    return entry;
  }

  private async ensureConnected(entry: ManagedUpstream, timeoutMs: number): Promise<Client> {
    if (entry.client) {
      return entry.client;
    }
    if (entry.connecting) {
      return entry.connecting;
    }

    const connectTask = (async () => {
      const client = new Client({ name: "gemini-web-mcp", version: "0.1.0" });
      let stderrTail = "";
      let rejectTransportError: ((err: Error) => void) | null = null;
      const transportErrorPromise = new Promise<never>((_resolve, reject) => {
        rejectTransportError = reject;
      });
      // Prevent unhandled rejection if connect succeeds before transport error
      transportErrorPromise.catch(() => undefined);

      try {
        const transport = this.createTransport(entry.config);
        if (transport instanceof StdioClientTransport && transport.stderr) {
          transport.stderr.on("data", (chunk: Buffer | string) => {
            stderrTail += typeof chunk === "string" ? chunk : chunk.toString("utf8");
            if (stderrTail.length > 4096) {
              stderrTail = stderrTail.slice(-4096);
            }
          });
        }
        client.onerror = (err) => {
          rejectTransportError?.(err instanceof Error ? err : new Error(String(err)));
        };
        client.onclose = () => {
          if (entry.client === client) {
            entry.client = null;
            if (entry.status === "connected") {
              entry.status = "idle";
            }
          }
        };
        await withTimeout(
          Promise.race([client.connect(transport), transportErrorPromise]),
          timeoutMs,
          `connect(${entry.id})`,
        );
        // Guard against hot-reload replacing or removing this entry mid-connect
        if (this.servers.get(entry.id) !== entry) {
          try {
            await client.close();
          } catch {
            // Ignore close errors
          }
          throw new Error(`Upstream "${entry.id}" was reloaded during connection`);
        }
        entry.client = client;
        entry.status = "connected";
        entry.lastError = null;
        return client;
      } catch (err) {
        entry.status = "offline";
        const baseMsg = err instanceof Error ? err.message : String(err);
        entry.lastError = stderrTail.trim() ? `${baseMsg} (stderr: ${stderrTail.trim().slice(-200)})` : baseMsg;
        try {
          await client.close();
        } catch {
          // Ignore cleanup errors on failed connect
        }
        throw new Error(`Upstream "${entry.id}" is offline or failed to connect: ${entry.lastError}`);
      } finally {
        entry.connecting = null;
      }
    })();

    entry.connecting = connectTask;
    return connectTask;
  }

  private createTransport(config: UpstreamServerConfig): StdioClientTransport | StreamableHTTPClientTransport {
    if (config.transport === "stdio") {
      if (!config.command) {
        throw new Error("stdio upstream requires command");
      }
      const mergedEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === "string") mergedEnv[k] = v;
      }
      if (config.env) {
        Object.assign(mergedEnv, config.env);
      }
      return new StdioClientTransport({
        command: config.command,
        args: config.args ?? [],
        env: mergedEnv,
        cwd: config.cwd,
        stderr: "pipe",
      });
    }
    if (!config.url) {
      throw new Error("http upstream requires url");
    }
    return new StreamableHTTPClientTransport(new URL(config.url), {
      requestInit: config.headers ? { headers: config.headers } : undefined,
    });
  }

  private async disconnectEntry(entry: ManagedUpstream): Promise<void> {
    const client = entry.client;
    entry.client = null;
    if (client) {
      try {
        await client.close();
      } catch {
        // Ignore close errors
      }
    }
  }
}
