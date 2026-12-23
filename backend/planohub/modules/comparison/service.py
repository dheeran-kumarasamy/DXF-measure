"""Bid comparison ranking and transactional project award service."""
from __future__ import annotations

import json
from typing import Any

from planohub.core.db import query_all, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_rows


async def _assert_architect_head_for_project(
    cur: Any, project_id: str, user_id: str | None
) -> None:
    if not user_id:
        raise PlatformError(403, "Unauthorized")

    await cur.execute(
        """
        SELECT p.id
        FROM projects p
        JOIN users requester ON requester.id = %s
        JOIN users project_architect ON project_architect.id = p.architect_id
        WHERE p.id = %s
          AND requester.role = 'architect'
          AND requester.org_role = 'head'
          AND requester.organization_id IS NOT NULL
          AND requester.organization_id = project_architect.organization_id
        LIMIT 1
        """,
        (user_id, project_id),
    )
    if not await cur.fetchone():
        raise PlatformError(
            403,
            "Only the head architect of this organization can approve or select a builder",
        )


async def fetch_comparison(project_id: str) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT
          e.builder_org_id,
          e.id AS estimate_id,
          e.boq_version_number,
          e.status AS estimate_status,
          COALESCE(bp.company_name, o.name) AS builder_name,
          o.name AS org_name,
          bp.company_name,
          er.id AS revision_id,
          er.revision_number,
          COALESCE(
            (er.margin_config->>'overallMargin')::numeric,
            (er.margin_config->>'marginPercent')::numeric,
            0
          ) AS margin_percent,
          er.grand_total,
          er.submitted_at,
          award.id AS award_id,
          award.estimate_revision_id AS awarded_revision_id,
          award.approved_at AS awarded_at
        FROM estimates e
        JOIN organizations o ON o.id = e.builder_org_id
        LEFT JOIN LATERAL (
          SELECT bp_inner.company_name
          FROM users u_inner
          LEFT JOIN builder_profiles bp_inner ON bp_inner.user_id = u_inner.id
          WHERE u_inner.organization_id = o.id
            AND u_inner.role = 'builder'
          ORDER BY bp_inner.updated_at DESC NULLS LAST, u_inner.created_at ASC
          LIMIT 1
        ) bp ON true
        JOIN LATERAL (
          SELECT id, revision_number, margin_config, grand_total, submitted_at
          FROM estimate_revisions
          WHERE estimate_id = e.id
          ORDER BY revision_number DESC
          LIMIT 1
        ) er ON true
        LEFT JOIN LATERAL (
          SELECT id, estimate_revision_id, approved_at
          FROM awards
          WHERE project_id = e.project_id
          LIMIT 1
        ) award ON true
        WHERE e.project_id = %s
          AND e.status IN ('submitted', 'awarded')
        ORDER BY er.grand_total ASC
        """,
        (project_id,),
    )
    return [
        {**row, "rank": idx + 1} for idx, row in enumerate(serialize_rows(rows))
    ]


async def create_award(
    project_id: str, estimate_revision_id: str, user_id: str | None
) -> dict[str, Any]:
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await _assert_architect_head_for_project(cur, project_id, user_id)

            await cur.execute(
                """
                SELECT er.id, er.estimate_id
                FROM estimate_revisions er
                JOIN estimates e ON e.id = er.estimate_id
                WHERE er.id = %s
                  AND e.project_id = %s
                LIMIT 1
                """,
                (estimate_revision_id, project_id),
            )
            rev_row = await cur.fetchone()
            if not rev_row:
                raise PlatformError(
                    400, "Selected estimate revision does not belong to this project"
                )

            selected_estimate_id = str(rev_row["estimate_id"])

            await cur.execute(
                """
                SELECT a.id, a.estimate_revision_id, er.estimate_id AS existing_estimate_id
                FROM awards a
                LEFT JOIN estimate_revisions er ON er.id = a.estimate_revision_id
                WHERE a.project_id = %s
                LIMIT 1
                """,
                (project_id,),
            )
            existing = await cur.fetchone()

            previous_revision_id: str | None = None
            previous_estimate_id: str | None = None
            action = "PROJECT_AWARDED"

            if existing:
                previous_revision_id = (
                    str(existing["estimate_revision_id"])
                    if existing.get("estimate_revision_id")
                    else None
                )
                previous_estimate_id = (
                    str(existing["existing_estimate_id"])
                    if existing.get("existing_estimate_id")
                    else None
                )
                if previous_revision_id == estimate_revision_id:
                    award_id = str(existing["id"])
                else:
                    await cur.execute(
                        """
                        UPDATE awards
                        SET estimate_revision_id = %s,
                            approved_by = %s,
                            approved_at = now()
                        WHERE id = %s
                        RETURNING id
                        """,
                        (estimate_revision_id, user_id, existing["id"]),
                    )
                    award_id = str((await cur.fetchone())["id"])
                    action = "PROJECT_AWARD_CHANGED"
            else:
                await cur.execute(
                    """
                    INSERT INTO awards (project_id, estimate_revision_id, approved_by)
                    VALUES (%s, %s, %s)
                    RETURNING id
                    """,
                    (project_id, estimate_revision_id, user_id),
                )
                award_id = str((await cur.fetchone())["id"])

            if previous_estimate_id and previous_estimate_id != selected_estimate_id:
                await cur.execute(
                    "UPDATE estimates SET status = 'submitted' WHERE id = %s",
                    (previous_estimate_id,),
                )

            await cur.execute(
                "UPDATE estimates SET status = 'awarded' WHERE id = %s",
                (selected_estimate_id,),
            )
            await cur.execute(
                "INSERT INTO audit_logs (project_id, user_id, action, metadata) VALUES (%s, %s, %s, %s::jsonb)",
                (
                    project_id,
                    user_id,
                    action,
                    json.dumps(
                        {
                            "estimateRevisionId": estimate_revision_id,
                            "previousEstimateRevisionId": previous_revision_id,
                        }
                    ),
                ),
            )

    return {
        "awardId": award_id,
        "replaced": action == "PROJECT_AWARD_CHANGED",
    }
