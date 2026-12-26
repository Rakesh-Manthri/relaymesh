# RelayMesh — Architecture & Implementation Plan

## 1. Platform & Plugin Decisions
- **Project Name:** **RelayMesh** — open-source, self-hostable multiplayer AI rooms where multiple humans, AI models, shared documents, and MCP tools collaborate live.
- **Antigravity Plugins & MCP Servers Used:**
  - **GitHub Plugin (`gh` + `create_github_repository`):** Authenticated as `Rakesh-Manthri` — creates new public repository `Rakesh-Manthri/relaymesh`, configures topics/description/homepage, pushes `main` and `v0.1.0` tag.
  - **Vercel Plugin / MCP (`vercel-plugin`):** Authenticated (`team_Bh9DCuycsNyYBVwzkDflOkM5`, Hobby plan, GitHub connected) — chosen as primary production host over Netlify for native Next.js 16.5 App Router optimization, Fluid Compute Node.js streaming (300s timeout, zero buffering), and managed encrypted env vars. (`netlify.toml` is also shipped for contributor portability.)
  - **Supabase Plugin / MCP (`supabase`):** Authenticated (`quzxtqnszotbuczuoqqx`, `Rakesh-Manthri's Org`) — provisioned `$0` free-tier Postgres 17.12 + `pgvector 0.8.2` project `relaymesh` (`thbmpciwfnbhqihygrcw`, `ap-south-1`). Used for schema deployment, Realtime Broadcast/Presence, Storage bucket, and Security/Performance Advisors.
  - **Local Docker Engine (`docker` 29.10 + Compose v5.8):** Runs real `pgvector/pgvector:pg17`, `redis:7-alpine`, and `minio/minio` for local development and 7-layer integration tests.
  - **Chrome / Playwright:** Dual-context multi-user browser verification against both local and live deployed URLs.

## 2. Monorepo Layout (`pnpm` Workspaces)
```text
relaymesh/
├── apps/web/                     # Unified Next.js 16.5 App Router (UI + API + Streaming + MCP Host)
├── packages/shared/              # Zod v4 schemas, RBAC matrix, crypto/SSRF helpers, types, prompt builder
├── packages/mcp-test-server/     # Standalone standards-compliant MCP SDK v2 Streamable HTTP + stdio server
├── docker-compose.yml            # Self-hosted stack (Postgres+pgvector, Redis, MinIO, optional Ollama)
├── netlify.toml                  # Contributor portability config for Netlify
├── vercel.json                   # Vercel Fluid Compute & build configuration
└── .github/workflows/ci.yml      # Typecheck, lint, unit tests, and production build CI
```

## 3. Core Database Schema & ERD (PostgreSQL 17 + `pgvector`)
```mermaid
erDiagram
    users ||--o{ sessions : has
    users ||--o{ workspace_members : joins
    workspaces ||--o{ workspace_members : contains
    workspaces ||--o{ rooms : organizes
    workspaces ||--o{ invites : issues
    workspaces ||--o{ api_keys : holds_workspace_byok
    users ||--o{ api_keys : holds_personal_byok
    workspaces ||--o{ mcp_connectors : configures
    users ||--o{ mcp_connectors : configures_personal
    workspaces ||--o{ personas : defines
    workspaces ||--o{ audit_logs : records
    rooms ||--o{ room_members : grants
    rooms ||--o{ messages : contains
    rooms ||--o{ stream_locks : serializes
    rooms ||--o{ arena_sessions : compares
    rooms ||--o{ resources : stores
    resources ||--o{ resource_chunks : embeds
    rooms ||--o{ artifacts : versions
    messages ||--o{ tool_approvals : gates
    messages ||--o{ message_reactions : collects
```

### Tables (All with `public` RLS enabled)
1. `users`: `id`, `email`, `password_hash`, `display_name`, `handle`, `avatar_color`, `created_at`
2. `sessions`: `id`, `user_id`, `token_hash`, `expires_at`, `user_agent`, `created_at`
3. `workspaces`: `id`, `name`, `slug`, `instructions`, `allowed_models` (jsonb), `default_model`, `summary_model`, `daily_token_limit`, `daily_request_limit`, `cooldown_seconds`, `created_by`, `created_at`
4. `workspace_members`: `workspace_id`, `user_id`, `role` (`owner|admin|member|guest`), `daily_token_limit`, `joined_at`
5. `rooms`: `id`, `workspace_id`, `name`, `slug`, `description`, `is_private`, `daily_token_limit`, `summary_text`, `summary_up_to_message_id`, `created_by`, `created_at`
6. `room_members`: `room_id`, `user_id`, `role` (`owner|admin|member|guest`), `joined_at`
7. `invites`: `id`, `workspace_id`, `room_id`, `code_hash`, `code_preview`, `token_encrypted`, `role`, `max_uses`, `uses_count`, `expires_at`, `revoked_at`, `created_by`, `created_at`
8. `messages`: `id`, `workspace_id`, `room_id`, `parent_message_id` (links model output to prompts), `author_user_id`, `role` (`user|assistant|system|tool`), `model_id`, `provider_id`, `persona_slug`, `content`, `is_whisper`, `whisper_owner_id`, `shared_from_whisper_id`, `status` (`streaming|complete|cancelled|error`), `citations` (jsonb), `token_count`, `arena_session_id`, `is_pinned`, `metadata` (jsonb), `created_at`, `updated_at`
9. `message_reactions`: `message_id`, `user_id`, `emoji`, `created_at`
10. `stream_locks`: `room_id` (PK), `message_id`, `invoker_user_id`, `model_id`, `status`, `queue` (jsonb), `locked_until`, `cancel_requested`, `updated_at`
11. `arena_sessions`: `id`, `workspace_id`, `room_id`, `prompt_message_id`, `candidate_message_ids` (jsonb), `promoted_message_id`, `votes` (jsonb), `created_by`, `created_at`
12. `api_keys`: `id`, `workspace_id`, `owner_user_id` (NULL = workspace key), `provider` (`gemini|openai|anthropic|openrouter|groq|ollama`), `label`, `key_encrypted` (AES-256-GCM envelope), `key_hint`, `base_url`, `is_active`, `created_at`
13. `usage_ledger`: `id`, `workspace_id`, `room_id`, `user_id`, `provider`, `model_id`, `input_tokens`, `output_tokens`, `fallback_from`, `created_at`
14. `resources`: `id`, `workspace_id`, `room_id`, `uploaded_by`, `title`, `filename`, `mime_type`, `size_bytes`, `storage_key`, `visibility` (`room|private|project`), `original_bytes`, `chunk_count`, `status`, `created_at`
15. `resource_chunks`: `id`, `workspace_id`, `room_id`, `resource_id`, `chunk_index`, `content`, `heading`, `token_count`, `embedding` (`vector(384)` — supports Gemini/OpenAI projection + deterministic local semantic hash/TF-IDF fallback with HNSW cosine index), `metadata` (jsonb)
16. `mcp_connectors`: `id`, `workspace_id`, `owner_user_id` (NULL = workspace connector), `name`, `slug`, `transport` (`streamable_http|stdio`), `endpoint_url`, `headers_encrypted` (AES-256-GCM), `headers_hint`, `is_enabled`, `tool_policies` (jsonb), `cached_tools` (jsonb), `last_synced_at`, `created_at`
17. `tool_approvals`: `id`, `workspace_id`, `room_id`, `message_id`, `connector_id`, `invoker_user_id`, `tool_name`, `arguments` (jsonb), `risk_level` (`read_only|mutating`), `status` (`pending|approved|denied|executed|failed`), `required_role`, `decided_by`, `decision_note`, `result` (jsonb), `decided_at`, `executed_at`, `created_at`
18. `artifacts`: `id`, `workspace_id`, `room_id`, `message_id`, `title`, `kind` (`code|html|svg|mermaid|markdown`), `language`, `content`, `version`, `parent_artifact_id`, `created_by`, `created_at`
19. `personas`: `id`, `workspace_id`, `room_id`, `slug`, `name`, `description`, `system_prompt`, `default_model`, `rag_enabled`, `allowed_tools` (jsonb), `avatar_color`, `created_by`, `created_at`
20. `thread_digests`: `id`, `workspace_id`, `room_id`, `title`, `decisions` (jsonb), `open_questions` (jsonb), `action_items` (jsonb), `markdown_export`, `created_by`, `created_at`
21. `audit_logs`: `id`, `workspace_id`, `room_id`, `actor_user_id`, `action`, `target_type`, `target_id`, `metadata` (jsonb), `created_at`

## 4. Realtime Event Contract (`RealtimeAdapter`)
Drivers:
- `supabase`: Supabase Realtime Broadcast + Presence (cloud default; zero-socket-break serverless fan-out).
- `redis`: Redis Pub/Sub + SSE (self-hosted Docker Compose multi-instance) + optional Socket.IO WS gateway.
- `memory`: In-process EventEmitter + Postgres stream tailing (single-instance dev & test fallback).

Channel naming: `room:{workspaceId}:{roomId}` (never leaking cross-workspace data; private whispers ONLY emit to `user:{userId}` scoped channel!).

Events:
- `message:created` — persisted human/assistant/system message
- `message:chunk` — `{ messageId, seq, delta, fullLength }`
- `message:complete` — `{ messageId, status, tokenCount, citations, modelId, fallbackFrom }`
- `stream:lock` — `{ roomId, activeMessageId, modelId, invokerName, queue }`
- `presence:sync` — `{ onlineUsers[], typingUsers[] }`
- `arena:updated` — `{ arenaId, votes, promotedMessageId }`
- `tool:approval` — `{ approvalId, status, toolName, arguments, result }`
- `artifact:updated` — `{ artifactId, version, title, kind }`
- `resource:indexed` — `{ resourceId, chunkCount, status }`

## 5. RBAC Matrix
| Capability | Owner | Admin | Member | Guest |
|---|---|---|---|---|
| View public workspace rooms & stream AI | Yes | Yes | Yes | Yes |
| Send chat messages & reactions | Yes | Yes | Yes | Yes |
| Invoke AI models (within quota) | Yes | Yes | Yes | Read/Configured |
| Upload shared room RAG resources | Yes | Yes | Yes | No |
| Private Whisper & Branch to new chat | Yes | Yes | Yes | Whisper only |
| Manage personal BYOK keys & personal MCP connectors | Yes | Yes | Yes | No |
| Manage workspace BYOK keys & workspace MCP connectors | Yes | Yes | No | No |
| Approve/Deny `mutating` MCP tools | Yes | Yes | Deny self/No | No |
| Create/Revoke invites & manage room/member roles | Yes | Yes | No | No |
| Configure model allowlists, quotas & view Audit Log | Yes | Yes | No | No |
| Transfer ownership / delete workspace | Yes | No | No | No |

## 6. MCP SDK v2 Security & HITL Approval State Machine
```mermaid
stateDiagram-v2
    [*] --> ToolRequested
    ToolRequested --> AutoExecuted : read-only & allowed
    ToolRequested --> PendingApproval : mutating/sensitive
    PendingApproval --> Approved : Admin/Owner approves once
    PendingApproval --> Denied : Admin/Owner denies
    Approved --> Executed : Execute with scoped creds
    Approved --> Failed : Upstream error / timeout
    AutoExecuted --> [*]
    Executed --> [*]
    Denied --> [*]
    Failed --> [*]
```
- **Personal Connector Rule:** `mcp_connectors.owner_user_id !== null` → only runnable when `invokerUserId === owner_user_id`; credentials never sent to client or exposed to other room members.
- **SSRF Validation:** Reject `localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, non-`http(s)` schemes. Internal demo route `/api/mcp/demo` runs via internal direct loopback bypass token only for the built-in seeded demo connector.

## 7. Core + Autonomously Ideated Features
1. Real-time multi-user chat, rooms, presence, typing, turn-taking lock, cancel/stop, speaker-attributed context.
2. Governance, RBAC, signed expiring invites, admin quotas/allowlists, filterable audit logs.
3. Multi-model router (explicit selection filtered by project and provider configuration), dual-scope AES-256-GCM BYOK vault, automatic `429` fallback chain, rolling context summarizer.
4. Project, channel and private RAG uploads (PDF/MD/TXT/CSV/JSON/code + text/URL notes), `pgvector` HNSW cosine search, inline `[1]` citations opening source chunk preview drawer.
5. MCP SDK v2 Streamable HTTP + stdio host, scoped connectors, SSRF guard, HITL inline approval cards, built-in demo MCP server (`packages/mcp-test-server` + `/api/mcp/demo`).
6. **Ideated #1 — Side-by-Side Model Arena:** Multi-model responses in split card, member upvoting, "Promote Winner to Thread".
7. **Ideated #2 — Private AI Whisper Mode:** Private prompt grounded in room context/RAG, hidden from other members until one-click "Share to Room".
8. **Branch to new chat** copies completed public messages through a selected turn to an independent channel in a transaction. Private channels stay private. The copy remaps reply IDs and excludes whispers and approval gates.
9. **Ideated #4 — Shared Live Artifacts / Split Canvas:** Auto-extracted code, sandboxed HTML/SVG iframe preview, Mermaid diagrams, Markdown docs with version history & line diff viewer.
10. **Ideated #5 — Custom Room Personas + `⌘K` Command Palette:** Selectable persona presets bound to model, RAG, and tool scopes; instant keyboard command palette.
11. **Ideated #6 — Smart Thread Digest & Action Item Export:** One-click extraction of decisions, open questions, and assigned action items (Markdown / JSON export).
12. **Ideated #7 — Live Turn Queue & Budget Telemetry Pulse:** Visual queue indicator, live room token budget meter, and transparent fallback badges (`429 → switched to Groq`).
13. **Ideated #8 — Message Reactions & Pinned Context:** Emoji reactions + pin important messages for quick reference.

## 8. 7-Layer Verification Matrix
1. Static verification (`tsc --noEmit`, ESLint, `pnpm build`)
2. Unit tests (Vitest: crypto, RBAC, prompt builder, router fallback/quotas, RAG chunk/citations, MCP policy/SSRF)
3. DB & integration tests (Vitest vs real Postgres 17 + `pgvector`: auth, invites, strict cross-room RAG isolation, audit logs)
4. Realtime multi-client & concurrency tests (identical streamed chunks, turn lock serialization, whisper privacy)
5. MCP & HITL approval lifecycle tests (discovery, read-only run, personal credential isolation, Member denied → Admin approves → executed, Deny path)
6. Security & abuse tests (IDOR, privilege escalation, secret leakage audit, XSS sanitization, Supabase RLS Advisors)
7. Playwright E2E dual-browser tests (Admin + Member simultaneous contexts across all user journeys, zero console/network errors)
