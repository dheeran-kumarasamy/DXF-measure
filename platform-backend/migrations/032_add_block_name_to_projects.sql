-- Add block_name to projects and enforce project uniqueness by (architect, project name, block name)

ALTER TABLE projects
ADD COLUMN IF NOT EXISTS block_name TEXT;

UPDATE projects
SET block_name = 'Main'
WHERE block_name IS NULL OR btrim(block_name) = '';

ALTER TABLE projects
ALTER COLUMN block_name SET NOT NULL;

ALTER TABLE projects
ALTER COLUMN block_name SET DEFAULT 'Main';

CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_architect_name_block_unique
ON projects (
  COALESCE(architect_id, '00000000-0000-0000-0000-000000000000'::uuid),
  lower(btrim(name)),
  lower(btrim(block_name))
);
