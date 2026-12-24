# Contributing to RelayMesh

Thank you for contributing to RelayMesh! We welcome bug reports, security disclosures, adapter drivers, and UI improvements.

## Local Development

```bash
# 1. Start PostgreSQL 17 (pgvector), Redis, and MinIO
docker compose up -d postgres redis

# 2. Install workspace dependencies
pnpm install

# 3. Copy environment template
cp .env.example .env.local

# 4. Run schema migrations and seed demo workspace
pnpm db:migrate
pnpm db:seed

# 5. Start Next.js dev server
pnpm dev
```

## Quality Gates

Before opening a pull request, ensure all checks pass:

```bash
pnpm typecheck
pnpm lint
pnpm test:unit
pnpm test:integration
pnpm build
```

## Security & Architecture Rules

- All API boundaries must validate inputs with Zod v4 schemas from `@relaymesh/shared`.
- Never return plaintext BYOK keys or MCP connector headers from any endpoint or log.
- Every RAG vector query must explicitly filter by both `workspace_id` and `room_id`.
- Mutating MCP tools must remain gated behind Human-in-the-Loop approval cards (`tool_approvals`).
- Never commit `.env*` files or credentials.
- Use Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`, `ci:`).

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
