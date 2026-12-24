import { and, eq } from "drizzle-orm";
import { ShareWhisperSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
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
    const { room } = await requireRoomAccess(user.id, roomId, "message:send");
    const body = ShareWhisperSchema.parse(await parseJsonBody(req));
    const db = getDb();

    const [whisper] = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, body.messageId),
          eq(messages.roomId, room.id),
          eq(messages.isWhisper, true),
          eq(messages.whisperOwnerId, user.id),
        ),
      )
      .limit(1);

    if (!whisper) {
      throw new HttpError(404, "Whisper message not found or owned by another member.", "NOT_FOUND");
    }

    const [shared] = await db
      .insert(messages)
      .values({
        workspaceId: room.workspaceId,
        roomId: room.id,
        authorUserId: whisper.role === "user" ? user.id : null,
        role: whisper.role,
        modelId: whisper.modelId,
        providerId: whisper.providerId,
        personaSlug: whisper.personaSlug,
        content: whisper.content,
        isWhisper: false,
        whisperOwnerId: null,
        sharedFromWhisperId: whisper.id,
        status: "complete",
        citations: whisper.citations,
        tokenCount: whisper.tokenCount,
        metadata: { sharedBy: user.handle },
      })
      .returning();

    const payload = {
      ...shared!,
      authorName: user.displayName,
      authorHandle: user.handle,
      authorColor: user.avatarColor,
      reactions: [],
    };

    await broadcastEvent(room.workspaceId, room.id, {
      type: "message:created",
      roomId: room.id,
      workspaceId: room.workspaceId,
      payload,
    });

    return jsonOk({ ok: true, message: payload }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
