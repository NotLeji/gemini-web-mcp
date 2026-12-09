import { useCallback, useEffect, useState } from "react";
import { ConfirmButton } from "../components/ConfirmButton";
import { InspectToolsModal } from "../components/InspectToolsModal";
import { ServerModal } from "../components/ServerModal";
import { api, ApiUnauthorizedError, type ServerTestResult, type UpstreamServerItem } from "../lib/api";

interface ServersPageProps {
  onUnauthorized: () => void;
}

function statusPillColors(status: UpstreamServerItem["status"], enabled: boolean): { bg: string; fg: string } {
  if (!enabled) {
    return { bg: "var(--surface-well)", fg: "var(--muted)" };
  }
  if (status === "connected") {
    return { bg: "var(--signal-soft)", fg: "var(--on-signal-soft)" };
  }
  if (status === "offline" || status === "error") {
    return { bg: "var(--danger-soft)", fg: "var(--on-danger-soft)" };
  }
  return { bg: "var(--warn-soft)", fg: "var(--on-warn-soft)" };
}

export function ServersPage({ onUnauthorized }: ServersPageProps) {
  const [servers, setServers] = useState<UpstreamServerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UpstreamServerItem | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectResult, setInspectResult] = useState<ServerTestResult | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.servers();
      setServers(data.servers);
      setLoadError(null);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setLoadError(err instanceof Error ? err.message : "Failed to load servers");
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (id: string, server: Record<string, unknown>, isEdit: boolean) => {
    try {
      if (isEdit) {
        await api.updateServer(id, server);
      } else {
        await api.createServer(id, server);
      }
      await load();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        setModalOpen(false);
        onUnauthorized();
        return;
      }
      throw err;
    }
  };

  const handleToggle = async (srv: UpstreamServerItem) => {
    setActionError(null);
    try {
      await api.updateServer(srv.id, {
        enabled: !srv.enabled,
        transport: srv.transport,
        description: srv.description || undefined,
        command: srv.command,
        args: srv.args,
        env: srv.env,
        cwd: srv.cwd,
        url: srv.url,
        headers: srv.headers,
        timeoutMs: srv.timeoutMs,
      });
      await load();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setActionError(err instanceof Error ? err.message : "Failed to toggle server");
    }
  };

  const handleDelete = async (id: string) => {
    setActionError(null);
    try {
      await api.deleteServer(id);
      await load();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setActionError(err instanceof Error ? err.message : "Failed to delete server");
    }
  };

  const handleInspect = async (id: string) => {
    setActionError(null);
    setInspectId(id);
    setInspectLoading(true);
    setInspectResult(null);
    try {
      const result = await api.testServer(id);
      setInspectResult(result);
      await load();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        setInspectId(null);
        onUnauthorized();
        return;
      }
      setInspectResult({
        ok: false,
        status: "error",
        tools: [],
        error: err instanceof Error ? err.message : "Probe failed",
      });
    } finally {
      setInspectLoading(false);
    }
  };

  const connectedCount = servers.filter((s) => s.enabled && s.status === "connected").length;
  const disabledCount = servers.filter((s) => !s.enabled).length;

  return (
    <div className="flex flex-col gap-6">
      <header data-stagger className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="type-bus-label mb-1">Multiplexer Rack</div>
          <h1 className="type-display">Upstream MCP Servers</h1>
          <p className="text-sm m-0 mt-2 max-w-2xl" style={{ color: "var(--muted)" }}>
            Hot-reload stdio and Streamable HTTP servers behind the single <code className="font-mono text-xs">mcp</code> jack without re-approving Gemini Web.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
          className="btn-latch text-sm"
        >
          Add Server
        </button>
      </header>

      <div
        data-stagger
        className="bay-well px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-mono"
      >
        {loading ? (
          <span style={{ color: "var(--muted)" }}>Scanning upstream registry...</span>
        ) : (
          <>
            <span>{servers.length} configured</span>
            <div className="flex flex-wrap items-center gap-4" style={{ color: "var(--muted)" }}>
              <span>{connectedCount} connected</span>
              <span>{disabledCount} disabled</span>
            </div>
          </>
        )}
      </div>

      {actionError && (
        <div
          role="alert"
          className="p-4 rounded-[12px] text-sm font-medium flex flex-wrap items-center justify-between gap-3"
          style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)" }}
        >
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="btn-ghost text-xs">
            Dismiss
          </button>
        </div>
      )}

      {loading ? (
        <div className="bay-panel p-6 flex flex-col gap-3" aria-busy="true">
          <div className="h-5 w-44 rounded bay-socket" />
          <div className="h-14 w-full rounded bay-well" />
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="bay-panel p-6 flex flex-wrap items-center justify-between gap-4"
          style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)", borderColor: "var(--danger)" }}
        >
          <span className="text-sm font-medium">{loadError}</span>
          <button type="button" onClick={() => void load()} className="btn-ghost text-sm">
            Retry
          </button>
        </div>
      ) : servers.length === 0 ? (
        <div data-stagger className="bay-panel p-6 sm:p-8 flex flex-col items-start gap-3">
          <h2 className="text-lg font-bold">No upstream servers patched</h2>
          <p className="text-sm m-0 max-w-xl" style={{ color: "var(--muted)" }}>
            The 5 native file and shell tools are already active. Add an upstream MCP server to route its tools through the unified <code className="font-mono text-xs">mcp</code> multiplexer.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
            className="btn-latch text-sm mt-1"
          >
            Patch First Server
          </button>
        </div>
      ) : (
        <div data-stagger className="flex flex-col gap-3">
          {servers.map((srv) => {
            const colors = statusPillColors(srv.status, srv.enabled);
            return (
              <article key={srv.id} className="bay-panel p-5 flex flex-col gap-4">
                <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold font-mono">{srv.id}</h2>
                      <span
                        className="px-2.5 py-0.5 rounded-full text-xs font-semibold"
                        style={{ background: colors.bg, color: colors.fg }}
                      >
                        {srv.enabled ? srv.status : "disabled"}
                      </span>
                      <span
                        className="px-2.5 py-0.5 rounded-[8px] font-mono text-xs"
                        style={{ background: "var(--surface-well)", color: "var(--muted)" }}
                      >
                        {srv.transport}
                      </span>
                      {srv.toolCount !== null && (
                        <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                          {srv.toolCount} tools
                        </span>
                      )}
                    </div>

                    {srv.description && (
                      <p className="text-sm m-0 mt-2" style={{ color: "var(--muted)" }}>
                        {srv.description}
                      </p>
                    )}

                    <div className="bay-socket px-3 py-2 font-mono text-xs mt-2.5 break-all w-fit max-w-full" style={{ color: "var(--ink)" }}>
                      {srv.transport === "stdio"
                        ? `${srv.command ?? ""} ${srv.args.join(" ")}`.trim()
                        : srv.url ?? ""}
                    </div>

                    {srv.lastError && (
                      <div className="font-mono text-xs mt-2 break-all" style={{ color: "var(--danger)" }}>
                        {srv.lastError}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 shrink-0">
                    <button type="button" onClick={() => void handleInspect(srv.id)} className="btn-ghost text-xs">
                      Test &amp; Inspect
                    </button>
                    <button type="button" onClick={() => void handleToggle(srv)} className="btn-ghost text-xs">
                      {srv.enabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(srv);
                        setModalOpen(true);
                      }}
                      className="btn-ghost text-xs"
                    >
                      Edit
                    </button>
                    <ConfirmButton
                      label="Delete"
                      confirmLabel="Confirm Delete"
                      busyLabel="Deleting..."
                      className="w-full sm:w-auto"
                      onConfirm={() => handleDelete(srv.id)}
                    />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <ServerModal
          initial={editing}
          onClose={() => setModalOpen(false)}
          onSave={handleSave}
        />
      )}

      {inspectId && (
        <InspectToolsModal
          serverId={inspectId}
          loading={inspectLoading}
          result={inspectResult}
          onClose={() => setInspectId(null)}
        />
      )}
    </div>
  );
}
