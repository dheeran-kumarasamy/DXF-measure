-- Multiple BOQ versions per project.
-- Each save creates a new row; the latest version_number wins.

-- 1. Drop the legacy UNIQUE(project_id) constraint so multiple versions can coexist.
DO $$
DECLARE
  con_name text;
BEGIN
  SELECT con.conname INTO con_name
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  WHERE rel.relname = 'boqs'
    AND con.contype = 'u'
    AND con.conkey = ARRAY[(
      SELECT attnum FROM pg_attribute
      WHERE attrelid = rel.oid AND attname = 'project_id' AND NOT attisdropped
    )]::smallint[];

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE boqs DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

-- 2. Add version_number column (default 1 so legacy single-row BOQs become v1).
ALTER TABLE boqs ADD COLUMN IF NOT EXISTS version_number INTEGER;

UPDATE boqs SET version_number = 1 WHERE version_number IS NULL;

ALTER TABLE boqs ALTER COLUMN version_number SET DEFAULT 1;
ALTER TABLE boqs ALTER COLUMN version_number SET NOT NULL;

-- 3. New composite uniqueness: one version per (project, version_number).
ALTER TABLE boqs
  ADD CONSTRAINT boqs_project_version_unique UNIQUE (project_id, version_number);

-- 4. Index for "latest version" lookups.
CREATE INDEX IF NOT EXISTS idx_boqs_project_version_desc
  ON boqs (project_id, version_number DESC);
