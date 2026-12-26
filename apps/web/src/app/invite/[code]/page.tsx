"use client";

import { AuthScreen } from "@/components/auth-screen";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";

export default function AcceptInvitePage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const [login, setLogin] = useState(false);
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string>("");

  const accept = async () => {
    setStatus("busy");
    try {
      const res = await fetch(`/api/invites/${encodeURIComponent(params.code)}/accept`, {
        method: "POST",
      });
      const data = (await res.json()) as { error?: string; role?: string; userId: string; workspaceId: string; roomId?: string };
      if (res.status === 401) {
        setLogin(true);
        setStatus("idle");
        return;
      }
      if (!res.ok) throw new Error(data.error ?? "Invite could not be accepted.");
      localStorage.setItem(`project:${data.userId}`, data.workspaceId);
      if (data.roomId) sessionStorage.setItem(`invite:${data.userId}`, data.roomId);
      setStatus("done");
      setMessage(`Joined workspace as ${data.role ?? "member"}!`);
      setTimeout(() => router.push("/"), 1200);
    } catch (err) {
      setStatus("error");
      setMessage(err instanceof Error ? err.message : "Failed to accept invite.");
    }
  };

  if (login) return <AuthScreen onSuccess={() => { setLogin(false); void accept(); }} />;

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border p-6 space-y-4 shadow-sm" style={{ background: "var(--bg-surface)" }}>
        <div className="h-10 w-10 rounded-xl flex items-center justify-center text-white font-semibold" style={{ background: "var(--accent)" }}>
          RM
        </div>
        <h1 className="text-xl font-semibold">Join RelayMesh Workspace</h1>
        <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
          You have been invited to collaborate in a multiplayer AI workspace. Sign in first if you don&apos;t have an active session, then click accept.
        </p>

        {status === "done" ? (
          <div className="flex items-center gap-2 text-sm font-medium" style={{ color: "var(--accent)" }}>
            <CheckCircle2 className="h-4 w-4" />
            {message}
          </div>
        ) : (
          <button
            type="button"
            disabled={status === "busy"}
            onClick={() => void accept()}
            className="w-full py-2.5 rounded-lg text-sm font-medium text-white inline-flex items-center justify-center gap-2 cursor-pointer"
            style={{ background: "var(--accent)" }}
          >
            {status === "busy" ? "Joining…" : "Accept Invite"}
            <ArrowRight className="h-4 w-4" />
          </button>
        )}

        {status === "error" && (
          <div role="alert" className="text-xs px-3 py-2 rounded-lg border text-red-600 bg-red-50">
            {message}
          </div>
        )}

        <button
          type="button"
          onClick={() => router.push("/")}
          className="text-xs underline cursor-pointer"
          style={{ color: "var(--text-muted)" }}
        >
          Back to Sign In / Workspace
        </button>
      </div>
    </main>
  );
}
