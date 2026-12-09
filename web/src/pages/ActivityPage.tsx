import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiUnauthorizedError, type ActivityEntry } from "../lib/api";

interface ActivityPageProps {
  onUnauthorized: () => void;
}

export function ActivityPage({ onUnauthorized }: ActivityPageProps) {
  const [items, setItems] = useState<ActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [live, setLive] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.activity(150);
      setItems(data.items);
      setError(null);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load activity");
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void load();
    const es = new EventSource("/api/events");
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener("activity", (event) => {
      try {
        const entry = JSON.parse((event as MessageEvent<string>).data) as ActivityEntry;
        setItems((prev) => [entry, ...prev.filter((p) => p.id !== entry.id)].slice(0, 200));
      } catch {
        // Ignore malformed SSE payload
      }
    });
    return () => {
      es.close();
    };
  }, [load]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.toolName.toLowerCase().includes(q) ||
        item.sessionId.toLowerCase().includes(q) ||
        (item.upstreamServer ?? "").toLowerCase().includes(q) ||
        (item.upstreamTool ?? "").toLowerCase().includes(q),
    );
  }, [items, filter]);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold m-0">Live Tool Activity</h1>
          <p className="text-sm m-0 mt-1" style={{ color: "var(--m3-on-surface-variant)" }}>
            Real-time SSE stream of tool calls persisted in state.db.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            className="px-3 py-1.5 rounded-full text-xs font-semibold"
            style={{
              background: live ? "var(--m3-secondary-container)" : "var(--m3-surface-container)",
              color: live ? "var(--m3-on-secondary-container)" : "var(--m3-on-surface-variant)",
            }}
          >
            {live ? "SSE Connected" : "SSE Reconnecting"}
          </span>
          <button type="button" onClick={() => void load()} className="m3-btn-tonal text-xs">
            Refresh
          </button>
        </div>
      </header>

      <div>
        <label htmlFor="activity-filter" className="sr-only">
          Filter activity
        </label>
        <input
          id="activity-filter"
          className="m3-input"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by tool, upstream server, or session ID..."
        />
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 rounded-2xl text-sm"
          style={{ background: "var(--m3-error-container)", color: "var(--m3-on-error-container)" }}
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="m3-card p-8 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
          Loading recent tool calls...
        </div>
      ) : filtered.length === 0 ? (
        <div className="m3-card p-8 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
          No tool calls recorded yet. Calls from Gemini Web will appear here live.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((item) => {
            const expanded = expandedId === item.id;
            const label = item.upstreamServer
              ? `${item.toolName} (${item.upstreamServer}:${item.upstreamTool ?? "*"})`
              : item.toolName;
            return (
              <article key={item.id} className="m3-card p-4">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : item.id)}
                  className="w-full text-left bg-transparent border-0 p-0 cursor-pointer flex flex-wrap items-center justify-between gap-2"
                  style={{ color: "var(--m3-on-surface)", minHeight: "44px" }}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className="px-2.5 py-0.5 rounded-full text-xs font-semibold"
                      style={{
                        background:
                          item.status === "ok" ? "var(--m3-secondary-container)" : "var(--m3-error-container)",
                        color:
                          item.status === "ok"
                            ? "var(--m3-on-secondary-container)"
                            : "var(--m3-on-error-container)",
                      }}
                    >
                      {item.status}
                    </span>
                    <span className="font-mono text-sm font-semibold">{label}</span>
                  </div>
                  <div className="font-mono text-xs" style={{ color: "var(--m3-on-surface-variant)" }}>
                    {item.durationMs}ms / {new Date(item.timestamp).toLocaleTimeString()}
                  </div>
                </button>

                {expanded && (
                  <div className="mt-3 pt-3 border-t flex flex-col gap-2 text-xs" style={{ borderColor: "var(--m3-outline-variant)" }}>
                    <div className="font-mono" style={{ color: "var(--m3-on-surface-variant)" }}>
                      Session: {item.sessionId}
                    </div>
                    <div>
                      <div className="font-semibold mb-1">Arguments</div>
                      <pre className="m3-surface-low p-3 m-0 overflow-x-auto font-mono">{item.argsSummary}</pre>
                    </div>
                    <div>
                      <div className="font-semibold mb-1">Result Preview</div>
                      <pre className="m3-surface-low p-3 m-0 overflow-x-auto font-mono whitespace-pre-wrap">
                        {item.resultPreview}
                      </pre>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
