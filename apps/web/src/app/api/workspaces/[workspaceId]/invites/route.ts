import { and, desc, eq } from "drizzle-orm";
import {
  CreateInviteSchema,
  encryptSecret,
  generateOpaqueToken,
  hashToken,
} from "@relaymesh/shared";
import { getDb } from "@/db";
import { invites, rooms } from "@/db/schema";
import { requireUser, requireWorkspaceMember } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { getEnv } from "@/lib/env";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    await requireWorkspaceMember(user.id, workspaceId, "invite:manage");
    const db = getDb();

    const rows = await db
      .select({
        id: invites.id,
        workspaceId: invites.workspaceId,
        roomId: invites.roomId,
        codePreview: invites.codePreview,
        role: invites.role,
        maxUses: invites.maxUses,
        usesCount: invites.usesCount,
        expiresAt: invites.expiresAt,
        revokedAt: invites.revokedAt,
        createdAt: invites.createdAt,
      })
      .from(invites)
      .where(eq(invites.workspaceId, workspaceId))
      .orderBy(desc(invites.createdAt));

    return jsonOk({ invites: rows });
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
    await requireWorkspaceMember(user.id, workspaceId, "invite:manage");
    const raw = await parseJsonBody<Record<string, unknown>>(req);
    const body = CreateInviteSchema.parse({ ...raw, workspaceId });

    const env = getEnv();
    const db = getDb();
    if (body.roomId) {
      const [room] = await db.select({ id: rooms.id }).from(rooms)
        .where(and(eq(rooms.id, body.roomId), eq(rooms.workspaceId, workspaceId)));
      if (!room) throw new HttpError(404, "Channel not found in this project.", "NOT_FOUND");
    }
    const rawCode = generateOpaqueToken(18);
    const codeHash = hashToken(rawCode);
    const codePreview = `${rawCode.slice(0, 6)}…${rawCode.slice(-4)}`;
    const expiresAt = new Date(Date.now() + body.expiresInHours * 60 * 60 * 1000);

    const [created] = await db
      .insert(invites)
      .values({
        workspaceId,
        roomId: body.roomId ?? null,
        codeHash,
        codePreview,
        tokenEncrypted: encryptSecret(rawCode, env.ENCRYPTION_KEY),
        role: body.role,
        maxUses: body.maxUses,
        usesCount: 0,
        expiresAt,
        createdBy: user.id,
      })
      .returning({
        id: invites.id,
        workspaceId: invites.workspaceId,
        roomId: invites.roomId,
        codePreview: invites.codePreview,
        role: invites.role,
        maxUses: invites.maxUses,
        usesCount: invites.usesCount,
        expiresAt: invites.expiresAt,
        createdAt: invites.createdAt,
      });

    await logAuditEvent({
      workspaceId,
      roomId: body.roomId ?? null,
      actorUserId: user.id,
      action: "invite.created",
      targetType: "invite",
      targetId: created!.id,
      metadata: { role: body.role, maxUses: body.maxUses, expiresInHours: body.expiresInHours },
    });

    const inviteUrl = `${env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "")}/invite/${rawCode}`;
    return jsonOk({ invite: created, code: rawCode, inviteUrl }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    await requireWorkspaceMember(user.id, workspaceId, "invite:manage");

    const url = new URL(req.url);
    const inviteId = url.searchParams.get("inviteId");
    if (!inviteId) throw new HttpError(400, "inviteId query param is required", "MISSING_ID");

    const db = getDb();
    const [revoked] = await db
      .update(invites)
      .set({ revokedAt: new Date() })
      .where(and(eq(invites.id, inviteId), eq(invites.workspaceId, workspaceId)))
      .returning({ id: invites.id });

    if (!revoked) throw new HttpError(404, "Invite not found", "INVITE_NOT_FOUND");

    await logAuditEvent({
      workspaceId,
      actorUserId: user.id,
      action: "invite.revoked",
      targetType: "invite",
      targetId: inviteId,
    });

    return jsonOk({ ok: true, id: inviteId });
  } catch (err) {
    return handleApiError(err);
  }
}
