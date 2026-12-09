# Repository Guidelines

## Project Overview
`gemini-web-mcp` (CLI command: `gwmcp`) is a self-hosted, single-runtime Node.js/TypeScript MCP gateway for Google Gemini Web (`gemini.google.com` Custom Connectors). It exposes a fixed 6-tool surface (5 native `agy` local tools plus 1 unified `mcp` upstream router) so Gemini Web only requires one-time tool permission approval even as upstream MCP servers are added or toggled, paired with a detached background CLI launcher and an embedded Material You Expressive (M3 Expressive) Web UI.

## Architecture & Module Boundaries
Keep each module focused on a single responsibility with explicit TypeScript interfaces:
- `src/config/`: Zod-validated config loader/atomic saver (`~/.gemini-web-mcp/config.json`) and Owner Password store (`~/.gemini-web-mcp/auth.json`, mode `0600`).
- `src/db/`: Built-in `node:sqlite` database wrapper (`~/.gemini-web-mcp/state.db`) for OAuth clients/tokens (SHA-256 hashed) and bounded tool-call activity logs.
- `src/oauth/`: OAuth 2.1 + PKCE + Dynamic Client Registration (RFC 9728 / RFC 8414 / RFC 7591), Owner Password `/oauth/approve` page, 30-day access tokens, and 300s refresh-token rotation grace window.
- `src/mcp/`: Streamable HTTP `/mcp` router, soft `Mcp-Session-Id` session isolation, Gemini JSON Schema sanitizer, and `GEMINI.md` / `SKILL.md` + active upstream summary instructions builder.
- `src/tools/`: The 5 native `agy` tools (`read_file`, `write_file`, `edit_file`, `run_command` with PTY + 45s smart hold, `manage_task`) and the 1 unified `mcp` router tool.
- `src/aggregator/`: Standalone upstream MCP client manager (`stdio` and `http` transports), lazy on-demand connections, 45s call timeout, offline error isolation, and zero-reconnect hot reload.
- `src/api/`: Express REST API (`/api/*`), live SSE activity stream (`/api/events`), and loopback vs remote Owner Password session middleware.
- `src/cli/`: Detached background daemon launcher (`bin/gwmcp.js`), PID/port lifecycle management, interactive post-launch menu, and direct subcommands (`start`, `stop`, `restart`, `status`, `web`, `logs`, `init`).
- `web/`: React + TypeScript + Vite + Tailwind Material You Expressive dashboard compiled to `dist/web/` and served statically at `/web/`.

## Key Directories
- `bin/`: Executable CLI shim (`bin/gwmcp.js`, `bin/silence-sqlite-warning.js`).
- `src/`: Server, MCP, aggregator, OAuth, API, and CLI TypeScript sources plus colocated `*.test.ts` suites.
- `web/`: React/Vite M3 Expressive frontend (`web/src/components/`, `web/src/pages/`, `web/src/lib/`).
- `docs/superpowers/specs/`: Public architecture design specs.
- `DESIGN.md`: Material You Expressive visual direction (created before UI implementation).

## Development Commands
```bash
pnpm install          # Install dependencies
pnpm typecheck        # Type-check server and web TypeScript projects
pnpm test             # Run all Node built-in test suites via tsx
pnpm build            # Build server (dist/) and React Web UI (dist/web/)
pnpm dev:server       # Run server in foreground watch mode
pnpm dev:web          # Run Vite dev server proxying /api and /mcp
node bin/gwmcp.js     # Launch detached daemon and post-launch interactive menu
```

## Code Conventions & Quality Standards
- **Strict TypeScript**: `"strict": true`, `"noUnusedLocals": true`, `"noUnusedParameters": true`, ESM (`"type": "module"`, `.js` import extensions in server TS). Zero `any`; use `unknown` with narrowing or explicit interfaces.
- **Small Focused Units**: Keep modules and React components under ~250 lines. Extract pure helpers and hooks when a file grows beyond one clear responsibility.
- **No Speculative Abstractions**: Follow YAGNI. Prefer Node.js built-ins (`node:sqlite`, `node:crypto`, `node:test`, `node:fs`) over extra dependencies.
- **Copy & Docs**: English only in code, comments, commit messages, and public docs. Never use em dash (`\u2014`) in UI copy.
- **Formatting & Verification**: Every code change must pass `pnpm typecheck`, `pnpm test`, and `pnpm build` before committing.

## Security & Protocol Invariants
- **Gemini Schema Sanitizer**: Every tool schema returned by `tools/list` MUST pass through `sanitizeGeminiSchema()` (strips `$schema`, `additionalProperties`, `$defs`, `definitions`, `propertyNames`, `$id`, `const`, and >32-bit integer bounds).
- **Token & Secret Hygiene**: Never log raw OAuth tokens, authorization codes, or the Owner Password. Store only SHA-256 hashes in `state.db`. Compare Owner Password using `crypto.timingSafeEqual`. Keep `auth.json` at mode `0600`.
- **Remote Web UI Protection**: Only direct loopback requests (`127.0.0.1` / `::1` without proxy forwarding headers) bypass Web UI login. Any request arriving over a tunnel or proxy MUST authenticate with an `HttpOnly`, `SameSite=Lax` Owner Password session cookie.
- **Clean Process Shutdown**: Stopping the daemon MUST terminate all spawned `stdio` upstream MCP children and active `run_command` process groups without leaving orphan processes.
- **Atomic Config Writes**: Always validate `config.json` with Zod and write atomically (temp file + rename) before hot-reloading upstreams.

## Runtime & Tooling Preferences
- **Node.js**: `>= 22.19` (tested on Node 24) using built-in `node:sqlite`.
- **Package Manager**: `pnpm`.
- **Testing**: Built-in `node:test` + `node:assert/strict` executed with `tsx` (no Jest/Vitest overhead on the server).
- **UI Stack**: React 19 + TypeScript + Vite + Tailwind CSS + M3 Expressive tokens in `DESIGN.md`. Run `antislop` audit in AFTER mode once UI is built.

## Contribution & Privacy Rules
1. **Atomic Commits**: Use Conventional Commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`). Commit cleanly after each finished task.
2. **Clarification**: Ask before modifying behavior when requirements or scope are ambiguous.
3. **No Private Information in Git**: Never commit credentials, OAuth tokens, passwords, emails, personal usernames, tailnet/tunnel hostnames, or `private.md`.
4. **Clean Repository Hygiene**: Never commit local scratchpads, logs, SQLite databases, or private plans (`Plan/`, `private.md`, `.superpowers/`, `*.db`, `*.log`). `AGENTS.md` (containing only public guidelines) is the only committed agent instruction file.
