export type Role = "owner" | "admin" | "member" | "guest";

export type ProviderId =
  | "demo"
  | "gemini"
  | "openai"
  | "anthropic"
  | "openrouter"
  | "groq"
  | "ollama";

export type MessageRole = "user" | "assistant" | "system" | "tool";
export type MessageStatus = "streaming" | "complete" | "cancelled" | "error";

export type ArtifactKind = "code" | "html" | "svg" | "mermaid" | "markdown";
export type ToolRiskLevel = "read_only" | "mutating";
export type ToolApprovalStatus =
  | "pending"
  | "approved"
  | "denied"
  | "executed"
  | "failed";

export interface ModelDefinition {
  id: string;
  alias: string;
  provider: ProviderId;
  providerModel: string;
  label: string;
  shortLabel: string;
  description: string;
  badgeColor: string;
  isDemo: boolean;
  isLightweight: boolean;
  supportsTools: boolean;
  maxContextTokens: number;
  fallbackAliases: string[];
}

export interface CitationItem {
  index: number;
  resourceId: string;
  resourceTitle: string;
  filename: string;
  chunkId: string;
  chunkIndex: number;
  heading: string | null;
  snippet: string;
  score: number;
}

export interface StreamQueueItem {
  id: string;
  invokerUserId: string;
  invokerName: string;
  modelAlias: string;
  promptPreview: string;
  enqueuedAt: string;
}

export interface PresenceUser {
  userId: string;
  displayName: string;
  handle: string;
  avatarColor: string;
  role: Role;
  typing: boolean;
  lastSeenAt: string;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  riskLevel: ToolRiskLevel;
}

export type RealtimeEvent =
  | {
      type: "message:created";
      roomId: string;
      workspaceId: string;
      payload: Record<string, unknown>;
    }
  | {
      type: "message:chunk";
      roomId: string;
      workspaceId: string;
      payload: {
        messageId: string;
        seq: number;
        delta: string;
        content: string;
      };
    }
  | {
      type: "message:complete";
      roomId: string;
      workspaceId: string;
      payload: {
        messageId: string;
        status: MessageStatus;
        content: string;
        tokenCount: number;
        citations: CitationItem[];
        modelId: string | null;
        fallbackFrom: string | null;
      };
    }
  | {
      type: "stream:lock";
      roomId: string;
      workspaceId: string;
      payload: {
        activeMessageId: string | null;
        invokerUserId: string | null;
        modelId: string | null;
        status: string;
        queue: StreamQueueItem[];
      };
    }
  | {
      type: "presence:sync";
      roomId: string;
      workspaceId: string;
      payload: {
        users: PresenceUser[];
      };
    }
  | {
      type: "arena:updated";
      roomId: string;
      workspaceId: string;
      payload: {
        arenaSessionId: string;
        votes: Record<string, string[]>;
        promotedMessageId: string | null;
      };
    }
  | {
      type: "tool:approval";
      roomId: string;
      workspaceId: string;
      payload: Record<string, unknown>;
    }
  | {
      type: "artifact:updated";
      roomId: string;
      workspaceId: string;
      payload: Record<string, unknown>;
    }
  | {
      type: "resource:indexed" | "message:pinned";
      roomId: string;
      workspaceId: string;
      payload: Record<string, unknown>;
    }
  | {
      type: "reaction:updated";
      roomId: string;
      workspaceId: string;
      payload: {
        messageId: string;
        reactions: Array<{ emoji: string; count: number; userIds: string[] }>;
      };
    };

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  handle: string;
  avatarColor: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  role: Role;
  defaultModel: string;
  summaryModel: string;
  allowedModels: string[];
  dailyTokenLimit: number;
  dailyRequestLimit: number;
  cooldownSeconds: number;
}
