import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { messages, rooms } from "@/db/schema";

export interface DigestPayload {
  title: string;
  decisions: string[];
  openQuestions: string[];
  actionItems: Array<{ task: string; owner: string; priority: string }>;
  markdownExport: string;
}

/**
 * Generates a structured thread digest extracting decisions, open questions, and action items.
 * Lightweight deterministic extraction runs at zero token cost (preserving primary quotas).
 */
export async function generateRoomDigest(workspaceId: string, roomId: string, roomName: string): Promise<DigestPayload> {
  const db = getDb();
  const publicMsgs = await db
    .select()
    .from(messages)
    .where(and(
      eq(messages.workspaceId, workspaceId), eq(messages.roomId, roomId),
      eq(messages.isWhisper, false), eq(messages.status, "complete"),
      sql`${messages.providerId} IS DISTINCT FROM 'demo'`,
      sql`${messages.metadata}->>'sample' IS DISTINCT FROM 'true'`,
    ))
    .orderBy(asc(messages.createdAt));

  const decisions: string[] = [];
  const openQuestions: string[] = [];
  const actionItems: Array<{ task: string; owner: string; priority: string }> = [];

  for (const m of publicMsgs) {
    const sentences = m.content
      .replace(/```[\s\S]*?```/g, "")
      .split(/\n+|(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 12 && s.length < 220);

    for (const s of sentences) {
      const lower = s.toLowerCase();
      if (s.endsWith("?") && openQuestions.length < 6) {
        openQuestions.push(s.replace(/^[-*]\s*/, ""));
      } else if (
        /(decided|agreed|promote|standard|guarantee|must filter|always run|use\s+\*\*)/i.test(s) &&
        decisions.length < 6
      ) {
        decisions.push(s.replace(/^[-*]\s*/, ""));
      } else if (
        /(todo|action|next step|verify|deploy|rotate|configure|test|ticket)/i.test(lower) &&
        actionItems.length < 6
      ) {
        actionItems.push({
          task: s.replace(/^[-*]\s*/, ""),
          owner: m.role === "assistant" ? "Team" : "Author",
          priority: /(security|rotate|production|hitl)/i.test(lower) ? "high" : "medium",
        });
      }
    }
  }

  if (decisions.length === 0 && publicMsgs.length > 0) {
    decisions.push(`Reviewed ${publicMsgs.length} room messages in #${roomName}.`);
  }
  if (actionItems.length === 0) {
    actionItems.push({
      task: `Confirm rollout checklist and archive resolved threads in #${roomName}.`,
      owner: "Team",
      priority: "medium",
    });
  }

  const title = `#${roomName} Thread Digest — ${new Date().toISOString().slice(0, 10)}`;
  const mdLines = [
    `# ${title}`,
    "",
    "## Key Decisions",
    ...decisions.map((d) => `- ${d}`),
    "",
    "## Open Questions",
    ...(openQuestions.length > 0 ? openQuestions.map((q) => `- ${q}`) : ["- None currently open."]),
    "",
    "## Action Items",
    ...actionItems.map((a) => `- [ ] **[${a.priority.toUpperCase()}]** ${a.task} — _${a.owner}_`),
  ];

  // Update lightweight rolling summary on the room to conserve context tokens
  const summaryText = `Decisions: ${decisions.slice(0, 3).join(" | ")}`;
  const latestId = publicMsgs[publicMsgs.length - 1]?.id ?? null;
  await db
    .update(rooms)
    .set({ summaryText, summaryUpToMessageId: latestId })
    .where(and(eq(rooms.workspaceId, workspaceId), eq(rooms.id, roomId)));

  return {
    title,
    decisions,
    openQuestions,
    actionItems,
    markdownExport: mdLines.join("\n"),
  };
}
