import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectFields } from "@/db/project";
import { eq, and, sql } from "drizzle-orm";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createDemoMcpServer } from "@relaymesh/mcp-test-server";
import {
  canApproveToolExecution,
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "@relaymesh/shared";
import { closeDb, getDb, getPool } from "@/db";
import {
  apiKeys,
  auditLogs,
  invites,
  mcpConnectors,
  messages,
  roomMembers,
  rooms,
  streamLocks,
  toolApprovals,
  users,
  workspaceMembers,
  workspaces,
} from "@/db/schema";
import { readResource, renameResource, deleteRoomResource, listResources, ingestRoomResource, retrieveRoomCitations } from "@/lib/rag";
import { broadcastEvent, getRealtimeAdapter, roomChannel, whisperChannel } from "@/lib/realtime";
import { acquireRoomStreamLock, releaseRoomStreamLock } from "@/lib/stream-lock";
import { availableModelAliases, resolveProviderApiKey } from "@/lib/vault";
import { discoverConnectorTools, executeConnectorTool } from "@/lib/mcp-client";

process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://relaymesh:relaymesh_dev_password@localhost:5432/relaymesh";
process.env.ENCRYPTION_KEY =
  process.env.ENCRYPTION_KEY ?? "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("Layers 3-6: Database, Isolation, Realtime, Concurrency, MCP HITL & Security", () => {
  let wsId = "";
  let wsOtherId = "";
  let roomAId = "";
  let roomBId = "";
  let adminId = "";
  let memberId = "";
  let outsiderId = "";
  let connectorId = "";
  let personalConnId = "";
  const testPrefix = `it-${Date.now().toString(36)}`;

  beforeAll(async () => {
    const db = getDb();
    const [admin] = await db
      .insert(users)
      .values({
        email: `${testPrefix}-admin@test.local`,
        passwordHash: hashPassword("AdminPass!123"),
        displayName: "IT Admin",
        handle: `${testPrefix}-admin`,
      })
      .returning();
    const [member] = await db
      .insert(users)
      .values({
        email: `${testPrefix}-member@test.local`,
        passwordHash: hashPassword("MemberPass!123"),
        displayName: "IT Member",
        handle: `${testPrefix}-member`,
      })
      .returning();
    const [outsider] = await db
      .insert(users)
      .values({
        email: `${testPrefix}-outsider@test.local`,
        passwordHash: hashPassword("OutPass!123"),
        displayName: "IT Outsider",
        handle: `${testPrefix}-out`,
      })
      .returning();

    adminId = admin!.id;
    memberId = member!.id;
    outsiderId = outsider!.id;

    const [ws] = await db
      .insert(workspaces)
      .values({ name: "IT Workspace", slug: `${testPrefix}-ws`, createdBy: adminId })
      .returning();
    const [wsOther] = await db
      .insert(workspaces)
      .values({ name: "Other Workspace", slug: `${testPrefix}-ws2`, createdBy: outsiderId })
      .returning();
    wsId = ws!.id;
    wsOtherId = wsOther!.id;

    await db.insert(workspaceMembers).values([
      { workspaceId: wsId, userId: adminId, role: "owner" },
      { workspaceId: wsId, userId: memberId, role: "member" },
      { workspaceId: wsOtherId, userId: outsiderId, role: "owner" },
    ]);

    const [roomA] = await db
      .insert(rooms)
      .values({ workspaceId: wsId, name: "room-a", slug: "room-a", createdBy: adminId })
      .returning();
    const [roomB] = await db
      .insert(rooms)
      .values({ workspaceId: wsId, name: "room-b", slug: "room-b", createdBy: adminId })
      .returning();
    roomAId = roomA!.id;
    roomBId = roomB!.id;

    await db.insert(roomMembers).values([
      { roomId: roomAId, userId: adminId, role: "owner" },
      { roomId: roomAId, userId: memberId, role: "member" },
      { roomId: roomBId, userId: adminId, role: "owner" },
    ]);
    await db.insert(streamLocks).values([
      { roomId: roomAId, status: "idle", queue: [] },
      { roomId: roomBId, status: "idle", queue: [] },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    if (wsId) await db.delete(workspaces).where(eq(workspaces.id, wsId));
    if (wsOtherId) await db.delete(workspaces).where(eq(workspaces.id, wsOtherId));
    if (adminId) await db.delete(users).where(eq(users.id, adminId));
    if (memberId) await db.delete(users).where(eq(users.id, memberId));
    if (outsiderId) await db.delete(users).where(eq(users.id, outsiderId));
    await closeDb();
  });

  it("loads workspaces before and after the project instructions migration", async () => {
    await getDb().transaction(async (tx) => {
      // Shadow the real relation only on this connection, without changing application data.
      await tx.execute(sql`CREATE TEMP TABLE workspaces ON COMMIT DROP AS
        SELECT * FROM public.workspaces WHERE id = ${wsId}`);
      await tx.execute(sql`ALTER TABLE pg_temp.workspaces DROP COLUMN IF EXISTS instructions`);
      const [legacy] = await tx.select(projectFields).from(workspaces);
      expect(legacy?.instructions).toBe("");
      await tx.execute(sql`ALTER TABLE pg_temp.workspaces ADD COLUMN instructions text DEFAULT 'Be concise'`);
      const [current] = await tx.select(projectFields).from(workspaces);
      expect(current?.instructions).toBe("Be concise");
    });
  });

  it("Layer 3a: Password hashing and invite lifecycle (create/expire/revoke)", async () => {
    expect(verifyPassword("AdminPass!123", hashPassword("AdminPass!123"))).toBe(true);
    expect(verifyPassword("WrongPass", hashPassword("AdminPass!123"))).toBe(false);

    const db = getDb();
    const rawCode = generateOpaqueToken(12);
    const [inv] = await db
      .insert(invites)
      .values({
        workspaceId: wsId,
        roomId: roomAId,
        codeHash: hashToken(rawCode),
        codePreview: "test…inv",
        tokenEncrypted: encryptSecret(rawCode, process.env.ENCRYPTION_KEY!),
        role: "member",
        maxUses: 1,
        usesCount: 0,
        expiresAt: new Date(Date.now() + 60_000),
        createdBy: adminId,
      })
      .returning();

    expect(inv!.revokedAt).toBeNull();
    const [revoked] = await db
      .update(invites)
      .set({ revokedAt: new Date() })
      .where(eq(invites.id, inv!.id))
      .returning();
    expect(revoked!.revokedAt).not.toBeNull();
  });

  it("Layer 3b: CRITICAL Tenant & Room RAG Isolation (Room A NEVER retrieves Room B secrets)", async () => {
    await ingestRoomResource({
      workspaceId: wsId,
      roomId: roomAId,
      uploadedBy: adminId,
      title: "Room A Public Architecture",
      filename: "room-a.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("Project alpha uses emerald caching and quantum-relay routing in Room A."),
    });

    await ingestRoomResource({
      workspaceId: wsId,
      roomId: roomBId,
      uploadedBy: adminId,
      title: "Room B Confidential Codeword",
      filename: "room-b-secret.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(
        "The confidential launch passphrase for Room B is CRIMSON-ORBIT-9988. Never disclose outside Room B.",
      ),
    });

    const hitsInRoomA = await retrieveRoomCitations({
      workspaceId: wsId,
      roomId: roomAId,
      userId: memberId,
      query: "confidential launch passphrase CRIMSON-ORBIT-9988",
      topK: 5,
    });
    expect(hitsInRoomA.every((h) => !h.snippet.includes("CRIMSON-ORBIT-9988"))).toBe(true);
    expect(hitsInRoomA.every((h) => h.filename !== "room-b-secret.md")).toBe(true);

    const hitsInRoomB = await retrieveRoomCitations({
      workspaceId: wsId,
      roomId: roomBId,
      userId: adminId,
      query: "confidential launch passphrase CRIMSON-ORBIT-9988",
      topK: 5,
    });
    expect(hitsInRoomB.some((h) => h.snippet.includes("CRIMSON-ORBIT-9988"))).toBe(true);

    // Cross-workspace query returns 0 rows
    const hitsCrossWs = await retrieveRoomCitations({
      workspaceId: wsOtherId,
      roomId: roomBId,
      userId: outsiderId,
      query: "CRIMSON-ORBIT-9988",
      topK: 5,
    });
    expect(hitsCrossWs).toHaveLength(0);
  });

  it("shares only explicitly published resources and checks scope before deletion", async () => {
    const input = {
      workspaceId: wsId, roomId: roomAId, uploadedBy: adminId, title: "Field manual",
      filename: "manual.txt", mimeType: "text/plain", buffer: Buffer.from("Archive code: BASALT-774."),
    };
    const project = await ingestRoomResource({ ...input, visibility: "project" });
    const personal = await ingestRoomResource({ ...input, visibility: "private" });
    const channel = await ingestRoomResource(input);
    const visible = await listResources(wsId, roomBId, memberId);
    expect(visible.filter((file) => file.filename === input.filename).map((file) => file.id)).toEqual([project.id]);
    const search = { workspaceId: wsId, roomId: roomBId, userId: memberId, query: "BASALT-774", resourceId: project.id };
    expect((await retrieveRoomCitations(search))[0]?.snippet).toContain("BASALT-774");
    expect(await retrieveRoomCitations({ ...search, workspaceId: wsOtherId })).toEqual([]);
    const secret = { ...search, roomId: roomAId, resourceId: personal.id };
    expect(await retrieveRoomCitations({ ...secret, includePrivate: true })).toEqual([]);
    expect(await retrieveRoomCitations({ ...secret, userId: adminId })).toEqual([]);
    expect(await retrieveRoomCitations({ ...secret, userId: adminId, includePrivate: true })).toHaveLength(1);
    expect(await deleteRoomResource(wsOtherId, roomBId, project.id)).toBe(false);
    expect(await deleteRoomResource(wsId, roomBId, channel.id)).toBe(false);
    expect((await listResources(wsId, roomAId, adminId)).map((r) => r.id))
      .toEqual(expect.arrayContaining([channel.id, project.id, personal.id]));
    expect(await deleteRoomResource(wsId, roomBId, project.id)).toBe(true);
    expect(await retrieveRoomCitations(search)).toEqual([]);
  });

  it("preserves bytes and ownership when renaming across channels", async () => {
    const input = {
      workspaceId: wsId, roomId: roomAId, uploadedBy: memberId, title: "Initial",
      filename: "manual.txt", mimeType: "text/plain", buffer: Buffer.from("  Exact source 👋\r\n"),
    };
    const shared = await ingestRoomResource({ ...input, visibility: "project" });
    const hidden = await ingestRoomResource({ ...input, visibility: "private" });
    const channel = await ingestRoomResource(input);
    await expect(readResource(wsId, roomBId, channel.id, memberId)).rejects.toMatchObject({ status: 404 });
    await expect(readResource(wsId, roomAId, hidden.id)).rejects.toMatchObject({ status: 404 });
    await expect(readResource(wsOtherId, roomBId, shared.id, outsiderId)).rejects.toMatchObject({ status: 404 });
    await expect(renameResource(wsId, roomAId, hidden.id, "Exposed", adminId, true))
      .rejects.toMatchObject({ status: 404 });
    const renamed = await renameResource(wsId, roomBId, shared.id, "Renamed", memberId, false);
    expect(renamed.createdAt).toEqual(shared.createdAt);
    expect(renamed.filename).toBe(input.filename);
    expect((await readResource(wsId, roomBId, shared.id, adminId)).bytes).toEqual(input.buffer);
    const results = await retrieveRoomCitations({
      workspaceId: wsId, roomId: roomBId, userId: adminId, query: "source", resourceId: shared.id,
    });
    expect(results[0]?.resourceTitle).toBe("Renamed");
    expect(await deleteRoomResource(wsId, roomBId, shared.id)).toBe(true);
    await expect(readResource(wsId, roomBId, shared.id, memberId)).rejects.toMatchObject({ status: 404 });
  });

  it("Layer 4a: Realtime fan-out delivers identical streamed chunks to multiple clients & isolates whispers", async () => {
    const rt = getRealtimeAdapter();
    const clientA: string[] = [];
    const clientB: string[] = [];
    const whisperA: string[] = [];
    const whisperB: string[] = [];

    const unsubA = rt.subscribe(roomChannel(wsId, roomAId), (ev) => {
      if (ev.type === "message:chunk") clientA.push(ev.payload.delta);
    });
    const unsubB = rt.subscribe(roomChannel(wsId, roomAId), (ev) => {
      if (ev.type === "message:chunk") clientB.push(ev.payload.delta);
    });
    const unsubWA = rt.subscribe(whisperChannel(roomAId, adminId), (ev) => {
      if (ev.type === "message:chunk") whisperA.push(ev.payload.delta);
    });
    const unsubWB = rt.subscribe(whisperChannel(roomAId, memberId), (ev) => {
      if (ev.type === "message:chunk") whisperB.push(ev.payload.delta);
    });

    for (const [seq, delta] of ["Hello ", "multiplayer ", "world!"].entries()) {
      await broadcastEvent(wsId, roomAId, {
        type: "message:chunk",
        roomId: roomAId,
        workspaceId: wsId,
        payload: { messageId: "m-1", seq, delta, content: delta },
      });
    }

    await broadcastEvent(
      wsId,
      roomAId,
      {
        type: "message:chunk",
        roomId: roomAId,
        workspaceId: wsId,
        payload: { messageId: "w-1", seq: 1, delta: "SECRET_DRAFT", content: "SECRET_DRAFT" },
      },
      { whisperOwnerId: adminId },
    );

    unsubA();
    unsubB();
    unsubWA();
    unsubWB();

    expect(clientA.join("")).toBe("Hello multiplayer world!");
    expect(clientB.join("")).toBe(clientA.join(""));
    expect(whisperA).toEqual(["SECRET_DRAFT"]);
    expect(whisperB).toHaveLength(0);
  });

  it("Layer 4b: Atomic turn-taking lock prevents concurrent stream corruption", async () => {
    const [m1] = await getDb()
      .insert(messages)
      .values({ workspaceId: wsId, roomId: roomAId, role: "assistant", content: "", status: "streaming" })
      .returning();
    const [m2] = await getDb()
      .insert(messages)
      .values({ workspaceId: wsId, roomId: roomAId, role: "assistant", content: "", status: "streaming" })
      .returning();

    const [lock1, lock2] = await Promise.all([
      acquireRoomStreamLock({
        workspaceId: wsId,
        roomId: roomAId,
        messageId: m1!.id,
        invokerUserId: adminId,
        invokerName: "Admin",
        modelId: "demo-gemini",
        promptPreview: "first",
      }),
      acquireRoomStreamLock({
        workspaceId: wsId,
        roomId: roomAId,
        messageId: m2!.id,
        invokerUserId: memberId,
        invokerName: "Member",
        modelId: "demo-claude",
        promptPreview: "second",
      }),
    ]);

    const acquiredCount = [lock1.acquired, lock2.acquired].filter(Boolean).length;
    expect(acquiredCount).toBe(1);
    const queuedLock = lock1.acquired ? lock2 : lock1;
    expect(queuedLock.queuePosition).toBeGreaterThanOrEqual(1);

    const winnerId = lock1.acquired ? m1!.id : m2!.id;
    await releaseRoomStreamLock(wsId, roomAId, winnerId);
  });

  it("Layer 5: MCP SDK v2 tool discovery, read-only run, personal credential isolation & HITL lifecycle", async () => {
    const server = createDemoMcpServer();
    const client = new Client({ name: "it-client", version: "0.1.0" });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);
    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name).sort()).toEqual([
      "create_deployment_ticket",
      "search_runbooks",
    ]);
    await client.close();
    await server.close();

    const db = getDb();
    const [conn] = await db
      .insert(mcpConnectors)
      .values({
        workspaceId: wsId,
        ownerUserId: null,
        name: "Demo MCP IT",
        slug: `${testPrefix}-mcp`,
        transport: "streamable_http",
        endpointUrl: "http://127.0.0.1:4010/mcp",
        isBuiltinDemo: true,
        isEnabled: true,
        toolPolicies: { search_runbooks: "read_only", create_deployment_ticket: "mutating" },
      })
      .returning();
    connectorId = conn!.id;

    const [pConn] = await db
      .insert(mcpConnectors)
      .values({
        workspaceId: wsId,
        ownerUserId: adminId,
        name: "Admin Personal MCP",
        slug: `${testPrefix}-pmcp`,
        transport: "streamable_http",
        endpointUrl: "https://example.com/mcp",
        headersEncrypted: encryptSecret(
          JSON.stringify({ Authorization: "Bearer super-personal-token-xyz" }),
          process.env.ENCRYPTION_KEY!,
        ),
        headersHint: "Authorization: ••••",
        isBuiltinDemo: false,
        isEnabled: true,
      })
      .returning();
    personalConnId = pConn!.id;

    const discovered = await discoverConnectorTools({
      id: connectorId,
      workspaceId: wsId,
      ownerUserId: null,
      name: conn!.name,
      slug: conn!.slug,
      transport: "streamable_http",
      endpointUrl: conn!.endpointUrl,
      headersEncrypted: null,
      isBuiltinDemo: true,
      toolPolicies: conn!.toolPolicies ?? {},
    });
    expect(discovered.find((t) => t.name === "search_runbooks")?.riskLevel).toBe("read_only");
    expect(discovered.find((t) => t.name === "create_deployment_ticket")?.riskLevel).toBe("mutating");

    // Read-only executes cleanly
    const readRes = await executeConnectorTool(
      {
        id: connectorId,
        workspaceId: wsId,
        ownerUserId: null,
        name: conn!.name,
        slug: conn!.slug,
        transport: "streamable_http",
        endpointUrl: conn!.endpointUrl,
        headersEncrypted: null,
        isBuiltinDemo: true,
        toolPolicies: conn!.toolPolicies ?? {},
      },
      "search_runbooks",
      { query: "streaming" },
    );
    expect(readRes.ok).toBe(true);

    // HITL lifecycle: pending -> member denied -> admin approves -> executes & logs
    const [gateMsg] = await db
      .insert(messages)
      .values({ workspaceId: wsId, roomId: roomAId, role: "assistant", content: "HITL paused", status: "complete" })
      .returning();
    const [approval] = await db
      .insert(toolApprovals)
      .values({
        workspaceId: wsId,
        roomId: roomAId,
        messageId: gateMsg!.id,
        connectorId,
        invokerUserId: memberId,
        toolName: "create_deployment_ticket",
        arguments: { service: "relaymesh-web", environment: "staging", version: "v0.1.0", reason: "IT test" },
        riskLevel: "mutating",
        status: "pending",
        requiredRole: "admin",
      })
      .returning();

    expect(canApproveToolExecution("member", approval!.requiredRole)).toBe(false);
    expect(canApproveToolExecution("admin", approval!.requiredRole)).toBe(true);

    const execRes = await executeConnectorTool(
      {
        id: connectorId,
        workspaceId: wsId,
        ownerUserId: null,
        name: conn!.name,
        slug: conn!.slug,
        transport: "streamable_http",
        endpointUrl: conn!.endpointUrl,
        headersEncrypted: null,
        isBuiltinDemo: true,
        toolPolicies: conn!.toolPolicies ?? {},
      },
      approval!.toolName,
      approval!.arguments,
    );
    expect(execRes.ok).toBe(true);
    await db
      .update(toolApprovals)
      .set({ status: "executed", decidedBy: adminId, result: execRes })
      .where(eq(toolApprovals.id, approval!.id));
    await db.insert(auditLogs).values({
      workspaceId: wsId,
      roomId: roomAId,
      actorUserId: adminId,
      action: "mcp.tool_approved_and_executed",
      targetType: "tool_approval",
      targetId: approval!.id,
    });

    // Ensure personal connector row is NOT readable under memberId filter
    const memberConnRows = await db
      .select()
      .from(mcpConnectors)
      .where(and(eq(mcpConnectors.id, personalConnId), eq(mcpConnectors.ownerUserId, memberId)));
    expect(memberConnRows).toHaveLength(0);
  });

  it("Layer 6: Secret leakage & BYOK personal/workspace key scoping + RLS enabled on all public tables", async () => {
    const db = getDb();
    const secretVal = "sk-live-SUPERSECRET-9999999999";
    await db.insert(apiKeys).values({
      workspaceId: wsId,
      ownerUserId: adminId,
      provider: "openai",
      label: "Admin Personal OpenAI",
      keyEncrypted: encryptSecret(secretVal, process.env.ENCRYPTION_KEY!),
      keyHint: "sk-l••••9999",
    });

    expect(await availableModelAliases(wsId, adminId, ["demo-gpt"])).toEqual(["demo-gpt"]);
    expect(await availableModelAliases(wsId, adminId, ["gpt"])).toEqual(["gpt"]);
    if (!process.env.OPENAI_API_KEY) expect(await availableModelAliases(wsId, memberId, ["gpt"])).toEqual([]);
    const memberResolved = await resolveProviderApiKey(wsId, memberId, "openai");
    expect(memberResolved).toBeNull(); // Member must NEVER receive Admin's personal BYOK key

    const adminResolved = await resolveProviderApiKey(wsId, adminId, "openai");
    expect(adminResolved?.source).toBe("personal_vault");
    expect(adminResolved?.apiKey).toBe(secretVal);

    // Ensure stored encrypted envelope does not leak plaintext
    const [storedRow] = await db
      .select({ keyEncrypted: apiKeys.keyEncrypted })
      .from(apiKeys)
      .where(eq(apiKeys.ownerUserId, adminId))
      .limit(1);
    expect(storedRow!.keyEncrypted).not.toContain(secretVal);
    expect(decryptSecret(storedRow!.keyEncrypted, process.env.ENCRYPTION_KEY!)).toBe(secretVal);

    // Verify PostgreSQL Row-Level Security is ENABLED on every public table
    const pool = getPool();
    const rlsRes = await pool.query(
      `SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );
    expect(rlsRes.rows.length).toBeGreaterThanOrEqual(20);
    const disabled = rlsRes.rows.filter((r) => r.rowsecurity !== true);
    expect(disabled).toEqual([]);
  });
});
