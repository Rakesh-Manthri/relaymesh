import { projectFields } from "@/db/project";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import {
  buildSpeakerAttributedPrompt,
  canAccessConnector,
  extractArtifactsFromMarkdown,
  hasPermission,
  resolveModel,
  SendMessageSchema,
  type CitationItem,
  type Role,
} from "@relaymesh/shared";
import { getDb } from "@/db";
import {
  arenaSessions,
  artifacts,
  mcpConnectors,
  messages,
  personas,
  toolApprovals,
  users,
  workspaces,
} from "@/db/schema";
import { requireRoomAccess, requireUser } from "@/lib/auth";
import { logAuditEvent } from "@/lib/audit";
import { handleApiError, HttpError, parseJsonBody } from "@/lib/http";
import { checkDailyQuota, generateStreamingResponse } from "@/lib/llm-router";
import { classifyToolRisk, executeConnectorTool, type McpConnectorRecord } from "@/lib/mcp-client";
import { availableModelAliases } from "@/lib/vault";
import { readResource, retrieveRoomCitations } from "@/lib/rag";
import { broadcastEvent } from "@/lib/realtime";
import {
  isCancelRequested,
  releaseRoomStreamLock,
  waitForTurnLock,
} from "@/lib/stream-lock";

export { GET } from "./route-get";

function sseFrame(event: string, data: unknown): Uint8Array {
  const encoder = new TextEncoder();
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function POST(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room, role } = await requireRoomAccess(user.id, roomId, "message:send");
    const raw = await parseJsonBody<Record<string, unknown>>(req);
    const body = SendMessageSchema.parse({ ...raw, roomId });

    const db = getDb();
    const [ws] = await db
      .select(projectFields)
      .from(workspaces)
      .where(eq(workspaces.id, room.workspaceId))
      .limit(1);
    if (!ws) throw new HttpError(404, "Workspace not found", "WS_NOT_FOUND");

    if (body.isWhisper && !hasPermission(role, "whisper:use")) {
      throw new HttpError(403, "Whisper mode not permitted for your role", "FORBIDDEN");
    }

    const roomPersonas = await db
      .select()
      .from(personas)
      .where(
        and(
          eq(personas.workspaceId, room.workspaceId),
          or(isNull(personas.roomId), eq(personas.roomId, room.id)),
        ),
      );

    const activePersona = roomPersonas.find((p) => p.slug === body.personaSlug);
    if (body.personaSlug && !activePersona) {
      throw new HttpError(400, "Choose a persona from this channel.", "INVALID_PERSONA");
    }
    const targetAliases = [...new Set(body.selectedModels ?? [])];
    const available = targetAliases.length
      ? await availableModelAliases(room.workspaceId, user.id, ws.allowedModels) : [];
    if (targetAliases.some((alias) => !available.includes(alias))) {
      throw new HttpError(400, "Model unavailable. Check your project permissions or provider key.", "MODEL_UNAVAILABLE");
    }
    if (body.isWhisper && body.requestedToolCall) {
      throw new HttpError(400, "Tool calls require a public message.", "PRIVATE_TOOL");
    }
    const reference = body.replyToId;
    let quoted = "";
    if (reference) {
      const [source] = await db.select({ content: messages.content }).from(messages).where(and(
        eq(messages.id, reference), eq(messages.workspaceId, room.workspaceId), eq(messages.roomId, room.id),
        or(eq(messages.isWhisper, false), body.isWhisper ? eq(messages.whisperOwnerId, user.id) : undefined),
      ));
      if (!source) throw new HttpError(404, "Message unavailable.", "NOT_FOUND");
      quoted = source.content.slice(0, 1500);
    }
    const isAiInvoked = targetAliases.length > 0 || Boolean(body.requestedToolCall);
    if (isAiInvoked && !hasPermission(role, "ai:invoke")) {
      throw new HttpError(403, "Your role cannot invoke AI models in this room.", "FORBIDDEN");
    }

    let citations: CitationItem[] = [];
    if (isAiInvoked) {
      const quota = await checkDailyQuota(room.workspaceId, room.id, user.id, room.dailyTokenLimit);
      if (!quota.allowed) {
        throw new HttpError(429, quota.reason ?? "Daily quota exceeded", "QUOTA_EXCEEDED");
      }
      if (body.useRag && activePersona?.ragEnabled !== false) {
        citations = await retrieveRoomCitations({
          workspaceId: room.workspaceId, roomId: room.id, userId: user.id,
          query: body.content, includePrivate: body.isWhisper, resourceId: body.resourceId,
        });
      }
    }
    let image: { mimeType: string; data: string } | undefined;
    if (body.resourceId && !citations.length && targetAliases.length && body.useRag && activePersona?.ragEnabled !== false) {
      const file = await readResource(room.workspaceId, room.id, body.resourceId, body.isWhisper ? user.id : undefined);
      if (file.image && targetAliases.every((alias) => !resolveModel(alias).isDemo)) {
        image = { mimeType: file.image, data: file.bytes.toString("base64") };
      } else if (file.pdf && targetAliases.every((alias) => resolveModel(alias).provider === "gemini")) {
        image = { mimeType: "application/pdf", data: file.bytes.toString("base64") };
      } else if (file.pdf) {
        throw new HttpError(400, "Scanned PDFs without embedded text require Gemini.", "UNSUPPORTED_MODEL_FOR_PDF");
      }
    }
    if (body.resourceId && !citations.length && !image) {
      throw new HttpError(400, "Source unavailable. Check access and choose a model with sources enabled.", "MISSING_SOURCE");
    }

    // Persist human prompt message immediately
    const [userMsg] = await db
      .insert(messages)
      .values({
        workspaceId: room.workspaceId,
        roomId: room.id,
        authorUserId: user.id,
        metadata: { replyToId: body.replyToId, resourceId: body.resourceId },
        role: "user",
        personaSlug: activePersona?.slug ?? null,
        content: body.content.trim(),
        isWhisper: body.isWhisper,
        whisperOwnerId: body.isWhisper ? user.id : null,
        status: "complete",
        tokenCount: Math.max(1, Math.ceil(body.content.length / 4)),
      })
      .returning();

    const userMsgPayload = {
      ...userMsg!,
      authorName: user.displayName,
      authorHandle: user.handle,
      authorColor: user.avatarColor,
      reactions: [],
    };

    await broadcastEvent(
      room.workspaceId,
      room.id,
      {
        type: "message:created",
        roomId: room.id,
        workspaceId: room.workspaceId,
        payload: userMsgPayload,
      },
      { whisperOwnerId: body.isWhisper ? user.id : null },
    );

    // Pure human-to-human message (no AI mention / no tool call)
    if (!isAiInvoked) {
      return new Response(JSON.stringify({ ok: true, userMessage: userMsgPayload, aiTriggered: false }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }

    // Stream response via unbuffered SSE on Node.js runtime (Fluid Compute compatible)
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          try {
            controller.enqueue(sseFrame(event, data));
          } catch {
            // Client disconnected; continue persisting & broadcasting to room
          }
        };

        send("user_message", userMsgPayload);

        try {
          // 1. Check MCP Connectors accessible to this user
          const accessibleConnectors = await db
            .select()
            .from(mcpConnectors)
            .where(
              and(
                eq(mcpConnectors.workspaceId, room.workspaceId),
                eq(mcpConnectors.isEnabled, true),
                or(isNull(mcpConnectors.ownerUserId), eq(mcpConnectors.ownerUserId, user.id)),
              ),
            );

          const allowedConnectors = accessibleConnectors.filter((c) =>
            canAccessConnector(user.id, role as Role, c.ownerUserId) &&
            (!c.isBuiltinDemo || targetAliases.some((alias) => resolveModel(alias).isDemo) || body.requestedToolCall?.connectorId === c.id),
          );

          // 2. Check explicit OR natural-language MCP tool invocation
          const lower = body.content.toLowerCase();
          let pendingToolRequest = body.requestedToolCall ?? null;

          const demoConn = allowedConnectors.find((c) => c.isBuiltinDemo);
          if (!body.isWhisper && !pendingToolRequest && body.useMcpTools && demoConn) {
            if (/(create deployment ticket|deploy ticket|deployment ticket)/i.test(body.content)) {
              const envMatch = /\b(staging|production)\b/i.exec(body.content);
              const verMatch = /v\d+\.\d+\.\d+/i.exec(body.content);
              pendingToolRequest = {
                connectorId: demoConn.id,
                toolName: "create_deployment_ticket",
                arguments: {
                  service: "relaymesh-web",
                  environment: (envMatch?.[1]?.toLowerCase() as "staging" | "production") ?? "production",
                  version: verMatch?.[0] ?? "v0.1.0",
                  reason: body.content.slice(0, 140),
                },
              };
            } else if (/(search runbook|runbooks for|check runbook)/i.test(body.content)) {
              pendingToolRequest = {
                connectorId: demoConn.id,
                toolName: "search_runbooks",
                arguments: { query: lower.includes("rag") ? "rag" : lower.includes("hitl") ? "hitl" : "streaming" },
              };
            }
          }

          let toolContextNote = "";
          if (pendingToolRequest) {
            const connRow = allowedConnectors.find((c) => c.id === pendingToolRequest!.connectorId);
            if (!connRow) {
              send("error", { message: "Requested MCP connector not found or unauthorized." });
            } else {
              const connectorRecord: McpConnectorRecord = {
                id: connRow.id,
                workspaceId: connRow.workspaceId,
                ownerUserId: connRow.ownerUserId,
                name: connRow.name,
                slug: connRow.slug,
                transport: connRow.transport as "streamable_http" | "stdio",
                endpointUrl: connRow.endpointUrl,
                headersEncrypted: connRow.headersEncrypted,
                isBuiltinDemo: connRow.isBuiltinDemo,
                toolPolicies: connRow.toolPolicies ?? {},
              };
              const toolDef = (connRow.cachedTools ?? []).find((t) => t.name === pendingToolRequest!.toolName);
              const riskLevel = classifyToolRisk(
                pendingToolRequest.toolName,
                connRow.toolPolicies ?? {},
                toolDef ? { readOnlyHint: toolDef.riskLevel === "read_only", destructiveHint: toolDef.riskLevel === "mutating" } : undefined,
              );

              if (riskLevel === "mutating") {
                const [gateMsg] = await db
                  .insert(messages)
                  .values({
                    workspaceId: room.workspaceId,
                    roomId: room.id,
                    parentMessageId: userMsg!.id,
                    role: "assistant",
                    modelId: targetAliases[0] ?? null,
                    providerId: connRow.isBuiltinDemo ? "demo" : "mcp",
                    content: `Action paused for **Human-in-the-Loop (HITL) approval**: requesting \`${pendingToolRequest.toolName}\` on **${connRow.name}**. An Admin or Owner must approve before execution.`,
                    isWhisper: body.isWhisper,
                    whisperOwnerId: body.isWhisper ? user.id : null,
                    status: "complete",
                    tokenCount: 28,
                    metadata: { hitlPending: true },
                  })
                  .returning();

                const [approval] = await db
                  .insert(toolApprovals)
                  .values({
                    workspaceId: room.workspaceId,
                    roomId: room.id,
                    messageId: gateMsg!.id,
                    connectorId: connRow.id,
                    invokerUserId: user.id,
                    toolName: pendingToolRequest.toolName,
                    arguments: pendingToolRequest.arguments,
                    riskLevel: "mutating",
                    status: "pending",
                    requiredRole: "admin",
                  })
                  .returning();

                await logAuditEvent({
                  workspaceId: room.workspaceId,
                  roomId: room.id,
                  actorUserId: user.id,
                  action: "mcp.tool_approval_requested",
                  targetType: "tool_approval",
                  targetId: approval!.id,
                  metadata: {
                    connector: connRow.name,
                    toolName: pendingToolRequest.toolName,
                    riskLevel,
                  },
                });

                const approvalEventPayload = {
                  ...approval!,
                  connectorName: connRow.name,
                };

                await broadcastEvent(room.workspaceId, room.id, {
                  type: "message:created",
                  roomId: room.id,
                  workspaceId: room.workspaceId,
                  payload: { ...gateMsg!, reactions: [] },
                });
                await broadcastEvent(room.workspaceId, room.id, {
                  type: "tool:approval",
                  roomId: room.id,
                  workspaceId: room.workspaceId,
                  payload: approvalEventPayload,
                });

                send("tool_approval", approvalEventPayload);
                send("done", { ok: true, hitlPaused: true, approvalId: approval!.id });
                return;
              } else {
                // Read-only tool runs automatically and logs to audit trail
                const result = await executeConnectorTool(
                  connectorRecord,
                  pendingToolRequest.toolName,
                  pendingToolRequest.arguments,
                );
                await db.insert(toolApprovals).values({
                  workspaceId: room.workspaceId,
                  roomId: room.id,
                  messageId: userMsg!.id,
                  connectorId: connRow.id,
                  invokerUserId: user.id,
                  toolName: pendingToolRequest.toolName,
                  arguments: pendingToolRequest.arguments,
                  riskLevel: "read_only",
                  status: "executed",
                  requiredRole: "member",
                  result,
                  executedAt: new Date(),
                });
                await logAuditEvent({
                  workspaceId: room.workspaceId,
                  roomId: room.id,
                  actorUserId: user.id,
                  action: "mcp.read_tool_executed",
                  targetType: "mcp_connector",
                  targetId: connRow.id,
                  metadata: { toolName: pendingToolRequest.toolName },
                });
                toolContextNote = `Executed read-only MCP tool \`${pendingToolRequest.toolName}\`:\n\`\`\`json\n${JSON.stringify(result, null, 2).slice(0, 1200)}\n\`\`\``;
              }
            }
          }

          // 4. Load recent history with speaker attribution (respecting whisper scope)
          const historyRows = await db
            .select({
              id: messages.id,
              role: messages.role,
              content: messages.content,
              modelId: messages.modelId,
              personaSlug: messages.personaSlug,
              authorDisplayName: users.displayName,
              authorHandle: users.handle,
              isWhisper: messages.isWhisper,
              whisperOwnerId: messages.whisperOwnerId,
            })
            .from(messages)
            .leftJoin(users, eq(messages.authorUserId, users.id))
            .where(
              and(
                eq(messages.workspaceId, room.workspaceId),
                eq(messages.roomId, room.id),
                eq(messages.status, "complete"),
                sql`(${messages.createdAt}, ${messages.id}) <= (SELECT created_at, id FROM messages
                  WHERE id = ${userMsg!.id} AND workspace_id = ${room.workspaceId} AND room_id = ${room.id})`,
                sql`${messages.metadata}->>'sample' IS DISTINCT FROM 'true'`,
                targetAliases.some((alias) => resolveModel(alias).isDemo)
                  ? undefined : sql`${messages.providerId} IS DISTINCT FROM 'demo'`,
                or(
                  eq(messages.isWhisper, false),
                  body.isWhisper ? eq(messages.whisperOwnerId, user.id) : sql`false`,
                ),
              ),
            )
            .orderBy(asc(messages.createdAt), asc(messages.id));

          const availableTools = allowedConnectors.flatMap((c) =>
            (c.cachedTools ?? []).map((t) => ({
              name: `${c.slug}.${t.name}`,
              description: t.description,
              riskLevel: t.riskLevel,
            })),
          );

          const builtPrompt = buildSpeakerAttributedPrompt({
            projectInstructions: ws.instructions,
            roomName: room.name,
            roomDescription: room.description,
            rollingSummary: room.summaryText,
            personaPrompt: activePersona?.systemPrompt ?? null,
            citations,
            availableTools,
            history: historyRows.map((h) => ({
              role: h.role as "user" | "assistant" | "system" | "tool",
              content: body.replyToId && h.id === userMsg!.id
                ? `Replying to: “${quoted}”\n${h.content}` : h.content,
              modelId: h.modelId,
              personaSlug: h.personaSlug,
              authorDisplayName: h.authorDisplayName,
              authorHandle: h.authorHandle,
            })),
          });

          // 5. Determine if Side-by-Side Model Arena (2+ models)
          const isArena = targetAliases.length >= 2 && !body.isWhisper;
          let arenaSessionId: string | null = null;
          if (isArena) {
            const [arena] = await db
              .insert(arenaSessions)
              .values({
                workspaceId: room.workspaceId,
                roomId: room.id,
                promptMessageId: userMsg!.id,
                candidateMessageIds: [],
                votes: {},
                createdBy: user.id,
              })
              .returning();
            arenaSessionId = arena!.id;
          }

          const candidateIds: string[] = [];

          for (const modelAlias of targetAliases.slice(0, 3)) {
            const modelDef = resolveModel(modelAlias);
            const [assistantMsg] = await db
              .insert(messages)
              .values({
                workspaceId: room.workspaceId,
                roomId: room.id,
                parentMessageId: userMsg!.id,
                role: "assistant",
                modelId: modelDef.alias,
                providerId: modelDef.provider,
                personaSlug: activePersona?.slug ?? null,
                content: "",
                isWhisper: body.isWhisper,
                whisperOwnerId: body.isWhisper ? user.id : null,
                status: "streaming",
                citations,
                arenaSessionId,
              })
              .returning();

            candidateIds.push(assistantMsg!.id);

            const lockTarget = body.isWhisper
              ? true
              : await waitForTurnLock({
                  workspaceId: room.workspaceId,
                  roomId: room.id,
                  messageId: assistantMsg!.id,
                  invokerUserId: user.id,
                  invokerName: user.displayName,
                  modelId: modelDef.alias,
                  promptPreview: body.content,
                });

            if (!lockTarget) {
              await db
                .update(messages)
                .set({ content: "Turn queue timed out waiting for previous stream.", status: "error" })
                .where(eq(messages.id, assistantMsg!.id));
              continue;
            }

            await broadcastEvent(
              room.workspaceId,
              room.id,
              {
                type: "message:created",
                roomId: room.id,
                workspaceId: room.workspaceId,
                payload: { ...assistantMsg!, reactions: [] },
              },
              { whisperOwnerId: body.isWhisper ? user.id : null },
            );
            send("assistant_start", { messageId: assistantMsg!.id, modelId: modelDef.alias, arenaSessionId });

            let assembled = toolContextNote ? `${toolContextNote}\n\n` : "";
            let seq = 0;
            let lastDbFlush = Date.now();
            let lastBroadcastFlush = 0;
            let lastCancelCheck = 0;
            let cachedCancelled = false;

            const shouldCancelThrottled = body.isWhisper
              ? undefined
              : async () => {
                  if (cachedCancelled) return true;
                  const now = Date.now();
                  if (now - lastCancelCheck < 1500) return false;
                  lastCancelCheck = now;
                  cachedCancelled = await isCancelRequested(room.id, assistantMsg!.id);
                  return cachedCancelled;
                };

            try {
              const gen = await generateStreamingResponse({
                workspaceId: room.workspaceId,
                roomId: room.id,
                userId: user.id,
                requestedModelAlias: modelAlias,
                availableModels: available,
                systemPrompt: builtPrompt.systemPrompt,
                messages: builtPrompt.messages,
                image,
                userPrompt: body.content,
                citations,
                personaSlug: activePersona?.slug ?? null,
                simulateRateLimitOnPrimary: body.simulateRateLimitOnPrimary,
                shouldCancel: shouldCancelThrottled,
                onChunk: (delta) => {
                  assembled += delta;
                  seq += 1;
                  send("chunk", {
                    messageId: assistantMsg!.id,
                    seq,
                    delta,
                    content: assembled,
                  });
                  const now = Date.now();
                  if (now - lastBroadcastFlush >= 180) {
                    lastBroadcastFlush = now;
                    void broadcastEvent(
                      room.workspaceId,
                      room.id,
                      {
                        type: "message:chunk",
                        roomId: room.id,
                        workspaceId: room.workspaceId,
                        payload: { messageId: assistantMsg!.id, seq, delta, content: assembled },
                      },
                      { whisperOwnerId: body.isWhisper ? user.id : null },
                    ).catch(() => {});
                  }
                  if (now - lastDbFlush >= 800) {
                    lastDbFlush = now;
                    void db
                      .update(messages)
                      .set({ content: assembled, updatedAt: new Date() })
                      .where(eq(messages.id, assistantMsg!.id))
                      .catch(() => {});
                  }
                },
              });

              const finalStatus = gen.cancelled ? "cancelled" : "complete";
              const finalContent = assembled || gen.content;

              await db
                .update(messages)
                .set({
                  content: finalContent,
                  modelId: gen.modelId,
                  providerId: gen.providerId,
                  status: finalStatus,
                  tokenCount: gen.outputTokens,
                  citations,
                  metadata: {
                    fallbackFrom: gen.fallbackFrom,
                    keySource: gen.keySource,
                    inputTokens: gen.inputTokens,
                  },
                  updatedAt: new Date(),
                })
                .where(eq(messages.id, assistantMsg!.id));

              await broadcastEvent(
                room.workspaceId,
                room.id,
                {
                  type: "message:complete",
                  roomId: room.id,
                  workspaceId: room.workspaceId,
                  payload: {
                    messageId: assistantMsg!.id,
                    status: finalStatus,
                    content: finalContent,
                    tokenCount: gen.outputTokens,
                    citations,
                    modelId: gen.modelId,
                    fallbackFrom: gen.fallbackFrom,
                  },
                },
                { whisperOwnerId: body.isWhisper ? user.id : null },
              );

              send("assistant_complete", {
                messageId: assistantMsg!.id,
                status: finalStatus,
                modelId: gen.modelId,
                fallbackFrom: gen.fallbackFrom,
                tokenCount: gen.outputTokens,
                citations,
              });

              // Extract artifacts automatically into shared split canvas
              if (!body.isWhisper) {
                const extracted = extractArtifactsFromMarkdown(finalContent);
                for (const art of extracted) {
                  const [savedArt] = await db
                    .insert(artifacts)
                    .values({
                      workspaceId: room.workspaceId,
                      roomId: room.id,
                      messageId: assistantMsg!.id,
                      title: art.title,
                      kind: art.kind,
                      language: art.language,
                      content: art.content,
                      version: 1,
                      createdBy: user.id,
                    })
                    .returning();
                  await broadcastEvent(room.workspaceId, room.id, {
                    type: "artifact:updated",
                    roomId: room.id,
                    workspaceId: room.workspaceId,
                    payload: savedArt!,
                  });
                }
              }
            } catch (genErr) {
              const rawMsg =
                genErr instanceof Error ? genErr.message : "Provider streaming failed";
              const safeMsg = rawMsg
                .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
                .replace(/AQ\.[0-9A-Za-z._-]{10,}/g, "[REDACTED_KEY]")
                .replace(/sk-[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
                .replace(/gsk_[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]");
              const errorContent = assembled
                ? `${assembled}\n\n**Error:** ${safeMsg}`
                : `⚠️ **${modelDef.shortLabel} could not respond:** ${safeMsg}`;

              console.error("[Model Stream Error]", modelDef.alias, safeMsg);

              await db
                .update(messages)
                .set({
                  content: errorContent,
                  status: "error",
                  metadata: { error: safeMsg },
                  updatedAt: new Date(),
                })
                .where(eq(messages.id, assistantMsg!.id))
                .catch(() => {});

              await broadcastEvent(
                room.workspaceId,
                room.id,
                {
                  type: "message:complete",
                  roomId: room.id,
                  workspaceId: room.workspaceId,
                  payload: {
                    messageId: assistantMsg!.id,
                    status: "error",
                    content: errorContent,
                    tokenCount: 0,
                    citations,
                    modelId: modelDef.alias,
                    fallbackFrom: null,
                  },
                },
                { whisperOwnerId: body.isWhisper ? user.id : null },
              ).catch(() => {});

              send("error", {
                messageId: assistantMsg!.id,
                message: safeMsg,
              });
              send("assistant_complete", {
                messageId: assistantMsg!.id,
                status: "error",
                modelId: modelDef.alias,
                fallbackFrom: null,
                tokenCount: 0,
                citations,
              });
            } finally {
              if (!body.isWhisper) {
                await releaseRoomStreamLock(room.workspaceId, room.id, assistantMsg!.id);
              }
            }
          }

          if (arenaSessionId && candidateIds.length > 0) {
            await db
              .update(arenaSessions)
              .set({ candidateMessageIds: candidateIds })
              .where(eq(arenaSessions.id, arenaSessionId));
            await broadcastEvent(room.workspaceId, room.id, {
              type: "arena:updated",
              roomId: room.id,
              workspaceId: room.workspaceId,
              payload: { arenaSessionId, votes: {}, promotedMessageId: null },
            });
          }

          send("done", { ok: true, arenaSessionId });
        } catch (err) {
          console.error("[Stream Error]", err instanceof Error ? err.message : err);
          send("error", { message: err instanceof Error ? err.message : "Streaming failed" });
        } finally {
          try {
            controller.close();
          } catch {
            // Already closed by abort/disconnect
          }
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
