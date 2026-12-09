import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { AppConfigSchema, AuthFileSchema, type AppConfig } from "./schema.js";

export interface StorePaths {
  baseDir: string;
  configFile: string;
  authFile: string;
  dbFile: string;
  pidFile: string;
  logFile: string;
}

function writeAtomic(filePath: string, content: string, mode?: number): void {
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmpPath, content, { encoding: "utf8", mode });
  if (mode !== undefined) {
    chmodSync(tmpPath, mode);
  }
  renameSync(tmpPath, filePath);
}

export class ConfigStore {
  readonly paths: StorePaths;

  constructor(baseDir = join(homedir(), ".gemini-web-mcp")) {
    this.paths = {
      baseDir,
      configFile: join(baseDir, "config.json"),
      authFile: join(baseDir, "auth.json"),
      dbFile: join(baseDir, "state.db"),
      pidFile: join(baseDir, "daemon.pid"),
      logFile: join(baseDir, "daemon.log"),
    };
  }

  private ensureDir(): void {
    mkdirSync(this.paths.baseDir, { recursive: true });
  }

  load(): AppConfig {
    this.ensureDir();
    if (!existsSync(this.paths.configFile)) {
      return this.save(AppConfigSchema.parse({}));
    }
    const raw: unknown = JSON.parse(readFileSync(this.paths.configFile, "utf8"));
    return AppConfigSchema.parse(raw);
  }

  save(next: AppConfig): AppConfig {
    this.ensureDir();
    const parsed = AppConfigSchema.parse(next);
    writeAtomic(this.paths.configFile, `${JSON.stringify(parsed, null, 2)}\n`);
    return parsed;
  }

  getOwnerToken(): string {
    this.ensureDir();
    if (existsSync(this.paths.authFile)) {
      const raw: unknown = JSON.parse(readFileSync(this.paths.authFile, "utf8"));
      return AuthFileSchema.parse(raw).ownerToken;
    }
    return this.rotateOwnerToken();
  }

  verifyOwnerToken(candidate: string): boolean {
    const expected = this.getOwnerToken();
    const a = Buffer.from(candidate, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) {
      return false;
    }
    return timingSafeEqual(a, b);
  }

  rotateOwnerToken(): string {
    this.ensureDir();
    const ownerToken = randomBytes(24).toString("base64url");
    writeAtomic(this.paths.authFile, `${JSON.stringify({ ownerToken }, null, 2)}\n`, 0o600);
    return ownerToken;
  }
}
