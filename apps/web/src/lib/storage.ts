import { mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { getEnv } from "./env";

export interface StorageResult {
  storageKey: string;
  driver: "supabase" | "local" | "db";
}

export async function uploadResourceObject(
  roomId: string,
  filename: string,
  content: Buffer,
  mimeType: string,
): Promise<StorageResult> {
  const env = getEnv();
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
  const key = `${roomId}/${Date.now()}-${safeName}`;

  if (
    env.STORAGE_DRIVER === "supabase" &&
    env.NEXT_PUBLIC_SUPABASE_URL &&
    env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    try {
      const url = `${env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/${env.SUPABASE_STORAGE_BUCKET}/${key}`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          "content-type": mimeType,
          "x-upsert": "true",
        },
        body: new Uint8Array(content),
      });
      if (res.ok) {
        return { storageKey: `supabase://${env.SUPABASE_STORAGE_BUCKET}/${key}`, driver: "supabase" };
      }
    } catch {
      // Fallback cleanly to DB-backed storage if bucket unavailable
    }
  }

  if (env.STORAGE_DRIVER === "local") {
    try {
      const base = resolve(process.cwd(), ".local-storage", key);
      await mkdir(dirname(base), { recursive: true });
      await writeFile(base, content);
      return { storageKey: `local://${key}`, driver: "local" };
    } catch {
      // Fall back to DB storage on read-only serverless filesystems
    }
  }

  return { storageKey: `inline://${key}`, driver: "db" };
}

export async function readLocalObject(storageKey: string): Promise<string | null> {
  if (!storageKey.startsWith("local://")) return null;
  const rel = storageKey.slice("local://".length);
  if (rel.includes("..")) return null;
  try {
    return await readFile(resolve(process.cwd(), ".local-storage", rel), "utf8");
  } catch {
    return null;
  }
}
