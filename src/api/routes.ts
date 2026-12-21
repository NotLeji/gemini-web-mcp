import { Router } from "express";
import {
  CommandGuardConfigSchema,
  ContextConfigSchema,
  MediaConfigSchema,
  UpstreamServerSchema,
  type AppConfig,
} from "../config/schema.js";
import type { ConfigStore } from "../config/store.js";
import type { StateDb } from "../db/state-db.js";
import type { UpstreamManager } from "../aggregator/manager.js";
import type { McpHandlerController } from "../mcp/mcp-handler.js";
import type { OAuthService } from "../oauth/provider.js";
import type { CommandRunner } from "../tools/command-runner.js";
import {
  clearSessionCookieHeader,
  isDirectLoopback,
  isRequestAuthenticated,
  setSessionCookieHeader,
} from "./auth-middleware.js";

export interface ApiRouterDeps {
  configStore: ConfigStore;
  db: StateDb;
  oauth: OAuthService;
  commandRunner: CommandRunner;
  upstreamManager: UpstreamManager;
  mcpHandler: McpHandlerController;
  startedAt: number;
  getPort: () => number;
}

export function createApiRouter(deps: ApiRouterDeps): Router {
  const router = Router();

  router.get("/auth/status", (req, res) => {
    res.json({
      authenticated: isRequestAuthenticated(req, deps.configStore),
      directLoopback: isDirectLoopback(req),
    });
  });

  router.post("/auth/login", (req, res) => {
    const body = (req.body ?? {}) as { password?: unknown };
    const password = typeof body.password === "string" ? body.password : "";
    if (!deps.configStore.verifyOwnerToken(password)) {
      res.status(401).json({ error: "Invalid Owner Password" });
      return;
    }
    setSessionCookieHeader(req, res, deps.configStore.getOwnerToken());
    res.json({ ok: true });
  });

  router.post("/auth/logout", (_req, res) => {
    clearSessionCookieHeader(res);
    res.json({ ok: true });
  });

  router.get("/status", (_req, res) => {
    const cfg = deps.configStore.load();
    const port = deps.getPort();
    const upstreams = deps.upstreamManager.listServers({ includeDisabled: true });
    const runningTasks = deps.commandRunner.listAllRunningTasks().map((t) => ({
      taskId: t.taskId,
      command: t.command,
      startedAt: t.startedAt,
    }));
    res.json({
      pid: process.pid,
      port,
      uptimeSec: Math.floor((Date.now() - deps.startedAt) / 1000),
      localMcpUrl: `http://127.0.0.1:${port}/mcp`,
      publicMcpUrl: cfg.publicBaseUrl ? `${cfg.publicBaseUrl}/mcp` : "",
      activeSessions: deps.mcpHandler.getActiveSessionCount(),
      upstreamCount: upstreams.length,
      connectedUpstreams: upstreams.filter((u) => u.status === "connected").length,
      runningTasks,
    });
  });

  router.post("/tasks/:id/kill", (req, res) => {
    const ok = deps.commandRunner.killTaskById(String(req.params.id ?? ""));
    res.status(ok ? 200 : 404).json({ ok });
  });

  router.get("/servers", (_req, res) => {
    const cfg = deps.configStore.load();
    const statusMap = new Map(deps.upstreamManager.listServers({ includeDisabled: true }).map((s) => [s.id, s]));
    const servers = Object.entries(cfg.mcpServers).map(([id, serverCfg]) => {
      const live = statusMap.get(id);
      return {
        id,
        enabled: serverCfg.enabled,
        transport: serverCfg.transport,
        description: serverCfg.description ?? "",
        command: serverCfg.command,
        args: serverCfg.args ?? [],
        env: serverCfg.env ?? {},
        cwd: serverCfg.cwd,
        url: serverCfg.url,
        headers: serverCfg.headers ?? {},
        timeoutMs: serverCfg.timeoutMs ?? 45_000,
        status: live?.status ?? "idle",
        lastError: live?.lastError ?? undefined,
        toolCount: live?.toolCount ?? null,
      };
    });
    res.json({ servers });
  });

  router.post("/servers", async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const id = String(body.id ?? "").trim();
      if (!id) {
        res.status(400).json({ error: "Server id is required" });
        return;
      }
      const rawServer = body.server && typeof body.server === "object" ? body.server : body;
      const parsed = UpstreamServerSchema.parse(rawServer);
      const cfg = deps.configStore.load();
      const next = deps.configStore.save({
        ...cfg,
        mcpServers: { ...cfg.mcpServers, [id]: parsed },
      });
      await deps.upstreamManager.syncConfig(next.mcpServers);
      res.status(201).json({ id, server: parsed });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid server config" });
    }
  });

  router.put("/servers/:id", async (req, res) => {
    try {
      const id = String(req.params.id ?? "").trim();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawServer = body.server && typeof body.server === "object" ? body.server : body;
      const parsed = UpstreamServerSchema.parse(rawServer);
      const cfg = deps.configStore.load();
      const next = deps.configStore.save({
        ...cfg,
        mcpServers: { ...cfg.mcpServers, [id]: parsed },
      });
      await deps.upstreamManager.syncConfig(next.mcpServers);
      res.json({ id, server: parsed });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid server config" });
    }
  });

  router.delete("/servers/:id", async (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const cfg = deps.configStore.load();
    if (!(id in cfg.mcpServers)) {
      res.status(404).json({ error: `Server "${id}" not found` });
      return;
    }
    const rest = { ...cfg.mcpServers };
    delete rest[id];
    const next = deps.configStore.save({ ...cfg, mcpServers: rest });
    await deps.upstreamManager.syncConfig(next.mcpServers);
    res.json({ ok: true });
  });

  router.post("/servers/:id/test", async (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const result = await deps.upstreamManager.testServer(id);
    res.json(result);
  });

  router.get("/activity", (req, res) => {
    const limit = Math.max(1, Math.min(500, Number(req.query.limit ?? 100) || 100));
    res.json({ items: deps.db.listActivity(limit) });
  });

  router.get("/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    res.write(": connected\n\n");

    const unsubscribe = deps.mcpHandler.subscribeActivity((entry) => {
      res.write(`event: activity\ndata: ${JSON.stringify(entry)}\n\n`);
    });
    const heartbeat = setInterval(() => {
      res.write(": ping\n\n");
    }, 25_000);

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  });

  const toSettingsResponse = (cfg: AppConfig) => ({
    port: cfg.port,
    host: cfg.host,
    publicBaseUrl: cfg.publicBaseUrl,
    defaultCwd: cfg.defaultCwd,
    holdMs: cfg.holdMs,
    maxOutputBytes: cfg.maxOutputBytes,
    maxUpstreamOutputBytes: cfg.maxUpstreamOutputBytes,
    instructionsFile: cfg.instructionsFile,
    skillDirs: cfg.skillDirs,
    commandGuard: cfg.commandGuard,
    context: cfg.context,
    media: cfg.media,
    ownerTokenPresent: Boolean(deps.configStore.getOwnerToken()),
  });

  router.get("/settings", (_req, res) => {
    const cfg = deps.configStore.load();
    res.json(toSettingsResponse(cfg));
  });

  router.put("/settings", (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const current = deps.configStore.load();
      const nextCommandGuard =
        body.commandGuard && typeof body.commandGuard === "object"
          ? CommandGuardConfigSchema.parse({ ...current.commandGuard, ...body.commandGuard })
          : current.commandGuard;
      const nextContext =
        body.context && typeof body.context === "object"
          ? ContextConfigSchema.parse({ ...current.context, ...body.context })
          : current.context;
      const nextMedia =
        body.media && typeof body.media === "object"
          ? MediaConfigSchema.parse({ ...current.media, ...body.media })
          : current.media;
      const saved = deps.configStore.save({
        ...current,
        port: typeof body.port === "number" ? body.port : current.port,
        host: typeof body.host === "string" ? body.host : current.host,
        publicBaseUrl: typeof body.publicBaseUrl === "string" ? body.publicBaseUrl : current.publicBaseUrl,
        defaultCwd: typeof body.defaultCwd === "string" ? body.defaultCwd : current.defaultCwd,
        holdMs: typeof body.holdMs === "number" ? body.holdMs : current.holdMs,
        maxOutputBytes: typeof body.maxOutputBytes === "number" ? body.maxOutputBytes : current.maxOutputBytes,
        maxUpstreamOutputBytes:
          typeof body.maxUpstreamOutputBytes === "number"
            ? body.maxUpstreamOutputBytes
            : current.maxUpstreamOutputBytes,
        instructionsFile:
          typeof body.instructionsFile === "string" ? body.instructionsFile : current.instructionsFile,
        skillDirs: Array.isArray(body.skillDirs)
          ? body.skillDirs.filter((s): s is string => typeof s === "string")
          : current.skillDirs,
        commandGuard: nextCommandGuard,
        context: nextContext,
        media: nextMedia,
      });
      res.json(toSettingsResponse(saved));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid settings" });
    }
  });

  router.post("/auth/rotate-owner-token", (_req, res) => {
    const ownerToken = deps.configStore.rotateOwnerToken();
    res.json({ ownerToken });
  });

  router.get("/oauth/clients", (_req, res) => {
    res.json({ clients: deps.db.listClients() });
  });

  router.delete("/oauth/clients/:id", (req, res) => {
    deps.oauth.revokeClient(String(req.params.id ?? ""));
    res.json({ ok: true });
  });

  return router;
}
