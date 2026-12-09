import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiUnauthorizedError, type ActivityEntry } from "../lib/api";

interface ActivityPageProps {
  onUnauthorized: () => void;
}

export function ActivityPage({ onUnauthorized }: ActivityPageProps) {
  const [items, setItems] = useState<ActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [paused, setPaused] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api.activity(150);
      setItems(data.items);
      setLoadError(null);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setLoadError(err instanceof Error ? err.message : "Failed to load activity");
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (paused) {
      setLive(false);
      return;
    }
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
  }, [paused]);

  const togglePaused = () => {
    setPaused((prev) => {
      const next = !prev;
      if (!next) {
        void load();
      }
      return next;
    });
  };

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

  const statusTone = paused
    ? { bg: "var(--warn-soft)", fg: "var(--on-warn-soft)", dot: "var(--warn)", text: "Stream Paused" }
    : live
      ? { bg: "var(--signal-soft)", fg: "var(--on-signal-soft)", dot: "var(--signal)", text: "SSE Live" }
      : loading
        ? { bg: "var(--surface-well)", fg: "var(--muted)", dot: "var(--outline)", text: "Connecting..." }
        : { bg: "var(--surface-well)", fg: "var(--muted)", dot: "var(--outline)", text: "SSE Reconnecting" };

  return (
    <div className="flex flex-col gap-5">
      <header data-stagger className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="type-bus-label mb-1">Signal Trace Log</div>
          <h1 className="type-display">Live Tool Activity</h1>
          <p className="text-sm m-0 mt-2" style={{ color: "var(--muted)" }}>
            Real-time SSE stream of tool calls persisted in <code className="font-mono text-xs">state.db</code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold"
            style={{ background: statusTone.bg, color: statusTone.fg }}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: statusTone.dot }} />
            {statusTone.text}
          </span>
          <button
            type="button"
            onClick={togglePaused}
            aria-pressed={paused}
            className={paused ? "btn-latch text-xs" : "btn-ghost text-xs"}
          >
            {paused ? "Resume Stream" : "Pause Stream"}
          </button>
          <button type="button" onClick={() => void load()} className="btn-ghost text-xs">
            Refresh
          </button>
        </div>
      </header>

      <div data-stagger className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex-1 min-w-0">
          <label htmlFor="activity-filter" className="sr-only">
            Filter activity
          </label>
          <input
            id="activity-filter"
            className="bay-input font-mono text-sm"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by tool, upstream server, or session ID..."
          />
        </div>
        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
          <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
            {loading ? "Loading..." : `${filtered.length} of ${items.length} ${items.length === 1 ? "event" : "events"}`}
          </span>
          {filter.trim().length > 0 && (
            <button type="button" onClick={() => setFilter("")} className="btn-ghost text-xs">
              Clear Filter
            </button>
          )}
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-[12px] text-sm font-medium flex flex-wrap items-center justify-between gap-3"
          style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)" }}
        >
          <span>{loadError}</span>
          <button type="button" onClick={() => void load()} className="btn-ghost text-xs">
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="bay-panel p-6 flex flex-col gap-3" aria-busy="true">
          <div className="h-10 w-full rounded bay-well" />
          <div className="h-10 w-full rounded bay-well" />
        </div>
      ) : filtered.length === 0 ? (
        <div data-stagger className="bay-panel p-8 text-sm" style={{ color: "var(--muted)" }}>
          {items.length === 0
            ? "No tool calls recorded yet. Calls from Gemini Web will appear here live."
            : "No events match your current filter."}
        </div>
      ) : (
        <div data-stagger className="bay-panel overflow-hidden">
          <div
            className="hidden md:grid md:grid-cols-[64px_190px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 border-b type-bus-label text-[10px]"
            style={{ borderColor: "var(--line)", background: "var(--surface-low)" }}
          >
            <span>Status</span>
            <span>Tool / Route</span>
            <span>Arguments</span>
            <span>Latency / Time</span>
          </div>
          {filtered.map((item, idx) => {
            const expanded = expandedId === item.id;
            const label = item.upstreamServer
              ? `${item.toolName} (${item.upstreamServer}:${item.upstreamTool ?? "*"})`
              : item.toolName;
            const summary = item.argsSummary.replace(/\\n/g, " ").replace(/\s+/g, " ").trim();
            return (
              <article
                key={item.id}
                className={idx > 0 ? "border-t" : undefined}
                style={{ borderColor: "var(--line)" }}
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpandedId(expanded ? null : item.id)}
                  className="w-full text-left bg-transparent border-0 px-4 py-3 cursor-pointer flex flex-col md:grid md:grid-cols-[64px_190px_minmax(0,1fr)_auto] md:items-center gap-2 md:gap-3 min-h-[44px]"
                  style={{ color: "var(--ink)" }}
                >
                  <div>
                    <span
                      className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold"
                      style={{
                        background: item.status === "ok" ? "var(--signal-soft)" : "var(--danger-soft)",
                        color: item.status === "ok" ? "var(--on-signal-soft)" : "var(--on-danger-soft)",
                      }}
                    >
                      {item.status}
                    </span>
                  </div>
                  <span className="font-mono text-xs sm:text-sm font-semibold truncate" title={label}>
                    {label}
                  </span>
                  <span className="font-mono text-xs truncate min-w-0" style={{ color: "var(--muted)" }}>
                    {summary || "{}"}
                  </span>
                  <div className="flex items-center justify-between md:justify-end gap-3 font-mono text-xs shrink-0" style={{ color: "var(--muted)" }}>
                    <span>{item.durationMs}ms</span>
                    <span>{new Date(item.timestamp).toLocaleTimeString()}</span>
                    <span className="px-2 py-0.5 rounded bg-[var(--surface-low)] text-[var(--ink)] text-[11px]">
                      {expanded ? "Hide" : "Inspect"}
                    </span>
                  </div>
                </button>

                {expanded && (
                  <div className="px-4 pb-4 pt-3 border-t flex flex-col gap-3 text-xs" style={{ borderColor: "var(--line)", background: "var(--surface-low)" }}>
                    <div className="font-mono break-all" style={{ color: "var(--muted)" }}>
                      Session: {item.sessionId}
                    </div>
                    <div>
                      <div className="type-bus-label mb-1">Arguments</div>
                      <pre className="bay-socket p-3 m-0 overflow-x-auto font-mono">{item.argsSummary}</pre>
                    </div>
                    <div>
                      <div className="type-bus-label mb-1">Result Preview</div>
                      <pre className="bay-socket p-3 m-0 overflow-x-auto font-mono whitespace-pre-wrap">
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
