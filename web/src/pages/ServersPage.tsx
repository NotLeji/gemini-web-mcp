import { useCallback, useEffect, useState } from "react";
import { InspectToolsModal } from "../components/InspectToolsModal";
import { ServerModal } from "../components/ServerModal";
import { api, ApiUnauthorizedError, type ServerTestResult, type UpstreamServerItem } from "../lib/api";

interface ServersPageProps {
  onUnauthorized: () => void;
}

function statusPillColors(status: UpstreamServerItem["status"]): { bg: string; fg: string } {
  if (status === "connected") {
    return { bg: "var(--m3-secondary-container)", fg: "var(--m3-on-secondary-container)" };
  }
  if (status === "offline" || status === "error") {
    return { bg: "var(--m3-error-container)", fg: "var(--m3-on-error-container)" };
  }
  return { bg: "var(--m3-tertiary-container)", fg: "var(--m3-on-tertiary-container)" };
}

export function ServersPage({ onUnauthorized }: ServersPageProps) {
  const [servers, setServers] = useState<UpstreamServerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<UpstreamServerItem | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectResult, setInspectResult] = useState<ServerTestResult | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.servers();
      setServers(data.servers);
      setError(null);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load servers");
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (id: string, server: Record<string, unknown>, isEdit: boolean) => {
    if (isEdit) {
      await api.updateServer(id, server);
    } else {
      await api.createServer(id, server);
    }
    await load();
  };

  const handleToggle = async (srv: UpstreamServerItem) => {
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
      setError(err instanceof Error ? err.message : "Failed to toggle server");
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteServer(id);
      await load();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to delete server");
    }
  };

  const handleInspect = async (id: string) => {
    setInspectId(id);
    setInspectLoading(true);
    setInspectResult(null);
    try {
      const result = await api.testServer(id);
      setInspectResult(result);
      await load();
    } catch (err) {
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

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold m-0">Upstream MCP Servers</h1>
          <p className="text-sm m-0 mt-1" style={{ color: "var(--m3-on-surface-variant)" }}>
            Add, toggle, or hot-reload standalone stdio and HTTP MCP servers behind the unified mcp tool.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
          className="m3-btn-primary text-sm"
        >
          Add Server
        </button>
      </header>

      {error && (
        <div
          role="alert"
          className="p-4 rounded-2xl text-sm flex items-center justify-between"
          style={{ background: "var(--m3-error-container)", color: "var(--m3-on-error-container)" }}
        >
          <span>{error}</span>
          <button type="button" onClick={() => void load()} className="m3-btn-tonal text-xs">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="m3-card p-8 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
          Loading configured upstream servers...
        </div>
      ) : servers.length === 0 ? (
        <div className="m3-card p-8 flex flex-col items-start gap-3">
          <h2 className="text-lg font-bold m-0">No upstream servers configured</h2>
          <p className="text-sm m-0" style={{ color: "var(--m3-on-surface-variant)" }}>
            Native file and shell tools are already active. Add an upstream MCP server to expose it via the mcp router without re-approving Gemini permissions.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
            className="m3-btn-primary text-sm"
          >
            Add First Server
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {servers.map((srv) => {
            const colors = statusPillColors(srv.status);
            return (
              <article key={srv.id} className="m3-card p-5 flex flex-col gap-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-lg font-bold font-mono m-0">{srv.id}</h2>
                      <span
                        className="px-3 py-1 rounded-full text-xs font-semibold"
                        style={{ background: colors.bg, color: colors.fg }}
                      >
                        {srv.status}
                      </span>
                      <span
                        className="px-3 py-1 rounded-full text-xs font-medium"
                        style={{ background: "var(--m3-surface-container)", color: "var(--m3-on-surface-variant)" }}
                      >
                        {srv.transport}
                      </span>
                      {!srv.enabled && (
                        <span
                          className="px-3 py-1 rounded-full text-xs font-medium"
                          style={{ background: "var(--m3-surface-high)", color: "var(--m3-on-surface-variant)" }}
                        >
                          disabled
                        </span>
                      )}
                    </div>
                    {srv.description && (
                      <p className="text-sm m-0 mt-1.5" style={{ color: "var(--m3-on-surface-variant)" }}>
                        {srv.description}
                      </p>
                    )}
                    <div className="font-mono text-xs mt-2 break-all" style={{ color: "var(--m3-on-surface-variant)" }}>
                      {srv.transport === "stdio"
                        ? `${srv.command ?? ""} ${srv.args.join(" ")}`.trim()
                        : srv.url ?? ""}
                    </div>
                    {srv.lastError && (
                      <div className="font-mono text-xs mt-1.5" style={{ color: "var(--m3-error)" }}>
                        {srv.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => void handleInspect(srv.id)} className="m3-btn-primary text-xs">
                      Test &amp; Inspect
                    </button>
                    <button type="button" onClick={() => void handleToggle(srv)} className="m3-btn-tonal text-xs">
                      {srv.enabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(srv);
                        setModalOpen(true);
                      }}
                      className="m3-btn-tonal text-xs"
                    >
                      Edit
                    </button>
                    <button type="button" onClick={() => void handleDelete(srv.id)} className="m3-btn-danger text-xs">
                      Delete
                    </button>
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
