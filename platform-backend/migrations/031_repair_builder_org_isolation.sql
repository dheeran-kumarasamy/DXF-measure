-- Repair builder account isolation.
-- Some invited builders were previously attached to the inviting architect organization,
-- which caused builder-scoped estimates and pricing to be shared across multiple builders.
-- This migration re-homes each affected builder into a dedicated builder organization.

DO $$
DECLARE
  builder_row RECORD;
  new_org_id UUID;
  inferred_name TEXT;
BEGIN
  FOR builder_row IN
    SELECT
      u.id AS user_id,
      u.email,
      u.organization_id,
      bp.company_name,
      o.type AS organization_type
    FROM users u
    LEFT JOIN builder_profiles bp ON bp.user_id = u.id
    LEFT JOIN organizations o ON o.id = u.organization_id
    WHERE u.role = 'builder'
      AND (u.organization_id IS NULL OR COALESCE(o.type, '') <> 'builder')
  LOOP
    inferred_name := NULLIF(BTRIM(builder_row.company_name), '');

    IF inferred_name IS NULL THEN
      inferred_name := BTRIM(
        REGEXP_REPLACE(
          SPLIT_PART(LOWER(COALESCE(builder_row.email, 'builder')), '@', 1),
          '[^a-z0-9]+',
          ' ',
          'g'
        )
      );

      IF inferred_name = '' THEN
        inferred_name := 'Builder';
      END IF;

      inferred_name := inferred_name || ' Builder';
    END IF;

    INSERT INTO organizations (name, type)
    VALUES (inferred_name, 'builder')
    RETURNING id INTO new_org_id;

    UPDATE users
    SET organization_id = new_org_id,
        org_role = NULL
    WHERE id = builder_row.user_id;
  END LOOP;
END $$;