import { useEffect } from "react";
import type { ServerTestResult } from "../lib/api";

interface InspectToolsModalProps {
  serverId: string;
  loading: boolean;
  result: ServerTestResult | null;
  onClose: () => void;
}

export function InspectToolsModal({ serverId, loading, result, onClose }: InspectToolsModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="inspect-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(16, 14, 11, 0.55)" }}
    >
      <div className="m3-card w-full max-w-2xl max-h-[85vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 id="inspect-modal-title" className="text-xl font-bold m-0">
              Inspect: <span className="font-mono">{serverId}</span>
            </h2>
            {result && (
              <p className="text-xs m-0 mt-1" style={{ color: "var(--m3-on-surface-variant)" }}>
                Status: {result.status} ({result.tools.length} tools)
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} className="m3-btn-tonal text-sm">
            Close
          </button>
        </div>

        {loading && (
          <div className="m3-surface-low p-6 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
            Connecting to upstream and listing sanitized tools...
          </div>
        )}

        {!loading && result && !result.ok && (
          <div
            role="alert"
            className="p-4 rounded-2xl text-sm font-mono"
            style={{ background: "var(--m3-error-container)", color: "var(--m3-on-error-container)" }}
          >
            {result.error || "Connection failed"}
          </div>
        )}

        {!loading && result && result.ok && result.tools.length === 0 && (
          <div className="m3-surface-low p-6 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
            Connected successfully, but this server reported zero tools.
          </div>
        )}

        {!loading && result && result.ok && result.tools.length > 0 && (
          <div className="flex flex-col gap-3">
            {result.tools.map((tool) => (
              <div key={tool.name} className="m3-surface-low p-4">
                <div className="font-mono text-sm font-semibold">{tool.name}</div>
                {tool.description && (
                  <p className="text-xs m-0 mt-1" style={{ color: "var(--m3-on-surface-variant)" }}>
                    {tool.description}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
