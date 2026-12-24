import { eq, and } from "drizzle-orm";
import {
  chunkDocument,
  computeDeterministicEmbedding,
  encryptSecret,
  formatVectorLiteral,
  hashPassword,
} from "@relaymesh/shared";
import { DEMO_MCP_TOOL_METADATA } from "@relaymesh/mcp-test-server";
import { getDb, getPool, closeDb } from "./index";
import {
  users,
  workspaces,
  workspaceMembers,
  rooms,
  roomMembers,
  personas,
  resources,
  resourceChunks,
  mcpConnectors,
  messages,
  arenaSessions,
  artifacts,
  streamLocks,
  auditLogs,
} from "./schema";
import { getEnv } from "@/lib/env";

async function ensureUser(params: {
  email: string;
  password: string;
  displayName: string;
  handle: string;
  avatarColor: string;
}) {
  const db = getDb();
  const [existing] = await db.select().from(users).where(eq(users.email, params.email));
  if (existing) return existing;
  const [created] = await db
    .insert(users)
    .values({
      email: params.email,
      passwordHash: hashPassword(params.password),
      displayName: params.displayName,
      handle: params.handle,
      avatarColor: params.avatarColor,
    })
    .returning();
  return created!;
}

async function seedKnowledgeDoc(params: {
  workspaceId: string;
  roomId: string;
  uploadedBy: string;
  title: string;
  filename: string;
  content: string;
}) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(resources)
    .where(and(eq(resources.roomId, params.roomId), eq(resources.filename, params.filename)));
  if (existing) return existing;

  const chunks = chunkDocument(params.content);
  const [resource] = await db
    .insert(resources)
    .values({
      workspaceId: params.workspaceId,
      roomId: params.roomId,
      uploadedBy: params.uploadedBy,
      title: params.title,
      filename: params.filename,
      mimeType: "text/markdown",
      sizeBytes: Buffer.byteLength(params.content, "utf8"),
      storageKey: `inline://${params.roomId}/${params.filename}`,
      visibility: "room",
      rawContentFallback: params.content,
      chunkCount: chunks.length,
      status: "ready",
    })
    .returning();

  const pool = getPool();
  for (const ch of chunks) {
    const embedding = computeDeterministicEmbedding(
      `${params.title} ${ch.heading ?? ""} ${ch.content}`,
    );
    await pool.query(
      `INSERT INTO resource_chunks
        (workspace_id, room_id, resource_id, chunk_index, heading, content, token_count, embedding, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector, $9::jsonb)`,
      [
        params.workspaceId,
        params.roomId,
        resource!.id,
        ch.index,
        ch.heading,
        ch.content,
        ch.tokenCount,
        formatVectorLiteral(embedding),
        JSON.stringify({ filename: params.filename, title: params.title }),
      ],
    );
  }
  return resource!;
}

async function seed() {
  const db = getDb();
  const env = getEnv();

  const admin = await ensureUser({
    email: "admin@relaymesh.dev",
    password: process.env.SEED_ADMIN_PASSWORD ?? "RelayAdmin!2026",
    displayName: "Rakesh Admin",
    handle: "rakesh",
    avatarColor: "#0F766E",
  });

  const maya = await ensureUser({
    email: "maya@relaymesh.dev",
    password: process.env.SEED_MEMBER_PASSWORD ?? "RelayMember!2026",
    displayName: "Maya Lin",
    handle: "maya",
    avatarColor: "#2563EB",
  });

  let [ws] = await db.select().from(workspaces).where(eq(workspaces.slug, "relaymesh-hq"));
  if (!ws) {
    [ws] = await db
      .insert(workspaces)
      .values({
        name: "RelayMesh HQ",
        slug: "relaymesh-hq",
        description: "Open-source multiplayer AI engineering workspace",
        defaultModel: "demo-gemini",
        summaryModel: "demo-groq",
        dailyTokenLimit: 500_000,
        dailyRequestLimit: 1_000,
        cooldownSeconds: 0,
        createdBy: admin.id,
      })
      .returning();
  }

  await db
    .insert(workspaceMembers)
    .values([
      { workspaceId: ws!.id, userId: admin.id, role: "owner" },
      { workspaceId: ws!.id, userId: maya.id, role: "member" },
    ])
    .onConflictDoNothing();

  const ensureRoom = async (slug: string, name: string, description: string) => {
    const [existing] = await db
      .select()
      .from(rooms)
      .where(and(eq(rooms.workspaceId, ws!.id), eq(rooms.slug, slug)));
    if (existing) return existing;
    const [created] = await db
      .insert(rooms)
      .values({
        workspaceId: ws!.id,
        slug,
        name,
        description,
        isPrivate: false,
        dailyTokenLimit: 200_000,
        createdBy: admin.id,
      })
      .returning();
    await db
      .insert(roomMembers)
      .values([
        { roomId: created!.id, userId: admin.id, role: "owner" },
        { roomId: created!.id, userId: maya.id, role: "member" },
      ])
      .onConflictDoNothing();
    await db.insert(streamLocks).values({ roomId: created!.id, status: "idle", queue: [] }).onConflictDoNothing();
    return created!;
  };

  const archRoom = await ensureRoom(
    "architecture",
    "architecture",
    "System architecture, RAG isolation, multi-model Arena comparisons, and shared diagrams.",
  );
  const opsRoom = await ensureRoom(
    "release-ops",
    "release-ops",
    "Release checklists, incident runbooks, deployment approvals (MCP HITL), and postmortems.",
  );

  // Seed personas
  const defaultPersonas = [
    {
      slug: "architect",
      name: "Systems Architect",
      description: "Designs resilient distributed systems and emits Mermaid architecture diagrams.",
      systemPrompt:
        "You are a Principal Systems Architect. Provide concise trade-offs, security boundaries, failure modes, and a Mermaid diagram whenever architecture is discussed.",
      defaultModel: "demo-gemini",
      ragEnabled: true,
      allowedTools: ["search_runbooks"],
      avatarColor: "#0F766E",
    },
    {
      slug: "reviewer",
      name: "Security Reviewer",
      description: "Audits auth, tenant isolation, SSRF, XSS, and secret handling before launch.",
      systemPrompt:
        "You are a Staff Security Reviewer. Focus on RBAC bypasses, IDOR, SSRF, prompt injection, secret leakage, and HITL tool gating.",
      defaultModel: "demo-claude",
      ragEnabled: true,
      allowedTools: ["search_runbooks"],
      avatarColor: "#C2410C",
    },
    {
      slug: "tutor",
      name: "Pair Tutor",
      description: "Breaks down complex engineering topics clearly with worked code examples.",
      systemPrompt:
        "You are an encouraging technical tutor collaborating with a study squad. Explain concepts step by step with concrete examples.",
      defaultModel: "demo-gpt",
      ragEnabled: true,
      allowedTools: [],
      avatarColor: "#047857",
    },
  ];

  for (const p of defaultPersonas) {
    await db
      .insert(personas)
      .values({
        workspaceId: ws!.id,
        roomId: null,
        slug: p.slug,
        name: p.name,
        description: p.description,
        systemPrompt: p.systemPrompt,
        defaultModel: p.defaultModel,
        ragEnabled: p.ragEnabled,
        allowedTools: p.allowedTools,
        avatarColor: p.avatarColor,
        createdBy: admin.id,
      })
      .onConflictDoNothing();
  }

  // Seed RAG documents strictly isolated per room
  await seedKnowledgeDoc({
    workspaceId: ws!.id,
    roomId: archRoom.id,
    uploadedBy: admin.id,
    title: "RelayMesh Architecture Spec",
    filename: "architecture-spec.md",
    content: `# RelayMesh Streaming & Multi-Tenant Architecture

## Serverless Streaming Guarantee
RelayMesh runs every LLM streaming endpoint on the Node.js runtime (Fluid Compute compatible) with unbuffered ReadableStream SSE responses. It sets Cache-Control: no-cache, no-transform and X-Accel-Buffering: no so reverse proxies never buffer tokens.

## Realtime Fan-Out Contract
When a member invokes @gemini, @gpt, @claude, or @demo-gemini, the backend runs a single LLM invocation, acquires a per-room stream lock in stream_locks, persists deltas, and fans out chunks identically to all connected clients via Supabase Realtime Broadcast (cloud) or Redis Pub/Sub (Docker Compose).

## Hard RAG Isolation Policy
Every pgvector cosine similarity query MUST filter by BOTH workspace_id AND room_id. Cross-room retrieval is forbidden by design. Every retrieved chunk returns citation metadata including resource title, filename, heading, and exact chunk snippet.`,
  });

  await seedKnowledgeDoc({
    workspaceId: ws!.id,
    roomId: opsRoom.id,
    uploadedBy: admin.id,
    title: "Release Operations Secret Runbook",
    filename: "release-runbook-ops-only.md",
    content: `# Release Ops Deployment Checklist (OPS-ROOM-ONLY)

## Production Promotion Window
Production releases require canary verification on a Vercel Preview deployment and an approved deployment ticket via the MCP create_deployment_ticket tool. The internal launch code word for release-ops is COBALT-HARBOR-42.

## Secret Rotation Protocol
Rotate ENCRYPTION_KEY and SESSION_SECRET every 90 days. Verify zero plaintext BYOK keys appear in API payloads or application logs.`,
  });

  // Seed built-in Demo Streamable HTTP MCP Connector
  const [existingMcp] = await db
    .select()
    .from(mcpConnectors)
    .where(and(eq(mcpConnectors.workspaceId, ws!.id), eq(mcpConnectors.slug, "relaymesh-demo-mcp")));
  if (!existingMcp) {
    await db.insert(mcpConnectors).values({
      workspaceId: ws!.id,
      ownerUserId: null,
      name: "RelayMesh Demo MCP",
      slug: "relaymesh-demo-mcp",
      transport: "streamable_http",
      endpointUrl: `${env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "")}/api/mcp/demo`,
      headersEncrypted: encryptSecret(
        JSON.stringify({ "x-relaymesh-demo": env.MCP_DEMO_INTERNAL_SECRET }),
        env.ENCRYPTION_KEY,
      ),
      headersHint: "x-relaymesh-demo: ••••",
      isEnabled: true,
      isBuiltinDemo: true,
      toolPolicies: {
        search_runbooks: "read_only",
        create_deployment_ticket: "mutating",
      },
      cachedTools: DEMO_MCP_TOOL_METADATA,
      lastSyncedAt: new Date(),
    });
  }

  // Seed initial conversation & Arena + Artifact if empty
  const existingMsgs = await db
    .select()
    .from(messages)
    .where(eq(messages.roomId, archRoom.id));
  if (existingMsgs.length === 0) {
    const [welcomePrompt] = await db
      .insert(messages)
      .values({
        workspaceId: ws!.id,
        roomId: archRoom.id,
        authorUserId: admin.id,
        role: "user",
        content:
          "Welcome to RelayMesh HQ! @demo-gemini @demo-claude compare our serverless streaming architecture and include a Mermaid flow diagram.",
        status: "complete",
        tokenCount: 24,
      })
      .returning();

    const [arena] = await db
      .insert(arenaSessions)
      .values({
        workspaceId: ws!.id,
        roomId: archRoom.id,
        promptMessageId: welcomePrompt!.id,
        candidateMessageIds: [],
        votes: {},
        createdBy: admin.id,
      })
      .returning();

    const geminiText = `Using **single-invocation fan-out** on Node.js Fluid Compute keeps token spend flat even when 12 teammates watch the same stream [1].

\`\`\`mermaid title="RelayMesh Live Fan-Out"
flowchart LR
  U1["Member A"] --> API["Next.js Streaming Route"]
  API --> LOCK["Per-Room Stream Lock"]
  LOCK --> LLM["BYOK / Fallback LLM Router"]
  LLM --> RT["Realtime Broadcast (Supabase / Redis)"]
  RT --> U1
  RT --> U2["Member B"]
\`\`\`

Every RAG search is strictly isolated to \`workspace_id + room_id\` before emitting inline citations [1].`;

    const claudeText = `From a **security & concurrency** standpoint, two invariants matter most:

1. **Turn Serialization:** \`stream_locks\` prevents interleaved responses when two members tag models simultaneously [1].
2. **Scoped Credentials & HITL:** Workspace vs. personal BYOK keys remain AES-256-GCM encrypted at rest, and mutating MCP tools pause until an Admin approves once.`;

    const [m1] = await db
      .insert(messages)
      .values({
        workspaceId: ws!.id,
        roomId: archRoom.id,
        parentMessageId: welcomePrompt!.id,
        role: "assistant",
        modelId: "demo-gemini",
        providerId: "demo",
        content: geminiText,
        status: "complete",
        tokenCount: 92,
        arenaSessionId: arena!.id,
        isPinned: true,
        citations: [
          {
            index: 1,
            resourceId: (await db.select().from(resources).where(eq(resources.roomId, archRoom.id)))[0]!.id,
            resourceTitle: "RelayMesh Architecture Spec",
            filename: "architecture-spec.md",
            chunkId: "seed-chunk-1",
            chunkIndex: 0,
            heading: "Serverless Streaming Guarantee",
            snippet:
              "RelayMesh runs every LLM streaming endpoint on the Node.js runtime (Fluid Compute compatible) with unbuffered ReadableStream SSE responses.",
            score: 0.94,
          },
        ],
      })
      .returning();

    const [m2] = await db
      .insert(messages)
      .values({
        workspaceId: ws!.id,
        roomId: archRoom.id,
        parentMessageId: welcomePrompt!.id,
        role: "assistant",
        modelId: "demo-claude",
        providerId: "demo",
        content: claudeText,
        status: "complete",
        tokenCount: 68,
        arenaSessionId: arena!.id,
      })
      .returning();

    await db
      .update(arenaSessions)
      .set({
        candidateMessageIds: [m1!.id, m2!.id],
        votes: { [m1!.id]: [admin.id] },
      })
      .where(eq(arenaSessions.id, arena!.id));

    await db.insert(artifacts).values({
      workspaceId: ws!.id,
      roomId: archRoom.id,
      messageId: m1!.id,
      title: "RelayMesh Live Fan-Out",
      kind: "mermaid",
      language: "mermaid",
      content: `flowchart LR
  U1["Member A"] --> API["Next.js Streaming Route"]
  API --> LOCK["Per-Room Stream Lock"]
  LOCK --> LLM["BYOK / Fallback LLM Router"]
  LLM --> RT["Realtime Broadcast (Supabase / Redis)"]
  RT --> U1
  RT --> U2["Member B"]`,
      version: 1,
      createdBy: admin.id,
    });

    await db.insert(messages).values({
      workspaceId: ws!.id,
      roomId: opsRoom.id,
      authorUserId: maya.id,
      role: "user",
      content:
        "Ready for v0.1.0 release checks. Use the MCP Inspector or ask `@demo-gemini create deployment ticket for relaymesh-web v0.1.0 production` to test HITL approval!",
      status: "complete",
      tokenCount: 28,
    });

    await db.insert(auditLogs).values({
      workspaceId: ws!.id,
      roomId: archRoom.id,
      actorUserId: admin.id,
      action: "workspace.seeded",
      targetType: "workspace",
      targetId: ws!.id,
      metadata: { demoMode: true, rooms: ["architecture", "release-ops"] },
    });
  }

  console.log("Seed complete:", {
    workspace: ws!.slug,
    rooms: [archRoom.slug, opsRoom.slug],
    admin: admin.email,
    member: maya.email,
  });
}

seed()
  .then(() => closeDb())
  .catch(async (err) => {
    console.error("Seed failed:", err);
    await closeDb();
    process.exit(1);
  });
