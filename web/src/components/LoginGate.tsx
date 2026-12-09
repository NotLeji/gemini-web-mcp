import { useState, type FormEvent } from "react";
import { api } from "../lib/api";

interface LoginGateProps {
  onSuccess: () => void;
}

export function LoginGate({ onSuccess }: LoginGateProps) {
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
    <div className="min-h-screen flex items-center justify-center p-4">
      <main className="m3-card w-full max-w-md p-8">
        <div
          className="inline-flex h-12 w-12 items-center justify-center rounded-2xl text-base font-bold mb-4"
          style={{ background: "var(--m3-primary-container)", color: "var(--m3-on-primary-container)" }}
        >
          GW
        </div>
        <h1 className="text-2xl font-bold m-0 mb-2">Owner Password Required</h1>
        <p className="text-sm m-0 mb-6" style={{ color: "var(--m3-on-surface-variant)" }}>
          Remote access to the gwmcp Control Desk requires your Owner Password from ~/.gemini-web-mcp/auth.json.
        </p>

        {error && (
          <div
            role="alert"
            className="mb-4 px-4 py-3 rounded-2xl text-sm font-medium"
            style={{ background: "var(--m3-error-container)", color: "var(--m3-on-error-container)" }}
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
              className="m3-input font-mono"
              placeholder="Paste Owner Password"
            />
          </div>
          <button type="submit" disabled={submitting} className="m3-btn-primary w-full">
            {submitting ? "Signing in..." : "Unlock Control Desk"}
          </button>
        </form>
      </main>
    </div>
  );
}
