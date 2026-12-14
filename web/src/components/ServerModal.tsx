import { useRef, useState, type FormEvent } from "react";
import type { UpstreamServerItem } from "../lib/api";
import { useDialogFocus } from "../lib/useDialogFocus";

interface ServerModalProps {
  initial?: UpstreamServerItem | null;
  onClose: () => void;
  onSave: (id: string, server: Record<string, unknown>, isEdit: boolean) => Promise<void>;
}

export function ServerModal({ initial, onClose, onSave }: ServerModalProps) {
  const isEdit = Boolean(initial);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, onClose);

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

  const envCount = initial?.env ? Object.keys(initial.env).length : 0;
  const headerCount = initial?.headers ? Object.keys(initial.headers).length : 0;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (mode === "json") {
        const parsed = JSON.parse(jsonSnippet) as Record<string, unknown>;
        const targetId = id.trim() || String(parsed.id ?? "").trim();
        if (!targetId) throw new Error("Provide a Server ID above or inside the JSON object.");
        const serverObj =
          parsed.server && typeof parsed.server === "object" ? (parsed.server as Record<string, unknown>) : parsed;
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(17, 17, 16, 0.64)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="server-modal-title"
        tabIndex={-1}
        className="bay-panel w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden outline-none"
      >
        <div className="flex items-center justify-between gap-4 px-6 pt-5 pb-4 border-b shrink-0" style={{ borderColor: "var(--line)" }}>
          <div>
            <div className="type-bus-label mb-0.5">Patch Bay Config</div>
            <h2 id="server-modal-title" className="text-xl font-bold">
              {isEdit ? `Edit ${initial?.id}` : "Add Upstream MCP Server"}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost text-sm">
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 overflow-y-auto px-6 py-4 flex flex-col gap-4">
            {!isEdit && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setMode("form")}
                  className={mode === "form" ? "btn-latch text-xs" : "btn-ghost text-xs"}
                >
                  Guided Form
                </button>
                <button
                  type="button"
                  onClick={() => setMode("json")}
                  className={mode === "json" ? "btn-latch text-xs" : "btn-ghost text-xs"}
                >
                  Paste JSON Snippet
                </button>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="px-4 py-3 rounded-[12px] text-sm font-medium"
                style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)" }}
              >
                {error}
              </div>
            )}

            <div>
              <label htmlFor="srv-id" className="block text-sm font-semibold mb-1">
                Server ID
              </label>
            <input
              id="srv-id"
              className="bay-input font-mono"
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
                className="bay-input font-mono text-xs"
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
                    className="bay-input"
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
                    className="bay-input font-mono"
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
                  className="bay-input"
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
                      className="bay-input font-mono"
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
                      className="bay-input font-mono"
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
                      className="bay-input font-mono"
                      value={cwd}
                      onChange={(e) => setCwd(e.target.value)}
                    />
                  </div>
                  {envCount > 0 && (
                    <div className="bay-socket px-3 py-2 font-mono text-xs" style={{ color: "var(--muted)" }}>
                      Preserving {envCount} configured environment {envCount === 1 ? "variable" : "variables"} on save.
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div>
                    <label htmlFor="srv-url" className="block text-sm font-semibold mb-1">
                      Endpoint URL
                    </label>
                    <input
                      id="srv-url"
                      className="bay-input font-mono"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8080/mcp"
                    />
                  </div>
                  {headerCount > 0 && (
                    <div className="bay-socket px-3 py-2 font-mono text-xs" style={{ color: "var(--muted)" }}>
                      Preserving {headerCount} configured HTTP {headerCount === 1 ? "header" : "headers"} on save.
                    </div>
                  )}
                </>
              )}

              <label className="inline-flex items-center gap-2.5 text-sm font-medium cursor-pointer min-h-[44px]">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span>Enabled for Gemini routing</span>
              </label>
            </>
          )}
          </div>

          <div className="flex flex-wrap justify-end gap-2 px-6 py-4 border-t shrink-0" style={{ borderColor: "var(--line)", background: "var(--surface)" }}>
            <button type="button" onClick={onClose} className="btn-ghost">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-latch">
              {saving ? "Saving..." : "Save Server"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
