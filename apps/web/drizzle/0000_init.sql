-- RelayMesh Initial Schema (PostgreSQL 16/17 + pgvector)
-- Idempotent migration safe for both local Docker Compose and Supabase Cloud.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  display_name text NOT NULL,
  handle text NOT NULL,
  avatar_color text NOT NULL DEFAULT '#0F766E',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (email);
CREATE UNIQUE INDEX IF NOT EXISTS users_handle_idx ON users (handle);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  user_agent text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_idx ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL,
  description text NOT NULL DEFAULT '',
  allowed_models jsonb NOT NULL DEFAULT '["demo-gemini","demo-claude","demo-gpt","demo-groq","gemini","gpt","claude","groq","openrouter","ollama"]'::jsonb,
  default_model text NOT NULL DEFAULT 'demo-gemini',
  summary_model text NOT NULL DEFAULT 'demo-groq',
  daily_token_limit integer NOT NULL DEFAULT 250000,
  daily_request_limit integer NOT NULL DEFAULT 500,
  cooldown_seconds integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS workspaces_slug_idx ON workspaces (slug);

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','guest')),
  daily_token_limit integer,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX IF NOT EXISTS workspace_members_user_idx ON workspace_members (user_id);

CREATE TABLE IF NOT EXISTS rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_private boolean NOT NULL DEFAULT false,
  daily_token_limit integer NOT NULL DEFAULT 100000,
  summary_text text,
  summary_up_to_message_id uuid,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS rooms_workspace_slug_idx ON rooms (workspace_id, slug);
CREATE INDEX IF NOT EXISTS rooms_workspace_idx ON rooms (workspace_id);

CREATE TABLE IF NOT EXISTS room_members (
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','guest')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS room_members_user_idx ON room_members (user_id);

CREATE TABLE IF NOT EXISTS invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid REFERENCES rooms(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  code_preview text NOT NULL,
  token_encrypted text NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','guest')),
  max_uses integer NOT NULL DEFAULT 5,
  uses_count integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS invites_code_hash_idx ON invites (code_hash);
CREATE INDEX IF NOT EXISTS invites_workspace_idx ON invites (workspace_id);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  parent_message_id uuid,
  author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  role text NOT NULL CHECK (role IN ('user','assistant','system','tool')),
  model_id text,
  provider_id text,
  persona_slug text,
  content text NOT NULL,
  is_whisper boolean NOT NULL DEFAULT false,
  whisper_owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  shared_from_whisper_id uuid,
  status text NOT NULL DEFAULT 'complete' CHECK (status IN ('streaming','complete','cancelled','error')),
  citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  token_count integer NOT NULL DEFAULT 0,
  arena_session_id uuid,
  is_pinned boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_room_created_idx ON messages (workspace_id, room_id, created_at);
CREATE INDEX IF NOT EXISTS messages_parent_idx ON messages (parent_message_id);
CREATE INDEX IF NOT EXISTS messages_arena_idx ON messages (arena_session_id);

CREATE TABLE IF NOT EXISTS message_reactions (
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS reactions_message_idx ON message_reactions (message_id);

CREATE TABLE IF NOT EXISTS stream_locks (
  room_id uuid PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
  message_id uuid,
  invoker_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  model_id text,
  status text NOT NULL DEFAULT 'idle',
  queue jsonb NOT NULL DEFAULT '[]'::jsonb,
  cancel_requested boolean NOT NULL DEFAULT false,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS arena_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  prompt_message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  candidate_message_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  promoted_message_id uuid,
  votes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS arena_room_idx ON arena_sessions (workspace_id, room_id);

CREATE TABLE IF NOT EXISTS api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  label text NOT NULL,
  key_encrypted text NOT NULL,
  key_hint text NOT NULL,
  base_url text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS api_keys_workspace_owner_idx ON api_keys (workspace_id, owner_user_id, provider);

CREATE TABLE IF NOT EXISTS usage_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  model_id text NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  fallback_from text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS usage_workspace_created_idx ON usage_ledger (workspace_id, created_at);
CREATE INDEX IF NOT EXISTS usage_room_user_created_idx ON usage_ledger (room_id, user_id, created_at);

CREATE TABLE IF NOT EXISTS resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  storage_key text NOT NULL,
  visibility text NOT NULL DEFAULT 'room' CHECK (visibility IN ('room','private')),
  raw_content_fallback text,
  chunk_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('processing','ready','error')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS resources_workspace_room_idx ON resources (workspace_id, room_id);

CREATE TABLE IF NOT EXISTS resource_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL,
  heading text,
  content text NOT NULL,
  token_count integer NOT NULL DEFAULT 0,
  embedding vector(384) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS resource_chunks_scope_idx ON resource_chunks (workspace_id, room_id, resource_id);
CREATE INDEX IF NOT EXISTS resource_chunks_embedding_hnsw_idx
  ON resource_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS mcp_connectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  transport text NOT NULL DEFAULT 'streamable_http' CHECK (transport IN ('streamable_http','stdio')),
  endpoint_url text NOT NULL,
  headers_encrypted text,
  headers_hint text,
  is_enabled boolean NOT NULL DEFAULT true,
  is_builtin_demo boolean NOT NULL DEFAULT false,
  tool_policies jsonb NOT NULL DEFAULT '{}'::jsonb,
  cached_tools jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mcp_connectors_workspace_owner_idx ON mcp_connectors (workspace_id, owner_user_id);

CREATE TABLE IF NOT EXISTS tool_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  connector_id uuid NOT NULL REFERENCES mcp_connectors(id) ON DELETE CASCADE,
  invoker_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tool_name text NOT NULL,
  arguments jsonb NOT NULL DEFAULT '{}'::jsonb,
  risk_level text NOT NULL CHECK (risk_level IN ('read_only','mutating')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied','executed','failed')),
  required_role text NOT NULL DEFAULT 'admin' CHECK (required_role IN ('owner','admin','member','guest')),
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decision_note text,
  result jsonb,
  decided_at timestamptz,
  executed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tool_approvals_room_idx ON tool_approvals (workspace_id, room_id, created_at);
CREATE INDEX IF NOT EXISTS tool_approvals_message_idx ON tool_approvals (message_id);

CREATE TABLE IF NOT EXISTS artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('code','html','svg','mermaid','markdown')),
  language text NOT NULL DEFAULT 'text',
  content text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  parent_artifact_id uuid,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS artifacts_room_created_idx ON artifacts (workspace_id, room_id, created_at);

CREATE TABLE IF NOT EXISTS personas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid REFERENCES rooms(id) ON DELETE CASCADE,
  slug text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  system_prompt text NOT NULL,
  default_model text NOT NULL DEFAULT 'demo-gemini',
  rag_enabled boolean NOT NULL DEFAULT true,
  allowed_tools jsonb NOT NULL DEFAULT '[]'::jsonb,
  avatar_color text NOT NULL DEFAULT '#0F766E',
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS personas_workspace_slug_idx ON personas (workspace_id, slug);

CREATE TABLE IF NOT EXISTS thread_digests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  title text NOT NULL,
  decisions jsonb NOT NULL DEFAULT '[]'::jsonb,
  open_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  action_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  markdown_export text NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS digests_room_idx ON thread_digests (workspace_id, room_id, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  room_id uuid REFERENCES rooms(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_workspace_created_idx ON audit_logs (workspace_id, created_at);

-- Defense in depth: Enable Row-Level Security on ALL public tables.
-- Explicit deny policies prevent accidental PostgREST Data API exposure
-- while server-side PostgreSQL connections use scoped tenant transactions.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users', 'sessions', 'workspaces', 'workspace_members', 'rooms', 'room_members',
    'invites', 'messages', 'message_reactions', 'stream_locks', 'arena_sessions',
    'api_keys', 'usage_ledger', 'resources', 'resource_chunks', 'mcp_connectors',
    'tool_approvals', 'artifacts', 'personas', 'thread_digests', 'audit_logs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS deny_public_api_all ON public.%I;', tbl);
    EXECUTE format(
      'CREATE POLICY deny_public_api_all ON public.%I FOR ALL TO PUBLIC USING (false) WITH CHECK (false);',
      tbl
    );
  END LOOP;
END $$;

-- Explicitly revoke direct PostgREST access from anon & authenticated roles if they exist (Supabase).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
  END IF;
END $$;
