import { and, eq, gte, sql } from "drizzle-orm";
import {
  estimateTokens,
  resolveModel,
  type CitationItem,
  type ModelDefinition,
  type ProviderId,
} from "@relaymesh/shared";
import { getDb } from "@/db";
import { usageLedger, workspaces } from "@/db/schema";
import { resolveProviderApiKey } from "./vault";

export class RateLimitError extends Error {
  readonly provider: ProviderId;
  readonly status: number;

  constructor(provider: ProviderId, status = 429, message = "Provider rate limited") {
    super(message);
    this.provider = provider;
    this.status = status;
  }
}

type ImageInput = { mimeType: string; data: string };

export interface StreamGenerationInput {
  image?: ImageInput;
  workspaceId: string;
  roomId: string;
  userId: string;
  requestedModelAlias: string;
  availableModels?: string[];
  systemPrompt: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  userPrompt: string;
  citations: CitationItem[];
  personaSlug?: string | null;
  simulateRateLimitOnPrimary?: boolean;
  onChunk: (delta: string) => Promise<void> | void;
  shouldCancel?: () => Promise<boolean>;
}

export interface StreamGenerationResult {
  content: string;
  modelId: string;
  providerId: ProviderId;
  fallbackFrom: string | null;
  inputTokens: number;
  outputTokens: number;
  cancelled: boolean;
  keySource: "personal_vault" | "workspace_vault" | "env" | "demo";
}

export async function checkDailyQuota(
  workspaceId: string,
  roomId: string,
  userId: string,
  roomDailyTokenLimit: number,
  userDailyTokenLimit?: number | null,
): Promise<{ allowed: boolean; reason?: string; usedRoomTokens: number; workspaceLimit: number }> {
  const db = getDb();
  const [ws] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!ws) return { allowed: false, reason: "Workspace not found", usedRoomTokens: 0, workspaceLimit: 0 };

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const [wsUsage] = await db
    .select({
      tokens: sql<number>`COALESCE(SUM(${usageLedger.inputTokens} + ${usageLedger.outputTokens}), 0)::int`,
      requests: sql<number>`COUNT(*)::int`,
    })
    .from(usageLedger)
    .where(and(eq(usageLedger.workspaceId, workspaceId), gte(usageLedger.createdAt, startOfDay)));

  const [roomUsage] = await db
    .select({
      tokens: sql<number>`COALESCE(SUM(${usageLedger.inputTokens} + ${usageLedger.outputTokens}), 0)::int`,
    })
    .from(usageLedger)
    .where(and(eq(usageLedger.roomId, roomId), gte(usageLedger.createdAt, startOfDay)));

  const [userUsage] = await db
    .select({
      tokens: sql<number>`COALESCE(SUM(${usageLedger.inputTokens} + ${usageLedger.outputTokens}), 0)::int`,
    })
    .from(usageLedger)
    .where(
      and(
        eq(usageLedger.workspaceId, workspaceId),
        eq(usageLedger.userId, userId),
        gte(usageLedger.createdAt, startOfDay),
      ),
    );

  const wsTokens = wsUsage?.tokens ?? 0;
  const wsReqs = wsUsage?.requests ?? 0;
  const rmTokens = roomUsage?.tokens ?? 0;
  const uTokens = userUsage?.tokens ?? 0;

  if (wsTokens >= ws.dailyTokenLimit) {
    return {
      allowed: false,
      reason: `Workspace daily token quota exceeded (${wsTokens}/${ws.dailyTokenLimit}).`,
      usedRoomTokens: rmTokens,
      workspaceLimit: ws.dailyTokenLimit,
    };
  }
  if (wsReqs >= ws.dailyRequestLimit) {
    return {
      allowed: false,
      reason: `Workspace daily request quota exceeded (${wsReqs}/${ws.dailyRequestLimit}).`,
      usedRoomTokens: rmTokens,
      workspaceLimit: ws.dailyTokenLimit,
    };
  }
  if (rmTokens >= roomDailyTokenLimit) {
    return {
      allowed: false,
      reason: `Room daily token quota exceeded (${rmTokens}/${roomDailyTokenLimit}).`,
      usedRoomTokens: rmTokens,
      workspaceLimit: ws.dailyTokenLimit,
    };
  }
  if (userDailyTokenLimit && uTokens >= userDailyTokenLimit) {
    return {
      allowed: false,
      reason: `Your daily member token limit was reached (${uTokens}/${userDailyTokenLimit}).`,
      usedRoomTokens: rmTokens,
      workspaceLimit: ws.dailyTokenLimit,
    };
  }

  return { allowed: true, usedRoomTokens: rmTokens, workspaceLimit: ws.dailyTokenLimit };
}

export function buildDemoResponse(
  model: ModelDefinition,
  userPrompt: string,
  citations: CitationItem[],
  personaSlug?: string | null,
  fallbackFrom?: string | null,
): string {
  const lower = userPrompt.toLowerCase();
  const citeTag = citations.length > 0 ? ` [1]` : "";
  const citeNote =
    citations.length > 0
      ? `\n\nGrounded in **${citations[0]!.resourceTitle}** (\`${citations[0]!.filename}\`)${citeTag}${citations[1] ? ` and **${citations[1]!.resourceTitle}** [2]` : ""}.`
      : "";

  const personaPrefix = personaSlug ? `**[Persona: ${personaSlug}]** ` : "";
  const fallbackBanner = fallbackFrom
    ? `> _Auto-fallback active: \`${fallbackFrom}\` hit a 429 rate limit, seamlessly routed to \`${model.alias}\`._\n\n`
    : "";

  if (lower.includes("mermaid") || lower.includes("diagram") || lower.includes("architecture")) {
    return `${fallbackBanner}${personaPrefix}**${model.shortLabel}** perspective on your request:

1. **Single-Invocation Streaming:** One serverless Node.js route acquires \`stream_locks\`, streams from the provider, and fans out deltas to every room client identically${citeTag}.
2. **Defense-in-Depth Isolation:** Workspace + room scoping applies to API guards, \`pgvector\` cosine retrieval, and private whisper channels.

\`\`\`mermaid title="Proposed Collaboration Flow"
flowchart LR
  H1["Team Member"] --> R["RelayMesh Room API"]
  R --> RAG["Room-Scoped pgvector RAG"]
  R --> MCP["MCP v2 HITL Gate"]
  R --> LLM["Multi-Model Router"]
  LLM --> RT["Realtime Broadcast"]
\`\`\`${citeNote}`;
  }

  if (lower.includes("html") || lower.includes("preview") || lower.includes("svg") || lower.includes("ui card")) {
    return `${fallbackBanner}${personaPrefix}Here is an interactive sandboxed preview generated by **${model.shortLabel}**${citeTag}:

\`\`\`html title="Room Quota Widget"
<!DOCTYPE html>
<html>
  <head>
    <style>
      body { font-family: system-ui, sans-serif; margin: 0; padding: 20px; background: #f7f8fa; color: #111827; }
      .card { background: #fff; border: 1px solid #e6e8ee; border-radius: 14px; padding: 18px; max-width: 360px; }
      .bar { height: 10px; background: #e6e8ee; border-radius: 999px; overflow: hidden; margin-top: 12px; }
      .fill { height: 100%; width: 64%; background: #0f766e; border-radius: 999px; }
      .meta { display: flex; justify-content: space-between; font-size: 12px; color: #4b5563; margin-top: 8px; }
    </style>
  </head>
  <body>
    <div class="card">
      <div style="font-size:13px;font-weight:600;">RelayMesh Daily Token Budget</div>
      <div style="font-size:26px;font-weight:700;margin-top:6px;">64% healthy</div>
      <div class="bar"><div class="fill"></div></div>
      <div class="meta"><span>128,400 used</span><span>200,000 cap</span></div>
    </div>
  </body>
</html>
\`\`\`${citeNote}`;
  }

  if (model.alias.includes("claude")) {
    return `${fallbackBanner}${personaPrefix}**${model.shortLabel}** review for _"${userPrompt.slice(0, 90)}"_:

- **Security Boundary:** Verify RBAC (\`owner|admin|member|guest\`) before mutating state and encrypt all BYOK keys and MCP headers with \`AES-256-GCM\`${citeTag}.
- **Failure Mode:** On provider HTTP \`429\` or timeout, rotate to the next allowlisted model or a member's personal key without dropping the room thread.
- **Recommendation:** Capture this decision in the room Artifact panel or run **Digest** to assign follow-up owners.${citeNote}`;
  }

  if (model.alias.includes("gpt")) {
    return `${fallbackBanner}${personaPrefix}**${model.shortLabel}** implementation plan for _"${userPrompt.slice(0, 90)}"_:

\`\`\`ts title="fallback-router.ts"
export async function executeWithFallback(chain: string[], run: (m: string) => Promise<string>) {
  for (let i = 0; i < chain.length; i++) {
    try {
      return { output: await run(chain[i]!), model: chain[i]!, fallbackFrom: i > 0 ? chain[0]! : null };
    } catch (err) {
      if (i === chain.length - 1) throw err;
    }
  }
  throw new Error("All models exhausted");
}
\`\`\`

This keeps multi-user rooms responsive under free-tier quotas${citeTag}.${citeNote}`;
  }

  return `${fallbackBanner}${personaPrefix}**${model.shortLabel}** live collaborative response:

I reviewed the room context and your prompt (_"${userPrompt.slice(0, 120)}"_). ${
    citations.length > 0
      ? `Based on the matched room knowledge chunk [1], ${citations[0]!.snippet.slice(0, 220)}`
      : "No room documents were matched for this query, so this answer draws from the live conversation history."
  }

**Suggested next steps:**
- Choose two models to compare perspectives (Side-by-Side Arena).
- Toggle **Whisper** for a private draft before sharing to the room.
- Use \`create deployment ticket\` to verify the inline MCP HITL approval gate.${citeNote}`;
}

async function streamDemo(
  text: string,
  onChunk: (delta: string) => Promise<void> | void,
  shouldCancel?: () => Promise<boolean>,
): Promise<{ content: string; cancelled: boolean }> {
  const tokens = text.split(/(\s+)/);
  let assembled = "";
  let cancelled = false;

  for (let i = 0; i < tokens.length; i += 2) {
    if (shouldCancel && (await shouldCancel())) {
      cancelled = true;
      break;
    }
    const piece = `${tokens[i] ?? ""}${tokens[i + 1] ?? ""}`;
    assembled += piece;
    await onChunk(piece);
    await new Promise((r) => setTimeout(r, 18));
  }
  return { content: assembled, cancelled };
}

// Only the current user turn carries an explicitly selected image.
export function withImage(messages: StreamGenerationInput["messages"], image: ImageInput | undefined, provider: ProviderId) {
  if (!image) return messages;
  const index = messages.map((m) => m.role).lastIndexOf("user");
  if (index < 0) throw new Error("An image needs a user message.");
  const { data, mimeType } = image;
  const attachment = provider === "anthropic"
    ? { type: "image", source: { type: "base64", media_type: mimeType, data } }
    : { type: "image_url", image_url: { url: `data:${mimeType};base64,${data}` } };
  return messages.map((m, i) => i === index
    ? { role: m.role, content: [attachment, { type: "text", text: m.content }] } : m);
}

async function streamOpenAiCompatible(
  url: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  extraHeaders: Record<string, string>,
  provider: ProviderId,
  onChunk: (delta: string) => Promise<void> | void,
  shouldCancel?: () => Promise<boolean>,
  image?: ImageInput,
): Promise<{ content: string; cancelled: boolean }> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(apiKey && apiKey !== "ollama" ? { authorization: `Bearer ${apiKey}` } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [{ role: "system", content: systemPrompt }, ...withImage(messages, image, provider)],
    }),
    signal: AbortSignal.timeout(45_000),
  });

  if (res.status === 429 || res.status === 503) {
    const detail = await extractProviderError(provider, res);
    throw new RateLimitError(provider, res.status, detail);
  }
  if (!res.ok || !res.body) {
    const detail = await extractProviderError(provider, res);
    throw new Error(detail);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let cancelled = false;

  while (true) {
    if (shouldCancel && (await shouldCancel())) {
      cancelled = true;
      await reader.cancel();
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") break;
      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          content += delta;
          await onChunk(delta);
        }
      } catch {
        // Ignore SSE keepalive chunks
      }
    }
  }
  return { content, cancelled };
}

function redactSecret(text: string, secret: string): string {
  let out = text;
  if (secret && secret.length >= 6) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/AQ\.[0-9A-Za-z._-]{10,}/g, "[REDACTED_KEY]")
    .replace(/sk-[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
    .replace(/gsk_[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]")
    .slice(0, 320);
}

async function extractProviderError(
  provider: string,
  res: Response,
  secret = "",
): Promise<string> {
  const base = `${provider} returned HTTP ${res.status}`;
  try {
    const raw = await res.text();
    if (!raw) return base;
    let detail = raw;
    try {
      const parsed = JSON.parse(raw) as {
        error?: { message?: string; status?: string } | string;
        message?: string;
      };
      if (typeof parsed.error === "string") {
        detail = parsed.error;
      } else if (parsed.error?.message) {
        detail = parsed.error.status
          ? `${parsed.error.status}: ${parsed.error.message}`
          : parsed.error.message;
      } else if (parsed.message) {
        detail = parsed.message;
      }
    } catch {
      // Keep plain text body
    }
    const clean = redactSecret(detail.replace(/\s+/g, " ").trim(), secret);
    return clean ? `${base} — ${clean}` : base;
  } catch {
    return base;
  }
}

export const GEMINI_3_FALLBACK_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
] as const;

async function streamGemini(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  onChunk: (delta: string) => Promise<void> | void,
  shouldCancel?: () => Promise<boolean>,
  image?: ImageInput,
): Promise<{ content: string; cancelled: boolean }> {
  const allowed = new Set<string>(GEMINI_3_FALLBACK_MODELS);
  const candidateModels = allowed.has(model)
    ? Array.from(new Set([model, ...GEMINI_3_FALLBACK_MODELS]))
    : [...GEMINI_3_FALLBACK_MODELS];

  // Gemini 3.x rejects empty turns and trailing "model" role turns.
  const contents: { role: string; parts: ({ text: string } | { inlineData: ImageInput })[] }[] = messages
    .filter((m) => m.content.trim().length > 0)
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
  while (contents.length > 0 && contents[contents.length - 1]?.role === "model") {
    contents.pop();
  }
  if (contents.length === 0) {
    contents.push({ role: "user", parts: [{ text: "Hello" }] });
  }
  if (image) contents.at(-1)!.parts.unshift({ inlineData: image });

  const bodyPayload = JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: {
      thinkingConfig: {
        thinkingLevel: "low",
      },
    },
  });

  const perModelTimeoutMs = image?.mimeType === "application/pdf" ? 30_000 : 15_000;
  let res: Response | null = null;
  let lastError = "";
  let lastRateLimitStatus: number | null = null;
  for (let i = 0; i < candidateModels.length; i += 1) {
    const candidate = candidateModels[i]!;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:streamGenerateContent?alt=sse`;
    let attempt: Response;
    try {
      attempt = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: bodyPayload,
        signal: AbortSignal.timeout(perModelTimeoutMs),
      });
    } catch (fetchErr) {
      const msg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
      const isTimeout =
        fetchErr instanceof Error &&
        (fetchErr.name === "TimeoutError" ||
          fetchErr.name === "AbortError" ||
          /timeout|aborted/i.test(msg));
      lastError = isTimeout
        ? `gemini (${candidate}) timed out after ${perModelTimeoutMs / 1000}s`
        : `gemini (${candidate}) request failed — ${redactSecret(msg, apiKey)}`;
      if (isTimeout && i < candidateModels.length - 1) {
        lastRateLimitStatus = 504;
        continue;
      }
      if (isTimeout) {
        throw new RateLimitError("gemini", 504, lastError);
      }
      throw new Error(lastError);
    }

    if (attempt.ok && attempt.body) {
      res = attempt;
      break;
    }

    const detail = await extractProviderError("gemini", attempt, apiKey);
    lastError = detail;

    if (attempt.status === 429 || attempt.status === 503) {
      lastRateLimitStatus = attempt.status;
      if (i < candidateModels.length - 1) continue;
      throw new RateLimitError("gemini", attempt.status, detail);
    }

    lastRateLimitStatus = null;
    if (attempt.status !== 404 || i === candidateModels.length - 1) {
      throw new Error(lastError);
    }
  }

  if (!res || !res.body) {
    if (lastRateLimitStatus !== null) {
      throw new RateLimitError("gemini", lastRateLimitStatus, lastError);
    }
    throw new Error(lastError || "gemini did not return a stream");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let cancelled = false;

  while (true) {
    if (shouldCancel && (await shouldCancel())) {
      cancelled = true;
      await reader.cancel();
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      try {
        const parsed = JSON.parse(line.slice(5).trim()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          error?: { message?: string };
        };
        if (parsed.error?.message) {
          throw new Error(
            `gemini stream error — ${redactSecret(parsed.error.message, apiKey)}`,
          );
        }
        const delta = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
        if (delta) {
          content += delta;
          await onChunk(delta);
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith("gemini stream error")) {
          throw err;
        }
        // Ignore partial chunk
      }
    }
  }
  return { content, cancelled };
}

async function streamAnthropic(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  onChunk: (delta: string) => Promise<void> | void,
  shouldCancel?: () => Promise<boolean>,
  image?: ImageInput,
): Promise<{ content: string; cancelled: boolean }> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      stream: true,
      system: systemPrompt,
      messages: withImage(messages, image, "anthropic"),
    }),
    signal: AbortSignal.timeout(45_000),
  });

  if (res.status === 429 || res.status === 529) {
    const detail = await extractProviderError("anthropic", res, apiKey);
    throw new RateLimitError("anthropic", res.status, detail);
  }
  if (!res.ok || !res.body) {
    const detail = await extractProviderError("anthropic", res, apiKey);
    throw new Error(detail);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let cancelled = false;

  while (true) {
    if (shouldCancel && (await shouldCancel())) {
      cancelled = true;
      await reader.cancel();
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      try {
        const parsed = JSON.parse(line.slice(5).trim()) as {
          type?: string;
          delta?: { type?: string; text?: string };
        };
        if (parsed.type === "content_block_delta" && parsed.delta?.text) {
          content += parsed.delta.text;
          await onChunk(parsed.delta.text);
        }
      } catch {
        // Ignore non-JSON SSE event lines
      }
    }
  }
  return { content, cancelled };
}

/**
 * Pure helper for unit testing fallback chain selection logic without DB/network side effects.
 */
export async function executeFallbackChain<T>(
  chain: string[],
  runner: (alias: string, index: number) => Promise<T>,
): Promise<{ result: T; selectedAlias: string; fallbackFrom: string | null }> {
  let lastError: unknown;
  for (let i = 0; i < chain.length; i += 1) {
    const alias = chain[i]!;
    try {
      const result = await runner(alias, i);
      return {
        result,
        selectedAlias: alias,
        fallbackFrom: i > 0 ? chain[0]! : null,
      };
    } catch (err) {
      lastError = err;
      const isRetryable =
        err instanceof RateLimitError ||
        (err instanceof Error && /429|rate limit|timeout|503|no_key/i.test(err.message));
      if (!isRetryable || i === chain.length - 1) {
        throw err;
      }
    }
  }
  throw lastError ?? new Error("All fallback providers failed");
}

export async function generateStreamingResponse(
  input: StreamGenerationInput,
): Promise<StreamGenerationResult> {
  const primary = resolveModel(input.requestedModelAlias);
  const chain = [primary.alias, ...primary.fallbackAliases];
  const uniqueChain = [...new Set(chain)].filter((alias) => (primary.isDemo || !resolveModel(alias).isDemo) && (!input.availableModels || input.availableModels.includes(alias)));

  const inputTokens =
    estimateTokens(input.systemPrompt) +
    input.messages.reduce((sum, m) => sum + estimateTokens(m.content), 0);

  let selectedModel = primary;
  let fallbackFrom: string | null = null;
  let finalKeySource: StreamGenerationResult["keySource"] = "demo";

  const outcome = await executeFallbackChain(uniqueChain, async (alias, idx) => {
    const model = resolveModel(alias);
    if (idx === 0 && input.simulateRateLimitOnPrimary) {
      throw new RateLimitError(model.provider, 429, "Simulated 429 rate limit");
    }

    if (model.provider === "demo") {
      selectedModel = model;
      fallbackFrom = idx > 0 ? primary.alias : null;
      finalKeySource = "demo";
      const demoText = buildDemoResponse(
        model,
        input.userPrompt,
        input.citations,
        input.personaSlug,
        fallbackFrom,
      );
      return streamDemo(demoText, input.onChunk, input.shouldCancel);
    }

    const resolvedKey = await resolveProviderApiKey(
      input.workspaceId,
      input.userId,
      model.provider,
    );
    if (!resolvedKey) throw new Error(`NO_KEY:${model.provider}`);

    selectedModel = model;
    fallbackFrom = idx > 0 ? primary.alias : null;
    finalKeySource = resolvedKey.source;

    if (model.provider === "gemini") {
      return streamGemini(
        resolvedKey.apiKey,
        model.providerModel,
        input.systemPrompt,
        input.messages,
        input.onChunk,
        input.shouldCancel,
        input.image,
      );
    }
    if (model.provider === "anthropic") {
      return streamAnthropic(
        resolvedKey.apiKey,
        model.providerModel,
        input.systemPrompt,
        input.messages,
        input.onChunk,
        input.shouldCancel,
        input.image,
      );
    }

    const baseUrl =
      resolvedKey.baseUrl?.replace(/\/$/, "") ??
      (model.provider === "groq"
        ? "https://api.groq.com/openai/v1"
        : model.provider === "openrouter"
          ? "https://openrouter.ai/api/v1"
          : model.provider === "ollama"
            ? "http://localhost:11434/v1"
            : "https://api.openai.com/v1");

    const extraHeaders: Record<string, string> =
      model.provider === "openrouter"
        ? { "HTTP-Referer": "https://relaymesh.dev", "X-Title": "RelayMesh" }
        : {};

    return streamOpenAiCompatible(
      `${baseUrl}/chat/completions`,
      resolvedKey.apiKey,
      model.providerModel,
      input.systemPrompt,
      input.messages,
      extraHeaders,
      model.provider,
      input.onChunk,
      input.shouldCancel,
      input.image,
    );
  });

  const outputTokens = estimateTokens(outcome.result.content);
  const db = getDb();
  await db.insert(usageLedger).values({
    workspaceId: input.workspaceId,
    roomId: input.roomId,
    userId: input.userId,
    provider: selectedModel.provider,
    modelId: selectedModel.alias,
    inputTokens,
    outputTokens,
    fallbackFrom,
  });

  return {
    content: outcome.result.content,
    modelId: selectedModel.alias,
    providerId: selectedModel.provider,
    fallbackFrom,
    inputTokens,
    outputTokens,
    cancelled: outcome.result.cancelled,
    keySource: finalKeySource,
  };
}
