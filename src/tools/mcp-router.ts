import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UpstreamManager } from "../aggregator/manager.js";
import type { ToolResultBlock } from "./file-tools.js";
import { cutMiddleUtf8 } from "./truncate.js";

export interface McpRouterArgs {
  Action: "list_servers" | "list_tools" | "call_tool";
  Server?: string;
  Tool?: string;
  ArgumentsJson?: string;
  Query?: string;
}

function capTextBlock(text: string, maxBytes: number): string {
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes <= maxBytes) {
    return text;
  }
  const spillDir = join(tmpdir(), "gwmcp-logs");
  mkdirSync(spillDir, { recursive: true });
  const spillPath = join(spillDir, `upstream-${randomBytes(4).toString("hex")}.txt`);
  writeFileSync(spillPath, text, "utf8");
  return cutMiddleUtf8(
    text,
    maxBytes,
    `... [Truncated ${totalBytes - maxBytes} bytes. Full output saved to: ${spillPath}] ...`,
  );
}

export async function executeMcpRouterWithStatus(
  manager: UpstreamManager,
  args: McpRouterArgs,
  getMaxOutputBytes: () => number,
): Promise<{ blocks: ToolResultBlock[]; isError: boolean }> {
  try {
    if (args.Action === "list_servers") {
      const servers = manager.listServers();
      return { blocks: [{ type: "text", text: JSON.stringify(servers, null, 2) }], isError: false };
    }

    if (args.Action === "list_tools") {
      if (!args.Server) {
        return { blocks: [{ type: "text", text: "Error: Server is required for Action=list_tools" }], isError: true };
      }
      const tools = await manager.listTools(args.Server, args.Query);
      return {
        blocks: [{ type: "text", text: capTextBlock(JSON.stringify(tools, null, 2), getMaxOutputBytes()) }],
        isError: false,
      };
    }

    if (args.Action === "call_tool") {
      if (!args.Server || !args.Tool) {
        return {
          blocks: [{ type: "text", text: "Error: Server and Tool are required for Action=call_tool" }],
          isError: true,
        };
      }
      let parsedArgs: Record<string, unknown> = {};
      if (args.ArgumentsJson && args.ArgumentsJson.trim()) {
        try {
          const parsed: unknown = JSON.parse(args.ArgumentsJson);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { blocks: [{ type: "text", text: "Error: Invalid JSON object in ArgumentsJson" }], isError: true };
          }
          parsedArgs = parsed as Record<string, unknown>;
        } catch (err) {
          return {
            blocks: [
              {
                type: "text",
                text: `Error: Invalid JSON in ArgumentsJson: ${err instanceof Error ? err.message : String(err)}`,
              },
            ],
            isError: true,
          };
        }
      }
      const res = await manager.callToolWithStatus(args.Server, args.Tool, parsedArgs);
      const maxBytes = getMaxOutputBytes();
      return {
        blocks: res.blocks.map((block) =>
          block.type === "text" ? { type: "text", text: capTextBlock(block.text, maxBytes) } : block,
        ),
        isError: res.isError,
      };
    }

    return { blocks: [{ type: "text", text: `Error: Unknown Action "${String(args.Action)}"` }], isError: true };
  } catch (err) {
    return {
      blocks: [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
      isError: true,
    };
  }
}

export async function executeMcpRouter(
  manager: UpstreamManager,
  args: McpRouterArgs,
  getMaxOutputBytes: () => number,
): Promise<ToolResultBlock[]> {
  const res = await executeMcpRouterWithStatus(manager, args, getMaxOutputBytes);
  return res.blocks;
}
