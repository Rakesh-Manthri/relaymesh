import { z } from "zod";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError, jsonOk, parseJsonBody } from "@/lib/http";
import { broadcastEvent, getRealtimeAdapter } from "@/lib/realtime";

const PresenceSchema = z.object({
  typing: z.boolean().optional().default(false),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room, role } = await requireRoomAccess(user.id, roomId, "room:view");
    const body = PresenceSchema.parse(await parseJsonBody(req));

    const rt = getRealtimeAdapter();
    rt.upsertPresence(room.id, {
      userId: user.id,
      displayName: user.displayName,
      handle: user.handle,
      avatarColor: user.avatarColor,
      role,
      typing: body.typing,
      lastSeenAt: new Date().toISOString(),
    });

    const users = rt.getPresence(room.id);
    await broadcastEvent(room.workspaceId, room.id, {
      type: "presence:sync",
      roomId: room.id,
      workspaceId: room.workspaceId,
      payload: { users },
    });

    return jsonOk({ ok: true, users });
  } catch (err) {
    return handleApiError(err);
  }
}
