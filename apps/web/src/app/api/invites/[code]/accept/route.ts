import { and, eq, isNull, sql } from "drizzle-orm";
import { hashToken } from "@relaymesh/shared";
import { getDb } from "@/db";
import { invites, roomMembers, workspaceMembers } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk } from "@/lib/http";

export async function POST(
  req: Request,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const user = await requireUser(req);
    const { code } = await context.params;
    const codeHash = hashToken(code.trim());
    const db = getDb();

    const [invite] = await db
      .select()
      .from(invites)
      .where(eq(invites.codeHash, codeHash))
      .limit(1);

    if (!invite) throw new HttpError(404, "Invite link is invalid.", "INVITE_NOT_FOUND");
    if (invite.revokedAt) throw new HttpError(410, "Invite link has been revoked.", "INVITE_REVOKED");
    if (invite.expiresAt.getTime() < Date.now()) {
      throw new HttpError(410, "Invite link has expired.", "INVITE_EXPIRED");
    }
    if (invite.usesCount >= invite.maxUses) {
      throw new HttpError(410, "Invite link has reached its maximum uses.", "INVITE_EXHAUSTED");
    }

    const updated = await db
      .update(invites)
      .set({ usesCount: sql`${invites.usesCount} + 1` })
      .where(
        and(
          eq(invites.id, invite.id),
          isNull(invites.revokedAt),
          sql`${invites.usesCount} < ${invites.maxUses}`,
        ),
      )
      .returning({ id: invites.id });

    if (updated.length === 0) {
      throw new HttpError(410, "Invite link is no longer usable.", "INVITE_EXHAUSTED");
    }

    await db
      .insert(workspaceMembers)
      .values({
        workspaceId: invite.workspaceId,
        userId: user.id,
        role: invite.role,
      })
      .onConflictDoNothing();

    if (invite.roomId) {
      await db
        .insert(roomMembers)
        .values({
          roomId: invite.roomId,
          userId: user.id,
          role: invite.role,
        })
        .onConflictDoNothing();
    }

    await logAuditEvent({
      workspaceId: invite.workspaceId,
      roomId: invite.roomId,
      actorUserId: user.id,
      action: "invite.accepted",
      targetType: "invite",
      targetId: invite.id,
      metadata: { assignedRole: invite.role },
    });

    return jsonOk({
      ok: true,
      userId: user.id,
      workspaceId: invite.workspaceId,
      roomId: invite.roomId,
      role: invite.role,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
