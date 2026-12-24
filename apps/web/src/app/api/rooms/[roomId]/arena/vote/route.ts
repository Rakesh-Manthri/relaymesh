import { and, eq } from "drizzle-orm";
import { ArenaVoteSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { arenaSessions } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";
import { broadcastEvent } from "@/lib/realtime";

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "room:view");
    const body = ArenaVoteSchema.parse(await parseJsonBody(req));
    const db = getDb();

    const [arena] = await db
      .select()
      .from(arenaSessions)
      .where(and(eq(arenaSessions.id, body.arenaSessionId), eq(arenaSessions.roomId, room.id)))
      .limit(1);

    if (!arena) throw new HttpError(404, "Arena session not found", "NOT_FOUND");
    if (!arena.candidateMessageIds.includes(body.messageId)) {
      throw new HttpError(400, "Message is not part of this Arena comparison", "INVALID_CANDIDATE");
    }

    const votes: Record<string, string[]> = { ...(arena.votes ?? {}) };
    const current = new Set(votes[body.messageId] ?? []);
    if (current.has(user.id)) current.delete(user.id);
    else current.add(user.id);
    votes[body.messageId] = Array.from(current);

    await db.update(arenaSessions).set({ votes }).where(eq(arenaSessions.id, arena.id));

    await broadcastEvent(room.workspaceId, room.id, {
      type: "arena:updated",
      roomId: room.id,
      workspaceId: room.workspaceId,
      payload: {
        arenaSessionId: arena.id,
        votes,
        promotedMessageId: arena.promotedMessageId,
      },
    });

    return jsonOk({ ok: true, arenaSessionId: arena.id, votes });
  } catch (err) {
    return handleApiError(err);
  }
}
