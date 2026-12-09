import { useCallback, useEffect, useRef, useState } from "react";
import { LoginGate } from "./components/LoginGate";
import { NavRail, type NavPage } from "./components/NavRail";
import { api } from "./lib/api";
import { usePageEntrance } from "./lib/motion";
import { ActivityPage } from "./pages/ActivityPage";
import { OverviewPage } from "./pages/OverviewPage";
import { ServersPage } from "./pages/ServersPage";
import { SettingsPage } from "./pages/SettingsPage";

export function App() {
  const [page, setPage] = useState<NavPage>("overview");
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [directLoopback, setDirectLoopback] = useState(true);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("gwmcp-theme");
    return saved === "dark" ? "dark" : "light";
  });

  const mainRef = useRef<HTMLElement | null>(null);
  usePageEntrance(mainRef, `${authChecked}-${authenticated}-${page}`);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("gwmcp-theme", theme);
  }, [theme]);

  const checkAuth = useCallback(async () => {
    try {
      const status = await api.authStatus();
      setAuthenticated(status.authenticated);
      setDirectLoopback(status.directLoopback);
    } catch {
      setAuthenticated(false);
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const handleSelectPage = (next: NavPage) => {
    setPage(next);
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const handleUnauthorized = useCallback(() => {
    setAuthenticated(false);
  }, []);

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      setAuthenticated(false);
    }
  };

  const toggleTheme = () => setTheme((prev) => (prev === "light" ? "dark" : "light"));

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="bay-panel px-6 py-4 font-mono text-sm" style={{ color: "var(--muted)" }}>
          Checking gateway access...
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return <LoginGate theme={theme} onToggleTheme={toggleTheme} onSuccess={() => void checkAuth()} />;
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <NavRail
        active={page}
        onSelect={handleSelectPage}
        theme={theme}
        onToggleTheme={toggleTheme}
        showLogout={!directLoopback}
        onLogout={() => void handleLogout()}
      />

      <main
        id="main-content"
        ref={mainRef}
        tabIndex={-1}
        className="flex-1 min-w-0 p-4 sm:p-8 pb-24 md:pb-10 max-w-7xl w-full mx-auto outline-none"
      >
        {page === "overview" && (
          <OverviewPage
            onNavigate={handleSelectPage}
            onUnauthorized={handleUnauthorized}
          />
        )}
        {page === "servers" && <ServersPage onUnauthorized={handleUnauthorized} />}
        {page === "activity" && <ActivityPage onUnauthorized={handleUnauthorized} />}
        {page === "settings" && <SettingsPage onUnauthorized={handleUnauthorized} />}
      </main>
    </div>
  );
}
