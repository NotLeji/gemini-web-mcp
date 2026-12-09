import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConfigStore } from "../config/store.js";

export interface PidRecord {
  pid: number;
  port: number;
  startedAt: number;
}

export function readPidRecord(pidFile: string): PidRecord | null {
  if (!existsSync(pidFile)) return null;
  try {
    const raw = JSON.parse(readFileSync(pidFile, "utf8")) as Partial<PidRecord>;
    if (typeof raw.pid === "number" && typeof raw.port === "number") {
      return { pid: raw.pid, port: raw.port, startedAt: typeof raw.startedAt === "number" ? raw.startedAt : 0 };
    }
    return null;
  } catch {
    return null;
  }
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

export function cleanStalePid(pidFile: string): boolean {
  if (!existsSync(pidFile)) return false;
  const rec = readPidRecord(pidFile);
  if (rec && isPidAlive(rec.pid)) {
    return false;
  }
  try {
    unlinkSync(pidFile);
  } catch {
    // Ignore race if already removed
  }
  return true;
}

export function isPortOpen(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(300, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function probeDaemonPid(port: number, host = "127.0.0.1"): Promise<number | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 500);
    const res = await fetch(`http://${host}:${port}/api/status`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { pid?: unknown };
    return typeof data.pid === "number" ? data.pid : null;
  } catch {
    return null;
  }
}

export async function waitPortReady(port: number, timeoutMs = 15_000, host = "127.0.0.1"): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPortOpen(port, host)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

export async function getDaemonStatus(store: ConfigStore): Promise<{
  running: boolean;
  pid: number | null;
  port: number;
  startedAt: number | null;
}> {
  const cfg = store.load();
  cleanStalePid(store.paths.pidFile);
  const rec = readPidRecord(store.paths.pidFile);
  if (rec && isPidAlive(rec.pid)) {
    const listening = await isPortOpen(rec.port, cfg.host || "127.0.0.1");
    return { running: listening, pid: rec.pid, port: rec.port, startedAt: rec.startedAt };
  }
  return { running: false, pid: null, port: cfg.port, startedAt: null };
}

export async function startDaemon(
  store: ConfigStore,
  options?: { port?: number },
): Promise<{ pid: number; port: number; alreadyRunning: boolean }> {
  const cfg = store.load();
  store.getOwnerToken();
  const host = cfg.host || "127.0.0.1";
  const targetPort = options?.port ?? cfg.port;

  cleanStalePid(store.paths.pidFile);
  const existing = readPidRecord(store.paths.pidFile);
  if (existing && isPidAlive(existing.pid) && (await isPortOpen(existing.port, host))) {
    return { pid: existing.pid, port: existing.port, alreadyRunning: true };
  }

  mkdirSync(store.paths.baseDir, { recursive: true });
  const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
  const silencerPath = join(packageRoot, "bin", "silence-sqlite-warning.js");
  const serverEntry = join(packageRoot, "dist", "server.js");
  if (!existsSync(serverEntry)) {
    throw new Error(`Server build not found at ${serverEntry}. Run pnpm build first.`);
  }

  const logFd = openSync(store.paths.logFile, "a");
  const child = spawn(
    process.execPath,
    ["--import", silencerPath, serverEntry, "--port", String(targetPort)],
    {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: process.env,
    },
  );
  child.unref();
  closeSync(logFd);

  if (!child.pid) {
    throw new Error("Failed to spawn gwmcp daemon process");
  }

  const record: PidRecord = { pid: child.pid, port: targetPort, startedAt: Date.now() };
  writeFileSync(store.paths.pidFile, `${JSON.stringify(record, null, 2)}\n`, "utf8");

  const deadline = Date.now() + 15_000;
  let verified = false;
  while (Date.now() < deadline) {
    if (!isPidAlive(child.pid)) {
      break;
    }
    const respondingPid = await probeDaemonPid(targetPort, host);
    if (respondingPid === child.pid) {
      verified = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  if (!verified) {
    try {
      unlinkSync(store.paths.pidFile);
    } catch {
      // Ignore cleanup error
    }
    throw new Error(
      `Daemon (PID ${child.pid}) failed to start on ${host}:${targetPort} (port may be in use). Check ${store.paths.logFile}`,
    );
  }
  return { pid: child.pid, port: targetPort, alreadyRunning: false };
}

export async function stopDaemon(store: ConfigStore): Promise<{ stopped: boolean; pid: number | null }> {
  const rec = readPidRecord(store.paths.pidFile);
  if (!rec) {
    return { stopped: false, pid: null };
  }
  if (!isPidAlive(rec.pid)) {
    cleanStalePid(store.paths.pidFile);
    return { stopped: false, pid: rec.pid };
  }
  const host = store.load().host || "127.0.0.1";
  const livePid = await probeDaemonPid(rec.port, host);
  if (livePid !== null && livePid !== rec.pid) {
    try {
      unlinkSync(store.paths.pidFile);
    } catch {
      // Ignore cleanup error
    }
    return { stopped: false, pid: rec.pid };
  }
  try {
    process.kill(rec.pid, "SIGTERM");
  } catch {
    // Ignore ESRCH
  }
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && isPidAlive(rec.pid)) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (isPidAlive(rec.pid)) {
    try {
      process.kill(rec.pid, "SIGKILL");
    } catch {
      // Ignore ESRCH
    }
  }
  try {
    unlinkSync(store.paths.pidFile);
  } catch {
    // Ignore if already deleted
  }
  return { stopped: true, pid: rec.pid };
}

export function readRecentLogs(logFile: string, lineCount = 40): string {
  if (!existsSync(logFile)) {
    return "(no logs yet)";
  }
  const lines = readFileSync(logFile, "utf8").split(/\r?\n/);
  return lines.slice(-lineCount).join("\n").trim() || "(empty log)";
}
