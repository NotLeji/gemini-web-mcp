import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ConfirmButton } from "../components/ConfirmButton";
import { CopyIcon } from "../components/Icons";
import { api, ApiUnauthorizedError, type OAuthClientItem, type SettingsPayload } from "../lib/api";
import { copyToClipboard } from "../lib/clipboard";

interface SettingsPageProps {
  onUnauthorized: () => void;
}

export function SettingsPage({ onUnauthorized }: SettingsPageProps) {
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [clients, setClients] = useState<OAuthClientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedToken, setCopiedToken] = useState<"ok" | "fallback" | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [saving, setSaving] = useState(false);
  const [skillDirsText, setSkillDirsText] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api.settings(), api.oauthClients()]);
      setSettings(s);
      setSkillDirsText(s.skillDirs.join("\n"));
      setClients(c.clients);
      setLoadError(null);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setLoadError(err instanceof Error ? err.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setActionError(null);
    setSaving(true);
    try {
      const skillDirs = skillDirsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const updated = await api.saveSettings({
        publicBaseUrl: settings.publicBaseUrl,
        defaultCwd: settings.defaultCwd,
        instructionsFile: settings.instructionsFile,
        holdMs: settings.holdMs,
        skillDirs,
      });
      setSettings(updated);
      setSkillDirsText(updated.skillDirs.join("\n"));
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setActionError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleRotate = async () => {
    setActionError(null);
    try {
      const res = await api.rotateOwnerToken();
      setSettings((prev) => (prev ? { ...prev, ownerToken: res.ownerToken } : prev));
      setShowToken(true);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setActionError(err instanceof Error ? err.message : "Failed to rotate Owner Password");
    }
  };

  const handleRevoke = async (clientId: string) => {
    setActionError(null);
    try {
      await api.revokeClient(clientId);
      await load();
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setActionError(err instanceof Error ? err.message : "Failed to revoke OAuth client");
    }
  };

  const copyOwnerToken = async () => {
    if (!settings) return;
    setActionError(null);
    const ok = await copyToClipboard(settings.ownerToken);
    setCopiedToken(ok ? "ok" : "fallback");
    if (!ok) setShowToken(true);
    setTimeout(() => setCopiedToken(null), 2200);
  };

  const maskedToken = settings ? "*".repeat(20) : "";

  return (
    <div className="flex flex-col gap-6">
      <header data-stagger>
        <div className="type-bus-label mb-1">Runtime &amp; Access Vault</div>
        <h1 className="type-display">Settings &amp; Security</h1>
        <p className="text-sm m-0 mt-2" style={{ color: "var(--muted)" }}>
          Configure runtime defaults, Owner Password, and connected OAuth 2.1 clients.
        </p>
      </header>

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5" aria-busy="true">
          <div className="lg:col-span-7 bay-panel p-6 flex flex-col gap-4">
            <div className="h-5 w-44 rounded bay-socket" />
            <div className="h-11 w-full rounded bay-well" />
            <div className="h-11 w-full rounded bay-well" />
            <div className="h-24 w-full rounded bay-well" />
          </div>
          <div className="lg:col-span-5 bay-panel p-6 flex flex-col gap-4">
            <div className="h-5 w-40 rounded bay-socket" />
            <div className="h-12 w-full rounded bay-well" />
          </div>
        </div>
      ) : loadError || !settings ? (
        <div
          role="alert"
          className="bay-panel p-6 flex flex-wrap items-center justify-between gap-4"
          style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)", borderColor: "var(--danger)" }}
        >
          <span className="text-sm font-medium">{loadError || "Settings unavailable"}</span>
          <button type="button" onClick={() => void load()} className="btn-ghost text-sm">
            Retry
          </button>
        </div>
      ) : (
        <>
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

          <div data-stagger className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <form onSubmit={handleSave} className="lg:col-span-7 bay-panel p-5 sm:p-6 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
                <h2 className="text-lg font-bold">Gateway Configuration</h2>
                <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                  {settings.host}:{settings.port}
                </span>
              </div>

              <div>
                <label htmlFor="cfg-public-url" className="block text-sm font-semibold mb-1">
                  Public Base URL
                </label>
                <input
                  id="cfg-public-url"
                  className="bay-input font-mono"
                  value={settings.publicBaseUrl}
                  onChange={(e) => setSettings({ ...settings, publicBaseUrl: e.target.value })}
                  placeholder="https://your-host.ts.net"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="cfg-cwd" className="block text-sm font-semibold mb-1">
                    Default Working Directory
                  </label>
                  <input
                    id="cfg-cwd"
                    className="bay-input font-mono"
                    value={settings.defaultCwd}
                    onChange={(e) => setSettings({ ...settings, defaultCwd: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="cfg-hold" className="block text-sm font-semibold mb-1">
                    Command Smart Hold (ms)
                  </label>
                  <input
                    id="cfg-hold"
                    type="number"
                    className="bay-input font-mono"
                    value={settings.holdMs}
                    onChange={(e) => setSettings({ ...settings, holdMs: Number(e.target.value) || 45000 })}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="cfg-instr" className="block text-sm font-semibold mb-1">
                  Instructions File (GEMINI.md)
                </label>
                <input
                  id="cfg-instr"
                  className="bay-input font-mono"
                  value={settings.instructionsFile}
                  onChange={(e) => setSettings({ ...settings, instructionsFile: e.target.value })}
                />
              </div>

              <div>
                <label htmlFor="cfg-skills" className="block text-sm font-semibold mb-1">
                  Skill Directories (one path per line)
                </label>
                <textarea
                  id="cfg-skills"
                  rows={3}
                  className="bay-input font-mono text-xs resize-none"
                  value={skillDirsText}
                  onChange={(e) => setSkillDirsText(e.target.value)}
                  placeholder="~/.gemini/config/skills"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t" style={{ borderColor: "var(--line)" }}>
                <div className="flex items-center gap-3">
                  <button type="submit" disabled={saving} className="btn-latch text-sm">
                    {saving ? "Saving..." : "Save Configuration"}
                  </button>
                  {savedNotice && (
                    <span className="font-mono text-xs font-semibold" style={{ color: "var(--signal)" }}>
                      Saved to config.json
                    </span>
                  )}
                </div>
                <span className="font-mono text-[11px]" style={{ color: "var(--muted)" }}>
                  Caps: {Math.round(settings.maxOutputBytes / 1024)}KB shell / {Math.round(settings.maxUpstreamOutputBytes / 1024)}KB mcp
                </span>
              </div>
            </form>

            <div className="lg:col-span-5 flex flex-col gap-5">
              <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
                <div className="pb-3 border-b" style={{ borderColor: "var(--line)" }}>
                  <h2 className="text-lg font-bold">Owner Password Vault</h2>
                </div>
                <p className="text-sm m-0" style={{ color: "var(--muted)" }}>
                  Used on <code className="font-mono text-xs">/oauth/approve</code> and remote Control Desk login. Rotating invalidates active remote cookies immediately.
                </p>
                <div
                  aria-label="Owner Password value"
                  className="px-3.5 py-2.5 rounded-[10px] border border-dashed font-mono text-xs sm:text-sm break-all flex items-center justify-between gap-2"
                  style={{ background: "var(--surface-low)", borderColor: "var(--outline)" }}
                >
                  <span className={showToken ? "select-all" : "select-none"}>
                    {showToken ? settings.ownerToken : maskedToken}
                  </span>
                  <span className="type-bus-label text-[10px] shrink-0">
                    {showToken ? "Live" : "Masked"}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setShowToken((prev) => !prev)}
                    aria-pressed={showToken}
                    className="btn-ghost text-xs"
                  >
                    {showToken ? "Hide" : "Reveal"}
                  </button>
                  <button type="button" onClick={() => void copyOwnerToken()} className="btn-ghost text-xs">
                    <CopyIcon copied={copiedToken === "ok"} />
                    <span>
                      {copiedToken === "ok"
                        ? "Copied"
                        : copiedToken === "fallback"
                          ? "Revealed for Copy"
                          : "Copy Password"}
                    </span>
                  </button>
                  <ConfirmButton
                    label="Rotate Password"
                    confirmLabel="Confirm Rotate"
                    busyLabel="Rotating..."
                    onConfirm={handleRotate}
                  />
                </div>
              </section>

              <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
                  <h2 className="text-lg font-bold">OAuth Clients</h2>
                  <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                    {clients.length} active
                  </span>
                </div>

                {clients.length === 0 ? (
                  <div className="bay-well p-4 text-sm" style={{ color: "var(--muted)" }}>
                    No OAuth clients registered yet. Clients appear here after Gemini Web OAuth approval.
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {clients.map((client) => (
                      <div
                        key={client.clientId}
                        className="bay-well p-4 flex flex-col gap-3"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-sm">{client.clientName}</div>
                          <div className="font-mono text-xs mt-1 break-all" style={{ color: "var(--muted)" }}>
                            {client.clientId}
                          </div>
                          <div className="font-mono text-[11px] mt-1" style={{ color: "var(--muted)" }}>
                            Registered {new Date(client.createdAt).toLocaleString()}
                          </div>
                          {client.redirectUris.length > 0 && (
                            <div className="font-mono text-[11px] mt-0.5 truncate" style={{ color: "var(--muted)" }} title={client.redirectUris[0]}>
                              {client.redirectUris[0]}
                            </div>
                          )}
                        </div>
                        <div>
                          <ConfirmButton
                            label="Revoke Client"
                            confirmLabel="Confirm Revoke"
                            busyLabel="Revoking..."
                            onConfirm={() => handleRevoke(client.clientId)}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
