import { useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { PatchMarkIcon, ThemeIcon } from "./Icons";

interface LoginGateProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onSuccess: () => void;
}

export function LoginGate({ theme, onToggleTheme, onSuccess }: LoginGateProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.login(password);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-between p-4 sm:p-8">
      <div className="flex items-center justify-between max-w-4xl w-full mx-auto">
        <div className="flex items-center gap-2.5">
          <PatchMarkIcon className="w-7 h-7" />
          <span className="font-bold text-base">gwmcp</span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-pressed={theme === "dark"}
          className="btn-ghost text-xs"
        >
          <ThemeIcon dark={theme === "dark"} />
          <span>{theme === "light" ? "Daylight" : "Night"}</span>
        </button>
      </div>

      <main className="bay-panel w-full max-w-lg mx-auto p-6 sm:p-8 my-8">
        <div className="type-bus-label mb-2">Remote Security Gate</div>
        <h1 className="type-display mb-3">Owner Password Required</h1>
        <p className="text-sm m-0 mb-6" style={{ color: "var(--muted)" }}>
          Proxied or remote connections to the gwmcp Patch Desk require your Owner Password from{" "}
          <code className="font-mono text-xs">~/.gemini-web-mcp/auth.json</code>.
        </p>

        {error && (
          <div
            role="alert"
            className="mb-4 px-4 py-3 rounded-[12px] text-sm font-medium"
            style={{ background: "var(--danger-soft)", color: "var(--on-danger-soft)" }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="owner-password" className="block text-sm font-semibold mb-1.5">
              Owner Password
            </label>
            <input
              id="owner-password"
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="bay-input font-mono"
              placeholder="Paste Owner Password"
            />
          </div>
          <button type="submit" disabled={submitting} className="btn-latch w-full">
            {submitting ? "Verifying..." : "Unlock Control Desk"}
          </button>
        </form>
      </main>

      <footer className="text-center font-mono text-xs" style={{ color: "var(--muted)" }}>
        HttpOnly SameSite=Lax cookie session
      </footer>
    </div>
  );
}
