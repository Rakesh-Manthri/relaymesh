import { and, eq } from "drizzle-orm";
import { broadcastEvent } from "@/lib/realtime";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError, HttpError, jsonOk } from "@/lib/http";

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string; messageId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId, messageId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "message:pin");
    const db = getDb();

    const [msg] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.id, messageId), eq(messages.roomId, room.id), eq(messages.isWhisper, false)))
      .limit(1);
    if (!msg) throw new HttpError(404, "Message not found", "NOT_FOUND");

    const [updated] = await db
      .update(messages)
      .set({ isPinned: !msg.isPinned })
      .where(eq(messages.id, messageId))
      .returning({ id: messages.id, isPinned: messages.isPinned });

    await broadcastEvent(room.workspaceId, room.id, {
      type: "message:pinned", workspaceId: room.workspaceId, roomId: room.id, payload: updated!,
    });
    return jsonOk({ ok: true, message: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
