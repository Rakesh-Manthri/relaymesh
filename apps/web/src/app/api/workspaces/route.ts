import { projectInstructions } from "@/db/project";
import { eq } from "drizzle-orm";
import { CreateWorkspaceSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import {
  roomMembers,
  rooms,
  streamLocks,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, jsonOk, parseJsonBody, slugify } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const user = await requireUser(req);
    const db = getDb();
    const rows = await db
      .select({
        id: workspaces.id,
        name: workspaces.name,
        slug: workspaces.slug,
        description: workspaces.description,
        instructions: projectInstructions,
        defaultModel: workspaces.defaultModel,
        summaryModel: workspaces.summaryModel,
        allowedModels: workspaces.allowedModels,
        dailyTokenLimit: workspaces.dailyTokenLimit,
        dailyRequestLimit: workspaces.dailyRequestLimit,
        cooldownSeconds: workspaces.cooldownSeconds,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(eq(workspaceMembers.userId, user.id));

    return jsonOk({ workspaces: rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    const body = CreateWorkspaceSchema.parse(await parseJsonBody(req));
    const db = getDb();
    const slug = `${slugify(body.name)}-${Date.now().toString(36).slice(-4)}`;

    const [ws] = await db
      .insert(workspaces)
      .values({
        name: body.name.trim(),
        slug,
        description: body.description?.trim() ?? "",
        createdBy: user.id,
      })
      .returning();

    await db.insert(workspaceMembers).values({
      workspaceId: ws!.id,
      userId: user.id,
      role: "owner",
    });

    const [general] = await db
      .insert(rooms)
      .values({
        workspaceId: ws!.id,
        name: "general",
        slug: "general",
        description: "Default room for multiplayer AI chat.",
        isPrivate: false,
        createdBy: user.id,
      })
      .returning();

    await db.insert(roomMembers).values({
      roomId: general!.id,
      userId: user.id,
      role: "owner",
    });
    await db.insert(streamLocks).values({ roomId: general!.id, status: "idle", queue: [] });

    await logAuditEvent({
      workspaceId: ws!.id,
      roomId: general!.id,
      actorUserId: user.id,
      action: "workspace.created",
      targetType: "workspace",
      targetId: ws!.id,
    });

    return jsonOk({ workspace: ws, defaultRoom: general }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
