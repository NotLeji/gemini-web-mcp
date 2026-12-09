import { useCallback, useEffect, useState } from "react";
import { api, ApiUnauthorizedError, type DaemonStatus } from "../lib/api";

interface OverviewPageProps {
  onUnauthorized: () => void;
}

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function OverviewPage({ onUnauthorized }: OverviewPageProps) {
  const [status, setStatus] = useState<DaemonStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await api.status();
      setStatus(data);
      setError(null);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load status");
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 5000);
    return () => clearInterval(id);
  }, [refresh]);

  const copyText = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      // Clipboard unavailable in insecure contexts
    }
  };

  const handleKill = async (taskId: string) => {
    try {
      await api.killTask(taskId);
      void refresh();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to kill task");
    }
  };

  if (loading) {
    return (
      <div className="m3-card p-8 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
        Loading gateway telemetry...
      </div>
    );
  }

  if (error || !status) {
    return (
      <div
        role="alert"
        className="p-6 rounded-3xl flex items-center justify-between gap-4"
        style={{ background: "var(--m3-error-container)", color: "var(--m3-on-error-container)" }}
      >
        <span>{error || "Gateway status unavailable"}</span>
        <button type="button" onClick={() => void refresh()} className="m3-btn-tonal text-sm">
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold m-0">Gateway Overview</h1>
          <p className="text-sm m-0 mt-1" style={{ color: "var(--m3-on-surface-variant)" }}>
            Single-runtime MCP bridge exposing 6 fixed tools to Gemini Web.
          </p>
        </div>
        <button type="button" onClick={() => void refresh()} className="m3-btn-tonal text-sm">
          Refresh Now
        </button>
      </header>

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="m3-card p-5">
          <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--m3-on-surface-variant)" }}>
            Daemon Status
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: "var(--m3-secondary)" }} />
            <span className="text-2xl font-bold">Online</span>
          </div>
          <div className="mt-1 font-mono text-xs" style={{ color: "var(--m3-on-surface-variant)" }}>
            PID {status.pid} / Uptime {formatUptime(status.uptimeSec)}
          </div>
        </div>

        <div className="m3-card p-5">
          <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--m3-on-surface-variant)" }}>
            Active Sessions
          </div>
          <div className="mt-2 text-3xl font-bold">{status.activeSessions}</div>
          <div className="mt-1 text-xs" style={{ color: "var(--m3-on-surface-variant)" }}>
            30 min soft Mcp-Session-Id window
          </div>
        </div>

        <div className="m3-card p-5">
          <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--m3-on-surface-variant)" }}>
            Upstream Servers
          </div>
          <div className="mt-2 text-3xl font-bold">
            {status.connectedUpstreams} / {status.upstreamCount}
          </div>
          <div className="mt-1 text-xs" style={{ color: "var(--m3-on-surface-variant)" }}>
            Connected lazily on first tool call
          </div>
        </div>

        <div className="m3-card p-5">
          <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--m3-on-surface-variant)" }}>
            Running Tasks
          </div>
          <div className="mt-2 text-3xl font-bold">{status.runningTasks.length}</div>
          <div className="mt-1 text-xs" style={{ color: "var(--m3-on-surface-variant)" }}>
            Detached PTY background commands
          </div>
        </div>
      </section>

      <section className="m3-card p-6 flex flex-col gap-4">
        <h2 className="text-lg font-bold m-0">MCP Endpoints</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="m3-surface-low p-4 flex flex-col gap-2">
            <div className="text-xs font-semibold" style={{ color: "var(--m3-on-surface-variant)" }}>
              Local Loopback Endpoint
            </div>
            <div className="font-mono text-sm break-all">{status.localMcpUrl}</div>
            <div>
              <button
                type="button"
                onClick={() => void copyText("local", status.localMcpUrl)}
                className="m3-btn-tonal text-xs"
              >
                {copied === "local" ? "Copied" : "Copy Local URL"}
              </button>
            </div>
          </div>

          <div className="m3-surface-low p-4 flex flex-col gap-2">
            <div className="text-xs font-semibold" style={{ color: "var(--m3-on-surface-variant)" }}>
              Public HTTPS Endpoint (for Gemini Web)
            </div>
            <div className="font-mono text-sm break-all">
              {status.publicMcpUrl || "Not configured yet (set Public Base URL in Settings)"}
            </div>
            {status.publicMcpUrl && (
              <div>
                <button
                  type="button"
                  onClick={() => void copyText("public", status.publicMcpUrl)}
                  className="m3-btn-primary text-xs"
                >
                  {copied === "public" ? "Copied" : "Copy Public URL"}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="m3-card p-6 flex flex-col gap-4">
        <h2 className="text-lg font-bold m-0">Running Background Tasks</h2>
        {status.runningTasks.length === 0 ? (
          <div className="m3-surface-low p-5 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
            No active background shell commands. Long-running run_command tasks appear here with a Kill action.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {status.runningTasks.map((task) => (
              <div
                key={task.taskId}
                className="m3-surface-low p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-mono text-sm font-semibold truncate">{task.command}</div>
                  <div className="font-mono text-xs mt-1" style={{ color: "var(--m3-on-surface-variant)" }}>
                    {task.taskId} / started {new Date(task.startedAt).toLocaleTimeString()}
                  </div>
                </div>
                <button type="button" onClick={() => void handleKill(task.taskId)} className="m3-btn-danger text-xs">
                  Kill Task
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
