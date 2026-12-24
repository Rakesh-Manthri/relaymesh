"use client";

import { useState } from "react";
import { ArrowRight, KeyRound, Lock, ShieldCheck, Sparkles, Users } from "lucide-react";
import { useTheme } from "./providers";

export function AuthScreen({ onSuccess }: { onSuccess: () => void }) {
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const demoEnabled = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";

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
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setLoading(false);
    }
  };

  const quickDemoLogin = async (demoEmail: string, demoPassword: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: demoEmail, password: demoPassword }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Demo sign-in failed");
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen flex flex-col">
      <header className="flex items-center justify-between px-6 py-4 max-w-6xl w-full mx-auto">
        <div className="flex items-center gap-2.5">
          <div
            className="h-8 w-8 rounded-lg flex items-center justify-center text-white font-semibold text-sm shadow-sm"
            style={{ background: "var(--accent)" }}
          >
            RM
          </div>
          <span className="font-semibold tracking-tight text-base">RelayMesh</span>
          <span
            className="text-[11px] font-mono px-1.5 py-0.5 rounded border"
            style={{ color: "var(--text-muted)", background: "var(--bg-surface)" }}
          >
            v0.1.0 MIT
          </span>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          className="text-xs px-3 py-1.5 rounded-lg border hover:opacity-80 transition cursor-pointer"
          style={{ background: "var(--bg-surface)", color: "var(--text-secondary)" }}
        >
          {theme === "light" ? "Dark theme" : "Light theme"}
        </button>
      </header>

      <div className="flex-1 flex items-center justify-center px-6 py-8">
        <div className="max-w-5xl w-full grid lg:grid-cols-12 gap-10 items-center">
          <section className="lg:col-span-7 space-y-6">
            <h1 className="text-4xl lg:text-5xl font-semibold tracking-tight leading-[1.08]">
              Multiplayer AI rooms for teams that build together.
            </h1>
            <p className="text-base leading-relaxed max-w-xl" style={{ color: "var(--text-secondary)" }}>
              One open-source workspace where humans, multiple AI models, strictly room-scoped
              knowledge bases, and approval-gated MCP tools stream in sync. Zero subscription lock-in.
            </p>

            <div className="grid sm:grid-cols-2 gap-3 pt-2">
              {[
                {
                  icon: Users,
                  title: "Live Fan-Out & Turn Locks",
                  desc: "Single LLM invocation streamed identically to every member with Model Arena voting.",
                },
                {
                  icon: KeyRound,
                  title: "Dual-Scope BYOK Vault",
                  desc: "Pool personal or workspace free-tier keys encrypted with AES-256-GCM and 429 fallback.",
                },
                {
                  icon: ShieldCheck,
                  title: "HITL-Gated MCP v2 Tools",
                  desc: "Personal credentials stay isolated; mutating tools pause for Admin Approve Once cards.",
                },
                {
                  icon: Lock,
                  title: "Private Whispers & Scoped RAG",
                  desc: "Draft privately using room files, or verify every answer with [1] chunk citations.",
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="rounded-xl border p-4 backdrop-blur-sm"
                  style={{ background: "var(--bg-glass)" }}
                >
                  <item.icon className="h-4 w-4 mb-2" style={{ color: "var(--accent)" }} />
                  <h2 className="text-sm font-medium mb-1">{item.title}</h2>
                  <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section
            className="lg:col-span-5 rounded-2xl border p-6 shadow-sm backdrop-blur-md"
            style={{ background: "var(--bg-glass)" }}
          >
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

            {demoEnabled && (
              <div className="mt-5 pt-5 border-t space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
                  <Sparkles className="h-3.5 w-3.5" style={{ color: "var(--accent)" }} />
                  Public Demo Sandbox ($0 zero-key streaming ready)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => quickDemoLogin("admin@relaymesh.dev", "RelayAdmin!2026")}
                    className="px-3 py-2 rounded-lg border text-left hover:opacity-90 transition cursor-pointer"
                    style={{ background: "var(--bg-surface)" }}
                  >
                    <div className="text-xs font-medium">Demo Admin</div>
                    <div className="text-[10px] font-mono truncate" style={{ color: "var(--text-muted)" }}>
                      Owner · HITL Approver
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => quickDemoLogin("maya@relaymesh.dev", "RelayMember!2026")}
                    className="px-3 py-2 rounded-lg border text-left hover:opacity-90 transition cursor-pointer"
                    style={{ background: "var(--bg-surface)" }}
                  >
                    <div className="text-xs font-medium">Demo Member</div>
                    <div className="text-[10px] font-mono truncate" style={{ color: "var(--text-muted)" }}>
                      Maya · Collaborator
                    </div>
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
