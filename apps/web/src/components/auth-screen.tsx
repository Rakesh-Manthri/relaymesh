"use client";

import { useState } from "react";
import { ArrowRight, MessagesSquare, Sun, Moon } from "lucide-react";
import { useTheme } from "./providers";

export function AuthScreen({ onSuccess }: { onSuccess: () => void | Promise<void> }) {
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const payload =
        mode === "login"
          ? { email, password }
          : { email, password, displayName, handle };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Authentication failed");
      await onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="auth-page min-h-dvh grid place-items-center p-5 relative">
      <button onClick={toggleTheme} aria-label="Toggle theme" className="absolute top-5 right-5 rounded-full p-3 border bg-[var(--bg-surface)]">
        {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
      </button>
      <section className="w-full max-w-sm my-12">
        <div className="flex items-center justify-center gap-2.5 mb-7 font-semibold tracking-tight text-xl">
          <div className="brand-mark"><MessagesSquare size={24} /></div> RelayMesh
        </div>
        <div className="rounded-3xl p-6 sm:p-7 border shadow-xl shadow-black/5 bg-[var(--bg-surface)]">
          <h1 className="text-2xl tracking-tight font-semibold">{mode === "login" ? "Welcome back" : "Join RelayMesh"}</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1 mb-6">
            {mode === "login" ? "Sign in to continue your chats." : "Create a space for your team and AI."}
          </p>
            <div className="flex rounded-lg p-1 mb-5" style={{ background: "var(--bg-elevated)" }}>
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition cursor-pointer ${
                  mode === "login" ? "shadow-xs" : ""
                }`}
                style={{
                  background: mode === "login" ? "var(--bg-surface)" : "transparent",
                  color: mode === "login" ? "var(--text-primary)" : "var(--text-secondary)",
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("signup");
                  setError(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition cursor-pointer ${
                  mode === "signup" ? "shadow-xs" : ""
                }`}
                style={{
                  background: mode === "signup" ? "var(--bg-surface)" : "transparent",
                  color: mode === "signup" ? "var(--text-primary)" : "var(--text-secondary)",
                }}
              >
                Create account
              </button>
            </div>

            <form onSubmit={submit} className="space-y-3.5">
              {mode === "signup" && (
                <>
                  <div>
                    <label className="block text-xs font-medium mb-1" htmlFor="auth-display-name">
                      Display name
                    </label>
                    <input
                      id="auth-display-name"
                      type="text"
                      required
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full px-3 py-2 text-sm rounded-lg border outline-none focus:ring-2 focus:ring-teal-500/30"
                      style={{ background: "var(--bg-surface)" }}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1" htmlFor="auth-handle">
                      Handle
                    </label>
                    <input
                      id="auth-handle"
                      type="text"
                      required
                      value={handle}
                      onChange={(e) => setHandle(e.target.value)}
                      placeholder="alex"
                      className="w-full px-3 py-2 text-sm rounded-lg border outline-none focus:ring-2 focus:ring-teal-500/30"
                      style={{ background: "var(--bg-surface)" }}
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-medium mb-1" htmlFor="auth-email">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@team.dev"
                  className="w-full px-3 py-2 text-sm rounded-lg border outline-none focus:ring-2 focus:ring-teal-500/30"
                  style={{ background: "var(--bg-surface)" }}
                />
              </div>

              <div>
                <label className="block text-xs font-medium mb-1" htmlFor="auth-password">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === "signup" ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 text-sm rounded-lg border outline-none focus:ring-2 focus:ring-teal-500/30"
                  style={{ background: "var(--bg-surface)" }}
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="text-xs px-3 py-2 rounded-lg border"
                  style={{
                    background: "var(--danger-soft)",
                    color: "var(--danger)",
                    borderColor: "var(--danger)",
                  }}
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-white rounded-lg transition hover:opacity-95 disabled:opacity-60 cursor-pointer"
                style={{ background: "var(--accent)" }}
              >
                {loading
                  ? "Connecting…"
                  : mode === "login"
                    ? "Enter Workspace"
                    : "Create Workspace Account"}
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
        </div>
      </section>
    </main>
  );
}
