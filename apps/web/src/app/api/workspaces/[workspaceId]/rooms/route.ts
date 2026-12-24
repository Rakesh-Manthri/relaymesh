import { eq } from "drizzle-orm";
import { CreateRoomSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { roomMembers, rooms, streamLocks } from "@/db/schema";
import { requireUser, requireWorkspaceMember } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, jsonOk, parseJsonBody, slugify } from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    const { role } = await requireWorkspaceMember(user.id, workspaceId, "room:view");
    const db = getDb();

    const wsRooms = await db.select().from(rooms).where(eq(rooms.workspaceId, workspaceId));
    const memberships = await db.select().from(roomMembers).where(eq(roomMembers.userId, user.id));
    const memberRoomIds = new Set(memberships.map((m) => m.roomId));

    const visible = wsRooms.filter(
      (r) => !r.isPrivate || memberRoomIds.has(r.id) || role === "owner" || role === "admin",
    );

    return jsonOk({ rooms: visible });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    await requireWorkspaceMember(user.id, workspaceId, "room:create");

    const raw = await parseJsonBody<Record<string, unknown>>(req);
    const body = CreateRoomSchema.parse({ ...raw, workspaceId });
    const db = getDb();

    const baseSlug = slugify(body.name);
    const slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

    const [room] = await db
      .insert(rooms)
      .values({
        workspaceId,
        name: body.name.trim(),
        slug,
        description: body.description?.trim() ?? "",
        isPrivate: body.isPrivate ?? false,
        dailyTokenLimit: body.dailyTokenLimit ?? 100_000,
        createdBy: user.id,
      })
      .returning();

    await db.insert(roomMembers).values({
      roomId: room!.id,
      userId: user.id,
      role: "admin",
    });
    await db.insert(streamLocks).values({ roomId: room!.id, status: "idle", queue: [] });

    await logAuditEvent({
      workspaceId,
      roomId: room!.id,
      actorUserId: user.id,
      action: "room.created",
      targetType: "room",
      targetId: room!.id,
      metadata: { name: room!.name, isPrivate: room!.isPrivate },
    });

    return jsonOk({ room }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
