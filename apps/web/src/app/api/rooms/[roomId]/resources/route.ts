import { and, desc, eq, or } from "drizzle-orm";
import { CreateResourceNoteSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { resources } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk } from "@/lib/http";
import { deleteRoomResource, ingestRoomResource } from "@/lib/rag";
import { broadcastEvent } from "@/lib/realtime";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB serverless body limit safety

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
      .select({
        id: resources.id,
        title: resources.title,
        filename: resources.filename,
        mimeType: resources.mimeType,
        sizeBytes: resources.sizeBytes,
        visibility: resources.visibility,
        chunkCount: resources.chunkCount,
        status: resources.status,
        createdAt: resources.createdAt,
      })
      .from(resources)
      .where(
        and(
          eq(resources.workspaceId, room.workspaceId),
          eq(resources.roomId, room.id),
          or(eq(resources.visibility, "room"), eq(resources.uploadedBy, user.id)),
        ),
      )
      .orderBy(desc(resources.createdAt));

    return jsonOk({ resources: rows });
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
    const { room } = await requireRoomAccess(user.id, roomId, "rag:upload");

    const contentType = req.headers.get("content-type") ?? "";
    let title = "";
    let filename = "";
    let mimeType = "text/plain";
    let buffer: Buffer;
    let visibility: "room" | "private" = "room";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw new HttpError(400, "Missing file upload field.", "MISSING_FILE");
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        throw new HttpError(413, "File exceeds 4 MB upload limit.", "FILE_TOO_LARGE");
      }
      filename = file.name || "document.txt";
      mimeType = file.type || "text/plain";
      title = String(form.get("title") || filename).trim();
      visibility = form.get("visibility") === "private" ? "private" : "room";
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      const raw = (await req.json()) as Record<string, unknown>;
      const parsed = CreateResourceNoteSchema.parse({ ...raw, roomId });
      title = parsed.title;
      filename = parsed.filename ?? `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
      mimeType = "text/markdown";
      visibility = parsed.visibility;
      buffer = Buffer.from(parsed.content, "utf8");
    }

    const resource = await ingestRoomResource({
      workspaceId: room.workspaceId,
      roomId: room.id,
      uploadedBy: user.id,
      title,
      filename,
      mimeType,
      buffer,
      visibility,
    });

    await logAuditEvent({
      workspaceId: room.workspaceId,
      roomId: room.id,
      actorUserId: user.id,
      action: "rag.resource_uploaded",
      targetType: "resource",
      targetId: resource.id,
      metadata: { filename: resource.filename, chunkCount: resource.chunkCount, visibility },
    });

    await broadcastEvent(room.workspaceId, room.id, {
      type: "resource:indexed",
      roomId: room.id,
      workspaceId: room.workspaceId,
      payload: {
        id: resource.id,
        title: resource.title,
        filename: resource.filename,
        chunkCount: resource.chunkCount,
        status: resource.status,
      },
    });

    return jsonOk({ resource }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "rag:delete");

    const url = new URL(req.url);
    const resourceId = url.searchParams.get("resourceId");
    if (!resourceId) throw new HttpError(400, "resourceId is required", "MISSING_ID");

    const ok = await deleteRoomResource(room.workspaceId, room.id, resourceId);
    if (!ok) throw new HttpError(404, "Resource not found in this room", "NOT_FOUND");

    await logAuditEvent({
      workspaceId: room.workspaceId,
      roomId: room.id,
      actorUserId: user.id,
      action: "rag.resource_deleted",
      targetType: "resource",
      targetId: resourceId,
    });

    return jsonOk({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
