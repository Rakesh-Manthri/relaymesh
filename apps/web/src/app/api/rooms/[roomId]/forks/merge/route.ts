import { and, asc, eq, or } from "drizzle-orm";
import { ForkMergeSchema } from "@relaymesh/shared";
import { getDb } from "@/db";
import { messages } from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError, HttpError, jsonOk, parseJsonBody } from "@/lib/http";
import { broadcastEvent } from "@/lib/realtime";

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "fork:use");
    const raw = await parseJsonBody<Record<string, unknown>>(req);
    const body = ForkMergeSchema.parse({ ...raw, roomId });
    const db = getDb();

    const forkMsgs = await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.roomId, room.id),
          eq(messages.isWhisper, false),
          or(
            eq(messages.id, body.parentMessageId),
            eq(messages.parentMessageId, body.parentMessageId),
          ),
        ),
      )
      .orderBy(asc(messages.createdAt));

    if (forkMsgs.length === 0) {
      throw new HttpError(404, "Fork branch messages not found", "NOT_FOUND");
    }

    const highlights = forkMsgs
      .slice(-4)
      .map((m) => `- **${m.role === "assistant" ? m.modelId ?? "AI" : "Member"}:** ${m.content.replace(/\n+/g, " ").slice(0, 160)}`)
      .join("\n");

    const summaryContent = `**Merged Branch Summary** (from ${forkMsgs.length} fork messages)${
      body.customNote ? `\n\n> ${body.customNote.trim()}` : ""
    }\n\n${highlights}`;

    const [merged] = await db
      .insert(messages)
      .values({
        workspaceId: room.workspaceId,
        roomId: room.id,
        authorUserId: user.id,
        role: "assistant",
        modelId: "branch-merge",
        providerId: "demo",
        content: summaryContent,
        status: "complete",
        tokenCount: Math.ceil(summaryContent.length / 4),
        metadata: { mergedFromParentId: body.parentMessageId },
      })
      .returning();

    const payload = { ...merged!, reactions: [] };
    await broadcastEvent(room.workspaceId, room.id, {
      type: "message:created",
      roomId: room.id,
      workspaceId: room.workspaceId,
      payload,
    });

    return jsonOk({ ok: true, message: payload }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
