import { getDb } from "@/db";
import { auditLogs } from "@/db/schema";

export async function logAuditEvent(input: {
  workspaceId: string;
  roomId?: string | null;
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const db = getDb();
  const safeMetadata = sanitizeMetadata(input.metadata ?? {});
  await db.insert(auditLogs).values({
    workspaceId: input.workspaceId,
    roomId: input.roomId ?? null,
    actorUserId: input.actorUserId ?? null,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    metadata: safeMetadata,
  });
}

function sanitizeMetadata(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    const lk = k.toLowerCase();
    if (
      lk.includes("apikey") ||
      lk.includes("api_key") ||
      lk.includes("secret") ||
      lk.includes("password") ||
      lk.includes("authorization") ||
      lk.includes("token") && !lk.includes("tokencount") && !lk.includes("token_count") && !lk.includes("tokenlimit") && !lk.includes("hint")
    ) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = v;
    }
  }
  return out;
}
