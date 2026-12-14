import type { SimpleCommand, Word } from "./parse.js";

export interface BuiltinMatch {
  rule: string;
  reason: string;
}

export const BLOCKED_PROGRAMS = new Set([
  "sudo",
  "su",
  "doas",
  "pkexec",
  "shutdown",
  "reboot",
  "poweroff",
  "halt",
  "format",
]);

export const DOWNLOADERS = new Set(["curl", "wget"]);

export const SHELL_INTERPRETERS = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "fish",
  "python",
  "python3",
  "node",
  "perl",
  "ruby",
  "source",
  ".",
]);

export const SCRIPT_EXEC_SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

export function hasPathSeparator(name: string): boolean {
  return name.includes("/") || name.includes("\\");
}

export function commandBasename(name: string): string {
  const normalized = name.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return (idx >= 0 ? normalized.slice(idx + 1) : normalized).toLowerCase();
}

function stripFlagsWithValues(
  args: Word[],
  valueFlags: ReadonlySet<string>,
  positionalSkip = 0,
): Word[] {
  let i = 0;
  let skippedPositional = 0;
  while (i < args.length) {
    const token = args[i]!.text;
    if (token === "--") {
      i++;
      break;
    }
    if (token.startsWith("-") && token.length > 1) {
      i++;
      if (valueFlags.has(token) && i < args.length) {
        i++;
      }
      continue;
    }
    if (skippedPositional < positionalSkip) {
      skippedPositional++;
      i++;
      continue;
    }
    break;
  }
  return args.slice(i);
}

export function unwrapCommandWords(words: Word[]): Word[] {
  let current = words;
  for (let depth = 0; depth < 12 && current.length > 0; depth++) {
    while (current.length > 0 && current[0]!.assignName !== undefined) {
      current = current.slice(1);
    }
    if (current.length === 0) {
      return [];
    }
    const rawHead = current[0]!.text;
    const head = commandBasename(rawHead);
    const rest = current.slice(1);

    if (head === "rtk") {
      const afterFlags = stripFlagsWithValues(rest, new Set(["-c", "--config"]));
      current = afterFlags[0]?.text === "proxy" ? afterFlags.slice(1) : afterFlags;
      continue;
    }
    if (head === "env") {
      // Preserve env -S / --split-string so classify.ts can recursively parse its command string
      const hasSplitString = rest.some(
        (w) =>
          w.text === "-S" ||
          w.text === "--split-string" ||
          w.text.startsWith("--split-string=") ||
          (w.text.startsWith("-") && !w.text.startsWith("--") && w.text.includes("S")),
      );
      if (hasSplitString) {
        break;
      }
      current = stripFlagsWithValues(rest, new Set(["-u", "--unset", "-C", "--chdir"]));
      continue;
    }
    if (head === "exec") {
      current = stripFlagsWithValues(rest, new Set(["-a"]));
      continue;
    }
    if (head === "nice") {
      current = stripFlagsWithValues(rest, new Set(["-n", "--adjustment"]));
      continue;
    }
    if (head === "ionice") {
      current = stripFlagsWithValues(rest, new Set(["-c", "-n", "-p", "--class", "--classdata"]));
      continue;
    }
    if (head === "taskset") {
      const hasCpuFlag = rest.some((w) => w.text === "-c" || w.text === "--cpu-list");
      current = stripFlagsWithValues(
        rest,
        new Set(["-c", "--cpu-list", "-p", "--pid"]),
        hasCpuFlag ? 0 : 1,
      );
      continue;
    }
    if (head === "timeout") {
      current = stripFlagsWithValues(rest, new Set(["-s", "--signal", "-k", "--kill-after"]), 1);
      continue;
    }
    if (head === "nohup" || head === "command") {
      current = stripFlagsWithValues(rest, new Set());
      continue;
    }
    if (head === "xargs") {
      current = stripFlagsWithValues(
        rest,
        new Set(["-I", "-L", "-n", "-P", "-d", "-E", "-s", "-a", "--max-args", "--max-procs"]),
      );
      continue;
    }
    break;
  }
  return current;
}

const CATASTROPHIC_RM_TARGETS = [
  /^\/+\*?$/,
  /^~\/?\*?$/,
  /^\$(?:HOME|\{HOME\})\/?\*?$/,
  /^(?:\.\/)?\*$/,
];

function checkRm(args: Word[]): BuiltinMatch | undefined {
  let hasRecursive = false;
  let hasForce = false;
  const targets: string[] = [];
  let endOfFlags = false;

  for (const word of args) {
    const t = word.text;
    if (!endOfFlags && t === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && t.startsWith("--")) {
      if (t === "--recursive") hasRecursive = true;
      if (t === "--force") hasForce = true;
      continue;
    }
    if (!endOfFlags && t.startsWith("-") && t.length > 1) {
      if (t.includes("r") || t.includes("R")) hasRecursive = true;
      if (t.includes("f")) hasForce = true;
      continue;
    }
    targets.push(t);
  }

  if (!hasRecursive && !hasForce) {
    return undefined;
  }
  for (const target of targets) {
    if (CATASTROPHIC_RM_TARGETS.some((re) => re.test(target))) {
      return {
        rule: "rm-catastrophic",
        reason: `Destructive rm targeting "${target}" is blocked.`,
      };
    }
  }
  return undefined;
}

function checkGit(args: Word[]): BuiltinMatch | undefined {
  let i = 0;
  const gitGlobalValueFlags = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
  while (i < args.length && args[i]!.text.startsWith("-")) {
    const flag = args[i]!.text;
    i++;
    if (gitGlobalValueFlags.has(flag) && i < args.length) {
      i++;
    }
  }
  const sub = args[i]?.text;
  if (!sub) {
    return undefined;
  }
  const subArgs = args.slice(i + 1).map((w) => w.text);

  if (sub === "push") {
    for (const arg of subArgs) {
      if (
        arg === "-f" ||
        (arg.startsWith("-") && !arg.startsWith("--") && arg.includes("f")) ||
        arg === "--force" ||
        arg === "--force-with-lease" ||
        arg.startsWith("--force-with-lease=") ||
        arg === "--mirror" ||
        (arg.startsWith("+") && arg.length > 1)
      ) {
        return {
          rule: "git-force-push",
          reason: `Destructive git push (${arg}) is blocked.`,
        };
      }
    }
  }

  if (sub === "reset" && subArgs.includes("--hard")) {
    return {
      rule: "git-reset-hard",
      reason: "git reset --hard is blocked.",
    };
  }

  if (sub === "clean") {
    for (const arg of subArgs) {
      if (arg === "--force" || (arg.startsWith("-") && !arg.startsWith("--") && arg.includes("f"))) {
        return {
          rule: "git-clean-force",
          reason: "git clean -f is blocked.",
        };
      }
    }
  }

  if (sub === "branch") {
    let hasDelete = false;
    let hasForce = false;
    for (const arg of subArgs) {
      if (arg === "-D") {
        return {
          rule: "git-branch-force-delete",
          reason: "git branch -D is blocked.",
        };
      }
      if (arg === "-d" || arg === "--delete") hasDelete = true;
      if (arg === "-f" || arg === "--force") hasForce = true;
      if (arg.startsWith("-") && !arg.startsWith("--")) {
        if (arg.includes("D")) {
          return {
            rule: "git-branch-force-delete",
            reason: "git branch -D is blocked.",
          };
        }
        if (arg.includes("d")) hasDelete = true;
        if (arg.includes("f")) hasForce = true;
      }
    }
    if (hasDelete && hasForce) {
      return {
        rule: "git-branch-force-delete",
        reason: "git branch -d -f is blocked.",
      };
    }
  }

  return undefined;
}

export function matchBuiltinCommand(
  unwrapped: Word[],
  _cmd: SimpleCommand,
  containsSubDownloader: boolean,
): BuiltinMatch | undefined {
  if (unwrapped.length === 0) {
    return undefined;
  }
  const head = commandBasename(unwrapped[0]!.text);
  const args = unwrapped.slice(1);

  if (BLOCKED_PROGRAMS.has(head) || head.startsWith("mkfs")) {
    return {
      rule: `blocked-program:${head}`,
      reason: `Program "${head}" is blocked by the command guard.`,
    };
  }

  if (head === "dd") {
    for (const arg of args) {
      if (/^of=\/dev\//i.test(arg.text)) {
        return {
          rule: "dd-device-write",
          reason: `Direct device write (${arg.text}) is blocked.`,
        };
      }
    }
  }

  if (head === "rm") {
    return checkRm(args);
  }

  if (head === "git") {
    return checkGit(args);
  }

  if ((SHELL_INTERPRETERS.has(head) || head === "eval") && containsSubDownloader) {
    return {
      rule: "download-to-shell",
      reason: `Executing downloaded content directly via "${head}" is blocked.`,
    };
  }

  return undefined;
}
