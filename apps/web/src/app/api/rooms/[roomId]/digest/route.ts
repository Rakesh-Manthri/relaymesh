import { getDb } from "@/db";
import { threadDigests } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, jsonOk } from "@/lib/http";
import { generateRoomDigest } from "@/lib/summarizer";

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "room:view");
    const db = getDb();

    const digest = await generateRoomDigest(room.workspaceId, room.id, room.name);
    const [saved] = await db
      .insert(threadDigests)
      .values({
        workspaceId: room.workspaceId,
        roomId: room.id,
        title: digest.title,
        decisions: digest.decisions,
        openQuestions: digest.openQuestions,
        actionItems: digest.actionItems,
        markdownExport: digest.markdownExport,
        createdBy: user.id,
      })
      .returning();

    await logAuditEvent({
      workspaceId: room.workspaceId,
      roomId: room.id,
      actorUserId: user.id,
      action: "digest.generated",
      targetType: "thread_digest",
      targetId: saved!.id,
    });

    return jsonOk({ ok: true, digest: saved }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
