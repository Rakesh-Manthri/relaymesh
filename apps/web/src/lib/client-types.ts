import type {
  ArtifactKind,
  AuthUser,
  CitationItem,
  McpToolDefinition,
  PresenceUser,
  Role,
  StreamQueueItem,
  ToolApprovalStatus,
  ToolRiskLevel,
} from "@relaymesh/shared";

export interface WorkspaceDTO {
  instructions: string;
  id: string;
  name: string;
  slug: string;
  description: string;
  role: Role;
  defaultModel: string;
  summaryModel: string;
  allowedModels: string[];
  dailyTokenLimit: number;
  dailyRequestLimit: number;
  cooldownSeconds: number;
}

export interface RoomDTO {
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
  description: string;
  isPrivate: boolean;
  dailyTokenLimit: number;
  summaryText?: string | null;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  userIds: string[];
}

export interface MessageDTO {
  id: string;
  workspaceId: string;
  roomId: string;
  parentMessageId: string | null;
  authorUserId: string | null;
  authorName?: string | null;
  authorHandle?: string | null;
  authorColor?: string | null;
  role: "user" | "assistant" | "system" | "tool";
  modelId: string | null;
  providerId: string | null;
  personaSlug: string | null;
  content: string;
  isWhisper: boolean;
  whisperOwnerId: string | null;
  sharedFromWhisperId: string | null;
  status: "streaming" | "complete" | "cancelled" | "error";
  citations: CitationItem[];
  tokenCount: number;
  arenaSessionId: string | null;
  isPinned: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  reactions: ReactionSummary[];
}

export interface ArenaDTO {
  id: string;
  promptMessageId: string;
  candidateMessageIds: string[];
  promotedMessageId: string | null;
  votes: Record<string, string[]>;
  createdAt: string;
}

export interface ToolApprovalDTO {
  id: string;
  messageId: string;
  connectorId: string;
  connectorName: string;
  invokerUserId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  riskLevel: ToolRiskLevel;
  status: ToolApprovalStatus;
  requiredRole: Role;
  decidedBy: string | null;
  decisionNote: string | null;
  result: Record<string, unknown> | null;
  createdAt: string;
  decidedAt: string | null;
  executedAt: string | null;
}

export interface ArtifactDTO {
  id: string;
  workspaceId: string;
  roomId: string;
  messageId: string | null;
  title: string;
  kind: ArtifactKind;
  language: string;
  content: string;
  version: number;
  parentArtifactId: string | null;
  createdAt: string;
}

export interface ResourceDTO {
  uploadedBy: string;
  id: string;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  visibility: "room" | "private" | "project";
  chunkCount: number;
  status: "processing" | "ready" | "error";
  createdAt: string;
}

export interface PersonaDTO {
  id: string;
  slug: string;
  name: string;
  description: string;
  systemPrompt: string;
  defaultModel: string;
  ragEnabled: boolean;
  allowedTools: string[];
  avatarColor: string;
}

export interface DigestDTO {
  id: string;
  title: string;
  decisions: string[];
  openQuestions: string[];
  actionItems: Array<{ task: string; owner: string; priority: string }>;
  markdownExport: string;
  createdAt: string;
}

export interface MemberDTO {
  userId: string;
  displayName: string;
  handle: string;
  avatarColor: string;
  role: Role;
  dailyTokenLimit?: number | null;
}

export interface ConnectorDTO {
  id: string;
  scope: "workspace" | "personal";
  name: string;
  slug: string;
  transport: "streamable_http" | "stdio";
  endpointUrl: string;
  headersHint: string | null;
  isEnabled: boolean;
  isBuiltinDemo: boolean;
  toolPolicies: Record<string, ToolRiskLevel>;
  cachedTools: McpToolDefinition[];
  lastSyncedAt: string | null;
}

export interface RoomHydrationPayload {
  availableModels: string[];
  room: RoomDTO;
  workspace: WorkspaceDTO;
  role: Role;
  messages: MessageDTO[];
  arenas: ArenaDTO[];
  approvals: ToolApprovalDTO[];
  artifacts: ArtifactDTO[];
  resources: ResourceDTO[];
  personas: PersonaDTO[];
  digests: DigestDTO[];
  streamLock: {
    roomId: string;
    messageId?: string | null;
    invokerUserId?: string | null;
    modelId?: string | null;
    status: string;
    queue: StreamQueueItem[];
  };
  presence: PresenceUser[];
  members: MemberDTO[];
  usage: {
    roomTokensToday: number;
    roomRequestsToday: number;
    roomDailyTokenLimit: number;
  };
}

export type { AuthUser, CitationItem, Role };
