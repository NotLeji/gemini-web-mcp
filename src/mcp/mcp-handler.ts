import { randomUUID } from "node:crypto";
import { Router } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { UpstreamManager } from "../aggregator/manager.js";
import type { ConfigStore } from "../config/store.js";
import type { ActivityEntry, StateDb } from "../db/state-db.js";
import type { CommandRunner } from "../tools/command-runner.js";
import { editFileTool, readFileTool, writeFileTool, type ToolResultBlock } from "../tools/file-tools.js";
import { executeMcpRouterWithStatus, type McpRouterArgs } from "../tools/mcp-router.js";
import { buildInstructions } from "./instructions.js";
import { EXPOSED_TOOL_DEFINITIONS } from "./tool-definitions.js";

export { EXPOSED_TOOL_DEFINITIONS };

const SESSION_ACTIVE_WINDOW_MS = 30 * 60 * 1000;

export interface McpHandlerDeps {
  configStore: ConfigStore;
  db: StateDb;
  commandRunner: CommandRunner;
  upstreamManager: UpstreamManager;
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

export function createMcpHandler(deps: McpHandlerDeps): McpHandlerController {
  const router = Router();
  const sessions = new Map<string, number>();
  const listeners = new Set<(entry: ActivityEntry) => void>();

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
          blocks: await editFileTool({
            Path: String(rawArgs.Path ?? ""),
            Target: String(rawArgs.Target ?? ""),
            Replacement: String(rawArgs.Replacement ?? ""),
          }),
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
        const text = await deps.commandRunner.manageTask(sessionId, {
          Action: String(rawArgs.Action ?? "list") as "list" | "status" | "send_input" | "kill",
          TaskId: typeof rawArgs.TaskId === "string" ? rawArgs.TaskId : undefined,
          Input: typeof rawArgs.Input === "string" ? rawArgs.Input : undefined,
        });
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
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  };

  router.post("/", async (req, res) => {
    pruneSessions();
    const incomingId = req.header("mcp-session-id")?.trim();
    const sessionId = incomingId && incomingId.length > 0 ? incomingId : randomUUID();
    sessions.set(sessionId, Date.now());
    res.setHeader("Mcp-Session-Id", sessionId);

    const config = deps.configStore.load();
    const server = new Server(
      { name: "gemini-web-mcp", version: "0.1.0" },
      {
        capabilities: { tools: {} },
        instructions: buildInstructions(config, deps.upstreamManager),
      },
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: EXPOSED_TOOL_DEFINITIONS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema as { type: "object"; properties?: Record<string, object>; required?: string[] },
      })),
    }));

    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const startedAt = Date.now();
      const toolName = request.params.name;
      const args = (request.params.arguments ?? {}) as Record<string, unknown>;
      const upstreamServer = toolName === "mcp" && typeof args.Server === "string" ? args.Server : null;
      const upstreamTool = toolName === "mcp" && typeof args.Tool === "string" ? args.Tool : null;

      try {
        const { blocks, isError } = await dispatchTool(sessionId, toolName, args);
        emitActivity({
          id: randomUUID(),
          timestamp: Date.now(),
          sessionId,
          toolName,
          upstreamServer,
          upstreamTool,
          durationMs: Date.now() - startedAt,
          status: isError ? "error" : "ok",
          argsSummary: summarizeText(JSON.stringify(args)),
          resultPreview: previewBlocks(blocks),
        });
        return isError ? { content: blocks, isError: true } : { content: blocks };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        emitActivity({
          id: randomUUID(),
          timestamp: Date.now(),
          sessionId,
          toolName,
          upstreamServer,
          upstreamTool,
          durationMs: Date.now() - startedAt,
          status: "error",
          argsSummary: summarizeText(JSON.stringify(args)),
          resultPreview: summarizeText(message, 280),
        });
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

  router.get("/", (_req, res) => {
    res.status(405).json({ error: "Method Not Allowed. Use POST /mcp." });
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
