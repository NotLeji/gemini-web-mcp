import { sanitizeGeminiSchema } from "./schema-sanitizer.js";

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
