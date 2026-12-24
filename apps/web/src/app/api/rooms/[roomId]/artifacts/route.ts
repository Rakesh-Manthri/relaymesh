import { and, desc, eq } from "drizzle-orm";
import { CreateArtifactVersionSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { artifacts } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError, jsonOk, parseJsonBody } from "@/lib/http";
import { broadcastEvent } from "@/lib/realtime";

export async function GET(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "room:view");
    const db = getDb();

    const rows = await db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.workspaceId, room.workspaceId), eq(artifacts.roomId, room.id)))
      .orderBy(desc(artifacts.createdAt));

    return jsonOk({ artifacts: rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "artifact:create");
    const raw = await parseJsonBody<Record<string, unknown>>(req);
    const body = CreateArtifactVersionSchema.parse({ ...raw, roomId });
    const db = getDb();

    let nextVersion = 1;
    if (body.parentArtifactId) {
      const [parent] = await db
        .select({ version: artifacts.version })
        .from(artifacts)
        .where(and(eq(artifacts.id, body.parentArtifactId), eq(artifacts.roomId, room.id)))
        .limit(1);
      if (parent) nextVersion = parent.version + 1;
    }

    const [created] = await db
      .insert(artifacts)
      .values({
        workspaceId: room.workspaceId,
        roomId: room.id,
        title: body.title.trim(),
        kind: body.kind,
        language: body.language,
        content: body.content,
        version: nextVersion,
        parentArtifactId: body.parentArtifactId ?? null,
        createdBy: user.id,
      })
      .returning();

    await broadcastEvent(room.workspaceId, room.id, {
      type: "artifact:updated",
      roomId: room.id,
      workspaceId: room.workspaceId,
      payload: created!,
    });

    return jsonOk({ artifact: created }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
