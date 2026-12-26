import { projectInstructions } from "@/db/project";
import { asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { roomMembers, rooms, workspaceMembers, workspaces } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";

export async function GET(req: Request) {
  try {
    const user = await getSessionUser(req);
    if (!user) {
      return jsonOk({ user: null, workspaces: [], rooms: [] });
    }

    const db = getDb();
    const wsRows = await db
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
      .where(eq(workspaceMembers.userId, user.id)).orderBy(asc(workspaceMembers.joinedAt));

    const wsIds = wsRows.map((w) => w.id);
    if (wsIds.length === 0) {
      return jsonOk({ user, workspaces: [], rooms: [] });
    }

    const allRooms = await db
      .select()
      .from(rooms)
      .where(inArray(rooms.workspaceId, wsIds)).orderBy(asc(rooms.createdAt));

    const myRoomMemberships = await db
      .select()
      .from(roomMembers)
      .where(eq(roomMembers.userId, user.id));
    const roomMemberSet = new Set(myRoomMemberships.map((rm) => rm.roomId));
    const wsRoleMap = new Map(wsRows.map((w) => [w.id, w.role]));

    const visibleRooms = allRooms.filter((r) => {
      if (!r.isPrivate) return true;
      const wsRole = wsRoleMap.get(r.workspaceId);
      return roomMemberSet.has(r.id) || wsRole === "owner" || wsRole === "admin";
    });

    return jsonOk({
      user,
      workspaces: wsRows,
      rooms: visibleRooms,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
