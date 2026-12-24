import type { ModelDefinition } from "./types.js";

export const MODEL_CATALOG: ModelDefinition[] = [
  {
    id: "demo/gemini-flash",
    alias: "gemini",
    provider: "gemini",
    providerModel: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    shortLabel: "Gemini",
    description: "Fast multimodal reasoning via Google AI Studio free tier (uses Demo stream when no key is set).",
    badgeColor: "#2563EB",
    isDemo: false,
    isLightweight: true,
    supportsTools: true,
    maxContextTokens: 128000,
    fallbackAliases: ["groq", "openrouter", "demo-gemini"],
  },
  {
    id: "openai/gpt-4o-mini",
    alias: "gpt",
    provider: "openai",
    providerModel: "gpt-4o-mini",
    label: "GPT-4o mini",
    shortLabel: "GPT",
    description: "OpenAI fast model via BYOK key (uses Demo stream when no key is set).",
    badgeColor: "#047857",
    isDemo: false,
    isLightweight: true,
    supportsTools: true,
    maxContextTokens: 128000,
    fallbackAliases: ["openrouter", "groq", "demo-gpt"],
  },
  {
    id: "anthropic/claude-sonnet",
    alias: "claude",
    provider: "anthropic",
    providerModel: "claude-sonnet-4-20250514",
    label: "Claude Sonnet",
    shortLabel: "Claude",
    description: "Anthropic balanced engineering model via BYOK key (uses Demo stream when no key is set).",
    badgeColor: "#C2410C",
    isDemo: false,
    isLightweight: false,
    supportsTools: true,
    maxContextTokens: 200000,
    fallbackAliases: ["gemini", "openrouter", "demo-claude"],
  },
  {
    id: "groq/llama-3.3-70b",
    alias: "groq",
    provider: "groq",
    providerModel: "llama-3.3-70b-versatile",
    label: "Groq Llama 3.3 70B",
    shortLabel: "Groq",
    description: "Ultra-fast inference via Groq free/BYOK tier (uses Demo stream when no key is set).",
    badgeColor: "#B45309",
    isDemo: false,
    isLightweight: true,
    supportsTools: true,
    maxContextTokens: 128000,
    fallbackAliases: ["openrouter", "gemini", "demo-groq"],
  },
  {
    id: "openrouter/free",
    alias: "openrouter",
    provider: "openrouter",
    providerModel: "meta-llama/llama-3.3-70b-instruct:free",
    label: "OpenRouter Free Router",
    shortLabel: "OpenRouter",
    description: "OpenRouter free/BYOK catalog endpoint (uses Demo stream when no key is set).",
    badgeColor: "#475569",
    isDemo: false,
    isLightweight: true,
    supportsTools: true,
    maxContextTokens: 128000,
    fallbackAliases: ["groq", "gemini", "demo-gemini"],
  },
  {
    id: "ollama/local",
    alias: "ollama",
    provider: "ollama",
    providerModel: "llama3.2",
    label: "Ollama Local",
    shortLabel: "Ollama",
    description: "Self-hosted local model via Ollama OpenAI-compatible API.",
    badgeColor: "#334155",
    isDemo: false,
    isLightweight: true,
    supportsTools: false,
    maxContextTokens: 32000,
    fallbackAliases: ["demo-gemini"],
  },
  {
    id: "demo/gemini-sim",
    alias: "demo-gemini",
    provider: "demo",
    providerModel: "relaymesh-demo-architect",
    label: "Demo Gemini (Zero-Cost)",
    shortLabel: "Demo Gemini",
    description: "Deterministic streaming model for instant zero-key sandbox collaboration, RAG, and MCP demos.",
    badgeColor: "#0F766E",
    isDemo: true,
    isLightweight: true,
    supportsTools: true,
    maxContextTokens: 64000,
    fallbackAliases: [],
  },
  {
    id: "demo/claude-sim",
    alias: "demo-claude",
    provider: "demo",
    providerModel: "relaymesh-demo-reviewer",
    label: "Demo Claude (Zero-Cost)",
    shortLabel: "Demo Claude",
    description: "Deterministic analytical reviewer model for side-by-side Arena comparisons.",
    badgeColor: "#B45309",
    isDemo: true,
    isLightweight: true,
    supportsTools: true,
    maxContextTokens: 64000,
    fallbackAliases: [],
  },
  {
    id: "demo/gpt-sim",
    alias: "demo-gpt",
    provider: "demo",
    providerModel: "relaymesh-demo-builder",
    label: "Demo GPT (Zero-Cost)",
    shortLabel: "Demo GPT",
    description: "Deterministic implementation-focused model producing code & Mermaid artifacts.",
    badgeColor: "#047857",
    isDemo: true,
    isLightweight: true,
    supportsTools: true,
    maxContextTokens: 64000,
    fallbackAliases: [],
  },
  {
    id: "demo/groq-sim",
    alias: "demo-groq",
    provider: "demo",
    providerModel: "relaymesh-demo-fast",
    label: "Demo Groq (Zero-Cost)",
    shortLabel: "Demo Groq",
    description: "Ultra-fast deterministic summarizer model for digests and rolling context.",
    badgeColor: "#0369A1",
    isDemo: true,
    isLightweight: true,
    supportsTools: false,
    maxContextTokens: 32000,
    fallbackAliases: [],
  },
];

export const MODEL_BY_ALIAS = new Map<string, ModelDefinition>(
  MODEL_CATALOG.map((m) => [m.alias.toLowerCase(), m]),
);

export const MODEL_BY_ID = new Map<string, ModelDefinition>(
  MODEL_CATALOG.map((m) => [m.id, m]),
);

export function resolveModel(aliasOrId: string | null | undefined): ModelDefinition {
  if (!aliasOrId) return MODEL_BY_ALIAS.get("demo-gemini")!;
  const cleaned = aliasOrId.trim().replace(/^@/, "").toLowerCase();
  return (
    MODEL_BY_ALIAS.get(cleaned) ??
    MODEL_BY_ID.get(aliasOrId.trim()) ??
    MODEL_CATALOG.find((m) => m.providerModel.toLowerCase() === cleaned) ??
    MODEL_BY_ALIAS.get("demo-gemini")!
  );
}

export interface ParsedMentions {
  modelAliases: string[];
  personaSlugs: string[];
  memberHandles: string[];
  cleanedPrompt: string;
}

export function parseMentions(
  content: string,
  knownPersonas: string[] = [],
  knownMembers: string[] = [],
): ParsedMentions {
  const personaSet = new Set(knownPersonas.map((p) => p.toLowerCase()));
  const memberSet = new Set(knownMembers.map((m) => m.toLowerCase()));
  const modelAliases: string[] = [];
  const personaSlugs: string[] = [];
  const memberHandles: string[] = [];

  const regex = /(?:^|\s)@([a-zA-Z0-9][a-zA-Z0-9_-]{1,31})/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const token = match[1]?.toLowerCase();
    if (!token) continue;
    if (MODEL_BY_ALIAS.has(token)) {
      if (!modelAliases.includes(token)) modelAliases.push(token);
    } else if (personaSet.has(token)) {
      if (!personaSlugs.includes(token)) personaSlugs.push(token);
    } else if (memberSet.has(token)) {
      if (!memberHandles.includes(token)) memberHandles.push(token);
    }
  }

  return {
    modelAliases,
    personaSlugs,
    memberHandles,
    cleanedPrompt: content.trim(),
  };
}
