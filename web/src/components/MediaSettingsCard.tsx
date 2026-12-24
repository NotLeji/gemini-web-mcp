import type { MediaSettings } from "../lib/api";

const DELIVERY_MODES: ReadonlyArray<{
  value: MediaSettings["deliveryMode"];
  label: string;
  hint: string;
}> = [
  { value: "url", label: "URL Only", hint: "Store in memory and return ephemeral /media/ link (text-only)" },
  { value: "inline", label: "Inline Image", hint: "Send optimized MCP ImageContent directly for model vision" },
  { value: "both", label: "Both", hint: "Send inline ImageContent plus ephemeral /media/ link" },
];

interface MediaSettingsCardProps {
  deliveryMode: MediaSettings["deliveryMode"];
  maxWidthText: string;
  qualityText: string;
  ttlSecText: string;
  maxItemsText: string;
  maxMbText: string;
  onDeliveryModeChange: (mode: MediaSettings["deliveryMode"]) => void;
  onMaxWidthChange: (value: string) => void;
  onQualityChange: (value: string) => void;
  onTtlSecChange: (value: string) => void;
  onMaxItemsChange: (value: string) => void;
  onMaxMbChange: (value: string) => void;
}

export function MediaSettingsCard({
  deliveryMode,
  maxWidthText,
  qualityText,
  ttlSecText,
  maxItemsText,
  maxMbText,
  onDeliveryModeChange,
  onMaxWidthChange,
  onQualityChange,
  onTtlSecChange,
  onMaxItemsChange,
  onMaxMbChange,
}: MediaSettingsCardProps) {
  return (
    <section className="bay-panel p-5 sm:p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-lg font-bold">Media &amp; Ephemeral Links</h2>
        <div className="flex items-center gap-2">
          <span
            className="font-mono text-[11px] font-semibold uppercase px-2.5 py-1 rounded-full"
            style={{
              background:
                deliveryMode === "url"
                  ? "var(--surface-well)"
                  : deliveryMode === "inline"
                    ? "var(--signal-soft)"
                    : "var(--warn-soft)",
              color:
                deliveryMode === "url"
                  ? "var(--muted)"
                  : deliveryMode === "inline"
                    ? "var(--on-signal-soft)"
                    : "var(--on-warn-soft)",
            }}
          >
            {deliveryMode}
          </span>
          <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
            GET /media/&lt;token&gt;
          </span>
        </div>
      </div>

      <p className="text-xs m-0" style={{ color: "var(--muted)" }}>
        Images returned by read_file or upstream MCP tools are downscaled and JPEG-compressed, then delivered as an ephemeral capability URL, inline MCP ImageContent, or both.
      </p>

      <fieldset className="border-0 p-0 m-0">
        <legend className="block text-sm font-semibold mb-2">Delivery Mode</legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {DELIVERY_MODES.map((option) => {
            const active = deliveryMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => onDeliveryModeChange(option.value)}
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

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label htmlFor="cfg-media-max-width" className="block text-sm font-semibold mb-1">
            Max Image Width (px)
          </label>
          <input
            id="cfg-media-max-width"
            type="number"
            min={128}
            max={4096}
            step={64}
            className="bay-input font-mono"
            value={maxWidthText}
            onChange={(e) => onMaxWidthChange(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="cfg-media-quality" className="block text-sm font-semibold mb-1">
            JPEG Quality (%)
          </label>
          <input
            id="cfg-media-quality"
            type="number"
            min={20}
            max={95}
            className="bay-input font-mono"
            value={qualityText}
            onChange={(e) => onQualityChange(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="cfg-media-ttl" className="block text-sm font-semibold mb-1">
            Link TTL (sec)
          </label>
          <input
            id="cfg-media-ttl"
            type="number"
            min={30}
            max={3600}
            step={30}
            className="bay-input font-mono"
            value={ttlSecText}
            onChange={(e) => onTtlSecChange(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="cfg-media-max-items" className="block text-sm font-semibold mb-1">
            Max Cached Items
          </label>
          <input
            id="cfg-media-max-items"
            type="number"
            min={4}
            max={512}
            className="bay-input font-mono"
            value={maxItemsText}
            onChange={(e) => onMaxItemsChange(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="cfg-media-max-mb" className="block text-sm font-semibold mb-1">
            Max Cache Size (MB)
          </label>
          <input
            id="cfg-media-max-mb"
            type="number"
            min={1}
            max={512}
            className="bay-input font-mono"
            value={maxMbText}
            onChange={(e) => onMaxMbChange(e.target.value)}
          />
        </div>
      </div>
    </section>
  );
}
