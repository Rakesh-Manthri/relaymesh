import { and, desc, eq, isNull, or } from "drizzle-orm";
import {
  CreateMcpConnectorSchema,
  encryptSecret,
  hasPermission,
  validateExternalHttpUrl,
} from "@relaymesh/shared";
import { getDb } from "@/db";
import { mcpConnectors } from "@/db/schema";
import { requireUser, requireWorkspaceMember } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { getEnv } from "@/lib/env";
import { handleApiError, HttpError, jsonOk, parseJsonBody, slugify } from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    await requireWorkspaceMember(user.id, workspaceId, "room:view");
    const db = getDb();

    // Never return headersEncrypted to clients
    const rows = await db
      .select({
        id: mcpConnectors.id,
        workspaceId: mcpConnectors.workspaceId,
        ownerUserId: mcpConnectors.ownerUserId,
        name: mcpConnectors.name,
        slug: mcpConnectors.slug,
        transport: mcpConnectors.transport,
        endpointUrl: mcpConnectors.endpointUrl,
        headersHint: mcpConnectors.headersHint,
        isEnabled: mcpConnectors.isEnabled,
        isBuiltinDemo: mcpConnectors.isBuiltinDemo,
        toolPolicies: mcpConnectors.toolPolicies,
        cachedTools: mcpConnectors.cachedTools,
        lastSyncedAt: mcpConnectors.lastSyncedAt,
        createdAt: mcpConnectors.createdAt,
      })
      .from(mcpConnectors)
      .where(
        and(
          eq(mcpConnectors.workspaceId, workspaceId),
          or(isNull(mcpConnectors.ownerUserId), eq(mcpConnectors.ownerUserId, user.id)),
        ),
      )
      .orderBy(desc(mcpConnectors.createdAt));

    return jsonOk({
      connectors: rows.map((r) => ({
        ...r,
        scope: r.ownerUserId ? "personal" : "workspace",
      })),
    });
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
    const { role } = await requireWorkspaceMember(user.id, workspaceId, "room:view");
    const raw = await parseJsonBody<Record<string, unknown>>(req);
    const body = CreateMcpConnectorSchema.parse({ ...raw, workspaceId });

    const requiredPerm = body.scope === "workspace" ? "mcp:manage_workspace" : "mcp:manage_personal";
    if (!hasPermission(role, requiredPerm)) {
      throw new HttpError(403, `Missing permission: ${requiredPerm}`, "FORBIDDEN");
    }

    const env = getEnv();
    if (body.transport === "streamable_http") {
      const check = validateExternalHttpUrl(body.endpointUrl, {
        allowPrivateNetwork: env.MCP_ALLOW_PRIVATE_NETWORK,
        allowHttp: env.MCP_ALLOW_PRIVATE_NETWORK,
      });
      if (!check.allowed) {
        throw new HttpError(400, check.reason ?? "Blocked MCP URL (SSRF check failed)", "SSRF_BLOCKED");
      }
    } else if (!env.MCP_ALLOW_PRIVATE_NETWORK) {
      throw new HttpError(400, "stdio transport is disabled in cloud serverless mode.", "STDIO_DISABLED");
    }

    const headerKeys = Object.keys(body.headers ?? {});
    const headersEncrypted =
      headerKeys.length > 0
        ? encryptSecret(JSON.stringify(body.headers), env.ENCRYPTION_KEY)
        : null;
    const headersHint =
      headerKeys.length > 0 ? headerKeys.map((k) => `${k}: ••••`).join(", ") : null;

    const db = getDb();
    const [created] = await db
      .insert(mcpConnectors)
      .values({
        workspaceId,
        ownerUserId: body.scope === "personal" ? user.id : null,
        name: body.name.trim(),
        slug: `${slugify(body.name)}-${Math.random().toString(36).slice(2, 6)}`,
        transport: body.transport,
        endpointUrl: body.endpointUrl.trim(),
        headersEncrypted,
        headersHint,
        isEnabled: true,
        isBuiltinDemo: false,
        toolPolicies: body.toolPolicies ?? {},
        cachedTools: [],
      })
      .returning({
        id: mcpConnectors.id,
        workspaceId: mcpConnectors.workspaceId,
        ownerUserId: mcpConnectors.ownerUserId,
        name: mcpConnectors.name,
        slug: mcpConnectors.slug,
        transport: mcpConnectors.transport,
        endpointUrl: mcpConnectors.endpointUrl,
        headersHint: mcpConnectors.headersHint,
        isEnabled: mcpConnectors.isEnabled,
        toolPolicies: mcpConnectors.toolPolicies,
        cachedTools: mcpConnectors.cachedTools,
      });

    await logAuditEvent({
      workspaceId,
      actorUserId: user.id,
      action: body.scope === "workspace" ? "mcp.workspace_connector_added" : "mcp.personal_connector_added",
      targetType: "mcp_connector",
      targetId: created!.id,
      metadata: { name: body.name, scope: body.scope, transport: body.transport },
    });

    return jsonOk({ connector: { ...created!, scope: body.scope } }, 201);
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
    const { role } = await requireWorkspaceMember(user.id, workspaceId, "room:view");
    const url = new URL(req.url);
    const connectorId = url.searchParams.get("connectorId");
    if (!connectorId) throw new HttpError(400, "connectorId is required", "MISSING_ID");

    const db = getDb();
    const [existing] = await db
      .select()
      .from(mcpConnectors)
      .where(and(eq(mcpConnectors.id, connectorId), eq(mcpConnectors.workspaceId, workspaceId)))
      .limit(1);

    if (!existing) throw new HttpError(404, "Connector not found", "NOT_FOUND");
    const allowed = existing.ownerUserId
      ? existing.ownerUserId === user.id
      : hasPermission(role, "mcp:manage_workspace");
    if (!allowed) throw new HttpError(403, "Not allowed to delete this connector", "FORBIDDEN");

    await db.delete(mcpConnectors).where(eq(mcpConnectors.id, connectorId));
    await logAuditEvent({
      workspaceId,
      actorUserId: user.id,
      action: "mcp.connector_deleted",
      targetType: "mcp_connector",
      targetId: connectorId,
    });

    return jsonOk({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
