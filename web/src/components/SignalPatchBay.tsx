import { useEffect, useRef, useState } from "react";
import { gsap } from "gsap";
import type { DaemonStatus, UpstreamServerItem } from "../lib/api";
import { prefersReducedMotion } from "../lib/motion";
import type { NavPage } from "./NavRail";

interface SignalPatchBayProps {
  status: DaemonStatus;
  servers: UpstreamServerItem[];
  onNavigate: (page: NavPage) => void;
}

interface FixedJack {
  id: string;
  label: string;
  summary: string;
  kind: "native" | "router";
}

const FIXED_JACKS: FixedJack[] = [
  { id: "read_file", label: "read_file", summary: "Read file slices or bounded workspace text", kind: "native" },
  { id: "write_file", label: "write_file", summary: "Create or overwrite workspace files", kind: "native" },
  { id: "edit_file", label: "edit_file", summary: "Targeted string replacement edits", kind: "native" },
  { id: "run_command", label: "run_command", summary: "PTY shell runner with smart hold fallback", kind: "native" },
  { id: "manage_task", label: "manage_task", summary: "Poll, signal, or terminate background tasks", kind: "native" },
  { id: "inspect_image", label: "inspect_image", summary: "Inspect local images with sandbox curl + view_file workflow", kind: "native" },
  { id: "mcp", label: "mcp", summary: "Unified router across all configured upstreams", kind: "router" },
];

const ROW_PITCH = 52;
const ROW_CENTER = 23;

function jackTone(srv: UpstreamServerItem): { stroke: string; dot: string; label: string } {
  if (!srv.enabled) return { stroke: "var(--outline)", dot: "var(--outline)", label: "disabled" };
  if (srv.status === "connected") return { stroke: "var(--signal)", dot: "var(--signal)", label: "connected" };
  if (srv.status === "offline" || srv.status === "error") {
    return { stroke: "var(--danger)", dot: "var(--danger)", label: srv.status };
  }
  return { stroke: "var(--warn)", dot: "var(--warn)", label: "idle" };
}

function plural(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

export function SignalPatchBay({ status, servers, onNavigate }: SignalPatchBayProps) {
  const [selectedId, setSelectedId] = useState<string>("mcp");
  const svgRef = useRef<SVGSVGElement | null>(null);

  const visibleServers = servers.slice(0, 6);
  const overflowCount = Math.max(0, servers.length - visibleServers.length);
  const slotCount = Math.max(FIXED_JACKS.length, visibleServers.length || 1);
  const svgHeight = slotCount * ROW_PITCH - 6;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || prefersReducedMotion()) return;
    const beads = Array.from(svg.querySelectorAll<SVGCircleElement>("[data-signal-bead]"));
    if (beads.length === 0) return;

    let progress = 0;
    const tick = () => {
      progress = (progress + 0.008 * gsap.ticker.deltaRatio()) % 1;
      for (let i = 0; i < beads.length; i++) {
        const bead = beads[i];
        const pathId = bead.dataset.signalBead;
        const pathEl = pathId ? svg.querySelector<SVGPathElement>(`#${pathId}`) : null;
        if (!pathEl) continue;
        const len = pathEl.getTotalLength();
        const t = (progress + i * 0.23) % 1;
        const pt = pathEl.getPointAtLength(len * t);
        bead.setAttribute("cx", pt.x.toFixed(1));
        bead.setAttribute("cy", pt.y.toFixed(1));
      }
    };
    gsap.ticker.add(tick);
    return () => {
      gsap.ticker.remove(tick);
    };
  }, [servers, status.activeSessions]);

  const activeJack = FIXED_JACKS.find((j) => j.id === selectedId);
  const activeServer = servers.find((s) => s.id === selectedId);
  const isMultiplexFocus = selectedId === "mcp" || Boolean(activeServer);

  const inspectorCopy = activeServer
    ? `${activeServer.id} (${activeServer.transport}, ${activeServer.enabled ? activeServer.status : "disabled"})${
        activeServer.toolCount !== null ? ` / ${plural(activeServer.toolCount, "tool")} discovered` : " / lazy connect on first call"
      }`
    : activeJack
      ? activeJack.id === "run_command"
        ? `${activeJack.label} / ${plural(status.runningTasks.length, "running PTY task")}`
        : activeJack.id === "mcp"
          ? `${activeJack.label} / multiplexes ${status.connectedUpstreams} connected of ${plural(status.upstreamCount, "configured upstream")}`
          : `${activeJack.label} / ${activeJack.summary}`
      : "Select any jack to inspect live routing state";

  const mcpJackY = FIXED_JACKS.findIndex((j) => j.id === "mcp") * ROW_PITCH + ROW_CENTER;

  return (
    <section
      aria-label="Live Signal Patch Bay"
      className="bay-panel p-5 sm:p-6 flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--line)" }}>
        <div>
          <div className="type-bus-label">Signal Patch Bay</div>
          <div className="font-mono text-xs mt-0.5" style={{ color: "var(--muted)" }}>
            127.0.0.1:{status.port}/mcp
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold"
            style={{
              background: status.publicMcpUrl ? "var(--signal-soft)" : "var(--warn-soft)",
              color: status.publicMcpUrl ? "var(--on-signal-soft)" : "var(--on-warn-soft)",
            }}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: status.publicMcpUrl ? "var(--signal)" : "var(--warn)" }}
            />
            {status.publicMcpUrl ? "Public Gate Ready" : "Loopback Only"}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)] gap-3 sm:gap-0 items-stretch">
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="type-bus-label whitespace-nowrap">Fixed {FIXED_JACKS.length}-Tool Surface</span>
            <span className="font-mono text-[11px] whitespace-nowrap shrink-0" style={{ color: "var(--muted)" }}>
              Select jack
            </span>
          </div>
          <div className="flex flex-col gap-[6px]">
            {FIXED_JACKS.map((jack) => {
              const isSelected = selectedId === jack.id;
              const isRouter = jack.kind === "router";
              return (
                <button
                  key={jack.id}
                  type="button"
                  onMouseEnter={() => setSelectedId(jack.id)}
                  onFocus={() => setSelectedId(jack.id)}
                  onClick={() => {
                    setSelectedId(jack.id);
                    if (isRouter) onNavigate("servers");
                  }}
                  aria-pressed={isSelected}
                  className="h-[46px] px-3 rounded-[10px] border flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
                  style={{
                    background: isSelected ? "var(--surface-well)" : "var(--surface-low)",
                    borderColor: isSelected ? "var(--accent)" : isRouter ? "var(--outline)" : "var(--line)",
                    color: "var(--ink)",
                  }}
                >
                  <span className="font-mono text-xs sm:text-[13px] font-semibold truncate">{jack.label}</span>
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    {isRouter && (
                      <span
                        className="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded"
                        style={{ background: "var(--surface)", color: "var(--muted)" }}
                      >
                        Trunk
                      </span>
                    )}
                    {jack.id === "run_command" && status.runningTasks.length > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold"
                        style={{ background: "var(--accent-soft)", color: "var(--on-accent-soft)" }}
                      >
                        {status.runningTasks.length}
                      </span>
                    )}
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ background: isRouter ? "var(--accent)" : "var(--signal)" }}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="hidden sm:flex flex-col pt-[22px]" aria-hidden="true">
          <svg
            ref={svgRef}
            width="56"
            height={svgHeight}
            viewBox={`0 0 56 ${svgHeight}`}
            className="overflow-visible"
          >
            {visibleServers.length === 0 ? (
              <path
                d={`M 0 ${mcpJackY} C 28 ${mcpJackY}, 28 ${ROW_CENTER}, 56 ${ROW_CENTER}`}
                fill="none"
                stroke="var(--outline)"
                strokeOpacity="0.9"
                strokeWidth="1.75"
                strokeDasharray="4 4"
              />
            ) : (
              visibleServers.map((srv, idx) => {
                const targetY = idx * ROW_PITCH + ROW_CENTER;
                const d = `M 0 ${mcpJackY} C 28 ${mcpJackY}, 28 ${targetY}, 56 ${targetY}`;
                const pathId = `patch-cord-${idx}`;
                const tone = jackTone(srv);
                const isSelected = selectedId === srv.id || (selectedId === "mcp" && srv.enabled);
                const isConnected = srv.enabled && srv.status === "connected";
                return (
                  <g key={srv.id}>
                    <path
                      id={pathId}
                      d={d}
                      fill="none"
                      stroke={isSelected ? tone.stroke : "var(--outline)"}
                      strokeOpacity={isMultiplexFocus ? (isSelected ? 1 : 0.78) : 0.55}
                      strokeWidth={isConnected || isSelected ? "2.25" : "1.75"}
                      strokeDasharray={isConnected ? undefined : "5 4"}
                    />
                    {isConnected && (
                      <circle
                        data-signal-bead={pathId}
                        cx="0"
                        cy={mcpJackY}
                        r="3"
                        fill="var(--accent)"
                      />
                    )}
                  </g>
                );
              })
            )}
          </svg>
        </div>

        <div>
          <div className="type-bus-label mb-2 whitespace-nowrap">
            Patched Upstreams ({status.connectedUpstreams}/{status.upstreamCount})
          </div>
          {visibleServers.length === 0 ? (
            <button
              type="button"
              onClick={() => onNavigate("servers")}
              className="w-full min-h-[46px] p-3 rounded-[10px] border border-dashed text-left cursor-pointer"
              style={{
                background: "var(--surface-low)",
                borderColor: "var(--outline)",
                color: "var(--muted)",
              }}
            >
              <span className="block text-xs font-semibold" style={{ color: "var(--ink)" }}>
                No upstream MCPs patched
              </span>
              <span className="block text-xs mt-0.5">Open Servers to attach stdio or HTTP tools</span>
            </button>
          ) : (
            <div className="flex flex-col gap-[6px]">
              {visibleServers.map((srv) => {
                const isSelected = selectedId === srv.id;
                const tone = jackTone(srv);
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onMouseEnter={() => setSelectedId(srv.id)}
                    onFocus={() => setSelectedId(srv.id)}
                    onClick={() => onNavigate("servers")}
                    className="h-[46px] px-3 rounded-[10px] border flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
                    style={{
                      background: isSelected ? "var(--surface-well)" : "var(--surface-low)",
                      borderColor: isSelected ? "var(--accent)" : "var(--line)",
                      color: "var(--ink)",
                    }}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ background: tone.dot }}
                      />
                      <span className="font-mono text-xs sm:text-[13px] font-semibold truncate">{srv.id}</span>
                    </div>
                    <span className="font-mono text-[11px] shrink-0" style={{ color: "var(--muted)" }}>
                      {srv.transport} / {tone.label}
                    </span>
                  </button>
                );
              })}
              {overflowCount > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate("servers")}
                  className="btn-ghost text-xs w-full"
                >
                  View +{overflowCount} more {overflowCount === 1 ? "upstream" : "upstreams"}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div
        className="bay-socket px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
        aria-live="polite"
      >
        <span className="font-mono break-all" style={{ color: "var(--ink)" }}>
          {inspectorCopy}
        </span>
        <span className="font-mono shrink-0" style={{ color: "var(--muted)" }}>
          OAuth 2.1 / {plural(status.activeSessions, "session")}
        </span>
      </div>
    </section>
  );
}
