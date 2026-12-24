import { and, eq } from "drizzle-orm";
import { canAccessConnector } from "@relaymesh/shared";
import { getDb } from "@/db";
import { mcpConnectors } from "@/db/schema";
import { requireUser, requireWorkspaceMember } from "@/lib/auth";
import { handleApiError, HttpError, jsonOk } from "@/lib/http";
import { discoverConnectorTools } from "@/lib/mcp-client";

export async function POST(
  req: Request,
  context: { params: Promise<{ workspaceId: string; connectorId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId, connectorId } = await context.params;
    const { role } = await requireWorkspaceMember(user.id, workspaceId, "room:view");
    const db = getDb();

    const [conn] = await db
      .select()
      .from(mcpConnectors)
      .where(and(eq(mcpConnectors.id, connectorId), eq(mcpConnectors.workspaceId, workspaceId)))
      .limit(1);

    if (!conn) throw new HttpError(404, "Connector not found", "NOT_FOUND");
    if (!canAccessConnector(user.id, role, conn.ownerUserId)) {
      throw new HttpError(403, "Personal connector belongs to another user.", "FORBIDDEN");
    }

    const tools = await discoverConnectorTools({
      id: conn.id,
      workspaceId: conn.workspaceId,
      ownerUserId: conn.ownerUserId,
      name: conn.name,
      slug: conn.slug,
      transport: conn.transport as "streamable_http" | "stdio",
      endpointUrl: conn.endpointUrl,
      headersEncrypted: conn.headersEncrypted,
      isBuiltinDemo: conn.isBuiltinDemo,
      toolPolicies: conn.toolPolicies ?? {},
    });

    await db
      .update(mcpConnectors)
      .set({ cachedTools: tools, lastSyncedAt: new Date() })
      .where(eq(mcpConnectors.id, conn.id));

    return jsonOk({ ok: true, connectorId: conn.id, tools });
  } catch (err) {
    return handleApiError(err);
  }
}
