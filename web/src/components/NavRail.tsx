export type NavPage = "overview" | "servers" | "activity" | "settings";

interface NavRailProps {
  active: NavPage;
  onSelect: (page: NavPage) => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  showLogout: boolean;
  onLogout: () => void;
}

const ITEMS: Array<{ id: NavPage; label: string; short: string }> = [
  { id: "overview", label: "Overview", short: "Home" },
  { id: "servers", label: "MCP Servers", short: "Servers" },
  { id: "activity", label: "Activity", short: "Logs" },
  { id: "settings", label: "Settings", short: "Config" },
];

export function NavRail({ active, onSelect, theme, onToggleTheme, showLogout, onLogout }: NavRailProps) {
  return (
    <>
      <aside
        aria-label="Primary navigation"
        className="hidden md:flex md:flex-col md:justify-between md:w-64 md:shrink-0 md:p-5 border-r"
        style={{ background: "var(--m3-surface-low)", borderColor: "var(--m3-outline-variant)" }}
      >
        <div>
          <div className="px-3 pb-6 pt-2">
            <div className="inline-flex items-center gap-2.5">
              <span
                className="inline-flex h-10 w-10 items-center justify-center rounded-2xl text-sm font-bold"
                style={{ background: "var(--m3-primary-container)", color: "var(--m3-on-primary-container)" }}
              >
                GW
              </span>
              <div>
                <div className="text-base font-bold leading-tight">gwmcp</div>
                <div className="text-xs" style={{ color: "var(--m3-on-surface-variant)" }}>
                  Gemini Web Gateway
                </div>
              </div>
            </div>
          </div>

          <nav className="flex flex-col gap-1.5">
            {ITEMS.map((item) => {
              const isActive = active === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelect(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className="flex items-center justify-between px-4 text-left text-sm font-semibold cursor-pointer border-0"
                  style={{
                    minHeight: "48px",
                    borderRadius: "999px",
                    background: isActive ? "var(--m3-primary-container)" : "transparent",
                    color: isActive ? "var(--m3-on-primary-container)" : "var(--m3-on-surface-variant)",
                    transition: "background-color 180ms var(--m3-spring), color 180ms var(--m3-spring)",
                  }}
                >
                  <span>{item.label}</span>
                  {isActive && (
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: "var(--m3-primary)" }}
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-col gap-2 pt-4 border-t" style={{ borderColor: "var(--m3-outline-variant)" }}>
          <button type="button" onClick={onToggleTheme} className="m3-btn-tonal text-sm">
            Theme: {theme === "light" ? "Light" : "Dark"}
          </button>
          {showLogout && (
            <button type="button" onClick={onLogout} className="m3-btn-danger text-sm">
              Sign Out
            </button>
          )}
        </div>
      </aside>

      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around px-2 py-2 border-t"
        style={{ background: "var(--m3-surface-low)", borderColor: "var(--m3-outline-variant)" }}
      >
        {ITEMS.map((item) => {
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              aria-current={isActive ? "page" : undefined}
              className="flex-1 mx-1 text-xs font-semibold cursor-pointer border-0"
              style={{
                minHeight: "44px",
                borderRadius: "999px",
                background: isActive ? "var(--m3-primary-container)" : "transparent",
                color: isActive ? "var(--m3-on-primary-container)" : "var(--m3-on-surface-variant)",
              }}
            >
              {item.short}
            </button>
          );
        })}
      </nav>
    </>
  );
}
