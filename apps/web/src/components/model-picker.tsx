"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Check, ChevronDown, Users } from "lucide-react";
import { MODEL_CATALOG, resolveModel } from "@relaymesh/shared/browser";

export function ModelPicker({ available, selected, onChange, onKeys }: {
  available: string[];
  selected: string[];
  onChange: (aliases: string[]) => void;
  onKeys: () => void;
}) {
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const Icon = selected.length ? Bot : Users;
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!host.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <div ref={host} className="relative min-w-0" onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button className="flex max-w-full items-center gap-2 text-xs font-semibold py-1.5 px-2 rounded-lg hover:bg-white/10"
        aria-label="Select models" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon size={16} />
        <span className="truncate">{selected.length ? selected.map((a) => resolveModel(a).shortLabel).join(" + ") : "People only"}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="picker-pop absolute bottom-full mb-2 rounded-xl border shadow-2xl p-2 z-30">
          <p className="px-2 py-2 font-semibold text-xs">Who should respond?</p>
          <button className="picker-item" aria-pressed={!selected.length} onClick={() => { onChange([]); setOpen(false); }}>
            <Users size={16} /> People only {!selected.length && <Check className="ml-auto" size={15} />}
          </button>
          <p className="p-2 text-[11px] text-[var(--text-muted)]">{available.length ? "Choose up to three models to compare answers." : "Connect a provider to use AI in this chat."}</p>
          {MODEL_CATALOG.filter((m) => available.includes(m.alias)).map((m) => {
            const active = selected.includes(m.alias);
            return <button key={m.id} className="picker-item" aria-pressed={active} disabled={!active && selected.length >= 3}
              onClick={() => onChange(active ? selected.filter((a) => a !== m.alias) : [...selected, m.alias])}>
              <Bot size={17} />{m.shortLabel}
              {active && <Check className="ml-auto" size={15} />}
            </button>;
          })}
          <div className="border-t mt-2 pt-2 flex items-center justify-between text-xs">
            <button className="p-2" onClick={() => { setOpen(false); onKeys(); }}>Manage keys</button>
            <button className="bg-[var(--accent)] text-white px-4 py-1.5 rounded-md" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
