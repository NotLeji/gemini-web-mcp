import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CommandGuardCard } from "../components/CommandGuardCard";
import { ConfirmButton } from "../components/ConfirmButton";
import { ContextBudgetCard } from "../components/ContextBudgetCard";
import { MediaSettingsCard } from "../components/MediaSettingsCard";
import { OwnerVaultCard } from "../components/OwnerVaultCard";
import { api, ApiUnauthorizedError, type OAuthClientItem, type SettingsPayload } from "../lib/api";
import { copyToClipboard } from "../lib/clipboard";

interface SettingsPageProps {
  onUnauthorized: () => void;
}

function parseLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function parseIntField(raw: string, fallback: number, min: number, max: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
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
  const [mediaMaxWidthText, setMediaMaxWidthText] = useState("1280");
  const [mediaQualityText, setMediaQualityText] = useState("72");
  const [mediaTtlSecText, setMediaTtlSecText] = useState("600");
  const [mediaMaxItemsText, setMediaMaxItemsText] = useState("64");
  const [mediaMaxMbText, setMediaMaxMbText] = useState("32");

  const syncTextBuffers = (s: SettingsPayload) => {
    setSkillDirsText(s.skillDirs.join("\n"));
    setDenyRulesText(s.commandGuard.denyRules.join("\n"));
    setAllowRulesText(s.commandGuard.allowRules.join("\n"));
    setHoldMsText(String(s.holdMs));
    setRecentActionsText(String(s.context.recentActionsCount));
    setSoftBudgetText(String(s.context.readBudgetSoftChars));
    setHardBudgetText(String(s.context.readBudgetHardChars));
    setMediaMaxWidthText(String(s.media.maxWidth));
    setMediaQualityText(String(s.media.jpegQuality));
    setMediaTtlSecText(String(Math.round(s.media.ttlMs / 1000)));
    setMediaMaxItemsText(String(s.media.maxItems));
    setMediaMaxMbText(String(Math.round(s.media.maxTotalBytes / 1_048_576)));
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
      const updated = await api.saveSettings({
        publicBaseUrl: settings.publicBaseUrl,
        defaultCwd: settings.defaultCwd,
        instructionsFile: settings.instructionsFile,
        holdMs: parseIntField(holdMsText, settings.holdMs, 1000, 300_000),
        skillDirs: parseLines(skillDirsText),
        commandGuard: {
          ...settings.commandGuard,
          denyRules: parseLines(denyRulesText),
          allowRules: parseLines(allowRulesText),
        },
        context: {
          ...settings.context,
          recentActionsCount: parseIntField(recentActionsText, settings.context.recentActionsCount, 0, 20),
          readBudgetSoftChars: parseIntField(softBudgetText, settings.context.readBudgetSoftChars, 10_000, 1_000_000),
          readBudgetHardChars: parseIntField(hardBudgetText, settings.context.readBudgetHardChars, 20_000, 2_000_000),
        },
        media: {
          deliveryMode: settings.media.deliveryMode,
          maxWidth: parseIntField(mediaMaxWidthText, settings.media.maxWidth, 128, 4096),
          jpegQuality: parseIntField(mediaQualityText, settings.media.jpegQuality, 20, 95),
          ttlMs: parseIntField(mediaTtlSecText, Math.round(settings.media.ttlMs / 1000), 30, 3600) * 1000,
          maxItems: parseIntField(mediaMaxItemsText, settings.media.maxItems, 4, 512),
          maxTotalBytes:
            parseIntField(mediaMaxMbText, Math.round(settings.media.maxTotalBytes / 1_048_576), 1, 512) * 1_048_576,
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

              <CommandGuardCard
                guard={settings.commandGuard}
                denyRulesText={denyRulesText}
                allowRulesText={allowRulesText}
                onGuardChange={(commandGuard) => setSettings({ ...settings, commandGuard })}
                onDenyRulesChange={setDenyRulesText}
                onAllowRulesChange={setAllowRulesText}
              />

              <MediaSettingsCard
                deliveryMode={settings.media.deliveryMode}
                maxWidthText={mediaMaxWidthText}
                qualityText={mediaQualityText}
                ttlSecText={mediaTtlSecText}
                maxItemsText={mediaMaxItemsText}
                maxMbText={mediaMaxMbText}
                onDeliveryModeChange={(deliveryMode) =>
                  setSettings({ ...settings, media: { ...settings.media, deliveryMode } })
                }
                onMaxWidthChange={setMediaMaxWidthText}
                onQualityChange={setMediaQualityText}
                onTtlSecChange={setMediaTtlSecText}
                onMaxItemsChange={setMediaMaxItemsText}
                onMaxMbChange={setMediaMaxMbText}
              />

              <ContextBudgetCard
                context={settings.context}
                recentActionsText={recentActionsText}
                softBudgetText={softBudgetText}
                hardBudgetText={hardBudgetText}
                maxOutputBytes={settings.maxOutputBytes}
                maxUpstreamOutputBytes={settings.maxUpstreamOutputBytes}
                saving={saving}
                savedNotice={savedNotice}
                onContextChange={(context) => setSettings({ ...settings, context })}
                onRecentActionsChange={setRecentActionsText}
                onSoftBudgetChange={setSoftBudgetText}
                onHardBudgetChange={setHardBudgetText}
              />
            </form>

            <div className="lg:col-span-5 flex flex-col gap-5">
              <OwnerVaultCard
                ownerTokenPresent={settings.ownerTokenPresent}
                rotatedToken={rotatedToken}
                copiedToken={copiedToken}
                onRotate={handleRotate}
                onCopyRotated={copyRotatedToken}
                onDismissRotated={() => setRotatedToken(null)}
              />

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
