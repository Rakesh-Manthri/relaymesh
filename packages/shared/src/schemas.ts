import { z } from "zod";

export const RoleSchema = z.enum(["owner", "admin", "member", "guest"]);
export const ProviderSchema = z.enum([
  "demo",
  "gemini",
  "openai",
  "anthropic",
  "openrouter",
  "groq",
  "ollama",
]);
export const ArtifactKindSchema = z.enum(["code", "html", "svg", "mermaid", "markdown"]);
export const ToolRiskLevelSchema = z.enum(["read_only", "mutating"]);

export const SignupSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().min(2).max(60),
  handle: z
    .string()
    .min(2)
    .max(32)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, "Handle must be alphanumeric with _ or -"),
});

export const LoginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
});

export const CreateWorkspaceSchema = z.object({
  name: z.string().min(2).max(80),
  description: z.string().max(300).optional(),
});

export const UpdateWorkspaceSettingsSchema = z.object({
  instructions: z.string().trim().max(4000).optional(),
  allowedModels: z.array(z.string().min(1).max(64)).min(1).max(20).optional(),
  defaultModel: z.string().min(1).max(64).optional(),
  summaryModel: z.string().min(1).max(64).optional(),
  dailyTokenLimit: z.number().int().min(1000).max(50_000_000).optional(),
  dailyRequestLimit: z.number().int().min(10).max(100_000).optional(),
  cooldownSeconds: z.number().int().min(0).max(300).optional(),
});

export const CreateRoomSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().min(2).max(64),
  description: z.string().max(300).optional(),
  isPrivate: z.boolean().optional().default(false),
  dailyTokenLimit: z.number().int().min(1000).max(10_000_000).optional(),
});

export const CreateInviteSchema = z.object({
  workspaceId: z.string().uuid(),
  roomId: z.string().uuid().optional().nullable(),
  role: z.enum(["admin", "member", "guest"]).default("member"),
  maxUses: z.number().int().min(1).max(500).default(5),
  expiresInHours: z.number().int().min(1).max(720).default(72),
});

export const UpdateMemberRoleSchema = z.object({
  workspaceId: z.string().uuid(),
  userId: z.string().uuid(),
  role: RoleSchema,
  dailyTokenLimit: z.number().int().min(1000).max(50_000_000).optional().nullable(),
});

export const SendMessageSchema = z.object({
  roomId: z.string().uuid(),
  content: z.string().trim().min(1).max(16000),
  replyToId: z.string().uuid().optional(),
  resourceId: z.string().uuid().optional(),
  selectedModels: z.array(z.string().min(1).max(64)).max(3).optional(),
  isWhisper: z.boolean().optional().default(false),
  personaSlug: z.string().max(40).optional().nullable(),
  useRag: z.boolean().optional().default(true),
  useMcpTools: z.boolean().optional().default(true),
  simulateRateLimitOnPrimary: z.boolean().optional().default(false),
  requestedToolCall: z
    .object({
      connectorId: z.string().uuid(),
      toolName: z.string().min(1).max(100),
      arguments: z.record(z.string(), z.unknown()).default({}),
    })
    .optional(),
});

export const ShareWhisperSchema = z.object({
  messageId: z.string().uuid(),
});

export const RoomParamsSchema = z.object({ roomId: z.string().uuid() });

export const ResourceTitleSchema = z.string().trim().min(1).max(255).refine((s) => !s.includes("\0"));
export const RenameResourceSchema = z.object({
  id: z.string().uuid(),
  title: ResourceTitleSchema,
});

export const CreateBranchSchema = z.object({
  messageId: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
});

export const ArenaVoteSchema = z.object({
  arenaSessionId: z.string().uuid(),
  messageId: z.string().uuid(),
});

export const ArenaPromoteSchema = z.object({
  arenaSessionId: z.string().uuid(),
  messageId: z.string().uuid(),
});

export const ReactionSchema = z.object({
  messageId: z.string().uuid(),
  emoji: z.string().min(1).max(16),
});

export const CreateApiKeySchema = z.object({
  workspaceId: z.string().uuid(),
  scope: z.enum(["workspace", "personal"]),
  provider: ProviderSchema.refine((p) => p !== "demo", "Demo provider does not require a key"),
  label: z.string().min(2).max(80),
  apiKey: z.string().min(4).max(512),
  baseUrl: z.string().url().max(300).optional().nullable(),
});

export const CreateResourceNoteSchema = z.object({
  roomId: z.string().uuid(),
  title: z.string().min(2).max(120),
  content: z.string().min(10).max(200_000),
  filename: z.string().min(1).max(120).optional(),
  visibility: z.enum(["room", "private", "project"]).optional().default("room"),
});

export const CreateMcpConnectorSchema = z.object({
  workspaceId: z.string().uuid(),
  scope: z.enum(["workspace", "personal"]),
  name: z.string().min(2).max(80),
  transport: z.enum(["streamable_http", "stdio"]).default("streamable_http"),
  endpointUrl: z.string().min(4).max(500),
  headers: z.record(z.string(), z.string()).optional().default({}),
  toolPolicies: z.record(z.string(), ToolRiskLevelSchema).optional().default({}),
});

export const DecideToolApprovalSchema = z.object({
  decision: z.enum(["approve", "deny"]),
  note: z.string().max(500).optional(),
});

export const CreatePersonaSchema = z.object({
  workspaceId: z.string().uuid(),
  roomId: z.string().uuid().optional().nullable(),
  slug: z
    .string()
    .min(2)
    .max(32)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "Slug must be lowercase alphanumeric with _ or -"),
  name: z.string().min(2).max(60),
  description: z.string().max(240).optional().default(""),
  systemPrompt: z.string().min(10).max(4000),
  defaultModel: z.string().min(1).max(64).default("demo-gemini"),
  ragEnabled: z.boolean().default(true),
  allowedTools: z.array(z.string()).default([]),
  avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#0F766E"),
});

export const CreateArtifactVersionSchema = z.object({
  roomId: z.string().uuid(),
  title: z.string().min(2).max(120),
  kind: ArtifactKindSchema,
  language: z.string().max(32).optional().default("text"),
  content: z.string().min(1).max(200_000),
  parentArtifactId: z.string().uuid().optional().nullable(),
});
