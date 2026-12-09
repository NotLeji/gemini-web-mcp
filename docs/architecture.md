# Gemini Web MCP Gateway (`gwmcp`) Architecture

This document describes the runtime architecture, OAuth 2.1 authentication flow, MCP 6-tool dispatch pipeline, SQLite persistence schema, and detached daemon lifecycle for `gwmcp`.

## 1. System Architecture

```mermaid
flowchart TD
    Gemini["Google Gemini Web (Custom Connector)"]
    Browser["Operator Browser (Local or Remote)"]
    Tunnel["HTTPS Tunnel (Tailscale Funnel / Cloudflare)"]

    subgraph Daemon["gwmcp Single-Process Server (Node.js 22.19+ / Express 5)"]
        OAuth["OAuth 2.1 + PKCE + DCR (/oauth/*, /.well-known/*)"]
        McpGate["Bearer Token Gate + Soft Mcp-Session-Id (/mcp)"]
        WebGate["Loopback Bypass vs HMAC Cookie Gate (/api/*)"]
        StaticWeb["Pre-built Patch Desk SPA (/web/*)"]

        subgraph Tools["6 Fixed Exposed Tools"]
            FileTools["read_file, write_file, edit_file"]
            CmdTools["run_command (PTY + 45s Hold), manage_task"]
            McpRouter["mcp Router (list_servers, list_tools, call_tool)"]
        end

        Sanitizer["sanitizeGeminiSchema()"]
        Aggregator["UpstreamManager (Lazy Connect + Hot Reload)"]
        Events["SSE Activity Broadcaster (/api/events)"]
    end

    subgraph Storage["~/.gemini-web-mcp/"]
        Config["config.json (Zod + Atomic Rename)"]
        Auth["auth.json (Mode 0600 Owner Password)"]
        Sqlite["state.db (node:sqlite WAL)"]
        PidLog["daemon.pid + daemon.log"]
    end

    subgraph Upstreams["Standalone Upstream MCP Servers"]
        Stdio["stdio MCP Servers"]
        Http["Streamable HTTP MCP Servers"]
    end

    Gemini -->|"HTTPS"| Tunnel
    Browser -->|"Remote HTTPS"| Tunnel
    Browser -->|"Direct Loopback"| WebGate
    Browser -->|"Direct Loopback"| StaticWeb
    Tunnel --> OAuth
    Tunnel --> McpGate
    Tunnel --> WebGate
    Tunnel --> StaticWeb

    McpGate --> Tools
    Tools --> Sanitizer
    McpRouter --> Aggregator
    Aggregator --> Stdio
    Aggregator --> Http

    McpGate --> Events
    Events --> WebGate
    OAuth --> Sqlite
    OAuth --> Auth
    McpGate --> Sqlite
    WebGate --> Config
    WebGate --> Aggregator
    WebGate --> CmdTools
```

## 2. OAuth 2.1 + PKCE + 300s Refresh Grace Flow

```mermaid
sequenceDiagram
    participant Client as Gemini Web / Subagents
    participant Server as gwmcp (/oauth/*)
    participant Owner as Owner Browser
    participant DB as state.db (SHA-256 Hashes)

    Client->>Server: POST /oauth/register (DCR)
    Server->>DB: Save oauth_clients
    Server-->>Client: 201 client_id

    Client->>Server: GET /oauth/authorize (PKCE S256 challenge)
    Server-->>Owner: 302 /oauth/approve?req=pendingId
    Owner->>Server: POST /oauth/approve (Owner Password)
    Server->>DB: Save SHA-256(code)
    Server-->>Client: 302 redirect_uri?code=...&state=...

    Client->>Server: POST /oauth/token (authorization_code + code_verifier)
    Server->>DB: Verify PKCE S256 & consume code
    Server->>DB: Store SHA-256(access_token) & SHA-256(refresh_token)
    Server-->>Client: 200 access_token (30d) + refresh_token (30d)

    Note over Client,DB: Concurrent Gemini Task subagents refresh same token within 300s
    Client->>Server: Subagent A POST /oauth/token (refresh_token R1)
    Server->>DB: Set rotated_at = COALESCE(rotated_at, now)
    Server-->>Client: 200 new pair (A2, R2)

    Client->>Server: Subagent B POST /oauth/token (same R1, +50s)
    Server->>DB: Check (now - rotated_at) <= 300s
    Server-->>Client: 200 new pair (A3, R3)

    Client->>Server: Late reuse POST /oauth/token (R1, >300s)
    Server->>DB: Revoke R1
    Server-->>Client: 400 invalid_grant
```

## 3. Stateless `/mcp` Dispatch & Live Telemetry

```mermaid
sequenceDiagram
    participant Gemini as Gemini Web
    participant MCP as /mcp Handler
    participant Tool as Native Tool / UpstreamManager
    participant DB as state.db
    participant UI as Web UI (/api/events SSE)

    Gemini->>MCP: POST /mcp (Bearer token + optional Mcp-Session-Id)
    MCP->>MCP: Validate Bearer token (401 + RFC 9728 header if invalid)
    MCP->>MCP: Reuse or issue soft Mcp-Session-Id (never 404 on restart)
    MCP->>Tool: Dispatch 1 of 6 fixed tools
    alt Upstream mcp call
        Tool->>Tool: Lazy connect + sanitizeGeminiSchema + 45s timeout
    end
    Tool-->>MCP: ToolResultBlock[] + isError flag
    MCP->>DB: recordActivity() (capped at 500 rows)
    MCP-->>UI: SSE event: activity
    MCP-->>Gemini: JSON-RPC 2.0 response + Mcp-Session-Id header
```

## 4. SQLite Persistence Schema (`state.db`)

```mermaid
erDiagram
    oauth_clients {
        TEXT client_id PK
        TEXT client_name
        TEXT redirect_uris
        INTEGER created_at
    }
    oauth_codes {
        TEXT code_hash PK
        TEXT client_id FK
        TEXT redirect_uri
        TEXT code_challenge
        TEXT scope
        INTEGER expires_at
    }
    oauth_access_tokens {
        TEXT token_hash PK
        TEXT client_id FK
        TEXT scope
        INTEGER expires_at
    }
    oauth_refresh_tokens {
        TEXT token_hash PK
        TEXT client_id FK
        TEXT scope
        INTEGER expires_at
        INTEGER rotated_at
    }
    activity_log {
        TEXT id PK
        INTEGER timestamp
        TEXT session_id
        TEXT tool_name
        TEXT upstream_server
        TEXT upstream_tool
        INTEGER duration_ms
        TEXT status
        TEXT args_summary
        TEXT result_preview
    }

    oauth_clients ||--o{ oauth_codes : issues
    oauth_clients ||--o{ oauth_access_tokens : holds
    oauth_clients ||--o{ oauth_refresh_tokens : rotates
```

## 5. Detached Daemon Lifecycle (`gwmcp`)

```mermaid
stateDiagram-v2
    [*] --> Stopped
    Stopped --> CleanStale : gwmcp start (dead PID in daemon.pid)
    CleanStale --> Spawning : Remove stale daemon.pid
    Stopped --> Spawning : gwmcp start (no PID file)
    Spawning --> Running : /api/status PID matches child PID
    Spawning --> Stopped : Early exit or EADDRINUSE (delete daemon.pid)
    Running --> Stopping : gwmcp stop (verify PID matches /api/status)
    Stopping --> Stopped : SIGTERM -> wait 3s -> SIGKILL + unlink daemon.pid
```
