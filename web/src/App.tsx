import { useCallback, useEffect, useState } from "react";
import { LoginGate } from "./components/LoginGate";
import { NavRail, type NavPage } from "./components/NavRail";
import { api } from "./lib/api";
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

  const handleLogout = async () => {
    await api.logout();
    setAuthenticated(false);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm" style={{ color: "var(--m3-on-surface-variant)" }}>
        Checking gateway access...
      </div>
    );
  }

  if (!authenticated) {
    return <LoginGate onSuccess={() => void checkAuth()} />;
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <NavRail
        active={page}
        onSelect={setPage}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === "light" ? "dark" : "light"))}
        showLogout={!directLoopback}
        onLogout={() => void handleLogout()}
      />

      <main className="flex-1 p-5 sm:p-8 pb-24 md:pb-8 max-w-6xl w-full mx-auto">
        {page === "overview" && <OverviewPage onUnauthorized={() => setAuthenticated(false)} />}
        {page === "servers" && <ServersPage onUnauthorized={() => setAuthenticated(false)} />}
        {page === "activity" && <ActivityPage onUnauthorized={() => setAuthenticated(false)} />}
        {page === "settings" && <SettingsPage onUnauthorized={() => setAuthenticated(false)} />}
      </main>
    </div>
  );
}
