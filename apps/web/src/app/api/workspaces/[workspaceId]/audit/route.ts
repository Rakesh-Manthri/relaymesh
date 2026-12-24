import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { requireUser, requireWorkspaceMember } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    await requireWorkspaceMember(user.id, workspaceId, "audit:view");

    const url = new URL(req.url);
    const actionFilter = url.searchParams.get("action")?.trim();
    const limitParam = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
    const limit = Number.isNaN(limitParam) ? 100 : Math.min(250, Math.max(1, limitParam));

    const db = getDb();
    const whereClause = actionFilter
      ? and(eq(auditLogs.workspaceId, workspaceId), eq(auditLogs.action, actionFilter))
      : eq(auditLogs.workspaceId, workspaceId);

    const rows = await db
      .select({
        id: auditLogs.id,
        workspaceId: auditLogs.workspaceId,
        roomId: auditLogs.roomId,
        actorUserId: auditLogs.actorUserId,
        actorName: users.displayName,
        actorHandle: users.handle,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        targetId: auditLogs.targetId,
        metadata: auditLogs.metadata,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);

    return jsonOk({ logs: rows });
  } catch (err) {
    return handleApiError(err);
  }
}
