import { eq, or } from "drizzle-orm";
import { SignupSchema, hashPassword } from "@relaymesh/shared";
import { getDb } from "@/db";
import {
  roomMembers,
  rooms,
  streamLocks,
  users,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { attachSessionCookie, createSession } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk, parseJsonBody, slugify } from "@/lib/http";

const AVATAR_PALETTE = ["#0F766E", "#2563EB", "#047857", "#B45309", "#C2410C", "#0369A1"];

export async function POST(req: Request) {
  try {
    const body = SignupSchema.parse(await parseJsonBody(req));
    const db = getDb();
    const email = body.email.toLowerCase().trim();
    const handle = body.handle.toLowerCase().trim();

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.email, email), eq(users.handle, handle)))
      .limit(1);

    if (existing.length > 0) {
      throw new HttpError(409, "An account with this email or handle already exists.", "ACCOUNT_EXISTS");
    }

    const avatarColor = AVATAR_PALETTE[handle.length % AVATAR_PALETTE.length] ?? "#0F766E";
    const { user, ws, room } = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email,
          passwordHash: hashPassword(body.password),
          displayName: body.displayName.trim(),
          handle,
          avatarColor,
        })
        .returning({
          id: users.id,
          email: users.email,
          displayName: users.displayName,
          handle: users.handle,
          avatarColor: users.avatarColor,
        });

      // Provision a personal workspace so every signed-up user has an immediate workspace
      const slug = `${slugify(handle)}-ws-${user!.id.slice(0, 6)}`;
      const [ws] = await tx
        .insert(workspaces)
        .values({
          name: `${body.displayName.trim()}'s Workspace`,
          slug,
          description: "Personal collaborative AI workspace",
          createdBy: user!.id,
        })
        .returning();

      await tx.insert(workspaceMembers).values({
        workspaceId: ws!.id,
        userId: user!.id,
        role: "owner",
      });

      const [room] = await tx
        .insert(rooms)
        .values({
          workspaceId: ws!.id,
          name: "general",
          slug: "general",
          description: "Main multiplayer AI room — invite teammates or choose a model.",
          isPrivate: false,
          createdBy: user!.id,
        })
        .returning();

      await tx.insert(roomMembers).values({
        roomId: room!.id,
        userId: user!.id,
        role: "owner",
      });
      await tx.insert(streamLocks).values({ roomId: room!.id, status: "idle", queue: [] });

      return { user, ws, room };
    });

    await logAuditEvent({
      workspaceId: ws!.id,
      roomId: room!.id,
      actorUserId: user!.id,
      action: "user.signup",
      targetType: "user",
      targetId: user!.id,
    });

    const session = await createSession(user!.id, req.headers.get("user-agent"));
    const res = jsonOk({ user, defaultWorkspaceId: ws!.id, defaultRoomId: room!.id }, 201);
    attachSessionCookie(res, session.rawToken, session.expiresAt);
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
