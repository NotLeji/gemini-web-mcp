# gwmcp Hardening, Context Continuity & Patch Desk QA Design

**Date:** 2026-12-14
**Status:** Draft for Review
**Scope:** Security hardening (`src/security/`), `/api/settings` redaction, MCP tool annotations, compaction-resilient tool-description context injection, rolling read budget, Patch Desk Settings UI expansion, and live interactive Web UI verification.

---

## 1. Problem & Goals

`gemini-web-mcp` (`gwmcp`) already uses a stateless per-POST MCP transport and a fixed 6-tool surface (`read_file`, `write_file`, `edit_file`, `run_command`, `manage_task`, `mcp`). Four concrete gaps remain:

1. **Secret exposure:**
   - `run_command` forwards the entire server `process.env` to child shells.
   - `GET /api/settings` and `PUT /api/settings` return the raw plaintext `ownerToken` (Owner Password) in JSON, which is accessible to any local caller over loopback.
2. **Unchecked shell execution:**
   - `run_command` executes arbitrary shell strings with no blacklist check for catastrophic commands (`sudo`, `rm -rf /`, `curl | sh`, `git push --force`, etc.).
3. **Gemini Web context loss & mislabeled tools:**
   - Gemini Web drops MCP `instructions`, compacts long chats unpredictably, and can drop its entire tool context mid-turn when tool outputs accumulate past ~250k chars.
   - Without MCP `annotations`, Gemini Web labels `read_file` as destructive.
4. **Untested Web UI:**
   - Patch Desk (`web/`) has not been interactively tested end-to-end in a live browser, and needs UI controls for the new security and context settings plus fixes for any UX/layout issues found during live QA.

### Non-Goals
- **No 7th rotating approval tool:** Keep the strict 6-tool surface. Blocked commands fail closed with an actionable message.
- **No protected-path restrictions on file tools:** `read_file`, `write_file`, and `edit_file` remain unrestricted by user preference.
- **No undo snapshot subsystem:** Git covers repository rollback; no snapshot/restore index or UI will be added.
- **No duplicate memory store:** Durable cross-session knowledge stays in Basic Memory (`bm_*`).

---

## 2. Architecture Overview

```mermaid
flowchart TD
    GW[Gemini Web POST /mcp] --> MH[mcp-handler.ts]
    MH --> TD[buildExposedToolDefinitions]
    TD --> |read_file desc| CW[Core Rules + Skill Index + active-work.md]
    TD --> |mcp desc| US[Live Upstream Server IDs + Router Protocol]
    TD --> |manage_task desc| RA[Last N Activity Log Entries]
    TD --> |run_command desc| RTK[Mandatory rtk Rule]

    MH --> RB[ReadBudget 120k soft / 250k hard]
    MH --> |run_command| CG[Command Guard Blacklist Parser]
    CG --> |blocked| ERR[Structured BLOCKED Error]
    CG --> |allowed| ENV[stripSecretEnv + withSafeGit]
    ENV --> CR[CommandRunner PTY + Middle-Cut Truncation]
```

---

## 3. Section 1: Security Layer & Settings Redaction

### 3.1 Secret Env Stripping (`src/security/env.ts`)
- Export `sanitizeCommandEnv(env, stripSecretEnv)`:
  - When `stripSecretEnv` is `true` (default), omit variables whose names match `/TOKEN|SECRET|PASSW|API_?KEY|PRIVATE|CREDENTIAL|AUTH(?!OR)/i` or prefixes `GWMCP_`, `NGROK_`, `CLOUDFLARE_`, `TAILSCALE_`.
  - Always preserve `SSH_AUTH_SOCK` (required for git-over-SSH despite matching `AUTH`).
  - Set `GWMCP=1` and `TERM=xterm-256color`.
- Export `withSafeGit(env)`:
  - Appends `GIT_CONFIG_COUNT`/`KEY`/`VALUE` entries setting `core.fsmonitor=false` and `safe.bareRepository=explicit` so hostile repository `.git/config` hooks do not execute during shell commands.
- Apply to both the `python3` PTY shim branch and the `/bin/sh` fallback branch in `src/tools/command-runner.ts`.

### 3.2 Blacklist Command Guard (`src/security/guard/`)
Port Snowgate's zero-dependency shell parser (`parse.ts`) and trim classification (`rules.ts`, `classify.ts`) to a **2-state blacklist** (`allow` by default vs `blocked`):
- **Parser resilience:** Recursively parses pipelines (`|`), command lists (`&&`, `||`, `;`), subshells (`$(...)`, backticks), `bash -c`/`sh -c`/`eval`, and wrappers (`env`, `xargs`, `nice`, `ionice`, `taskset`, `timeout`, `nohup`, `rtk`, `rtk proxy`).
- **Mandatory `rtk` unwrapping:** `rtk` and `rtk proxy` are treated as transparent wrappers so `rtk git push --force` is classified identically to `git push --force`.
- **Path-qualified binary fix:** Commands containing `/` or `\` (e.g. `./ls`, `/tmp/sudo`) are normalized carefully so local scripts cannot spoof safe names.
- **Built-in default blacklist (catastrophic/irreversible only):**
  - Privilege escalation & power: `sudo`, `su`, `doas`, `pkexec`, `shutdown`, `reboot`, `poweroff`, `halt`.
  - Disk destruction: `mkfs*`, `dd` with `of=/dev/*`, `format`.
  - Root/home/wildcard wipe: `rm` with `-r`/`-f` targeting `/`, `~`, `$HOME`, or root wipe glob `*`.
  - Download-to-shell: `curl`/`wget` piped into `sh`/`bash`/`zsh`/`python`/`node` or `<<<`.
  - Destructive git: `git push --force` / `--force-with-lease` / `--mirror` / `+ref`, `git reset --hard`, `git clean -f`, `git branch -D` (or `-d -f`).
- **Customizable policy (`config.commandGuard`):**
  - `mode`: `"enforce"` (block and return error), `"audit"` (record verdict in activity log, allow execution), `"off"` (skip guard).
  - `denyRules`: user-supplied patterns/prefixes that block matching commands.
  - `allowRules`: user-supplied patterns/prefixes that exempt a command from built-in or custom deny rules.

### 3.3 `/api/settings` Owner Token Redaction (`src/api/routes.ts`)
- `GET /api/settings` and `PUT /api/settings` remove `ownerToken` and return `ownerTokenPresent: boolean` instead.
- `POST /api/auth/rotate-owner-token` remains the sole HTTP endpoint returning `{ ownerToken }`, shown once in Patch Desk with a copy control.

---

## 4. Section 2: Context Continuity, Annotations & Read Budget

### 4.1 MCP Tool Annotations (`src/mcp/tool-definitions.ts`, `src/mcp/mcp-handler.ts`)
Forward MCP `annotations` in `ListToolsRequestSchema` for all 6 tools:
- `read_file`: `{ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`
- `write_file`, `edit_file`: `{ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }`
- `run_command`: `{ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }`
- `manage_task`: `{ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }`
- `mcp`: `{ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }`

### 4.2 Progressive-Disclosure Context in Tool Descriptions
Replace static `EXPOSED_TOOL_DEFINITIONS` with `buildExposedToolDefinitions(config, manager, recentActivity)` invoked per `POST /mcp`. Tool descriptions live in Gemini Web's tool declaration block and survive chat compaction:
- **`mcp.description`:** Static 3-step router rule (`list_tools(Server, Query)` -> `call_tool`) + live enabled server list (`id: 1-line description`), capped at `context.maxMcpChars` (default `1500`). Never embeds upstream tool schemas.
- **`read_file.description`:** Base description + compact rules excerpt from `instructionsFile` + compact 1-line-per-skill index (`name: path`), capped at `context.maxRulesChars` (default `3000`), plus live contents of `context.activeWorkFile` (`~/.gemini-web-mcp/active-work.md`, capped at `context.maxActiveWorkChars`, default `1500`).
- **`manage_task.description`:** Base description + automatic tail of the last `context.recentActionsCount` (default `8`) entries from `activity_log` (`toolName summary [status]`), so even after sudden compaction Gemini immediately sees the exact recent edits and commands it ran.
- **`run_command.description`:** Base description + explicit instruction to wrap shell commands with `rtk` (`rtk <cmd>`) for condensed token-saving output.
- Keep `Server(..., { instructions })` populated for non-Gemini MCP clients.

### 4.3 Rolling Read Budget & Middle-Cut Truncation (`src/mcp/read-budget.ts`)
- Track total text chars returned across all 6 tools within a rolling window (`context.readBudgetWindowMs`, default `120_000` ms):
  - **Soft limit** (`context.readBudgetSoftChars`, default `120_000`): append a 1-line advisory note to tool responses advising Gemini to answer now and continue in the next turn.
  - **Hard limit** (`context.readBudgetHardChars`, default `250_000`): `read_file` downgrades full reads to a compact head+tail preview with line counts, instructing Gemini to finish the turn or request narrow line ranges.
- **Middle-cut truncation:** Add a shared `cutMiddle(text, maxBytes, note)` helper used by `command-runner.ts` and `mcp-router.ts` so both command headers and trailing error messages survive truncation (while still spilling full output to the log file).

---

## 5. Section 3: Config Schema, Patch Desk UI & Verification

### 5.1 Config Schema (`src/config/schema.ts`)
Extend `AppConfigSchema` with backwards-compatible defaults:
- `commandGuard`: `{ mode: "enforce" | "audit" | "off", stripSecretEnv: boolean, denyRules: string[], allowRules: string[] }`
- `context`: `{ injectInDescriptions: boolean, maxRulesChars: number, maxMcpChars: number, activeWorkFile: string, maxActiveWorkChars: number, recentActionsCount: number, readBudgetWindowMs: number, readBudgetSoftChars: number, readBudgetHardChars: number }`

### 5.2 Patch Desk Web UI (`web/src/lib/api.ts`, `web/src/pages/SettingsPage.tsx`, + live QA revisions)
- Update `SettingsPayload` to replace `ownerToken: string` with `ownerTokenPresent: boolean` and include `commandGuard` and `context`.
- In `SettingsPage.tsx`:
  - **Owner Password card:** show status badge (`Configured`) instead of plaintext; rotating via `ConfirmButton` displays the new token once in a dismissible reveal-and-copy panel.
  - **Command Guard card:** mode segmented/select control (`Enforce`, `Audit`, `Off`), `Strip secret env vars` toggle, and newline-separated textareas for `Extra deny rules` and `Allowlist exemptions`.
  - **Context & Read Budget card:** `Inject context in tool descriptions` toggle, `Active work file` path, `Recent actions count`, and `Soft / Hard read budget (chars)` inputs.
- Conduct full interactive browser QA across all Patch Desk views (`Overview`, `Servers`, `Activity`, `Settings`, theme switch, dialogs, forms) and revise any visual, layout, contrast, or interaction defects found.

### 5.3 Verification Strategy
- Follow `using-superpowers` workflow throughout implementation: TDD (`test-driven-development`) per module and `verification-before-completion` before claiming done.
- Automated suites (`pnpm typecheck`, `pnpm test`, `pnpm build`) covering `env.test.ts`, `guard/classify.test.ts`, `read-budget.test.ts`, `tool-definitions.test.ts`, and updated `routes.test.ts`.
- Interactive browser QA against a live local `gwmcp` server on all Patch Desk pages and interactive flows.
