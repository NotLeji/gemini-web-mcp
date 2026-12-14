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
  cleaned: Word[],
  unwrapped: Word[],
  pattern: string,
  kind: "allow" | "deny",
): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return false;
  }
  const head = unwrapped[0]?.text ?? "";
  const unwrappedText = renderNormalizedCommand(unwrapped);
  const cleanedText = renderNormalizedCommand(cleaned);

  // For allowRules only: path-qualified local scripts (e.g. ./ls) must NOT spoof bare allow rules like "ls".
  if (kind === "allow" && hasPathSeparator(head) && !hasPathSeparator(trimmed)) {
    return false;
  }

  const candidates = [unwrappedText, cleanedText];
  if (kind === "deny" && hasPathSeparator(head)) {
    const basenameForm = [commandBasename(head), ...unwrapped.slice(1).map((w) => w.text)].join(" ").trim();
    candidates.push(basenameForm);
  }

  return candidates.some((c) => c === trimmed || c.startsWith(`${trimmed} `));
}

function matchesAnyRule(
  cleaned: Word[],
  unwrapped: Word[],
  rules: string[],
  kind: "allow" | "deny",
): string | undefined {
  for (const rule of rules) {
    if (matchesRulePattern(cleaned, unwrapped, rule, kind)) {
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
  if (head === "env") {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!.text;
      if (arg === "-S" || arg === "--split-string") {
        return args[i + 1]?.text;
      }
      if (arg.startsWith("--split-string=")) {
        return arg.slice("--split-string=".length);
      }
      if (arg.startsWith("-") && !arg.startsWith("--") && arg.includes("S")) {
        const idx = arg.indexOf("S");
        const inlineRest = arg.slice(idx + 1);
        return inlineRest || args[i + 1]?.text;
      }
    }
  }
  if (SCRIPT_EXEC_SHELLS.has(head)) {
    let sawC = false;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!.text;
      if (!sawC) {
        if (arg === "--") {
          return undefined;
        }
        if (arg === "-c" || (arg.startsWith("-") && !arg.startsWith("--") && arg.includes("c"))) {
          sawC = true;
        }
        continue;
      }
      if (arg === "--") {
        return args[i + 1]?.text;
      }
      if (arg === "-o" || arg === "+o") {
        i++;
        continue;
      }
      if (arg.startsWith("-") && arg.length > 1) {
        continue;
      }
      return arg;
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
  policy: CommandGuardPolicy,
  depth: number,
): RawMatch | undefined {
  if (depth > 8) {
    return { rule: "max-depth", reason: "Command nesting exceeded guard limit." };
  }

  let pipelineHasDownloader = false;

  for (const cmd of commands) {
    // 1. Always inspect nested subshells / command substitutions first
    let subHasDownloader = false;
    for (const sub of cmd.subs) {
      if (commandHasDownloader(sub)) {
        subHasDownloader = true;
      }
      const subHit = inspectSequence(sub, policy, depth + 1);
      if (subHit) {
        return subHit;
      }
    }

    const cleaned = stripLeadingControlKeywords(cmd.words);
    const unwrapped = unwrapCommandWords(cleaned);
    const head = unwrapped.length > 0 ? commandBasename(unwrapped[0]!.text) : "";
    const isExempt =
      unwrapped.length > 0 && Boolean(matchesAnyRule(cleaned, unwrapped, policy.allowRules, "allow"));

    // 2. Check pipeline download-to-shell across contiguous | stages (e.g. curl ... | cat | sh)
    if (pipelineHasDownloader && (SHELL_INTERPRETERS.has(head) || head === "eval") && !isExempt) {
      return {
        rule: "download-to-shell",
        reason: `Piping downloaded content directly into "${head}" is blocked.`,
      };
    }

    // 3. Recurse into inline scripts (bash -c '...', bash -c -- '...', sh -c '...', eval '...', env -S '...')
    const inlineScript = extractInlineScript(unwrapped);
    if (inlineScript) {
      const nestedParsed = parseCommand(inlineScript);
      if (nestedParsed.kind === "ok") {
        const nestedHit = inspectSequence(nestedParsed.commands, policy, depth + 1);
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

    // 4. Check custom denies and builtin rules unless explicitly exempted
    if (!isExempt && unwrapped.length > 0) {
      const customDeny = matchesAnyRule(cleaned, unwrapped, policy.denyRules, "deny");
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

    if (cmd.next === "|") {
      pipelineHasDownloader = pipelineHasDownloader || DOWNLOADERS.has(head) || subHasDownloader;
    } else {
      pipelineHasDownloader = false;
    }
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
    hit = inspectSequence(parsed.commands, policy, 0);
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
