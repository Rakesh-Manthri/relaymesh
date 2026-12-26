import { sql } from "drizzle-orm";
import { CreateBranchSchema, RoomParamsSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { roomMembers, rooms, streamLocks } from "@/db/schema";
import { requireRoomAccess, requireUser, requireWorkspaceMember } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";

export async function POST(req: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const user = await requireUser(req);
    const { roomId } = RoomParamsSchema.parse(await context.params);
    const { room: source } = await requireRoomAccess(user.id, roomId, "branch:use");
    const { workspaceId } = source;
    await requireWorkspaceMember(user.id, workspaceId, "room:create");
    const { messageId, name } = CreateBranchSchema.parse(await parseJsonBody(req));

    const room = await getDb().transaction(async (tx) => {
      const [branch] = await tx.insert(rooms).values({
        workspaceId, createdBy: user.id, name, slug: `branch-${crypto.randomUUID()}`,
        description: `Branched from ${source.name}`,
        isPrivate: source.isPrivate, dailyTokenLimit: source.dailyTokenLimit,
      }).returning();
      const id = branch!.id;
      await tx.insert(roomMembers).values({ roomId: id, userId: user.id, role: "admin" });
      await tx.insert(streamLocks).values({ roomId: id, status: "idle", queue: [] });

      // Snapshot public conversation only. Keep timestamp precision in Postgres,
      // remap replies, and leave live tools, votes and approvals in their channel.
      const copied = await tx.execute(sql`
        WITH boundary AS (
          SELECT created_at, id, arena_session_id FROM messages
          WHERE id = ${messageId} AND workspace_id = ${workspaceId} AND room_id = ${roomId}
            AND NOT is_whisper AND status = 'complete' AND role IN ('user','assistant')
            AND (metadata->>'hitlPending') IS DISTINCT FROM 'true'
        ), history AS MATERIALIZED (
          SELECT m.*, gen_random_uuid() AS new_id
          FROM messages m, boundary b
          WHERE m.workspace_id = ${workspaceId} AND m.room_id = ${roomId}
            AND NOT m.is_whisper AND m.status = 'complete' AND m.role IN ('user','assistant')
            AND (m.metadata->>'hitlPending') IS DISTINCT FROM 'true'
            AND (b.arena_session_id IS NULL OR m.arena_session_id IS DISTINCT FROM b.arena_session_id OR m.id = b.id)
            AND (m.created_at, m.id) <= (b.created_at, b.id)
        )
        INSERT INTO messages (id, workspace_id, room_id, parent_message_id, author_user_id,
          role, model_id, provider_id, persona_slug, content, citations, created_at, metadata)
        SELECT h.new_id, h.workspace_id, ${id}, parent.new_id, h.author_user_id,
          h.role, h.model_id, h.provider_id, h.persona_slug, h.content, h.citations, h.created_at,
          jsonb_strip_nulls(jsonb_build_object('replyToId', reply.new_id,
            'branchedFromRoomId', h.room_id, 'branchedFromMessageId', h.id))
        FROM history h
        LEFT JOIN history parent ON parent.id = h.parent_message_id
        LEFT JOIN history reply ON reply.id::text = h.metadata->>'replyToId'
        ORDER BY h.created_at, h.id
      `);
      if (!copied.rowCount) throw new HttpError(404, "Choose a completed public message in this chat.", "NOT_FOUND");
      return branch!;
    });

    await logAuditEvent({
      workspaceId, roomId: room.id, actorUserId: user.id, action: "room.branched",
      targetType: "room", targetId: room.id, metadata: { sourceRoomId: roomId, messageId },
    });
    return jsonOk({ room }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
