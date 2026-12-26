"use client";

import { useEffect, useState } from "react";
import { MODEL_CATALOG } from "@relaymesh/shared/browser";
import {
  Activity,
  Bot,
  Check,
  Copy,
  KeyRound,
  Plus,
  Settings,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { MemberDTO, PersonaDTO, Role, WorkspaceDTO } from "@/lib/client-types";

export type SettingsTab = "vault" | "members" | "personas" | "governance" | "audit";

interface ApiKeyDTO {
  id: string;
  scope: "personal" | "workspace";
  provider: string;
  label: string;
  keyHint: string;
  baseUrl: string | null;
  canDelete: boolean;
}

interface InviteDTO {
  id: string;
  codePreview: string;
  role: Role;
  maxUses: number;
  usesCount: number;
  expiresAt: string;
  revokedAt: string | null;
}

interface AuditDTO {
  id: string;
  action: string;
  targetType: string;
  actorName: string | null;
  actorHandle: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export function SettingsModal({
  open,
  tab,
  onTabChange,
  onClose,
  workspace,
  available,
  privateChannel,
  role,
  members,
  personas,
  onUpdated,
}: {
  open: boolean;
  tab: SettingsTab;
  onTabChange: (t: SettingsTab) => void;
  onClose: () => void;
  workspace: WorkspaceDTO;
  available: string[];
  privateChannel?: { id: string; name: string };
  role: Role;
  members: MemberDTO[];
  personas: PersonaDTO[];
  onUpdated: () => void;
}) {
  const isAdmin = role === "owner" || role === "admin";
  const [keys, setKeys] = useState<ApiKeyDTO[]>([]);
  const [invites, setInvites] = useState<InviteDTO[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditDTO[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const [keyProvider, setKeyProvider] = useState("gemini");
  const [keyScope, setKeyScope] = useState<"personal" | "workspace">("personal");
  const [keyLabel, setKeyLabel] = useState("");
  const [keyValue, setKeyValue] = useState("");

  const [inviteRole, setInviteRole] = useState<"member" | "admin" | "guest">("member");
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [pSlug, setPSlug] = useState("");
  const [pName, setPName] = useState("");
  const [pPrompt, setPPrompt] = useState("");
  const [pModel, setPModel] = useState("");
  const personaModel = available.includes(pModel) ? pModel : available[0] ?? "";

  const [instructions, setInstructions] = useState(workspace.instructions);
  const [tokenLimit, setTokenLimit] = useState(String(workspace.dailyTokenLimit));
  const [reqLimit, setReqLimit] = useState(String(workspace.dailyRequestLimit));
  const [auditFilter, setAuditFilter] = useState("");

  const loadTabData = async (t: SettingsTab) => {
    setNotice(null);
    if (t === "vault") {
      const r = await fetch(`/api/workspaces/${workspace.id}/keys`);
      if (r.ok) setKeys(((await r.json()) as { keys: ApiKeyDTO[] }).keys ?? []);
    } else if (t === "members" && isAdmin) {
      const r = await fetch(`/api/workspaces/${workspace.id}/invites`);
      if (r.ok) setInvites(((await r.json()) as { invites: InviteDTO[] }).invites ?? []);
    } else if (t === "audit" && isAdmin) {
      const q = auditFilter ? `?action=${encodeURIComponent(auditFilter)}` : "";
      const r = await fetch(`/api/workspaces/${workspace.id}/audit${q}`);
      if (r.ok) setAuditLogs(((await r.json()) as { logs: AuditDTO[] }).logs ?? []);
    }
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    const run = async () => {
      if (tab === "vault") {
        const r = await fetch(`/api/workspaces/${workspace.id}/keys`);
        if (r.ok && active) setKeys(((await r.json()) as { keys: ApiKeyDTO[] }).keys ?? []);
      } else if (tab === "members" && isAdmin) {
        const r = await fetch(`/api/workspaces/${workspace.id}/invites`);
        if (r.ok && active) setInvites(((await r.json()) as { invites: InviteDTO[] }).invites ?? []);
      } else if (tab === "audit" && isAdmin) {
        const r = await fetch(`/api/workspaces/${workspace.id}/audit`);
        if (r.ok && active) setAuditLogs(((await r.json()) as { logs: AuditDTO[] }).logs ?? []);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [open, tab, workspace.id, isAdmin]);

  if (!open) return null;

  const addKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const res = await fetch(`/api/workspaces/${workspace.id}/keys`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scope: keyScope,
        provider: keyProvider,
        label: keyLabel,
        apiKey: keyValue,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error ?? "Could not store key");
      return;
    }
    setKeyLabel("");
    setKeyValue("");
    setNotice("Key encrypted with AES-256-GCM and saved.");
    void loadTabData("vault");
    onUpdated();
  };

  const deleteKey = async (keyId: string) => {
    await fetch(`/api/workspaces/${workspace.id}/keys?keyId=${keyId}`, { method: "DELETE" });
    void loadTabData("vault");
    onUpdated();
  };

  const createInvite = async () => {
    setNotice(null);
    const res = await fetch(`/api/workspaces/${workspace.id}/invites`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ roomId: privateChannel?.id, role: inviteRole, maxUses: 5, expiresInHours: 72 }),
    });
    const data = (await res.json()) as { code?: string; inviteUrl?: string; error?: string };
    if (!res.ok) {
      setNotice(data.error ?? "Failed to create invite");
      return;
    }
    setLastInviteUrl(data.code ? `${window.location.origin}/invite/${data.code}` : data.inviteUrl ?? null);
    void loadTabData("members");
  };

  const revokeInvite = async (inviteId: string) => {
    await fetch(`/api/workspaces/${workspace.id}/invites?inviteId=${inviteId}`, { method: "DELETE" });
    void loadTabData("members");
  };

  const updateMemberRole = async (userId: string, newRole: Role) => {
    await fetch(`/api/workspaces/${workspace.id}/members`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, role: newRole }),
    });
    onUpdated();
  };

  const addPersona = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch(`/api/workspaces/${workspace.id}/personas`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: pSlug.toLowerCase().trim(),
        name: pName.trim(),
        systemPrompt: pPrompt.trim(),
        defaultModel: personaModel,
        ragEnabled: true,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error ?? "Failed to create persona");
      return;
    }
    setPSlug("");
    setPName("");
    setPPrompt("");
    setNotice("Persona created!");
    onUpdated();
  };

  const saveGovernance = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch(`/api/workspaces/${workspace.id}/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        instructions,
        dailyTokenLimit: Number.parseInt(tokenLimit, 10),
        dailyRequestLimit: Number.parseInt(reqLimit, 10),
      }),
    });
    if (res.ok) {
      setNotice("Project settings saved.");
      onUpdated();
    } else setNotice("Could not save project settings. Check the limits.");
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof KeyRound; adminOnly?: boolean }> = [
    { id: "vault", label: "BYOK Vault", icon: KeyRound },
    { id: "members", label: "Members & Invites", icon: Users },
    { id: "personas", label: "Personas", icon: Bot },
    { id: "governance", label: "Project", icon: Settings, adminOnly: true },
    { id: "audit", label: "Audit Log", icon: Activity, adminOnly: true },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ background: "var(--bg-surface)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold">{workspace.name} — Settings & Governance</h2>
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              Your role: <span className="font-mono uppercase">{role}</span>
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex border-b px-3 gap-1 overflow-x-auto">
          {tabs
            .filter((t) => !t.adminOnly || isAdmin)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium border-b-2 transition shrink-0 cursor-pointer"
                style={{
                  borderColor: tab === t.id ? "var(--accent)" : "transparent",
                  color: tab === t.id ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {notice && (
            <div className="text-xs px-3 py-2 rounded-lg border" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
              {notice}
            </div>
          )}

          {tab === "vault" && (
            <div className="space-y-4">
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Keys are encrypted server-side with <strong>AES-256-GCM</strong> and never returned in plaintext.
                Personal keys stay strictly scoped to your invocations so teammates pool free-tier quotas safely.
              </p>
              {role !== "guest" && (
                <form onSubmit={addKey} className="grid sm:grid-cols-2 gap-2.5 rounded-xl border p-3.5" style={{ background: "var(--bg-elevated)" }}>
                  <select
                    value={keyProvider}
                    onChange={(e) => setKeyProvider(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded border"
                    style={{ background: "var(--bg-surface)" }}
                  >
                    <option value="gemini">Google Gemini (AI Studio)</option>
                    <option value="groq">Groq</option>
                    <option value="openrouter">OpenRouter</option>
                    <option value="openai">OpenAI</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="ollama">Ollama Local URL</option>
                  </select>
                  <select
                    value={keyScope}
                    onChange={(e) => setKeyScope(e.target.value as "personal" | "workspace")}
                    className="px-2.5 py-1.5 text-xs rounded border"
                    style={{ background: "var(--bg-surface)" }}
                  >
                    <option value="personal">Personal Key (only my calls)</option>
                    {isAdmin && <option value="workspace">Workspace Key (shared team)</option>}
                  </select>
                  <input
                    required
                    value={keyLabel}
                    onChange={(e) => setKeyLabel(e.target.value)}
                    placeholder="Label (e.g. Rakesh AI Studio Free)"
                    className="px-2.5 py-1.5 text-xs rounded border"
                    style={{ background: "var(--bg-surface)" }}
                  />
                  <input
                    required
                    type="password"
                    value={keyValue}
                    onChange={(e) => setKeyValue(e.target.value)}
                    placeholder="API Key (stored encrypted)"
                    className="px-2.5 py-1.5 text-xs font-mono rounded border"
                    style={{ background: "var(--bg-surface)" }}
                  />
                  <button
                    type="submit"
                    className="sm:col-span-2 py-2 rounded-lg text-xs font-medium text-white cursor-pointer"
                    style={{ background: "var(--accent)" }}
                  >
                    Encrypt & Save to Vault
                  </button>
                </form>
              )}

              <div className="space-y-2">
                {keys.map((k) => (
                  <div key={k.id} className="flex items-center justify-between rounded-lg border p-3">
                    <div>
                      <div className="text-xs font-medium">
                        {k.label}{" "}
                        <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded border" style={{ color: "var(--text-muted)" }}>
                          {k.scope} · {k.provider}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono mt-0.5" style={{ color: "var(--text-muted)" }}>
                        {k.keyHint}
                      </div>
                    </div>
                    {k.canDelete && (
                      <button type="button" onClick={() => deleteKey(k.id)} className="p-1.5 rounded hover:bg-red-500/10 text-red-600 cursor-pointer">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                {keys.length === 0 && (
                  <div className="text-xs text-center py-4" style={{ color: "var(--text-muted)" }}>
                    Add a provider key to use its models in your chats.
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "members" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                  Workspace Members ({members.length})
                </h3>
                {members.map((m) => (
                  <div key={m.userId} className="flex items-center justify-between rounded-lg border p-2.5">
                    <div className="flex items-center gap-2.5">
                      <div
                        className="h-7 w-7 rounded-full flex items-center justify-center text-white text-xs font-medium"
                        style={{ background: m.avatarColor }}
                      >
                        {m.displayName.slice(0, 1)}
                      </div>
                      <div>
                        <div className="text-xs font-medium">{m.displayName}</div>
                        <div className="text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>
                          @{m.handle}
                        </div>
                      </div>
                    </div>
                    {isAdmin && m.role !== "owner" ? (
                      <select
                        value={m.role}
                        onChange={(e) => updateMemberRole(m.userId, e.target.value as Role)}
                        className="text-xs px-2 py-1 rounded border font-mono"
                        style={{ background: "var(--bg-surface)" }}
                      >
                        <option value="admin">admin</option>
                        <option value="member">member</option>
                        <option value="guest">guest</option>
                      </select>
                    ) : (
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded border">{m.role}</span>
                    )}
                  </div>
                ))}
              </div>

              {isAdmin && (
                <div className="space-y-2.5 pt-3 border-t">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                      {privateChannel ? `Invite to project and #${privateChannel.name}` : "Invite to project"}
                    </h3>
                    <div className="flex items-center gap-2">
                      <select
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as "member" | "admin" | "guest")}
                        className="text-xs px-2 py-1 rounded border"
                        style={{ background: "var(--bg-surface)" }}
                      >
                        <option value="member">Member role</option>
                        <option value="guest">Guest role</option>
                        <option value="admin">Admin role</option>
                      </select>
                      <button
                        type="button"
                        onClick={createInvite}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer"
                        style={{ background: "var(--accent)" }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Generate Link
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">Up to five uses over 72 hours. New members can access all public channels and project files.</p>
                  {lastInviteUrl && (
                    <div className="flex items-center gap-2 rounded-lg border p-2.5 text-xs font-mono" style={{ background: "var(--accent-soft)" }}>
                      <span className="truncate flex-1">{lastInviteUrl}</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(lastInviteUrl);
                          setCopiedInvite(true);
                          setTimeout(() => setCopiedInvite(false), 1500);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border bg-white text-slate-900 cursor-pointer"
                      >
                        {copiedInvite ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        Copy
                      </button>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {invites.map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs">
                        <div>
                          <span className="font-mono">{inv.codePreview}</span> · {inv.role} · {inv.usesCount}/{inv.maxUses} uses
                          {inv.revokedAt && <span className="ml-2 text-red-600">(revoked)</span>}
                        </div>
                        {!inv.revokedAt && (
                          <button type="button" onClick={() => revokeInvite(inv.id)} className="text-[11px] text-red-600 hover:underline cursor-pointer">
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "personas" && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-2.5">
                {personas.map((p) => (
                  <div key={p.id} className="rounded-xl border p-3 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.avatarColor }} />
                      <span className="text-xs font-semibold">{p.name}</span>
                      <span className="text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>{p.slug}</span>
                    </div>
                    <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>{p.description}</p>
                    <div className="text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>
                      Model: {available.includes(p.defaultModel) ? p.defaultModel : "Choose a model"} · RAG: {p.ragEnabled ? "on" : "off"}
                    </div>
                  </div>
                ))}
              </div>
              {role !== "guest" && (
                <form onSubmit={addPersona} className="rounded-xl border p-3.5 space-y-2.5" style={{ background: "var(--bg-elevated)" }}>
                  <div className="text-xs font-medium">Create Custom Persona Preset</div>
                  <div className="grid sm:grid-cols-3 gap-2">
                    <input
                      required
                      value={pSlug}
                      onChange={(e) => setPSlug(e.target.value)}
                      placeholder="slug (e.g. sre)"
                      className="px-2.5 py-1.5 text-xs font-mono rounded border"
                      style={{ background: "var(--bg-surface)" }}
                    />
                    <input
                      required
                      value={pName}
                      onChange={(e) => setPName(e.target.value)}
                      placeholder="Display name"
                      className="px-2.5 py-1.5 text-xs rounded border"
                      style={{ background: "var(--bg-surface)" }}
                    />
                    <select
                      value={personaModel}
                      onChange={(e) => setPModel(e.target.value)}
                      className="px-2.5 py-1.5 text-xs rounded border"
                      style={{ background: "var(--bg-surface)" }}
                    >
                      {MODEL_CATALOG.filter((m) => available.includes(m.alias)).map((m) => (
                        <option key={m.alias} value={m.alias}>{m.shortLabel}</option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    required
                    rows={2}
                    value={pPrompt}
                    onChange={(e) => setPPrompt(e.target.value)}
                    placeholder="System prompt instructions for this persona…"
                    className="w-full px-2.5 py-1.5 text-xs rounded border"
                    style={{ background: "var(--bg-surface)" }}
                  />
                  <button type="submit" className="px-3 py-1.5 rounded text-xs font-medium text-white cursor-pointer" style={{ background: "var(--accent)" }}>
                    Save Persona
                  </button>
                </form>
              )}
            </div>
          )}

          {tab === "governance" && isAdmin && (
            <form onSubmit={saveGovernance} className="space-y-3 max-w-md">
              <label className="block text-sm font-semibold">Project instructions
                <textarea rows={5} maxLength={4000} value={instructions} onChange={(e) => setInstructions(e.target.value)}
                  placeholder="How should models respond across this project?"
                  className="mt-2 block w-full rounded-lg border p-3 text-sm font-normal bg-[var(--bg-elevated)]" />
              </label>
              <p className="text-xs text-[var(--text-secondary)]">Shared with members and included in model prompts across every channel. Keep secrets out.</p>
              <div>
                <label className="block text-xs font-medium mb-1">Workspace Daily Token Limit</label>
                <input
                  type="number"
                  value={tokenLimit}
                  onChange={(e) => setTokenLimit(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border"
                  style={{ background: "var(--bg-surface)" }}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Workspace Daily Request Limit</label>
                <input
                  type="number"
                  value={reqLimit}
                  onChange={(e) => setReqLimit(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border"
                  style={{ background: "var(--bg-surface)" }}
                />
              </div>
              <button type="submit" className="px-4 py-2 rounded-lg text-xs font-medium text-white cursor-pointer" style={{ background: "var(--accent)" }}>
                Save project settings
              </button>
            </form>
          )}

          {tab === "audit" && isAdmin && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  value={auditFilter}
                  onChange={(e) => setAuditFilter(e.target.value)}
                  placeholder="Filter by action (e.g. mcp.tool_denied)"
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded border"
                  style={{ background: "var(--bg-surface)" }}
                />
                <button
                  type="button"
                  onClick={() => void loadTabData("audit")}
                  className="px-3 py-1.5 text-xs rounded border cursor-pointer"
                >
                  Filter
                </button>
              </div>
              <div className="space-y-1.5">
                {auditLogs.map((log) => (
                  <div key={log.id} className="rounded-lg border p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-medium" style={{ color: "var(--accent)" }}>
                        {log.action}
                      </span>
                      <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                      Actor: {log.actorName ?? "system"} (@{log.actorHandle ?? "sys"}) · Target: {log.targetType}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
