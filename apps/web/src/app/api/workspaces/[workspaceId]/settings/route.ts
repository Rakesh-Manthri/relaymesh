import { eq } from "drizzle-orm";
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
    if (body.instructions !== undefined) patch.instructions = body.instructions;
    if (body.allowedModels !== undefined) patch.allowedModels = body.allowedModels;
    if (body.defaultModel !== undefined) patch.defaultModel = body.defaultModel;
    if (body.summaryModel !== undefined) patch.summaryModel = body.summaryModel;
    if (body.dailyTokenLimit !== undefined) patch.dailyTokenLimit = body.dailyTokenLimit;
    if (body.dailyRequestLimit !== undefined) patch.dailyRequestLimit = body.dailyRequestLimit;
    if (body.cooldownSeconds !== undefined) patch.cooldownSeconds = body.cooldownSeconds;

    if (Object.keys(patch).length === 0) {
      throw new HttpError(400, "No settings provided to update.", "EMPTY_UPDATE");
    }

    const [updated] = await db
      .update(workspaces)
      .set(patch)
      .where(eq(workspaces.id, workspaceId))
      .returning();

    await logAuditEvent({
      workspaceId,
      actorUserId: user.id,
      action: "workspace.settings_updated",
      targetType: "workspace",
      targetId: workspaceId,
      metadata: { ...patch, instructions: undefined },
    });

    return jsonOk({ workspace: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
