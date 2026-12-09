import { useMemo, useRef, useState } from "react";
import type { ServerTestResult } from "../lib/api";
import { useDialogFocus } from "../lib/useDialogFocus";

interface InspectToolsModalProps {
  serverId: string;
  loading: boolean;
  result: ServerTestResult | null;
  onClose: () => void;
}

export function InspectToolsModal({ serverId, loading, result, onClose }: InspectToolsModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [expandedTool, setExpandedTool] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  useDialogFocus(dialogRef, onClose);

  const filteredTools = useMemo(() => {
    const tools = result?.tools ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return tools;
    const score = (name: string) => {
      const n = name.toLowerCase();
      if (n === q) return 0;
      if (n.startsWith(q)) return 1;
      if (n.includes(q)) return 2;
      return 3;
    };
    return tools
      .filter((t) => t.name.toLowerCase().includes(q) || (t.description ?? "").toLowerCase().includes(q))
      .sort((a, b) => score(a.name) - score(b.name) || a.name.localeCompare(b.name));
  }, [result, query]);

  const totalTools = result?.tools.length ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 backdrop-blur-[2px]"
      style={{ background: "rgba(17, 17, 16, 0.68)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="inspect-modal-title"
        tabIndex={-1}
        className="bay-panel w-full max-w-2xl max-h-[82vh] flex flex-col overflow-hidden outline-none"
      >
        <div className="shrink-0 p-5 sm:p-6 pb-4 border-b flex flex-col gap-4" style={{ borderColor: "var(--line)" }}>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="type-bus-label mb-0.5">Sanitized Schema Probe</div>
              <h2 id="inspect-modal-title" className="text-xl font-bold break-all">
                Inspect: <span className="font-mono">{serverId}</span>
              </h2>
              {result && (
                <p className="font-mono text-xs m-0 mt-1" style={{ color: "var(--muted)" }}>
                  Status: {result.status} / {totalTools} {totalTools === 1 ? "tool" : "tools"}
                </p>
              )}
            </div>
            <button type="button" onClick={onClose} className="btn-ghost text-sm shrink-0">
              Close
            </button>
          </div>

          {!loading && result && result.ok && totalTools > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <label htmlFor="inspect-tool-search" className="sr-only">
                Filter discovered tools
              </label>
              <input
                id="inspect-tool-search"
                className="bay-input font-mono text-xs flex-1"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter tools by name or description..."
              />
              <span className="font-mono text-xs shrink-0" style={{ color: "var(--muted)" }}>
                {filteredTools.length} of {totalTools}
              </span>
            </div>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4">
          {loading && (
            <div className="bay-well p-6 font-mono text-sm" style={{ color: "var(--muted)" }}>
              Connecting to upstream and listing sanitized tools...
            </div>
          )}

          {!loading && result && !result.ok && (
            <div
              role="alert"
              className="p-4 rounded-[12px] text-sm font-mono break-all"
              style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)" }}
            >
              {result.error || "Connection failed"}
            </div>
          )}

          {!loading && result && result.ok && totalTools === 0 && (
            <div className="bay-well p-6 text-sm" style={{ color: "var(--muted)" }}>
              Connected successfully, but this server reported zero tools.
            </div>
          )}

          {!loading && result && result.ok && totalTools > 0 && filteredTools.length === 0 && (
            <div className="bay-well p-6 text-sm flex flex-wrap items-center justify-between gap-3" style={{ color: "var(--muted)" }}>
              <span>No tools match "{query}".</span>
              <button type="button" onClick={() => setQuery("")} className="btn-ghost text-xs">
                Clear Filter
              </button>
            </div>
          )}

          {!loading && result && result.ok && filteredTools.length > 0 && (
            <div className="flex flex-col gap-2.5 pb-1">
              {filteredTools.map((tool) => {
                const open = expandedTool === tool.name;
                return (
                  <div key={tool.name} className="bay-well p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-mono text-sm font-semibold break-all">{tool.name}</div>
                        {tool.description && (
                          <p className="text-xs m-0 mt-1" style={{ color: "var(--muted)" }}>
                            {tool.description}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setExpandedTool(open ? null : tool.name)}
                        aria-expanded={open}
                        className="btn-ghost px-3 text-xs shrink-0"
                      >
                        {open ? "Hide Schema" : "Schema"}
                      </button>
                    </div>
                    {open && (
                      <pre className="bay-socket p-3 mt-3 m-0 overflow-x-auto font-mono text-xs">
                        {JSON.stringify(tool.inputSchema, null, 2)}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div
          className="shrink-0 px-5 sm:px-6 py-3 border-t flex items-center justify-between gap-3 text-xs font-mono"
          style={{ borderColor: "var(--line)", background: "var(--surface-low)", color: "var(--muted)" }}
        >
          <span>Gemini schema sanitizer active</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}
