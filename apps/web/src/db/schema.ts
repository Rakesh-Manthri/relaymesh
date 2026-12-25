import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  timestamp,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
  customType,
} from "drizzle-orm/pg-core";
import type { CitationItem, McpToolDefinition, StreamQueueItem } from "@relaymesh/shared";

const pgVector384 = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return "vector(384)";
  },
  toDriver(value: number[]): string {
    return `[${value.map((n) => (Number.isFinite(n) ? n.toFixed(6) : "0")).join(",")}]`;
  },
  fromDriver(value: string): number[] {
    if (!value) return [];
    return value
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((s) => Number.parseFloat(s));
  },
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    handle: text("handle").notNull(),
    avatarColor: text("avatar_color").notNull().default("#0F766E"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("users_email_idx").on(t.email),
    uniqueIndex("users_handle_idx").on(t.handle),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    userAgent: text("user_agent"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_idx").on(t.tokenHash),
    index("sessions_user_id_idx").on(t.userId),
  ],
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    instructions: text("instructions").notNull().default(""),
    allowedModels: jsonb("allowed_models")
      .$type<string[]>()
      .notNull()
      .default([
        "demo-gemini",
        "demo-claude",
        "demo-gpt",
        "demo-groq",
        "gemini",
        "gpt",
        "claude",
        "groq",
        "openrouter",
        "ollama",
      ]),
    defaultModel: text("default_model").notNull().default("demo-gemini"),
    summaryModel: text("summary_model").notNull().default("demo-groq"),
    dailyTokenLimit: integer("daily_token_limit").notNull().default(250_000),
    dailyRequestLimit: integer("daily_request_limit").notNull().default(500),
    cooldownSeconds: integer("cooldown_seconds").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workspaces_slug_idx").on(t.slug)],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"owner" | "admin" | "member" | "guest">().notNull().default("member"),
    dailyTokenLimit: integer("daily_token_limit"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index("workspace_members_user_idx").on(t.userId),
  ],
);

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    isPrivate: boolean("is_private").notNull().default(false),
    dailyTokenLimit: integer("daily_token_limit").notNull().default(100_000),
    summaryText: text("summary_text"),
    summaryUpToMessageId: uuid("summary_up_to_message_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("rooms_workspace_slug_idx").on(t.workspaceId, t.slug),
    index("rooms_workspace_idx").on(t.workspaceId),
  ],
);

export const roomMembers = pgTable(
  "room_members",
  {
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").$type<"owner" | "admin" | "member" | "guest">().notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.roomId, t.userId] }),
    index("room_members_user_idx").on(t.userId),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").references(() => rooms.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    codePreview: text("code_preview").notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    role: text("role").$type<"owner" | "admin" | "member" | "guest">().notNull().default("member"),
    maxUses: integer("max_uses").notNull().default(5),
    usesCount: integer("uses_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("invites_code_hash_idx").on(t.codeHash),
    index("invites_workspace_idx").on(t.workspaceId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    parentMessageId: uuid("parent_message_id"),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    role: text("role").$type<"user" | "assistant" | "system" | "tool">().notNull(),
    modelId: text("model_id"),
    providerId: text("provider_id"),
    personaSlug: text("persona_slug"),
    content: text("content").notNull(),
    isWhisper: boolean("is_whisper").notNull().default(false),
    whisperOwnerId: uuid("whisper_owner_id").references(() => users.id, { onDelete: "cascade" }),
    sharedFromWhisperId: uuid("shared_from_whisper_id"),
    status: text("status")
      .$type<"streaming" | "complete" | "cancelled" | "error">()
      .notNull()
      .default("complete"),
    citations: jsonb("citations").$type<CitationItem[]>().notNull().default([]),
    tokenCount: integer("token_count").notNull().default(0),
    arenaSessionId: uuid("arena_session_id"),
    isPinned: boolean("is_pinned").notNull().default(false),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("messages_room_created_idx").on(t.workspaceId, t.roomId, t.createdAt),
    index("messages_parent_idx").on(t.parentMessageId),
    index("messages_arena_idx").on(t.arenaSessionId),
  ],
);

export const messageReactions = pgTable(
  "message_reactions",
  {
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.userId, t.emoji] }),
    index("reactions_message_idx").on(t.messageId),
  ],
);

export const streamLocks = pgTable("stream_locks", {
  roomId: uuid("room_id")
    .primaryKey()
    .references(() => rooms.id, { onDelete: "cascade" }),
  messageId: uuid("message_id"),
  invokerUserId: uuid("invoker_user_id").references(() => users.id, { onDelete: "set null" }),
  modelId: text("model_id"),
  status: text("status").notNull().default("idle"),
  queue: jsonb("queue").$type<StreamQueueItem[]>().notNull().default([]),
  cancelRequested: boolean("cancel_requested").notNull().default(false),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const arenaSessions = pgTable(
  "arena_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    promptMessageId: uuid("prompt_message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    candidateMessageIds: jsonb("candidate_message_ids").$type<string[]>().notNull().default([]),
    promotedMessageId: uuid("promoted_message_id"),
    votes: jsonb("votes").$type<Record<string, string[]>>().notNull().default({}),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("arena_room_idx").on(t.workspaceId, t.roomId)],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    label: text("label").notNull(),
    keyEncrypted: text("key_encrypted").notNull(),
    keyHint: text("key_hint").notNull(),
    baseUrl: text("base_url"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("api_keys_workspace_owner_idx").on(t.workspaceId, t.ownerUserId, t.provider)],
);

export const usageLedger = pgTable(
  "usage_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    modelId: text("model_id").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    fallbackFrom: text("fallback_from"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("usage_workspace_created_idx").on(t.workspaceId, t.createdAt),
    index("usage_room_user_created_idx").on(t.roomId, t.userId, t.createdAt),
  ],
);

export const resources = pgTable(
  "resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    visibility: text("visibility").$type<"room" | "private" | "project">().notNull().default("room"),
    originalBytes: customType<{ data: Buffer }>({ dataType: () => "bytea" })("original_bytes"),
    rawContentFallback: text("raw_content_fallback"),
    chunkCount: integer("chunk_count").notNull().default(0),
    status: text("status").$type<"processing" | "ready" | "error">().notNull().default("ready"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("resources_workspace_room_idx").on(t.workspaceId, t.roomId)],
);

export const resourceChunks = pgTable(
  "resource_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunk_index").notNull(),
    heading: text("heading"),
    content: text("content").notNull(),
    tokenCount: integer("token_count").notNull().default(0),
    embedding: pgVector384("embedding").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index("resource_chunks_scope_idx").on(t.workspaceId, t.roomId, t.resourceId),
  ],
);

export const mcpConnectors = pgTable(
  "mcp_connectors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    transport: text("transport").$type<"streamable_http" | "stdio">().notNull().default("streamable_http"),
    endpointUrl: text("endpoint_url").notNull(),
    headersEncrypted: text("headers_encrypted"),
    headersHint: text("headers_hint"),
    isEnabled: boolean("is_enabled").notNull().default(true),
    isBuiltinDemo: boolean("is_builtin_demo").notNull().default(false),
    toolPolicies: jsonb("tool_policies").$type<Record<string, "read_only" | "mutating">>().notNull().default({}),
    cachedTools: jsonb("cached_tools").$type<McpToolDefinition[]>().notNull().default([]),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("mcp_connectors_workspace_owner_idx").on(t.workspaceId, t.ownerUserId)],
);

export const toolApprovals = pgTable(
  "tool_approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    connectorId: uuid("connector_id")
      .notNull()
      .references(() => mcpConnectors.id, { onDelete: "cascade" }),
    invokerUserId: uuid("invoker_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    arguments: jsonb("arguments").$type<Record<string, unknown>>().notNull().default({}),
    riskLevel: text("risk_level").$type<"read_only" | "mutating">().notNull(),
    status: text("status")
      .$type<"pending" | "approved" | "denied" | "executed" | "failed">()
      .notNull()
      .default("pending"),
    requiredRole: text("required_role").$type<"owner" | "admin" | "member" | "guest">().notNull().default("admin"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decisionNote: text("decision_note"),
    result: jsonb("result").$type<Record<string, unknown> | null>(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tool_approvals_room_idx").on(t.workspaceId, t.roomId, t.createdAt),
    index("tool_approvals_message_idx").on(t.messageId),
  ],
);

export const artifacts = pgTable(
  "artifacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    kind: text("kind").$type<"code" | "html" | "svg" | "mermaid" | "markdown">().notNull(),
    language: text("language").notNull().default("text"),
    content: text("content").notNull(),
    version: integer("version").notNull().default(1),
    parentArtifactId: uuid("parent_artifact_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("artifacts_room_created_idx").on(t.workspaceId, t.roomId, t.createdAt)],
);

export const personas = pgTable(
  "personas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").references(() => rooms.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    systemPrompt: text("system_prompt").notNull(),
    defaultModel: text("default_model").notNull().default("demo-gemini"),
    ragEnabled: boolean("rag_enabled").notNull().default(true),
    allowedTools: jsonb("allowed_tools").$type<string[]>().notNull().default([]),
    avatarColor: text("avatar_color").notNull().default("#0F766E"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("personas_workspace_slug_idx").on(t.workspaceId, t.slug)],
);

export const threadDigests = pgTable(
  "thread_digests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    decisions: jsonb("decisions").$type<string[]>().notNull().default([]),
    openQuestions: jsonb("open_questions").$type<string[]>().notNull().default([]),
    actionItems: jsonb("action_items")
      .$type<Array<{ task: string; owner: string; priority: string }>>()
      .notNull()
      .default([]),
    markdownExport: text("markdown_export").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("digests_room_idx").on(t.workspaceId, t.roomId, t.createdAt)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").references(() => rooms.id, { onDelete: "set null" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_workspace_created_idx").on(t.workspaceId, t.createdAt)],
);
