import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { and, eq, gt } from "drizzle-orm";
import {
  effectiveRole,
  generateOpaqueToken,
  hasPermission,
  hashToken,
  type AuthUser,
  type Permission,
  type Role,
} from "@relaymesh/shared";
import { getDb } from "@/db";
import { rooms, roomMembers, sessions, users, workspaceMembers } from "@/db/schema";
import { HttpError } from "./http";

export const SESSION_COOKIE_NAME = "relaymesh_session";
const SESSION_TTL_DAYS = 14;

export async function createSession(
  userId: string,
  userAgent?: string | null,
): Promise<{ rawToken: string; expiresAt: Date }> {
  const db = getDb();
  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    userAgent: userAgent?.slice(0, 200) ?? null,
    expiresAt,
  });

  return { rawToken, expiresAt };
}

export function attachSessionCookie(
  res: NextResponse,
  rawToken: string,
  expiresAt: Date,
): void {
  const isProd = process.env.NODE_ENV === "production";
  res.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    secure: isProd,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function revokeSessionByToken(rawToken: string): Promise<void> {
  const db = getDb();
  const tokenHash = hashToken(rawToken);
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

function extractCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function getSessionUser(req?: Request): Promise<AuthUser | null> {
  let rawToken: string | null = null;

  if (req) {
    rawToken = extractCookieFromHeader(req.headers.get("cookie"), SESSION_COOKIE_NAME);
  } else {
    try {
      const store = await cookies();
      rawToken = store.get(SESSION_COOKIE_NAME)?.value ?? null;
    } catch {
      return null;
    }
  }

  if (!rawToken) return null;

  const db = getDb();
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      handle: users.handle,
      avatarColor: users.avatarColor,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  return rows[0] ?? null;
}

export async function requireUser(req: Request): Promise<AuthUser> {
  const user = await getSessionUser(req);
  if (!user) {
    throw new HttpError(401, "Authentication required", "UNAUTHORIZED");
  }
  return user;
}

export async function requireWorkspaceMember(
  userId: string,
  workspaceId: string,
  requiredPermission?: Permission,
): Promise<{ role: Role; dailyTokenLimit: number | null }> {
  const db = getDb();
  const [membership] = await db
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .limit(1);

  if (!membership) {
    throw new HttpError(403, "Not a member of this workspace", "FORBIDDEN");
  }

  const role = membership.role as Role;
  if (requiredPermission && !hasPermission(role, requiredPermission)) {
    throw new HttpError(
      403,
      `Missing permission: ${requiredPermission}`,
      "FORBIDDEN_PERMISSION",
    );
  }

  return { role, dailyTokenLimit: membership.dailyTokenLimit };
}

export async function requireRoomAccess(
  userId: string,
  roomId: string,
  requiredPermission?: Permission,
): Promise<{
  room: typeof rooms.$inferSelect;
  role: Role;
  workspaceRole: Role;
}> {
  const db = getDb();
  const [room] = await db.select().from(rooms).where(eq(rooms.id, roomId)).limit(1);
  if (!room) {
    throw new HttpError(404, "Room not found", "ROOM_NOT_FOUND");
  }

  const [wsMember] = await db
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, room.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .limit(1);

  if (!wsMember) {
    throw new HttpError(403, "Access denied to this room", "FORBIDDEN");
  }

  const [rmMember] = await db
    .select()
    .from(roomMembers)
    .where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, userId)))
    .limit(1);

  const wsRole = wsMember.role as Role;
  if (room.isPrivate && !rmMember && wsRole !== "owner" && wsRole !== "admin") {
    throw new HttpError(403, "This is a private room", "FORBIDDEN_PRIVATE_ROOM");
  }

  const role = effectiveRole(wsRole, rmMember?.role as Role | undefined);
  if (requiredPermission && !hasPermission(role, requiredPermission)) {
    throw new HttpError(
      403,
      `Missing permission: ${requiredPermission}`,
      "FORBIDDEN_PERMISSION",
    );
  }

  return { room, role, workspaceRole: wsRole };
}
