# Repository Guidelines

## Project Overview
`gemini-web-mcp` (CLI command: `gwmcp`) is a self-hosted, single-runtime Node.js/TypeScript MCP gateway for Google Gemini Web (`gemini.google.com` Custom Connectors). It exposes a fixed 7-tool surface (5 native `agy` local tools, `inspect_image`, plus 1 unified `mcp` upstream router) so Gemini Web requires only one-time tool permission approval even as upstream MCP servers are added or toggled, paired with a detached background CLI daemon and an embedded **Gemini Patch Desk** Web UI.

## Architecture & Data Flow
One Express 5 HTTP server (`src/server.ts`) serves OAuth 2.1, stateless Streamable HTTP `/mcp`, ephemeral capability route `GET /media/:file`, REST/SSE `/api/*`, and the pre-built SPA at `/web/`. See `docs/architecture.md` for Mermaid diagrams.

- `src/config/`: Zod-validated config loader/atomic saver (`~/.gemini-web-mcp/config.json`) covering upstreams, `commandGuard`, `context` (description injection, read budget, `allowLegacyEditFallback`), and `media` (delivery mode `url`/`inline`/`both`, max width, JPEG quality, TTL, cache caps), plus `0600` Owner Password store (`~/.gemini-web-mcp/auth.json`).
- `src/db/`: Built-in `node:sqlite` (`DatabaseSync`, WAL mode) store (`~/.gemini-web-mcp/state.db`) for SHA-256 hashed OAuth clients/codes/tokens and bounded `activity_log` (last 500 calls).
- `src/oauth/`: OAuth 2.1 + PKCE `S256` + Dynamic Client Registration (RFC 9728 / RFC 8414 / RFC 7591), Owner Password `/oauth/approve` page, 30-day access/refresh tokens, and 300s concurrent refresh-token rotation grace (`COALESCE(rotated_at, ?)`).
- `src/mcp/`: Stateless `StreamableHTTPServerTransport` `/mcp` handler (`mcp-handler.ts`: `POST /mcp`, `DELETE /mcp`, and `GET /mcp` SSE keep-alive stream), 7 sanitized tool schemas (`tool-definitions.ts`, switching `edit_file` schema on `allowLegacyEditFallback`, forcing `url` mode for `inspect_image`), recursive `sanitizeGeminiSchema()` (`schema-sanitizer.ts`), rolling soft/hard read budget (`read-budget.ts`), and cached `GEMINI.md` / `SKILL.md` + upstream summary builder (`instructions.ts`, exporting `capSection` and `splitRulesAndSkills`).
- `src/media/`: Pure-`Buffer` image dimension parser and stdin/stdout `magick`/`ffmpeg` pipe optimizer (`image-optimizer.ts`), plus bounded in-memory TTL `MediaStore`, `GET /media/:file` capability route, and `materializeMediaBlocks()` (`media-store.ts`) converting `image`/`resource` MCP blocks into ephemeral URLs (with unique `/tmp/gwmcp-<id>.<ext>` sandbox `curl` + `view_file` instructions), inline MCP `ImageContent`, or both.
- `src/security/`: Environment secret/tunnel stripping and safe git config injection (`env.ts`), plus shell command guard (`guard/parse.ts` failing closed on out-of-range `\U` escapes, `guard/rules.ts`, `guard/classify.ts` with `enforce`/`audit`/`off` modes).
- `src/tools/`: Native `agy` file tools (`file-tools.ts` + `hashline.ts`: `LINE#HASH|content` paginated reads, multimodal binary sniffing, atomic bottom-up hashline `edit_file` with opt-in legacy `Target`/`Replacement` fallback and CRLF preservation), UTF-8 middle truncation (`truncate.ts`), detached PTY command runner (`command-runner.ts` + `pty-helpers.ts`: 45s smart hold with cleared `raceWithTimeout` timers, process-group `SIGKILL`, stdin `EPIPE` guard), and unified `mcp` router (`mcp-router.ts`).
- `src/aggregator/`: Lazy-connected `stdio` and Streamable `http` upstream MCP client manager (`manager.ts`) with stderr ring-buffer draining, fast transport error rejection, 45s call timeouts, `isError` propagation, and zero-reconnect hot reload.
- `src/api/`: Direct loopback bypass vs 30-day HMAC-SHA256 remote session cookie middleware (`auth-middleware.ts`, `SESSION_TTL_MS`), REST CRUD + disconnect-safe `/api/events` SSE activity stream (`routes.ts`).
- `src/sse.ts`: Shared SSE keep-alive stream helper (`openSseStream`: `text/event-stream`, `no-transform`, `X-Accel-Buffering: no`, periodic `: ping`, idempotent disconnect cleanup) used by `GET /mcp` and `GET /api/events`.
- `src/cli/`: Detached background daemon lifecycle (`daemon.ts`: stale PID auto-clean, `/api/status` PID ownership verification, `SIGTERM` -> 3s -> `SIGKILL`), `@clack/prompts` post-launch menu (`menu.ts`), and subcommand dispatcher (`index.ts`).
- `web/`: React 19 + TypeScript + Vite + Tailwind CSS v4 + GSAP **Gemini Patch Desk** SPA compiled to `dist/web/` (`base: "/web/"`), with offline self-hosted `Archivo` + `IBM Plex Mono` fonts (`web/src/fonts/`).

## Key Directories
- `bin/`: Executable CLI shim (`bin/gwmcp.js`) and Node SQLite experimental warning silencer (`bin/silence-sqlite-warning.js`).
- `src/`: Server TypeScript modules with colocated `*.test.ts` suites.
- `web/`: Frontend SPA (`web/src/components/`, `web/src/pages/`, `web/src/lib/`, `web/src/styles/tokens.css`, `web/src/fonts/`).
- `docs/`: Public design spec (`docs/superpowers/specs/2026-12-09-gemini-web-mcp-design.md`) and Mermaid architecture docs (`docs/architecture.md`).
- `DESIGN.md`: Gemini Patch Desk visual direction, contrast-verified Daylight/Night Room tokens, and motion language.

## Development Commands
```bash
pnpm install          # Install server dependencies
pnpm --dir web install # Install Web UI dependencies
pnpm typecheck        # Type-check server and web TypeScript projects
pnpm test             # Run all 54 Node built-in tests across 17 suites via tsx
pnpm build            # Clean and build server (dist/) and Web UI (dist/web/)
pnpm dev:server       # Run server in foreground watch mode
pnpm dev:web          # Run Vite dev server proxying /api, /mcp, /oauth
node bin/gwmcp.js     # Launch detached daemon and interactive menu (or systemctl --user restart gwmcp.service if managed by systemd)
```

## Code Conventions & Common Patterns
- **Strict TypeScript**: `"strict": true`, `"noUnusedLocals": true`, `"noUnusedParameters": true`, ESM (`"type": "module"`, `.js` extensions in server imports). Zero `any`; use `unknown` with narrowing.
- **Focused Modules**: Keep modules and React components focused on a single responsibility; extract pure helpers/definitions (e.g., `tool-definitions.ts`, `pty-helpers.ts`, `useDialogFocus.ts`) when a file grows beyond one concern.
- **YAGNI & Built-ins First**: Prefer Node.js built-ins (`node:sqlite`, `node:crypto`, `node:test`, `node:fs`, `node:net`) over extra dependencies.
- **UI & Copy**: English only in code, comments, commits, and public docs. Zero em dashes (`\u2014`) in UI copy or `DESIGN.md`. Destructive Web UI actions use inline two-step `ConfirmButton`.
- **Verification Gate**: Every code change must pass `pnpm typecheck`, `pnpm test`, and `pnpm build` before committing.

## Important Files
- `src/server.ts`: Express 5 app factory (`createApp`), server startup (`startServer`), and `--port` CLI entrypoint.
- `src/mcp/mcp-handler.ts` & `src/mcp/tool-definitions.ts`: Fixed 7-tool `/mcp` dispatcher, read-budget enforcement, and sanitized schemas.
- `src/tools/file-tools.ts` & `src/tools/hashline.ts`: `LINE#HASH|content` reader, atomic hashline editor, and opt-in legacy replacement fallback.
- `src/media/media-store.ts` & `src/media/image-optimizer.ts`: Ephemeral TTL media cache, `/media/:file` router, and `magick`/`ffmpeg` downscaling pipeline.
- `src/security/guard/classify.ts`: Command Guard classifier (`enforce`/`audit`/`off`) for `run_command`.
- `src/aggregator/manager.ts`: Upstream `stdio`/`http` MCP lifecycle, stderr draining, and hot reload.
- `src/oauth/provider.ts`: OAuth 2.1 + PKCE `S256` + 300s concurrent refresh grace.
- `src/api/auth-middleware.ts`: Loopback vs proxied remote session cookie guard.
- `web/src/components/SignalPatchBay.tsx`, `web/src/components/MediaSettingsCard.tsx`, & `web/src/components/ContextBudgetCard.tsx`: Live SVG patch bay and media/context/edit-fallback settings controls.

## Runtime & Tooling Preferences
- **Node.js**: `>= 22.19` (tested on Node 24) with built-in `node:sqlite`.
- **Package Manager**: `pnpm`.
- **Testing**: Built-in `node:test` + `node:assert/strict` run via `tsx --test --test-concurrency=1`.

## Security & Privacy Rules
1. **Schema Sanitizer**: Every schema returned by `tools/list` and `mcp(Action="list_tools")` MUST pass through `sanitizeGeminiSchema()`.
2. **Secret Hygiene**: Never log or commit raw OAuth tokens, auth codes, Owner Password, emails, personal usernames, tailnet hostnames, or `private.md`. Store only SHA-256 hashes in `state.db`; keep `auth.json` at mode `0600`; compare Owner Password with `crypto.timingSafeEqual`.
3. **Remote Auth Gate**: Only direct loopback requests (`127.0.0.1` / `::1` with zero proxy forwarding headers) bypass Web UI login. Proxied requests require a 30-day HMAC-signed `HttpOnly`, `SameSite=Lax` (`Secure` over HTTPS) cookie (`SESSION_TTL_MS`).
4. **Clean Git Tree**: Keep `Plan/`, `private.md`, `.superpowers/`, `anti-slop/`, `*.db`, and `*.log` gitignored. Use Conventional Commits (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`).
