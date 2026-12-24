import { and, eq, isNull } from "drizzle-orm";
import { decryptSecret, type ProviderId } from "@relaymesh/shared";
import { getDb } from "@/db";
import { apiKeys } from "@/db/schema";
import { getEnv } from "./env";

export interface ResolvedProviderKey {
  apiKey: string;
  baseUrl?: string | null;
  source: "personal_vault" | "workspace_vault" | "env";
  keyId?: string;
}

/**
 * Resolves an API key for a provider with strict scoping:
 * 1. Invoking user's personal active vault key (never shared across users)
 * 2. Workspace shared active vault key (admin-configured)
 * 3. Server environment variable fallback
 *
 * Returns null if no key is configured (allowing transparent fallback to demo/next provider).
 */
export async function resolveProviderApiKey(
  workspaceId: string,
  userId: string,
  provider: ProviderId,
): Promise<ResolvedProviderKey | null> {
  if (provider === "demo") {
    return { apiKey: "demo", source: "env" };
  }

  const db = getDb();
  const env = getEnv();

  // 1. Personal key strictly belonging to the invoking user
  const [personal] = await db
    .select()
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.workspaceId, workspaceId),
        eq(apiKeys.ownerUserId, userId),
        eq(apiKeys.provider, provider),
        eq(apiKeys.isActive, true),
      ),
    )
    .limit(1);

  if (personal) {
    return {
      apiKey: decryptSecret(personal.keyEncrypted, env.ENCRYPTION_KEY),
      baseUrl: personal.baseUrl,
      source: "personal_vault",
      keyId: personal.id,
    };
  }

  // 2. Workspace shared key
  const [workspace] = await db
    .select()
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.workspaceId, workspaceId),
        isNull(apiKeys.ownerUserId),
        eq(apiKeys.provider, provider),
        eq(apiKeys.isActive, true),
      ),
    )
    .limit(1);

  if (workspace) {
    return {
      apiKey: decryptSecret(workspace.keyEncrypted, env.ENCRYPTION_KEY),
      baseUrl: workspace.baseUrl,
      source: "workspace_vault",
      keyId: workspace.id,
    };
  }

  // 3. Server env fallback
  if (provider === "gemini" && env.GEMINI_API_KEY) {
    return { apiKey: env.GEMINI_API_KEY, source: "env" };
  }
  if (provider === "openai" && env.OPENAI_API_KEY) {
    return { apiKey: env.OPENAI_API_KEY, source: "env" };
  }
  if (provider === "anthropic" && env.ANTHROPIC_API_KEY) {
    return { apiKey: env.ANTHROPIC_API_KEY, source: "env" };
  }
  if (provider === "openrouter" && env.OPENROUTER_API_KEY) {
    return { apiKey: env.OPENROUTER_API_KEY, source: "env" };
  }
  if (provider === "groq" && env.GROQ_API_KEY) {
    return { apiKey: env.GROQ_API_KEY, source: "env" };
  }
  if (provider === "ollama" && process.env.OLLAMA_BASE_URL) {
    return { apiKey: "ollama", baseUrl: process.env.OLLAMA_BASE_URL, source: "env" };
  }

  return null;
}
