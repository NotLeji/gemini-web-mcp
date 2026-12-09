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
});

export type AppConfig = z.infer<typeof AppConfigSchema>;

export const AuthFileSchema = z.object({
  ownerToken: z.string().min(16),
});

export type AuthFile = z.infer<typeof AuthFileSchema>;
