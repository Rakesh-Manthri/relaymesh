# RelayMesh

> **Open-source multiplayer AI rooms where humans, models, shared knowledge bases, and approval-gated MCP tools collaborate live.**

[![CI](https://github.com/Rakesh-Manthri/relaymesh/actions/workflows/ci.yml/badge.svg)](https://github.com/Rakesh-Manthri/relaymesh/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0F766E.svg)](LICENSE)

**Live Production URL:** https://relaymesh-mu.vercel.app  
**Live Demo MCP Endpoint:** https://relaymesh-mu.vercel.app/api/mcp/demo  
**Zero-key Sandbox:** Sign in via **Demo Admin** or **Demo Member** on the login page to experience real-time multi-user streaming, Model Arena, Private Whispers, RAG citations, and HITL MCP approvals on `$0` before entering real API keys.

---

## Why RelayMesh?

- **Multiplayer by default:** Consumer AI apps are single-player threads. RelayMesh gives teams, student squads, and engineering groups a real-time room where multiple humans and multiple AI models collaborate with speaker attribution (`[DisplayName (@handle)]: message`).
- **Zero subscription lock-in (BYOK + Free Tiers):** Pool personal or workspace API keys (**Google Gemini AI Studio**, **OpenAI**, **Anthropic**, **Groq**, **OpenRouter**, or local **Ollama**) encrypted server-side with **AES-256-GCM**, plus automatic `429` fallback chains.
- **Strictly isolated shared context:** Room knowledge bases run on PostgreSQL `pgvector` with mandatory `WHERE workspace_id = $1 AND room_id = $2` filtering and inline `[1]` source citation preview drawers.
- **Safe shared MCP tooling:** Built on **MCP TypeScript SDK v2** (`@modelcontextprotocol/client` & `@modelcontextprotocol/server`), isolating personal connector credentials from other members and pausing every mutating tool behind an inline **Human-in-the-Loop (HITL) Approval Card**.

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients["Connected Browsers (Desktop & Mobile)"]
    A["Admin / Owner"]
    B["Invited Member"]
  end

  subgraph Web["Next.js 16.5 App Router (Node.js Fluid Compute)"]
    UI["Studio Workspace UI (Light / Dark)"]
    API["REST + Unbuffered SSE Streaming Routes"]
    LOCK["Per-Room Atomic Stream Lock & Queue"]
    ROUTER["Multi-Model LLM Router + 429 Fallback"]
    VAULT["AES-256-GCM Dual-Scope BYOK Vault"]
    MCP["MCP SDK v2 Host + SSRF Guard + HITL Gate"]
  end

  subgraph Data["Portable Adapters"]
    PG[("PostgreSQL 17 + pgvector (RLS)")]
    RT["RealtimeAdapter (Supabase Broadcast / Redis PubSub / Memory)"]
    ST["StorageAdapter (Supabase Storage / Local / DB)"]
  end

  A --> UI
  B --> UI
  UI --> API
  API --> LOCK
  LOCK --> ROUTER
  ROUTER --> VAULT
  API --> MCP
  API --> PG
  API --> ST
  ROUTER --> RT
  RT --> A
  RT --> B
```

---

## Core & Multiplayer Features

- **Real-Time Multi-User Chat:** Rooms, live presence indicators, atomic turn-taking lock/queue, Cancel/Stop generation, and structured speaker attribution.
- **Governance & RBAC:** `Owner`, `Admin`, `Member`, and `Guest` roles, signed expiring invite links (with max uses & revocation), token/request quotas, model allowlists, and filterable Audit Logs.
- **Multi-Model Router & Dual-Scope BYOK Vault:** `@gemini`, `@gpt`, `@claude`, `@groq`, `@openrouter`, `@ollama`, and deterministic `@demo-*` models with automatic `429` fallback and rolling context summarization.
- **Room-Scoped `pgvector` RAG:** Upload PDF, Markdown, TXT, CSV, JSON, or code files (or quick notes) with HNSW cosine search and inline `[1]` citation chips opening the exact matched chunk.
- **MCP SDK v2 Connectors & HITL Gate:** Streamable HTTP + optional local stdio support, strict SSRF protection, personal vs. workspace credential isolation, and `Approve Once` / `Deny` inline cards.
- **Multiplayer Studio Extras:**
  1. **Side-by-Side Model Arena** (`@demo-gemini @demo-claude`) with live voting & **Promote Winner**.
  2. **Private AI Whisper Mode** grounded in room context/RAG, hidden from peers until **Share to Room**.
  3. **Context Branching (Fork & Merge)** to explore alternatives and merge conclusions back cleanly.
  4. **Shared Live Artifacts / Split Canvas** with sandboxed HTML/SVG iframe preview (`sandbox="allow-scripts"`), Mermaid diagrams, and version line diffs.
  5. **Custom Room Personas + `⌘K` Command Palette** (`@architect`, `@reviewer`, `@tutor`).
  6. **Smart Thread Digest & Action Item Export** (Markdown copy + JSON download).
  7. **Live Turn Queue & Budget Telemetry Pulse** in the room header.
  8. **Message Reactions & Pinned Context.**

---

## One-Command Local Self-Hosting (Docker Compose)

```bash
git clone https://github.com/Rakesh-Manthri/relaymesh.git
cd relaymesh
cp .env.example .env.local

# Start PostgreSQL 17 + pgvector, Redis 7, and MinIO
docker compose up -d

# Install, migrate, seed, and launch
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev
```

Optional local Ollama model profile:

```bash
docker compose --profile ollama up -d
```

Open `http://localhost:3000` and sign in with:
- **Demo Admin (Owner):** `admin@relaymesh.dev` / `RelayAdmin!2026`
- **Demo Member:** `maya@relaymesh.dev` / `RelayMember!2026`

*(Change or disable demo accounts by setting `NEXT_PUBLIC_DEMO_MODE=false` and custom seed passwords in production.)*

---

## Free-Tier BYOK Setup

Inside any workspace, click **BYOK Key Vault** (left rail):
1. **Google Gemini (AI Studio):** Create a free key at Google AI Studio and save under **Personal** or **Workspace** scope.
2. **Groq / OpenRouter:** Add free-tier OpenAI-compatible keys to enable fast fallback when a primary provider hits `429`.
3. **Ollama:** Point `OLLAMA_BASE_URL` at your self-hosted instance for fully offline inference.

Keys are encrypted at rest with `AES-256-GCM` (`ENCRYPTION_KEY`) and never returned in plaintext to clients or logs.

---

## Verification & Testing

```bash
pnpm typecheck          # Layer 1: Strict TypeScript across all packages
pnpm lint               # Layer 1: ESLint (Next.js 16 + React 19 rules)
pnpm test:unit          # Layer 2: Crypto, RBAC, prompt builder, fallback, RAG, SSRF
pnpm test:integration   # Layers 3-6: Postgres pgvector isolation, realtime, turn locks, MCP HITL, RLS
pnpm build              # Layer 1: Full production build
pnpm test:e2e           # Layer 7: Dual-browser Playwright multi-user E2E
```

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).  
Licensed under the [MIT License](LICENSE).
