import { useCallback, useEffect, useState } from "react";
import { api, ApiUnauthorizedError, type DaemonStatus, type UpstreamServerItem } from "../lib/api";
import { copyToClipboard } from "../lib/clipboard";
import { ConfirmButton } from "../components/ConfirmButton";
import { CopyIcon } from "../components/Icons";
import type { NavPage } from "../components/NavRail";
import { SignalPatchBay } from "../components/SignalPatchBay";

interface OverviewPageProps {
  onNavigate: (page: NavPage) => void;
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

export function OverviewPage({ onNavigate, onUnauthorized }: OverviewPageProps) {
  const [status, setStatus] = useState<DaemonStatus | null>(null);
  const [servers, setServers] = useState<UpstreamServerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [statusData, serversData] = await Promise.all([api.status(), api.servers()]);
      setStatus(statusData);
      setServers(serversData.servers);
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
    setActionError(null);
    const ok = await copyToClipboard(value);
    setCopied(ok ? label : `${label}-manual`);
    setTimeout(() => setCopied(null), 2000);
  };

  const handleKill = async (taskId: string) => {
    setActionError(null);
    try {
      await api.killTask(taskId);
      await refresh();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setActionError(err instanceof Error ? err.message : "Failed to terminate background task");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <header data-stagger className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="type-bus-label mb-1">Single-Runtime Gateway</div>
          <h1 className="type-display">Gateway Overview</h1>
        </div>
        <button type="button" onClick={() => void refresh()} className="btn-ghost px-3 sm:px-4 text-xs sm:text-sm shrink-0">
          Refresh
        </button>
      </header>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5" aria-busy="true">
          <div className="lg:col-span-5 bay-panel p-6 flex flex-col gap-4">
            <div className="h-4 w-28 rounded bay-socket" />
            <div className="h-10 w-40 rounded bay-socket" />
            <div className="h-24 w-full rounded bay-well" />
          </div>
          <div className="lg:col-span-7 bay-panel p-6 flex flex-col gap-3">
            <div className="h-4 w-36 rounded bay-socket" />
            <div className="h-56 w-full rounded bay-well" />
          </div>
        </div>
      ) : error || !status ? (
        <div
          role="alert"
          className="bay-panel p-6 flex flex-wrap items-center justify-between gap-4"
          style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)", borderColor: "var(--danger)" }}
        >
          <span className="text-sm font-medium">{error || "Gateway status unavailable"}</span>
          <button type="button" onClick={() => void refresh()} className="btn-ghost text-sm">
            Retry
          </button>
        </div>
      ) : (
        <>
          {actionError && (
            <div
              role="alert"
              className="px-4 py-3 rounded-[12px] text-sm font-medium flex flex-wrap items-center justify-between gap-3"
              style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)" }}
            >
              <span>{actionError}</span>
              <button type="button" onClick={() => setActionError(null)} className="btn-ghost text-xs">
                Dismiss
              </button>
            </div>
          )}

          <div data-stagger className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <section
              aria-label="Daemon telemetry readout"
              className="lg:col-span-5 lg:col-start-1 lg:row-start-1 bay-panel p-4 sm:p-5 flex flex-col gap-3.5"
            >
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b" style={{ borderColor: "var(--line)" }}>
                <span className="type-bus-label">Daemon Health</span>
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold"
                  style={{ background: "var(--signal-soft)", color: "var(--on-signal-soft)" }}
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: "var(--signal)" }} />
                  Online
                </span>
              </div>

              <div className="flex flex-wrap items-baseline justify-between gap-2 sm:block">
                <div>
                  <div className="type-bus-label mb-0.5">Uptime</div>
                  <div className="type-datum">{formatUptime(status.uptimeSec)}</div>
                </div>
                <div className="font-mono text-xs sm:mt-1" style={{ color: "var(--muted)" }}>
                  PID {status.pid} / Port {status.port}
                </div>
              </div>

              <dl className="m-0 grid grid-cols-3 gap-2 pt-2.5 border-t sm:flex sm:flex-col sm:gap-0" style={{ borderColor: "var(--line)" }}>
                <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface-low)] px-2.5 py-2 sm:bg-transparent sm:border-0 sm:rounded-none sm:px-0 sm:py-1.5 sm:flex sm:items-center sm:justify-between sm:gap-3">
                  <dt className="text-[11px] sm:text-sm truncate" style={{ color: "var(--muted)" }}>Sessions</dt>
                  <dd className="m-0 font-mono text-sm font-semibold mt-0.5 sm:mt-0">{status.activeSessions}</dd>
                </div>
                <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface-low)] px-2.5 py-2 sm:bg-transparent sm:border-0 sm:border-t sm:border-[var(--line)] sm:rounded-none sm:px-0 sm:py-1.5 sm:flex sm:items-center sm:justify-between sm:gap-3">
                  <dt className="text-[11px] sm:text-sm truncate" style={{ color: "var(--muted)" }}>Upstreams</dt>
                  <dd className="m-0 font-mono text-sm font-semibold mt-0.5 sm:mt-0">
                    {status.connectedUpstreams} / {status.upstreamCount}
                  </dd>
                </div>
                <div className="rounded-[12px] border border-[var(--line)] bg-[var(--surface-low)] px-2.5 py-2 sm:bg-transparent sm:border-0 sm:border-t sm:border-[var(--line)] sm:rounded-none sm:px-0 sm:py-1.5 sm:flex sm:items-center sm:justify-between sm:gap-3">
                  <dt className="text-[11px] sm:text-sm truncate" style={{ color: "var(--muted)" }}>PTY Tasks</dt>
                  <dd className="m-0 font-mono text-sm font-semibold mt-0.5 sm:mt-0">{status.runningTasks.length}</dd>
                </div>
              </dl>
            </section>

            <div className="lg:col-span-7 lg:col-start-6 lg:row-start-1 lg:row-span-2 min-w-0">
              <SignalPatchBay status={status} servers={servers} onNavigate={onNavigate} />
            </div>

            <section
              aria-label="Local Loopback Endpoint"
              className="lg:col-span-5 lg:col-start-1 lg:row-start-2 bay-panel p-4 sm:p-5 flex flex-col gap-2.5"
            >
              <div className="type-bus-label">Local Loopback Endpoint</div>
              <div className="bay-socket px-3 py-2 font-mono text-xs sm:text-sm break-all select-all">
                {status.localMcpUrl}
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => void copyText("local", status.localMcpUrl)}
                  className="btn-ghost text-xs"
                >
                  <CopyIcon copied={copied === "local"} />
                  <span>
                    {copied === "local"
                      ? "Copied Local URL"
                      : copied === "local-manual"
                        ? "Select URL & Ctrl+C"
                        : "Copy Local URL"}
                  </span>
                </button>
              </div>
            </section>
          </div>

          <section
            data-stagger
            aria-label="Public HTTPS Endpoint"
            className="bay-panel p-4 sm:p-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3"
            style={{ borderColor: status.publicMcpUrl ? "var(--accent)" : "var(--line)" }}
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <span className="type-bus-label">Public HTTPS Endpoint (Gemini Web Connector)</span>
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold"
                  style={{
                    background: status.publicMcpUrl ? "var(--accent-soft)" : "var(--surface-well)",
                    color: status.publicMcpUrl ? "var(--on-accent-soft)" : "var(--muted)",
                  }}
                >
                  {status.publicMcpUrl ? "Configured" : "Unset"}
                </span>
              </div>
              <div
                className={`bay-socket px-3.5 py-2.5 font-mono text-xs sm:text-sm ${
                  status.publicMcpUrl ? "break-all select-all" : "break-words"
                }`}
              >
                {status.publicMcpUrl || "Set Public Base URL in Settings to expose over HTTPS"}
              </div>
            </div>
            <div className="shrink-0">
              {status.publicMcpUrl ? (
                <button
                  type="button"
                  onClick={() => void copyText("public", status.publicMcpUrl)}
                  className="btn-latch text-xs w-full sm:w-auto"
                >
                  <CopyIcon copied={copied === "public"} />
                  <span>
                    {copied === "public"
                      ? "Copied Public URL"
                      : copied === "public-manual"
                        ? "Select URL & Ctrl+C"
                        : "Copy Public URL"}
                  </span>
                </button>
              ) : (
                <button type="button" onClick={() => onNavigate("settings")} className="btn-latch text-xs w-full sm:w-auto">
                  Configure Public URL
                </button>
              )}
            </div>
          </section>

          <section data-stagger className="bay-panel p-4 sm:p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b" style={{ borderColor: "var(--line)" }}>
              <div>
                <h2 className="text-base sm:text-lg font-bold">Running Background Tasks</h2>
                <p className="text-xs m-0 mt-0.5" style={{ color: "var(--muted)" }}>
                  Detached PTY shell commands exceeding the smart hold window.
                </p>
              </div>
              <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                {status.runningTasks.length} active
              </span>
            </div>

            {status.runningTasks.length === 0 ? (
              <div className="bay-well p-4 text-sm" style={{ color: "var(--muted)" }}>
                No active background shell commands. Long-running <code className="font-mono text-xs">run_command</code> tasks appear here with a guarded Kill control.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {status.runningTasks.map((task) => (
                  <div
                    key={task.taskId}
                    className="bay-well p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-sm font-semibold break-all">{task.command}</div>
                      <div className="font-mono text-xs mt-1" style={{ color: "var(--muted)" }}>
                        {task.taskId} / started {new Date(task.startedAt).toLocaleTimeString()}
                      </div>
                    </div>
                    <ConfirmButton
                      label="Kill Task"
                      confirmLabel="Confirm Kill"
                      busyLabel="Stopping..."
                      onConfirm={() => handleKill(task.taskId)}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
