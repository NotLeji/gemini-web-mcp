import { ConfirmButton } from "./ConfirmButton";
import { CopyIcon } from "./Icons";

interface OwnerVaultCardProps {
  ownerTokenPresent: boolean;
  rotatedToken: string | null;
  copiedToken: "ok" | "fallback" | null;
  onRotate: () => Promise<void>;
  onCopyRotated: () => Promise<void>;
  onDismissRotated: () => void;
}

export function OwnerVaultCard({
  ownerTokenPresent,
  rotatedToken,
  copiedToken,
  onRotate,
  onCopyRotated,
  onDismissRotated,
}: OwnerVaultCardProps) {
  return (
    <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-lg font-bold">Owner Password Vault</h2>
        <span
          className="font-mono text-[11px] font-semibold uppercase px-2.5 py-1 rounded-full"
          style={{
            background: ownerTokenPresent ? "var(--signal-soft)" : "var(--danger-soft)",
            color: ownerTokenPresent ? "var(--on-signal-soft)" : "var(--on-danger-soft)",
          }}
        >
          {ownerTokenPresent ? "Configured" : "Not Set"}
        </span>
      </div>
      <p className="text-sm m-0" style={{ color: "var(--muted)" }}>
        Used on <code className="font-mono text-xs">/oauth/approve</code> and remote Control Desk login. Stored locally in{" "}
        <code className="font-mono text-xs">auth.json</code> (mode 0600) and never returned by{" "}
        <code className="font-mono text-xs">/api/settings</code>.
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
              onClick={onDismissRotated}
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
            <button type="button" onClick={() => void onCopyRotated()} className="btn-ghost text-xs">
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
          onConfirm={onRotate}
        />
      </div>
    </section>
  );
}
