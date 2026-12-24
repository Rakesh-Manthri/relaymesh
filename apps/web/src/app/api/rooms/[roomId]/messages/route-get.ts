import { and, asc, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  arenaSessions,
  artifacts,
  mcpConnectors,
  messageReactions,
  messages,
  personas,
  resources,
  streamLocks,
  threadDigests,
  toolApprovals,
  usageLedger,
  users,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError, jsonOk } from "@/lib/http";
import { getRealtimeAdapter } from "@/lib/realtime";

export async function GET(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room, role } = await requireRoomAccess(user.id, roomId, "room:view");
    const db = getDb();

    const [ws] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, room.workspaceId))
      .limit(1);

    const rawMessages = await db
      .select({
        id: messages.id,
        workspaceId: messages.workspaceId,
        roomId: messages.roomId,
        parentMessageId: messages.parentMessageId,
        authorUserId: messages.authorUserId,
        authorName: users.displayName,
        authorHandle: users.handle,
        authorColor: users.avatarColor,
        role: messages.role,
        modelId: messages.modelId,
        providerId: messages.providerId,
        personaSlug: messages.personaSlug,
        content: messages.content,
        isWhisper: messages.isWhisper,
        whisperOwnerId: messages.whisperOwnerId,
        sharedFromWhisperId: messages.sharedFromWhisperId,
        status: messages.status,
        citations: messages.citations,
        tokenCount: messages.tokenCount,
        arenaSessionId: messages.arenaSessionId,
        isPinned: messages.isPinned,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
        updatedAt: messages.updatedAt,
      })
      .from(messages)
      .leftJoin(users, eq(messages.authorUserId, users.id))
      .where(
        and(
          eq(messages.workspaceId, room.workspaceId),
          eq(messages.roomId, room.id),
          or(eq(messages.isWhisper, false), eq(messages.whisperOwnerId, user.id)),
        ),
      )
      .orderBy(asc(messages.createdAt));

    const msgIds = rawMessages.map((m) => m.id);
    const reactionsMap = new Map<
      string,
      Array<{ emoji: string; count: number; userIds: string[] }>
    >();

    if (msgIds.length > 0) {
      const rxRows = await db
        .select()
        .from(messageReactions)
        .where(
          sql`${messageReactions.messageId} IN (${sql.join(
            msgIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
        );
      for (const r of rxRows) {
        const list = reactionsMap.get(r.messageId) ?? [];
        const existing = list.find((x) => x.emoji === r.emoji);
        if (existing) {
          existing.count += 1;
          existing.userIds.push(r.userId);
        } else {
          list.push({ emoji: r.emoji, count: 1, userIds: [r.userId] });
        }
        reactionsMap.set(r.messageId, list);
      }
    }

    const hydratedMessages = rawMessages.map((m) => ({
      ...m,
      reactions: reactionsMap.get(m.id) ?? [],
    }));

    const [arenas, approvals, roomArtifacts, roomResources, roomPersonas, digests, lockRows, members] =
      await Promise.all([
        db
          .select()
          .from(arenaSessions)
          .where(and(eq(arenaSessions.workspaceId, room.workspaceId), eq(arenaSessions.roomId, room.id)))
          .orderBy(desc(arenaSessions.createdAt)),
        db
          .select({
            id: toolApprovals.id,
            messageId: toolApprovals.messageId,
            connectorId: toolApprovals.connectorId,
            connectorName: mcpConnectors.name,
            invokerUserId: toolApprovals.invokerUserId,
            toolName: toolApprovals.toolName,
            arguments: toolApprovals.arguments,
            riskLevel: toolApprovals.riskLevel,
            status: toolApprovals.status,
            requiredRole: toolApprovals.requiredRole,
            decidedBy: toolApprovals.decidedBy,
            decisionNote: toolApprovals.decisionNote,
            result: toolApprovals.result,
            createdAt: toolApprovals.createdAt,
            decidedAt: toolApprovals.decidedAt,
            executedAt: toolApprovals.executedAt,
          })
          .from(toolApprovals)
          .innerJoin(mcpConnectors, eq(toolApprovals.connectorId, mcpConnectors.id))
          .where(and(eq(toolApprovals.workspaceId, room.workspaceId), eq(toolApprovals.roomId, room.id)))
          .orderBy(desc(toolApprovals.createdAt)),
        db
          .select()
          .from(artifacts)
          .where(and(eq(artifacts.workspaceId, room.workspaceId), eq(artifacts.roomId, room.id)))
          .orderBy(desc(artifacts.createdAt)),
        db
          .select({
            id: resources.id,
            title: resources.title,
            filename: resources.filename,
            mimeType: resources.mimeType,
            sizeBytes: resources.sizeBytes,
            visibility: resources.visibility,
            chunkCount: resources.chunkCount,
            status: resources.status,
            createdAt: resources.createdAt,
          })
          .from(resources)
          .where(
            and(
              eq(resources.workspaceId, room.workspaceId),
              eq(resources.roomId, room.id),
              or(eq(resources.visibility, "room"), eq(resources.uploadedBy, user.id)),
            ),
          )
          .orderBy(desc(resources.createdAt)),
        db
          .select()
          .from(personas)
          .where(
            and(
              eq(personas.workspaceId, room.workspaceId),
              or(isNull(personas.roomId), eq(personas.roomId, room.id)),
            ),
          ),
        db
          .select()
          .from(threadDigests)
          .where(and(eq(threadDigests.workspaceId, room.workspaceId), eq(threadDigests.roomId, room.id)))
          .orderBy(desc(threadDigests.createdAt))
          .limit(10),
        db.select().from(streamLocks).where(eq(streamLocks.roomId, room.id)).limit(1),
        db
          .select({
            userId: users.id,
            displayName: users.displayName,
            handle: users.handle,
            avatarColor: users.avatarColor,
            role: workspaceMembers.role,
          })
          .from(workspaceMembers)
          .innerJoin(users, eq(workspaceMembers.userId, users.id))
          .where(eq(workspaceMembers.workspaceId, room.workspaceId)),
      ]);

    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const [usageToday] = await db
      .select({
        tokens: sql<number>`COALESCE(SUM(${usageLedger.inputTokens} + ${usageLedger.outputTokens}), 0)::int`,
        requests: sql<number>`COUNT(*)::int`,
      })
      .from(usageLedger)
      .where(and(eq(usageLedger.roomId, room.id), gte(usageLedger.createdAt, startOfDay)));

    const rt = getRealtimeAdapter();
    rt.upsertPresence(room.id, {
      userId: user.id,
      displayName: user.displayName,
      handle: user.handle,
      avatarColor: user.avatarColor,
      role,
      typing: false,
      lastSeenAt: new Date().toISOString(),
    });

    return jsonOk({
      room,
      workspace: ws,
      role,
      messages: hydratedMessages,
      arenas,
      approvals,
      artifacts: roomArtifacts,
      resources: roomResources,
      personas: roomPersonas,
      digests,
      streamLock: lockRows[0] ?? { roomId: room.id, status: "idle", queue: [] },
      presence: rt.getPresence(room.id),
      members,
      usage: {
        roomTokensToday: usageToday?.tokens ?? 0,
        roomRequestsToday: usageToday?.requests ?? 0,
        roomDailyTokenLimit: room.dailyTokenLimit,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
