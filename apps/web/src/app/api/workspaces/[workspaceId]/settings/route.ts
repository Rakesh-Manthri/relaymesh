import { projectFields } from "@/db/project";
import { eq, sql } from "drizzle-orm";
import { UpdateWorkspaceSettingsSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { workspaces } from "@/db/schema";
import { requireUser, requireWorkspaceMember } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    await requireWorkspaceMember(user.id, workspaceId, "workspace:settings");

    const body = UpdateWorkspaceSettingsSchema.parse(await parseJsonBody(req));
    const db = getDb();

    const patch: Partial<typeof workspaces.$inferInsert> = {};
    if (body.allowedModels !== undefined) patch.allowedModels = body.allowedModels;
    if (body.defaultModel !== undefined) patch.defaultModel = body.defaultModel;
    if (body.summaryModel !== undefined) patch.summaryModel = body.summaryModel;
    if (body.dailyTokenLimit !== undefined) patch.dailyTokenLimit = body.dailyTokenLimit;
    if (body.dailyRequestLimit !== undefined) patch.dailyRequestLimit = body.dailyRequestLimit;
    if (body.cooldownSeconds !== undefined) patch.cooldownSeconds = body.cooldownSeconds;

    if (Object.keys(patch).length === 0 && body.instructions === undefined) {
      throw new HttpError(400, "No settings provided to update.", "EMPTY_UPDATE");
    }

    const updated = await db.transaction(async (tx) => {
      if (body.instructions !== undefined) {
        const columns = await tx.execute(sql`SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'workspaces' AND column_name = 'instructions'`);
        if (!columns.rows.length && body.instructions) {
          throw new HttpError(409, "Apply the project migration to enable instructions.", "MIGRATION_REQUIRED");
        }
        if (columns.rows.length) {
          await tx.execute(sql`UPDATE workspaces SET instructions = ${body.instructions} WHERE id = ${workspaceId}`);
        }
      }
      if (Object.keys(patch).length) {
        await tx.update(workspaces).set(patch).where(eq(workspaces.id, workspaceId));
      }
      const [row] = await tx.select(projectFields).from(workspaces).where(eq(workspaces.id, workspaceId));
      return row;
    });

    await logAuditEvent({
      workspaceId,
      actorUserId: user.id,
      action: "workspace.settings_updated",
      targetType: "workspace",
      targetId: workspaceId,
      metadata: patch,
    });

    return jsonOk({ workspace: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
