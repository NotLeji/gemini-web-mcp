interface MediaSettingsCardProps {
  maxWidthText: string;
  qualityText: string;
  ttlSecText: string;
  maxItemsText: string;
  maxMbText: string;
  onMaxWidthChange: (value: string) => void;
  onQualityChange: (value: string) => void;
  onTtlSecChange: (value: string) => void;
  onMaxItemsChange: (value: string) => void;
  onMaxMbChange: (value: string) => void;
}

export function MediaSettingsCard({
  maxWidthText,
  qualityText,
  ttlSecText,
  maxItemsText,
  maxMbText,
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
        <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
          GET /media/&lt;token&gt;
        </span>
      </div>

      <p className="text-xs m-0" style={{ color: "var(--muted)" }}>
        Large images returned by read_file or upstream MCP tools are downscaled, JPEG-compressed, and served from bounded memory via short-TTL capability URLs.
      </p>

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
