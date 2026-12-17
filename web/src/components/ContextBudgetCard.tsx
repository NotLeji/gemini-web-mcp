import type { ContextSettings } from "../lib/api";

interface ContextBudgetCardProps {
  context: ContextSettings;
  recentActionsText: string;
  softBudgetText: string;
  hardBudgetText: string;
  maxOutputBytes: number;
  maxUpstreamOutputBytes: number;
  saving: boolean;
  savedNotice: boolean;
  onContextChange: (next: ContextSettings) => void;
  onRecentActionsChange: (value: string) => void;
  onSoftBudgetChange: (value: string) => void;
  onHardBudgetChange: (value: string) => void;
}

export function ContextBudgetCard({
  context,
  recentActionsText,
  softBudgetText,
  hardBudgetText,
  maxOutputBytes,
  maxUpstreamOutputBytes,
  saving,
  savedNotice,
  onContextChange,
  onRecentActionsChange,
  onSoftBudgetChange,
  onHardBudgetChange,
}: ContextBudgetCardProps) {
  return (
    <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-lg font-bold">Context &amp; Read Budget</h2>
        <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
          {Math.round(context.readBudgetWindowMs / 1000)}s window
        </span>
      </div>

      <label className="bay-well px-3.5 py-3 flex items-start gap-3 cursor-pointer">
        <input
          id="cfg-inject-desc"
          type="checkbox"
          className="mt-1 h-4 w-4 accent-[var(--accent)]"
          checked={context.injectInDescriptions}
          onChange={(e) => onContextChange({ ...context, injectInDescriptions: e.target.checked })}
        />
        <span>
          <span className="block text-sm font-semibold">Inject context in tool descriptions</span>
          <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>
            Attach compact rules, skill paths, live active-work notes, and upstream server summaries so Gemini recovers after chat compaction.
          </span>
        </span>
      </label>

      <label className="bay-well px-3.5 py-3 flex items-start gap-3 cursor-pointer">
        <input
          id="cfg-legacy-edit-fallback"
          type="checkbox"
          className="mt-1 h-4 w-4 accent-[var(--accent)]"
          checked={context.allowLegacyEditFallback}
          onChange={(e) => onContextChange({ ...context, allowLegacyEditFallback: e.target.checked })}
        />
        <span>
          <span className="block text-sm font-semibold">Allow legacy Target/Replacement fallback on edit_file</span>
          <span className="block text-xs mt-0.5" style={{ color: "var(--muted)" }}>
            Expose optional Target and Replacement parameters alongside hashline Edits. Warning: enabling this consumes more tokens because the schema grows and the model may fall back to re-emitting full old code blocks.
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
          value={context.activeWorkFile}
          onChange={(e) => onContextChange({ ...context, activeWorkFile: e.target.value })}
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
            onChange={(e) => onRecentActionsChange(e.target.value)}
          />
          <span className="block text-[11px] mt-1" style={{ color: "var(--muted)" }}>
            Returned in manage_task(Action=&quot;list&quot;) output.
          </span>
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
            onChange={(e) => onSoftBudgetChange(e.target.value)}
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
            onChange={(e) => onHardBudgetChange(e.target.value)}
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
          Caps: {Math.round(maxOutputBytes / 1024)}KB shell / {Math.round(maxUpstreamOutputBytes / 1024)}KB mcp
        </span>
      </div>
    </section>
  );
}
