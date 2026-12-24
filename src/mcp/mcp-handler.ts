import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { Router } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { UpstreamManager } from "../aggregator/manager.js";
import type { AppConfig } from "../config/schema.js";
import type { ConfigStore } from "../config/store.js";
import type { ActivityEntry, StateDb } from "../db/state-db.js";
import { materializeMediaBlocks, MediaStore } from "../media/media-store.js";
import { resolvePublicBaseUrl } from "../oauth/routes.js";
import { classifyCommand } from "../security/guard/classify.js";
import type { CommandRunner } from "../tools/command-runner.js";
import { editFileTool, readFileTool, writeFileTool, type ToolResultBlock } from "../tools/file-tools.js";
import { parseHashlineEdits } from "../tools/hashline.js";
import { executeMcpRouterWithStatus, type McpRouterArgs } from "../tools/mcp-router.js";
import { cutMiddleUtf8 } from "../tools/truncate.js";
import { openSseStream } from "../sse.js";
import { buildInstructions } from "./instructions.js";
import { ReadBudget } from "./read-budget.js";
import { buildExposedToolDefinitions, EXPOSED_TOOL_DEFINITIONS, formatRecentActions } from "./tool-definitions.js";

export { EXPOSED_TOOL_DEFINITIONS };

const SESSION_ACTIVE_WINDOW_MS = 30 * 60 * 1000;

export interface McpHandlerDeps {
  configStore: ConfigStore;
  db: StateDb;
  commandRunner: CommandRunner;
  upstreamManager: UpstreamManager;
  mediaStore?: MediaStore;
  sseKeepAliveMs?: number;
}

export interface McpHandlerController {
  router: Router;
  getActiveSessionCount: () => number;
  subscribeActivity: (listener: (entry: ActivityEntry) => void) => () => void;
}

function summarizeText(value: string, maxLen = 240): string {
  return value.length <= maxLen ? value : `${value.slice(0, maxLen)}...`;
}

function previewBlocks(blocks: ToolResultBlock[]): string {
  const first = blocks[0];
  if (!first) return "(empty)";
  if (first.type === "text") return summarizeText(first.text, 280);
  if (first.type === "image") return `[image ${first.mimeType}]`;
  return `[resource ${first.resource.mimeType}]`;
}

function countTextChars(blocks: ToolResultBlock[]): number {
  let total = 0;
  for (const block of blocks) {
    if (block.type === "text") {
      total += block.text.length;
    }
  }
  return total;
}

function applyReadBudget(
  readBudget: ReadBudget,
  toolName: string,
  args: Record<string, unknown>,
  blocks: ToolResultBlock[],
  wasOverHardBefore: boolean,
  hardLimitChars: number,
): ToolResultBlock[] {
  let finalBlocks = blocks;
  let hardDowngraded = false;

  if (
    toolName === "read_file" &&
    wasOverHardBefore &&
    typeof args.StartLine !== "number" &&
    typeof args.EndLine !== "number"
  ) {
    finalBlocks = blocks.map((block) => {
      if (block.type !== "text" || block.text.length <= 2400) {
        return block;
      }
      hardDowngraded = true;
      const totalLines = block.text.split("\n").length;
      const preview = cutMiddleUtf8(
        block.text,
        1800,
        `... [Read budget hard limit reached (${readBudget.used()}/${hardLimitChars} chars, ~${totalLines} lines in chunk). Pass narrow StartLine/EndLine or answer now and continue next turn.] ...`,
      );
      return { type: "text", text: preview };
    });
  }

  readBudget.record(countTextChars(finalBlocks));

  if (!hardDowngraded && readBudget.overSoft()) {
    const note = readBudget.formatSoftWarning();
    const lastTextIdx = finalBlocks.findLastIndex((b) => b.type === "text");
    if (lastTextIdx >= 0) {
      const existing = finalBlocks[lastTextIdx]!;
      if (existing.type === "text") {
        return finalBlocks.map((b, idx) =>
          idx === lastTextIdx ? { type: "text", text: `${existing.text}\n\n${note}` } : b,
        );
      }
    }
    return [...finalBlocks, { type: "text", text: note }];
  }

  return finalBlocks;
}

export function createMcpHandler(deps: McpHandlerDeps): McpHandlerController {
  const router = Router();
  const sessions = new Map<string, number>();
  const listeners = new Set<(entry: ActivityEntry) => void>();
  const readBudget = new ReadBudget();
  const mediaStore = deps.mediaStore ?? new MediaStore(deps.configStore.load().media);

  const pruneSessions = (): void => {
    const cutoff = Date.now() - SESSION_ACTIVE_WINDOW_MS;
    for (const [id, lastSeen] of sessions) {
      if (lastSeen < cutoff) sessions.delete(id);
    }
  };

  const emitActivity = (entry: ActivityEntry): void => {
    deps.db.recordActivity(entry);
    for (const listener of listeners) {
      try {
        listener(entry);
      } catch {
        // Isolate subscriber failures
      }
    }
  };

  const dispatchTool = async (
    sessionId: string,
    name: string,
    rawArgs: Record<string, unknown>,
    latestConfig: AppConfig,
  ): Promise<{ blocks: ToolResultBlock[]; isError: boolean }> => {
    switch (name) {
      case "read_file":
        return {
          blocks: await readFileTool({
            Path: String(rawArgs.Path ?? ""),
            StartLine: typeof rawArgs.StartLine === "number" ? rawArgs.StartLine : undefined,
            EndLine: typeof rawArgs.EndLine === "number" ? rawArgs.EndLine : undefined,
            ByteOffset: typeof rawArgs.ByteOffset === "number" ? rawArgs.ByteOffset : undefined,
          }),
          isError: false,
        };
      case "write_file":
        return {
          blocks: await writeFileTool({
            Path: String(rawArgs.Path ?? ""),
            Content: String(rawArgs.Content ?? ""),
            Overwrite: typeof rawArgs.Overwrite === "boolean" ? rawArgs.Overwrite : undefined,
            Append: typeof rawArgs.Append === "boolean" ? rawArgs.Append : undefined,
          }),
          isError: false,
        };
      case "edit_file":
        return {
          blocks: await editFileTool(
            {
              Path: String(rawArgs.Path ?? ""),
              Edits: rawArgs.Edits !== undefined ? parseHashlineEdits(rawArgs.Edits) : undefined,
              Target: typeof rawArgs.Target === "string" ? rawArgs.Target : undefined,
              Replacement: typeof rawArgs.Replacement === "string" ? rawArgs.Replacement : undefined,
            },
            { allowLegacyFallback: latestConfig.context.allowLegacyEditFallback },
          ),
          isError: false,
        };
      case "run_command": {
        const text = await deps.commandRunner.runCommand(sessionId, {
          CommandLine: String(rawArgs.CommandLine ?? ""),
          WaitMsBeforeAsync: typeof rawArgs.WaitMsBeforeAsync === "number" ? rawArgs.WaitMsBeforeAsync : undefined,
          IsDaemon: typeof rawArgs.IsDaemon === "boolean" ? rawArgs.IsDaemon : undefined,
          Cwd: typeof rawArgs.Cwd === "string" ? rawArgs.Cwd : undefined,
        });
        return { blocks: [{ type: "text", text }], isError: false };
      }
      case "manage_task": {
        const action = String(rawArgs.Action ?? "list") as "list" | "status" | "send_input" | "kill";
        const text = await deps.commandRunner.manageTask(sessionId, {
          Action: action,
          TaskId: typeof rawArgs.TaskId === "string" ? rawArgs.TaskId : undefined,
          Input: typeof rawArgs.Input === "string" ? rawArgs.Input : undefined,
        });
        if (action === "list") {
          const limit = deps.configStore.load().context.recentActionsCount;
          const recentSuffix = limit > 0 ? formatRecentActions(deps.db.listActivity(limit), limit) : "";
          return { blocks: [{ type: "text", text: `${text}${recentSuffix}` }], isError: false };
        }
        return { blocks: [{ type: "text", text }], isError: false };
      }
      case "mcp":
        return executeMcpRouterWithStatus(
          deps.upstreamManager,
          {
            Action: String(rawArgs.Action ?? "") as McpRouterArgs["Action"],
            Server: typeof rawArgs.Server === "string" ? rawArgs.Server : undefined,
            Tool: typeof rawArgs.Tool === "string" ? rawArgs.Tool : undefined,
            ArgumentsJson: typeof rawArgs.ArgumentsJson === "string" ? rawArgs.ArgumentsJson : undefined,
            Query: typeof rawArgs.Query === "string" ? rawArgs.Query : undefined,
          },
          () => deps.configStore.load().maxUpstreamOutputBytes,
        );
      case "inspect_image": {
        const filePath = String(rawArgs.Path ?? "");
        const blocks = await readFileTool({ Path: filePath });
        if (!blocks.some((b) => b.type === "image")) {
          return {
            blocks: [
              {
                type: "text",
                text: `Error: "${filePath}" is not a supported image file (PNG, JPEG, GIF, WebP). Use read_file for text or non-image files.`,
              },
            ],
            isError: true,
          };
        }
        return { blocks, isError: false };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  };

  router.post("/", async (req, res) => {
    pruneSessions();
    const incomingId = req.header("mcp-session-id")?.trim();
    const sessionId = incomingId && incomingId.length > 0 ? incomingId : "stateless";
    sessions.set(sessionId, Date.now());

    const config = deps.configStore.load();
    const baseUrl = resolvePublicBaseUrl(req, deps.configStore);
    const rpcMethod =
      req.body && typeof req.body === "object" && "method" in req.body
        ? String((req.body as { method?: unknown }).method ?? "")
        : "";
    const server = new Server(
      { name: "gemini-web-mcp", version: "0.1.0" },
      {
        capabilities: { tools: {} },
        instructions: rpcMethod === "initialize" ? buildInstructions(config, deps.upstreamManager) : undefined,
      },
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const latestConfig = deps.configStore.load();
      const tools = buildExposedToolDefinitions(latestConfig, deps.upstreamManager);
      return {
        tools: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema as { type: "object"; properties?: Record<string, object>; required?: string[] },
          annotations: tool.annotations,
        })),
      };
    });

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const startedAt = Date.now();
      const toolName = request.params.name;
      const args = (request.params.arguments ?? {}) as Record<string, unknown>;
      const upstreamServer = toolName === "mcp" && typeof args.Server === "string" ? args.Server : null;
      const upstreamTool = toolName === "mcp" && typeof args.Tool === "string" ? args.Tool : null;
      const latestConfig = deps.configStore.load();
      readBudget.configure({
        windowMs: latestConfig.context.readBudgetWindowMs,
        softChars: latestConfig.context.readBudgetSoftChars,
        hardChars: latestConfig.context.readBudgetHardChars,
      });

      const logCall = (status: "ok" | "error", preview: string): void => {
        emitActivity({
          id: randomUUID(),
          timestamp: Date.now(),
          sessionId,
          toolName,
          upstreamServer,
          upstreamTool,
          durationMs: Date.now() - startedAt,
          status,
          argsSummary: summarizeText(JSON.stringify(args)),
          resultPreview: summarizeText(preview, 280),
        });
      };

      let auditPrefix = "";
      if (toolName === "run_command") {
        const verdict = classifyCommand(String(args.CommandLine ?? ""), latestConfig.commandGuard);
        if (!verdict.allowed) {
          const blockedText = `BLOCKED by command guard (${verdict.matchedRule ?? "policy"}): ${verdict.reason ?? "Command rejected."} If intentional, add an allow rule or adjust Command Guard in Patch Desk Settings.`;
          logCall("error", blockedText);
          return { content: [{ type: "text", text: blockedText }], isError: true };
        }
        if (verdict.audited) {
          auditPrefix = `[AUDIT ${verdict.matchedRule ?? "policy"}] `;
        }
      }

      try {
        const wasOverHardBefore = readBudget.overHard();
        const { blocks, isError } = await dispatchTool(sessionId, toolName, args, latestConfig);
        mediaStore.configure(latestConfig.media);
        const mediaLabel =
          toolName === "read_file" || toolName === "inspect_image"
            ? basename(String(args.Path ?? "")) || "file"
            : toolName === "mcp"
              ? [upstreamServer, upstreamTool].filter(Boolean).join("/") || "media"
              : toolName;
        const effectiveMedia =
          toolName === "inspect_image" ? { ...latestConfig.media, deliveryMode: "url" as const } : latestConfig.media;
        const materializedBlocks = await materializeMediaBlocks(
          blocks,
          mediaStore,
          baseUrl,
          effectiveMedia,
          mediaLabel,
        );
        const finalBlocks = applyReadBudget(
          readBudget,
          toolName,
          args,
          materializedBlocks,
          wasOverHardBefore,
          latestConfig.context.readBudgetHardChars,
        );
        logCall(isError ? "error" : "ok", `${auditPrefix}${previewBlocks(finalBlocks)}`);
        return isError ? { content: finalBlocks, isError: true } : { content: finalBlocks };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logCall("error", `${auditPrefix}${message}`);
        return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
      }
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  router.delete("/", (req, res) => {
    const incomingId = req.header("mcp-session-id")?.trim();
    if (incomingId) {
      sessions.delete(incomingId);
    }
    res.status(204).end();
  });

  router.get("/", (req, res) => {
    const incomingId = req.header("mcp-session-id")?.trim();
    if (incomingId) {
      sessions.set(incomingId, Date.now());
    }
    openSseStream(req, res, { keepAliveMs: deps.sseKeepAliveMs });
  });

  return {
    router,
    getActiveSessionCount: () => {
      pruneSessions();
      return sessions.size;
    },
    subscribeActivity: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
