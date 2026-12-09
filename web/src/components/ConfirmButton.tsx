import { useState } from "react";

interface ConfirmButtonProps {
  label: string;
  confirmLabel?: string;
  busyLabel?: string;
  onConfirm: () => Promise<void> | void;
  className?: string;
}

export function ConfirmButton({
  label,
  confirmLabel = "Confirm",
  busyLabel = "Working...",
  onConfirm,
  className = "",
}: ConfirmButtonProps) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const runConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      setArmed(false);
    }
  };

  if (!armed) {
    return (
      <button
        type="button"
        onClick={() => setArmed(true)}
        className={`btn-danger-latch ${className}`}
      >
        {label}
      </button>
    );
  }

  return (
    <div
      className="col-span-2 inline-flex flex-wrap items-center gap-1.5 p-1 rounded-[10px] border"
      style={{ background: "var(--surface-low)", borderColor: "var(--danger)" }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) {
          e.stopPropagation();
          setArmed(false);
        }
      }}
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => void runConfirm()}
        className="btn-danger-solid"
      >
        {busy ? busyLabel : confirmLabel}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => setArmed(false)}
        className="btn-ghost"
      >
        Cancel
      </button>
    </div>
  );
}
