# Gemini Web MCP Gateway (`gwmcp`)

A self-hosted, single-runtime Node.js/TypeScript Model Context Protocol (MCP) gateway built for **Google Gemini Web (`gemini.google.com` Custom Connectors)**.

`gwmcp` solves the biggest friction point of connecting multiple MCP servers to Gemini Web: instead of exposing dozens of raw upstream tools that constantly trigger re-approval prompts, `gwmcp` exposes a **fixed 6-tool surface** (5 native local file/shell tools + 1 unified `mcp` router) behind OAuth 2.1, managed through a detached background CLI daemon and an embedded **Gemini Patch Desk** Web UI.

## Key Features

- **Fixed 6-Tool Surface with MCP Annotations:** One-time permission approval in Gemini Web regardless of how many upstream MCP servers you add, toggle, or edit, with proper `readOnlyHint`/`destructiveHint`/`idempotentHint`/`openWorldHint` annotations on all 6 tools.
- **Native Local Tools (`agy`):** Paginated UTF-8 `LINE#HASH|content` & multimodal binary `read_file`, safe `write_file`, OMP-style atomic hashline `edit_file` (with CRLF preservation and opt-in legacy `Target`/`Replacement` fallback), real PTY `run_command` with 45s smart hold, secret env stripping, customizable blacklist Command Guard, UTF-8 middle truncation, and `manage_task`.
- **Compaction-Resilient Context & Read Budget:** Injects capped rules, skill index, live `active-work.md`, enabled upstream server summaries, and recent activity tail into tool descriptions every turn so Gemini Web recovers after chat compaction, paired with a rolling read budget (120k soft / 250k hard in 120s).
- **Standalone Upstream MCP Aggregator:** Manage `stdio` and Streamable `http` upstream MCP servers with lazy on-demand connections, offline error isolation, Gemini JSON Schema sanitization, and zero-reconnect hot reload.
- **Gemini-Safe OAuth 2.1 + PKCE:** Dynamic Client Registration (RFC 7591), RFC 9728/8414 metadata, Owner Password approval gate (`/oauth/approve`), 30-day persistent `node:sqlite` tokens, and a **300-second refresh-token rotation grace window** so concurrent Gemini subagents never hit `401` races.
- **Soft `Mcp-Session-Id`:** Accepts stale or unknown session IDs seamlessly after daemon restarts without returning `404` or `-32000`.
- **Detached Background CLI (`gwmcp`):** Starts cleanly in the background with automatic stale-PID cleanup and an interactive post-launch menu (`Open Web UI`, `Status & Recent Logs`, `Stop Server`, `Exit Menu`).
- **Gemini Patch Desk Web UI:** Embedded React 19 + Vite + Tailwind v4 SPA served at `/web/` with Daylight Console and Night Room themes, live `SignalPatchBay` routing view, SSE activity stream, and direct-loopback vs remote Owner Password cookie security.

## Architecture Overview

```mermaid
flowchart LR
    Gemini["Google Gemini Web"] -->|"HTTPS (Funnel / Tunnel)"| Express["gwmcp Express 5 Server"]
    Express --> OAuth["OAuth 2.1 + PKCE + 300s Grace"]
    Express --> Mcp["/mcp (6 Fixed Tools)"]
    Express --> Api["/api/* + /api/events SSE"]
    Express --> Web["/web/ Patch Desk SPA"]
    Mcp --> Native["5 Native Local Tools (FS + PTY)"]
    Mcp --> Router["Unified mcp Router"]
    Router --> Upstreams["Upstream stdio / HTTP MCPs"]
    Express --> State["~/.gemini-web-mcp/ (config.json, auth.json, state.db)"]
```

See [docs/architecture.md](docs/architecture.md) for full sequence diagrams, SQLite ER schema, and daemon state machine.

---

## Requirements

- **Node.js `>= 22.19`** (uses built-in `node:sqlite`, zero native C++ addons)
- **pnpm** (`>= 9`)
- **Python 3** (optional, used for the stdlib 80x24 PTY shim; falls back to `/bin/sh` if unavailable)
- An HTTPS reverse proxy/tunnel for Gemini Web (such as **Tailscale Funnel** or **Cloudflare Tunnel**)

---

## Installation

```bash
git clone https://github.com/<your-username>/gemini-web-mcp.git
cd gemini-web-mcp
pnpm install
pnpm --dir web install
pnpm build
```

### Add `gwmcp` to your terminal `PATH`

Symlink `bin/gwmcp.js` into a directory on your `PATH` (for example `~/.local/bin`):

```bash
mkdir -p ~/.local/bin
ln -sf "$(pwd)/bin/gwmcp.js" ~/.local/bin/gwmcp
```

Verify:

```bash
which gwmcp
gwmcp --help
```

---

## Quick Start & Usage Guide

### 1. Initialize configuration and Owner Password

Run `gwmcp init` with the public HTTPS URL you will expose via Tailscale Funnel or Cloudflare Tunnel:

```bash
gwmcp init --public-url https://your-host.ts.net --port 7676
```

This creates `~/.gemini-web-mcp/config.json` and `~/.gemini-web-mcp/auth.json` (mode `0600`) and prints your generated **Owner Password**.

### 2. Start the background daemon

```bash
gwmcp
```

Running `gwmcp` launches the server in the background and opens the interactive menu:
- **Open Web UI**: opens `http://127.0.0.1:<port>/web/`
- **Status & Recent Logs**: inspects daemon health and tail of `daemon.log`
- **Stop Server**: gracefully stops the daemon and cleans `daemon.pid`
- **Exit Menu**: exits the menu while keeping `gwmcp` running in the background

### 3. Expose over HTTPS

**Option A: Tailscale Funnel**

```bash
# Default HTTPS port 443 -> local port 7676
tailscale funnel --bg 7676

# Or use Funnel port 10000 if 443 is already in use:
# tailscale funnel --bg --https=10000 7677
```

**Option B: Cloudflare Tunnel**

```bash
cloudflared tunnel --url http://127.0.0.1:7676
```

Make sure `--public-url` in `gwmcp init` (or **Settings -> Public Base URL** in the Web UI) matches your exact HTTPS origin without a trailing slash.

### 4. Connect in Google Gemini Web

1. Open [gemini.google.com](https://gemini.google.com) -> **Settings / Custom Connectors** -> **Add MCP Server**.
2. Enter your MCP endpoint URL:
   ```text
   https://your-host.ts.net/mcp
   ```
3. Gemini Web automatically discovers `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`, registers via DCR, and opens `/oauth/approve`.
4. Paste your **Owner Password** (from `~/.gemini-web-mcp/auth.json` or **Settings** in the local Web UI) and click **Approve Access**.
5. Approve the 6 exposed tools once.

### 5. Add Upstream MCP Servers & Skills

Open `http://127.0.0.1:<port>/web/` (direct loopback requires no login; remote access over HTTPS prompts for your Owner Password):

- **MCP Servers tab:** Add `stdio` or Streamable `http` servers using the Guided Form or JSON Snippet Paste, toggle enabled/disabled, or click **Test & Inspect** to verify connection and view sanitized tool schemas. Changes hot-reload immediately with zero Gemini Web reconnect.
- **Settings tab:** Configure `defaultCwd`, `instructionsFile` (default `~/.gemini/GEMINI.md`), and `skillDirs` (e.g. `~/.gemini/config/skills`). `gwmcp` automatically injects `GEMINI.md`, discovered `*/SKILL.md` summaries, and enabled upstream server descriptions into MCP `instructions`.
- **Activity tab:** Watch live tool calls over SSE (`/api/events`), pause/resume the stream, filter by tool/server/session, and expand arguments and result previews.

---

## CLI Reference

| Command | Description |
| :--- | :--- |
| `gwmcp` | Start detached daemon (if not running) and open interactive menu |
| `gwmcp start [--port N]` | Start detached daemon in background |
| `gwmcp stop` | Stop running daemon (verifies PID ownership first) |
| `gwmcp restart [--port N]` | Restart running daemon |
| `gwmcp status` | Print JSON status (PID, port, local & public URLs) |
| `gwmcp web` | Start daemon if needed and open Web UI in default browser |
| `gwmcp logs [-n N]` | Print last `N` lines of `~/.gemini-web-mcp/daemon.log` (default 40) |
| `gwmcp init [--public-url U] [--port N]` | Initialize or update config and print Owner Password |

---

## The 6 Fixed Exposed Tools

| Tool | Purpose |
| :--- | :--- |
| `read_file` | Paginated UTF-8 text reads formatted as `LINE#HASH\|content` anchors for `edit_file` (800 lines / 46,080 bytes + `ByteOffset`) and multimodal binary reads (`PNG`, `JPEG`, `GIF`, `WebP`, `PDF`, `MP3`, `WAV`, `MP4`) |
| `write_file` | Create, overwrite (`Overwrite: true`), or newline-append (`Append: true`) files with automatic parent directory creation and mode preservation |
| `edit_file` | Atomic bottom-up hashline edits (`replace`, `append`, `prepend`) using `LINE#HASH` anchors with stale-hash rejection, fresh anchor hints, per-file async lock, `LF`/`CRLF` preservation, and opt-in legacy `Target`/`Replacement` fallback |
| `run_command` | Execute shell commands in a detached 80x24 PTY with 45s smart hold, ANSI stripping, and 10 KiB head/tail cap (full output saved to disk) |
| `manage_task` | `list`, `status` (holds up to 45s), `send_input`, and `kill` (process-group `SIGKILL`) for background tasks in the current session |
| `mcp` | Unified upstream router: `Action: "list_servers"`, `Action: "list_tools"` (with optional `Query` filter), and `Action: "call_tool"` (`ArgumentsJson`) |

---

## AI System Prompt (Copy-Paste for Gemini Web / `GEMINI.md`)

Paste this into your Gemini Web Gem instructions or save it to `~/.gemini/GEMINI.md` (which `gwmcp` injects automatically into tool descriptions and MCP `instructions`):

```markdown
You are connected to my local machine through the `gwmcp` MCP gateway (fixed 6-tool surface).

### Tool Usage Rules
1. **Local Files & Shell:**
   - Use `read_file`, `write_file`, and `edit_file` directly for reading and modifying files.
   - `read_file` formats text lines as `LINE#HASH|content` (e.g. `12#VR|export function foo() {`). Use `edit_file` with hashline `Edits: [{ Op: "replace"|"append"|"prepend", Pos?: "LINE#HASH", End?: "LINE#HASH", Lines?: string[] }]` (omit or pass `[]` on `replace` to delete; never repeat `LINE#HASH|` prefixes in `Lines`). If `edit_file` returns a `Hash mismatch`, retry immediately using the updated `>>> LINE#HASH|content` anchors in the error. Legacy `Target`/`Replacement` fallback is off by default to save tokens (toggleable in Patch Desk Settings).
   - Use `run_command` for shell commands and wrap commands with `rtk <cmd>` for condensed output (use `rtk proxy <cmd>` only if output is unusable). Fast commands (<45s) finish in a single turn. If a command returns a `TaskId`, monitor or stop it with `manage_task` (`status`, `send_input`, `kill`).
   - Always verify claims by reading files or running checks instead of guessing.

2. **Compaction Continuity & Read Budget:**
   - Every turn, `gwmcp` injects `[Rules]`, `[Skills]`, `[Active Work]` (`~/.gemini-web-mcp/active-work.md`), and `[Upstream Servers]` (on `mcp`) into tool descriptions so context survives Gemini Web chat compaction. Call `manage_task(Action="list")` to inspect `[Recent Actions]` on demand.
   - On multi-step work, keep `~/.gemini-web-mcp/active-work.md` updated with current goal, touched files, decisions, and next step.
   - When a rolling read-budget warning appears, answer now and continue in the next turn; use narrow `StartLine`/`EndLine` slices on `read_file`.

3. **Upstream MCP Servers (Unified `mcp` Router):**
   - All external MCP servers are routed through the single `mcp` tool.
   - Before calling an upstream tool, inspect its exact parameters with `mcp(Action="list_tools", Server="<id>", Query="<keyword>")`.
   - Invoke upstream tools with `mcp(Action="call_tool", Server="<id>", Tool="<tool_name>", ArgumentsJson="{\"key\":\"value\"}")`.
   - Always pass valid JSON object strings in `ArgumentsJson`.

4. **Skills (`SKILL.md`):**
   - If the `[Skills]` index lists relevant skills from `skillDirs`, read the matching `SKILL.md` with `read_file` before executing the task.

5. **Safety & Command Guard:**
   - `run_command` strips secret/tunnel env vars and enforces a customizable blacklist Command Guard. If a command returns `BLOCKED by command guard`, stop and ask instead of trying workarounds.
   - Never print secrets or tokens from `~/.gemini-web-mcp/auth.json` unless explicitly asked.
```

---

## Security Model

- **Zero Raw Token Storage & Settings Redaction:** OAuth access tokens, refresh tokens, and authorization codes are stored exclusively as SHA-256 hex digests in `~/.gemini-web-mcp/state.db`. `GET`/`PUT /api/settings` never return the plaintext Owner Password (`ownerTokenPresent: boolean` only); newly rotated passwords are shown once via `POST /api/auth/rotate-owner-token`.
- **Owner Password Protection:** Stored in `~/.gemini-web-mcp/auth.json` with mode `0600` and verified via `crypto.timingSafeEqual`.
- **Command Guard & Secret Env Stripping:** `run_command` strips secret/tunnel environment variables (keeping `SSH_AUTH_SOCK` and `GIT_AUTHOR_*`), enforces safe git config (`core.fsmonitor=false`, `safe.bareRepository=explicit`), and inspects parsed shell commands (pipes, chains, subshells, wrappers, `rtk`/`rtk proxy`, `$((...))`, `$'...'`, `bash -c`, `eval`, `env -S`) against built-in catastrophic rules and user `denyRules`/`allowRules` (`enforce`, `audit`, or `off`).
- **Loopback vs Remote Web UI Gate:** Only direct loopback requests (`127.0.0.1` / `::1` with no `X-Forwarded-*`, `Forwarded`, `X-Real-Ip`, or `CF-Connecting-IP` headers) bypass login. All proxied requests require an HMAC-SHA256 signed `HttpOnly`, `SameSite=Lax` (`Secure` over HTTPS) session cookie. Rotating the Owner Password immediately invalidates all remote Web UI sessions.
- **Process Isolation:** Every `run_command` process runs in its own detached process group, and daemon shutdown terminates all active command groups and upstream `stdio` children cleanly.

---

## Development & Testing

```bash
pnpm typecheck   # Type-check server + web
pnpm test        # Run all unit & integration tests (node:test via tsx)
pnpm build       # Build server (dist/) + Web UI (dist/web/)
```

## License

MIT
