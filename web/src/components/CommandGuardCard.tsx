import type { CommandGuardSettings } from "../lib/api";

const GUARD_MODES: ReadonlyArray<{
  value: CommandGuardSettings["mode"];
  label: string;
  hint: string;
}> = [
  { value: "enforce", label: "Enforce", hint: "Block matching commands and return an error" },
  { value: "audit", label: "Audit", hint: "Allow execution and record verdict in Activity" },
  { value: "off", label: "Off", hint: "Bypass blacklist inspection" },
];

interface CommandGuardCardProps {
  guard: CommandGuardSettings;
  denyRulesText: string;
  allowRulesText: string;
  onGuardChange: (next: CommandGuardSettings) => void;
  onDenyRulesChange: (value: string) => void;
  onAllowRulesChange: (value: string) => void;
}

export function CommandGuardCard({
  guard,
  denyRulesText,
  allowRulesText,
  onGuardChange,
  onDenyRulesChange,
  onAllowRulesChange,
}: CommandGuardCardProps) {
  return (
    <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-lg font-bold">Command Guard</h2>
        <span
          className="font-mono text-[11px] font-semibold uppercase px-2.5 py-1 rounded-full"
          style={{
            background:
              guard.mode === "enforce"
                ? "var(--signal-soft)"
                : guard.mode === "audit"
                  ? "var(--warn-soft)"
                  : "var(--surface-well)",
            color:
              guard.mode === "enforce"
                ? "var(--on-signal-soft)"
                : guard.mode === "audit"
                  ? "var(--on-warn-soft)"
                  : "var(--muted)",
          }}
        >
          {guard.mode}
        </span>
      </div>

      <fieldset className="border-0 p-0 m-0">
        <legend className="block text-sm font-semibold mb-2">Guard Mode</legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {GUARD_MODES.map((option) => {
            const active = guard.mode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => onGuardChange({ ...guard, mode: option.value })}
                className="p-3 rounded-[10px] border text-left transition-colors cursor-pointer"
                style={{
                  background: active ? "var(--accent-soft)" : "var(--surface-low)",
                  borderColor: active ? "var(--accent)" : "var(--line)",
                  color: active ? "var(--on-accent-soft)" : "var(--ink)",
                }}
              >
                <div className="text-sm font-bold">{option.label}</div>
                <div
                  className="text-[11px] mt-0.5 leading-snug"
                  style={{ color: active ? "var(--on-accent-soft)" : "var(--muted)" }}
                >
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
          checked={guard.stripSecretEnv}
          onChange={(e) => onGuardChange({ ...guard, stripSecretEnv: e.target.checked })}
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
            onChange={(e) => onDenyRulesChange(e.target.value)}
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
            onChange={(e) => onAllowRulesChange(e.target.value)}
            placeholder="git push --force-with-lease"
          />
        </div>
      </div>
    </section>
  );
}
