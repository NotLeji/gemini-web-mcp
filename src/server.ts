import { existsSync } from "node:fs";
import type { Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import { UpstreamManager } from "./aggregator/manager.js";
import { createWebAuthMiddleware } from "./api/auth-middleware.js";
import { createApiRouter } from "./api/routes.js";
import { ConfigStore } from "./config/store.js";
import { StateDb } from "./db/state-db.js";
import { createMcpHandler } from "./mcp/mcp-handler.js";
import { createMediaRouter, MediaStore } from "./media/media-store.js";
import { OAuthService } from "./oauth/provider.js";
import { createOAuthRouter, resolvePublicBaseUrl } from "./oauth/routes.js";
import { CommandRunner } from "./tools/command-runner.js";

export interface CreateAppOptions {
  baseDir?: string;
  port?: number;
  webDistDir?: string;
}

export interface AppContext {
  app: Express;
  configStore: ConfigStore;
  db: StateDb;
  oauth: OAuthService;
  commandRunner: CommandRunner;
  upstreamManager: UpstreamManager;
  mediaStore: MediaStore;
  setPort: (port: number) => void;
  shutdown: () => Promise<void>;
}

const __dirname = dirname(fileURLToPath(import.meta.url));

function resolveDefaultWebDistDir(): string {
  const fromDist = resolve(__dirname, "web");
  if (existsSync(join(fromDist, "index.html"))) {
    return fromDist;
  }
  return resolve(__dirname, "..", "dist", "web");
}

export function createApp(options: CreateAppOptions = {}): AppContext {
  const startedAt = Date.now();
  const configStore = new ConfigStore(options.baseDir);
  const initialConfig = configStore.load();
  configStore.getOwnerToken();

  const db = new StateDb(configStore.paths.dbFile);
  const oauth = new OAuthService(db, configStore);
  const commandRunner = new CommandRunner(() => {
    const cfg = configStore.load();
    return {
      defaultCwd: cfg.defaultCwd,
      holdMs: cfg.holdMs,
      maxOutputBytes: cfg.maxOutputBytes,
      stripSecretEnv: cfg.commandGuard.stripSecretEnv,
    };
  });
  const upstreamManager = new UpstreamManager(initialConfig.mcpServers);
  const mediaStore = new MediaStore(initialConfig.media);
  const mcpHandler = createMcpHandler({ configStore, db, commandRunner, upstreamManager, mediaStore });

  let activePort = options.port ?? initialConfig.port;

  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: false }));

  app.use(createOAuthRouter(oauth, configStore));
  app.use("/media", createMediaRouter(mediaStore));

  // Bearer-protected /mcp endpoint with RFC 9728 WWW-Authenticate header
  app.use("/mcp", (req, res, next) => {
    const startedAt = Date.now();
    const rpcMethod =
      req.body && typeof req.body === "object" && "method" in req.body
        ? String((req.body as { method?: unknown }).method ?? "-")
        : "-";
    res.on("finish", () => {
      console.log(`[mcp] ${req.method} ${rpcMethod} ${res.statusCode} ${Date.now() - startedAt}ms`);
    });
    const authHeader = req.header("authorization") ?? "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = match?.[1]?.trim() ?? "";
    if (!token || !oauth.verifyAccessToken(token)) {
      const baseUrl = resolvePublicBaseUrl(req, configStore);
      res.setHeader(
        "WWW-Authenticate",
        `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
      );
      res.status(401).json({ error: "unauthorized", error_description: "Valid Bearer access token required" });
      return;
    }
    next();
  }, mcpHandler.router);

  // Local loopback bypass vs remote Owner Password cookie auth for /api/*
  app.use(
    "/api",
    createWebAuthMiddleware(configStore),
    createApiRouter({
      configStore,
      db,
      oauth,
      commandRunner,
      upstreamManager,
      mcpHandler,
      startedAt,
      getPort: () => activePort,
    }),
  );

  app.get("/", (_req, res) => {
    res.redirect(302, "/web/");
  });

  const webDistDir = options.webDistDir ?? resolveDefaultWebDistDir();
  app.use("/web", express.static(webDistDir));
  app.get("/web/{*splat}", (_req, res) => {
    const indexPath = join(webDistDir, "index.html");
    if (existsSync(indexPath)) {
      res.sendFile(indexPath);
      return;
    }
    res.status(404).type("text/plain").send("Web UI bundle not built yet. Run pnpm build.");
  });

  let closed = false;
  const shutdown = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await commandRunner.shutdownAll();
    await upstreamManager.closeAll();
    mediaStore.clear();
    db.close();
  };

  return {
    app,
    configStore,
    db,
    oauth,
    commandRunner,
    upstreamManager,
    mediaStore,
    setPort: (port: number) => {
      activePort = port;
    },
    shutdown,
  };
}

export async function startServer(options: CreateAppOptions = {}): Promise<{
  server: HttpServer;
  port: number;
  ctx: AppContext;
}> {
  const ctx = createApp(options);
  const cfg = ctx.configStore.load();
  const host = cfg.host || "127.0.0.1";
  const listenPort = options.port ?? cfg.port;

  const server = await new Promise<HttpServer>((resolveServer, rejectServer) => {
    const srv = ctx.app.listen(listenPort, host, () => resolveServer(srv));
    srv.on("error", rejectServer);
  });
  // Keep sockets alive longer than reverse-proxy pools (Tailscale Funnel / Cloudflare)
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  const boundPort = (server.address() as AddressInfo).port;
  ctx.setPort(boundPort);

  const handleSignal = () => {
    server.closeAllConnections();
    server.close(() => {
      void ctx.shutdown().finally(() => process.exit(0));
    });
  };
  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);

  console.log(`gwmcp listening on http://${host}:${boundPort}`);
  return { server, port: boundPort, ctx };
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  const portIdx = process.argv.indexOf("--port");
  const parsedPort = portIdx >= 0 ? Number(process.argv[portIdx + 1]) : undefined;
  const port = parsedPort && Number.isFinite(parsedPort) ? parsedPort : undefined;
  void startServer({ port });
}
