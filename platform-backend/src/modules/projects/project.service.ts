import { pool } from "../../config/db";

let hasBuildingMetadataColumnsCache: boolean | null = null;
let hasCurrencyCodeColumnCache: boolean | null = null;
let hasBoqSourceProjectIdColumnCache: boolean | null = null;

async function hasBuildingMetadataColumns() {
  if (hasBuildingMetadataColumnsCache !== null) {
    return hasBuildingMetadataColumnsCache;
  }

  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS count
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'project_revisions'
       AND column_name IN ('building_type', 'floors_above_ground', 'floors_below_ground')`
  );

  hasBuildingMetadataColumnsCache = Number(rows[0]?.count || 0) >= 3;
  return hasBuildingMetadataColumnsCache;
}

async function hasCurrencyCodeColumn() {
  if (hasCurrencyCodeColumnCache !== null) {
    return hasCurrencyCodeColumnCache;
  }

  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS count
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'project_revisions'
       AND column_name = 'currency_code'`
  );

  hasCurrencyCodeColumnCache = Number(rows[0]?.count || 0) >= 1;
  return hasCurrencyCodeColumnCache;
}

async function hasBoqSourceProjectIdColumn() {
  if (hasBoqSourceProjectIdColumnCache !== null) {
    return hasBoqSourceProjectIdColumnCache;
  }

  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS count
     FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'boq_projects'
       AND column_name = 'source_project_id'`
  );

  hasBoqSourceProjectIdColumnCache = Number(rows[0]?.count || 0) >= 1;
  return hasBoqSourceProjectIdColumnCache;
}

async function resolveCanonicalProjectId(inputProjectId: string): Promise<string> {
  const projectId = String(inputProjectId || "").trim();
  if (!projectId) return projectId;

  const directProject = await pool.query(
    `SELECT id FROM projects WHERE id = $1 LIMIT 1`,
    [projectId]
  );
  if (directProject.rows.length) {
    return projectId;
  }

  try {
    const hasSourceProjectId = await hasBoqSourceProjectIdColumn();

    const boqRes = await pool.query(
      hasSourceProjectId
        ? `SELECT source_project_id, notes
           FROM boq_projects
           WHERE id = $1
           LIMIT 1`
        : `SELECT NULL::uuid AS source_project_id, notes
           FROM boq_projects
           WHERE id = $1
           LIMIT 1`,
      [projectId]
    );

    if (!boqRes.rows.length) {
      return projectId;
    }

    const sourceProjectId = boqRes.rows[0]?.source_project_id;
    if (sourceProjectId) {
      return String(sourceProjectId);
    }

    const notes = String(boqRes.rows[0]?.notes || "");
    const match = notes.match(/source_project_id:([0-9a-fA-F-]{36})/);
    if (match?.[1]) {
      return match[1];
    }
  } catch {
    return projectId;
  }

  return projectId;
}

interface CreateProjectInput {
  name: string;
  blockName: string;
  description?: string;
  siteAddress: string;
  latitude?: number;
  longitude?: number;
  startDate: string;
  durationMonths: number;
  buildingType: string;
  floorsAboveGround: number;
  floorsBelowGround: number;
  currencyCode: string;
  userId: string | null;
}

export async function createProjectWithRevision(input: CreateProjectInput) {
  const client = await pool.connect();
  const hasBuildingMetadata = await hasBuildingMetadataColumns();
  const hasCurrencyCode = await hasCurrencyCodeColumn();

  try {
    await client.query("BEGIN");

    const duplicateCheck = await client.query(
      `SELECT id
       FROM projects
       WHERE COALESCE(architect_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
         AND lower(btrim(name)) = lower(btrim($2))
         AND lower(btrim(block_name)) = lower(btrim($3))
       LIMIT 1`,
      [input.userId, input.name, input.blockName]
    );

    if (duplicateCheck.rows.length) {
      throw new Error("A project with the same name and block already exists");
    }

    const projectRes = await client.query(
      `INSERT INTO projects (name, block_name, description, architect_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [input.name, input.blockName, input.description || null, input.userId]
    );

    const projectId = projectRes.rows[0].id;

    if (hasBuildingMetadata && hasCurrencyCode) {
      await client.query(
        `INSERT INTO project_revisions (
          project_id,
          revision_number,
          site_address,
          latitude,
          longitude,
          tentative_start_date,
          duration_months,
          building_type,
          floors_above_ground,
          floors_below_ground,
          currency_code,
          issued_by
        ) VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          projectId,
          input.siteAddress,
          input.latitude || null,
          input.longitude || null,
          input.startDate,
          input.durationMonths,
          input.buildingType,
          input.floorsAboveGround,
          input.floorsBelowGround,
          input.currencyCode,
          input.userId,
        ]
      );
    } else if (hasBuildingMetadata) {
      await client.query(
        `INSERT INTO project_revisions (
          project_id,
          revision_number,
          site_address,
          latitude,
          longitude,
          tentative_start_date,
          duration_months,
          building_type,
          floors_above_ground,
          floors_below_ground,
          issued_by
        ) VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          projectId,
          input.siteAddress,
          input.latitude || null,
          input.longitude || null,
          input.startDate,
          input.durationMonths,
          input.buildingType,
          input.floorsAboveGround,
          input.floorsBelowGround,
          input.userId,
        ]
      );
    } else {
      await client.query(
        `INSERT INTO project_revisions (
          project_id,
          revision_number,
          site_address,
          latitude,
          longitude,
          tentative_start_date,
          duration_months,
          issued_by
        ) VALUES ($1, 1, $2, $3, $4, $5, $6, $7)`,
        [
          projectId,
          input.siteAddress,
          input.latitude || null,
          input.longitude || null,
          input.startDate,
          input.durationMonths,
          input.userId,
        ]
      );
    }

    await client.query(
      `INSERT INTO audit_logs (project_id, user_id, action, metadata)
       VALUES ($1, $2, 'PROJECT_CREATED', $3)`,
      [
        projectId,
        input.userId,
        JSON.stringify({ name: input.name, blockName: input.blockName }),
      ]
    );

    await client.query("COMMIT");

    return { projectId };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function getProjects(architectId: string | null) {
  const hasBuildingMetadata = await hasBuildingMetadataColumns();

  const buildingProjection = hasBuildingMetadata
    ? `pr.building_type,
           pr.floors_above_ground,
           pr.floors_below_ground`
    : `NULL::text AS building_type,
           NULL::int AS floors_above_ground,
           NULL::int AS floors_below_ground`;

  const revisionProjection = hasBuildingMetadata
    ? `SELECT site_address, tentative_start_date, duration_months, building_type, floors_above_ground, floors_below_ground
           FROM project_revisions
           WHERE project_id = p.id
           ORDER BY revision_number DESC
           LIMIT 1`
    : `SELECT site_address, tentative_start_date, duration_months,
              NULL::text AS building_type,
              NULL::int AS floors_above_ground,
              NULL::int AS floors_below_ground
           FROM project_revisions
           WHERE project_id = p.id
           ORDER BY revision_number DESC
           LIMIT 1`;

  if (!architectId) {
    return [];
  }

  const requesterRes = await pool.query(
    `SELECT id, role, organization_id, org_role
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [architectId]
  );

  const requester = requesterRes.rows[0];
  if (!requester) {
    return [];
  }

  if (String(requester.role || "").toLowerCase() === "architect" && !requester.organization_id) {
    const fallbackInviteRes = await pool.query(
      `SELECT organization_id
       FROM user_invites
       WHERE user_id = $1
         AND role = 'architect'
         AND accepted_at IS NOT NULL
         AND organization_id IS NOT NULL
       ORDER BY accepted_at DESC
       LIMIT 1`,
      [architectId]
    );

    const inferredOrgId = fallbackInviteRes.rows[0]?.organization_id || null;

    if (inferredOrgId) {
      await pool.query(
        `UPDATE users
         SET organization_id = $1,
             org_role = COALESCE(org_role, 'member')
         WHERE id = $2
           AND organization_id IS NULL`,
        [inferredOrgId, architectId]
      );

      requester.organization_id = inferredOrgId;
      requester.org_role = 'member';
    }
  }

  if (String(requester.role || "").toLowerCase() === "architect" && requester.organization_id) {
    const isHead = String(requester.org_role || "").toLowerCase() === "head";
    
    // If architect head: show all org projects
    // If architect member: show only assigned projects + own created projects
    if (isHead) {
      const orgRes = await pool.query(
        `SELECT
           p.id,
           p.name,
           p.block_name,
           p.description,
           p.created_at,
           p.architect_id,
           p.boq_id,
           pr.site_address,
           pr.tentative_start_date,
           pr.duration_months,
           ${buildingProjection}
         FROM projects p
         JOIN users project_architect ON project_architect.id = p.architect_id
         LEFT JOIN LATERAL (
           ${revisionProjection}
         ) pr ON true
         WHERE project_architect.organization_id = $1
            OR p.architect_id = $2
         ORDER BY p.created_at DESC`,
        [requester.organization_id, architectId]
      );

      return orgRes.rows;
    } else {
      // Member: show only projects they've been assigned to via invites + own created projects
      const memberRes = await pool.query(
        `SELECT DISTINCT
           p.id,
           p.name,
           p.block_name,
           p.description,
           p.created_at,
           p.architect_id,
           p.boq_id,
           pr.site_address,
           pr.tentative_start_date,
           pr.duration_months,
           ${buildingProjection}
         FROM projects p
         LEFT JOIN LATERAL (
           ${revisionProjection}
         ) pr ON true
         WHERE (
           -- Project they created
           p.architect_id = $1
           OR
           -- Project explicitly assigned to them via invite
           EXISTS (
             SELECT 1
             FROM user_invites ui
             WHERE ui.project_id = p.id
               AND ui.user_id = $1
               AND ui.role = 'architect'
               AND ui.accepted_at IS NOT NULL
           )
         )
         ORDER BY p.created_at DESC`,
        [architectId]
      );

      return memberRes.rows;
    }
  }

  const res = await pool.query(
    `SELECT
       p.id,
       p.name,
       p.block_name,
       p.description,
       p.created_at,
       p.architect_id,
       p.boq_id,
       pr.site_address,
       pr.tentative_start_date,
       pr.duration_months,
       ${buildingProjection}
     FROM projects p
     LEFT JOIN LATERAL (
       ${revisionProjection}
     ) pr ON true
     WHERE p.architect_id = $1
     ORDER BY p.created_at DESC`,
    [architectId]
  );

  return res.rows;
}

export async function getProjectById(projectId: string, userId: string) {
  const canonicalProjectId = await resolveCanonicalProjectId(projectId);
  const hasBuildingMetadata = await hasBuildingMetadataColumns();
  const hasCurrencyCode = await hasCurrencyCodeColumn();

  const revisionProjection = hasBuildingMetadata && hasCurrencyCode
    ? `SELECT site_address, tentative_start_date, duration_months, building_type, floors_above_ground, floors_below_ground, currency_code
       FROM project_revisions
       WHERE project_id = p.id
       ORDER BY revision_number DESC
       LIMIT 1`
    : `SELECT site_address, tentative_start_date, duration_months,
              ${hasBuildingMetadata ? "building_type," : "NULL::text AS building_type,"}
              ${hasBuildingMetadata ? "floors_above_ground, floors_below_ground," : "NULL::int AS floors_above_ground, NULL::int AS floors_below_ground,"}
              ${hasCurrencyCode ? "currency_code" : "NULL::text AS currency_code"}
       FROM project_revisions
       WHERE project_id = p.id
       ORDER BY revision_number DESC
       LIMIT 1`;

  const query = `
    SELECT
      p.id,
      p.name,
      p.block_name,
      p.description,
      p.created_at,
      p.architect_id,
      p.boq_id,
      pr.site_address,
      pr.tentative_start_date,
      pr.duration_months,
      pr.building_type,
      pr.floors_above_ground,
      pr.floors_below_ground,
      pr.currency_code
    FROM projects p
    LEFT JOIN LATERAL (
      ${revisionProjection}
    ) pr ON true
    WHERE p.id = $1
    LIMIT 1
  `;

  try {
    const { rows } = await pool.query(query, [canonicalProjectId]);
    if (!rows.length) {
      throw new Error("Project not found");
    }
    return {
      ...rows[0],
      source_project_id: canonicalProjectId,
      resolved_source_project_id: canonicalProjectId,
    };
  } catch (err: any) {
    if (err.message && err.message.includes("column")) {
      const simpleQuery = `
        SELECT
          p.id,
          p.name,
          p.block_name,
          p.description,
          p.created_at,
          p.architect_id,
          p.boq_id,
          pr.site_address,
          pr.tentative_start_date,
          pr.duration_months
        FROM projects p
        LEFT JOIN LATERAL (
          SELECT 
            site_address, 
            tentative_start_date, 
            duration_months
          FROM project_revisions
          WHERE project_id = p.id
          ORDER BY revision_number DESC
          LIMIT 1
        ) pr ON true
        WHERE p.id = $1
        LIMIT 1
      `;
      const { rows } = await pool.query(simpleQuery, [canonicalProjectId]);
      if (!rows.length) {
        throw new Error("Project not found");
      }
      return {
        ...rows[0],
        building_type: null,
        floors_above_ground: null,
        floors_below_ground: null,
        currency_code: null,
        source_project_id: canonicalProjectId,
        resolved_source_project_id: canonicalProjectId,
      };
    }
    throw err;
  }
}

export async function getProjectTeamMembers(projectId: string, userId: string) {
  const canonicalProjectId = await resolveCanonicalProjectId(projectId);
  // First, verify user has access to this project
  const projectRes = await pool.query(
    `SELECT p.id, p.architect_id
     FROM projects p
     WHERE p.id = $1`,
    [canonicalProjectId]
  );

  if (!projectRes.rows.length) {
    // Project ID isn't in the canonical projects table (e.g. boq_projects-only
    // row without a source_project_id link). No team to show — return an empty
    // list rather than 400 so the detail page renders cleanly.
    return [];
  }

  // Check that the caller still exists.
  const userAccessRes = await pool.query(
    `SELECT u.id, u.organization_id
     FROM users u
     WHERE u.id = $1`,
    [userId]
  );

  if (!userAccessRes.rows.length) {
    throw new Error("User not found");
  }

  // Get all architects (head and team members) with access to this project.
  // u.created_at must be in the SELECT list so ORDER BY works with DISTINCT.
  const teamMembersRes = await pool.query(
    `SELECT DISTINCT
       u.id,
       u.email,
       u.email AS name,
       u.org_role,
       u.created_at,
       CASE
         WHEN u.id = $1 THEN 'Project Owner'
         WHEN ui.user_id IS NOT NULL AND ui.accepted_at IS NOT NULL THEN 'Invited'
         ELSE 'Organization'
       END AS access_type
     FROM users u
     LEFT JOIN user_invites ui ON ui.user_id = u.id
       AND ui.project_id = $2
       AND ui.role = 'architect'
     WHERE (
       u.id = $1
       OR
       (u.organization_id IS NOT NULL
        AND u.organization_id = (SELECT organization_id FROM users WHERE id = $1)
        AND u.role = 'architect')
       OR
       (ui.user_id IS NOT NULL AND ui.accepted_at IS NOT NULL)
     )
     ORDER BY u.created_at ASC`,
    [userId, canonicalProjectId]
  );

  return teamMembersRes.rows;
}

export async function inviteTeamMemberToProject(projectId: string, userId: string, email: string) {
  const canonicalProjectId = await resolveCanonicalProjectId(projectId);
  // Verify user is architect head
  const userRes = await pool.query(
    `SELECT u.id, u.role, u.organization_id, u.org_role
     FROM users u
     WHERE u.id = $1`,
    [userId]
  );

  if (!userRes.rows.length) {
    throw new Error("Unauthorized");
  }

  const user = userRes.rows[0];

  if (String(user.role || "").toLowerCase() !== "architect") {
    throw new Error("Unauthorized - only architects can invite team members");
  }

  if (String(user.org_role || "").toLowerCase() !== "head") {
    throw new Error("Unauthorized - only Architect Head can invite team members");
  }

  // Verify project belongs to their organization
  const projectRes = await pool.query(
    `SELECT p.id, u.organization_id
     FROM projects p
     JOIN users u ON u.id = p.architect_id
     WHERE p.id = $1`,
    [canonicalProjectId]
  );

  if (!projectRes.rows.length) {
    throw new Error("Project not found");
  }

  const project = projectRes.rows[0];

  if (project.organization_id !== user.organization_id) {
    throw new Error("You can only invite team members to projects in your organization");
  }

  // Check if user with this email already exists
  const existingUserRes = await pool.query(
    `SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
    [email]
  );

  if (existingUserRes.rows.length === 0) {
    // User doesn't exist yet - create an invite for new user
    const { v4: uuidv4 } = require("uuid");
    const token = uuidv4();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    const inviteRes = await pool.query(
      `INSERT INTO user_invites (email, organization_id, role, project_id, token, expires_at, created_at)
       VALUES ($1, $2, 'architect', $3, $4, $5, CURRENT_TIMESTAMP)
       RETURNING id, token, email`,
      [email, user.organization_id, canonicalProjectId, token, expiresAt]
    );

    return {
      success: true,
      message: `Invitation sent to ${email}`,
      invite: inviteRes.rows[0],
      isNewUser: true,
    };
  } else {
    // User exists - check if already invited to project
    const existingUser = existingUserRes.rows[0];
    
    const existingInviteRes = await pool.query(
      `SELECT id FROM user_invites 
       WHERE user_id = $1 AND project_id = $2 AND role = 'architect'
       LIMIT 1`,
      [existingUser.id, canonicalProjectId]
    );

    if (existingInviteRes.rows.length > 0) {
      return {
        success: true,
        message: `${email} is already invited to this project`,
        isNewUser: false,
      };
    }

    // Create invite for existing user
    const { v4: uuidv4 } = require("uuid");
    const token = uuidv4();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    const inviteRes = await pool.query(
      `INSERT INTO user_invites (email, user_id, organization_id, role, project_id, token, expires_at, created_at)
       VALUES ($1, $2, $3, 'architect', $4, $5, $6, CURRENT_TIMESTAMP)
       RETURNING id, token, email`,
      [email, existingUser.id, user.organization_id, canonicalProjectId, token, expiresAt]
    );

    return {
      success: true,
      message: `Invitation sent to ${email}`,
      invite: inviteRes.rows[0],
      isNewUser: false,
    };
  }
}