import { PatchMarkIcon, ThemeIcon } from "./Icons";

export type NavPage = "overview" | "servers" | "activity" | "settings";

interface NavRailProps {
  active: NavPage;
  onSelect: (page: NavPage) => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  showLogout: boolean;
  onLogout: () => void;
}

const ITEMS: Array<{ id: NavPage; label: string; code: string }> = [
  { id: "overview", label: "Overview", code: "01" },
  { id: "servers", label: "Servers", code: "02" },
  { id: "activity", label: "Activity", code: "03" },
  { id: "settings", label: "Settings", code: "04" },
];

export function NavRail({ active, onSelect, theme, onToggleTheme, showLogout, onLogout }: NavRailProps) {
  const themeLabel = theme === "light" ? "Dark" : "Light";

  return (
    <>
      <header
        aria-label="Mobile console controls"
        className="md:hidden sticky top-0 z-30 flex items-center justify-between gap-2 px-4 py-2.5 border-b"
        style={{ background: "var(--surface-low)", borderColor: "var(--line)" }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <PatchMarkIcon className="w-6 h-6 shrink-0" />
          <div className="min-w-0">
            <div className="text-sm font-bold leading-tight truncate">gwmcp</div>
            <div className="font-mono text-[11px] leading-tight truncate" style={{ color: "var(--muted)" }}>
              Patch Desk
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${themeLabel} theme`}
            aria-pressed={theme === "dark"}
            className="btn-ghost px-3 text-xs whitespace-nowrap"
          >
            <ThemeIcon dark={theme === "dark"} />
            <span>{theme === "light" ? "Daylight" : "Night Room"}</span>
          </button>
          {showLogout && (
            <button type="button" onClick={onLogout} className="btn-danger-latch px-3 text-xs whitespace-nowrap">
              Sign Out
            </button>
          )}
        </div>
      </header>

      <aside
        aria-label="Primary navigation"
        className="hidden md:flex md:flex-col md:justify-between md:w-64 md:shrink-0 md:p-5 md:sticky md:top-0 md:h-screen border-r"
        style={{ background: "var(--surface-low)", borderColor: "var(--line)" }}
      >
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-3 px-2 pt-1 pb-4 border-b" style={{ borderColor: "var(--line)" }}>
            <PatchMarkIcon className="w-8 h-8 shrink-0" />
            <div>
              <div className="text-base font-bold leading-tight tracking-tight">gwmcp</div>
              <div className="font-mono text-[11px]" style={{ color: "var(--muted)" }}>
                Gemini Patch Desk
              </div>
            </div>
          </div>

          <nav className="flex flex-col gap-1.5" aria-label="Console views">
            {ITEMS.map((item) => {
              const isActive = active === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className="nav-rail-btn"
                >
                  <span className="flex items-center gap-2.5">
                    <span className="font-mono text-[11px]" style={{ color: isActive ? "var(--accent)" : "var(--muted)" }}>
                      {item.code}
                    </span>
                    <span>{item.label}</span>
                  </span>
                  {isActive && (
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ background: "var(--accent)" }}
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col gap-2 pt-4 border-t" style={{ borderColor: "var(--line)" }}>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${themeLabel} theme`}
            aria-pressed={theme === "dark"}
            className="btn-ghost w-full justify-between text-xs whitespace-nowrap"
          >
            <span className="inline-flex items-center gap-2 whitespace-nowrap">
              <ThemeIcon dark={theme === "dark"} />
              <span>{theme === "light" ? "Theme: Daylight" : "Theme: Night Room"}</span>
            </span>
          </button>
          {showLogout && (
            <button type="button" onClick={onLogout} className="btn-danger-latch w-full text-xs">
              Sign Out
            </button>
          )}
        </div>
      </aside>

      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around gap-1.5 px-3 pt-2.5 pb-[max(10px,env(safe-area-inset-bottom))] border-t"
        style={{ background: "var(--surface-low)", borderColor: "var(--line)" }}
      >
        {ITEMS.map((item) => {
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              aria-current={isActive ? "page" : undefined}
              className="flex-1 min-h-[44px] py-1.5 rounded-[10px] text-xs font-semibold cursor-pointer border flex flex-col items-center justify-center gap-0.5"
              style={{
                background: isActive ? "var(--surface)" : "transparent",
                borderColor: isActive ? "var(--accent)" : "transparent",
                color: isActive ? "var(--ink)" : "var(--muted)",
              }}
            >
              <span className="font-mono text-[10px]" style={{ color: isActive ? "var(--accent)" : "var(--muted)" }}>
                {item.code}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
