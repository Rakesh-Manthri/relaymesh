import { and, eq } from "drizzle-orm";
import { ReactionSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { messageReactions, messages } from "@/db/schema";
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
    const body = ReactionSchema.parse(await parseJsonBody(req));
    const db = getDb();

    const [msg] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.id, body.messageId), eq(messages.roomId, room.id), eq(messages.isWhisper, false)))
      .limit(1);
    if (!msg) throw new HttpError(404, "Message not found", "NOT_FOUND");

    const existing = await db
      .select()
      .from(messageReactions)
      .where(
        and(
          eq(messageReactions.messageId, body.messageId),
          eq(messageReactions.userId, user.id),
          eq(messageReactions.emoji, body.emoji),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      await db
        .delete(messageReactions)
        .where(
          and(
            eq(messageReactions.messageId, body.messageId),
            eq(messageReactions.userId, user.id),
            eq(messageReactions.emoji, body.emoji),
          ),
        );
    } else {
      await db.insert(messageReactions).values({
        messageId: body.messageId,
        userId: user.id,
        emoji: body.emoji,
      });
    }

    const rows = await db
      .select()
      .from(messageReactions)
      .where(eq(messageReactions.messageId, body.messageId));

    const grouped = new Map<string, string[]>();
    for (const r of rows) {
      const list = grouped.get(r.emoji) ?? [];
      list.push(r.userId);
      grouped.set(r.emoji, list);
    }

    const reactions = Array.from(grouped.entries()).map(([emoji, userIds]) => ({
      emoji,
      count: userIds.length,
      userIds,
    }));

    await broadcastEvent(room.workspaceId, room.id, {
      type: "reaction:updated",
      roomId: room.id,
      workspaceId: room.workspaceId,
      payload: { messageId: body.messageId, reactions },
    });

    return jsonOk({ ok: true, messageId: body.messageId, reactions });
  } catch (err) {
    return handleApiError(err);
  }
}
