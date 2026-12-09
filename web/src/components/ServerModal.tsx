import { useEffect, useState, type FormEvent } from "react";
import type { UpstreamServerItem } from "../lib/api";

interface ServerModalProps {
  initial?: UpstreamServerItem | null;
  onClose: () => void;
  onSave: (id: string, server: Record<string, unknown>, isEdit: boolean) => Promise<void>;
}

export function ServerModal({ initial, onClose, onSave }: ServerModalProps) {
  const isEdit = Boolean(initial);
  const [mode, setMode] = useState<"form" | "json">("form");
  const [id, setId] = useState(initial?.id ?? "");
  const [transport, setTransport] = useState<"stdio" | "http">(initial?.transport ?? "stdio");
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [command, setCommand] = useState(initial?.command ?? "");
  const [argsText, setArgsText] = useState((initial?.args ?? []).join(" "));
  const [cwd, setCwd] = useState(initial?.cwd ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [timeoutMs, setTimeoutMs] = useState(String(initial?.timeoutMs ?? 45000));
  const [jsonSnippet, setJsonSnippet] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (mode === "json") {
        const parsed = JSON.parse(jsonSnippet) as Record<string, unknown>;
        const targetId = id.trim() || String(parsed.id ?? "").trim();
        if (!targetId) throw new Error("Provide a Server ID above or inside the JSON object.");
        const serverObj = parsed.server && typeof parsed.server === "object" ? (parsed.server as Record<string, unknown>) : parsed;
        await onSave(targetId, serverObj, isEdit);
      } else {
        if (!id.trim()) throw new Error("Server ID is required.");
        const payload: Record<string, unknown> = {
          enabled,
          transport,
          description: description.trim() || undefined,
          timeoutMs: Number(timeoutMs) || 45000,
        };
        if (transport === "stdio") {
          if (!command.trim()) throw new Error("Command is required for stdio transport.");
          payload.command = command.trim();
          payload.args = argsText.trim() ? argsText.trim().split(/\s+/) : [];
          if (cwd.trim()) payload.cwd = cwd.trim();
          if (initial?.env && Object.keys(initial.env).length > 0) payload.env = initial.env;
        } else {
          if (!url.trim()) throw new Error("URL is required for http transport.");
          payload.url = url.trim();
          if (initial?.headers && Object.keys(initial.headers).length > 0) payload.headers = initial.headers;
        }
        await onSave(id.trim(), payload, isEdit);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save server");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="server-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(16, 14, 11, 0.55)" }}
    >
      <div className="m3-card w-full max-w-xl max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between gap-4 mb-4">
          <h2 id="server-modal-title" className="text-xl font-bold m-0">
            {isEdit ? `Edit ${initial?.id}` : "Add Upstream MCP Server"}
          </h2>
          <button type="button" onClick={onClose} className="m3-btn-tonal text-sm">
            Close
          </button>
        </div>

        {!isEdit && (
          <div className="flex gap-2 mb-5">
            <button
              type="button"
              onClick={() => setMode("form")}
              className={mode === "form" ? "m3-btn-primary text-sm" : "m3-btn-tonal text-sm"}
            >
              Guided Form
            </button>
            <button
              type="button"
              onClick={() => setMode("json")}
              className={mode === "json" ? "m3-btn-primary text-sm" : "m3-btn-tonal text-sm"}
            >
              Paste JSON Snippet
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 px-4 py-3 rounded-2xl text-sm font-medium"
            style={{ background: "var(--m3-error-container)", color: "var(--m3-on-error-container)" }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="srv-id" className="block text-sm font-semibold mb-1">
              Server ID
            </label>
            <input
              id="srv-id"
              className="m3-input font-mono"
              value={id}
              disabled={isEdit}
              onChange={(e) => setId(e.target.value)}
              placeholder="e.g. context7"
            />
          </div>

          {mode === "json" ? (
            <div>
              <label htmlFor="srv-json" className="block text-sm font-semibold mb-1">
                Server JSON Config
              </label>
              <textarea
                id="srv-json"
                rows={8}
                className="m3-input font-mono text-xs"
                value={jsonSnippet}
                onChange={(e) => setJsonSnippet(e.target.value)}
                placeholder={'{\n  "transport": "stdio",\n  "command": "npx",\n  "args": ["-y", "@upstash/context7-mcp"]\n}'}
              />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="srv-transport" className="block text-sm font-semibold mb-1">
                    Transport
                  </label>
                  <select
                    id="srv-transport"
                    className="m3-input"
                    value={transport}
                    onChange={(e) => setTransport(e.target.value as "stdio" | "http")}
                  >
                    <option value="stdio">stdio (local process)</option>
                    <option value="http">http (Streamable HTTP)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="srv-timeout" className="block text-sm font-semibold mb-1">
                    Timeout (ms)
                  </label>
                  <input
                    id="srv-timeout"
                    type="number"
                    className="m3-input font-mono"
                    value={timeoutMs}
                    onChange={(e) => setTimeoutMs(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="srv-desc" className="block text-sm font-semibold mb-1">
                  Description
                </label>
                <input
                  id="srv-desc"
                  className="m3-input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short description shown to Gemini"
                />
              </div>

              {transport === "stdio" ? (
                <>
                  <div>
                    <label htmlFor="srv-cmd" className="block text-sm font-semibold mb-1">
                      Command
                    </label>
                    <input
                      id="srv-cmd"
                      className="m3-input font-mono"
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      placeholder="npx"
                    />
                  </div>
                  <div>
                    <label htmlFor="srv-args" className="block text-sm font-semibold mb-1">
                      Arguments (space separated)
                    </label>
                    <input
                      id="srv-args"
                      className="m3-input font-mono"
                      value={argsText}
                      onChange={(e) => setArgsText(e.target.value)}
                      placeholder="-y @modelcontextprotocol/server-memory"
                    />
                  </div>
                  <div>
                    <label htmlFor="srv-cwd" className="block text-sm font-semibold mb-1">
                      Working Directory (optional)
                    </label>
                    <input
                      id="srv-cwd"
                      className="m3-input font-mono"
                      value={cwd}
                      onChange={(e) => setCwd(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label htmlFor="srv-url" className="block text-sm font-semibold mb-1">
                    Endpoint URL
                  </label>
                  <input
                    id="srv-url"
                    className="m3-input font-mono"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="http://127.0.0.1:8080/mcp"
                  />
                </div>
              )}

              <label className="inline-flex items-center gap-2.5 text-sm font-medium cursor-pointer">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span>Enabled for Gemini routing</span>
              </label>
            </>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="m3-btn-tonal">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="m3-btn-primary">
              {saving ? "Saving..." : "Save Server"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
