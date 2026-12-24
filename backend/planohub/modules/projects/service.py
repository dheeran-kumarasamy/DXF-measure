"""Projects service: creation, multi-revision metadata, org RBAC listing, and team invites."""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import psycopg

from planohub.core.db import execute, query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows

_col_cache: dict[str, bool] = {}


async def _has_columns(table: str, cols: list[str]) -> bool:
    key = f"{table}:{','.join(sorted(cols))}"
    if key in _col_cache:
        return _col_cache[key]
    row = await query_one(
        """
        SELECT COUNT(*)::int AS cnt FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = %s AND column_name = ANY(%s)
        """,
        (table, cols),
    )
    _col_cache[key] = int((row or {}).get("cnt") or 0) >= len(cols)
    return _col_cache[key]


async def resolve_canonical_project_id(input_project_id: str) -> str:
    pid = str(input_project_id or "").strip()
    if not pid:
        return pid
    try:
        direct = await query_one("SELECT id FROM projects WHERE id = %s LIMIT 1", (pid,))
        if direct:
            return pid
    except psycopg.Error:
        return pid

    try:
        has_src = await _has_columns("boq_projects", ["source_project_id"])
        row = await query_one(
            (
                "SELECT source_project_id, notes FROM boq_projects WHERE id = %s LIMIT 1"
                if has_src
                else "SELECT NULL::uuid AS source_project_id, notes FROM boq_projects WHERE id = %s LIMIT 1"
            ),
            (pid,),
        )
        if row:
            if row.get("source_project_id"):
                return str(row["source_project_id"])
            m = re.search(r"source_project_id:([0-9a-fA-F-]{36})", str(row.get("notes") or ""))
            if m:
                return m.group(1)
    except Exception:
        return pid
    return pid


async def create_project_with_revision(data: dict[str, Any]) -> dict[str, Any]:
    has_meta = await _has_columns(
        "project_revisions", ["building_type", "floors_above_ground", "floors_below_ground"]
    )
    has_curr = await _has_columns("project_revisions", ["currency_code"])

    async with transaction() as conn:
        dup = await (
            await conn.execute(
                """
                SELECT id FROM projects
                WHERE COALESCE(architect_id, '00000000-0000-0000-0000-000000000000'::uuid) =
                      COALESCE(%s::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
                  AND lower(btrim(name)) = lower(btrim(%s))
                  AND lower(btrim(block_name)) = lower(btrim(%s))
                LIMIT 1
                """,
                (data["userId"], data["name"], data["blockName"]),
            )
        ).fetchone()
        if dup:
            raise PlatformError(400, "A project with the same name and block already exists")

        proj_row = await (
            await conn.execute(
                """
                INSERT INTO projects (name, block_name, description, architect_id)
                VALUES (%s, %s, %s, %s) RETURNING id
                """,
                (data["name"], data["blockName"], data.get("description") or None, data["userId"]),
            )
        ).fetchone()
        project_id = str(proj_row["id"])

        if has_meta and has_curr:
            await conn.execute(
                """
                INSERT INTO project_revisions (
                    project_id, revision_number, site_address, latitude, longitude,
                    tentative_start_date, duration_months, building_type,
                    floors_above_ground, floors_below_ground, currency_code, issued_by
                ) VALUES (%s, 1, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    project_id,
                    data["siteAddress"],
                    data.get("latitude"),
                    data.get("longitude"),
                    data["startDate"],
                    data["durationMonths"],
                    data["buildingType"],
                    data["floorsAboveGround"],
                    data["floorsBelowGround"],
                    data["currencyCode"],
                    data["userId"],
                ),
            )
        elif has_meta:
            await conn.execute(
                """
                INSERT INTO project_revisions (
                    project_id, revision_number, site_address, latitude, longitude,
                    tentative_start_date, duration_months, building_type,
                    floors_above_ground, floors_below_ground, issued_by
                ) VALUES (%s, 1, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    project_id,
                    data["siteAddress"],
                    data.get("latitude"),
                    data.get("longitude"),
                    data["startDate"],
                    data["durationMonths"],
                    data["buildingType"],
                    data["floorsAboveGround"],
                    data["floorsBelowGround"],
                    data["userId"],
                ),
            )
        else:
            await conn.execute(
                """
                INSERT INTO project_revisions (
                    project_id, revision_number, site_address, latitude, longitude,
                    tentative_start_date, duration_months, issued_by
                ) VALUES (%s, 1, %s, %s, %s, %s, %s, %s)
                """,
                (
                    project_id,
                    data["siteAddress"],
                    data.get("latitude"),
                    data.get("longitude"),
                    data["startDate"],
                    data["durationMonths"],
                    data["userId"],
                ),
            )

        await conn.execute(
            """
            INSERT INTO audit_logs (project_id, user_id, action, metadata)
            VALUES (%s, %s, 'PROJECT_CREATED', %s::jsonb)
            """,
            (
                project_id,
                data["userId"],
                json.dumps({"name": data["name"], "blockName": data["blockName"]}),
            ),
        )
    return {"projectId": project_id}


async def get_projects(architect_id: str | None) -> list[dict[str, Any]]:
    if not architect_id:
        return []
    has_meta = await _has_columns(
        "project_revisions", ["building_type", "floors_above_ground", "floors_below_ground"]
    )
    has_boq_val = await _has_columns("boqs", ["validation_status", "source_type"])
    b_proj = (
        "pr.building_type, pr.floors_above_ground, pr.floors_below_ground"
        if has_meta
        else "NULL::text AS building_type, NULL::int AS floors_above_ground, NULL::int AS floors_below_ground"
    )
    boq_proj = (
        "lb.version_number AS latest_boq_version, CASE WHEN lb.id IS NOT NULL THEN COALESCE(lb.validation_status, 'validated') ELSE NULL END AS boq_validation_status, lb.source_type AS latest_boq_source_type"
        if has_boq_val
        else "lb.version_number AS latest_boq_version, CASE WHEN lb.id IS NOT NULL THEN 'validated' ELSE NULL END AS boq_validation_status, 'manual'::text AS latest_boq_source_type"
    )
    boq_lat = (
        "SELECT id, version_number, validation_status, source_type FROM boqs WHERE project_id = p.id ORDER BY version_number DESC LIMIT 1"
        if has_boq_val
        else "SELECT id, version_number, NULL::text AS validation_status, NULL::text AS source_type FROM boqs WHERE project_id = p.id ORDER BY version_number DESC LIMIT 1"
    )
    rev_proj = (
        "SELECT site_address, tentative_start_date, duration_months, building_type, floors_above_ground, floors_below_ground FROM project_revisions WHERE project_id = p.id ORDER BY revision_number DESC LIMIT 1"
        if has_meta
        else "SELECT site_address, tentative_start_date, duration_months, NULL::text AS building_type, NULL::int AS floors_above_ground, NULL::int AS floors_below_ground FROM project_revisions WHERE project_id = p.id ORDER BY revision_number DESC LIMIT 1"
    )

    requester = await query_one(
        "SELECT id, role, organization_id, org_role FROM users WHERE id = %s LIMIT 1",
        (architect_id,),
    )
    if not requester:
        return []

    role_low = str(requester.get("role") or "").lower()
    if role_low == "architect" and not requester.get("organization_id"):
        fb = await query_one(
            """
            SELECT organization_id FROM user_invites
            WHERE user_id = %s AND role = 'architect' AND accepted_at IS NOT NULL AND organization_id IS NOT NULL
            ORDER BY accepted_at DESC LIMIT 1
            """,
            (architect_id,),
        )
        if fb and fb.get("organization_id"):
            await execute(
                "UPDATE users SET organization_id = %s, org_role = COALESCE(org_role, 'member') WHERE id = %s AND organization_id IS NULL",
                (fb["organization_id"], architect_id),
            )
            requester["organization_id"] = fb["organization_id"]
            requester["org_role"] = "member"

    if role_low == "architect" and requester.get("organization_id"):
        if str(requester.get("org_role") or "").lower() == "head":
            rows = await query_all(
                f"""
                SELECT p.id, p.name, p.block_name, p.description, p.created_at, p.architect_id, p.boq_id,
                       pr.site_address, pr.tentative_start_date, pr.duration_months, {b_proj}, {boq_proj}
                FROM projects p
                JOIN users project_architect ON project_architect.id = p.architect_id
                LEFT JOIN LATERAL ({rev_proj}) pr ON true
                LEFT JOIN LATERAL ({boq_lat}) lb ON true
                WHERE project_architect.organization_id = %s OR p.architect_id = %s
                ORDER BY p.created_at DESC
                """,
                (requester["organization_id"], architect_id),
            )
        else:
            rows = await query_all(
                f"""
                SELECT DISTINCT p.id, p.name, p.block_name, p.description, p.created_at, p.architect_id, p.boq_id,
                       pr.site_address, pr.tentative_start_date, pr.duration_months, {b_proj}, {boq_proj}
                FROM projects p
                LEFT JOIN LATERAL ({rev_proj}) pr ON true
                LEFT JOIN LATERAL ({boq_lat}) lb ON true
                WHERE p.architect_id = %s
                   OR EXISTS (
                       SELECT 1 FROM user_invites ui
                       WHERE ui.project_id = p.id AND ui.user_id = %s
                         AND ui.role = 'architect' AND ui.accepted_at IS NOT NULL
                   )
                ORDER BY p.created_at DESC
                """,
                (architect_id, architect_id),
            )
        return serialize_rows(rows)

    rows = await query_all(
        f"""
        SELECT p.id, p.name, p.block_name, p.description, p.created_at, p.architect_id, p.boq_id,
               pr.site_address, pr.tentative_start_date, pr.duration_months, {b_proj}, {boq_proj}
        FROM projects p
        LEFT JOIN LATERAL ({rev_proj}) pr ON true
        LEFT JOIN LATERAL ({boq_lat}) lb ON true
        WHERE p.architect_id = %s
        ORDER BY p.created_at DESC
        """,
        (architect_id,),
    )
    return serialize_rows(rows)


async def get_project_by_id(project_id: str, user_id: str) -> dict[str, Any]:
    canonical_id = await resolve_canonical_project_id(project_id)
    has_meta = await _has_columns(
        "project_revisions", ["building_type", "floors_above_ground", "floors_below_ground"]
    )
    has_curr = await _has_columns("project_revisions", ["currency_code"])
    has_boq_val = await _has_columns("boqs", ["validation_status", "source_type"])

    rev_sub = f"""
        SELECT site_address, tentative_start_date, duration_months,
               {"building_type," if has_meta else "NULL::text AS building_type,"}
               {"floors_above_ground, floors_below_ground," if has_meta else "NULL::int AS floors_above_ground, NULL::int AS floors_below_ground,"}
               {"currency_code" if has_curr else "NULL::text AS currency_code"}
        FROM project_revisions WHERE project_id = p.id ORDER BY revision_number DESC LIMIT 1
    """
    boq_lat = (
        "SELECT id, version_number, COALESCE(validation_status, 'validated') AS validation_status, COALESCE(source_type, 'manual') AS source_type, validated_at FROM boqs WHERE project_id = p.id ORDER BY version_number DESC LIMIT 1"
        if has_boq_val
        else "SELECT id, version_number, 'validated'::text AS validation_status, 'manual'::text AS source_type, NULL::timestamptz AS validated_at FROM boqs WHERE project_id = p.id ORDER BY version_number DESC LIMIT 1"
    )
    row = await query_one(
        f"""
        SELECT p.id, p.name, p.block_name, p.description, p.created_at, p.architect_id, p.boq_id,
               pr.site_address, pr.tentative_start_date, pr.duration_months,
               pr.building_type, pr.floors_above_ground, pr.floors_below_ground, pr.currency_code,
               lb.version_number AS latest_boq_version,
               CASE WHEN lb.id IS NOT NULL THEN lb.validation_status ELSE NULL END AS boq_validation_status,
               lb.source_type AS latest_boq_source_type,
               lb.validated_at AS latest_boq_validated_at
        FROM projects p
        LEFT JOIN LATERAL ({rev_sub}) pr ON true
        LEFT JOIN LATERAL ({boq_lat}) lb ON true
        WHERE p.id = %s LIMIT 1
        """,
        (canonical_id,),
    )
    if not row:
        raise PlatformError(400, "Project not found")
    data = serialize_row(row) or {}
    data["source_project_id"] = canonical_id
    data["resolved_source_project_id"] = canonical_id
    return data


async def get_project_team_members(project_id: str, user_id: str) -> list[dict[str, Any]]:
    canonical_id = await resolve_canonical_project_id(project_id)
    proj = await query_one("SELECT id, architect_id FROM projects WHERE id = %s", (canonical_id,))
    if not proj:
        return []
    user_row = await query_one("SELECT id, organization_id FROM users WHERE id = %s", (user_id,))
    if not user_row:
        raise PlatformError(400, "User not found")

    rows = await query_all(
        """
        SELECT DISTINCT u.id, u.email, u.email AS name, u.org_role, u.created_at,
               CASE
                   WHEN u.id = %s THEN 'Project Owner'
                   WHEN ui.user_id IS NOT NULL AND ui.accepted_at IS NOT NULL THEN 'Invited'
                   ELSE 'Organization'
               END AS access_type
        FROM users u
        LEFT JOIN user_invites ui ON ui.user_id = u.id AND ui.project_id = %s AND ui.role = 'architect'
        WHERE u.id = %s
           OR (u.organization_id IS NOT NULL
               AND u.organization_id = (SELECT organization_id FROM users WHERE id = %s)
               AND u.role = 'architect')
           OR (ui.user_id IS NOT NULL AND ui.accepted_at IS NOT NULL)
        ORDER BY u.created_at ASC
        """,
        (user_id, canonical_id, user_id, user_id),
    )
    return serialize_rows(rows)


async def invite_team_member_to_project(
    project_id: str, user_id: str, email: str
) -> dict[str, Any]:
    canonical_id = await resolve_canonical_project_id(project_id)
    user = await query_one(
        "SELECT id, role, organization_id, org_role FROM users WHERE id = %s",
        (user_id,),
    )
    if not user:
        raise PlatformError(403, "Unauthorized")
    if str(user.get("role") or "").lower() != "architect":
        raise PlatformError(403, "Unauthorized - only architects can invite team members")
    if str(user.get("org_role") or "").lower() != "head":
        raise PlatformError(403, "Unauthorized - only Architect Head can invite team members")

    proj = await query_one(
        """
        SELECT p.id, u.organization_id
        FROM projects p JOIN users u ON u.id = p.architect_id
        WHERE p.id = %s
        """,
        (canonical_id,),
    )
    if not proj:
        raise PlatformError(400, "Project not found")
    if str(proj.get("organization_id")) != str(user.get("organization_id")):
        raise PlatformError(400, "You can only invite team members to projects in your organization")

    existing_user = await query_one(
        "SELECT id FROM users WHERE LOWER(email) = LOWER(%s) LIMIT 1", (email,)
    )
    token = str(uuid.uuid4())
    from planohub.modules.auth.service import hash_invite_token
    token_digest = hash_invite_token(token)
    expires_at = datetime.now(timezone.utc) + timedelta(days=30)

    if not existing_user:
        invite = await query_one(
            """
            INSERT INTO user_invites (email, organization_id, role, project_id, token, expires_at, created_at)
            VALUES (%s, %s, 'architect', %s, %s, %s, CURRENT_TIMESTAMP)
            RETURNING id, email
            """,
            (email, user["organization_id"], canonical_id, token_digest, expires_at),
        )
        return {
            "success": True,
            "message": f"Invitation sent to {email}",
            "invite": serialize_row(invite),
            "isNewUser": True,
        }

    already = await query_one(
        "SELECT id FROM user_invites WHERE user_id = %s AND project_id = %s AND role = 'architect' LIMIT 1",
        (existing_user["id"], canonical_id),
    )
    if already:
        return {
            "success": True,
            "message": f"{email} is already invited to this project",
            "isNewUser": False,
        }

    invite = await query_one(
        """
        INSERT INTO user_invites (email, user_id, organization_id, role, project_id, token, expires_at, created_at)
        VALUES (%s, %s, %s, 'architect', %s, %s, %s, CURRENT_TIMESTAMP)
        RETURNING id, email
        """,
        (email, existing_user["id"], user["organization_id"], canonical_id, token_digest, expires_at),
    )
    return {
        "success": True,
        "message": f"Invitation sent to {email}",
        "invite": serialize_row(invite),
        "isNewUser": False,
    }
