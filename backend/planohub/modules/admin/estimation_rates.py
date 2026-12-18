"""Admin rate templates, global approvals, estimation projects, and estimates CRUD."""
from __future__ import annotations

import math
from typing import Any

from fastapi import APIRouter, Depends

from planohub.core.db import query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.modules.admin.rbac import (
    get_admin_user_id,
    log_admin_action,
    module_access_guard,
    parse_pagination,
)
from planohub.modules.builder.schemas import BuilderFlexibleBody, to_float

router = APIRouter()


@router.get("/rate-templates")
async def list_rate_templates(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one(
        "SELECT COUNT(*)::int AS count FROM rate_templates WHERE is_active = true"
    )
    rows = await query_all(
        """
        SELECT rt.id, rt.code, rt.name, rt.category, rt.sub_category, rt.unit,
               rt.overhead_percent, rt.profit_percent, rt.gst_percent,
               rt.approval_status, rt.submitted_for_global, rt.is_system,
               rt.created_at, rt.updated_at, rt.owner_organization_id,
               o.name AS organization_name,
               u.email AS created_by_email,
               COUNT(tli.id)::int AS line_item_count
        FROM rate_templates rt
        LEFT JOIN organizations o ON o.id = rt.owner_organization_id
        LEFT JOIN users u ON u.id = rt.created_by
        LEFT JOIN template_line_items tli ON tli.template_id = rt.id
        WHERE rt.is_active = true
        GROUP BY rt.id, o.name, u.email
        ORDER BY rt.code ASC, rt.created_at DESC
        LIMIT %s OFFSET %s
        """,
        (page_size, offset),
    )
    return {
        "items": serialize_rows(rows),
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "total": int((total_row or {}).get("count") or 0),
        },
    }


@router.patch("/rate-templates/{template_id}")
async def update_rate_template(
    template_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    tid = template_id.strip()
    if not tid:
        raise PlatformError(400, "Template ID is required")

    exists = await query_one(
        "SELECT id FROM rate_templates WHERE id = %s AND is_active = true LIMIT 1",
        (tid,),
    )
    if not exists:
        raise PlatformError(404, "Rate template not found")

    raw = body.model_dump()
    updates: list[str] = []
    params: list[Any] = []

    for field in ("code", "name", "category", "unit"):
        if field in raw and raw[field] is not None:
            updates.append(f"{field} = %s")
            params.append(str(raw[field]).strip())

    if "sub_category" in raw:
        updates.append("sub_category = %s")
        params.append(str(raw["sub_category"] or "").strip() or None)

    for num_field in ("overhead_percent", "profit_percent", "gst_percent"):
        if num_field in raw and raw[num_field] is not None:
            val = to_float(raw[num_field], float("nan"))
            if not math.isfinite(val):
                raise PlatformError(400, f"Invalid {num_field}")
            updates.append(f"{num_field} = %s")
            params.append(val)

    if not updates:
        raise PlatformError(400, "No fields provided")

    params.append(tid)
    await query_one(
        f"UPDATE rate_templates SET {', '.join(updates)}, updated_at = NOW() WHERE id = %s RETURNING id",
        params,
    )
    await log_admin_action(
        admin,
        "admin.rate-templates.update",
        {"templateId": tid, "updatedFields": list(raw.keys())},
    )
    return {"success": True}


@router.get("/template-approval-requests")
async def list_template_approval_requests(
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    rows = await query_all(
        """
        SELECT rt.id, rt.code, rt.name, rt.category, rt.sub_category, rt.unit,
               rt.overhead_percent, rt.profit_percent, rt.gst_percent,
               rt.approval_status, rt.submitted_for_global, rt.created_at,
               rt.owner_organization_id,
               o.name AS organization_name,
               u.email AS created_by_email,
               tli.id AS line_item_id,
               tli.resource_id,
               tli.coefficient,
               tli.wastage_override AS wastage_percent,
               tli.notes AS remarks,
               r.name AS resource_name,
               r.unique_code AS resource_code
        FROM rate_templates rt
        LEFT JOIN organizations o ON o.id = rt.owner_organization_id
        LEFT JOIN users u ON u.id = rt.created_by
        LEFT JOIN LATERAL (
          SELECT *
          FROM template_line_items
          WHERE template_id = rt.id
          ORDER BY sort_order ASC, created_at ASC
          LIMIT 1
        ) tli ON true
        LEFT JOIN resources r ON r.id = tli.resource_id
        WHERE rt.is_active = true
          AND rt.owner_organization_id IS NOT NULL
          AND rt.submitted_for_global = true
          AND rt.approval_status = 'pending'
        ORDER BY rt.created_at DESC
        """
    )
    return serialize_rows(rows)


@router.patch("/template-approval-requests/{template_id}")
async def edit_template_approval_request(
    template_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    raw = body.model_dump()
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT id FROM rate_templates
                WHERE id = %s
                  AND is_active = true
                  AND owner_organization_id IS NOT NULL
                  AND submitted_for_global = true
                  AND approval_status = 'pending'
                LIMIT 1
                """,
                (template_id,),
            )
            if not await cur.fetchone():
                raise PlatformError(404, "Pending template request not found")

            updates: list[str] = []
            params: list[Any] = []
            for f in ("name", "category", "unit"):
                if f in raw and raw[f] is not None:
                    updates.append(f"{f} = %s")
                    params.append(str(raw[f]).strip())
            if "sub_category" in raw:
                updates.append("sub_category = %s")
                params.append(str(raw["sub_category"] or "").strip() or None)
            for f in ("overhead_percent", "profit_percent", "gst_percent"):
                if f in raw and raw[f] is not None:
                    updates.append(f"{f} = %s")
                    params.append(to_float(raw[f]))

            if updates:
                params.append(template_id)
                await cur.execute(
                    f"UPDATE rate_templates SET {', '.join(updates)}, updated_at = NOW() WHERE id = %s",
                    params,
                )

            await cur.execute(
                "SELECT id FROM template_line_items WHERE template_id = %s ORDER BY sort_order ASC, created_at ASC LIMIT 1",
                (template_id,),
            )
            line_item = await cur.fetchone()
            if line_item:
                l_updates: list[str] = []
                l_params: list[Any] = []
                if "resource_id" in raw:
                    l_updates.append("resource_id = %s")
                    l_params.append(str(raw["resource_id"] or "").strip() or None)
                if "coefficient" in raw and raw["coefficient"] is not None:
                    l_updates.append("coefficient = %s")
                    l_params.append(to_float(raw["coefficient"]))
                if "wastage_percent" in raw and raw["wastage_percent"] is not None:
                    l_updates.append("wastage_override = %s")
                    l_params.append(to_float(raw["wastage_percent"]))
                if "remarks" in raw:
                    l_updates.append("notes = %s")
                    l_params.append(str(raw["remarks"] or "").strip() or None)
                if l_updates:
                    l_params.append(line_item["id"])
                    await cur.execute(
                        f"UPDATE template_line_items SET {', '.join(l_updates)} WHERE id = %s",
                        l_params,
                    )

    await log_admin_action(
        admin,
        "admin.template-approval-requests.edit",
        {"templateId": template_id, "updatedFields": list(raw.keys())},
    )
    return {"success": True}


@router.post("/template-approval-requests/{template_id}/approve")
async def approve_template_request(
    template_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    admin_uid = get_admin_user_id(admin)
    updated = await query_one(
        """
        UPDATE rate_templates
        SET owner_organization_id = NULL,
            approval_status = 'approved',
            submitted_for_global = false,
            approved_by = %s,
            approved_at = NOW(),
            updated_at = NOW()
        WHERE id = %s
          AND is_active = true
          AND owner_organization_id IS NOT NULL
          AND approval_status = 'pending'
        RETURNING id, code, name
        """,
        (admin_uid, template_id),
    )
    if not updated:
        raise PlatformError(404, "Pending template request not found")

    await log_admin_action(
        admin,
        "admin.template-approval-requests.approve",
        {
            "templateId": template_id,
            "templateCode": updated["code"],
            "templateName": updated["name"],
        },
    )
    return {"success": True, "template": serialize_row(updated)}


@router.get("/estimation-projects")
async def list_estimation_projects(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM boq_projects")
    rows = await query_all(
        """
        SELECT bp.id, bp.name, bp.status, bp.terrain, bp.project_type, bp.created_at,
               u.email AS user_email,
               (SELECT COUNT(*)::int FROM boq_items bi WHERE bi.project_id = bp.id) AS item_count,
               (SELECT COALESCE(SUM(bi.computed_amount), 0) FROM boq_items bi WHERE bi.project_id = bp.id) AS total_amount
        FROM boq_projects bp
        LEFT JOIN users u ON u.id = bp.user_id
        ORDER BY bp.created_at DESC
        LIMIT %s OFFSET %s
        """,
        (page_size, offset),
    )
    return {
        "items": serialize_rows(rows),
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "total": int((total_row or {}).get("count") or 0),
        },
    }


@router.patch("/estimation-projects/{project_id}")
async def update_estimation_project(
    project_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    raw = body.model_dump()
    updates: list[str] = []
    params: list[Any] = []

    for f in ("name", "description", "terrain"):
        if f in raw and raw[f] is not None:
            updates.append(f"{f} = %s")
            params.append(str(raw[f]).strip())

    if "status" in raw and raw["status"] is not None:
        raw_status = str(raw["status"])
        allowed = {"draft", "in_progress", "WIP", "completed", "submitted", "estimated"}
        if raw_status not in allowed:
            raise PlatformError(
                400, f"Invalid status. Allowed: {', '.join(sorted(allowed))}"
            )
        norm_status = "in_progress" if raw_status == "WIP" else raw_status
        updates.append("status = %s")
        params.append(norm_status)

    if not updates:
        raise PlatformError(400, "No fields provided")

    params.append(project_id)
    updated = await query_one(
        f"UPDATE boq_projects SET {', '.join(updates)} WHERE id = %s RETURNING id, name, status",
        params,
    )
    if not updated:
        raise PlatformError(404, "Estimation project not found")

    await log_admin_action(
        admin,
        "admin.estimation-projects.update",
        {"projectId": project_id, "updatedFields": list(raw.keys())},
    )
    return serialize_row(updated)


@router.delete("/estimation-projects/{project_id}")
async def delete_estimation_project(
    project_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, name FROM boq_projects WHERE id = %s", (project_id,)
            )
            row = await cur.fetchone()
            if not row:
                raise PlatformError(404, "Estimation project not found")
            for tbl in ("rate_computations", "boq_items", "boq_sections"):
                await cur.execute(f"DELETE FROM {tbl} WHERE project_id = %s", (project_id,))
            await cur.execute("DELETE FROM boq_projects WHERE id = %s", (project_id,))

    await log_admin_action(
        admin,
        "admin.estimation-projects.delete",
        {"projectId": project_id, "name": row["name"]},
    )
    return {"success": True}


@router.get("/estimates")
async def list_estimates(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM estimates")
    rows = await query_all(
        """
        SELECT e.id, e.project_id, p.name AS project_name, e.builder_org_id,
               o.name AS builder_org_name, e.status, e.created_at,
               (SELECT COUNT(*)::int FROM estimate_revisions er WHERE er.estimate_id = e.id) AS revision_count,
               (SELECT er.grand_total FROM estimate_revisions er WHERE er.estimate_id = e.id ORDER BY er.revision_number DESC LIMIT 1) AS grand_total,
               (SELECT er.submitted_at FROM estimate_revisions er WHERE er.estimate_id = e.id ORDER BY er.revision_number DESC LIMIT 1) AS submitted_at
        FROM estimates e
        LEFT JOIN projects p ON p.id = e.project_id
        LEFT JOIN organizations o ON o.id = e.builder_org_id
        ORDER BY e.created_at DESC
        LIMIT %s OFFSET %s
        """,
        (page_size, offset),
    )
    return {
        "items": serialize_rows(rows),
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "total": int((total_row or {}).get("count") or 0),
        },
    }


@router.patch("/estimates/{estimate_id}")
async def update_estimate_status(
    estimate_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    status = body.model_dump().get("status")
    if not status:
        raise PlatformError(400, "status is required")
    allowed = {"draft", "submitted", "awarded", "rejected"}
    if str(status) not in allowed:
        raise PlatformError(
            400, f"Invalid status. Allowed: {', '.join(sorted(allowed))}"
        )

    updated = await query_one(
        "UPDATE estimates SET status = %s WHERE id = %s RETURNING id, project_id, status",
        (str(status), estimate_id),
    )
    if not updated:
        raise PlatformError(404, "Estimate not found")

    await log_admin_action(
        admin,
        "admin.estimates.update",
        {"estimateId": estimate_id, "status": str(status)},
    )
    return serialize_row(updated)


@router.delete("/estimates/{estimate_id}")
async def delete_estimate(
    estimate_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, project_id FROM estimates WHERE id = %s", (estimate_id,)
            )
            if not await cur.fetchone():
                raise PlatformError(404, "Estimate not found")
            await cur.execute(
                "SELECT id FROM estimate_revisions WHERE estimate_id = %s",
                (estimate_id,),
            )
            rev_ids = [r["id"] for r in await cur.fetchall()]
            if rev_ids:
                await cur.execute(
                    "DELETE FROM awards WHERE estimate_revision_id = ANY(%s::uuid[])",
                    (rev_ids,),
                )
            await cur.execute(
                "DELETE FROM estimate_revisions WHERE estimate_id = %s",
                (estimate_id,),
            )
            await cur.execute("DELETE FROM estimates WHERE id = %s", (estimate_id,))

    await log_admin_action(
        admin, "admin.estimates.delete", {"estimateId": estimate_id}
    )
    return {"success": True}
