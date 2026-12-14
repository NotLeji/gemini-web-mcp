import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ConfirmButton } from "../components/ConfirmButton";
import { CopyIcon } from "../components/Icons";
import {
  api,
  ApiUnauthorizedError,
  type CommandGuardSettings,
  type OAuthClientItem,
  type SettingsPayload,
} from "../lib/api";
import { copyToClipboard } from "../lib/clipboard";

interface SettingsPageProps {
  onUnauthorized: () => void;
}

const GUARD_MODES: ReadonlyArray<{
  value: CommandGuardSettings["mode"];
  label: string;
  hint: string;
}> = [
  { value: "enforce", label: "Enforce", hint: "Block matching commands and return an error" },
  { value: "audit", label: "Audit", hint: "Allow execution and record verdict in Activity" },
  { value: "off", label: "Off", hint: "Bypass blacklist inspection" },
];

function parseLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function SettingsPage({ onUnauthorized }: SettingsPageProps) {
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [clients, setClients] = useState<OAuthClientItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<"ok" | "fallback" | null>(null);
  const [saving, setSaving] = useState(false);
  const [skillDirsText, setSkillDirsText] = useState("");
  const [denyRulesText, setDenyRulesText] = useState("");
  const [allowRulesText, setAllowRulesText] = useState("");
  const [holdMsText, setHoldMsText] = useState("45000");
  const [recentActionsText, setRecentActionsText] = useState("8");
  const [softBudgetText, setSoftBudgetText] = useState("120000");
  const [hardBudgetText, setHardBudgetText] = useState("250000");

  const syncTextBuffers = (s: SettingsPayload) => {
    setSkillDirsText(s.skillDirs.join("\n"));
    setDenyRulesText(s.commandGuard.denyRules.join("\n"));
    setAllowRulesText(s.commandGuard.allowRules.join("\n"));
    setHoldMsText(String(s.holdMs));
    setRecentActionsText(String(s.context.recentActionsCount));
    setSoftBudgetText(String(s.context.readBudgetSoftChars));
    setHardBudgetText(String(s.context.readBudgetHardChars));
  };

  const load = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api.settings(), api.oauthClients()]);
      setSettings(s);
      syncTextBuffers(s);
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
      const parseIntField = (raw: string, fallback: number, min: number, max: number): number => {
        const n = Number(raw.trim());
        if (!Number.isFinite(n) || raw.trim() === "") return fallback;
        return Math.max(min, Math.min(max, Math.round(n)));
      };
      const holdMs = parseIntField(holdMsText, settings.holdMs, 1000, 300_000);
      const recentActionsCount = parseIntField(recentActionsText, settings.context.recentActionsCount, 0, 20);
      const readBudgetSoftChars = parseIntField(
        softBudgetText,
        settings.context.readBudgetSoftChars,
        10_000,
        1_000_000,
      );
      const readBudgetHardChars = parseIntField(
        hardBudgetText,
        settings.context.readBudgetHardChars,
        20_000,
        2_000_000,
      );
      const updated = await api.saveSettings({
        publicBaseUrl: settings.publicBaseUrl,
        defaultCwd: settings.defaultCwd,
        instructionsFile: settings.instructionsFile,
        holdMs,
        skillDirs: parseLines(skillDirsText),
        commandGuard: {
          ...settings.commandGuard,
          denyRules: parseLines(denyRulesText),
          allowRules: parseLines(allowRulesText),
        },
        context: {
          ...settings.context,
          recentActionsCount,
          readBudgetSoftChars,
          readBudgetHardChars,
        },
      });
      setSettings(updated);
      syncTextBuffers(updated);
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
      setRotatedToken(res.ownerToken);
      setSettings((prev) => (prev ? { ...prev, ownerTokenPresent: true } : prev));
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

  const copyRotatedToken = async () => {
    if (!rotatedToken) return;
    setActionError(null);
    const ok = await copyToClipboard(rotatedToken);
    setCopiedToken(ok ? "ok" : "fallback");
    setTimeout(() => setCopiedToken(null), 2200);
  };

  return (
    <div className="flex flex-col gap-6">
      <header data-stagger>
        <div className="type-bus-label mb-1">Runtime &amp; Access Vault</div>
        <h1 className="type-display">Settings &amp; Security</h1>
        <p className="text-sm m-0 mt-2" style={{ color: "var(--muted)" }}>
          Configure gateway defaults, command guard rules, compaction context continuity, and OAuth 2.1 access.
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
            <form onSubmit={handleSave} className="lg:col-span-7 flex flex-col gap-5">
              <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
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
                      min={1000}
                      max={300000}
                      className="bay-input font-mono"
                      value={holdMsText}
                      onChange={(e) => setHoldMsText(e.target.value)}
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
              </section>

              <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
                  <h2 className="text-lg font-bold">Command Guard</h2>
                  <span
                    className="font-mono text-[11px] font-semibold uppercase px-2.5 py-1 rounded-full"
                    style={{
                      background:
                        settings.commandGuard.mode === "enforce"
                          ? "var(--signal-soft)"
                          : settings.commandGuard.mode === "audit"
                            ? "var(--warn-soft)"
                            : "var(--surface-well)",
                      color:
                        settings.commandGuard.mode === "enforce"
                          ? "var(--on-signal-soft)"
                          : settings.commandGuard.mode === "audit"
                            ? "var(--on-warn-soft)"
                            : "var(--muted)",
                    }}
                  >
                    {settings.commandGuard.mode}
                  </span>
                </div>

                <fieldset className="border-0 p-0 m-0">
                  <legend className="block text-sm font-semibold mb-2">Guard Mode</legend>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {GUARD_MODES.map((option) => {
                      const active = settings.commandGuard.mode === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setSettings({
                              ...settings,
                              commandGuard: { ...settings.commandGuard, mode: option.value },
                            })
                          }
                          className="p-3 rounded-[10px] border text-left transition-colors cursor-pointer"
                          style={{
                            background: active ? "var(--accent-soft)" : "var(--surface-low)",
                            borderColor: active ? "var(--accent)" : "var(--line)",
                            color: active ? "var(--on-accent-soft)" : "var(--ink)",
                          }}
                        >
                          <div className="text-sm font-bold">{option.label}</div>
                          <div className="text-[11px] mt-0.5 leading-snug" style={{ color: active ? "var(--on-accent-soft)" : "var(--muted)" }}>
                            {option.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <label className="bay-well px-3.5 py-3 flex items-start gap-3 cursor-pointer">
                  <input
                    id="cfg-strip-env"
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[var(--accent)]"
                    checked={settings.commandGuard.stripSecretEnv}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        commandGuard: { ...settings.commandGuard, stripSecretEnv: e.target.checked },
                      })
                    }
                  />
                  <span>
                    <span className="block text-sm font-semibold">Strip secret environment variables</span>
                    <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>
                      Omit API keys, tokens, passwords, and GWMCP/tunnel variables from child shells while keeping SSH_AUTH_SOCK.
                    </span>
                  </span>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="cfg-deny-rules" className="block text-sm font-semibold mb-1">
                      Extra Deny Rules (one prefix per line)
                    </label>
                    <textarea
                      id="cfg-deny-rules"
                      rows={3}
                      className="bay-input font-mono text-xs resize-none"
                      value={denyRulesText}
                      onChange={(e) => setDenyRulesText(e.target.value)}
                      placeholder={"docker system prune\nnpm publish"}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-allow-rules" className="block text-sm font-semibold mb-1">
                      Allowlist Exemptions (one prefix per line)
                    </label>
                    <textarea
                      id="cfg-allow-rules"
                      rows={3}
                      className="bay-input font-mono text-xs resize-none"
                      value={allowRulesText}
                      onChange={(e) => setAllowRulesText(e.target.value)}
                      placeholder="git push --force-with-lease"
                    />
                  </div>
                </div>
              </section>

              <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
                  <h2 className="text-lg font-bold">Context &amp; Read Budget</h2>
                  <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                    {Math.round(settings.context.readBudgetWindowMs / 1000)}s window
                  </span>
                </div>

                <label className="bay-well px-3.5 py-3 flex items-start gap-3 cursor-pointer">
                  <input
                    id="cfg-inject-desc"
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[var(--accent)]"
                    checked={settings.context.injectInDescriptions}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        context: { ...settings.context, injectInDescriptions: e.target.checked },
                      })
                    }
                  />
                  <span>
                    <span className="block text-sm font-semibold">Inject context in tool descriptions</span>
                    <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>
                      Attach compact rules, skill paths, live active-work notes, upstream server summaries, and recent actions so Gemini recovers after chat compaction.
                    </span>
                  </span>
                </label>

                <div>
                  <label htmlFor="cfg-active-work" className="block text-sm font-semibold mb-1">
                    Active Work File
                  </label>
                  <input
                    id="cfg-active-work"
                    className="bay-input font-mono"
                    value={settings.context.activeWorkFile}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        context: { ...settings.context, activeWorkFile: e.target.value },
                      })
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="cfg-recent-actions" className="block text-sm font-semibold mb-1">
                      Recent Actions Count
                    </label>
                    <input
                      id="cfg-recent-actions"
                      type="number"
                      min={0}
                      max={20}
                      className="bay-input font-mono"
                      value={recentActionsText}
                      onChange={(e) => setRecentActionsText(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-budget-soft" className="block text-sm font-semibold mb-1">
                      Soft Budget (chars)
                    </label>
                    <input
                      id="cfg-budget-soft"
                      type="number"
                      min={10000}
                      max={1000000}
                      step={10000}
                      className="bay-input font-mono"
                      value={softBudgetText}
                      onChange={(e) => setSoftBudgetText(e.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="cfg-budget-hard" className="block text-sm font-semibold mb-1">
                      Hard Budget (chars)
                    </label>
                    <input
                      id="cfg-budget-hard"
                      type="number"
                      min={20000}
                      max={2000000}
                      step={10000}
                      className="bay-input font-mono"
                      value={hardBudgetText}
                      onChange={(e) => setHardBudgetText(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t" style={{ borderColor: "var(--line)" }}>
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
              </section>
            </form>

            <div className="lg:col-span-5 flex flex-col gap-5">
              <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
                  <h2 className="text-lg font-bold">Owner Password Vault</h2>
                  <span
                    className="font-mono text-[11px] font-semibold uppercase px-2.5 py-1 rounded-full"
                    style={{
                      background: settings.ownerTokenPresent ? "var(--signal-soft)" : "var(--danger-soft)",
                      color: settings.ownerTokenPresent ? "var(--on-signal-soft)" : "var(--on-danger-soft)",
                    }}
                  >
                    {settings.ownerTokenPresent ? "Configured" : "Not Set"}
                  </span>
                </div>
                <p className="text-sm m-0" style={{ color: "var(--muted)" }}>
                  Used on <code className="font-mono text-xs">/oauth/approve</code> and remote Control Desk login. Stored locally in <code className="font-mono text-xs">auth.json</code> (mode 0600) and never returned by <code className="font-mono text-xs">/api/settings</code>.
                </p>

                {rotatedToken ? (
                  <div
                    role="status"
                    className="p-3.5 rounded-[12px] border flex flex-col gap-3"
                    style={{
                      background: "var(--warn-soft)",
                      borderColor: "var(--warn)",
                      color: "var(--on-warn-soft)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider">New Owner Password (Shown Once)</span>
                      <button
                        type="button"
                        onClick={() => setRotatedToken(null)}
                        className="btn-ghost text-xs !min-h-[32px] !px-3"
                      >
                        Dismiss
                      </button>
                    </div>
                    <div
                      aria-label="New Owner Password value"
                      className="px-3 py-2 rounded-[8px] font-mono text-xs sm:text-sm break-all select-all"
                      style={{ background: "var(--surface)", color: "var(--ink)" }}
                    >
                      {rotatedToken}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" onClick={() => void copyRotatedToken()} className="btn-ghost text-xs">
                        <CopyIcon copied={copiedToken === "ok"} />
                        <span>
                          {copiedToken === "ok"
                            ? "Copied"
                            : copiedToken === "fallback"
                              ? "Select to Copy"
                              : "Copy Password"}
                        </span>
                      </button>
                      <span className="text-xs">Copy now. It will not be shown again after leaving this page.</span>
                    </div>
                  </div>
                ) : (
                  <div
                    className="px-3.5 py-2.5 rounded-[10px] border border-dashed font-mono text-xs flex items-center justify-between gap-2"
                    style={{ background: "var(--surface-low)", borderColor: "var(--outline)", color: "var(--muted)" }}
                  >
                    <span>Redacted over HTTP API</span>
                    <span className="type-bus-label text-[10px] shrink-0">0600 Local Only</span>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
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
                      <div key={client.clientId} className="bay-well p-4 flex flex-col gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm">{client.clientName}</div>
                          <div className="font-mono text-xs mt-1 break-all" style={{ color: "var(--muted)" }}>
                            {client.clientId}
                          </div>
                          <div className="font-mono text-[11px] mt-1" style={{ color: "var(--muted)" }}>
                            Registered {new Date(client.createdAt).toLocaleString()}
                          </div>
                          {client.redirectUris.length > 0 && (
                            <div
                              className="font-mono text-[11px] mt-0.5 truncate"
                              style={{ color: "var(--muted)" }}
                              title={client.redirectUris[0]}
                            >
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
