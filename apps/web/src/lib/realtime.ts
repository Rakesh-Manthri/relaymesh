import { EventEmitter } from "node:events";
import Redis from "ioredis";
import type { PresenceUser, RealtimeEvent } from "@relaymesh/shared";
import { getEnv } from "./env";

export type RealtimeListener = (event: RealtimeEvent) => void;

export interface RealtimeAdapter {
  readonly driverName: "supabase" | "redis" | "memory";
  publish(channel: string, event: RealtimeEvent): Promise<void>;
  subscribe(channel: string, listener: RealtimeListener): () => void;
  upsertPresence(roomId: string, user: PresenceUser): void;
  getPresence(roomId: string): PresenceUser[];
}

const globalRt = globalThis as typeof globalThis & {
  __relaymeshEmitter?: EventEmitter;
  __relaymeshPresence?: Map<string, Map<string, PresenceUser>>;
  __relaymeshRedisPub?: Redis;
  __relaymeshRedisSub?: Redis;
  __relaymeshRedisListeners?: Map<string, Set<RealtimeListener>>;
  __relaymeshRedisSubscribedChannels?: Set<string>;
};

if (!globalRt.__relaymeshEmitter) {
  globalRt.__relaymeshEmitter = new EventEmitter();
  globalRt.__relaymeshEmitter.setMaxListeners(200);
}
if (!globalRt.__relaymeshPresence) {
  globalRt.__relaymeshPresence = new Map();
}
if (!globalRt.__relaymeshRedisListeners) {
  globalRt.__relaymeshRedisListeners = new Map();
}
if (!globalRt.__relaymeshRedisSubscribedChannels) {
  globalRt.__relaymeshRedisSubscribedChannels = new Set();
}

export function roomChannel(workspaceId: string, roomId: string): string {
  return `room:${workspaceId}:${roomId}`;
}

export function whisperChannel(roomId: string, userId: string): string {
  return `whisper:${roomId}:${userId}`;
}

function getPresenceList(roomId: string): PresenceUser[] {
  const map = globalRt.__relaymeshPresence!.get(roomId);
  if (!map) return [];
  const cutoff = Date.now() - 45_000;
  for (const [uid, entry] of map.entries()) {
    if (Date.parse(entry.lastSeenAt) < cutoff) map.delete(uid);
  }
  return Array.from(map.values());
}

function upsertPresenceInMap(roomId: string, user: PresenceUser): void {
  let map = globalRt.__relaymeshPresence!.get(roomId);
  if (!map) {
    map = new Map();
    globalRt.__relaymeshPresence!.set(roomId, map);
  }
  map.set(user.userId, { ...user, lastSeenAt: new Date().toISOString() });
}

class MemoryRealtimeAdapter implements RealtimeAdapter {
  readonly driverName = "memory" as const;

  async publish(channel: string, event: RealtimeEvent): Promise<void> {
    globalRt.__relaymeshEmitter!.emit(channel, event);
  }

  subscribe(channel: string, listener: RealtimeListener): () => void {
    globalRt.__relaymeshEmitter!.on(channel, listener);
    return () => {
      globalRt.__relaymeshEmitter!.off(channel, listener);
    };
  }

  upsertPresence(roomId: string, user: PresenceUser): void {
    upsertPresenceInMap(roomId, user);
  }

  getPresence(roomId: string): PresenceUser[] {
    return getPresenceList(roomId);
  }
}

class RedisRealtimeAdapter implements RealtimeAdapter {
  readonly driverName = "redis" as const;
  private readonly redisUrl: string;

  constructor(redisUrl: string) {
    this.redisUrl = redisUrl;
  }

  private getPub(): Redis {
    if (!globalRt.__relaymeshRedisPub) {
      globalRt.__relaymeshRedisPub = new Redis(this.redisUrl, {
        maxRetriesPerRequest: 2,
        lazyConnect: false,
      });
    }
    return globalRt.__relaymeshRedisPub;
  }

  private getSub(): Redis {
    if (!globalRt.__relaymeshRedisSub) {
      const sub = new Redis(this.redisUrl, {
        maxRetriesPerRequest: 2,
        lazyConnect: false,
      });
      sub.on("message", (channel, raw) => {
        const listeners = globalRt.__relaymeshRedisListeners!.get(channel);
        if (!listeners) return;
        try {
          const event = JSON.parse(raw) as RealtimeEvent;
          for (const listener of listeners) listener(event);
        } catch {
          // Ignore malformed pubsub payloads
        }
      });
      globalRt.__relaymeshRedisSub = sub;
    }
    return globalRt.__relaymeshRedisSub;
  }

  async publish(channel: string, event: RealtimeEvent): Promise<void> {
    globalRt.__relaymeshEmitter!.emit(channel, event);
    try {
      await this.getPub().publish(channel, JSON.stringify(event));
    } catch (err) {
      console.warn("[Realtime Redis publish warning]", err instanceof Error ? err.message : err);
    }
  }

  subscribe(channel: string, listener: RealtimeListener): () => void {
    let set = globalRt.__relaymeshRedisListeners!.get(channel);
    if (!set) {
      set = new Set();
      globalRt.__relaymeshRedisListeners!.set(channel, set);
    }
    set.add(listener);

    if (!globalRt.__relaymeshRedisSubscribedChannels!.has(channel)) {
      globalRt.__relaymeshRedisSubscribedChannels!.add(channel);
      void this.getSub().subscribe(channel).catch(() => {});
    }

    return () => {
      const existing = globalRt.__relaymeshRedisListeners!.get(channel);
      if (existing) {
        existing.delete(listener);
        if (existing.size === 0) {
          globalRt.__relaymeshRedisListeners!.delete(channel);
          globalRt.__relaymeshRedisSubscribedChannels!.delete(channel);
          void this.getSub().unsubscribe(channel).catch(() => {});
        }
      }
    };
  }

  upsertPresence(roomId: string, user: PresenceUser): void {
    upsertPresenceInMap(roomId, user);
  }

  getPresence(roomId: string): PresenceUser[] {
    return getPresenceList(roomId);
  }
}

class SupabaseRealtimeAdapter implements RealtimeAdapter {
  readonly driverName = "supabase" as const;
  private readonly url: string;
  private readonly apiKey: string;

  constructor(url: string, apiKey: string) {
    this.url = url.replace(/\/$/, "");
    this.apiKey = apiKey;
  }

  async publish(channel: string, event: RealtimeEvent): Promise<void> {
    // Always mirror in-process for local SSE tails & tests
    globalRt.__relaymeshEmitter!.emit(channel, event);
    try {
      // Supabase Realtime REST Broadcast API works cleanly on serverless runtimes
      await fetch(`${this.url}/realtime/v1/api/broadcast`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          apikey: this.apiKey,
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          messages: [
            {
              topic: channel,
              event: event.type,
              payload: event,
            },
          ],
        }),
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // Non-fatal: Postgres persistence + SSE catch-up ensures zero dropped tokens
    }
  }

  subscribe(channel: string, listener: RealtimeListener): () => void {
    globalRt.__relaymeshEmitter!.on(channel, listener);
    return () => {
      globalRt.__relaymeshEmitter!.off(channel, listener);
    };
  }

  upsertPresence(roomId: string, user: PresenceUser): void {
    upsertPresenceInMap(roomId, user);
  }

  getPresence(roomId: string): PresenceUser[] {
    return getPresenceList(roomId);
  }
}

let cachedAdapter: RealtimeAdapter | null = null;

export function getRealtimeAdapter(): RealtimeAdapter {
  if (cachedAdapter) return cachedAdapter;
  const env = getEnv();

  if (
    env.REALTIME_DRIVER === "supabase" &&
    env.NEXT_PUBLIC_SUPABASE_URL &&
    (env.SUPABASE_SERVICE_ROLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  ) {
    cachedAdapter = new SupabaseRealtimeAdapter(
      env.NEXT_PUBLIC_SUPABASE_URL,
      env.SUPABASE_SERVICE_ROLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
    return cachedAdapter;
  }

  if (env.REALTIME_DRIVER === "redis" && env.REDIS_URL) {
    cachedAdapter = new RedisRealtimeAdapter(env.REDIS_URL);
    return cachedAdapter;
  }

  cachedAdapter = new MemoryRealtimeAdapter();
  return cachedAdapter;
}

export async function broadcastEvent(
  workspaceId: string,
  roomId: string,
  event: RealtimeEvent,
  options?: { whisperOwnerId?: string | null },
): Promise<void> {
  const adapter = getRealtimeAdapter();
  if (options?.whisperOwnerId) {
    await adapter.publish(whisperChannel(roomId, options.whisperOwnerId), event);
    return;
  }
  await adapter.publish(roomChannel(workspaceId, roomId), event);
}
