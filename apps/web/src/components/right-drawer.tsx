"use client";

import { useState } from "react";
import { computeLineDiff, type CitationItem } from "@relaymesh/shared/browser";
import {
  BookOpen,
  Check,
  Copy,
  Download,
  FileCode2,
  Play,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import type {
  ArtifactDTO,
  ConnectorDTO,
  DigestDTO,
  ResourceDTO,
  Role,
} from "@/lib/client-types";
import { MermaidDiagram } from "./mermaid-diagram";

export type DrawerTab = "artifacts" | "kb" | "mcp" | "digest";

function isImage(file: ResourceDTO) {
  return ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(file.mimeType);
}

function isPdf(file: ResourceDTO) {
  return file.mimeType === "application/pdf" || /\.pdf$/i.test(file.filename);
}

export function RightDrawer({
  open,
  tab,
  onTabChange,
  onClose,
  userId,
  roomId,
  workspaceId,
  role,
  artifacts,
  selectedArtifactId,
  onSelectArtifact,
  resources,
  onUseSource,
  activeCitation,
  onClearCitation,
  connectors,
  digests,
  onRefreshRoom,
  onRefreshConnectors,
  onTriggerMcpTool,
  onGenerateDigest,
}: {
  open: boolean;
  tab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  onClose: () => void;
  userId: string;
  roomId: string;
  workspaceId: string;
  role: Role;
  artifacts: ArtifactDTO[];
  selectedArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  resources: ResourceDTO[];
  onUseSource: (file: ResourceDTO) => void;
  activeCitation: CitationItem | null;
  onClearCitation: () => void;
  connectors: ConnectorDTO[];
  digests: DigestDTO[];
  onRefreshRoom: () => void;
  onRefreshConnectors: () => void;
  onTriggerMcpTool: (connectorId: string, toolName: string, args: Record<string, unknown>) => void;
  onGenerateDigest: () => void;
}) {
  const [artifactView, setArtifactView] = useState<"preview" | "code" | "diff">("preview");
  const [newNoteTitle, setNewNoteTitle] = useState("");
  const [newNoteContent, setNewNoteContent] = useState("");
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [visibility, setVisibility] = useState<ResourceDTO["visibility"]>("room");
  const [kbSearchQuery, setKbSearchQuery] = useState("");
  const [kbSearchResults, setKbSearchResults] = useState<CitationItem[]>([]);
  const [kbBusy, setKbBusy] = useState(false);
  const [kbError, setKbError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpScope, setMcpScope] = useState<"personal" | "workspace">("personal");
  const [mcpMsg, setMcpMsg] = useState<string | null>(null);

  const [newArtTitle, setNewArtTitle] = useState("");
  const [newArtContent, setNewArtContent] = useState("");
  const [showNewArt, setShowNewArt] = useState(false);

  if (!open) return null;

  const selectedArtifact =
    artifacts.find((a) => a.id === selectedArtifactId) ?? artifacts[0] ?? null;
  const previousArtifact = selectedArtifact
    ? artifacts.find(
        (a) =>
          a.id === selectedArtifact.parentArtifactId ||
          (a.title === selectedArtifact.title && a.version < selectedArtifact.version),
      ) ?? null
    : null;

  const manageFile = async (file: ResourceDTO, remove = false) => {
    if (remove && !window.confirm(`Delete “${file.title}” for everyone with access? Existing quotes in messages remain.`)) return;
    setKbError(null);
    try {
      const response = await fetch(`/api/rooms/${roomId}/resources?${remove ? "resourceId" : "download"}=${file.id}`, {
        method: remove ? "DELETE" : "GET",
      });
      if (!response.ok) throw new Error((await response.json()).error || "File unavailable. Please upload it again.");
      if (remove) {
        setKbSearchResults([]);
        onClearCitation();
        onRefreshRoom();
      } else {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(await response.blob());
        link.download = file.filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
    } catch (error) {
      setKbError(error instanceof Error ? error.message : "Please retry.");
    }
  };

  const renameFile = async (id: string, title: string) => {
    setKbBusy(true);
    setKbError(null);
    try {
      const response = await fetch(`/api/rooms/${roomId}/resources`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, title: title.trim() }),
      });
      if (!response.ok) throw new Error((await response.json()).error ?? "Rename failed.");
      setEditing(null);
      setKbSearchResults([]);
      onClearCitation();
      onRefreshRoom();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : "Could not rename file.");
    } finally {
      setKbBusy(false);
    }
  };

  const uploadFile = async (file: File) => {
    setKbBusy(true);
    setKbError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("visibility", visibility);
      form.append("title", uploadTitle.trim());
      const res = await fetch(`/api/rooms/${roomId}/resources`, {
        method: "POST",
        body: form,
      });
      if (res.status === 413) throw new Error("Choose a file up to 4 MB.");
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Upload failed. Please retry.");
      setPendingFile(null);
      setUploadTitle("");
      onRefreshRoom();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setKbBusy(false);
    }
  };

  const addNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoteTitle.trim() || !newNoteContent.trim()) return;
    setKbBusy(true);
    setKbError(null);
    try {
      const res = await fetch(`/api/rooms/${roomId}/resources`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: newNoteTitle, content: newNoteContent, visibility }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not index note");
      setNewNoteTitle("");
      setNewNoteContent("");
      onRefreshRoom();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : "Error adding note");
    } finally {
      setKbBusy(false);
    }
  };

  const runKbSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kbSearchQuery.trim()) return;
    setKbBusy(true);
    try {
      const res = await fetch(
        `/api/rooms/${roomId}/resources/search?q=${encodeURIComponent(kbSearchQuery)}`,
      );
      const data = (await res.json()) as { citations?: CitationItem[] };
      setKbSearchResults(data.citations ?? []);
    } finally {
      setKbBusy(false);
    }
  };

  const addConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    setMcpMsg(null);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: mcpName,
          endpointUrl: mcpUrl,
          scope: mcpScope,
          transport: "streamable_http",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to add connector");
      setMcpName("");
      setMcpUrl("");
      setMcpMsg("Connector registered.");
      onRefreshConnectors();
    } catch (err) {
      setMcpMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  const syncConnector = async (connectorId: string) => {
    setMcpMsg("Discovering tools via MCP SDK v2…");
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/mcp/${connectorId}/sync`, {
        method: "POST",
      });
      const data = (await res.json()) as { error?: string; tools?: unknown[] };
      if (!res.ok) throw new Error(data.error ?? "Sync failed");
      setMcpMsg(`Synced ${data.tools?.length ?? 0} tool(s).`);
      onRefreshConnectors();
    } catch (err) {
      setMcpMsg(err instanceof Error ? err.message : "Sync failed");
    }
  };

  const saveArtifactRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = newArtContent.trim();
    if (!content) return;
    const base = selectedArtifact;
    const res = await fetch(`/api/rooms/${roomId}/artifacts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: newArtTitle.trim() || base?.title || "Artifact",
        kind: base?.kind ?? "markdown",
        language: base?.language ?? "markdown",
        content,
        parentArtifactId: newArtTitle.trim() ? null : base?.id ?? null,
      }),
    });
    if (res.ok) {
      setShowNewArt(false);
      setNewArtTitle("");
      setNewArtContent("");
      onRefreshRoom();
    }
  };

  const copyText = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const downloadJson = (filename: string, obj: unknown) => {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: DrawerTab; label: string; icon: typeof FileCode2 }> = [
    { id: "artifacts", label: "Canvas", icon: FileCode2 },
    { id: "kb", label: "Files", icon: BookOpen },
    { id: "mcp", label: "MCP", icon: PlugZap },
    { id: "digest", label: "Digest", icon: Sparkles },
  ];

  return (
    <aside
      className="fixed inset-y-0 right-0 z-40 w-full max-w-[420px] xl:static xl:w-[400px] xl:shrink-0 border-l flex flex-col shadow-xl xl:shadow-none"
      style={{ background: "var(--bg-surface)" }}
    >
      <div className="flex items-center justify-between border-b px-3 py-2.5">
        <div className="flex items-center gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className="inline-flex items-center gap-1 px-1.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer"
              style={{
                background: tab === t.id ? "var(--accent-soft)" : "transparent",
                color: tab === t.id ? "var(--accent)" : "var(--text-secondary)",
              }}
            >
              <t.icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          aria-label="Close right drawer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {tab === "artifacts" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                Shared Live Artifacts ({artifacts.length})
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowNewArt(!showNewArt);
                  setNewArtContent(selectedArtifact?.content ?? "");
                }}
                className="inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md border hover:opacity-80 cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                {selectedArtifact ? "New Version" : "Create"}
              </button>
            </div>

            {showNewArt && (
              <form onSubmit={saveArtifactRevision} className="rounded-xl border p-3 space-y-2" style={{ background: "var(--bg-elevated)" }}>
                <input
                  value={newArtTitle}
                  onChange={(e) => setNewArtTitle(e.target.value)}
                  placeholder={selectedArtifact ? `Revision of ${selectedArtifact.title}` : "Artifact title"}
                  className="w-full px-2.5 py-1.5 text-xs rounded border"
                  style={{ background: "var(--bg-surface)" }}
                />
                <textarea
                  rows={5}
                  value={newArtContent}
                  onChange={(e) => setNewArtContent(e.target.value)}
                  placeholder="Paste code, Mermaid, HTML, SVG, or Markdown…"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded border"
                  style={{ background: "var(--bg-surface)" }}
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setShowNewArt(false)} className="text-xs px-2 py-1 cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" className="text-xs px-3 py-1 rounded text-white font-medium cursor-pointer" style={{ background: "var(--accent)" }}>
                    Save v{(selectedArtifact?.version ?? 0) + 1}
                  </button>
                </div>
              </form>
            )}

            {artifacts.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {artifacts.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onSelectArtifact(a.id)}
                    className="shrink-0 px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer"
                    style={{
                      background: selectedArtifact?.id === a.id ? "var(--accent-soft)" : "var(--bg-surface)",
                      borderColor: selectedArtifact?.id === a.id ? "var(--accent-border)" : "var(--border-subtle)",
                      color: selectedArtifact?.id === a.id ? "var(--accent)" : "var(--text-secondary)",
                    }}
                  >
                    {a.title} · v{a.version}
                  </button>
                ))}
              </div>
            )}

            {selectedArtifact ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex gap-1 rounded-lg p-0.5" style={{ background: "var(--bg-elevated)" }}>
                    {(["preview", "code", "diff"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setArtifactView(m)}
                        className="px-2.5 py-1 rounded-md text-[11px] font-medium capitalize cursor-pointer"
                        style={{
                          background: artifactView === m ? "var(--bg-surface)" : "transparent",
                          color: artifactView === m ? "var(--text-primary)" : "var(--text-muted)",
                        }}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(selectedArtifact.id, selectedArtifact.content)}
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border cursor-pointer"
                  >
                    {copiedId === selectedArtifact.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    Copy
                  </button>
                </div>

                {artifactView === "preview" && selectedArtifact.kind === "mermaid" && (
                  <MermaidDiagram code={selectedArtifact.content} />
                )}

                {artifactView === "preview" &&
                  (selectedArtifact.kind === "html" || selectedArtifact.kind === "svg") && (
                    <div className="rounded-xl border overflow-hidden bg-white">
                      <div className="px-2.5 py-1 text-[10px] font-mono border-b bg-slate-50 text-slate-600">
                        Sandboxed Preview (allow-scripts only, no same-origin)
                      </div>
                      <iframe
                        title={selectedArtifact.title}
                        sandbox="allow-scripts"
                        srcDoc={
                          selectedArtifact.kind === "svg"
                            ? `<!doctype html><body style="margin:12px;display:flex;justify-content:center">${selectedArtifact.content}</body>`
                            : selectedArtifact.content
                        }
                        className="w-full h-64 border-0"
                      />
                    </div>
                  )}

                {(artifactView === "code" ||
                  (artifactView === "preview" &&
                    selectedArtifact.kind !== "mermaid" &&
                    selectedArtifact.kind !== "html" &&
                    selectedArtifact.kind !== "svg")) && (
                  <pre className="rounded-xl bg-slate-950 text-slate-100 p-3 text-xs font-mono overflow-x-auto leading-relaxed">
                    <code>{selectedArtifact.content}</code>
                  </pre>
                )}

                {artifactView === "diff" && (
                  <div className="rounded-xl border overflow-hidden font-mono text-[11px]">
                    {previousArtifact ? (
                      computeLineDiff(previousArtifact.content, selectedArtifact.content).map((line, i) => (
                        <div
                          key={i}
                          className="px-2.5 py-0.5 whitespace-pre-wrap"
                          style={{
                            background:
                              line.type === "add"
                                ? "rgba(16,185,129,0.14)"
                                : line.type === "remove"
                                  ? "rgba(239,68,68,0.14)"
                                  : "transparent",
                          }}
                        >
                          {line.type === "add" ? "+ " : line.type === "remove" ? "- " : "  "}
                          {line.text}
                        </div>
                      ))
                    ) : (
                      <div className="p-3 text-xs font-sans" style={{ color: "var(--text-muted)" }}>
                        Save a new version to compare line-by-line diffs.
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed p-6 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                Code blocks, HTML/SVG previews, and Mermaid diagrams from chat automatically appear here.
              </div>
            )}
          </div>
        )}

        {tab === "kb" && (
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-xs text-[var(--text-secondary)]">Project files are available to every member and their models in every channel. Files stay until removed.</p>
              {role !== "guest" && <label className="flex items-center justify-between gap-2 text-xs font-medium">
                Uploads and notes
                <select className="border p-2 rounded-md bg-[var(--bg-elevated)]" value={visibility}
                  onChange={(e) => setVisibility(e.target.value as ResourceDTO["visibility"])}>
                  <option value="room">This channel</option>
                  <option value="project">Entire project</option>
                  <option value="private">Only me · Whisper</option>
                </select>
              </label>}
            </div>
            {activeCitation && (
              <div
                className="rounded-xl border p-3 space-y-1.5"
                style={{ background: "var(--accent-soft)", borderColor: "var(--accent-border)" }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold" style={{ color: "var(--accent)" }}>
                    Citation [{activeCitation.index}] · {activeCitation.filename}
                  </span>
                  <button type="button" onClick={onClearCitation} className="cursor-pointer">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {activeCitation.heading && (
                  <div className="text-[11px] font-medium">{activeCitation.heading}</div>
                )}
                <p className="text-xs leading-relaxed whitespace-pre-wrap">{activeCitation.snippet}</p>
                <div className="text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>
                  Chunk #{activeCitation.chunkIndex} · Similarity {activeCitation.score}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                  Shared resources
                </h3>
                {role !== "guest" && (
                  <label className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-md text-white cursor-pointer" style={{ background: "var(--accent)" }}>
                    <Upload className="h-3 w-3" />
                    Choose file
                    <input
                      type="file"
                      className="hidden"
                      aria-label="Choose resource file"
                      disabled={kbBusy}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const error = !file.size ? "This file is empty." : file.size > 4 * 1024 * 1024 ? "Choose a file up to 4 MB." : null;
                          setKbError(error);
                          setPendingFile(error ? null : file);
                          setUploadTitle(file.name.slice(0, 255));
                        }
                        e.target.value = "";
                      }}
                    />
                  </label>
                )}
              </div>

              {pendingFile && (
                <form className="space-y-2 text-xs rounded-xl border p-3" onSubmit={(e) => { e.preventDefault(); void uploadFile(pendingFile); }}>
                  <p className="truncate text-[var(--text-secondary)]">{pendingFile.name} · {Math.ceil(pendingFile.size / 1024)} KB</p>
                  <label className="block">Resource name
                    <input required maxLength={255} className="w-full mt-1 rounded-lg p-2 border bg-[var(--bg-canvas)]"
                      value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} />
                  </label>
                  <div className="flex justify-end gap-3">
                    <button type="button" disabled={kbBusy} onClick={() => { setPendingFile(null); setKbError(null); }}>Cancel</button>
                    <button type="submit" disabled={kbBusy || !uploadTitle.trim()} className="rounded-lg px-3 py-2 text-white bg-[var(--accent)] disabled:opacity-50">
                      {kbBusy ? "Uploading…" : "Upload"}
                    </button>
                  </div>
                </form>
              )}
              <p className="text-[11px] text-[var(--text-muted)]">Up to 4 MB per file. Text and readable PDFs are searchable.</p>
              {kbError && (
                <div className="text-xs px-2.5 py-1.5 rounded border text-red-600 bg-red-50">{kbError}</div>
              )}

              <div className="space-y-1.5">
                {resources.map((r) => (
                  <div key={r.id} className="rounded-lg border p-2.5" style={{ background: "var(--bg-elevated)" }}>
                    {editing?.id === r.id ? (
                      <form className="flex gap-2 text-xs mb-2" onSubmit={(e) => { e.preventDefault(); void renameFile(r.id, editing.title); }}>
                        <input autoFocus required aria-label="New resource name" maxLength={255} value={editing.title}
                          onChange={(e) => setEditing({ id: r.id, title: e.target.value })}
                          className="min-w-0 flex-1 p-2 border bg-[var(--bg-canvas)] rounded-lg" />
                        <button type="submit" disabled={kbBusy || !editing.title.trim()}>Save</button>
                        <button type="button" aria-label="Cancel rename" onClick={() => setEditing(null)}><X size={14}/></button>
                      </form>
                    ) : <div className="text-sm font-semibold break-words">{r.title}</div>}
                    <details className="text-xs text-[var(--text-secondary)] mt-1">
                      <summary className="cursor-pointer">
                        {r.visibility === "project" ? "Project" : r.visibility === "room" ? "Channel" : "Private"} · Details
                      </summary>
                      <div className="space-y-1 py-2 break-words">
                        <div>Uploaded <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString()}</time></div>
                        <div>{r.filename} · {Math.ceil(r.sizeBytes / 1024)} KB</div>
                        <div>{r.mimeType} · {r.chunkCount ? "Searchable" : isImage(r) ? "Image" : isPdf(r) ? "PDF" : "Download only"}</div>
                        {isImage(r) && <div role="img" aria-label={r.title} className="h-36 rounded-lg bg-contain bg-no-repeat bg-center"
                          style={{ backgroundImage: `url("/api/rooms/${roomId}/resources?download=${r.id}&preview=1")` }} />}
                      </div>
                    </details>
                    <div className="flex gap-3 text-xs mt-3 font-medium flex-wrap">
                      {role !== "guest" && (r.chunkCount > 0 || isImage(r) || isPdf(r)) && <button onClick={() => onUseSource(r)}>Ask AI</button>}
                      {role !== "guest" && (role === "owner" || role === "admin" || r.uploadedBy === userId) &&
                        <button onClick={() => setEditing({ id: r.id, title: r.title })}>Rename</button>}
                      <button onClick={() => void manageFile(r)}>Download</button>
                      {(role === "owner" || role === "admin" || r.visibility === "private") && <button className="ml-auto text-[var(--danger)]" onClick={() => void manageFile(r, true)}>Delete</button>}
                    </div>
                  </div>
                ))}
                {resources.length === 0 && (
                  <div className="text-xs text-center py-4" style={{ color: "var(--text-muted)" }}>
                    No files in this chat yet.
                  </div>
                )}
              </div>
            </div>

            {role !== "guest" && (
              <form onSubmit={addNote} className="rounded-xl border p-3 space-y-2">
                <div className="text-xs font-medium">Add a note</div>
                <input
                  value={newNoteTitle}
                  onChange={(e) => setNewNoteTitle(e.target.value)}
                  minLength={2} maxLength={120} required
                  placeholder="Title (e.g. Incident FAQ)"
                  className="w-full px-2.5 py-1.5 text-xs rounded border"
                  style={{ background: "var(--bg-surface)" }}
                />
                <textarea
                  rows={3}
                  value={newNoteContent}
                  onChange={(e) => setNewNoteContent(e.target.value)}
                  required minLength={10} maxLength={200000}
                  placeholder="Paste text or Markdown (at least 10 characters)…"
                  className="w-full px-2.5 py-1.5 text-xs rounded border"
                  style={{ background: "var(--bg-surface)" }}
                />
                <button
                  type="submit"
                  disabled={kbBusy}
                  className="w-full py-1.5 rounded text-xs font-medium text-white disabled:opacity-60 cursor-pointer"
                  style={{ background: "var(--accent)" }}
                >
                  {kbBusy ? "Indexing…" : "Save note"}
                </button>
              </form>
            )}

            <form onSubmit={runKbSearch} className="space-y-2 pt-2 border-t">
              <div className="flex gap-1.5">
                <input
                  value={kbSearchQuery}
                  onChange={(e) => setKbSearchQuery(e.target.value)}
                  placeholder="Search resources…"
                  className="flex-1 px-2.5 py-1.5 text-xs rounded border"
                  style={{ background: "var(--bg-surface)" }}
                />
                <button type="submit" className="px-2.5 py-1.5 rounded border text-xs cursor-pointer">
                  <Search className="h-3.5 w-3.5" />
                </button>
              </div>
              {kbSearchResults.map((hit) => (
                <div key={hit.chunkId} className="rounded-lg border p-2 text-xs space-y-1">
                  <div className="flex justify-between font-medium text-[11px]">
                    <span>{hit.filename}</span>
                    <span className="font-mono" style={{ color: "var(--accent)" }}>{hit.score}</span>
                  </div>
                  <p className="text-[11px] line-clamp-3" style={{ color: "var(--text-secondary)" }}>
                    {hit.snippet}
                  </p>
                </div>
              ))}
            </form>
          </div>
        )}

        {tab === "mcp" && (
          <div className="space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              MCP SDK v2 Connectors ({connectors.length})
            </h3>
            {mcpMsg && (
              <div className="text-[11px] px-2.5 py-1.5 rounded border" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                {mcpMsg}
              </div>
            )}

            <div className="space-y-2.5">
              {connectors.map((c) => (
                <div key={c.id} className="rounded-xl border p-3 space-y-2" style={{ background: "var(--bg-elevated)" }}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{c.name}</div>
                      <div className="text-[10px] font-mono truncate" style={{ color: "var(--text-muted)" }}>
                        {c.scope} · {c.transport}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => syncConnector(c.id)}
                      className="inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded border cursor-pointer"
                      style={{ background: "var(--bg-surface)" }}
                    >
                      <RefreshCw className="h-3 w-3" />
                      Sync
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {c.cachedTools.map((t) => (
                      <div
                        key={t.name}
                        className="rounded-lg border p-2 flex items-center justify-between gap-2"
                        style={{ background: "var(--bg-surface)" }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {t.riskLevel === "mutating" ? (
                              <ShieldAlert className="h-3 w-3 text-amber-600 shrink-0" />
                            ) : (
                              <ShieldCheck className="h-3 w-3 text-emerald-600 shrink-0" />
                            )}
                            <span className="font-mono text-[11px] font-medium truncate">{t.name}</span>
                          </div>
                          <div className="text-[10px] truncate" style={{ color: "var(--text-muted)" }}>
                            {t.riskLevel === "mutating" ? "HITL Approval Required" : "Read-only auto-run"}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onTriggerMcpTool(
                              c.id,
                              t.name,
                              t.name === "create_deployment_ticket"
                                ? {
                                    service: "relaymesh-web",
                                    environment: "production",
                                    version: "v0.1.0",
                                    reason: "Triggered from MCP Inspector",
                                  }
                                : { query: "streaming" },
                            )
                          }
                          className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-1 rounded text-white shrink-0 cursor-pointer"
                          style={{ background: t.riskLevel === "mutating" ? "#B45309" : "var(--accent)" }}
                        >
                          <Play className="h-2.5 w-2.5" />
                          Run
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {role !== "guest" && (
              <form onSubmit={addConnector} className="rounded-xl border p-3 space-y-2">
                <div className="text-xs font-medium">Add Streamable HTTP MCP Server</div>
                <input
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  required
                  placeholder="Connector name"
                  className="w-full px-2.5 py-1.5 text-xs rounded border"
                  style={{ background: "var(--bg-surface)" }}
                />
                <input
                  value={mcpUrl}
                  onChange={(e) => setMcpUrl(e.target.value)}
                  required
                  placeholder="https://mcp.example.com/mcp"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded border"
                  style={{ background: "var(--bg-surface)" }}
                />
                <select
                  value={mcpScope}
                  onChange={(e) => setMcpScope(e.target.value as "personal" | "workspace")}
                  className="w-full px-2.5 py-1.5 text-xs rounded border"
                  style={{ background: "var(--bg-surface)" }}
                >
                  <option value="personal">Personal scope (only me)</option>
                  {(role === "owner" || role === "admin") && (
                    <option value="workspace">Workspace scope (shared)</option>
                  )}
                </select>
                <button
                  type="submit"
                  className="w-full py-1.5 rounded text-xs font-medium text-white cursor-pointer"
                  style={{ background: "var(--accent)" }}
                >
                  Register Connector
                </button>
              </form>
            )}
          </div>
        )}

        {tab === "digest" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                Chat digest
              </h3>
              <button
                type="button"
                onClick={onGenerateDigest}
                className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-md text-white cursor-pointer"
                style={{ background: "var(--accent)" }}
              >
                <Sparkles className="h-3 w-3" />
                Generate
              </button>
            </div>

            {digests.map((d) => (
              <div key={d.id} className="rounded-xl border p-3 space-y-2" style={{ background: "var(--bg-elevated)" }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-semibold">{d.title}</div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => copyText(d.id, d.markdownExport)}
                      className="p-1 rounded border cursor-pointer"
                      style={{ background: "var(--bg-surface)" }}
                      title="Copy Markdown"
                    >
                      {copiedId === d.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadJson(`digest-${d.id.slice(0, 6)}.json`, d)}
                      className="p-1 rounded border cursor-pointer"
                      style={{ background: "var(--bg-surface)" }}
                      title="Export JSON"
                    >
                      <Download className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="text-[11px] space-y-1">
                  <div className="font-medium">Decisions</div>
                  <ul className="list-disc pl-4 space-y-0.5" style={{ color: "var(--text-secondary)" }}>
                    {d.decisions.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div className="text-[11px] space-y-1">
                  <div className="font-medium">Action Items</div>
                  <ul className="space-y-0.5" style={{ color: "var(--text-secondary)" }}>
                    {d.actionItems.map((item, idx) => (
                      <li key={idx}>• [{item.priority}] {item.task}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ))}

          </div>
        )}
      </div>
    </aside>
  );
}
