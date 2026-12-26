"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveModel, type CitationItem, type PresenceUser, type StreamQueueItem } from "@relaymesh/shared/browser";
import {
  Activity, Bell, BellOff, Bot, FolderOpen, Search, Reply, BookmarkPlus, Settings, MessagesSquare, Paperclip,
  Award,
  BookOpen,
  Command,
  FileCode2,
  GitBranch,
  Hash,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Pin,
  PlugZap,
  Plus,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  ThumbsUp,
  Users,
  X,
} from "lucide-react";
import type {
  ArenaDTO,
  ArtifactDTO,
  AuthUser,
  ConnectorDTO,
  DigestDTO,
  MemberDTO,
  MessageDTO,
  PersonaDTO,
  ResourceDTO,
  Role,
  RoomDTO,
  RoomHydrationPayload,
  ToolApprovalDTO,
  WorkspaceDTO,
} from "@/lib/client-types";
import { ModelPicker } from "./model-picker";
import { AuthScreen } from "./auth-screen";
import { CommandPalette } from "./command-palette";
import { MarkdownView } from "./markdown-view";
import { useTheme } from "./providers";
import { RightDrawer, type DrawerTab } from "./right-drawer";
import { SettingsModal, type SettingsTab } from "./settings-modal";

const REACTION_EMOJIS = ["👍", "🎯", "🔥", "🧪", "💡"];
export function WorkspaceApp() {
  const { theme, toggleTheme } = useTheme();
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([]);
  const [rooms, setRooms] = useState<RoomDTO[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);

  const [role, setRole] = useState<Role>("member");
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [arenas, setArenas] = useState<ArenaDTO[]>([]);
  const [approvals, setApprovals] = useState<ToolApprovalDTO[]>([]);
  const [artifacts, setArtifacts] = useState<ArtifactDTO[]>([]);
  const [resources, setResources] = useState<ResourceDTO[]>([]);
  const [personas, setPersonas] = useState<PersonaDTO[]>([]);
  const [digests, setDigests] = useState<DigestDTO[]>([]);
  const [members, setMembers] = useState<MemberDTO[]>([]);
  const [connectors, setConnectors] = useState<ConnectorDTO[]>([]);
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [streamLock, setStreamLock] = useState<{
    status: string;
    modelId?: string | null;
    queue: StreamQueueItem[];
  }>({ status: "idle", queue: [] });
  const [usage, setUsage] = useState({ roomTokensToday: 0, roomRequestsToday: 0, roomDailyTokenLimit: 200_000 });

  const [composer, setComposer] = useState("");
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [available, setAvailable] = useState<string[]>([]);
  const [persona, setPersona] = useState<string | null>(null);
  const [source, setSource] = useState<ResourceDTO | null>(null);
  const [reply, setReply] = useState<MessageDTO | null>(null);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [unread, setUnread] = useState(0);
  const [onlyPins, setOnlyPins] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [isWhisper, setIsWhisper] = useState(false);
  const [forkParent, setForkParent] = useState<MessageDTO | null>(null);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("artifacts");
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [activeCitation, setActiveCitation] = useState<CitationItem | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("vault");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [isPrivateRoom, setIsPrivateRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [openMenuMessageId, setOpenMenuMessageId] = useState<string | null>(null);

  const currentRoom = useRef<string | null>(null);
  const latestRequest = useRef(0);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timelineEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingChunksRef = useRef<Map<string, string>>(new Map());
  const chunkRafRef = useRef<number | null>(null);
  const artifactsRef = useRef<ArtifactDTO[]>(artifacts);

  useEffect(() => {
    artifactsRef.current = artifacts;
  }, [artifacts]);

  const queueChunkUpdate = useCallback((messageId: string, content: string) => {
    pendingChunksRef.current.set(messageId, content);
    if (chunkRafRef.current !== null) return;
    chunkRafRef.current = requestAnimationFrame(() => {
      chunkRafRef.current = null;
      const batch = new Map(pendingChunksRef.current);
      pendingChunksRef.current.clear();
      if (batch.size === 0) return;
      setMessages((prev) =>
        prev.map((m) => {
          const next = batch.get(m.id);
          return next !== undefined ? { ...m, content: next, status: "streaming" } : m;
        }),
      );
    });
  }, []);

  useEffect(() => {
    if (!openMenuMessageId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-msg-menu]")) return;
      setOpenMenuMessageId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuMessageId(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuMessageId]);

  const handleSelectCitation = useCallback((c: CitationItem) => {
    setActiveCitation(c);
    setDrawerOpen(true);
    setDrawerTab("kb");
  }, []);

  const handleOpenArtifact = useCallback(
    (_k: "code" | "html" | "svg" | "mermaid" | "markdown", _l: string, code: string) => {
      const hit = artifactsRef.current.find((a) => a.content.includes(code.slice(0, 24)));
      if (hit) setSelectedArtifactId(hit.id);
      setDrawerOpen(true);
      setDrawerTab("artifacts");
    },
    [],
  );

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const loadSession = useCallback(async (preferredId?: string, afterLogin = false) => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) {
        if (afterLogin) throw new Error("Could not load your session. Please try again.");
        return;
      }
      const data = (await res.json()) as {
        user: AuthUser | null;
        workspaces: WorkspaceDTO[];
        rooms: RoomDTO[];
      };
      if (afterLogin && !data.user) throw new Error("Session unavailable. Allow cookies and try again.");
      setUser(data.user);
      setWorkspaces(data.workspaces);
      setRooms(data.rooms);
      if (data.user && data.workspaces.length > 0) {
        const preferred = preferredId ?? localStorage.getItem(`project:${data.user.id}`);
        const wsId = preferred && data.workspaces.some((w) => w.id === preferred)
          ? preferred
          : data.workspaces[0]!.id;
        setActiveWorkspaceId(wsId);
        const wsRooms = data.rooms.filter((r) => r.workspaceId === wsId);
        const invited = sessionStorage.getItem(`invite:${data.user.id}`);
        sessionStorage.removeItem(`invite:${data.user.id}`);
        setActiveRoomId((cur) => wsRooms.find((r) => r.id === (invited ?? cur))?.id ?? wsRooms[0]?.id ?? null);
      }
    } finally {
      setBooting(false);
    }
  }, []);

  const loadRoom = useCallback(async (roomId: string) => {
    if (currentRoom.current !== roomId) return;
    const request = ++latestRequest.current;
    const res = await fetch(`/api/rooms/${roomId}/messages`, { cache: "no-store" });
    if (!res.ok) {
      if (currentRoom.current === roomId) notify("Could not load this channel. Check your access and try again.");
      return;
    }
    const data = (await res.json()) as RoomHydrationPayload;
    if (currentRoom.current !== roomId || request !== latestRequest.current) return;
    setAvailable(data.availableModels);
    setSelectedModels((prev) => prev.filter((alias) => data.availableModels.includes(alias)));
    setRole(data.role);
    setMessages(data.messages);
    setArenas(data.arenas);
    setApprovals(data.approvals);
    setArtifacts(data.artifacts);
    setResources(data.resources);
    setSource((file) => file && data.resources.some((r) => r.id === file.id) ? file : null);
    setPersonas(data.personas);
    setDigests(data.digests);
    setMembers(data.members);
    setPresence(data.presence);
    setStreamLock(data.streamLock);
    setUsage(data.usage);
    if (data.artifacts.length > 0) {
      setSelectedArtifactId((cur) => cur ?? data.artifacts[0]!.id);
    }
  }, [notify]);

  const connectorRequest = useRef(0);
  const loadConnectors = useCallback(async (workspaceId: string) => {
    const request = ++connectorRequest.current;
    const res = await fetch(`/api/workspaces/${workspaceId}/mcp`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { connectors: ConnectorDTO[] };
    if (request === connectorRequest.current) setConnectors(data.connectors ?? []);
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    currentRoom.current = activeRoomId;
    queueMicrotask(() => {
      setStreamLock({ status: "idle", queue: [] });
      setMessages([]); setResources([]); setMembers([]); setPersonas([]); setPresence([]);
      setArtifacts([]); setDigests([]); setSelectedArtifactId(null); setActiveCitation(null);
      setComposer(""); setReply(null); setForkParent(null); setSource(null); setPersona(null);
      setSelectedModels([]); setAvailable([]); setIsWhisper(false); setDrawerOpen(false);
      setSearch(""); setSearchOpen(false); setOnlyPins(false); setOpenMenuMessageId(null);
      if (activeRoomId) void loadRoom(activeRoomId);
    });
    return () => { currentRoom.current = null; };
  }, [activeRoomId, loadRoom]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    queueMicrotask(() => { setConnectors([]); void loadConnectors(activeWorkspaceId); });
  }, [activeWorkspaceId, loadConnectors]);

  // Keyboard shortcut: Cmd+K / Ctrl+K
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === "Escape") {
        setPaletteOpen(false);
        setSettingsOpen(false); setCreatingProject(false); setOpenMenuMessageId(null); setMobileNavOpen(false); setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Auto-collapse right drawer on small screens and viewport shrink
  useEffect(() => {
    const syncDrawer = () => {
      if (window.innerWidth < 1024) setDrawerOpen(false);
    };
    queueMicrotask(syncDrawer);
    window.addEventListener("resize", syncDrawer);
    return () => window.removeEventListener("resize", syncDrawer);
  }, []);

  const announce = useCallback((roomId: string, typing: boolean) => {
    void fetch(`/api/rooms/${roomId}/presence`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ typing }),
    }).catch(() => {});
  }, []);
  const muteKey = user && activeRoomId ? `muted:${user.id}:${activeRoomId}` : null;
  useEffect(() => {
    queueMicrotask(() => {
      setMuted(muteKey !== null && localStorage.getItem(muteKey) === "1");
      setUnread(0);
    });
    const reset = () => { if (!document.hidden) setUnread(0); };
    document.addEventListener("visibilitychange", reset);
    return () => document.removeEventListener("visibilitychange", reset);
  }, [muteKey]);
  useEffect(() => {
    const title = document.title;
    if (!muted && unread) document.title = `(${unread}) ${title}`;
    return () => { document.title = title; };
  }, [muted, unread]);

  // Live SSE fan-out subscription
  useEffect(() => {
    if (!activeRoomId || !user) return;
    const es = new EventSource(`/api/rooms/${activeRoomId}/stream`);

    const onCreated = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { payload: MessageDTO };
        const incoming = parsed.payload;
        if (document.hidden && incoming.authorUserId !== user.id && !incoming.isWhisper) {
          setUnread((n) => n + 1);
        }
        setMessages((prev) =>
          prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
        );
      } catch {
        // Ignore
      }
    };

    const onChunk = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as {
          payload: { messageId: string; content: string };
        };
        queueChunkUpdate(parsed.payload.messageId, parsed.payload.content);
      } catch {
        // Ignore
      }
    };

    const onComplete = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as {
          payload: {
            messageId: string;
            status: MessageDTO["status"];
            content: string;
            tokenCount: number;
            citations: CitationItem[];
            modelId: string | null;
          };
        };
        pendingChunksRef.current.delete(parsed.payload.messageId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === parsed.payload.messageId
              ? {
                  ...m,
                  content: parsed.payload.content,
                  status: parsed.payload.status,
                  tokenCount: parsed.payload.tokenCount,
                  citations: parsed.payload.citations,
                  modelId: parsed.payload.modelId ?? m.modelId,
                }
              : m,
          ),
        );
      } catch {
        // Ignore
      }
    };

    const onLock = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as {
          payload: { status: string; modelId?: string | null; queue: StreamQueueItem[] };
        };
        setStreamLock(parsed.payload);
      } catch {
        // Ignore
      }
    };

    const onPresence = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { payload: { users: PresenceUser[] } };
        setPresence(parsed.payload.users ?? []);
      } catch {
        // Ignore
      }
    };

    const onReaction = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as {
          payload: { messageId: string; reactions: MessageDTO["reactions"] };
        };
        setMessages((prev) =>
          prev.map((m) =>
            m.id === parsed.payload.messageId ? { ...m, reactions: parsed.payload.reactions } : m,
          ),
        );
      } catch {
        // Ignore
      }
    };

    const onRefresh = () => {
      void loadRoom(activeRoomId);
    };

    es.addEventListener("ready", onRefresh);
    es.addEventListener("message:pinned", onRefresh);
    // Reconcile changes from other serverless instances and other project channels.
    es.addEventListener("ping", () => {
      if (document.visibilityState === "visible" && !typingTimeout.current) onRefresh();
    });
    es.addEventListener("message:created", onCreated);
    es.addEventListener("message:chunk", onChunk);
    es.addEventListener("message:complete", onComplete);
    es.addEventListener("stream:lock", onLock);
    es.addEventListener("presence:sync", onPresence);
    es.addEventListener("reaction:updated", onReaction);
    es.addEventListener("arena:updated", onRefresh);
    es.addEventListener("tool:approval", onRefresh);
    es.addEventListener("artifact:updated", onRefresh);
    es.addEventListener("resource:indexed", onRefresh);

    const heartbeat = setInterval(() => {
      if (!typingTimeout.current) announce(activeRoomId, false);
    }, 25_000);
    return () => {
      clearInterval(heartbeat);
      es.close();
    };
  }, [activeRoomId, user, loadRoom, queueChunkUpdate, announce]);

  useEffect(() => {
    timelineEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [messages.length]);

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? null;
  const workspaceRooms = useMemo(
    () => rooms.filter((r) => r.workspaceId === activeWorkspaceId),
    [rooms, activeWorkspaceId],
  );
  const activeRoom = workspaceRooms.find((r) => r.id === activeRoomId) ?? null;

  const arenaById = useMemo(() => {
    const map = new Map<string, ArenaDTO>();
    for (const a of arenas) map.set(a.id, a);
    return map;
  }, [arenas]);

  const approvalsByMsgId = useMemo(() => {
    const map = new Map<string, ToolApprovalDTO>();
    for (const ap of approvals) map.set(ap.messageId, ap);
    return map;
  }, [approvals]);

  // Only announce public typing. Clear activity on idle, send or navigation.
  const stopTyping = useCallback(() => {
    if (typingTimeout.current && activeRoomId) {
      clearTimeout(typingTimeout.current);
      typingTimeout.current = null;
      announce(activeRoomId, false);
    }
  }, [activeRoomId, announce]);
  useEffect(() => stopTyping, [stopTyping, isWhisper]);
  const typeMessage = (text: string) => {
    setComposer(text);
    if (!activeRoomId || isWhisper || !text) return stopTyping();
    if (!typingTimeout.current) announce(activeRoomId, true);
    else clearTimeout(typingTimeout.current);
    typingTimeout.current = setTimeout(stopTyping, 2200);
  };
  const typing = presence.filter((p) => p.userId !== user?.id && p.typing).map((p) => p.displayName);

  const forkThreads = useMemo(() => {
    const byParent = new Map<string, MessageDTO[]>();
    for (const m of messages) {
      if (m.parentMessageId && !m.arenaSessionId) {
        const list = byParent.get(m.parentMessageId) ?? [];
        list.push(m);
        byParent.set(m.parentMessageId, list);
      }
    }
    const output: Array<{ parent: MessageDTO; replies: MessageDTO[] }> = [];
    for (const [parentId, replies] of byParent.entries()) {
      const parent = messages.find((m) => m.id === parentId);
      if (parent && replies.length >= 2) output.push({ parent, replies });
    }
    return output;
  }, [messages]);

  const sendMessage = async (
    overrideContent?: string,
    extra?: { requestedToolCall?: { connectorId: string; toolName: string; arguments: Record<string, unknown> } },
  ) => {
    const text = (overrideContent ?? composer).trim();
    if (!activeRoomId || !text || sending) return;
    if (source && !selectedModels.length) return notify("Choose a model to use this source.");
    stopTyping();
    setSending(true);
    if (!overrideContent) setComposer("");

    try {
      const res = await fetch(`/api/rooms/${activeRoomId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          content: text,
          selectedModels,
          personaSlug: selectedModels.length ? persona : null,
          resourceId: source?.id,
          replyToId: reply?.id,
          isWhisper,
          parentMessageId: forkParent?.id ?? null,
          useRag: true,
          useMcpTools: true,
          requestedToolCall: extra?.requestedToolCall,
        }),
      });

      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? "Failed to send message");
      }

      const contentType = res.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const eventLine = frame.split("\n").find((l) => l.startsWith("event:"));
            const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
            if (!eventLine || !dataLine) continue;
            const evType = eventLine.slice(6).trim();
            if (evType === "chunk") {
              try {
                const d = JSON.parse(dataLine.slice(5).trim()) as { messageId: string; content: string };
                queueChunkUpdate(d.messageId, d.content);
              } catch {
                // ignore
              }
            } else if (evType === "error") {
              try {
                const d = JSON.parse(dataLine.slice(5).trim()) as { messageId?: string; message?: string };
                const errText = d.message ?? "Streaming failed";
                notify(errText);
                if (d.messageId) {
                  pendingChunksRef.current.delete(d.messageId);
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === d.messageId
                        ? {
                            ...m,
                            status: "error",
                            content: m.content || `⚠️ ${errText}`,
                          }
                        : m,
                    ),
                  );
                }
              } catch {
                notify("Streaming failed");
              }
            }
          }
        }
      }
      if (currentRoom.current === activeRoomId) {
        setForkParent(null); setReply(null); setSource(null);
        await loadRoom(activeRoomId);
      }
    } catch (err) {
      if (!overrideContent && currentRoom.current === activeRoomId) setComposer((cur) => cur || text);
      notify(err instanceof Error ? err.message : "Could not send message");
    } finally {
      setSending(false);
    }
  };

  const stopGeneration = async () => {
    if (!activeRoomId) return;
    await fetch(`/api/rooms/${activeRoomId}/cancel`, { method: "POST" });
    notify("Stop signal sent to active stream.");
  };

  const handleVoteArena = async (arenaSessionId: string, messageId: string) => {
    if (!activeRoomId) return;
    await fetch(`/api/rooms/${activeRoomId}/arena/vote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ arenaSessionId, messageId }),
    });
    await loadRoom(activeRoomId);
  };

  const handlePromoteArena = async (arenaSessionId: string, messageId: string) => {
    if (!activeRoomId) return;
    const res = await fetch(`/api/rooms/${activeRoomId}/arena/promote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ arenaSessionId, messageId }),
    });
    if (res.ok) notify("Winning Arena answer promoted to thread!");
    await loadRoom(activeRoomId);
  };

  const handleShareWhisper = async (messageId: string) => {
    if (!activeRoomId) return;
    const res = await fetch(`/api/rooms/${activeRoomId}/whisper/share`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messageId }),
    });
    if (res.ok) notify("Whisper shared to room!");
    await loadRoom(activeRoomId);
  };

  const handleDecideApproval = async (approvalId: string, decision: "approve" | "deny") => {
    const res = await fetch(`/api/approvals/${approvalId}/decide`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      notify(data.error ?? "Approval action failed");
      return;
    }
    notify(decision === "approve" ? "Tool approved and executed." : "Tool execution denied.");
    if (activeRoomId) await loadRoom(activeRoomId);
  };

  const handleReaction = async (messageId: string, emoji: string) => {
    if (!activeRoomId) return;
    await fetch(`/api/rooms/${activeRoomId}/reactions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messageId, emoji }),
    });
  };

  const handlePin = async (messageId: string) => {
    if (!activeRoomId) return;
    const res = await fetch(`/api/rooms/${activeRoomId}/messages/${messageId}/pin`, {
      method: "POST",
    });
    if (res.ok) await loadRoom(activeRoomId);
  };

  const handleGenerateDigest = async () => {
    if (!activeRoomId) return;
    const res = await fetch(`/api/rooms/${activeRoomId}/digest`, { method: "POST" });
    if (res.ok) {
      setDrawerOpen(true);
      setDrawerTab("digest");
      notify("Thread Digest generated.");
      await loadRoom(activeRoomId);
    }
  };

  const handleMergeFork = async (parentMessageId: string) => {
    if (!activeRoomId) return;
    const res = await fetch(`/api/rooms/${activeRoomId}/forks/merge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ parentMessageId }),
    });
    if (res.ok) {
      notify("Fork summary merged into main room.");
      await loadRoom(activeRoomId);
    }
  };

  const createRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !newRoomName.trim()) return;
    const res = await fetch(`/api/workspaces/${activeWorkspaceId}/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: newRoomName.trim(), isPrivate: isPrivateRoom }),
    });
    const data = (await res.json()) as { room?: RoomDTO; error?: string };
    if (res.ok && data.room) {
      setRooms((prev) => [...prev, data.room!]);
      setActiveRoomId(data.room.id);
      setNewRoomName(""); setIsPrivateRoom(false); setMobileNavOpen(false);
      setCreatingRoom(false);
    } else {
      notify(data.error ?? "Could not create room");
    }
  };

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setActiveWorkspaceId(null); setActiveRoomId(null); setSettingsOpen(false);
    setUser(null);
    setWorkspaces([]);
    setRooms([]);
    setMessages([]);
  };

  const toggleWhisper = () => {
    if (isWhisper && (reply?.isWhisper || forkParent?.isWhisper || source?.visibility === "private")) {
      notify("Remove the private reference before sharing."); return;
    }
    setIsWhisper(!isWhisper);
  };

  const openProject = (id: string) => {
    localStorage.setItem(`project:${user!.id}`, id);
    setCreatingRoom(false); setIsPrivateRoom(false); setNewRoomName("");
    setActiveWorkspaceId(id);
    setActiveRoomId(rooms.find((r) => r.workspaceId === id)?.id ?? null);
    setSettingsOpen(false);
  };

  const createProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/workspaces", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: projectName.trim() }),
    });
    const data = await res.json();
    if (!res.ok) return notify(data.error ?? "Could not create project");
    localStorage.setItem(`project:${user!.id}`, data.workspace.id);
    await loadSession(data.workspace.id);
    setProjectName(""); setCreatingProject(false); setMobileNavOpen(false);
  };

  const openLibrary = () => {
    setMobileNavOpen(false); setDrawerOpen(true); setDrawerTab("kb");
    if (activeRoomId) void loadRoom(activeRoomId);
  };

  const saveSource = async (msg: MessageDTO) => {
    setOpenMenuMessageId(null);
    if (!window.confirm("Share this message as a source with everyone in this project, including people outside this channel?")) return;
    const res = await fetch(`/api/rooms/${msg.roomId}/resources`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: msg.content.slice(0, 60), content: msg.content, visibility: "project" }),
    });
    if (res.ok) { notify("Saved to project resources"); openLibrary(); }
    else notify((await res.json()).error || "Could not save source");
  };

  const selectPersona = (slug: string) => {
    const preferred = personas.find((p) => p.slug === slug)?.defaultModel;
    setPersona(persona === slug ? null : slug);
    if (persona !== slug && !selectedModels.length && available.length) {
      setSelectedModels([preferred && available.includes(preferred) ? preferred : available[0]!]);
    }
    inputRef.current?.focus(); setMobileNavOpen(false);
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm" style={{ color: "var(--text-muted)" }}>
        Loading RelayMesh…
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onSuccess={() => loadSession(undefined, true)} />;
  }

  // Group Arena messages so they render side-by-side in a split card
  const renderedArenaIds = new Set<string>();
  const isAdmin = activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin";
  const filtered = messages.filter((msg) => (!onlyPins || msg.isPinned) &&
    [msg.content, msg.authorName, msg.modelId].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const budgetPct = Math.min(
    100,
    Math.round((usage.roomTokensToday / Math.max(1, usage.roomDailyTokenLimit)) * 100),
  );

  return (
    <div className="studio h-dvh flex overflow-hidden">
      {creatingProject && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
          <form role="dialog" aria-label="New project" onSubmit={createProject} className="w-full max-w-sm rounded-2xl border bg-[var(--bg-surface)] p-6 space-y-4 shadow-xl">
            <h2 className="font-bold text-xl">Create a project</h2>
            <p className="text-sm text-[var(--text-secondary)]">Group channels, instructions and shared files. Invite teammates after you create the project.</p>
            <input className="w-full rounded-lg p-3 bg-[var(--bg-canvas)] border" placeholder="Project name" autoFocus minLength={2} required maxLength={80} value={projectName} onChange={(e) => setProjectName(e.target.value)} />
            <div className="flex justify-end gap-4 text-sm"><button type="button" onClick={() => setCreatingProject(false)}>Cancel</button>
              <button className="bg-[var(--accent)] text-white px-4 py-2 rounded-lg">Create project</button>
            </div>
          </form>
        </div>
      )}
      {mobileNavOpen && <button aria-label="Close navigation" className="fixed inset-0 z-30 bg-black/60 md:hidden" onClick={() => setMobileNavOpen(false)} />}
      <div className={`fixed inset-y-0 left-0 z-40 flex transition-transform md:static md:translate-x-0 ${mobileNavOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <nav className="project-rail" aria-label="Projects">
          <div className="brand-mark" title="RelayMesh"><MessagesSquare size={23} /></div>
          <div className="w-7 border-b my-1" />
          {workspaces.map((w) => <button key={w.id} title={w.name} aria-label={w.name}
            aria-current={w.id === activeWorkspaceId} onClick={() => openProject(w.id)}>
            {w.name.split(/\s+/).map((v) => v[0]).join("").slice(0, 2).toUpperCase()}
          </button>)}
          <button title="New project" aria-label="New project" onClick={() => setCreatingProject(true)}><Plus size={22}/></button>
        </nav>
        <aside className="channel-nav flex flex-col border-r">
        <div className="px-4 py-3.5 border-b flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="h-7 w-7 rounded-lg flex items-center justify-center text-white text-xs font-semibold shrink-0"
              style={{ background: "var(--accent)" }}
            >
              RM
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">{activeWorkspace?.name ?? "RelayMesh"}</div>
              <div className="text-[10px] font-mono uppercase" style={{ color: "var(--text-muted)" }}>
                {activeWorkspace?.role} · project
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="md:hidden p-1 rounded cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg border text-xs cursor-pointer hover:opacity-90"
            style={{ background: "var(--bg-elevated)", color: "var(--text-muted)" }}
          >
            <span className="inline-flex items-center gap-1.5">
              <Command className="h-3.5 w-3.5" />
              Command Palette
            </span>
            <kbd className="font-mono text-[10px]">⌘K</kbd>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-5">
          <div className="space-y-1">
            <div className="px-2 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              <span>Text channels</span>
              {role !== "guest" && (
                <button
                  type="button"
                  onClick={() => setCreatingRoom(!creatingRoom)}
                  className="hover:opacity-80 cursor-pointer"
                  aria-label="Create room"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {creatingRoom && (
              <form onSubmit={createRoom} className="px-1 py-1 flex flex-wrap gap-1">
                <input
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="new-room"
                  className="flex-1 min-w-0 px-2 py-1 text-xs rounded border"
                  style={{ background: "var(--bg-canvas)" }}
                />
                <button type="submit" className="px-2 py-1 text-[11px] rounded text-white cursor-pointer" style={{ background: "var(--accent)" }}>
                  Add
                </button>
                {isAdmin && <label className="w-full flex gap-2 items-center py-1 text-xs">
                  <input type="checkbox" checked={isPrivateRoom} onChange={(e) => setIsPrivateRoom(e.target.checked)}/> Private channel
                </label>}
              </form>
            )}
            {workspaceRooms.map((r) => (
              <button
                key={r.id}
                aria-current={activeRoomId === r.id}
                type="button"
                onClick={() => {
                  setActiveRoomId(r.id);
                  setMobileNavOpen(false);
                }}
                className="channel-link w-full flex items-center gap-2 px-2.5 py-2 rounded-lg font-medium transition cursor-pointer"
                style={{
                  background: activeRoomId === r.id ? "var(--accent-soft)" : "transparent",
                  color: activeRoomId === r.id ? "var(--accent)" : "var(--text-secondary)",
                }}
              >
                {r.isPrivate ? <Lock size={16}/> : <Hash size={17} />}
                <span className="truncate">{r.name}</span>
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <div className="px-2 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              Personas
            </div>
            {personas.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  selectPersona(p.slug);
                  inputRef.current?.focus();
                  setMobileNavOpen(false);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/5 dark:hover:bg-white/5 transition cursor-pointer"
                style={{ color: "var(--text-secondary)" }}
              >
                <span className="h-2 w-2 rounded-full shrink-0" style={{ background: p.avatarColor }} />
                <span className="truncate">{p.name}</span>{persona === p.slug && <Bot size={15} />}
              </button>
            ))}
          </div>

          <div className="space-y-1">
            <div className="px-2 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
              Project tools
            </div>
            <button onClick={openLibrary} className="flex items-center gap-2 w-full px-2.5 py-2 text-sm font-medium">
              <FolderOpen size={16}/> Shared resources
            </button>
            {[
              ...(isAdmin ? [{ label: "Project instructions", icon: Settings, tab: "governance" as SettingsTab }] : []),
              { label: "Provider keys", icon: KeyRound, tab: "vault" as SettingsTab },
              { label: "Members & Invites", icon: Users, tab: "members" as SettingsTab },
              ...(isAdmin ? [{ label: "Audit Log", icon: Activity, tab: "audit" as SettingsTab }] : []),
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setSettingsTab(item.tab);
                  setSettingsOpen(true);
                  setMobileNavOpen(false);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs hover:bg-black/5 dark:hover:bg-white/5 transition cursor-pointer"
                style={{ color: "var(--text-secondary)" }}
              >
                <item.icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          <section>
            <h2 className="px-2 mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Members · {members.length}</h2>
            {members.map((member) => <div key={member.userId} className="flex items-center gap-2 px-2 py-1.5 text-xs">
              <span className="relative rounded-full grid place-items-center size-6 text-white" style={{background:member.avatarColor}}>
                {member.displayName[0]}
                {presence.some((p) => p.userId === member.userId) && <span className="absolute right-0 bottom-0 size-2 rounded-full bg-emerald-400 ring-2 ring-[var(--bg-surface)]" title="Online"/>}
              </span>
              <span className="truncate">{member.displayName}</span>
              <span className="ml-auto text-[10px] text-[var(--text-muted)]">{member.role}</span>
            </div>)}
          </section>
        </div>

        <div className="border-t p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className="h-7 w-7 rounded-full flex items-center justify-center text-white text-xs font-medium shrink-0"
              style={{ background: user.avatarColor }}
            >
              {user.displayName.slice(0, 1)}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium truncate">{user.displayName}</div>
              <div className="text-[10px] font-mono truncate" style={{ color: "var(--text-muted)" }}>
                @{user.handle}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleTheme}
              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              aria-label="Toggle theme"
            >
              {theme === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={logout}
              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>
      </div>

      {/* Center Stage */}
      <main className="flex-1 flex flex-col min-w-0 relative">
        {/* Room Header */}
        <header
          className="border-b px-4 py-2.5 flex items-center justify-between gap-3 shrink-0"
          style={{ background: "var(--bg-surface)" }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden p-1.5 rounded-lg border cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold flex items-center gap-1.5 truncate">
                <Hash className="h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} />
                {activeRoom?.name ?? "Select a room"}
              </h1>
              <p className="text-[11px] truncate hidden sm:block" style={{ color: "var(--text-muted)" }}>
                {activeRoom?.description}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button aria-label={muted ? "Unmute channel" : "Mute channel"} title={muted ? "Show unread count on this device" : "Mute unread count on this device"}
              aria-pressed={muted} onClick={() => {
                if (muteKey) localStorage.setItem(muteKey, muted ? "0" : "1");
                setMuted(!muted); setUnread(0);
                notify(muted ? "Channel unmuted" : "Unread count muted on this device");
              }}>{muted ? <BellOff size={16}/> : <Bell size={16}/>}</button>
            <button aria-label="Search messages" title="Search messages" onClick={() => { setSearchOpen(!searchOpen); setSearch(""); }}><Search size={17}/></button>
            <button aria-label="Pinned messages" aria-pressed={onlyPins} title="Pinned messages" onClick={() => setOnlyPins(!onlyPins)}><Pin size={17}/></button>
            {/* Live Turn Queue & Budget Telemetry Pill */}
            <div
              className="hidden lg:flex items-center gap-2 px-2.5 py-1 rounded-full border text-[11px] font-mono"
              style={{ background: "var(--bg-surface)", color: "var(--text-secondary)" }}
              title="Daily room token budget and turn-taking status"
            >
              <span
                className={`h-2 w-2 rounded-full ${streamLock.status === "streaming" ? "animate-pulse bg-amber-500" : "bg-emerald-500"}`}
              />
              <span>
                {streamLock.status === "streaming"
                  ? `Streaming ${streamLock.modelId ?? ""} (q:${streamLock.queue.length})`
                  : `${budgetPct}% budget`}
              </span>
            </div>

            {/* Online Presence Avatars */}
            <div className="hidden sm:flex -space-x-1.5">
              {presence.slice(0, 4).map((p) => (
                <div
                  key={p.userId}
                  title={`${p.displayName} (@${p.handle}) — online`}
                  className="h-6 w-6 rounded-full ring-2 flex items-center justify-center text-[10px] font-semibold text-white"
                  style={{ background: p.avatarColor, ["--tw-ring-color" as string]: "var(--bg-surface)" }}
                >
                  {p.displayName.slice(0, 1)}
                </div>
              ))}
            </div>

            <div className="flex items-center gap-1">
              {[
                { tab: "artifacts" as DrawerTab, icon: FileCode2, title: "Artifacts Canvas" },
                { tab: "kb" as DrawerTab, icon: BookOpen, title: "Shared resources" },
                { tab: "mcp" as DrawerTab, icon: PlugZap, title: "MCP Inspector" },
                { tab: "digest" as DrawerTab, icon: Sparkles, title: "Digest & Forks" },
              ].map((b) => (
                <button
                  key={b.tab}
                  type="button"
                  onClick={() => {
                    if (drawerOpen && drawerTab === b.tab) setDrawerOpen(false);
                    else {
                      setDrawerOpen(true);
                      setDrawerTab(b.tab);
                      if (b.tab === "kb") openLibrary();
                    }
                  }}
                  title={b.title}
                  className="p-1.5 rounded-lg border transition cursor-pointer"
                  style={{
                    background: drawerOpen && drawerTab === b.tab ? "var(--accent-soft)" : "var(--bg-surface)",
                    color: drawerOpen && drawerTab === b.tab ? "var(--accent)" : "var(--text-secondary)",
                    borderColor: drawerOpen && drawerTab === b.tab ? "var(--accent-border)" : "var(--border-subtle)",
                  }}
                >
                  <b.icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
          </div>
        </header>

        {(searchOpen || onlyPins) && <div className="flex items-center px-4 gap-3 py-2 text-xs border-b">
          {searchOpen && <input autoFocus placeholder="Search this channel" className="min-w-0 flex-1 rounded-md bg-[var(--bg-elevated)] px-3 py-2" value={search} onChange={(e) => setSearch(e.target.value)} />}
          <span>{filtered.length} {onlyPins ? "pinned" : "results"}</span>
          <button aria-label="Clear filters" onClick={() => { setOnlyPins(false); setSearchOpen(false); setSearch(""); }}><X size={16}/></button>
        </div>}
        {/* Message Timeline */}
        <div className="channel-feed flex-1 overflow-y-auto overflow-x-hidden py-4">
          {!filtered.length && <div className="p-6 space-y-2">
            <Hash size={40} className="text-[var(--text-muted)]"/>
            <h2 className="text-xl font-bold">{search || onlyPins ? "No matches" : activeRoom ? `Welcome to #${activeRoom.name}` : "Start a project"}</h2>
            <p className="text-sm text-[var(--text-secondary)]">{search || onlyPins ? "Try a different filter." : "Send a message to your team or choose a model to join in."}</p>
          </div>}
          {filtered.map((msg) => {
            // Render Arena Split Card once for its group
            if (msg.arenaSessionId) {
              if (renderedArenaIds.has(msg.arenaSessionId)) return null;
              renderedArenaIds.add(msg.arenaSessionId);
              const arena = arenaById.get(msg.arenaSessionId);
              const candidates = messages.filter((m) => m.arenaSessionId === msg.arenaSessionId);
              return (
                <div
                  key={`arena-${msg.arenaSessionId}`}
                  className="rounded-2xl border p-4 space-y-3"
                  style={{ background: "var(--bg-surface)" }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: "var(--accent)" }}>
                      <Award className="h-3.5 w-3.5" />
                      Side-by-Side Model Arena
                    </span>
                    <span className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>
                      {candidates.length} models compared
                    </span>
                  </div>
                  <div className={`grid grid-cols-1 gap-3 ${candidates.length >= 2 ? "lg:grid-cols-2" : ""}`}>
                    {candidates.map((cand) => {
                      const modelDef = resolveModel(cand.modelId);
                      const votes = arena?.votes?.[cand.id] ?? [];
                      const isWinner = arena?.promotedMessageId === cand.id;
                      const voted = votes.includes(user.id);
                      return (
                        <div
                          key={cand.id}
                          className="min-w-0 rounded-xl border p-3.5 flex flex-col justify-between gap-3"
                          style={{
                            background: isWinner ? "var(--accent-soft)" : "var(--bg-elevated)",
                            borderColor: isWinner ? "var(--accent)" : "var(--border-subtle)",
                          }}
                        >
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span
                                className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full text-white"
                                style={{ background: modelDef.badgeColor }}
                              >
                                {modelDef.shortLabel}
                              </span>
                              {isWinner && (
                                <span className="text-[10px] font-semibold uppercase" style={{ color: "var(--accent)" }}>
                                  Promoted Winner
                                </span>
                              )}
                            </div>
                            <MarkdownView
                              content={cand.content}
                              citations={cand.citations}
                              streaming={cand.status === "streaming"}
                              onSelectCitation={(c) => {
                                setActiveCitation(c);
                                setDrawerOpen(true);
                                setDrawerTab("kb");
                              }}
                              onOpenArtifact={(_k, _l, code) => {
                                const hit = artifacts.find((a) => a.content.includes(code.slice(0, 24)));
                                if (hit) setSelectedArtifactId(hit.id);
                                setDrawerOpen(true);
                                setDrawerTab("artifacts");
                              }}
                            />
                          </div>
                          {arena && (
                            <div className="flex items-center justify-between pt-2 border-t gap-2">
                              <button
                                type="button"
                                onClick={() => void handleVoteArena(arena.id, cand.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-md border cursor-pointer"
                                style={{
                                  background: voted ? "var(--accent-soft)" : "var(--bg-surface)",
                                  color: voted ? "var(--accent)" : "var(--text-secondary)",
                                }}
                              >
                                <ThumbsUp className="h-3 w-3" />
                                {votes.length}
                              </button>
                              {!isWinner && (
                                <button
                                  type="button"
                                  onClick={() => void handlePromoteArena(arena.id, cand.id)}
                                  className="text-[11px] font-medium px-2.5 py-1 rounded-md border hover:opacity-80 cursor-pointer"
                                  style={{ background: "var(--bg-surface)", color: "var(--accent)" }}
                                >
                                  Promote Winner
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            }

            const quoted = msg.metadata?.replyToId ? messages.find((m) => m.id === msg.metadata.replyToId) : undefined;
            const approval = approvalsByMsgId.get(msg.id);
            const isAssistant = msg.role === "assistant";
            const modelDef = isAssistant ? resolveModel(msg.modelId) : null;

            return (
              <article
                key={msg.id}
                id={msg.id}
                className={`chat-row ${msg.isWhisper ? "whisper" : msg.isPinned ? "pinned" : ""}`}
              >
                {quoted && <button className="flex items-center gap-2 max-w-full text-xs mb-1 text-[var(--text-muted)]"
                  onClick={() => {
                    setSearch(""); setSearchOpen(false); setOnlyPins(false);
                    requestAnimationFrame(() => document.getElementById(quoted.id)?.scrollIntoView({block: "center"}));
                  }}>
                  <Reply size={14}/><span className="truncate">{quoted.authorName ?? resolveModel(quoted.modelId).shortLabel} · {quoted.content}</span>
                </button>}
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className="chat-avatar rounded-full flex items-center justify-center font-semibold text-white shrink-0"
                      style={{
                        background: isAssistant ? modelDef?.badgeColor ?? "#0F766E" : msg.authorColor ?? "#2563EB",
                      }}
                    >
                      {isAssistant ? <Bot size={20}/> : (msg.authorName?.slice(0, 1) ?? "U")}
                    </div>
                    <span className="text-sm font-semibold truncate">
                      {isAssistant ? modelDef?.shortLabel ?? msg.modelId : msg.authorName ?? "Member"}
                    </span>
                    <span className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>
                      {isAssistant ? "AI" : ""}
                    </span>
                    {msg.isWhisper && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border">
                        <Lock className="h-2.5 w-2.5" /> Private Whisper
                      </span>
                    )}
                    {msg.isPinned && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono" style={{ color: "var(--accent)" }}>
                        <Pin className="h-2.5 w-2.5" /> Pinned
                      </span>
                    )}
                    {Boolean(msg.metadata?.fallbackFrom) && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                        fallback from {resolveModel(String(msg.metadata.fallbackFrom)).shortLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>
                      {new Date(msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                    <div className="relative" data-msg-menu>
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuMessageId((cur) => (cur === msg.id ? null : msg.id))
                        }
                        aria-label="Message actions"
                        aria-expanded={openMenuMessageId === msg.id}
                        className="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
                        style={{ color: "var(--text-muted)" }}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                      {openMenuMessageId === msg.id && (
                        <div
                          className="absolute right-0 top-7 z-30 w-52 rounded-xl border p-1.5 shadow-lg space-y-1"
                          style={{ background: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                        >
                          {!msg.isWhisper && <div className="flex items-center justify-between gap-0.5 px-1 py-1 border-b" style={{ borderColor: "var(--border-subtle)" }}>
                            {REACTION_EMOJIS.map((emoji) => {
                              const existing = msg.reactions.find((r) => r.emoji === emoji);
                              const reacted = existing?.userIds.includes(user.id);
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => {
                                    void handleReaction(msg.id, emoji);
                                    setOpenMenuMessageId(null);
                                  }}
                                  className="text-sm h-7 w-7 flex items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
                                  style={{
                                    background: reacted ? "var(--accent-soft)" : undefined,
                                  }}
                                  aria-label={`React ${emoji}`}
                                >
                                  {emoji}
                                </button>
                              );
                            })}
                          </div>}
                          <button type="button" className="menu-action" onClick={() => {
                            setReply(msg); setForkParent(null); setOpenMenuMessageId(null);
                            if (msg.isWhisper) setIsWhisper(true);
                            inputRef.current?.focus();
                          }}><Reply size={14}/> Reply</button>
                          {role !== "guest" && !msg.isWhisper && msg.content.length >= 10 && <button type="button" className="menu-action" onClick={() => void saveSource(msg)}>
                            <BookmarkPlus size={14}/> Save to project
                          </button>}
                          {msg.isWhisper && (
                            <button
                              type="button"
                              onClick={() => {
                                void handleShareWhisper(msg.id);
                                setOpenMenuMessageId(null);
                              }}
                              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs font-medium hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                              style={{ color: "var(--accent)" }}
                            >
                              <Share2 className="h-3.5 w-3.5" />
                              Share to Room
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setForkParent(msg); setReply(null); if (msg.isWhisper) setIsWhisper(true);
                              setOpenMenuMessageId(null);
                              inputRef.current?.focus();
                            }}
                            className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                          >
                            <GitBranch className="h-3.5 w-3.5" />
                            Fork
                          </button>
                          {isAdmin && !msg.isWhisper && (
                            <button
                              type="button"
                              onClick={() => {
                                void handlePin(msg.id);
                                setOpenMenuMessageId(null);
                              }}
                              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                            >
                              <Pin className="h-3.5 w-3.5" />
                              {msg.isPinned ? "Unpin" : "Pin"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <MarkdownView
                  content={msg.content || (msg.status === "streaming" ? "Thinking…" : "")}
                  citations={msg.citations}
                  streaming={msg.status === "streaming"}
                  onSelectCitation={handleSelectCitation}
                  onOpenArtifact={handleOpenArtifact}
                />

                {/* Inline HITL Approval Card for mutating MCP tools */}
                {approval && (
                  <div
                    className="mt-3 rounded-xl border p-3.5 space-y-2.5"
                    style={{
                      background:
                        approval.status === "pending"
                          ? "var(--warning-soft)"
                          : approval.status === "executed"
                            ? "var(--accent-soft)"
                            : "var(--danger-soft)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold">
                        {approval.status === "pending" ? (
                          <ShieldAlert className="h-4 w-4 text-amber-600" />
                        ) : (
                          <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-300" />
                        )}
                        MCP HITL Gate: <code className="font-mono">{approval.toolName}</code>
                      </div>
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded border bg-white/60 dark:bg-black/30">
                        {approval.status}
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                      Server: <strong>{approval.connectorName}</strong> · Required Role: <code className="font-mono">{approval.requiredRole}</code>
                    </div>
                    <pre className="rounded-lg bg-slate-950 text-slate-100 p-2.5 text-[11px] font-mono overflow-x-auto">
                      {JSON.stringify(approval.arguments, null, 2)}
                    </pre>
                    {approval.status === "pending" && (
                      <div className="flex items-center gap-2 pt-1">
                        {isAdmin ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleDecideApproval(approval.id, "approve")}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer"
                              style={{ background: "var(--accent)" }}
                            >
                              Approve Once
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDecideApproval(approval.id, "deny")}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium border text-red-700 dark:text-red-300 bg-white dark:bg-transparent cursor-pointer"
                            >
                              Deny
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                            Waiting for a Workspace Admin or Owner to Approve Once or Deny.
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Active reaction pills (shown only when reactions exist) */}
                {msg.reactions.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1">
                    {msg.reactions.map((r) => {
                      const reacted = r.userIds.includes(user.id);
                      return (
                        <button
                          key={r.emoji}
                          type="button"
                          onClick={() => void handleReaction(msg.id, r.emoji)}
                          className="text-[11px] px-2 py-0.5 rounded-full border transition cursor-pointer"
                          style={{
                            background: reacted ? "var(--accent-soft)" : "transparent",
                            borderColor: reacted ? "var(--accent-border)" : "var(--border-subtle)",
                          }}
                        >
                          {r.emoji} {r.count}
                        </button>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
          <div ref={timelineEndRef} />
        </div>

        {/* Toast Notification */}
        {toast && (
          <div className="fixed bottom-28 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full border shadow-lg text-xs font-medium" style={{ background: "var(--bg-surface)" }}>
            {toast}
          </div>
        )}

        {/* Composer */}
        <footer className="border-t p-3 sm:px-6 sm:py-3.5 shrink-0 relative" style={{ background: "var(--bg-surface)" }}>
          {typing.length > 0 && <span className="text-[11px] text-[var(--text-secondary)]" role="status">{typing.join(", ")} {typing.length === 1 ? "is" : "are"} typing…</span>}
          {reply && <div className="flex justify-between gap-2 text-xs mb-2 text-[var(--text-secondary)]">
            <span className="truncate">Replying to {reply.authorName ?? resolveModel(reply.modelId).shortLabel} · {reply.content}</span>
            <button aria-label="Cancel reply" onClick={() => setReply(null)}><X size={14}/></button>
          </div>}
          {source && <div className="flex items-center gap-2 text-xs mb-2">
            <Paperclip size={14}/><span className="truncate">{source.title}</span>
            <button aria-label="Remove source" onClick={() => setSource(null)}><X size={14}/></button>
          </div>}
          {forkParent && (
            <div className="mb-2 px-3 py-1.5 rounded-lg border flex items-center justify-between text-xs" style={{ background: "var(--bg-elevated)" }}>
              <span className="truncate">
                <GitBranch className="inline h-3 w-3 mr-1" style={{ color: "var(--accent)" }} />
                Forking from: <em>{forkParent.content.slice(0, 70)}</em>
              </span>
              <button type="button" onClick={() => setForkParent(null)} className="cursor-pointer">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 mb-1">
            <ModelPicker available={available} selected={selectedModels}
              onChange={(models) => { setSelectedModels(models); if (!models.length) { setPersona(null); setSource(null); } }}
              onKeys={() => { setSettingsTab("vault"); setSettingsOpen(true); }} />
            {persona && <button className="flex items-center gap-1 text-xs" onClick={() => setPersona(null)}>{persona}<X size={12}/></button>}
            <span className="flex-1"/>
            <button
              type="button"
              onClick={toggleWhisper}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium cursor-pointer"
              style={{
                background: isWhisper ? "var(--whisper-bg)" : "transparent",
                borderColor: isWhisper ? "var(--accent)" : "var(--border-subtle)",
                color: isWhisper ? "var(--accent)" : "var(--text-secondary)",
              }}
            >
              <Lock className="h-3 w-3" />
              {isWhisper ? "Whisper ON (Private)" : "Whisper"}
            </button>
          </div>

          <div className="composer-box flex items-center gap-2">
            <button aria-label="Open shared resources" title="Open shared resources" onClick={openLibrary}><Paperclip size={19} /></button>
            <textarea
              ref={inputRef}
              rows={1}
              disabled={!activeRoomId}
              value={composer}
              onChange={(e) => typeMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder={
                isWhisper
                  ? "Ask AI privately using this room's context (hidden from other members)…"
                  : `Message the room · #${activeRoom?.name ?? ""}`
              }
              className="flex-1 resize-none rounded-xl border px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-teal-500/30"
              style={{ background: isWhisper ? "var(--whisper-bg)" : "var(--bg-canvas)" }}
            />
            {streamLock.status === "streaming" && selectedModels.length && !isWhisper ? (
              <button
                type="button"
                onClick={() => void stopGeneration()}
                className="h-11 px-4 rounded-xl bg-red-600 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="button"
                disabled={!activeRoomId || sending || !composer.trim()}
                onClick={() => void sendMessage()}
                className="h-11 px-4 rounded-xl text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                style={{ background: "var(--accent)" }}
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            )}
          </div>
        </footer>
      </main>

      {/* Right Split Drawer */}
      {activeRoom && activeWorkspace && (
        <RightDrawer
          key={activeRoom.id}
          open={drawerOpen}
          tab={drawerTab}
          onTabChange={setDrawerTab}
          onClose={() => setDrawerOpen(false)}
          roomId={activeRoom.id}
          workspaceId={activeWorkspace.id}
          role={activeWorkspace.role}
          artifacts={artifacts}
          selectedArtifactId={selectedArtifactId}
          onSelectArtifact={setSelectedArtifactId}
          resources={resources}
          onUseSource={(file) => {
            if (!available.length) return notify("Connect a provider first.");
            setSource(file); setPersona(null);
            if (file.visibility === "private") setIsWhisper(true);
            if (!selectedModels.length) setSelectedModels([available[0]!]);
            setDrawerOpen(false); inputRef.current?.focus();
          }}
          activeCitation={activeCitation}
          onClearCitation={() => setActiveCitation(null)}
          connectors={connectors}
          digests={digests}
          forkThreads={forkThreads}
          onRefreshRoom={() => void loadRoom(activeRoom.id)}
          onRefreshConnectors={() => void loadConnectors(activeWorkspace.id)}
          onTriggerMcpTool={(connectorId, toolName, args) => {
            void sendMessage(`Invoke MCP tool ${toolName}`, {
              requestedToolCall: { connectorId, toolName, arguments: args },
            });
          }}
          onMergeFork={(parentId) => void handleMergeFork(parentId)}
          onGenerateDigest={() => void handleGenerateDigest()}
        />
      )}

      {activeWorkspace && (
        <SettingsModal
          key={`settings-${activeRoomId ?? activeWorkspace.id}`}
          privateChannel={activeRoom?.isPrivate ? activeRoom : undefined}
          available={available}
          open={settingsOpen}
          tab={settingsTab}
          onTabChange={setSettingsTab}
          onClose={() => setSettingsOpen(false)}
          workspace={activeWorkspace}
          role={activeWorkspace.role}
          members={members}
          personas={personas}
          onUpdated={() => {
            void loadSession();
            if (activeRoomId) void loadRoom(activeRoomId);
          }}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        rooms={workspaceRooms}
        personas={personas}
        onSelectRoom={(id) => setActiveRoomId(id)}
        available={available}
        onModel={(alias) => { setSelectedModels([alias]); inputRef.current?.focus(); }}
        onPersona={selectPersona}
        onOpenDrawer={(t) => {
          setDrawerOpen(true);
          setDrawerTab(t);
        }}
        onToggleWhisper={toggleWhisper}
        onGenerateDigest={() => void handleGenerateDigest()}
        onOpenSettings={(t) => {
          setSettingsOpen(true);
          setSettingsTab(t);
        }}
      />
    </div>
  );
}
