import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export const UpstreamServerSchema = z
  .object({
    enabled: z.boolean().default(true),
    transport: z.enum(["stdio", "http"]),
    description: z.string().optional(),
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    cwd: z.string().optional(),
    url: z.string().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    timeoutMs: z.number().int().positive().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.transport === "stdio" && (!val.command || !val.command.trim())) {
      ctx.addIssue({ code: "custom", path: ["command"], message: "stdio transport requires command" });
    }
    if (val.transport === "http") {
      if (!val.url || !val.url.trim()) {
        ctx.addIssue({ code: "custom", path: ["url"], message: "http transport requires url" });
      } else {
        try {
          new URL(val.url);
        } catch {
          ctx.addIssue({ code: "custom", path: ["url"], message: "http transport url must be a valid URL" });
        }
      }
    }
  });

export type UpstreamServerConfig = z.infer<typeof UpstreamServerSchema>;

export const CommandGuardConfigSchema = z.object({
  mode: z.enum(["enforce", "audit", "off"]).default("enforce"),
  stripSecretEnv: z.boolean().default(true),
  denyRules: z.array(z.string()).default([]),
  allowRules: z.array(z.string()).default([]),
});

export type CommandGuardConfig = z.infer<typeof CommandGuardConfigSchema>;

export const ContextConfigSchema = z.object({
  injectInDescriptions: z.boolean().default(true),
  allowLegacyEditFallback: z.boolean().default(false),
  maxRulesChars: z.number().int().min(500).max(12_000).default(3000),
  maxMcpChars: z.number().int().min(200).max(6_000).default(1500),
  activeWorkFile: z.string().default(join(homedir(), ".gemini-web-mcp", "active-work.md")),
  maxActiveWorkChars: z.number().int().min(200).max(6_000).default(1500),
  recentActionsCount: z.number().int().min(0).max(20).default(8),
  readBudgetWindowMs: z.number().int().min(10_000).max(600_000).default(120_000),
  readBudgetSoftChars: z.number().int().min(10_000).max(1_000_000).default(120_000),
  readBudgetHardChars: z.number().int().min(20_000).max(2_000_000).default(250_000),
});

export type ContextConfig = z.infer<typeof ContextConfigSchema>;

export const MediaDeliveryModeSchema = z.enum(["url", "inline", "both"]);
export type MediaDeliveryMode = z.infer<typeof MediaDeliveryModeSchema>;

export const MediaConfigSchema = z.object({
  deliveryMode: MediaDeliveryModeSchema.default("url"),
  maxWidth: z.number().int().min(128).max(4096).default(1280),
  jpegQuality: z.number().int().min(20).max(95).default(72),
  ttlMs: z.number().int().min(30_000).max(3_600_000).default(600_000),
  maxItems: z.number().int().min(4).max(512).default(64),
  maxTotalBytes: z.number().int().min(1_048_576).max(536_870_912).default(33_554_432),
});

export type MediaConfig = z.infer<typeof MediaConfigSchema>;

export const AppConfigSchema = z.object({
  port: z.number().int().min(1).max(65535).default(7676),
  host: z.string().min(1).default("127.0.0.1"),
  publicBaseUrl: z
    .string()
    .default("")
    .transform((value) => value.trim().replace(/\/+$/, "")),
  defaultCwd: z.string().min(1).default(homedir()),
  holdMs: z.number().int().min(1000).max(300_000).default(45_000),
  maxOutputBytes: z.number().int().min(1024).max(1_048_576).default(10_240),
  maxUpstreamOutputBytes: z.number().int().min(1024).max(4_194_304).default(65_536),
  instructionsFile: z.string().default(join(homedir(), ".gemini", "GEMINI.md")),
  skillDirs: z.array(z.string()).default([]),
  mcpServers: z.record(z.string(), UpstreamServerSchema).default({}),
  commandGuard: CommandGuardConfigSchema.default(() => CommandGuardConfigSchema.parse({})),
  context: ContextConfigSchema.default(() => ContextConfigSchema.parse({})),
  media: MediaConfigSchema.default(() => MediaConfigSchema.parse({})),
});

export type AppConfig = z.infer<typeof AppConfigSchema>;

export const AuthFileSchema = z.object({
  ownerToken: z.string().min(16),
});

export type AuthFile = z.infer<typeof AuthFileSchema>;
