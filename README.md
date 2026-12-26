# RelayMesh

> **Open-source multiplayer AI rooms where humans, models, shared knowledge bases, and approval-gated MCP tools collaborate live.**

[![CI](https://github.com/Rakesh-Manthri/relaymesh/actions/workflows/ci.yml/badge.svg)](https://github.com/Rakesh-Manthri/relaymesh/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0F766E.svg)](LICENSE)

**Live Production URL:** https://relaymesh-mu.vercel.app  
Sign in with your account or create one. Add a provider key to invite a model into a chat.

---

## Why RelayMesh?

- **Multiplayer by default:** Consumer AI apps are single-player threads. RelayMesh gives teams, student squads, and engineering groups a real-time room where multiple humans and multiple AI models collaborate with speaker attribution (`[DisplayName (@handle)]: message`).
- **Zero subscription lock-in (BYOK + Free Tiers):** Pool personal or workspace API keys (**Google Gemini AI Studio**, **OpenAI**, **Anthropic**, **Groq**, **OpenRouter**, or local **Ollama**) encrypted server-side with **AES-256-GCM**, plus automatic `429` fallback chains.
- **Strictly isolated shared context:** Every search checks the project. Channel and private sources stay in their original channel. Only explicitly shared project files can be retrieved in other channels.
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
- **Model picker and provider keys** — Gemini, GPT, Claude, Groq, OpenRouter, and Ollama with automatic `429` fallback and rolling context summarization.
- **Shared resources** — Upload images, PDF, Markdown, TXT, CSV, JSON, or code files (or quick notes) with HNSW cosine search and inline `[1]` citation chips opening the exact matched chunk.
- **MCP SDK v2 Connectors & HITL Gate:** Streamable HTTP + optional local stdio support, strict SSRF protection, personal vs. workspace credential isolation, and `Approve Once` / `Deny` inline cards.
- **Multiplayer Studio Extras:**
  1. **Side-by-Side Model Arena** (select two or three available models) with live voting & **Promote Winner**.
  2. **Private AI Whisper Mode** grounded in room context/RAG, hidden from peers until **Share to Room**.
  3. **Branch to new chat** to explore an alternative from a specific message in a separate channel.
  4. **Shared Live Artifacts / Split Canvas** with sandboxed HTML/SVG iframe preview (`sandbox="allow-scripts"`), Mermaid diagrams, and version line diffs.
  5. **Custom Room Personas + `⌘K` Command Palette** (select a persona from the sidebar).
  6. **Smart Thread Digest & Action Item Export** (Markdown copy + JSON download).
  7. **Live Turn Queue & Budget Telemetry Pulse** in the room header.
  8. **Message Reactions & Pinned Context.**

---

## Projects and group chat

- Each workspace is a project. Use **+** in the project rail to create one. Administrators can edit **Project instructions** for every channel. Model prompts combine those instructions with the selected persona, channel history and permitted sources.
- Each channel has an independent message history, model context, search, and digest. Switching channels preserves unsent drafts, model choices and whisper mode in memory. Reloading returns to your last channel and clears unsent drafts.
- Choose **People only** for regular chat. Select up to three configured, permitted models in the composer. The picker checks provider configuration. A provider can still be unavailable at request time. Simulated models and the sample connector remain internal to development and tests.
- Open **Appearance** in the chat header for light or dark mode. Pick a wallpaper for that channel or choose a photo. The photo stays in local browser storage.
- Open a completed public message’s menu and select **Branch to new chat**. Name the new channel. It receives an independent copy of public turns through the selected message. Replies stay linked within the copy. Whispers, pending approvals, and later messages stay in the source. A private source creates a private channel for the creator with normal workspace administrator access.
- Use the message menu to reply, react, or save a copy to the project. **Save to project** makes the selected text available across channels after confirmation. Whispers remain private until explicitly shared.
- In **Shared resources**, choose a file up to 4 MB, edit the resource name and select **Upload**. The uploader or a project administrator can rename it later. **Details** shows the original filename, upload time in local time, size and type. Downloads preserve the original file.
- **This channel** is the default. **Entire project** allows all members to download and use the source in any channel. **Only me** restricts retrieval to the uploader’s private searches and whispers in this channel.
- **Ask AI** focuses the next prompt on a file. Readable PDFs and UTF-8 text are searchable. Explicitly selecting a PNG, JPEG, GIF or WebP sends the image to the chosen provider, which must support image input. Scanned PDFs without embedded text and other binary formats are available for download.
- Originals have no timer or expiring download links. Downloads check membership on every request. Older uploads without recoverable bytes may need re-uploading. Deleting a source removes it from future retrieval, but existing messages, quotations and downloads remain.
- Administrators can create private channels and generate an invitation while viewing that channel. An invite grants access to the project, including public channels and shared resources. To keep a file within a private channel, leave the scope set to **This channel**.

### Upgrading an existing installation

Apply [0002_projects.sql](apps/web/drizzle/0002_projects.sql) to enable project instructions and native binary storage. On older installations, uploads retain exact bytes in a versioned inline format that remains readable after migration. It preserves existing visibility values and adds project instructions, project scope and original file bytes. For local development run `pnpm db:migrate`. Each deployment needs its own configured database connection and the existing encryption and session secrets. Use a test database for Playwright because the suite creates projects, channels and messages.

## One-Command Local Self-Hosting (Docker Compose)

```bash
git clone https://github.com/Rakesh-Manthri/relaymesh.git
cd relaymesh
cp .env.example .env.local

# Start PostgreSQL 17 + pgvector, Redis 7, and MinIO
docker compose up -d

# Install, migrate, seed, and launch
pnpm install --frozen-lockfile
pnpm --filter @relaymesh/shared build
pnpm --filter @relaymesh/mcp-test-server build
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

Use these seed accounts only with a local test database. Hiding the shortcuts does not disable existing accounts. Remove or secure seeded accounts before exposing a deployment.

---

## Free-Tier BYOK Setup

Inside any workspace, click **Provider keys** (left rail):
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
