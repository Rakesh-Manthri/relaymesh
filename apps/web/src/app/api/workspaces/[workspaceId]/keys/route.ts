import { and, desc, eq, isNull, or } from "drizzle-orm";
import {
  canManageByokKey,
  CreateApiKeySchema,
  encryptSecret,
  maskSecret,
  validateExternalHttpUrl,
} from "@relaymesh/shared";
import { getDb } from "@/db";
import { apiKeys } from "@/db/schema";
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
    const { role } = await requireWorkspaceMember(user.id, workspaceId, "room:view");
    const db = getDb();

    // Explicitly select non-secret fields ONLY; keyEncrypted is never returned.
    const rows = await db
      .select({
        id: apiKeys.id,
        workspaceId: apiKeys.workspaceId,
        ownerUserId: apiKeys.ownerUserId,
        provider: apiKeys.provider,
        label: apiKeys.label,
        keyHint: apiKeys.keyHint,
        baseUrl: apiKeys.baseUrl,
        isActive: apiKeys.isActive,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .where(
        and(
          eq(apiKeys.workspaceId, workspaceId),
          or(eq(apiKeys.ownerUserId, user.id), isNull(apiKeys.ownerUserId)),
        ),
      )
      .orderBy(desc(apiKeys.createdAt));

    return jsonOk({
      keys: rows.map((r) => ({
        ...r,
        scope: r.ownerUserId ? "personal" : "workspace",
        canDelete: canManageByokKey(user.id, role, r.ownerUserId),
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
    const body = CreateApiKeySchema.parse({ ...raw, workspaceId });

    const ownerUserId = body.scope === "personal" ? user.id : null;
    if (!canManageByokKey(user.id, role, ownerUserId)) {
      throw new HttpError(
        403,
        body.scope === "workspace"
          ? "Only Admins or Owners can configure workspace BYOK keys."
          : "Guests cannot add BYOK keys.",
        "FORBIDDEN_KEY_SCOPE",
      );
    }

    const env = getEnv();
    if (body.baseUrl) {
      const check = validateExternalHttpUrl(body.baseUrl, {
        allowPrivateNetwork: env.MCP_ALLOW_PRIVATE_NETWORK || body.provider === "ollama",
      });
      if (!check.allowed) {
        throw new HttpError(400, check.reason ?? "Invalid base URL", "SSRF_BLOCKED");
      }
    }

    const db = getDb();
    const [created] = await db
      .insert(apiKeys)
      .values({
        workspaceId,
        ownerUserId,
        provider: body.provider,
        label: body.label.trim(),
        keyEncrypted: encryptSecret(body.apiKey.trim(), env.ENCRYPTION_KEY),
        keyHint: maskSecret(body.apiKey),
        baseUrl: body.baseUrl ?? null,
        isActive: true,
      })
      .returning({
        id: apiKeys.id,
        workspaceId: apiKeys.workspaceId,
        ownerUserId: apiKeys.ownerUserId,
        provider: apiKeys.provider,
        label: apiKeys.label,
        keyHint: apiKeys.keyHint,
        baseUrl: apiKeys.baseUrl,
        isActive: apiKeys.isActive,
        createdAt: apiKeys.createdAt,
      });

    await logAuditEvent({
      workspaceId,
      actorUserId: user.id,
      action: body.scope === "workspace" ? "vault.workspace_key_added" : "vault.personal_key_added",
      targetType: "api_key",
      targetId: created!.id,
      metadata: { provider: body.provider, label: body.label, keyHint: created!.keyHint },
    });

    return jsonOk({ key: { ...created!, scope: body.scope } }, 201);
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
    const keyId = url.searchParams.get("keyId");
    if (!keyId) throw new HttpError(400, "keyId is required", "MISSING_KEY_ID");

    const db = getDb();
    const [existing] = await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, keyId), eq(apiKeys.workspaceId, workspaceId)))
      .limit(1);

    if (!existing) throw new HttpError(404, "Key not found", "KEY_NOT_FOUND");
    if (!canManageByokKey(user.id, role, existing.ownerUserId)) {
      throw new HttpError(403, "You do not have permission to delete this key.", "FORBIDDEN");
    }

    await db.delete(apiKeys).where(eq(apiKeys.id, keyId));

    await logAuditEvent({
      workspaceId,
      actorUserId: user.id,
      action: "vault.key_deleted",
      targetType: "api_key",
      targetId: keyId,
      metadata: { provider: existing.provider, scope: existing.ownerUserId ? "personal" : "workspace" },
    });

    return jsonOk({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
