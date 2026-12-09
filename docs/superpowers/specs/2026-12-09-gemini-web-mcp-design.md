# Gemini Web MCP Gateway (`gwmcp`) Design Specification

**Date:** 2026-12-09
**Status:** Approved for planning

## 1. Goal & Scope
Build a self-hosted, single-runtime Node.js/TypeScript MCP gateway (`gwmcp`) for Google Gemini Web (`gemini.google.com` Custom Connectors) that replaces multi-backend raw-tool proxying with:
1. A **fixed 6-tool surface** (5 native `agy` local tools + 1 unified `mcp` upstream router) so Gemini Web only requires one-time permission approval regardless of how many upstream MCP servers are added or toggled.
2. **Standalone server-side upstream MCP management** (`stdio` and `http`) with lazy connections, offline isolation, and zero-reconnect hot reload.
3. A **`9router`-style CLI launcher** that starts a detached background daemon immediately and presents a post-launch interactive menu to open the Web UI, check status/logs, or stop the daemon.
4. An embedded **Material You Expressive (M3 Expressive)** Web UI served from the same port, with `antislop` audit run in AFTER mode once the UI is built.

### Explicit Non-Goals (YAGNI)
- No folder sandbox or path-blocking guard on local file/shell tools (full laptop access trusted behind Owner Password; only configurable default working directory `cwd`).
- No automatic import/sync from Antigravity's `mcp_config.json` (standalone manual config + JSON snippet paste in Web UI).
- No built-in tunnel daemon management (reuses existing HTTPS tunnel such as Tailscale Funnel or Cloudflare Tunnel pointing at `127.0.0.1:<port>`).
- No OS system tray icon in v1 (detached daemon + CLI subcommands cover background lifecycle cleanly without native systray binaries).

## 2. System Architecture & CLI Lifecycle

### Single Process, Single Port
One Express HTTP server binds to `127.0.0.1:7676` (overridable via `--port` or `config.json`) and serves:
- `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `/oauth/*`: OAuth 2.1 + PKCE + Dynamic Client Registration + `/oauth/approve` Owner Password page.
- `/mcp`: MCP `2025-11-25` Streamable HTTP endpoint.
- `/api/*`: REST JSON API + `/api/events` SSE live activity stream.
- `/web/*` (with `/` redirecting to `/web/`): Pre-built React M3 Expressive SPA served from `dist/web/`.

### State & Config Directory (`~/.gemini-web-mcp/`)
- `config.json`: Validated with Zod and written atomically (`.tmp` + rename). Fields:
  - `port` (default `7676`), `host` (default `127.0.0.1`), `publicBaseUrl` (string, e.g. `https://example.ts.net`)
  - `defaultCwd` (default `~`), `holdMs` (default `45000`), `maxOutputBytes` (default `10240`), `maxUpstreamOutputBytes` (default `65536`)
  - `instructionsFile` (default `~/.gemini/GEMINI.md`), `skillDirs` (string array, default `[]`)
  - `mcpServers`: record keyed by server ID (`{ enabled, transport: "stdio" | "http", description?, command?, args?, env?, cwd?, url?, headers?, timeoutMs? }`)
- `auth.json` (mode `0600`): `{ ownerToken: string }` generated with `crypto.randomBytes(24).toString("base64url")`.
- `state.db` (`node:sqlite`): Tables for `oauth_clients`, `oauth_codes`, `oauth_access_tokens`, `oauth_refresh_tokens` (all secrets stored as SHA-256 hex digests), and `activity_log` (capped at last 500 calls).
- `daemon.pid`: JSON `{ pid, port, startedAt }`.
- `daemon.log`: Daemon stdout/stderr output.

### CLI Launcher (`bin/gwmcp.js`)
- `gwmcp` (default interactive command):
  1. Checks if daemon is already running via `daemon.pid` + TCP probe (cleans stale PID files automatically).
  2. If not running, spawns detached background server (`spawn(process.execPath, [...], { detached: true, stdio: ["ignore", logFd, logFd] })` + `child.unref()`) and polls `127.0.0.1:<port>` until ready (up to 15s).
  3. Displays status header (local URL, public URL if configured, PID) and interactive menu:
     - `Open Web UI` (opens `http://127.0.0.1:<port>/web/` via `xdg-open` / `open`)
     - `Status & Recent Logs`
     - `Stop Server`
     - `Exit Menu (keep running in background)`
- Direct subcommands: `gwmcp start [--port N]`, `gwmcp stop`, `gwmcp restart`, `gwmcp status`, `gwmcp web`, `gwmcp logs [-n N]`, `gwmcp init [--public-url URL] [--port N]`.

## 3. MCP Protocol, 6-Tool Surface & Upstream Aggregator

### Gemini Web Protocol Layer
- **Soft `Mcp-Session-Id`**: Issues a session UUID on `initialize`, isolates per-session `run_command` task lists/notices, and accepts unknown/stale session IDs seamlessly after restarts (never `404`s).
- **OAuth 2.1 + 300s Refresh Grace**:
  - Supports `POST /oauth/register` (DCR), `GET /oauth/authorize` -> redirects to `/oauth/approve` (HTML Owner Password form), `POST /oauth/token` (`authorization_code` with PKCE `S256` and `refresh_token`), `POST /oauth/revoke`.
  - Access token TTL: 30 days. Refresh token TTL: 30 days.
  - Refresh token rotation grace: 300 seconds. Rotating a refresh token issues a new pair while keeping the rotated refresh token and previous access token valid for 300s so concurrent Gemini Task subagents never trigger `401` races.
- **Gemini Schema Sanitizer**: Recursively strips `$schema`, `additionalProperties`, `$defs`, `definitions`, `propertyNames`, `$id`, `const`, and clamps/removes >32-bit integer bounds from every schema returned by `tools/list`.
- **Instructions Builder**: Concatenates configured `instructionsFile` (if present), discovered `SKILL.md` summaries from `skillDirs`, and a compact live list of enabled upstream MCP server IDs and descriptions.

### The 6 Fixed Exposed Tools
1. `read_file(Path, StartLine?, EndLine?, ByteOffset?)`: Paginated UTF-8 text (800 lines / 46,080 bytes) with `ByteOffset` continuation + magic-byte multimodal inline blocks (`PNG`, `JPEG`, `GIF`, `WebP`, `PDF`, `MP3`, `WAV`, `MP4`).
2. `write_file(Path, Content, Overwrite?, Append?)`: Creates parent directories automatically, supports `Overwrite` and newline-aware `Append`, preserves file mode bits on overwrite.
3. `edit_file(Path, Target, Replacement)`: EOL-normalized (`LF`/`CRLF`) exact replacement across occurrences, per-file async write lock, returns line diff summary `(+A/-R)`.
4. `run_command(CommandLine, WaitMsBeforeAsync?, IsDaemon?, Cwd?)`: Real 80x24 PTY execution via lightweight Python stdlib `pty` shim (zero native C++ addons), defaults to `config.defaultCwd`, **45s smart hold** for non-daemon commands (finishes in 1 round trip under 45s; longer runs return `TaskId`), ANSI-stripped output capped at 10 KiB head/tail with full log saved to temp file.
5. `manage_task(Action, TaskId?, Input?)`: `list`, `status` (holds up to 45s while running), `send_input` (writes to PTY stdin), `kill` (process-group `SIGKILL` tree kill).
6. `mcp(Action, Server?, Tool?, ArgumentsJson?, Query?)`: Unified upstream MCP router with flat Gemini-safe schema:
   - `Action: "list_servers"`: Returns all configured enabled upstream servers with ID, transport, description, and live status (`connected` | `idle` | `offline` | `error`).
   - `Action: "list_tools"`: Lazily connects to `Server` and returns its tools (name, description, sanitized input schema), optionally filtered by case-insensitive `Query` substring.
   - `Action: "call_tool"`: Lazily connects to `Server`, parses `ArgumentsJson` (default `{}`), forwards `tools/call` with 45s timeout, caps oversized text results to disk + path pointer, and returns content blocks.

### Upstream Aggregator
- Uses official `@modelcontextprotocol/sdk` `Client` with `StdioClientTransport` and `StreamableHTTPClientTransport`.
- Lazy connection on first `list_tools`, `call_tool`, or Web UI `Test & Inspect`.
- Per-server isolation: offline or crashing upstreams transition to `offline`/`error` and return clean tool errors without crashing the gateway.
- Hot reload: updating `config.json` via `/api/servers` disconnects removed/disabled/changed upstreams and registers new/updated ones in memory immediately.

## 4. Material You Expressive Web UI & Local API

### Visual Direction
- **Material You Expressive (M3 Expressive)** documented in `DESIGN.md` before UI implementation:
  - Tonal surface ramp (`surface-container-lowest` to `surface-container-highest`), warm expressive seed palette, full Light + Dark mode toggle (WCAG AA contrast >= 4.5:1 normal text, >= 3:1 large text).
  - Expressive shape hierarchy (`24px` to `28px` panel containers, morphing pill/squircle active controls, spring micro-transitions), display + UI sans + mono-only-for-code/JSON typography.
  - Complete empty, loading, and error states on every view; mobile responsive (`>=44px` tap targets); keyboard navigable.
  - Audited with `antislop` in **AFTER** mode after implementation.

### Dashboard Views
1. **Overview**: Server uptime, PID, local + public MCP URLs (1-click copy), active session count, running `run_command` tasks (with Kill action), upstream status summary.
2. **MCP Servers**: Standalone upstream list with enable/disable toggle, Add/Edit drawer (form + JSON snippet paste), Delete, and **Test & Inspect** modal showing live connection status and discovered tools.
3. **Activity**: Live SSE stream (`/api/events`) of recent tool calls (timestamp, session, tool / upstream `server:tool`, duration, status) with filter controls and expandable args/result drawer.
4. **Settings**: Default `cwd`, `publicBaseUrl`, `instructionsFile`, `skillDirs`, Owner Password copy/rotate, and connected OAuth clients list with Revoke.

### REST & SSE API (`/api/*`)
- `GET /api/status`: Daemon status, URLs, counts, running tasks.
- `POST /api/tasks/:id/kill`: Terminate a running background command task.
- `GET /api/servers`, `POST /api/servers`, `PUT /api/servers/:id`, `DELETE /api/servers/:id`, `POST /api/servers/:id/test`: CRUD + live probe with hot reload.
- `GET /api/activity`, `GET /api/events` (SSE): Historical and live tool call telemetry.
- `GET /api/settings`, `PUT /api/settings`, `POST /api/auth/rotate-owner-token`, `GET /api/oauth/clients`, `DELETE /api/oauth/clients/:id`: Config and OAuth client management.
- **Access Control**: Requests from direct loopback (`127.0.0.1`/`::1` with no `X-Forwarded-*` or `Forwarded` headers) pass through directly; remote requests require an authenticated `HttpOnly`, `SameSite=Lax` Owner Password session cookie via `POST /api/auth/login`.

## 5. Error Handling, Security & Testing
- **Error Handling**: 45s upstream timeout, structured error strings for invalid JSON or unknown server/tool, clean process-group shutdown on `SIGINT`/`SIGTERM`, atomic config writes.
- **Security**: SHA-256 hashed tokens in SQLite, `0600` `auth.json`, constant-time password verification, zero raw secrets in logs.
- **Testing**: `node:test` + `tsx` suites covering OAuth 2.1 + 300s grace + restart persistence, schema sanitizer, all 5 `agy` tools, unified `mcp` router against mock `stdio`/`http` upstreams, local vs remote API auth, and daemon PID lifecycle; plus `pnpm typecheck`, `pnpm build`, live browser QA, and `antislop` AFTER audit.
