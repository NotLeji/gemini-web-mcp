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
import { sanitizeGeminiSchema } from "./schema-sanitizer.js";

const SESSION_ACTIVE_WINDOW_MS = 30 * 60 * 1000;

export const EXPOSED_TOOL_DEFINITIONS = [
  {
    name: "read_file",
    description: "Read UTF-8 text files (paginated up to 800 lines / 46080 bytes) or multimodal binary files (PNG, JPEG, GIF, WebP, PDF, MP3, WAV, MP4).",
    inputSchema: sanitizeGeminiSchema({
      type: "object",
      properties: {
        Path: { type: "string", description: "Absolute or relative file path to read." },
        StartLine: { type: "integer", description: "Optional 1-based start line." },
        EndLine: { type: "integer", description: "Optional 1-based inclusive end line." },
        ByteOffset: { type: "integer", description: "Optional UTF-8 byte offset for continuation." },
      },
      required: ["Path"],
    }),
  },
  {
    name: "write_file",
    description: "Create a new file, overwrite an existing file, or append to a file. Creates parent directories automatically.",
    inputSchema: sanitizeGeminiSchema({
      type: "object",
      properties: {
        Path: { type: "string", description: "File path to write." },
        Content: { type: "string", description: "UTF-8 file content." },
        Overwrite: { type: "boolean", description: "Set true to overwrite an existing file." },
        Append: { type: "boolean", description: "Set true to append to an existing file." },
      },
      required: ["Path", "Content"],
    }),
  },
  {
    name: "edit_file",
    description: "Replace exact text occurrences in a file while preserving LF/CRLF line endings.",
    inputSchema: sanitizeGeminiSchema({
      type: "object",
      properties: {
        Path: { type: "string", description: "File path to edit." },
        Target: { type: "string", description: "Exact text to replace." },
        Replacement: { type: "string", description: "Replacement text." },
      },
      required: ["Path", "Target", "Replacement"],
    }),
  },
  {
    name: "run_command",
    description: "Run a shell command in a PTY with 45s smart hold. Commands longer than holdMs return a TaskId.",
    inputSchema: sanitizeGeminiSchema({
      type: "object",
      properties: {
        CommandLine: { type: "string", description: "Shell command line to execute." },
        WaitMsBeforeAsync: { type: "integer", description: "Wait window for daemon commands in milliseconds." },
        IsDaemon: { type: "boolean", description: "Set true for long-running background processes." },
        Cwd: { type: "string", description: "Optional working directory override." },
      },
      required: ["CommandLine"],
    }),
  },
  {
    name: "manage_task",
    description: "List, check status, send stdin input, or kill background command tasks in the current session.",
    inputSchema: sanitizeGeminiSchema({
      type: "object",
      properties: {
        Action: { type: "string", enum: ["list", "status", "send_input", "kill"], description: "Task action." },
        TaskId: { type: "string", description: "TaskId returned by run_command." },
        Input: { type: "string", description: "Stdin text for send_input." },
      },
      required: ["Action"],
    }),
  },
  {
    name: "mcp",
    description: "Unified router for configured upstream MCP servers (list_servers, list_tools, call_tool).",
    inputSchema: sanitizeGeminiSchema({
      type: "object",
      properties: {
        Action: { type: "string", enum: ["list_servers", "list_tools", "call_tool"], description: "Router action." },
        Server: { type: "string", description: "Upstream server ID." },
        Tool: { type: "string", description: "Upstream tool name for call_tool." },
        ArgumentsJson: { type: "string", description: "JSON object string of arguments for call_tool." },
        Query: { type: "string", description: "Optional substring filter for list_tools." },
      },
      required: ["Action"],
    }),
  },
] as const;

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
