import { CreateResourceNoteSchema, ResourceTitleSchema, RenameResourceSchema, RoomParamsSchema } from "@relaymesh/shared";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";
import { deleteRoomResource, ingestRoomResource, listResources, readResource, renameResource } from "@/lib/rag";
import { z } from "zod";
import { broadcastEvent } from "@/lib/realtime";

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB serverless body limit safety

export async function GET(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = RoomParamsSchema.parse(await context.params);
    const { room } = await requireRoomAccess(user.id, roomId, "room:view");
    const download = new URL(req.url).searchParams.get("download");
    if (download) {
      const id = z.string().uuid().parse(download);
      const file = await readResource(room.workspaceId, room.id, id, user.id);
      const preview = new URL(req.url).searchParams.has("preview") && file.image;
      return new Response(new Uint8Array(file.bytes), { headers: {
        "content-type": preview || "application/octet-stream",
        "content-disposition": preview ? "inline" : `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      } });
    }
    return jsonOk({ resources: await listResources(room.workspaceId, room.id, user.id) });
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
    const { roomId } = RoomParamsSchema.parse(await context.params);
    const { room } = await requireRoomAccess(user.id, roomId, "rag:upload");

    const contentType = req.headers.get("content-type") ?? "";
    let title = "";
    let filename = "";
    let mimeType = "text/plain";
    let buffer: Buffer;
    let visibility: "room" | "private" | "project" = "room";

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
      mimeType = file.type || "application/octet-stream";
      title = ResourceTitleSchema.parse(form.get("title") ?? filename);
      visibility = z.enum(["room", "private", "project"]).parse(form.get("visibility") ?? "room");
      buffer = Buffer.from(await file.arrayBuffer());
    } else {
      const raw = await parseJsonBody<Record<string, unknown>>(req);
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
      metadata: { chunkCount: resource.chunkCount, visibility },
    });

    if (visibility !== "private") await broadcastEvent(room.workspaceId, room.id, {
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
    const { roomId } = RoomParamsSchema.parse(await context.params);
    const { room, workspaceRole } = await requireRoomAccess(user.id, roomId, "room:view");
    const onlyPrivate = workspaceRole !== "admin" && workspaceRole !== "owner";

    const url = new URL(req.url);
    const resourceId = url.searchParams.get("resourceId");
    if (!resourceId) throw new HttpError(400, "resourceId is required", "MISSING_ID");

    const ok = await deleteRoomResource(room.workspaceId, room.id, z.string().uuid().parse(resourceId), user.id, onlyPrivate);
    if (!ok && onlyPrivate) throw new HttpError(403, "You can only delete your private files.", "FORBIDDEN");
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

export async function PATCH(req: Request, context: { params: Promise<{ roomId: string }> }) {
  try {
    const user = await requireUser(req);
    const { roomId } = RoomParamsSchema.parse(await context.params);
    const { room, workspaceRole } = await requireRoomAccess(user.id, roomId, "rag:upload");
    const { id, title } = RenameResourceSchema.parse(await parseJsonBody(req));
    const resource = await renameResource(room.workspaceId, room.id, id, title, user.id,
      workspaceRole === "admin" || workspaceRole === "owner");
    await logAuditEvent({
      workspaceId: room.workspaceId, roomId: room.id, actorUserId: user.id,
      action: "rag.resource_renamed", targetType: "resource", targetId: id,
    });
    if (resource.visibility !== "private") await broadcastEvent(room.workspaceId, room.id, {
      type: "resource:indexed", roomId: room.id, workspaceId: room.workspaceId, payload: { id },
    });
    return jsonOk({ resource });
  } catch (err) {
    return handleApiError(err);
  }
}
