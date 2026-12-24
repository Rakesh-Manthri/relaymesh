import { and, eq } from "drizzle-orm";
import { UpdateMemberRoleSchema, type Role } from "@relaymesh/shared";
import { getDb } from "@/db";
import { users, workspaceMembers } from "@/db/schema";
import { requireUser, requireWorkspaceMember } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    await requireWorkspaceMember(user.id, workspaceId, "room:view");
    const db = getDb();

    const members = await db
      .select({
        userId: users.id,
        displayName: users.displayName,
        handle: users.handle,
        avatarColor: users.avatarColor,
        role: workspaceMembers.role,
        dailyTokenLimit: workspaceMembers.dailyTokenLimit,
        joinedAt: workspaceMembers.joinedAt,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(workspaceMembers.userId, users.id))
      .where(eq(workspaceMembers.workspaceId, workspaceId));

    return jsonOk({ members });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const actor = await requireUser(req);
    const { workspaceId } = await context.params;
    const { role: actorRole } = await requireWorkspaceMember(actor.id, workspaceId, "member:manage");

    const raw = await parseJsonBody<Record<string, unknown>>(req);
    const body = UpdateMemberRoleSchema.parse({ ...raw, workspaceId });

    if (body.role === "owner" && actorRole !== "owner") {
      throw new HttpError(403, "Only an Owner can assign the Owner role.", "OWNER_REQUIRED");
    }

    const db = getDb();
    const [target] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, body.userId),
        ),
      )
      .limit(1);

    if (!target) throw new HttpError(404, "Member not found.", "MEMBER_NOT_FOUND");
    if ((target.role as Role) === "owner" && actorRole !== "owner") {
      throw new HttpError(403, "Cannot modify an Owner account.", "OWNER_PROTECTED");
    }

    const [updated] = await db
      .update(workspaceMembers)
      .set({
        role: body.role,
        dailyTokenLimit: body.dailyTokenLimit ?? target.dailyTokenLimit,
      })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, body.userId),
        ),
      )
      .returning();

    await logAuditEvent({
      workspaceId,
      actorUserId: actor.id,
      action: "member.role_updated",
      targetType: "user",
      targetId: body.userId,
      metadata: { previousRole: target.role, newRole: body.role },
    });

    return jsonOk({ member: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const actor = await requireUser(req);
    const { workspaceId } = await context.params;
    const { role: actorRole } = await requireWorkspaceMember(actor.id, workspaceId, "member:manage");

    const url = new URL(req.url);
    const userId = url.searchParams.get("userId");
    if (!userId) throw new HttpError(400, "userId is required", "MISSING_USER_ID");

    const db = getDb();
    const [target] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .limit(1);

    if (!target) throw new HttpError(404, "Member not found", "MEMBER_NOT_FOUND");
    if (target.role === "owner" && actorRole !== "owner") {
      throw new HttpError(403, "Cannot remove workspace owner", "OWNER_PROTECTED");
    }

    await db
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );

    await logAuditEvent({
      workspaceId,
      actorUserId: actor.id,
      action: "member.removed",
      targetType: "user",
      targetId: userId,
    });

    return jsonOk({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
