-- Invitations and estimates can be scoped to a specific BOQ version.
-- NULL boq_version_number = legacy / project-wide (no version restriction).

-- 1. user_invites: add boq_version_number (no FK because boqs are versioned per project,
--    not by a single id; we validate at the API layer instead).
ALTER TABLE user_invites
  ADD COLUMN IF NOT EXISTS boq_version_number INTEGER;

CREATE INDEX IF NOT EXISTS idx_user_invites_project_boq_version
  ON user_invites (project_id, boq_version_number);

-- 2. estimates: add boq_version_number so a builder org can submit one estimate
--    per (project, BOQ version). Replace the old project+org UNIQUE with a unique
--    index that treats NULL as 0 so legacy/un-versioned rows still de-dupe.
ALTER TABLE estimates
  ADD COLUMN IF NOT EXISTS boq_version_number INTEGER;

DO $$
DECLARE
  con_name text;
BEGIN
  SELECT con.conname INTO con_name
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  WHERE rel.relname = 'estimates'
    AND con.contype = 'u'
    AND con.conkey = ARRAY(
      SELECT attnum FROM pg_attribute
      WHERE attrelid = rel.oid
        AND attname IN ('project_id', 'builder_org_id')
        AND NOT attisdropped
      ORDER BY attnum
    )::smallint[];

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE estimates DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS estimates_project_org_version_unique
  ON estimates (project_id, builder_org_id, COALESCE(boq_version_number, 0));

CREATE INDEX IF NOT EXISTS idx_estimates_project_boq_version
  ON estimates (project_id, boq_version_number);
