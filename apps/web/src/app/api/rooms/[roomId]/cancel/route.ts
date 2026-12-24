import { canCancelStream } from "@relaymesh/shared";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { streamLocks } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError, HttpError, jsonOk } from "@/lib/http";
import { requestStreamCancel } from "@/lib/stream-lock";

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room, role } = await requireRoomAccess(user.id, roomId, "room:view");
    const db = getDb();

    const [lock] = await db
      .select()
      .from(streamLocks)
      .where(eq(streamLocks.roomId, room.id))
      .limit(1);

    if (!lock || !lock.messageId || lock.status === "idle") {
      return jsonOk({ ok: true, cancelled: false, reason: "No active stream" });
    }

    if (!canCancelStream(role, user.id, lock.invokerUserId ?? "")) {
      throw new HttpError(403, "Only the invoker or an Admin can stop this generation.", "FORBIDDEN");
    }

    const res = await requestStreamCancel(room.workspaceId, room.id);
    return jsonOk({ ok: true, cancelled: true, messageId: res.messageId });
  } catch (err) {
    return handleApiError(err);
  }
}
