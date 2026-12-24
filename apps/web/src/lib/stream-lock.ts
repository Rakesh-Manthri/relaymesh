import { eq, sql } from "drizzle-orm";
import type { StreamQueueItem } from "@relaymesh/shared";
import { getDb, getPool } from "@/db";
import { streamLocks } from "@/db/schema";
import { broadcastEvent } from "./realtime";

const LOCK_TTL_MS = 90_000;

export interface LockAcquireResult {
  acquired: boolean;
  queuePosition: number;
  activeMessageId: string | null;
  queue: StreamQueueItem[];
}

export async function acquireRoomStreamLock(input: {
  workspaceId: string;
  roomId: string;
  messageId: string;
  invokerUserId: string;
  invokerName: string;
  modelId: string;
  promptPreview: string;
}): Promise<LockAcquireResult> {
  const pool = getPool();
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + LOCK_TTL_MS);

  // Ensure row exists
  await pool.query(
    `INSERT INTO stream_locks (room_id, status, queue, cancel_requested)
     VALUES ($1, 'idle', '[]'::jsonb, false)
     ON CONFLICT (room_id) DO NOTHING`,
    [input.roomId],
  );

  // Atomic lock acquisition: succeeds only if idle or TTL expired
  const acquiredRes = await pool.query(
    `UPDATE stream_locks
     SET message_id = $2,
         invoker_user_id = $3,
         model_id = $4,
         status = 'streaming',
         cancel_requested = false,
         locked_until = $5,
         updated_at = now()
     WHERE room_id = $1
       AND (status = 'idle' OR locked_until IS NULL OR locked_until < now())
     RETURNING room_id, queue`,
    [input.roomId, input.messageId, input.invokerUserId, input.modelId, lockedUntil],
  );

  if (acquiredRes.rowCount && acquiredRes.rowCount > 0) {
    const queue = (acquiredRes.rows[0]?.queue ?? []) as StreamQueueItem[];
    await broadcastEvent(input.workspaceId, input.roomId, {
      type: "stream:lock",
      roomId: input.roomId,
      workspaceId: input.workspaceId,
      payload: {
        activeMessageId: input.messageId,
        invokerUserId: input.invokerUserId,
        modelId: input.modelId,
        status: "streaming",
        queue,
      },
    });
    return {
      acquired: true,
      queuePosition: 0,
      activeMessageId: input.messageId,
      queue,
    };
  }

  // Otherwise enqueue visibly into turn-taking queue
  const queueEntry: StreamQueueItem = {
    id: input.messageId,
    invokerUserId: input.invokerUserId,
    invokerName: input.invokerName,
    modelAlias: input.modelId,
    promptPreview: input.promptPreview.slice(0, 80),
    enqueuedAt: now.toISOString(),
  };

  const enqueueRes = await pool.query(
    `UPDATE stream_locks
     SET queue = COALESCE(queue, '[]'::jsonb) || $2::jsonb,
         updated_at = now()
     WHERE room_id = $1
     RETURNING message_id, invoker_user_id, model_id, status, queue`,
    [input.roomId, JSON.stringify([queueEntry])],
  );

  const row = enqueueRes.rows[0];
  const queue = (row?.queue ?? []) as StreamQueueItem[];
  await broadcastEvent(input.workspaceId, input.roomId, {
    type: "stream:lock",
    roomId: input.roomId,
    workspaceId: input.workspaceId,
    payload: {
      activeMessageId: row?.message_id ?? null,
      invokerUserId: row?.invoker_user_id ?? null,
      modelId: row?.model_id ?? null,
      status: row?.status ?? "streaming",
      queue,
    },
  });

  return {
    acquired: false,
    queuePosition: queue.length,
    activeMessageId: row?.message_id ?? null,
    queue,
  };
}

export async function waitForTurnLock(
  input: {
    workspaceId: string;
    roomId: string;
    messageId: string;
    invokerUserId: string;
    invokerName: string;
    modelId: string;
    promptPreview: string;
  },
  maxWaitMs = 25_000,
): Promise<boolean> {
  const start = Date.now();
  const initial = await acquireRoomStreamLock(input);
  if (initial.acquired) return true;

  const pool = getPool();
  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 150));
    const lockedUntil = new Date(Date.now() + LOCK_TTL_MS);
    const res = await pool.query(
      `UPDATE stream_locks
       SET message_id = $2,
           invoker_user_id = $3,
           model_id = $4,
           status = 'streaming',
           cancel_requested = false,
           locked_until = $5,
           queue = COALESCE(
             (SELECT jsonb_agg(elem) FROM jsonb_array_elements(queue) elem WHERE elem->>'id' <> $2),
             '[]'::jsonb
           ),
           updated_at = now()
       WHERE room_id = $1
         AND (status = 'idle' OR locked_until IS NULL OR locked_until < now())
       RETURNING queue`,
      [input.roomId, input.messageId, input.invokerUserId, input.modelId, lockedUntil],
    );
    if (res.rowCount && res.rowCount > 0) {
      await broadcastEvent(input.workspaceId, input.roomId, {
        type: "stream:lock",
        roomId: input.roomId,
        workspaceId: input.workspaceId,
        payload: {
          activeMessageId: input.messageId,
          invokerUserId: input.invokerUserId,
          modelId: input.modelId,
          status: "streaming",
          queue: (res.rows[0]?.queue ?? []) as StreamQueueItem[],
        },
      });
      return true;
    }
  }
  return false;
}

export async function releaseRoomStreamLock(
  workspaceId: string,
  roomId: string,
  messageId: string,
): Promise<void> {
  const db = getDb();
  const [updated] = await db
    .update(streamLocks)
    .set({
      messageId: null,
      invokerUserId: null,
      modelId: null,
      status: "idle",
      cancelRequested: false,
      lockedUntil: null,
      updatedAt: new Date(),
    })
    .where(sql`${streamLocks.roomId} = ${roomId} AND (${streamLocks.messageId} = ${messageId} OR ${streamLocks.status} = 'streaming')`)
    .returning();

  await broadcastEvent(workspaceId, roomId, {
    type: "stream:lock",
    roomId,
    workspaceId,
    payload: {
      activeMessageId: null,
      invokerUserId: null,
      modelId: null,
      status: "idle",
      queue: updated?.queue ?? [],
    },
  });
}

export async function isCancelRequested(roomId: string, messageId: string): Promise<boolean> {
  const db = getDb();
  const [lock] = await db
    .select({ cancelRequested: streamLocks.cancelRequested, messageId: streamLocks.messageId })
    .from(streamLocks)
    .where(eq(streamLocks.roomId, roomId))
    .limit(1);
  return Boolean(lock && lock.messageId === messageId && lock.cancelRequested);
}

export async function requestStreamCancel(
  workspaceId: string,
  roomId: string,
): Promise<{ messageId: string | null; invokerUserId: string | null }> {
  const db = getDb();
  const [lock] = await db
    .update(streamLocks)
    .set({ cancelRequested: true, updatedAt: new Date() })
    .where(eq(streamLocks.roomId, roomId))
    .returning();

  if (lock?.messageId) {
    await broadcastEvent(workspaceId, roomId, {
      type: "stream:lock",
      roomId,
      workspaceId,
      payload: {
        activeMessageId: lock.messageId,
        invokerUserId: lock.invokerUserId,
        modelId: lock.modelId,
        status: "cancelling",
        queue: lock.queue,
      },
    });
  }
  return {
    messageId: lock?.messageId ?? null,
    invokerUserId: lock?.invokerUserId ?? null,
  };
}
