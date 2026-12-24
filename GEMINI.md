# RelayMesh — Engineering Rules & Project Invariants

These invariants apply to every file, migration, API route, test, and deployment in this repository.

## 1. Architecture & Runtime
- **Stack:** `pnpm` workspace monorepo (`apps/web`, `packages/shared`, `packages/mcp-test-server`), Next.js `16.5.x` App Router, React 19, TypeScript strict mode, Zod v4, Drizzle ORM, PostgreSQL 17 + `pgvector`.
- **Serverless Streaming Rule:** Never set `export const runtime = 'edge'` on API routes. Run all streaming, LLM, RAG, DB, and MCP routes on the default **Node.js runtime** (Fluid Compute compatible) using unbuffered `ReadableStream` / SSE (`Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`).
- **Provider Portability:** Always program against adapter interfaces (`RealtimeAdapter`, `StorageAdapter`, `EmbeddingProvider`, `LLMProviderAdapter`). Cloud uses Supabase + Vercel; local self-hosted uses Docker Compose (Postgres+pgvector, Redis, MinIO, optional Ollama).

## 2. Security & Isolation Invariants
- **Validate Every Boundary:** Parse all API inputs, route params, env vars, tool arguments, and provider payloads with Zod v4 schemas from `@relaymesh/shared`.
- **Strict Tenant & Room Isolation:** Every query against room data—especially RAG vector similarity searches—MUST explicitly filter by both `workspace_id` AND `room_id` (plus resource visibility). Verify membership and RBAC role (`owner` | `admin` | `member` | `guest`) in API middleware before accessing or mutating data.
- **Postgres RLS Defense in Depth:** Enable Row-Level Security on every table in `public`. Revoke default PostgREST access (`anon`, `authenticated`) on server-only/sensitive tables (`users`, `sessions`, `api_keys`, `mcp_connectors`, `audit_logs`, etc.).
- **Secret Handling (AES-256-GCM):** Encrypt all BYOK provider keys and MCP connector credentials/headers with `AES-256-GCM` (random 12-byte IV, authenticated tag) using `ENCRYPTION_KEY`. Never return plaintext keys/tokens to clients, never log them, and never expose them in errors.
- **MCP Security:** Validate remote MCP server URLs with strict SSRF checks (block private/loopback/link-local/metadata IPs unless `MCP_ALLOW_PRIVATE_NETWORK=true` for explicit local self-hosting). Personal connector credentials MUST only be accessible to invocations owned by that exact user. Mutating/sensitive tools MUST pause behind a Human-in-the-Loop (HITL) approval card and log every approve/deny/execute event to `audit_logs`.
- **XSS Safety:** Sanitize rendered Markdown, code diffs, and Mermaid labels. Render HTML/SVG artifacts strictly inside sandboxed `<iframe sandbox="allow-scripts">` (never `allow-same-origin`!).

## 3. Git & Verification Hygiene
- Use Conventional Commits (`chore:`, `feat:`, `fix:`, `test:`, `ci:`, `docs:`) at each verified milestone.
- Never commit `.env*` (except `.env.example`), credentials, build outputs, or test artifacts.
- After every functional change, run `pnpm typecheck`, relevant Vitest suites, and verify `pnpm build` before milestone commits.
