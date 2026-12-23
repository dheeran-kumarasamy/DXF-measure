"""Estimate lifecycle, architect reviews, SMS head notifications, and team approvals."""
from __future__ import annotations

import json
from typing import Any

from planohub.core.db import execute, query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.modules.builder.schemas import to_float
from planohub.services import sms as sms_service

REVIEW_ACTION_TO_STATUS = {
    "ESTIMATE_REVIEW_COMMENT": "commented",
    "ESTIMATE_RESUBMISSION_REQUEST": "changes_requested",
    "ESTIMATE_REVIEW_APPROVED": "approved",
}


def _get_review_action(status: str) -> str:
    if status == "approved":
        return "ESTIMATE_REVIEW_APPROVED"
    if status == "changes_requested":
        return "ESTIMATE_RESUBMISSION_REQUEST"
    return "ESTIMATE_REVIEW_COMMENT"


async def _assert_architect_reviewer_for_project(
    cur: Any, project_id: str, user_id: str
) -> dict[str, Any]:
    await cur.execute(
        """
        SELECT
          actor.org_role AS actor_org_role,
          actor.email AS actor_email,
          actor.organization_id AS actor_organization_id,
          p.name AS project_name,
          head.id AS head_user_id,
          head.email AS head_email,
          head.phone_number AS head_phone_number
        FROM projects p
        JOIN users project_architect ON project_architect.id = p.architect_id
        JOIN users actor ON actor.id = %s
        LEFT JOIN users head
          ON head.organization_id = project_architect.organization_id
         AND head.role = 'architect'
         AND head.org_role = 'head'
        WHERE p.id = %s
          AND actor.role = 'architect'
          AND (
            actor.id = p.architect_id
            OR (
              actor.organization_id IS NOT NULL
              AND actor.organization_id = project_architect.organization_id
            )
          )
        LIMIT 1
        """,
        (user_id, project_id),
    )
    row = await cur.fetchone()
    if not row:
        raise PlatformError(
            403,
            "Only architect users in this organization can review and approve estimates",
        )
    raw_role = str(row.get("actor_org_role") or "").lower()
    actor_org_role = raw_role if raw_role in {"head", "member"} else None
    return {
        "actorOrgRole": actor_org_role,
        "actorEmail": str(row.get("actor_email") or ""),
        "actorOrganizationId": str(row["actor_organization_id"])
        if row.get("actor_organization_id")
        else None,
        "projectName": str(row.get("project_name") or "Project"),
        "headUserId": str(row["head_user_id"]) if row.get("head_user_id") else None,
        "headEmail": str(row["head_email"]) if row.get("head_email") else None,
        "headPhoneNumber": str(row["head_phone_number"])
        if row.get("head_phone_number")
        else None,
    }


async def create_draft(project_id: str, builder_org_id: str | None) -> dict[str, Any]:
    if not builder_org_id:
        raise PlatformError(400, "Unauthorized: builder organization id required")

    existing = await query_one(
        "SELECT * FROM estimates WHERE project_id = %s AND builder_org_id = %s",
        (project_id, builder_org_id),
    )
    if existing:
        return serialize_row(existing) or {}

    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "INSERT INTO estimates (project_id, builder_org_id, status) VALUES (%s, %s, 'draft') RETURNING *",
                (project_id, builder_org_id),
            )
            inserted = await cur.fetchone()
    return serialize_row(inserted) or {}


async def submit_revision(
    estimate_id: str,
    user_id: str | None,
    margin_percent: float = 0.0,
    notes: str | None = None,
) -> dict[str, Any]:
    if not user_id:
        raise PlatformError(400, "Unauthorized: builder organization id required")

    notify_ctx: dict[str, Any] | None = None
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT * FROM estimates WHERE id = %s FOR UPDATE", (estimate_id,)
            )
            estimate = await cur.fetchone()
            if not estimate:
                raise PlatformError(400, "Estimate not found")

            project_id = str(estimate["project_id"])
            await cur.execute(
                "SELECT id, parsed_json FROM boq_revisions WHERE project_id = %s ORDER BY revision_number DESC LIMIT 1",
                (project_id,),
            )
            latest_boq = await cur.fetchone()
            boq_items = (latest_boq or {}).get("parsed_json") or []

            subtotal = 0.0
            for item in boq_items:
                if not isinstance(item, dict):
                    continue
                qty = to_float(
                    item.get("Qty") if item.get("Qty") is not None else item.get("qty")
                )
                rate = to_float(
                    item.get("Rate") if item.get("Rate") is not None else item.get("rate")
                )
                subtotal += qty * rate
            grand_total = subtotal * (1.0 + to_float(margin_percent) / 100.0)

            await cur.execute(
                "SELECT COALESCE(MAX(revision_number), 0) + 1 AS next_rev FROM estimate_revisions WHERE estimate_id = %s",
                (estimate_id,),
            )
            revision_number = int((await cur.fetchone())["next_rev"])

            await cur.execute(
                """
                INSERT INTO estimate_revisions (
                  estimate_id, revision_number, source, project_revision_id,
                  boq_revision_id, pricing_snapshot, margin_config, grand_total, notes
                ) VALUES (%s, %s, 'builder', %s, %s, %s::jsonb, %s::jsonb, %s, %s)
                """,
                (
                    estimate_id,
                    revision_number,
                    None,
                    latest_boq["id"] if latest_boq else None,
                    json.dumps(boq_items),
                    json.dumps({"marginPercent": to_float(margin_percent)}),
                    grand_total,
                    notes or None,
                ),
            )
            await cur.execute(
                "UPDATE estimates SET status = 'submitted' WHERE id = %s", (estimate_id,)
            )
            await cur.execute(
                "INSERT INTO audit_logs (project_id, user_id, action, metadata) VALUES (%s, %s, 'ESTIMATE_SUBMITTED', %s::jsonb)",
                (project_id, user_id, json.dumps({"revisionNumber": revision_number})),
            )

            await cur.execute(
                """
                SELECT
                  p.name AS project_name,
                  COALESCE(org.name, 'Builder') AS builder_org_name,
                  head.id AS head_user_id,
                  head.phone_number AS head_phone_number
                FROM projects p
                JOIN estimates estimate ON estimate.id = %s
                LEFT JOIN users project_architect ON project_architect.id = p.architect_id
                LEFT JOIN users head
                  ON head.organization_id = project_architect.organization_id
                 AND head.role = 'architect'
                 AND head.org_role = 'head'
                LEFT JOIN organizations org ON org.id = estimate.builder_org_id
                WHERE p.id = %s
                LIMIT 1
                """,
                (estimate_id, project_id),
            )
            nrow = await cur.fetchone()
            if nrow:
                notify_ctx = {
                    "projectId": project_id,
                    "estimateId": estimate_id,
                    "projectName": str(nrow.get("project_name") or "Project"),
                    "builderOrgName": str(nrow.get("builder_org_name") or "Builder"),
                    "headUserId": str(nrow["head_user_id"])
                    if nrow.get("head_user_id")
                    else None,
                    "headPhoneNumber": str(nrow["head_phone_number"])
                    if nrow.get("head_phone_number")
                    else None,
                }

    if notify_ctx:
        sms_msg = f"{notify_ctx['builderOrgName']} submitted an estimate for project {notify_ctx['projectName']}."
        sms_res = await sms_service.send_sms_notification(
            to=notify_ctx["headPhoneNumber"],
            message=sms_msg,
            metadata={
                "projectId": notify_ctx["projectId"],
                "estimateId": notify_ctx["estimateId"],
                "headUserId": notify_ctx["headUserId"],
            },
        )
        await execute(
            "INSERT INTO audit_logs (project_id, user_id, action, metadata) VALUES (%s, %s, 'ESTIMATE_SUBMISSION_HEAD_NOTIFY', %s::jsonb)",
            (
                notify_ctx["projectId"],
                user_id,
                json.dumps(
                    {
                        "estimateId": notify_ctx["estimateId"],
                        "headUserId": notify_ctx["headUserId"],
                        "smsSent": bool(sms_res.get("sent")),
                        "smsProvider": sms_res.get("provider"),
                        "smsReason": sms_res.get("reason") or None,
                    }
                ),
            ),
        )

    return {"revisionNumber": revision_number, "grandTotal": grand_total}


async def get_builder_estimate(
    project_id: str, builder_org_id: str | None
) -> dict[str, Any] | None:
    row = await query_one(
        "SELECT * FROM estimates WHERE project_id = %s AND builder_org_id = %s",
        (project_id, builder_org_id),
    )
    return serialize_row(row)


async def get_all_project_estimates(
    project_id: str, boq_version_number: int | None = None
) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT
          e.id AS estimate_id,
          e.project_id,
          e.boq_version_number,
          e.builder_org_id,
          e.status,
          COALESCE(bp.company_name, o.name) AS builder_name,
          o.name AS org_name,
          bp.company_name,
          er.id AS revision_id,
          er.revision_number,
          er.pricing_snapshot,
          er.margin_config,
          er.grand_total,
          er.notes,
          er.submitted_at,
          rev_stats.revision_count,
          review.action AS latest_review_action,
          review.metadata AS latest_review_metadata,
          review.created_at AS latest_review_at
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
        LEFT JOIN LATERAL (
          SELECT id, revision_number, pricing_snapshot, grand_total, notes, submitted_at, margin_config
          FROM estimate_revisions
          WHERE estimate_id = e.id
          ORDER BY revision_number DESC
          LIMIT 1
        ) er ON true
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::int AS revision_count
          FROM estimate_revisions x
          WHERE x.estimate_id = e.id
        ) rev_stats ON true
        LEFT JOIN LATERAL (
          SELECT action, metadata, created_at
          FROM audit_logs al
          WHERE al.project_id = e.project_id
            AND al.action IN ('ESTIMATE_REVIEW_COMMENT','ESTIMATE_RESUBMISSION_REQUEST','ESTIMATE_REVIEW_APPROVED')
            AND (al.metadata->>'estimateId') = e.id::text
          ORDER BY al.created_at DESC
          LIMIT 1
        ) review ON true
        WHERE e.project_id = %s
          AND (
            %s::int IS NULL
            OR e.boq_version_number = %s::int
            OR (
              e.boq_version_number IS NULL
              AND %s::int = COALESCE((SELECT MAX(b.version_number) FROM boqs b WHERE b.project_id = e.project_id), %s::int)
            )
          )
          AND e.status IN ('submitted', 'awarded')
        ORDER BY er.submitted_at DESC NULLS LAST, e.created_at DESC
        """,
        (
            project_id,
            boq_version_number,
            boq_version_number,
            boq_version_number,
            boq_version_number,
        ),
    )
    out = []
    for row in serialize_rows(rows):
        margin_cfg = row.get("margin_config") or {}
        meta = row.get("latest_review_metadata") or {}
        row["basic_material_cost"] = margin_cfg.get("basicMaterialCost")
        row["latest_review_status"] = REVIEW_ACTION_TO_STATUS.get(
            str(row.get("latest_review_action") or "")
        )
        row["latest_review_comment"] = meta.get("comment") or None
        out.append(row)
    return out


async def add_review_comment(
    project_id: str,
    estimate_id: str,
    architect_user_id: str,
    status: str,
    comment: str,
    revision_id: str | None = None,
) -> dict[str, Any]:
    notify_ctx: dict[str, Any] | None = None
    cleaned_comment = str(comment or "").strip()

    async with transaction() as conn:
        async with conn.cursor() as cur:
            reviewer_access: dict[str, Any] | None = None
            if status == "approved":
                reviewer_access = await _assert_architect_reviewer_for_project(
                    cur, project_id, architect_user_id
                )

            await cur.execute(
                "SELECT id, project_id, builder_org_id, status FROM estimates WHERE id = %s AND project_id = %s LIMIT 1",
                (estimate_id, project_id),
            )
            if not await cur.fetchone():
                raise PlatformError(400, "Estimate not found for this project")

            if status in {"changes_requested", "commented"} and not cleaned_comment:
                raise PlatformError(400, "Comment is required for review feedback")

            review_action = _get_review_action(status)
            metadata = {
                "estimateId": estimate_id,
                "revisionId": revision_id or None,
                "status": status,
                "comment": cleaned_comment or None,
                "reviewerOrgRole": (reviewer_access or {}).get("actorOrgRole"),
            }
            await cur.execute(
                "INSERT INTO audit_logs (project_id, user_id, action, metadata) VALUES (%s, %s, %s, %s::jsonb)",
                (project_id, architect_user_id, review_action, json.dumps(metadata)),
            )

            if status == "approved":
                await cur.execute(
                    "UPDATE estimates SET status = 'awarded' WHERE id = %s",
                    (estimate_id,),
                )
                if (
                    reviewer_access
                    and reviewer_access.get("actorOrgRole") == "member"
                    and reviewer_access.get("headUserId")
                    and reviewer_access.get("headUserId") != architect_user_id
                ):
                    notify_ctx = {
                        "projectId": project_id,
                        "estimateId": estimate_id,
                        "actorUserId": architect_user_id,
                        "actorEmail": reviewer_access["actorEmail"],
                        "projectName": reviewer_access["projectName"],
                        "headUserId": reviewer_access["headUserId"],
                        "headPhoneNumber": reviewer_access["headPhoneNumber"],
                    }
            else:
                await cur.execute(
                    "UPDATE estimates SET status = 'submitted' WHERE id = %s",
                    (estimate_id,),
                )

    if notify_ctx:
        sms_msg = f"Team member {notify_ctx['actorEmail']} approved estimate {notify_ctx['estimateId']} for project {notify_ctx['projectName']}."
        sms_res = await sms_service.send_sms_notification(
            to=notify_ctx["headPhoneNumber"],
            message=sms_msg,
            metadata={
                "projectId": notify_ctx["projectId"],
                "estimateId": notify_ctx["estimateId"],
                "actorUserId": notify_ctx["actorUserId"],
                "headUserId": notify_ctx["headUserId"],
            },
        )
        await execute(
            "INSERT INTO audit_logs (project_id, user_id, action, metadata) VALUES (%s, %s, 'ESTIMATE_APPROVAL_HEAD_NOTIFY', %s::jsonb)",
            (
                notify_ctx["projectId"],
                notify_ctx["actorUserId"],
                json.dumps(
                    {
                        "estimateId": notify_ctx["estimateId"],
                        "headUserId": notify_ctx["headUserId"],
                        "smsSent": bool(sms_res.get("sent")),
                        "smsProvider": sms_res.get("provider"),
                        "smsReason": sms_res.get("reason") or None,
                    }
                ),
            ),
        )

    return {
        "ok": True,
        "estimateId": estimate_id,
        "projectId": project_id,
        "status": status,
        "comment": cleaned_comment or None,
    }


async def get_team_approval_log(
    head_user_id: str, project_id: str | None = None
) -> list[dict[str, Any]]:
    requester = await query_one(
        "SELECT id, role, org_role, organization_id FROM users WHERE id = %s LIMIT 1",
        (head_user_id,),
    )
    if not requester:
        raise PlatformError(400, "Requester not found")

    is_head = (
        str(requester.get("role") or "").lower() == "architect"
        and str(requester.get("org_role") or "").lower() == "head"
    )
    if not is_head or not requester.get("organization_id"):
        raise PlatformError(403, "Only architect head can view team approval logs")

    org_id = str(requester["organization_id"])
    rows = await query_all(
        """
        SELECT
          al.id,
          al.project_id,
          p.name AS project_name,
          (al.metadata->>'estimateId') AS estimate_id,
          COALESCE(al.metadata->>'comment', '') AS comment,
          reviewer.id AS reviewer_user_id,
          reviewer.email AS reviewer_email,
          COALESCE(reviewer.org_role, 'member') AS reviewer_org_role,
          al.created_at AS approved_at,
          COALESCE((notify.metadata->>'smsSent')::boolean, false) AS head_sms_sent,
          notify.metadata->>'smsReason' AS head_sms_reason
        FROM audit_logs al
        JOIN users reviewer ON reviewer.id = al.user_id
        JOIN projects p ON p.id = al.project_id
        JOIN users project_architect ON project_architect.id = p.architect_id
        LEFT JOIN LATERAL (
          SELECT metadata
          FROM audit_logs n
          WHERE n.project_id = al.project_id
            AND n.user_id = al.user_id
            AND n.action = 'ESTIMATE_APPROVAL_HEAD_NOTIFY'
            AND (n.metadata->>'estimateId') = (al.metadata->>'estimateId')
          ORDER BY n.created_at DESC
          LIMIT 1
        ) notify ON true
        WHERE al.action = 'ESTIMATE_REVIEW_APPROVED'
          AND reviewer.role = 'architect'
          AND reviewer.organization_id = %s
          AND reviewer.id <> %s
          AND project_architect.organization_id = %s
          AND (%s::uuid IS NULL OR al.project_id = %s::uuid)
        ORDER BY al.created_at DESC
        """,
        (org_id, head_user_id, org_id, project_id, project_id),
    )
    return serialize_rows(rows)


async def get_estimate_history(
    project_id: str, estimate_id: str
) -> dict[str, Any]:
    est = await query_one(
        """
        SELECT e.id AS estimate_id, e.project_id, e.builder_org_id, e.status, o.name AS builder_name
        FROM estimates e
        JOIN organizations o ON o.id = e.builder_org_id
        WHERE e.id = %s AND e.project_id = %s
        LIMIT 1
        """,
        (estimate_id, project_id),
    )
    if not est:
        raise PlatformError(400, "Estimate not found")

    revs = await query_all(
        """
        SELECT id AS revision_id, revision_number, source, pricing_snapshot,
               margin_config, grand_total, notes, submitted_at
        FROM estimate_revisions
        WHERE estimate_id = %s
        ORDER BY revision_number ASC
        """,
        (estimate_id,),
    )
    reviews_raw = await query_all(
        """
        SELECT al.id, al.action, al.metadata, al.created_at, COALESCE(u.email, '') AS reviewer_email
        FROM audit_logs al
        LEFT JOIN users u ON u.id = al.user_id
        WHERE al.project_id = %s
          AND al.action IN ('ESTIMATE_REVIEW_COMMENT','ESTIMATE_RESUBMISSION_REQUEST','ESTIMATE_REVIEW_APPROVED')
          AND (al.metadata->>'estimateId') = %s
        ORDER BY al.created_at ASC
        """,
        (project_id, estimate_id),
    )

    revisions = []
    for r in serialize_rows(revs):
        r["basic_material_cost"] = (r.get("margin_config") or {}).get("basicMaterialCost")
        revisions.append(r)

    reviews = []
    for r in serialize_rows(reviews_raw):
        meta = r.get("metadata") or {}
        reviews.append(
            {
                "id": r["id"],
                "action": r["action"],
                "status": REVIEW_ACTION_TO_STATUS.get(str(r["action"]), "commented"),
                "comment": meta.get("comment") or None,
                "revision_id": meta.get("revisionId") or None,
                "reviewer_email": r.get("reviewer_email") or "",
                "created_at": r.get("created_at"),
            }
        )

    return {
        "estimate": serialize_row(est),
        "revisionCount": len(revisions),
        "revisions": revisions,
        "reviews": reviews,
    }
