-- Preserve existing room/private scopes. Only explicit project uploads are shared.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS instructions text NOT NULL DEFAULT '';
ALTER TABLE resources ADD COLUMN IF NOT EXISTS original_bytes bytea;
ALTER TABLE resources DROP CONSTRAINT IF EXISTS resources_visibility_check;
ALTER TABLE resources ADD CONSTRAINT resources_visibility_check
  CHECK (visibility IN ('room', 'private', 'project'));
CREATE INDEX IF NOT EXISTS resources_project_idx ON resources (workspace_id, created_at)
  WHERE visibility = 'project';
