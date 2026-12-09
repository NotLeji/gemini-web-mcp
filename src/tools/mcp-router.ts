import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UpstreamManager } from "../aggregator/manager.js";
import type { ToolResultBlock } from "./file-tools.js";

export interface McpRouterArgs {
  Action: "list_servers" | "list_tools" | "call_tool";
  Server?: string;
  Tool?: string;
  ArgumentsJson?: string;
  Query?: string;
}

function capTextBlock(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) {
    return text;
  }
  const spillDir = join(tmpdir(), "gwmcp-logs");
  mkdirSync(spillDir, { recursive: true });
  const spillPath = join(spillDir, `upstream-${randomBytes(4).toString("hex")}.txt`);
  writeFileSync(spillPath, text, "utf8");
  const preview = buf.subarray(0, maxBytes).toString("utf8");
  return `${preview}\n\n[Truncated ${buf.length - maxBytes} bytes. Full output saved to: ${spillPath}]`;
}

export async function executeMcpRouter(
  manager: UpstreamManager,
  args: McpRouterArgs,
  getMaxOutputBytes: () => number,
): Promise<ToolResultBlock[]> {
  try {
    if (args.Action === "list_servers") {
      const servers = manager.listServers();
      return [{ type: "text", text: JSON.stringify(servers, null, 2) }];
    }

    if (args.Action === "list_tools") {
      if (!args.Server) {
        return [{ type: "text", text: "Error: Server is required for Action=list_tools" }];
      }
      const tools = await manager.listTools(args.Server, args.Query);
      return [{ type: "text", text: capTextBlock(JSON.stringify(tools, null, 2), getMaxOutputBytes()) }];
    }

    if (args.Action === "call_tool") {
      if (!args.Server || !args.Tool) {
        return [{ type: "text", text: "Error: Server and Tool are required for Action=call_tool" }];
      }
      let parsedArgs: Record<string, unknown> = {};
      if (args.ArgumentsJson && args.ArgumentsJson.trim()) {
        try {
          const parsed: unknown = JSON.parse(args.ArgumentsJson);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return [{ type: "text", text: "Error: Invalid JSON object in ArgumentsJson" }];
          }
          parsedArgs = parsed as Record<string, unknown>;
        } catch (err) {
          return [
            {
              type: "text",
              text: `Error: Invalid JSON in ArgumentsJson: ${err instanceof Error ? err.message : String(err)}`,
            },
          ];
        }
      }
      const blocks = await manager.callTool(args.Server, args.Tool, parsedArgs);
      const maxBytes = getMaxOutputBytes();
      return blocks.map((block) =>
        block.type === "text" ? { type: "text", text: capTextBlock(block.text, maxBytes) } : block,
      );
    }

    return [{ type: "text", text: `Error: Unknown Action "${String(args.Action)}"` }];
  } catch (err) {
    return [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }];
  }
}
