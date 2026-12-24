import { and, eq } from "drizzle-orm";
import { CreatePersonaSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { personas } from "@/db/schema";
import { requireUser, requireWorkspaceMember } from "@/lib/auth";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";

export async function GET(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { workspaceId } = await context.params;
    await requireWorkspaceMember(user.id, workspaceId, "room:view");
    const db = getDb();

    const rows = await db
      .select()
      .from(personas)
      .where(eq(personas.workspaceId, workspaceId));

    return jsonOk({ personas: rows });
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
    await requireWorkspaceMember(user.id, workspaceId, "persona:create");
    const raw = await parseJsonBody<Record<string, unknown>>(req);
    const body = CreatePersonaSchema.parse({ ...raw, workspaceId });
    const db = getDb();

    const existing = await db
      .select({ id: personas.id })
      .from(personas)
      .where(and(eq(personas.workspaceId, workspaceId), eq(personas.slug, body.slug)))
      .limit(1);
    if (existing.length > 0) {
      throw new HttpError(409, `Persona @${body.slug} already exists`, "PERSONA_EXISTS");
    }

    const [created] = await db
      .insert(personas)
      .values({
        workspaceId,
        roomId: body.roomId ?? null,
        slug: body.slug,
        name: body.name,
        description: body.description,
        systemPrompt: body.systemPrompt,
        defaultModel: body.defaultModel,
        ragEnabled: body.ragEnabled,
        allowedTools: body.allowedTools,
        avatarColor: body.avatarColor,
        createdBy: user.id,
      })
      .returning();

    return jsonOk({ persona: created }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
