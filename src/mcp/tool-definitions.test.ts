import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppConfigSchema } from "../config/schema.js";
import { UpstreamManager } from "../aggregator/manager.js";
import type { ActivityEntry } from "../db/state-db.js";
import { buildExposedToolDefinitions, formatRecentActions } from "./tool-definitions.js";

describe("buildExposedToolDefinitions", () => {
  it("returns 7 tools with proper MCP annotations and progressive-disclosure context", () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-td-"));
    const rulesFile = join(dir, "GEMINI.md");
    const activeWorkFile = join(dir, "active-work.md");
    const skillsDir = join(dir, "skills");
    mkdirSync(join(skillsDir, "my-skill"), { recursive: true });
    writeFileSync(rulesFile, "Core rule: always run tests before finishing.", "utf8");
    writeFileSync(activeWorkFile, "Current task: hardening gwmcp Phase 3.", "utf8");
    writeFileSync(
      join(skillsDir, "my-skill", "SKILL.md"),
      "---\nname: my-skill\ndescription: Demo skill\n---\nBody\n",
      "utf8",
    );

    const cfg = AppConfigSchema.parse({
      instructionsFile: rulesFile,
      skillDirs: [skillsDir],
      mcpServers: {
        "basic-memory": {
          enabled: true,
          transport: "stdio",
          command: "node",
          description: "Local markdown memory store",
        },
        disabledOne: {
          enabled: false,
          transport: "stdio",
          command: "node",
          description: "Should not appear",
        },
      },
      context: {
        injectInDescriptions: true,
        activeWorkFile,
        recentActionsCount: 2,
        maxRulesChars: 1200,
        maxMcpChars: 800,
        maxActiveWorkChars: 800,
      },
    });
    const manager = new UpstreamManager(cfg.mcpServers);
    const recent: ActivityEntry[] = [
      {
        id: "1",
        timestamp: 2000,
        sessionId: "s1",
        toolName: "edit_file",
        upstreamServer: null,
        upstreamTool: null,
        durationMs: 5,
        status: "ok",
        argsSummary: '{"Path":"src/a.ts"}',
        resultPreview: "ok",
      },
      {
        id: "2",
        timestamp: 1000,
        sessionId: "s1",
        toolName: "run_command",
        upstreamServer: null,
        upstreamTool: null,
        durationMs: 12,
        status: "error",
        argsSummary: '{"CommandLine":"pnpm test"}',
        resultPreview: "fail",
      },
    ];

    const tools = buildExposedToolDefinitions(cfg, manager);
    assert.equal(tools.length, 7);

    const byName = new Map(tools.map((t) => [t.name, t]));
    assert.deepEqual(byName.get("read_file")?.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    assert.deepEqual(byName.get("write_file")?.annotations, {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    assert.deepEqual(byName.get("edit_file")?.annotations, {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    assert.deepEqual(byName.get("run_command")?.annotations, {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
    assert.deepEqual(byName.get("manage_task")?.annotations, {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    assert.deepEqual(byName.get("mcp")?.annotations, {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    assert.deepEqual(byName.get("inspect_image")?.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    assert.match(byName.get("inspect_image")!.description, /curl/);
    assert.match(byName.get("inspect_image")!.description, /view_file/);

    const readDesc = byName.get("read_file")!.description;
    assert.match(readDesc, /Core rule: always run tests/);
    assert.match(readDesc, /my-skill:/);
    assert.match(readDesc, /Current task: hardening gwmcp Phase 3/);

    const mcpDesc = byName.get("mcp")!.description;
    assert.match(mcpDesc, /basic-memory/);
    assert.match(mcpDesc, /Local markdown memory store/);
    assert.doesNotMatch(mcpDesc, /disabledOne/);

    const taskDesc = byName.get("manage_task")!.description;
    assert.doesNotMatch(taskDesc, /\[Recent Actions\]/);
    assert.doesNotMatch(taskDesc, /edit_file/);

    const recentText = formatRecentActions(recent, 2);
    assert.match(recentText, /\[Recent Actions\]/);
    assert.match(recentText, /edit_file/);
    assert.match(recentText, /run_command/);
    assert.equal(formatRecentActions(recent, 0), "");

    const cmdDesc = byName.get("run_command")!.description;
    assert.match(cmdDesc, /rtk/);

    // Respects injectInDescriptions = false
    const plainCfg = AppConfigSchema.parse({
      ...cfg,
      context: { ...cfg.context, injectInDescriptions: false },
    });
    const plainTools = buildExposedToolDefinitions(plainCfg, manager);
    const plainRead = plainTools.find((t) => t.name === "read_file")!.description;
    assert.doesNotMatch(plainRead, /Core rule: always run tests/);
    assert.doesNotMatch(plainRead, /Current task: hardening gwmcp Phase 3/);
  });

  it("enforces maxRulesChars, maxActiveWorkChars, and maxMcpChars caps", () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-td-cap-"));
    const rulesFile = join(dir, "GEMINI.md");
    const activeWorkFile = join(dir, "active-work.md");
    writeFileSync(rulesFile, "R".repeat(5000), "utf8");
    writeFileSync(activeWorkFile, "W".repeat(5000), "utf8");

    const cfg = AppConfigSchema.parse({
      instructionsFile: rulesFile,
      mcpServers: Object.fromEntries(
        Array.from({ length: 40 }, (_, i) => [
          `srv-${i}`,
          { enabled: true, transport: "stdio" as const, command: "node", description: "D".repeat(80) },
        ]),
      ),
      context: {
        injectInDescriptions: true,
        activeWorkFile,
        maxRulesChars: 500,
        maxActiveWorkChars: 300,
        maxMcpChars: 300,
      },
    });
    const manager = new UpstreamManager(cfg.mcpServers);
    const tools = buildExposedToolDefinitions(cfg, manager);
    const readDesc = tools.find((t) => t.name === "read_file")!.description;
    const mcpDesc = tools.find((t) => t.name === "mcp")!.description;

    assert.ok(readDesc.length < 1500, `read_file description should respect caps, got ${readDesc.length}`);
    assert.ok(mcpDesc.length < 900, `mcp description should respect cap, got ${mcpDesc.length}`);
  });

  it("preserves [Skills] index even when instructionsFile exceeds maxRulesChars", () => {
    const dir = mkdtempSync(join(tmpdir(), "gwmcp-td-starve-"));
    const rulesFile = join(dir, "GEMINI.md");
    const skillsDir = join(dir, "skills");
    mkdirSync(join(skillsDir, "critical-skill"), { recursive: true });
    writeFileSync(rulesFile, "Rule line\n".repeat(1000), "utf8");
    writeFileSync(
      join(skillsDir, "critical-skill", "SKILL.md"),
      "---\nname: critical-skill\ndescription: Must survive\n---\n",
      "utf8",
    );

    const cfg = AppConfigSchema.parse({
      instructionsFile: rulesFile,
      skillDirs: [skillsDir],
      context: {
        injectInDescriptions: true,
        maxRulesChars: 1200,
      },
    });
    const manager = new UpstreamManager({});
    const tools = buildExposedToolDefinitions(cfg, manager);
    const readDesc = tools.find((t) => t.name === "read_file")!.description;

    assert.match(readDesc, /\[Rules\]/);
    assert.match(readDesc, /\[Skills - read SKILL\.md on demand\]/);
    assert.match(readDesc, /critical-skill:/);
  });

  it("exposes pure hashline edit_file by default and adds Target/Replacement only when allowLegacyEditFallback is true", () => {
    const manager = new UpstreamManager({});
    const defaultCfg = AppConfigSchema.parse({});
    const defaultEdit = buildExposedToolDefinitions(defaultCfg, manager).find((t) => t.name === "edit_file")!;
    const defaultSchema = defaultEdit.inputSchema as { properties: Record<string, unknown>; required?: string[] };
    assert.ok("Edits" in defaultSchema.properties);
    assert.equal("Target" in defaultSchema.properties, false);
    assert.equal("Replacement" in defaultSchema.properties, false);
    assert.deepEqual(defaultSchema.required, ["Path", "Edits"]);

    const fallbackCfg = AppConfigSchema.parse({
      context: { injectInDescriptions: false, allowLegacyEditFallback: true },
    });
    const fallbackEdit = buildExposedToolDefinitions(fallbackCfg, manager).find((t) => t.name === "edit_file")!;
    const fallbackSchema = fallbackEdit.inputSchema as { properties: Record<string, unknown>; required?: string[] };
    assert.ok("Edits" in fallbackSchema.properties);
    assert.ok("Target" in fallbackSchema.properties);
    assert.ok("Replacement" in fallbackSchema.properties);
    assert.deepEqual(fallbackSchema.required, ["Path"]);
    assert.match(fallbackEdit.description, /token/i);
  });
});
