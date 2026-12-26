"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ImagePlus, Moon, Sun, X } from "lucide-react";
import { useTheme } from "./providers";

const options = ["Doodles", "Plain", "Lagoon", "Dusk", "Sand", "Grid"];

async function resizePhoto(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error("Choose a JPG, PNG or WebP image under 10 MB.");
  }
  const photo = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / Math.max(photo.width, photo.height));
    canvas.width = Math.max(1, Math.round(photo.width * scale));
    canvas.height = Math.max(1, Math.round(photo.height * scale));
    canvas.getContext("2d")!.drawImage(photo, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    photo.close();
  }
}

export function ChatBackground({ storageKey, open, onClose, children }: {
  storageKey: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const [choice, setChoice] = useState(() => {
    try { return localStorage.getItem(storageKey) ?? "Doodles"; } catch { return "Doodles"; }
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const { theme, toggleTheme } = useTheme();
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  function choose(value: string) {
    try {
      localStorage.setItem(storageKey, value);
      setError("");
      setChoice(value);
    } catch {
      setError("Wallpaper could not be saved. Try a smaller image or free some browser storage.");
    }
  }
  const photo = choice.startsWith("data:image/jpeg;base64,");
  return (
    <div className="chat-background flex flex-1 min-h-0 relative" data-wallpaper={photo ? "Photo" : choice}
      style={photo ? { backgroundImage: `linear-gradient(#13262644,#13262644),url("${choice}")` } : undefined}>
      {children}
      <dialog ref={dialog} className="appearance-modal" onCancel={onClose} aria-labelledby="appearance-title"
        onClick={(e) => { if (e.target === dialog.current) onClose(); }}>
        <div className="p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 id="appearance-title" className="text-lg font-semibold">Appearance</h2>
            <button aria-label="Close appearance" onClick={onClose}><X size={18}/></button>
          </div>
          <p className="text-sm font-semibold mb-2">Theme</p>
          <div className="flex gap-2 mb-5">
            {(["light", "dark"] as const).map((value) => (
              <button key={value} aria-pressed={theme === value} onClick={() => { if (theme !== value) toggleTheme(); }}
                className="choice flex flex-1 items-center justify-center gap-2 p-2 text-sm capitalize">
                {value === "light" ? <Sun size={16}/> : <Moon size={16}/>}{value === "light" ? "Light" : "Dark"}
              </button>
            ))}
          </div>
          <p className="text-sm font-semibold">Chat wallpaper</p>
          <p className="text-xs mt-1 mb-3 text-[var(--text-secondary)]">Only you see this background in this chat on this device.</p>
          <div className="grid grid-cols-3 gap-2">
            {options.map((name) => (
              <button key={name} className="choice p-1 text-xs" disabled={busy} aria-pressed={choice === name}
                onClick={() => choose(name)}>
                <span data-wallpaper={name} className="block h-16 w-full mb-1 rounded-lg relative">
                  {choice === name && <Check className="absolute right-1 top-1 p-1 rounded-full bg-[var(--accent)] text-white" size={20}/>}
                </span>
                {name}
              </button>
            ))}
          </div>
          <label className="choice flex gap-2 items-center justify-center cursor-pointer text-sm p-3 mt-3">
            <ImagePlus size={16}/>{busy ? "Preparing photo…" : photo ? "Change photo" : "Use a photo"}
            {open && <input className="sr-only" aria-label="Wallpaper photo" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setBusy(true);
                try { choose(await resizePhoto(file)); }
                catch (err) { setError(err instanceof Error ? err.message : "Could not open this image."); }
                finally { setBusy(false); }
              }}/>}
          </label>
          {error && <p role="alert" className="text-xs mt-2 text-[var(--danger)]">{error}</p>}
          <button className="mt-5 w-full bg-[var(--accent)] text-white py-2 rounded-lg text-sm font-semibold" onClick={onClose}>Done</button>
        </div>
      </dialog>
    </div>
  );
}
