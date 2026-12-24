import { z } from "zod";

const DEFAULT_DEV_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const DEFAULT_DEV_SESSION_SECRET = "relaymesh-local-dev-session-secret-change-in-production";

const EnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .default("postgresql://relaymesh:relaymesh_dev_password@localhost:5432/relaymesh"),
  ENCRYPTION_KEY: z.string().min(16).default(DEFAULT_DEV_ENC_KEY),
  SESSION_SECRET: z.string().min(16).default(DEFAULT_DEV_SESSION_SECRET),
  NEXT_PUBLIC_APP_URL: z.string().default("http://localhost:3000"),
  REALTIME_DRIVER: z.enum(["supabase", "redis", "memory"]).default("memory"),
  REDIS_URL: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().default("relaymesh-resources"),
  STORAGE_DRIVER: z.enum(["supabase", "local", "db"]).default("db"),
  GEMINI_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  OLLAMA_BASE_URL: z.string().default("http://localhost:11434"),
  MCP_ALLOW_PRIVATE_NETWORK: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  MCP_DEMO_INTERNAL_SECRET: z.string().default("relaymesh-demo-mcp-internal"),
  NEXT_PUBLIC_DEMO_MODE: z.string().optional().default("true"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = EnvSchema.safeParse({
    DATABASE_URL: process.env.DATABASE_URL || undefined,
    ENCRYPTION_KEY: process.env.ENCRYPTION_KEY || undefined,
    SESSION_SECRET: process.env.SESSION_SECRET || undefined,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || undefined,
    REALTIME_DRIVER: process.env.REALTIME_DRIVER || undefined,
    REDIS_URL: process.env.REDIS_URL || undefined,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || undefined,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || undefined,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || undefined,
    SUPABASE_STORAGE_BUCKET: process.env.SUPABASE_STORAGE_BUCKET || undefined,
    STORAGE_DRIVER: process.env.STORAGE_DRIVER || undefined,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || undefined,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY || undefined,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || undefined,
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || undefined,
    GROQ_API_KEY: process.env.GROQ_API_KEY || undefined,
    OLLAMA_BASE_URL: process.env.OLLAMA_BASE_URL || undefined,
    MCP_ALLOW_PRIVATE_NETWORK: process.env.MCP_ALLOW_PRIVATE_NETWORK || undefined,
    MCP_DEMO_INTERNAL_SECRET: process.env.MCP_DEMO_INTERNAL_SECRET || undefined,
    NEXT_PUBLIC_DEMO_MODE: process.env.NEXT_PUBLIC_DEMO_MODE || undefined,
    NODE_ENV: process.env.NODE_ENV || undefined,
  });

  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
