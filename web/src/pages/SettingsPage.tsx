import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, ApiUnauthorizedError, type OAuthClientItem, type SettingsPayload } from "../lib/api";

interface SettingsPageProps {
  onUnauthorized: () => void;
}

export function SettingsPage({ onUnauthorized }: SettingsPageProps) {
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [clients, setClients] = useState<OAuthClientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [skillDirsText, setSkillDirsText] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api.settings(), api.oauthClients()]);
      setSettings(s);
      setSkillDirsText(s.skillDirs.join("\n"));
      setClients(c.clients);
      setError(null);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load settings");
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
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      if (err instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setActionError(err instanceof Error ? err.message : "Failed to save settings");
    }
  };

  const handleRotate = async () => {
    setActionError(null);
    try {
      const res = await api.rotateOwnerToken();
      setSettings((prev) => (prev ? { ...prev, ownerToken: res.ownerToken } : prev));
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
    try {
      await navigator.clipboard.writeText(settings.ownerToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  if (loading) {
    return (
      <div className="m3-card p-8 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
        Loading gateway settings...
      </div>
    );
  }

  if (error || !settings) {
    return (
      <div
        role="alert"
        className="p-6 rounded-3xl flex items-center justify-between"
        style={{ background: "var(--m3-error-container)", color: "var(--m3-on-error-container)" }}
      >
        <span>{error || "Settings unavailable"}</span>
        <button type="button" onClick={() => void load()} className="m3-btn-tonal text-sm">
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-3xl font-bold m-0">Settings &amp; Security</h1>
        <p className="text-sm m-0 mt-1" style={{ color: "var(--m3-on-surface-variant)" }}>
          Configure runtime defaults, Owner Password, and connected OAuth 2.1 clients.
        </p>
      </header>

      {actionError && (
        <div
          role="alert"
          className="p-4 rounded-2xl text-sm font-medium"
          style={{ background: "var(--m3-error-container)", color: "var(--m3-on-error-container)" }}
        >
          {actionError}
        </div>
      )}

      <form onSubmit={handleSave} className="m3-card p-6 flex flex-col gap-4">
        <h2 className="text-lg font-bold m-0">Gateway Configuration</h2>

        <div>
          <label htmlFor="cfg-public-url" className="block text-sm font-semibold mb-1">
            Public Base URL
          </label>
          <input
            id="cfg-public-url"
            className="m3-input font-mono"
            value={settings.publicBaseUrl}
            onChange={(e) => setSettings({ ...settings, publicBaseUrl: e.target.value })}
            placeholder="https://your-host.ts.net"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="cfg-cwd" className="block text-sm font-semibold mb-1">
              Default Working Directory
            </label>
            <input
              id="cfg-cwd"
              className="m3-input font-mono"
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
              className="m3-input font-mono"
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
            className="m3-input font-mono"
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
            className="m3-input font-mono text-xs"
            value={skillDirsText}
            onChange={(e) => setSkillDirsText(e.target.value)}
            placeholder="~/.gemini/config/skills"
          />
        </div>

        <div className="flex items-center gap-3 pt-1">
          <button type="submit" className="m3-btn-primary text-sm">
            Save Configuration
          </button>
          {savedNotice && (
            <span className="text-sm font-semibold" style={{ color: "var(--m3-secondary)" }}>
              Saved to config.json
            </span>
          )}
        </div>
      </form>

      <section className="m3-card p-6 flex flex-col gap-3">
        <h2 className="text-lg font-bold m-0">Owner Password</h2>
        <p className="text-sm m-0" style={{ color: "var(--m3-on-surface-variant)" }}>
          Used on /oauth/approve when connecting Gemini Web and for remote Control Desk login. Rotating immediately invalidates remote Web UI cookies.
        </p>
        <div className="m3-surface-low p-4 font-mono text-sm break-all">{settings.ownerToken}</div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void copyOwnerToken()} className="m3-btn-tonal text-sm">
            {copiedToken ? "Copied Password" : "Copy Password"}
          </button>
          <button type="button" onClick={() => void handleRotate()} className="m3-btn-danger text-sm">
            Rotate Password
          </button>
        </div>
      </section>

      <section className="m3-card p-6 flex flex-col gap-4">
        <h2 className="text-lg font-bold m-0">Connected OAuth Clients</h2>
        {clients.length === 0 ? (
          <div className="m3-surface-low p-5 text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
            No OAuth clients registered yet. Clients appear here after completing Gemini Web OAuth approval.
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {clients.map((client) => (
              <div key={client.clientId} className="m3-surface-low p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm">{client.clientName}</div>
                  <div className="font-mono text-xs mt-1" style={{ color: "var(--m3-on-surface-variant)" }}>
                    {client.clientId}
                  </div>
                </div>
                <button type="button" onClick={() => void handleRevoke(client.clientId)} className="m3-btn-danger text-xs">
                  Revoke Client
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
