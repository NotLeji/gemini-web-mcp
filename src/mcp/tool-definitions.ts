import type { UpstreamManager } from "../aggregator/manager.js";
import type { AppConfig } from "../config/schema.js";
import type { ActivityEntry } from "../db/state-db.js";
import { discoverSkills, readSafeTextFile } from "./instructions.js";
import { sanitizeGeminiSchema } from "./schema-sanitizer.js";

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface ExposedToolDefinition {
  name: string;
  description: string;
  inputSchema: unknown;
  annotations: ToolAnnotations;
}

function capChars(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  const suffix = "\n...[truncated]";
  const keep = Math.max(0, maxChars - suffix.length);
  return `${text.slice(0, keep)}${suffix}`;
}

const EDITS_SCHEMA_PROPERTY = {
  type: "array",
  description: "Atomic line-anchored hashline edits applied bottom-up.",
  items: {
    type: "object",
    properties: {
      Op: {
        type: "string",
        enum: ["replace", "append", "prepend"],
        description: "Edit operation: replace (Pos or Pos..End; omit/empty Lines to delete), append (after Pos or EOF), prepend (before Pos or BOF).",
      },
      Pos: {
        type: "string",
        description: "Start/target LINE#HASH anchor from read_file (required for replace; optional for append=EOF / prepend=BOF).",
      },
      End: {
        type: "string",
        description: "Optional inclusive end LINE#HASH anchor for range replace.",
      },
      Lines: {
        type: "array",
        items: { type: "string" },
        description: "Replacement or inserted lines without LINE#HASH| prefixes. Omit or pass [] with Op=replace to delete.",
      },
    },
    required: ["Op"],
  },
};

const EDIT_FILE_DESCRIPTION_HASHLINE =
  "Apply atomic hashline edits using LINE#HASH anchors from read_file while preserving LF/CRLF endings. Supports replace (single line Pos or range Pos..End; omit/empty Lines to delete), append (after Pos or EOF), and prepend (before Pos or BOF).";

const EDIT_FILE_DESCRIPTION_WITH_FALLBACK =
  "Apply atomic hashline edits using LINE#HASH anchors from read_file (preferred, saves tokens). Legacy Target/Replacement fallback is enabled for exact text replacement (consumes more tokens).";

const EDIT_FILE_SCHEMA_HASHLINE = sanitizeGeminiSchema({
  type: "object",
  properties: {
    Path: { type: "string", description: "File path to edit." },
    Edits: EDITS_SCHEMA_PROPERTY,
  },
  required: ["Path", "Edits"],
});

const EDIT_FILE_SCHEMA_WITH_FALLBACK = sanitizeGeminiSchema({
  type: "object",
  properties: {
    Path: { type: "string", description: "File path to edit." },
    Edits: EDITS_SCHEMA_PROPERTY,
    Target: { type: "string", description: "Legacy fallback only (higher token cost): exact text to replace." },
    Replacement: { type: "string", description: "Legacy fallback only: replacement text for Target." },
  },
  required: ["Path"],
});

export const EXPOSED_TOOL_DEFINITIONS: readonly ExposedToolDefinition[] = [
  {
    name: "read_file",
    description:
      "Read UTF-8 text files formatted as LINE#HASH|content anchors for edit_file (paginated up to 800 lines / 46080 bytes) or binary media files (PNG, JPEG, GIF, WebP, PDF, MP3, WAV, MP4) returned as optimized inline image content and/or a short-TTL ephemeral URL.",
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
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "write_file",
    description:
      "Create a new file, overwrite an existing file, or append to a file. Creates parent directories automatically.",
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
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "edit_file",
    description: EDIT_FILE_DESCRIPTION_HASHLINE,
    inputSchema: EDIT_FILE_SCHEMA_HASHLINE,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "run_command",
    description:
      "Run a shell command in a PTY with 45s smart hold. Commands longer than holdMs return a TaskId. Wrap shell commands with `rtk <cmd>` for condensed output (use `rtk proxy <cmd>` only if output is unusable).",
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
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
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
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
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
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
  {
    name: "inspect_image",
    description:
      "Inspect a local image file from the user's machine so you can see its pixels in Gemini Web. Returns an optimized ephemeral /media/<token>.<ext> URL plus the exact sandbox download command. REQUIRED workflow after calling inspect_image (or any tool returning a /media/ image URL such as glovebox_screenshot): 1) Run the returned curl command in your sandbox execute_bash to save the image to /tmp/gwmcp-img.<ext>. 2) Open /tmp/gwmcp-img.<ext> with your sandbox view_file tool to inspect the pixels visually. Never guess image contents from metadata alone.",
    inputSchema: sanitizeGeminiSchema({
      type: "object",
      properties: {
        Path: {
          type: "string",
          description: "Absolute or relative path to a local image file (PNG, JPEG, GIF, WebP) on the user's machine.",
        },
      },
      required: ["Path"],
    }),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

function buildReadFileSuffix(config: AppConfig): string {
  const parts: string[] = [];

  const rulesText = readSafeTextFile(config.instructionsFile);
  const skills = discoverSkills(config.skillDirs);
  const rulesBlock = rulesText ? `[Rules]\n${rulesText}` : "";
  const skillsBlock =
    skills.length > 0
      ? `[Skills - read SKILL.md on demand]\n${skills.map((s) => `- ${s.name}: ${s.path}`).join("\n")}`
      : "";

  if (rulesBlock && skillsBlock) {
    const budget = config.context.maxRulesChars;
    const skillBudget = Math.min(skillsBlock.length, Math.max(240, Math.floor(budget * 0.45)));
    const rulesBudget = Math.max(200, budget - skillBudget - 2);
    parts.push(`${capChars(rulesBlock, rulesBudget)}\n\n${capChars(skillsBlock, skillBudget)}`);
  } else if (rulesBlock) {
    parts.push(capChars(rulesBlock, config.context.maxRulesChars));
  } else if (skillsBlock) {
    parts.push(capChars(skillsBlock, config.context.maxRulesChars));
  }

  const activeWork = readSafeTextFile(config.context.activeWorkFile);
  if (activeWork) {
    parts.push(
      `[Active Work: ${config.context.activeWorkFile}]\n${capChars(activeWork, config.context.maxActiveWorkChars)}`,
    );
  } else if (config.context.activeWorkFile.trim()) {
    parts.push(
      `[Active Work] Keep current goal, touched files, and next step in ${config.context.activeWorkFile} so it survives chat compaction.`,
    );
  }

  return parts.length > 0 ? `\n\n${parts.join("\n\n")}` : "";
}

function buildMcpSuffix(config: AppConfig, manager: UpstreamManager): string {
  const servers = manager.listServers();
  const header =
    "Protocol: 1) Action=\"list_tools\" with Server and Query 2) read returned schema 3) Action=\"call_tool\".";
  if (servers.length === 0) {
    return `\n\n${header}`;
  }
  const serverLines = servers.map(
    (s) => `- ${s.id}${s.description ? `: ${s.description.replace(/\s+/g, " ").trim()}` : ""}`,
  );
  const block = `${header}\n[Upstream Servers]\n${serverLines.join("\n")}`;
  return `\n\n${capChars(block, config.context.maxMcpChars)}`;
}

export function formatRecentActions(recentActivity: ActivityEntry[], limit: number): string {
  if (limit <= 0 || recentActivity.length === 0) {
    return "";
  }
  const items = recentActivity.slice(0, limit).map((entry) => {
    const compactArgs = entry.argsSummary.replace(/\s+/g, " ").slice(0, 90);
    const label = entry.upstreamServer
      ? `${entry.toolName}(${entry.upstreamServer}/${entry.upstreamTool ?? ""})`
      : entry.toolName;
    return `- ${label} ${compactArgs} [${entry.status}]`;
  });
  return `\n\n[Recent Actions]\n${items.join("\n")}`;
}

export function buildExposedToolDefinitions(
  config: AppConfig,
  manager: UpstreamManager,
): ExposedToolDefinition[] {
  return EXPOSED_TOOL_DEFINITIONS.map((tool) => {
    if (tool.name === "edit_file" && config.context.allowLegacyEditFallback) {
      return {
        ...tool,
        description: EDIT_FILE_DESCRIPTION_WITH_FALLBACK,
        inputSchema: EDIT_FILE_SCHEMA_WITH_FALLBACK,
      };
    }
    if (!config.context.injectInDescriptions) {
      return { ...tool };
    }
    if (tool.name === "read_file") {
      return { ...tool, description: `${tool.description}${buildReadFileSuffix(config)}` };
    }
    if (tool.name === "mcp") {
      return { ...tool, description: `${tool.description}${buildMcpSuffix(config, manager)}` };
    }
    return { ...tool };
  });
}
