"use client";

import { useState } from "react";
import { MODEL_CATALOG } from "@relaymesh/shared/browser";
import {
  BookOpen,
  Bot,
  Command,
  FileCode2,
  Hash,
  KeyRound,
  Lock,
  PlugZap,
  Search,
  Sparkles,
} from "lucide-react";
import type { PersonaDTO, RoomDTO } from "@/lib/client-types";

export interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint: string;
  icon: typeof Hash;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  rooms,
  personas,
  onSelectRoom,
  available, onModel, onPersona,
  onOpenDrawer,
  onToggleWhisper,
  onGenerateDigest,
  onOpenSettings,
}: {
  open: boolean;
  onClose: () => void;
  rooms: RoomDTO[];
  personas: PersonaDTO[];
  onSelectRoom: (roomId: string) => void;
  available: string[];
  onModel: (alias: string) => void;
  onPersona: (slug: string) => void;
  onOpenDrawer: (tab: "artifacts" | "kb" | "mcp" | "digest") => void;
  onToggleWhisper: () => void;
  onGenerateDigest: () => void;
  onOpenSettings: (tab: "vault" | "members" | "personas" | "governance" | "audit") => void;
}) {
  const [query, setQuery] = useState("");

  const handleClose = () => {
    setQuery("");
    onClose();
  };

  if (!open) return null;

  const items: CommandItem[] = [
    ...rooms.map((r) => ({
      id: `room-${r.id}`,
      group: "Rooms",
      label: `#${r.name}`,
      hint: r.description || "Switch room",
      icon: Hash,
      action: () => onSelectRoom(r.id),
    })),
    {
      id: "act-whisper",
      group: "Actions",
      label: "Toggle Private Whisper Mode",
      hint: "Ask AI privately using room files",
      icon: Lock,
      action: onToggleWhisper,
    },
    {
      id: "act-digest",
      group: "Actions",
      label: "Generate Thread Digest",
      hint: "Extract decisions & action items",
      icon: Sparkles,
      action: onGenerateDigest,
    },
    {
      id: "tab-artifacts",
      group: "Panels",
      label: "Open Artifacts Canvas",
      hint: "HTML/SVG preview, Mermaid & diffs",
      icon: FileCode2,
      action: () => onOpenDrawer("artifacts"),
    },
    {
      id: "tab-kb",
      group: "Panels",
      label: "Open shared resources",
      hint: "Upload PDF/MD/TXT and search chunks",
      icon: BookOpen,
      action: () => onOpenDrawer("kb"),
    },
    {
      id: "tab-mcp",
      group: "Panels",
      label: "Open MCP Inspector",
      hint: "Manage connectors & tool risk gates",
      icon: PlugZap,
      action: () => onOpenDrawer("mcp"),
    },
    {
      id: "set-vault",
      group: "Settings",
      label: "Open BYOK Key Vault",
      hint: "AES-256-GCM personal & workspace keys",
      icon: KeyRound,
      action: () => onOpenSettings("vault"),
    },
    ...MODEL_CATALOG.filter((m) => available.includes(m.alias)).map((m) => ({
      id: `model-${m.alias}`,
      group: "Choose model",
      label: m.shortLabel,
      hint: m.label,
      icon: Bot,
      action: () => onModel(m.alias),
    })),
    ...personas.map((p) => ({
      id: `persona-${p.slug}`,
      group: "Choose persona",
      label: p.name,
      hint: p.name,
      icon: Command,
      action: () => onPersona(p.slug),
    })),
  ];

  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter(
        (i) =>
          i.label.toLowerCase().includes(q) ||
          i.hint.toLowerCase().includes(q) ||
          i.group.toLowerCase().includes(q),
      )
    : items;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4 bg-black/40 backdrop-blur-[2px]"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden"
        style={{ background: "var(--bg-surface)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b px-4 py-3">
          <Search className="h-4 w-4 shrink-0" style={{ color: "var(--text-muted)" }} />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a channel, model, persona or action…"
            className="w-full bg-transparent text-sm outline-none"
          />
          <kbd className="rounded border px-1.5 py-0.5 text-[10px] font-mono" style={{ color: "var(--text-muted)" }}>
            ESC
          </kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 && (
            <div className="py-8 text-center text-xs" style={{ color: "var(--text-muted)" }}>
              No matching commands
            </div>
          )}
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                item.action();
                handleClose();
              }}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left hover:bg-black/5 dark:hover:bg-white/5 transition cursor-pointer"
            >
              <item.icon className="h-4 w-4 shrink-0" style={{ color: "var(--accent)" }} />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{item.label}</div>
                <div className="text-[11px] truncate" style={{ color: "var(--text-muted)" }}>
                  {item.hint}
                </div>
              </div>
              <span className="text-[10px] uppercase tracking-wider shrink-0" style={{ color: "var(--text-muted)" }}>
                {item.group}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
