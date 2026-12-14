import { isControlKeyword, parseCommand, type SimpleCommand, type Word } from "./parse.js";
import {
  commandBasename,
  DOWNLOADERS,
  hasPathSeparator,
  matchBuiltinCommand,
  SCRIPT_EXEC_SHELLS,
  SHELL_INTERPRETERS,
  unwrapCommandWords,
} from "./rules.js";

export interface CommandGuardPolicy {
  mode: "enforce" | "audit" | "off";
  denyRules: string[];
  allowRules: string[];
}

export interface CommandClassification {
  allowed: boolean;
  audited?: boolean;
  reason?: string;
  matchedRule?: string;
}

function stripLeadingControlKeywords(words: Word[]): Word[] {
  let i = 0;
  while (i < words.length && isControlKeyword(words[i]!)) {
    i++;
  }
  return words.slice(i);
}

function renderNormalizedCommand(words: Word[]): string {
  return words.map((w) => w.text).join(" ").trim();
}

function matchesRulePattern(
  unwrapped: Word[],
  rawCommand: string,
  pattern: string,
): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return false;
  }
  const head = unwrapped[0]?.text ?? "";
  const normalized = renderNormalizedCommand(unwrapped);

  // Path-qualified local executables (e.g. ./ls) must NOT match bare rule names like "ls".
  if (hasPathSeparator(head) && !hasPathSeparator(trimmed)) {
    return false;
  }

  if (
    normalized === trimmed ||
    normalized.startsWith(`${trimmed} `) ||
    rawCommand.trim() === trimmed ||
    rawCommand.trim().startsWith(`${trimmed} `)
  ) {
    return true;
  }
  return false;
}

function matchesAnyRule(
  unwrapped: Word[],
  rawCommand: string,
  rules: string[],
): string | undefined {
  for (const rule of rules) {
    if (matchesRulePattern(unwrapped, rawCommand, rule)) {
      return rule.trim();
    }
  }
  return undefined;
}

function commandHasDownloader(cmds: SimpleCommand[]): boolean {
  for (const cmd of cmds) {
    const words = unwrapCommandWords(stripLeadingControlKeywords(cmd.words));
    if (words.length > 0 && DOWNLOADERS.has(commandBasename(words[0]!.text))) {
      return true;
    }
    for (const sub of cmd.subs) {
      if (commandHasDownloader(sub)) {
        return true;
      }
    }
  }
  return false;
}

function extractInlineScript(unwrapped: Word[]): string | undefined {
  if (unwrapped.length < 2) {
    return undefined;
  }
  const head = commandBasename(unwrapped[0]!.text);
  const args = unwrapped.slice(1);

  if (head === "eval") {
    return args.map((w) => w.text).join(" ");
  }
  if (SCRIPT_EXEC_SHELLS.has(head)) {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!.text;
      if (arg === "-c" || (arg.startsWith("-") && !arg.startsWith("--") && arg.includes("c"))) {
        return args[i + 1]?.text;
      }
    }
  }
  return undefined;
}

interface RawMatch {
  rule: string;
  reason: string;
}

function inspectSequence(
  commands: SimpleCommand[],
  rawCommand: string,
  policy: CommandGuardPolicy,
  depth: number,
): RawMatch | undefined {
  if (depth > 8) {
    return { rule: "max-depth", reason: "Command nesting exceeded guard limit." };
  }

  let prevPipedDownloader = false;

  for (const cmd of commands) {
    // 1. Always inspect nested subshells / command substitutions first
    let subHasDownloader = false;
    for (const sub of cmd.subs) {
      if (commandHasDownloader(sub)) {
        subHasDownloader = true;
      }
      const subHit = inspectSequence(sub, rawCommand, policy, depth + 1);
      if (subHit) {
        return subHit;
      }
    }

    const cleaned = stripLeadingControlKeywords(cmd.words);
    const unwrapped = unwrapCommandWords(cleaned);
    const head = unwrapped.length > 0 ? commandBasename(unwrapped[0]!.text) : "";

    // 2. Check pipeline download-to-shell (e.g. curl ... | sh)
    if (prevPipedDownloader && SHELL_INTERPRETERS.has(head)) {
      if (!matchesAnyRule(unwrapped, rawCommand, policy.allowRules)) {
        return {
          rule: "download-to-shell",
          reason: `Piping downloaded content directly into "${head}" is blocked.`,
        };
      }
    }

    // 3. Recurse into inline scripts (bash -c '...', sh -c '...', eval '...')
    const inlineScript = extractInlineScript(unwrapped);
    if (inlineScript) {
      const nestedParsed = parseCommand(inlineScript);
      if (nestedParsed.kind === "ok") {
        const nestedHit = inspectSequence(nestedParsed.commands, inlineScript, policy, depth + 1);
        if (nestedHit) {
          return nestedHit;
        }
      } else {
        return {
          rule: "unparseable-inline-script",
          reason: `Could not safely parse inline shell script (${nestedParsed.reason}).`,
        };
      }
    }

    // 4. Check allowRules exemption before custom/builtin denies
    const isExempt = unwrapped.length > 0 && Boolean(matchesAnyRule(unwrapped, rawCommand, policy.allowRules));

    if (!isExempt && unwrapped.length > 0) {
      const customDeny = matchesAnyRule(unwrapped, rawCommand, policy.denyRules);
      if (customDeny) {
        return {
          rule: `custom-deny:${customDeny}`,
          reason: `Command matched custom deny rule "${customDeny}".`,
        };
      }

      const builtinHit = matchBuiltinCommand(unwrapped, cmd, subHasDownloader);
      if (builtinHit) {
        return builtinHit;
      }
    }

    prevPipedDownloader = cmd.next === "|" && DOWNLOADERS.has(head);
  }

  return undefined;
}

export function classifyCommand(
  command: string,
  policy: CommandGuardPolicy,
): CommandClassification {
  if (policy.mode === "off") {
    return { allowed: true };
  }

  const parsed = parseCommand(command);
  let hit: RawMatch | undefined;

  if (parsed.kind === "unparseable") {
    hit = {
      rule: "unparseable-command",
      reason: `Command could not be parsed safely (${parsed.reason}).`,
    };
  } else {
    hit = inspectSequence(parsed.commands, command, policy, 0);
  }

  if (!hit) {
    return { allowed: true };
  }

  if (policy.mode === "audit") {
    return {
      allowed: true,
      audited: true,
      matchedRule: hit.rule,
      reason: hit.reason,
    };
  }

  return {
    allowed: false,
    matchedRule: hit.rule,
    reason: hit.reason,
  };
}
