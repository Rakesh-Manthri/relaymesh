import { eq } from "drizzle-orm";
import {
  canAccessConnector,
  canApproveToolExecution,
  DecideToolApprovalSchema,
  type Role,
} from "@relaymesh/shared";
import { getDb } from "@/db";
import { mcpConnectors, messages, toolApprovals } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";
import { executeConnectorTool } from "@/lib/mcp-client";
import { broadcastEvent } from "@/lib/realtime";

export async function POST(
  req: Request,
  context: { params: Promise<{ approvalId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { approvalId } = await context.params;
    const body = DecideToolApprovalSchema.parse(await parseJsonBody(req));
    const db = getDb();

    const [approval] = await db
      .select()
      .from(toolApprovals)
      .where(eq(toolApprovals.id, approvalId))
      .limit(1);

    if (!approval) throw new HttpError(404, "Approval request not found", "NOT_FOUND");

    const { role } = await requireRoomAccess(user.id, approval.roomId, "room:view");
    if (!canApproveToolExecution(role, approval.requiredRole as Role)) {
      throw new HttpError(
        403,
        "Only Workspace Admins or Owners can approve or deny mutating MCP actions.",
        "FORBIDDEN_APPROVAL",
      );
    }

    if (approval.status !== "pending") {
      throw new HttpError(409, `Approval request is already ${approval.status}.`, "ALREADY_DECIDED");
    }

    const [connector] = await db
      .select()
      .from(mcpConnectors)
      .where(eq(mcpConnectors.id, approval.connectorId))
      .limit(1);

    if (!connector) throw new HttpError(404, "MCP connector no longer exists", "CONNECTOR_MISSING");

    if (body.decision === "deny") {
      const [denied] = await db
        .update(toolApprovals)
        .set({
          status: "denied",
          decidedBy: user.id,
          decisionNote: body.note?.trim() ?? "Denied by administrator",
          decidedAt: new Date(),
        })
        .where(eq(toolApprovals.id, approval.id))
        .returning();

      await db
        .update(messages)
        .set({
          content: `HITL **denied** for \`${approval.toolName}\` on **${connector.name}** by @${user.handle}.`,
          updatedAt: new Date(),
        })
        .where(eq(messages.id, approval.messageId));

      await logAuditEvent({
        workspaceId: approval.workspaceId,
        roomId: approval.roomId,
        actorUserId: user.id,
        action: "mcp.tool_denied",
        targetType: "tool_approval",
        targetId: approval.id,
        metadata: { toolName: approval.toolName, note: body.note ?? null },
      });

      const payload = { ...denied!, connectorName: connector.name };
      await broadcastEvent(approval.workspaceId, approval.roomId, {
        type: "tool:approval",
        roomId: approval.roomId,
        workspaceId: approval.workspaceId,
        payload,
      });

      return jsonOk({ ok: true, approval: payload });
    }

    // Verify personal connector scoping against the original invoker
    if (!canAccessConnector(approval.invokerUserId, role, connector.ownerUserId)) {
      throw new HttpError(
        403,
        "Original invoker does not have access to this personal connector.",
        "CONNECTOR_SCOPE_VIOLATION",
      );
    }

    let result: Record<string, unknown> | null = null;
    let status: "executed" | "failed" = "executed";
    try {
      result = await executeConnectorTool(
        {
          id: connector.id,
          workspaceId: connector.workspaceId,
          ownerUserId: connector.ownerUserId,
          name: connector.name,
          slug: connector.slug,
          transport: connector.transport as "streamable_http" | "stdio",
          endpointUrl: connector.endpointUrl,
          headersEncrypted: connector.headersEncrypted,
          isBuiltinDemo: connector.isBuiltinDemo,
          toolPolicies: connector.toolPolicies ?? {},
        },
        approval.toolName,
        approval.arguments,
      );
    } catch (err) {
      status = "failed";
      result = { error: err instanceof Error ? err.message : "Tool execution failed" };
    }

    const [updated] = await db
      .update(toolApprovals)
      .set({
        status,
        decidedBy: user.id,
        decisionNote: body.note?.trim() ?? "Approved once",
        result,
        decidedAt: new Date(),
        executedAt: new Date(),
      })
      .where(eq(toolApprovals.id, approval.id))
      .returning();

    await db
      .update(messages)
      .set({
        content:
          status === "executed"
            ? `HITL **approved & executed** \`${approval.toolName}\` on **${connector.name}** by @${user.handle}.\n\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\``
            : `HITL **approved**, but execution of \`${approval.toolName}\` failed: ${String(result?.error ?? "unknown error")}`,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, approval.messageId));

    await logAuditEvent({
      workspaceId: approval.workspaceId,
      roomId: approval.roomId,
      actorUserId: user.id,
      action: status === "executed" ? "mcp.tool_approved_and_executed" : "mcp.tool_execution_failed",
      targetType: "tool_approval",
      targetId: approval.id,
      metadata: { toolName: approval.toolName, connector: connector.name },
    });

    const payload = { ...updated!, connectorName: connector.name };
    await broadcastEvent(approval.workspaceId, approval.roomId, {
      type: "tool:approval",
      roomId: approval.roomId,
      workspaceId: approval.workspaceId,
      payload,
    });

    return jsonOk({ ok: true, approval: payload });
  } catch (err) {
    return handleApiError(err);
  }
}
