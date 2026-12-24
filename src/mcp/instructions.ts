import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { UpstreamManager } from "../aggregator/manager.js";
import type { AppConfig } from "../config/schema.js";

export function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

export function readSafeTextFile(rawPath: string): string {
  if (!rawPath.trim()) return "";
  const filePath = expandHome(rawPath.trim());
  if (!existsSync(filePath)) return "";
  try {
    return readFileSync(filePath, "utf8").trim();
  } catch {
    return "";
  }
}

function parseSkillFrontmatter(content: string): { name?: string; description?: string } {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---/);
  if (!match) return {};
  const fm = match[1] ?? "";
  const name = fm.match(/^name:\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
  const description = fm.match(/^description:\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
  return { name, description };
}

const SKILL_CACHE_TTL_MS = 30_000;
const skillCache = new Map<
  string,
  { expiresAt: number; skills: Array<{ name: string; description: string; path: string }> }
>();

export function capSection(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const suffix = "\n...[truncated]";
  return `${text.slice(0, Math.max(0, maxChars - suffix.length))}${suffix}`;
}

export function splitRulesAndSkills(rulesBlock: string, skillsBlock: string, maxChars: number): string[] {
  if (rulesBlock && skillsBlock) {
    const skillBudget = Math.min(skillsBlock.length, Math.max(240, Math.floor(maxChars * 0.45)));
    const rulesBudget = Math.max(200, maxChars - skillBudget - 2);
    return [capSection(rulesBlock, rulesBudget), capSection(skillsBlock, skillBudget)];
  }
  if (rulesBlock) return [capSection(rulesBlock, maxChars)];
  if (skillsBlock) return [capSection(skillsBlock, maxChars)];
  return [];
}

export function discoverSkills(skillDirs: string[]): Array<{ name: string; description: string; path: string }> {
  const cacheKey = skillDirs.join("\0");
  const now = Date.now();
  const cached = skillCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.skills;
  }
  const skills: Array<{ name: string; description: string; path: string }> = [];
  for (const rawDir of skillDirs) {
    const dir = expandHome(rawDir);
    if (!existsSync(dir)) continue;
    try {
      for (const entry of readdirSync(dir)) {
        const skillFile = join(dir, entry, "SKILL.md");
        if (!existsSync(skillFile) || !statSync(skillFile).isFile()) continue;
        const meta = parseSkillFrontmatter(readFileSync(skillFile, "utf8"));
        skills.push({
          name: meta.name || entry,
          description: meta.description || "",
          path: skillFile,
        });
      }
    } catch {
      // Skip unreadable skill directory
    }
  }
  skillCache.set(cacheKey, { expiresAt: now + SKILL_CACHE_TTL_MS, skills });
  return skills;
}

export function buildInstructions(config: AppConfig, manager: UpstreamManager): string {
  const sections: string[] = [];

  const rulesText = readSafeTextFile(config.instructionsFile);
  const skills = discoverSkills(config.skillDirs);
  const skillsBlock =
    skills.length > 0
      ? `## Available Skills\n${skills.map((s) => `- ${s.name}: ${s.path}`).join("\n")}`
      : "";

  sections.push(...splitRulesAndSkills(rulesText, skillsBlock, config.context.maxRulesChars));

  const servers = manager.listServers();
  if (servers.length > 0) {
    const lines = servers.map(
      (s) => `- ${s.id} [${s.transport}, ${s.status}]${s.description ? `: ${s.description}` : ""}`,
    );
    sections.push(
      capSection(
        `## Connected Upstream MCP Servers\nUse the \`mcp\` tool with Action="list_tools" and Action="call_tool" to access these servers:\n${lines.join("\n")}`,
        config.context.maxMcpChars,
      ),
    );
  }

  if (config.media.deliveryMode === "url") {
    sections.push(
      '## Media Delivery\nUse inspect_image for local images (or glovebox_screenshot via mcp for GUI screenshots). In url mode, image tools return text-only /media/:token URLs: run `curl -fsSL "<URL>" -o /tmp/gwmcp-<id>.<ext>` in sandbox execute_bash, then open it with sandbox view_file before describing pixels. Never infer visual contents from metadata alone.',
    );
  }

  return sections.join("\n\n");
}
