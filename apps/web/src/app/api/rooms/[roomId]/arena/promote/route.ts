import { and, eq } from "drizzle-orm";
import { ArenaPromoteSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { arenaSessions, messages } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";
import { broadcastEvent } from "@/lib/realtime";

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "message:send");
    const body = ArenaPromoteSchema.parse(await parseJsonBody(req));
    const db = getDb();

    const [arena] = await db
      .select()
      .from(arenaSessions)
      .where(and(eq(arenaSessions.id, body.arenaSessionId), eq(arenaSessions.roomId, room.id)))
      .limit(1);

    if (!arena) throw new HttpError(404, "Arena session not found", "NOT_FOUND");
    if (!arena.candidateMessageIds.includes(body.messageId)) {
      throw new HttpError(400, "Candidate message not found in Arena session", "INVALID_CANDIDATE");
    }

    await db
      .update(arenaSessions)
      .set({ promotedMessageId: body.messageId })
      .where(eq(arenaSessions.id, arena.id));

    await db
      .update(messages)
      .set({ isPinned: true })
      .where(eq(messages.id, body.messageId));

    await logAuditEvent({
      workspaceId: room.workspaceId,
      roomId: room.id,
      actorUserId: user.id,
      action: "arena.winner_promoted",
      targetType: "arena_session",
      targetId: arena.id,
      metadata: { promotedMessageId: body.messageId },
    });

    await broadcastEvent(room.workspaceId, room.id, {
      type: "arena:updated",
      roomId: room.id,
      workspaceId: room.workspaceId,
      payload: {
        arenaSessionId: arena.id,
        votes: arena.votes ?? {},
        promotedMessageId: body.messageId,
      },
    });

    return jsonOk({ ok: true, promotedMessageId: body.messageId });
  } catch (err) {
    return handleApiError(err);
  }
}
