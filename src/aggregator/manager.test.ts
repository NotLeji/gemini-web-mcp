import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sanitizeGeminiSchema } from "../mcp/schema-sanitizer.js";
import { UpstreamManager } from "./manager.js";
import { executeMcpRouter } from "../tools/mcp-router.js";

describe("sanitizeGeminiSchema, UpstreamManager & mcp router", () => {
  it("strips unsupported Gemini JSON Schema keywords and >32-bit ints", () => {
    const dirty = {
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      additionalProperties: false,
      $defs: { x: { type: "string" } },
      properties: {
        count: { type: "integer", maximum: 9007199254740991 },
        mode: { type: "string", const: "fast" },
      },
    };
    const clean = sanitizeGeminiSchema(dirty) as Record<string, unknown>;
    assert.equal("$schema" in clean, false);
    assert.equal("additionalProperties" in clean, false);
    assert.equal("$defs" in clean, false);
    const props = clean.properties as Record<string, Record<string, unknown>>;
    assert.equal("const" in props.mode, false);
    assert.equal(props.count.maximum, 2147483647);
  });

  it("isolates offline upstreams, validates ArgumentsJson, and hot-reloads stdio upstream", async () => {
    const mockStdioScript = [
      "import { Server } from '@modelcontextprotocol/sdk/server/index.js';",
      "import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';",
      "import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';",
      "const s = new Server({ name: 'mock', version: '1.0.0' }, { capabilities: { tools: {} } });",
      "s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'echo_msg', description: 'Echo', inputSchema: { type: 'object', additionalProperties: false, properties: { msg: { type: 'string' } } } }] }));",
      "s.setRequestHandler(CallToolRequestSchema, async (req) => ({ content: [{ type: 'text', text: 'ECHO:' + String(req.params.arguments?.msg ?? '') }] }));",
      "await s.connect(new StdioServerTransport());",
    ].join("\n");

    const manager = new UpstreamManager({
      offline_http: {
        enabled: true,
        transport: "http",
        description: "Unreachable test server",
        url: "http://127.0.0.1:59999/mcp",
        args: [],
        env: {},
        headers: {},
        timeoutMs: 1500,
      },
      mock_stdio: {
        enabled: true,
        transport: "stdio",
        description: "Mock stdio",
        command: process.execPath,
        args: ["--input-type=module", "-e", mockStdioScript],
        env: {},
        headers: {},
        timeoutMs: 5000,
      },
    });

    try {
      // Review Focus #2: offline upstream returns clean error
      const errBlocks = await executeMcpRouter(manager, { Action: "list_tools", Server: "offline_http" }, () => 65536);
      assert.match((errBlocks[0] as { text: string }).text, /offline|failed|connect/i);
      assert.equal(manager.listServers().find((s) => s.id === "offline_http")?.status, "offline");

      // Invalid ArgumentsJson returns clean error
      const badJson = await executeMcpRouter(manager, { Action: "call_tool", Server: "mock_stdio", Tool: "echo_msg", ArgumentsJson: "{bad" }, () => 65536);
      assert.match((badJson[0] as { text: string }).text, /invalid json/i);

      // Live stdio list_tools (sanitized) + call_tool
      const toolsBlocks = await executeMcpRouter(manager, { Action: "list_tools", Server: "mock_stdio", Query: "echo" }, () => 65536);
      const toolsText = (toolsBlocks[0] as { text: string }).text;
      assert.match(toolsText, /echo_msg/);
      assert.doesNotMatch(toolsText, /additionalProperties/);

      const callBlocks = await executeMcpRouter(manager, { Action: "call_tool", Server: "mock_stdio", Tool: "echo_msg", ArgumentsJson: JSON.stringify({ msg: "hi" }) }, () => 65536);
      assert.equal((callBlocks[0] as { text: string }).text, "ECHO:hi");

      // Hot reload disabling mock_stdio
      await manager.syncConfig({});
      assert.equal(manager.listServers().length, 0);
    } finally {
      await manager.closeAll();
    }
  });

  it("drains verbose stdio stderr, does not wedge on bad transport config, and surfaces upstream isError", async () => {
    const noisyStdioScript = [
      "import { Server } from '@modelcontextprotocol/sdk/server/index.js';",
      "import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';",
      "import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';",
      "process.stderr.write('x'.repeat(120000));",
      "const s = new Server({ name: 'noisy', version: '1.0.0' }, { capabilities: { tools: {} } });",
      "s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'fail_tool', description: 'Fail', inputSchema: { type: 'object', properties: {} } }] }));",
      "s.setRequestHandler(CallToolRequestSchema, async () => ({ isError: true, content: [{ type: 'text', text: 'boom' }] }));",
      "await s.connect(new StdioServerTransport());",
    ].join("\n");

    const manager = new UpstreamManager({
      noisy_stdio: {
        enabled: true,
        transport: "stdio",
        description: "Noisy stderr",
        command: process.execPath,
        args: ["--input-type=module", "-e", noisyStdioScript],
        timeoutMs: 3000,
      },
      bad_http: {
        enabled: true,
        transport: "http",
        description: "Bad URL",
        url: "not-a-valid-url",
        timeoutMs: 1000,
      },
    });

    try {
      // Bad transport config must fail cleanly without wedging status as idle
      await assert.rejects(() => manager.listTools("bad_http"));
      assert.equal(manager.listServers().find((s) => s.id === "bad_http")?.status, "offline");

      // Verbose stderr (>120KB) must not deadlock
      const tools = await manager.listTools("noisy_stdio");
      assert.equal(tools[0]?.name, "fail_tool");

      // Upstream isError must propagate via callToolWithStatus
      const res = await manager.callToolWithStatus("noisy_stdio", "fail_tool", {});
      assert.equal(res.isError, true);
    } finally {
      await manager.closeAll();
    }
  });
});
