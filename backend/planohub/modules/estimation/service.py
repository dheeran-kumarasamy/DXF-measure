"""TN PWD SOR Estimation service (resources, templates, projects, sections, items, plinth & quick estimate)."""
from __future__ import annotations

import json
import time
from typing import Any

import psycopg

from planohub.core.db import execute, query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.modules.base_pricing.calculator import round2
from planohub.services.rate_engine import compute_rate, compute_rate_batch, price_lookup
from planohub.services.rate_engine.schemas import ComputeRateInput

_template_line_item_cols_cache: tuple[str, str] | None = None
_schema_col_cache: dict[str, bool] = {}

FALLBACK_PLINTH_RATES = [
    {"class_code": "I-A", "roof_type": "RCC Slab", "floor": "Ground Floor", "rate": 24500, "additional_floor_rate": 2450},
    {"class_code": "I-A", "roof_type": "RCC Slab", "floor": "First Floor+", "rate": 26950, "additional_floor_rate": 2695},
    {"class_code": "I-B", "roof_type": "Mangalore Tile", "floor": "Ground Floor", "rate": 21000, "additional_floor_rate": 2100},
    {"class_code": "II-A", "roof_type": "RCC Slab", "floor": "Ground Floor", "rate": 20500, "additional_floor_rate": 2050},
    {"class_code": "II-A", "roof_type": "RCC Slab", "floor": "First Floor+", "rate": 22550, "additional_floor_rate": 2255},
    {"class_code": "II-B", "roof_type": "AC Sheet", "floor": "Ground Floor", "rate": 16800, "additional_floor_rate": 1680},
    {"class_code": "II-C", "roof_type": "Mangalore Tile", "floor": "Ground Floor", "rate": 17500, "additional_floor_rate": 1750},
    {"class_code": "III-A", "roof_type": "Country Tile", "floor": "Ground Floor", "rate": 12000, "additional_floor_rate": 0},
    {"class_code": "III-B", "roof_type": "GI Sheet", "floor": "Ground Floor", "rate": 13500, "additional_floor_rate": 0},
    {"class_code": "IV-A", "roof_type": "Thatch", "floor": "Ground Floor", "rate": 6500, "additional_floor_rate": 0},
    {"class_code": "IV-B", "roof_type": "Tin Sheet", "floor": "Ground Floor", "rate": 8000, "additional_floor_rate": 0},
]


async def _resolve_template_line_item_columns() -> tuple[str, str]:
    global _template_line_item_cols_cache
    if _template_line_item_cols_cache is not None:
        return _template_line_item_cols_cache
    rows = await query_all(
        """
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'template_line_items'
        """
    )
    cols = {str(r["column_name"]).lower() for r in rows}
    wastage_col = "wastage_percent" if "wastage_percent" in cols else "wastage_override"
    remarks_col = "remarks" if "remarks" in cols else "notes"
    _template_line_item_cols_cache = (wastage_col, remarks_col)
    return _template_line_item_cols_cache


async def _has_column(table: str, col: str) -> bool:
    key = f"{table}.{col}"
    if key in _schema_col_cache:
        return _schema_col_cache[key]
    row = await query_one(
        """
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = %s AND column_name = %s LIMIT 1
        """,
        (table, col),
    )
    _schema_col_cache[key] = row is not None
    return _schema_col_cache[key]


async def _get_user_context(user_id: str | None) -> tuple[str, str | None]:
    if not user_id:
        return "", None
    row = await query_one("SELECT role, organization_id FROM users WHERE id = %s LIMIT 1", (user_id,))
    if not row:
        return "", None
    return str(row.get("role") or "").lower(), (str(row["organization_id"]) if row.get("organization_id") else None)


# ── SOR Reference ─────────────────────────────────────────────────────────────

async def list_resources(
    *,
    type: str | None = None,
    category: str | None = None,
    annexure: str | None = None,
    search: str | None = None,
) -> list[dict[str, Any]]:
    sql = "SELECT * FROM resources WHERE is_active = true"
    params: list[Any] = []
    if type:
        sql += " AND type = %s"
        params.append(type)
    if category:
        sql += " AND category = %s"
        params.append(category)
    if annexure:
        sql += " AND annexure = %s"
        params.append(annexure)
    if search:
        sql += " AND (name ILIKE %s OR unique_code ILIKE %s)"
        params.extend([f"%{search}%", f"%{search}%"])
    sql += " ORDER BY unique_code"
    return serialize_rows(await query_all(sql, params))


async def list_templates(
    *,
    category: str | None = None,
    search: str | None = None,
    user_id: str | None = None,
) -> list[dict[str, Any]]:
    role, org_id = await _get_user_context(user_id)
    is_admin = role == "admin"
    can_see_org = role == "architect" and bool(org_id)

    sql = """
        SELECT id, code, name, category, sub_category, unit, overhead_percent,
               profit_percent, gst_percent, is_system, owner_organization_id,
               approval_status, submitted_for_global
        FROM rate_templates
        WHERE is_active = true
    """
    params: list[Any] = []
    if is_admin:
        pass
    elif can_see_org:
        sql += " AND ((owner_organization_id IS NULL AND approval_status = 'approved') OR owner_organization_id = %s)"
        params.append(org_id)
    else:
        sql += " AND owner_organization_id IS NULL AND approval_status = 'approved'"

    if category:
        sql += " AND category = %s"
        params.append(category)
    if search:
        sql += " AND (name ILIKE %s OR code ILIKE %s)"
        params.extend([f"%{search}%", f"%{search}%"])
    sql += " ORDER BY code"
    return serialize_rows(await query_all(sql, params))


async def get_template_detail(template_id: str, user_id: str | None = None) -> dict[str, Any] | None:
    role, org_id = await _get_user_context(user_id)
    is_admin = role == "admin"

    row = await query_one(
        "SELECT id, owner_organization_id, approval_status, is_active FROM rate_templates WHERE id = %s LIMIT 1",
        (template_id,),
    )
    if not row or not row.get("is_active"):
        return None
    if not is_admin:
        owner_org = str(row["owner_organization_id"]) if row.get("owner_organization_id") else None
        status = str(row.get("approval_status") or "")
        if owner_org:
            if not (role == "architect" and org_id and org_id == owner_org):
                return None
        elif status != "approved":
            return None

    return await price_lookup.get_template(template_id)


# ── Template CRUD ─────────────────────────────────────────────────────────────

async def create_template(data: dict[str, Any]) -> dict[str, Any]:
    row = await query_one(
        """
        INSERT INTO rate_templates (code, name, category, sub_category, unit, overhead_percent, profit_percent, gst_percent, is_system)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, false)
        RETURNING *
        """,
        (
            data["code"],
            data["name"],
            data["category"],
            data.get("sub_category") or None,
            data["unit"],
            data.get("overhead_percent", 15.0),
            data.get("profit_percent", 15.0),
            data.get("gst_percent", 18.0),
        ),
    )
    price_lookup.invalidate_cache()
    return serialize_row(row) or {}


async def update_template(template_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    allowed = {"name", "category", "sub_category", "unit", "overhead_percent", "profit_percent", "gst_percent"}
    fields: list[str] = []
    params: list[Any] = []
    for k, v in data.items():
        if k in allowed and v is not None:
            fields.append(f"{k} = %s")
            params.append(v)
    if not fields:
        raise PlatformError(400, "No fields to update")
    params.append(template_id)
    row = await query_one(
        f"UPDATE rate_templates SET {', '.join(fields)}, updated_at = NOW() WHERE id = %s RETURNING *",
        params,
    )
    price_lookup.invalidate_cache()
    return serialize_row(row)


async def delete_template(template_id: str) -> None:
    await execute(
        "UPDATE rate_templates SET is_active = false, updated_at = NOW() WHERE id = %s",
        (template_id,),
    )
    price_lookup.invalidate_cache()


async def add_line_item(template_id: str, data: dict[str, Any]) -> dict[str, Any]:
    wastage_col, remarks_col = await _resolve_template_line_item_columns()
    max_row = await query_one(
        "SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM template_line_items WHERE template_id = %s",
        (template_id,),
    )
    next_order = int((max_row or {}).get("next") or 1)
    row = await query_one(
        f"""
        INSERT INTO template_line_items (template_id, resource_id, sub_template_id, coefficient, {wastage_col}, {remarks_col}, sort_order)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        RETURNING *
        """,
        (
            template_id,
            data.get("resource_id") or None,
            data.get("sub_template_id") or None,
            data["coefficient"],
            data.get("wastage_percent") if data.get("wastage_percent") is not None else 0,
            data.get("remarks") or None,
            next_order,
        ),
    )
    price_lookup.invalidate_cache()
    return serialize_row(row) or {}


async def update_line_item(line_item_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    wastage_col, remarks_col = await _resolve_template_line_item_columns()
    allowed = {"resource_id", "sub_template_id", "coefficient", "wastage_percent", "remarks", "sort_order"}
    fields: list[str] = []
    params: list[Any] = []
    for raw_k, val in data.items():
        if raw_k in allowed and val is not None:
            col = wastage_col if raw_k == "wastage_percent" else (remarks_col if raw_k == "remarks" else raw_k)
            fields.append(f"{col} = %s")
            params.append(val)
    if not fields:
        raise PlatformError(400, "No fields to update")
    params.append(line_item_id)
    row = await query_one(
        f"UPDATE template_line_items SET {', '.join(fields)} WHERE id = %s RETURNING *",
        params,
    )
    price_lookup.invalidate_cache()
    return serialize_row(row)


async def delete_line_item(line_item_id: str) -> None:
    await execute("DELETE FROM template_line_items WHERE id = %s", (line_item_id,))
    price_lookup.invalidate_cache()


async def create_custom_line_item_template_request(
    user_id: str, data: dict[str, Any]
) -> dict[str, Any]:
    role, org_id = await _get_user_context(user_id)
    if role != "architect":
        raise PlatformError(400, "Only architects can submit custom line item requests")
    if not org_id:
        raise PlatformError(400, "Architect must belong to an organization")

    code = str(data.get("code") or f"ORG-{str(int(time.time() * 1000))[-8:]}").strip()
    wastage_col, remarks_col = await _resolve_template_line_item_columns()

    async with transaction() as conn:
        tmpl = await (
            await conn.execute(
                """
                INSERT INTO rate_templates (
                    code, name, category, sub_category, unit,
                    overhead_percent, profit_percent, gst_percent,
                    is_system, created_by, owner_organization_id,
                    approval_status, submitted_for_global
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, false, %s, %s, 'pending', true)
                RETURNING *
                """,
                (
                    code,
                    data["name"],
                    data["category"],
                    data.get("sub_category") or None,
                    data["unit"],
                    data.get("overhead_percent", 15.0),
                    data.get("profit_percent", 15.0),
                    data.get("gst_percent", 18.0),
                    user_id,
                    org_id,
                ),
            )
        ).fetchone()
        await conn.execute(
            f"""
            INSERT INTO template_line_items (
                template_id, resource_id, sub_template_id,
                coefficient, {wastage_col}, {remarks_col}, sort_order
            )
            VALUES (%s, %s, NULL, %s, %s, %s, 1)
            """,
            (
                tmpl["id"],
                data["resource_id"],
                data["coefficient"],
                data.get("wastage_percent") if data.get("wastage_percent") is not None else 0,
                data.get("remarks") or None,
            ),
        )
    price_lookup.invalidate_cache()
    return serialize_row(tmpl) or {}


async def list_pending_template_approvals() -> list[dict[str, Any]]:
    wastage_col, remarks_col = await _resolve_template_line_item_columns()
    rows = await query_all(
        f"""
        SELECT rt.id, rt.code, rt.name, rt.category, rt.sub_category, rt.unit,
               rt.overhead_percent, rt.profit_percent, rt.gst_percent,
               rt.approval_status, rt.submitted_for_global, rt.created_at,
               rt.owner_organization_id,
               o.name AS organization_name,
               u.email AS created_by_email,
               tli.id AS line_item_id,
               tli.resource_id,
               tli.coefficient,
               tli.{wastage_col} AS wastage_percent,
               tli.{remarks_col} AS remarks,
               r.name AS resource_name,
               r.unique_code AS resource_code
        FROM rate_templates rt
        LEFT JOIN organizations o ON o.id = rt.owner_organization_id
        LEFT JOIN users u ON u.id = rt.created_by
        LEFT JOIN LATERAL (
            SELECT * FROM template_line_items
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


async def admin_edit_pending_template(
    template_id: str, payload: dict[str, Any]
) -> dict[str, Any] | None:
    tmpl_fields = {
        k: v
        for k, v in payload.items()
        if k in {"name", "category", "sub_category", "unit", "overhead_percent", "profit_percent", "gst_percent"}
        and v is not None
    }
    if tmpl_fields:
        updated = await update_template(template_id, tmpl_fields)
        if not updated:
            return None
    else:
        existing = await query_one("SELECT id FROM rate_templates WHERE id = %s", (template_id,))
        if not existing:
            return None

    first_li = await query_one(
        "SELECT id FROM template_line_items WHERE template_id = %s ORDER BY sort_order ASC, created_at ASC LIMIT 1",
        (template_id,),
    )
    if first_li:
        li_fields = {
            k: v
            for k, v in payload.items()
            if k in {"resource_id", "coefficient", "wastage_percent", "remarks"} and v is not None
        }
        if li_fields:
            await update_line_item(str(first_li["id"]), li_fields)
    return await get_template_detail(template_id)


async def approve_pending_template_for_global(
    template_id: str, admin_user_id: str
) -> dict[str, Any] | None:
    row = await query_one(
        """
        UPDATE rate_templates
        SET owner_organization_id = NULL,
            approval_status = 'approved',
            submitted_for_global = false,
            approved_by = %s,
            approved_at = NOW(),
            updated_at = NOW()
        WHERE id = %s AND is_active = true AND approval_status = 'pending'
        RETURNING *
        """,
        (admin_user_id, template_id),
    )
    price_lookup.invalidate_cache()
    return serialize_row(row)


async def list_location_zones() -> list[dict[str, Any]]:
    return serialize_rows(
        await query_all("SELECT * FROM location_zones WHERE is_active = true ORDER BY zone_name")
    )


async def list_conveyance_slabs(terrain: str | None = None) -> list[dict[str, Any]]:
    sql = "SELECT * FROM conveyance_rate_slabs"
    params: list[Any] = []
    if terrain:
        sql += " WHERE terrain = %s"
        params.append(terrain)
    sql += " ORDER BY terrain, material_group"
    return serialize_rows(await query_all(sql, params))


async def list_plinth_area_rates() -> list[dict[str, Any]]:
    return serialize_rows(
        await query_all("SELECT * FROM plinth_area_rates ORDER BY class_code, floor")
    )


# ── Rate Computation ──────────────────────────────────────────────────────────

async def compute_single_rate(data: ComputeRateInput) -> dict[str, Any]:
    return await compute_rate(data)


async def compute_batch_rates(items: list[ComputeRateInput]) -> list[dict[str, Any]]:
    return await compute_rate_batch(items)


# ── BOQ Projects / Sections / Items ───────────────────────────────────────────

async def create_project(user_id: str, data: dict[str, Any]) -> dict[str, Any]:
    row = await query_one(
        """
        INSERT INTO boq_projects (
            user_id, name, client_name, project_location, district_id, location_zone_id,
            description, global_overhead_percent, global_profit_percent, global_gst_percent,
            default_conveyance_distance_km, terrain
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING *
        """,
        (
            user_id,
            data["name"],
            data.get("client_name") or None,
            data.get("project_location") or None,
            data.get("district_id") or None,
            data.get("location_zone_id") or None,
            data.get("description") or None,
            data.get("global_overhead_percent"),
            data.get("global_profit_percent"),
            data.get("global_gst_percent"),
            data.get("default_conveyance_distance_km"),
            data.get("terrain") or "plains",
        ),
    )
    return serialize_row(row) or {}


def _normalize_boq_rows(raw: Any) -> list[dict[str, Any]]:
    if isinstance(raw, list):
        rows = raw
    elif isinstance(raw, dict):
        rows = raw.get("items") or raw.get("rows") or []
    else:
        rows = []

    out = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        desc = str(
            r.get("item") or r.get("description") or r.get("item_description") or r.get("name") or ""
        ).strip()
        if not desc:
            continue
        raw_qty = str(r.get("qty") or r.get("quantity") or r.get("required_qty") or r.get("requiredQuantity") or "").replace(",", "").strip()
        try:
            qty = float(raw_qty)
            if qty <= 0:
                qty = 1.0
        except ValueError:
            qty = 1.0
        unit = str(r.get("uom") or r.get("unit") or r.get("units") or "Nos").strip() or "Nos"
        out.append({"description": desc, "quantity": qty, "unit": unit})
    return out


async def _ensure_invited_project_seeded(project_id: str, user_id: str) -> None:
    proj = await query_one(
        "SELECT id, user_id, notes FROM boq_projects WHERE id = %s AND user_id = %s LIMIT 1",
        (project_id, user_id),
    )
    if not proj:
        return
    notes = str(proj.get("notes") or "")
    if not notes.startswith("source_project_id:"):
        return
    cnt = await query_one(
        "SELECT COUNT(*)::int AS count FROM boq_items WHERE project_id = %s",
        (project_id,),
    )
    if int((cnt or {}).get("count") or 0) > 0:
        return
    source_pid = notes.replace("source_project_id:", "").strip()
    if not source_pid:
        return

    boq_row = await query_one(
        "SELECT parsed_data FROM boqs WHERE project_id = %s ORDER BY uploaded_at DESC LIMIT 1",
        (source_pid,),
    )
    rows = _normalize_boq_rows((boq_row or {}).get("parsed_data"))
    if not rows:
        rev_row = await query_one(
            "SELECT parsed_json FROM boq_revisions WHERE project_id = %s ORDER BY issued_at DESC LIMIT 1",
            (source_pid,),
        )
        rows = _normalize_boq_rows((rev_row or {}).get("parsed_json"))
    if not rows:
        return

    sec = await query_one(
        """
        SELECT id FROM boq_sections
        WHERE project_id = %s AND name = 'Imported Architect BOQ'
        ORDER BY sort_order ASC, created_at ASC LIMIT 1
        """,
        (project_id,),
    )
    if not sec:
        sec = await query_one(
            "INSERT INTO boq_sections (project_id, name, sort_order) VALUES (%s, 'Imported Architect BOQ', 0) RETURNING id",
            (project_id,),
        )
    if not sec:
        return
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.executemany(
                """
                INSERT INTO boq_items (section_id, project_id, item_number, description, quantity, unit, sort_order)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                """,
                [
                    (sec["id"], project_id, f"1.{idx + 1}", r["description"], r["quantity"], r["unit"], idx)
                    for idx, r in enumerate(rows)
                ],
            )


async def _attach_project_source_metadata(project_row: dict[str, Any], user_id: str) -> dict[str, Any]:
    has_src = await _has_column("boq_projects", "source_project_id")
    has_btype = await _has_column("project_revisions", "building_type")
    has_floors = (await _has_column("project_revisions", "floors_above_ground")) and (
        await _has_column("project_revisions", "floors_below_ground")
    )
    has_curr = await _has_column("project_revisions", "currency_code")

    src_expr = (
        """COALESCE(bp.source_project_id,
            CASE WHEN bp.notes ~ 'source_project_id:[0-9a-fA-F-]{36}'
                 THEN substring(bp.notes from 'source_project_id:([0-9a-fA-F-]{36})')::uuid
                 ELSE NULL END)"""
        if has_src
        else """CASE WHEN bp.notes ~ 'source_project_id:[0-9a-fA-F-]{36}'
                     THEN substring(bp.notes from 'source_project_id:([0-9a-fA-F-]{36})')::uuid
                     ELSE NULL END"""
    )

    fields = (
        "building_type, site_address, latitude, longitude, tentative_start_date, duration_months"
        if has_btype
        else "NULL::text AS building_type, site_address, latitude, longitude, tentative_start_date, duration_months"
    )
    floor_fields = (
        "floors_above_ground, floors_below_ground"
        if has_floors
        else "NULL::int AS floors_above_ground, NULL::int AS floors_below_ground"
    )
    curr_field = "currency_code" if has_curr else "NULL::text AS currency_code"

    try:
        meta = await query_one(
            f"""
            SELECT pr.id AS resolved_source_project_id, pr.block_name,
                   source_pr.building_type, source_pr.site_address, source_pr.latitude,
                   source_pr.longitude, source_pr.tentative_start_date, source_pr.duration_months,
                   source_pr.floors_above_ground, source_pr.floors_below_ground, source_pr.currency_code
            FROM boq_projects bp
            LEFT JOIN projects pr ON pr.id = {src_expr}
            LEFT JOIN LATERAL (
                SELECT {fields}, {floor_fields}, {curr_field}
                FROM project_revisions
                WHERE project_id = pr.id
                ORDER BY revision_number DESC LIMIT 1
            ) source_pr ON true
            WHERE bp.id = %s AND bp.user_id = %s
            LIMIT 1
            """,
            (project_row["id"], user_id),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        meta = None

    merged = dict(project_row)
    for k in (
        "resolved_source_project_id",
        "block_name",
        "building_type",
        "site_address",
        "latitude",
        "longitude",
        "tentative_start_date",
        "duration_months",
        "floors_above_ground",
        "floors_below_ground",
        "currency_code",
    ):
        merged[k] = (meta or {}).get(k)
    return serialize_row(merged) or {}


async def list_projects(user_id: str) -> list[dict[str, Any]]:
    user_row = await query_one("SELECT role FROM users WHERE id = %s", (user_id,))
    role = str((user_row or {}).get("role") or "")
    has_src = await _has_column("boq_projects", "source_project_id")
    has_btype = await _has_column("project_revisions", "building_type")

    if role == "architect":
        arch_projects = await query_all(
            """
            SELECT p.id, p.name, p.block_name, p.description, pr.site_address AS project_location
            FROM projects p
            JOIN users requester ON requester.id = %s
            JOIN users project_architect ON project_architect.id = p.architect_id
            LEFT JOIN LATERAL (
                SELECT site_address FROM project_revisions
                WHERE project_id = p.id ORDER BY revision_number DESC LIMIT 1
            ) pr ON true
            WHERE p.architect_id = %s
               OR (requester.role = 'architect' AND requester.organization_id IS NOT NULL
                   AND requester.organization_id = project_architect.organization_id)
            """,
            (user_id, user_id),
        )
        for p in arch_projects:
            marker = f"source_project_id:{p['id']}"
            existing = await query_one(
                (
                    "SELECT id, name, source_project_id FROM boq_projects WHERE user_id = %s AND notes = %s LIMIT 1"
                    if has_src
                    else "SELECT id, name, NULL AS source_project_id FROM boq_projects WHERE user_id = %s AND notes = %s LIMIT 1"
                ),
                (user_id, marker),
            )
            if not existing:
                try:
                    await execute(
                        """
                        INSERT INTO boq_projects (user_id, name, description, status, terrain, notes, project_location, source_project_id)
                        VALUES (%s, %s, %s, 'in_progress', 'plains', %s, %s, %s)
                        """,
                        (user_id, p["name"], p.get("description"), marker, p.get("project_location"), p["id"]),
                    )
                except psycopg.Error as err:
                    if err.sqlstate != "42703":
                        raise
                    await execute(
                        """
                        INSERT INTO boq_projects (user_id, name, description, status, terrain, notes, project_location)
                        VALUES (%s, %s, %s, 'in_progress', 'plains', %s, %s)
                        """,
                        (user_id, p["name"], p.get("description"), marker, p.get("project_location")),
                    )
            elif str(existing.get("name") or "") != str(p.get("name") or ""):
                await execute(
                    "UPDATE boq_projects SET name = %s WHERE id = %s",
                    (p["name"], existing["id"]),
                )
            elif has_src and not existing.get("source_project_id"):
                await execute(
                    "UPDATE boq_projects SET source_project_id = %s WHERE id = %s AND source_project_id IS NULL",
                    (p["id"], existing["id"]),
                )

    src_filter = "AND (p.notes IS NULL OR p.notes NOT LIKE 'source_project_id:%')" if role == "builder" else ""
    src_col_expr = (
        "COALESCE(p.source_project_id, CASE WHEN p.notes ~ 'source_project_id:[0-9a-fA-F-]{36}' THEN substring(p.notes from 'source_project_id:([0-9a-fA-F-]{36})')::uuid ELSE NULL END)"
        if has_src
        else "CASE WHEN p.notes ~ 'source_project_id:[0-9a-fA-F-]{36}' THEN substring(p.notes from 'source_project_id:([0-9a-fA-F-]{36})')::uuid ELSE NULL END"
    )
    btype_sub = (
        "SELECT building_type FROM project_revisions WHERE project_id = pr.id ORDER BY revision_number DESC LIMIT 1"
        if has_btype
        else "SELECT NULL::text AS building_type"
    )

    try:
        rows = await query_all(
            f"""
            SELECT p.*,
                   (SELECT COUNT(*) FROM boq_items bi WHERE bi.project_id = p.id) AS item_count,
                   (SELECT COALESCE(SUM(bi.computed_amount), 0) FROM boq_items bi WHERE bi.project_id = p.id) AS total_amount,
                   pr.boq_id, pr.block_name, source_pr.building_type,
                   {src_col_expr} AS resolved_source_project_id
            FROM boq_projects p
            LEFT JOIN projects pr ON pr.id = {src_col_expr}
            LEFT JOIN LATERAL ({btype_sub}) source_pr ON true
            WHERE p.user_id = %s {src_filter}
            ORDER BY p.updated_at DESC
            """,
            (user_id,),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        rows = await query_all(
            f"""
            SELECT p.*,
                   (SELECT COUNT(*) FROM boq_items bi WHERE bi.project_id = p.id) AS item_count,
                   (SELECT COALESCE(SUM(bi.computed_amount), 0) FROM boq_items bi WHERE bi.project_id = p.id) AS total_amount,
                   NULL::uuid AS boq_id, NULL::text AS block_name, NULL::text AS building_type,
                   CASE WHEN p.notes ~ 'source_project_id:[0-9a-fA-F-]{36}'
                        THEN substring(p.notes from 'source_project_id:([0-9a-fA-F-]{36})')::uuid
                        ELSE NULL END AS resolved_source_project_id
            FROM boq_projects p
            WHERE p.user_id = %s {src_filter}
            ORDER BY p.updated_at DESC
            """,
            (user_id,),
        )
    return serialize_rows(rows)


async def list_invited_projects(user_id: str) -> list[dict[str, Any]]:
    u = await query_one("SELECT organization_id, email, role FROM users WHERE id = %s", (user_id,))
    if not u or str(u.get("role") or "") != "builder":
        return []
    org_id = u.get("organization_id")
    email = u.get("email")

    invited_rows = await query_all(
        """
        SELECT DISTINCT p.id, p.name, p.block_name, p.description, p.created_at,
               CASE WHEN ui.accepted_at IS NOT NULL THEN 'accepted' ELSE 'pending' END AS invitation_status
        FROM projects p
        JOIN user_invites ui ON p.id = ui.project_id
        WHERE ui.role = 'builder' AND ui.project_id IS NOT NULL
          AND (ui.user_id = %s OR LOWER(TRIM(ui.email)) = LOWER(TRIM(%s)) OR (ui.organization_id IS NOT NULL AND ui.organization_id = %s))
          AND (ui.accepted_at IS NOT NULL OR ui.expires_at > NOW())
        UNION
        SELECT DISTINCT p.id, p.name, p.block_name, p.description, p.created_at, bi.status AS invitation_status
        FROM projects p
        JOIN builder_invitations bi ON p.id = bi.project_id
        WHERE bi.builder_org_id = %s AND bi.status IN ('pending', 'accepted')
        ORDER BY created_at DESC
        """,
        (user_id, email, org_id, org_id),
    )
    if not invited_rows:
        return []

    status_map: dict[str, str] = {}
    for inv in invited_rows:
        pid = str(inv["id"])
        if status_map.get(pid) == "accepted":
            continue
        status_map[pid] = inv.get("invitation_status") or "pending"

        marker = f"source_project_id:{pid}"
        exists = await query_one(
            "SELECT id FROM boq_projects WHERE user_id = %s AND notes = %s LIMIT 1",
            (user_id, marker),
        )
        if not exists:
            combined = " - ".join(
                p for p in [str(inv.get("name") or "").strip(), str(inv.get("block_name") or "").strip()] if p
            )
            await execute(
                """
                INSERT INTO boq_projects (user_id, name, description, status, terrain, notes, client_name, project_location)
                VALUES (%s, %s, %s, 'in_progress', 'plains', %s, NULL, NULL)
                """,
                (user_id, combined or inv["name"], inv.get("description"), marker),
            )

    markers = [f"source_project_id:{pid}" for pid in status_map]
    rows = await query_all(
        """
        SELECT bp.*,
               (SELECT COUNT(*) FROM boq_items i WHERE i.project_id = bp.id) AS item_count,
               (SELECT COALESCE(SUM(i.computed_amount), 0) FROM boq_items i WHERE i.project_id = bp.id) AS total_amount
        FROM boq_projects bp
        WHERE bp.user_id = %s AND bp.notes = ANY(%s::text[])
        ORDER BY bp.updated_at DESC
        """,
        (user_id, markers),
    )
    out = []
    for r in rows:
        src_pid = str(r.get("notes") or "").replace("source_project_id:", "")
        item = serialize_row(r) or {}
        item["invitation_status"] = status_map.get(src_pid, "pending")
        out.append(item)
    return out


async def get_project(project_id: str, user_id: str) -> dict[str, Any] | None:
    has_src = await _has_column("boq_projects", "source_project_id")
    direct = await query_one(
        "SELECT * FROM boq_projects WHERE id = %s AND user_id = %s LIMIT 1",
        (project_id, user_id),
    )
    if direct:
        await _ensure_invited_project_seeded(str(direct["id"]), user_id)
        return await _attach_project_source_metadata(direct, user_id)

    marker = f"source_project_id:{project_id}"
    if has_src:
        src_row = await query_one(
            "SELECT * FROM boq_projects WHERE user_id = %s AND (source_project_id = %s OR notes = %s) ORDER BY updated_at DESC LIMIT 1",
            (user_id, project_id, marker),
        )
    else:
        src_row = await query_one(
            "SELECT * FROM boq_projects WHERE user_id = %s AND notes = %s ORDER BY updated_at DESC LIMIT 1",
            (user_id, marker),
        )
    if src_row:
        await _ensure_invited_project_seeded(str(src_row["id"]), user_id)
        return await _attach_project_source_metadata(src_row, user_id)

    source_proj = await query_one(
        """
        SELECT p.id, p.name, p.description, pr.site_address AS project_location
        FROM projects p
        JOIN users requester ON requester.id = %s
        JOIN users project_architect ON project_architect.id = p.architect_id
        LEFT JOIN LATERAL (
            SELECT site_address FROM project_revisions WHERE project_id = p.id ORDER BY revision_number DESC LIMIT 1
        ) pr ON true
        LEFT JOIN user_invites ui
          ON ui.project_id = p.id AND ui.role = 'builder'
         AND (ui.user_id = requester.id OR LOWER(TRIM(ui.email)) = LOWER(TRIM(requester.email))
              OR (ui.organization_id IS NOT NULL AND ui.organization_id = requester.organization_id))
         AND (ui.accepted_at IS NOT NULL OR ui.expires_at IS NULL OR ui.expires_at > NOW())
        LEFT JOIN builder_invitations bi
          ON bi.project_id = p.id AND bi.builder_org_id = requester.organization_id
         AND bi.status IN ('pending', 'accepted')
        LEFT JOIN estimates est
          ON est.project_id = p.id AND est.builder_org_id = requester.organization_id
        WHERE p.id = %s
          AND (
            (requester.role = 'architect' AND (p.architect_id = requester.id OR (requester.organization_id IS NOT NULL AND requester.organization_id = project_architect.organization_id)))
            OR (requester.role = 'builder' AND (ui.id IS NOT NULL OR bi.id IS NOT NULL OR est.id IS NOT NULL))
          )
        LIMIT 1
        """,
        (user_id, project_id),
    )
    if not source_proj:
        return None

    try:
        inserted = await query_one(
            """
            INSERT INTO boq_projects (user_id, name, description, status, terrain, notes, project_location, source_project_id)
            VALUES (%s, %s, %s, 'in_progress', 'plains', %s, %s, %s)
            RETURNING *
            """,
            (user_id, source_proj["name"], source_proj.get("description"), marker, source_proj.get("project_location"), source_proj["id"]),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        inserted = await query_one(
            """
            INSERT INTO boq_projects (user_id, name, description, status, terrain, notes, project_location)
            VALUES (%s, %s, %s, 'in_progress', 'plains', %s, %s)
            RETURNING *
            """,
            (user_id, source_proj["name"], source_proj.get("description"), marker, source_proj.get("project_location")),
        )
    if not inserted:
        return None
    await _ensure_invited_project_seeded(str(inserted["id"]), user_id)
    return await _attach_project_source_metadata(inserted, user_id)


async def update_project(project_id: str, user_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    allowed = {
        "name", "client_name", "project_location", "district_id", "location_zone_id",
        "description", "status", "global_overhead_percent", "global_profit_percent",
        "global_gst_percent", "default_conveyance_distance_km", "terrain", "notes",
    }
    sets: list[str] = []
    params: list[Any] = []
    for k in allowed:
        if k in data and data[k] is not None:
            sets.append(f"{k} = %s")
            params.append(data[k])
    if not sets:
        return None
    sets.append("updated_at = NOW()")
    params.extend([project_id, user_id])
    row = await query_one(
        f"UPDATE boq_projects SET {', '.join(sets)} WHERE id = %s AND user_id = %s RETURNING *",
        params,
    )
    return serialize_row(row)


async def delete_project(project_id: str, user_id: str) -> bool:
    cnt = await execute("DELETE FROM boq_projects WHERE id = %s AND user_id = %s", (project_id, user_id))
    return cnt > 0


async def create_section(project_id: str, user_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    proj = await get_project(project_id, user_id)
    if not proj:
        return None
    row = await query_one(
        "INSERT INTO boq_sections (project_id, name, sort_order) VALUES (%s, %s, %s) RETURNING *",
        (project_id, data["name"], data.get("sort_order", 0)),
    )
    return serialize_row(row)


async def list_sections(project_id: str, user_id: str | None = None) -> list[dict[str, Any]]:
    if user_id:
        await _ensure_invited_project_seeded(project_id, user_id)
    rows = await query_all(
        """
        SELECT s.*, (SELECT COUNT(*) FROM boq_items bi WHERE bi.section_id = s.id) AS item_count
        FROM boq_sections s
        WHERE s.project_id = %s
        ORDER BY s.sort_order, s.created_at
        """,
        (project_id,),
    )
    return serialize_rows(rows)


async def update_section(section_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    sets: list[str] = []
    params: list[Any] = []
    if data.get("name") is not None:
        sets.append("name = %s")
        params.append(data["name"])
    if data.get("sort_order") is not None:
        sets.append("sort_order = %s")
        params.append(data["sort_order"])
    if not sets:
        return None
    params.append(section_id)
    row = await query_one(
        f"UPDATE boq_sections SET {', '.join(sets)} WHERE id = %s RETURNING *",
        params,
    )
    return serialize_row(row)


async def delete_section(section_id: str) -> bool:
    return (await execute("DELETE FROM boq_sections WHERE id = %s", (section_id,))) > 0


async def create_item(data: dict[str, Any]) -> dict[str, Any]:
    row = await query_one(
        """
        INSERT INTO boq_items (section_id, project_id, item_number, description, template_id, quantity, unit, floor_level, height_above_gl, depth_below_gl, sort_order)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING *
        """,
        (
            data["section_id"],
            data["project_id"],
            data.get("item_number") or None,
            data["description"],
            data.get("template_id") or None,
            data["quantity"],
            data["unit"],
            data.get("floor_level") or None,
            data.get("height_above_gl"),
            data.get("depth_below_gl"),
            data.get("sort_order", 0),
        ),
    )
    return serialize_row(row) or {}


async def list_items(
    project_id: str, section_id: str | None = None, user_id: str | None = None
) -> list[dict[str, Any]]:
    if user_id:
        await _ensure_invited_project_seeded(project_id, user_id)
    sql = """
        SELECT bi.*, rt.code AS template_code, rt.name AS template_name
        FROM boq_items bi
        LEFT JOIN rate_templates rt ON bi.template_id = rt.id
        WHERE bi.project_id = %s
    """
    params: list[Any] = [project_id]
    if section_id:
        sql += " AND bi.section_id = %s"
        params.append(section_id)
    sql += " ORDER BY bi.sort_order, bi.created_at"
    return serialize_rows(await query_all(sql, params))


async def update_item(item_id: str, data: dict[str, Any]) -> dict[str, Any] | None:
    allowed = {
        "item_number", "description", "template_id", "quantity", "unit",
        "computed_rate", "computed_amount", "rate_override",
        "floor_level", "height_above_gl", "depth_below_gl", "notes", "sort_order",
    }
    sets: list[str] = []
    params: list[Any] = []
    for k in allowed:
        if k in data and data[k] is not None:
            sets.append(f"{k} = %s")
            params.append(data[k])
    if not sets:
        return None
    sets.append("updated_at = NOW()")
    params.append(item_id)
    row = await query_one(
        f"UPDATE boq_items SET {', '.join(sets)} WHERE id = %s RETURNING *",
        params,
    )
    return serialize_row(row)


async def delete_item(item_id: str) -> bool:
    return (await execute("DELETE FROM boq_items WHERE id = %s", (item_id,))) > 0


async def compute_all_project_items(project_id: str, user_id: str) -> list[dict[str, Any]] | None:
    project = await get_project(project_id, user_id)
    if not project:
        return None
    items = await list_items(project_id)
    results: list[dict[str, Any]] = []

    for item in items:
        if not item.get("template_id"):
            results.append({"item_id": item["id"], "skipped": True, "reason": "no template"})
            continue

        comp = await compute_rate(
            ComputeRateInput(
                template_id=item["template_id"],
                location_zone_id=project.get("location_zone_id"),
                conveyance_distance_km=project.get("default_conveyance_distance_km"),
                terrain=project.get("terrain") or "plains",
                floor_level=item.get("floor_level"),
                height_above_gl=item.get("height_above_gl"),
                depth_below_gl=item.get("depth_below_gl"),
                override_overhead=project.get("global_overhead_percent"),
                override_profit=project.get("global_profit_percent"),
                override_gst=project.get("global_gst_percent"),
            )
        )
        eff_rate = float(item["rate_override"]) if item.get("rate_override") is not None else comp["final_rate"]
        amount = round2(eff_rate * float(item["quantity"]))

        await execute(
            "UPDATE boq_items SET computed_rate = %s, computed_amount = %s, updated_at = NOW() WHERE id = %s",
            (comp["final_rate"], amount, item["id"]),
        )
        await execute(
            """
            INSERT INTO rate_computations (
                boq_item_id, project_id, template_id, location_zone_id, breakdown,
                material_total, labour_total, equipment_total, conveyance_total, works_rate_total,
                location_extras, lift_charges, direct_cost, overhead_amount, profit_amount,
                subtotal_before_gst, gst_amount, final_rate
            )
            VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                item["id"],
                project_id,
                item["template_id"],
                project.get("location_zone_id"),
                json.dumps(comp["breakdown"]),
                comp["material_total"],
                comp["labour_total"],
                comp["equipment_total"],
                comp["conveyance_total"],
                comp["works_rate_total"],
                json.dumps(comp["location_extras"]) if comp.get("location_extras") else None,
                comp["lift_charges"],
                comp["direct_cost"],
                comp["overhead_amount"],
                comp["profit_amount"],
                comp["subtotal_before_gst"],
                comp["gst_amount"],
                comp["final_rate"],
            ),
        )
        results.append(
            {
                "item_id": item["id"],
                "computed_rate": comp["final_rate"],
                "amount": amount,
                "computation": comp,
            }
        )

    await execute("UPDATE boq_projects SET updated_at = NOW() WHERE id = %s", (project_id,))
    return results


async def get_project_summary(project_id: str, user_id: str) -> dict[str, Any] | None:
    project = await get_project(project_id, user_id)
    if not project:
        return None
    sections = await list_sections(project_id)
    items = await list_items(project_id)

    section_summaries = []
    for s in sections:
        sec_items = [i for i in items if i["section_id"] == s["id"]]
        total = sum(float(i.get("computed_amount") or 0) for i in sec_items)
        section_summaries.append({**s, "items": sec_items, "total": round2(total)})

    grand_total = sum(s["total"] for s in section_summaries)
    return {
        "project": project,
        "sections": section_summaries,
        "grand_total": round2(grand_total),
        "item_count": len(items),
        "computed_count": sum(1 for i in items if i.get("computed_rate")),
    }


async def validate_plinth_area(
    project_id: str, user_id: str, plinth_area_sqm: float, building_class: str, num_floors: int
) -> dict[str, Any]:
    project = await get_project(project_id, user_id)
    if not project:
        raise PlatformError(400, "Project not found")
    items = await list_items(project_id)
    grand_total = sum(float(i.get("computed_amount") or 0) for i in items)
    total_area = plinth_area_sqm * num_floors

    plinth_rates = serialize_rows(
        await query_all("SELECT * FROM plinth_area_rates WHERE class_code = %s ORDER BY floor", (building_class,))
    )
    if not plinth_rates:
        return {
            "status": "no_benchmark",
            "message": f'No plinth area rate found for class "{building_class}"',
            "project_total": round2(grand_total),
            "plinth_area_sqm": plinth_area_sqm,
            "num_floors": num_floors,
            "total_area": total_area,
            "benchmark_rate": None,
            "benchmark_total": None,
            "deviation_percent": None,
            "flags": [],
        }

    ground_rate = next((r for r in plinth_rates if r.get("floor") == "ground"), plinth_rates[0])
    upper_rate = next((r for r in plinth_rates if r.get("floor") == "upper"), None)
    g_val = float(ground_rate.get("rate_per_sqm") or ground_rate.get("rate") or 0)
    u_val = float(upper_rate.get("rate_per_sqm") or upper_rate.get("rate") or g_val) if upper_rate else g_val

    upper_count = max(0, num_floors - 1)
    benchmark_total = (plinth_area_sqm * g_val) + (plinth_area_sqm * upper_count * u_val)
    avg_rate = benchmark_total / total_area if total_area > 0 else 0.0
    dev_pct = ((grand_total - benchmark_total) / benchmark_total) * 100.0 if benchmark_total > 0 else 0.0

    flags: list[str] = []
    if dev_pct > 30:
        flags.append("OVER_ESTIMATE: Project cost exceeds plinth area benchmark by more than 30%. Review rates and quantities.")
    elif dev_pct > 15:
        flags.append("HIGH: Project cost is 15-30% above plinth area benchmark. May need justification.")
    elif dev_pct < -30:
        flags.append("UNDER_ESTIMATE: Project cost is more than 30% below benchmark. Verify all items are included.")
    elif dev_pct < -15:
        flags.append("LOW: Project cost is 15-30% below benchmark. Some items may be missing.")

    cost_per_sqft = grand_total / (total_area * 10.764) if total_area > 0 else 0.0
    if cost_per_sqft > 3000:
        flags.append(f"HIGH_SQFT_COST: Cost per sq.ft (₹{round(cost_per_sqft)}) appears high for this building class.")
    elif cost_per_sqft < 800 and total_area > 0:
        flags.append(f"LOW_SQFT_COST: Cost per sq.ft (₹{round(cost_per_sqft)}) appears low. Verify estimate completeness.")

    status = "pass" if abs(dev_pct) <= 15 else ("warning" if abs(dev_pct) <= 30 else "fail")
    msg = (
        "Estimate is within acceptable range of plinth area benchmark"
        if abs(dev_pct) <= 15
        else f"Estimate deviates {abs(dev_pct):.1f}% from plinth area benchmark"
    )
    return {
        "status": status,
        "message": msg,
        "project_total": round2(grand_total),
        "plinth_area_sqm": plinth_area_sqm,
        "num_floors": num_floors,
        "total_area": total_area,
        "benchmark_rate_per_sqm": round2(avg_rate),
        "benchmark_total": round2(benchmark_total),
        "cost_per_sqft": round2(cost_per_sqft),
        "deviation_percent": round2(dev_pct),
        "flags": flags,
    }


def _normalize_building_class(val: Any) -> str:
    raw = str(val or "").strip().upper()
    return {"A1": "I-A", "A2": "I-B", "B1": "II-A", "B2": "II-B", "C": "III-A"}.get(raw, raw)


def _normalize_roof_type(val: Any) -> str:
    raw = str(val or "").strip()
    return {"rcc": "RCC Slab", "tiled": "Mangalore Tile", "madras terrace": "Mangalore Tile"}.get(
        raw.lower(), raw
    )


async def get_finger_in_air_estimate(payload: dict[str, Any]) -> dict[str, Any]:
    def _pos(v: Any, fb: float) -> float:
        try:
            n = float(v)
            return n if n > 0 else fb
        except (TypeError, ValueError):
            return fb

    def _pct(v: Any, fb: float) -> float:
        try:
            return float(v)
        except (TypeError, ValueError):
            return fb

    SQFT_PER_SQM = 10.7639104167
    b_class = _normalize_building_class(payload.get("building_class") or "I-A")
    roof = _normalize_roof_type(payload.get("roof_type") or "RCC Slab")
    raw_sqft = payload.get("plinth_area_sqft")
    if raw_sqft is not None and _pos(raw_sqft, 0.0) > 0:
        area_sqft = _pos(raw_sqft, 1200.0)
        area_sqm = area_sqft / SQFT_PER_SQM
    else:
        area_sqm = _pos(payload.get("plinth_area_sqm"), 111.48)
        area_sqft = area_sqm * SQFT_PER_SQM
    floors = max(1, round(_pos(payload.get("num_floors"), 2)))
    loc_zone = payload.get("location_zone") if payload.get("location_zone") in {"normal", "urban", "metro", "rural"} else "normal"
    qual = payload.get("quality_grade") if payload.get("quality_grade") in {"economy", "standard", "premium"} else "standard"
    inc_srv = payload.get("include_services") if isinstance(payload.get("include_services"), bool) else True
    inc_ext = payload.get("include_external_works") if isinstance(payload.get("include_external_works"), bool) else True
    cont_pct = _pct(payload.get("contingency_percent"), 5.0)
    esc_pct = _pct(payload.get("escalation_percent"), 0.0)

    normalized = {
        "building_class": b_class,
        "roof_type": roof,
        "plinth_area_sqm": area_sqm,
        "num_floors": floors,
        "location_zone": loc_zone,
        "quality_grade": qual,
        "include_services": inc_srv,
        "include_external_works": inc_ext,
        "contingency_percent": cont_pct,
        "escalation_percent": esc_pct,
    }

    async def _load_rates(cls_code: str, rtype: str | None) -> list[dict[str, Any]]:
        rows = serialize_rows(
            await query_all(
                """
                SELECT * FROM plinth_area_rates
                WHERE class_code = %s AND (%s::text IS NULL OR roof_type ILIKE %s)
                ORDER BY
                    CASE WHEN floor ILIKE '%%ground%%' THEN 0
                         WHEN floor ILIKE '%%first%%' OR floor ILIKE '%%upper%%' THEN 1
                         ELSE 2 END,
                    floor
                """,
                (cls_code, rtype, rtype),
            )
        )
        if rows:
            return rows
        return [
            r
            for r in FALLBACK_PLINTH_RATES
            if r["class_code"] == cls_code
            and (rtype is None or r["roof_type"].lower() == rtype.lower())
        ]

    rates = await _load_rates(b_class, roof)
    applied_class, applied_roof = b_class, roof
    if not rates:
        rates = await _load_rates(b_class, None)
        if rates:
            applied_roof = "ANY"
    if not rates:
        rates = await _load_rates("I-A", "RCC Slab")
        if rates:
            applied_class, applied_roof = "I-A", "RCC Slab"
    if not rates:
        rates = await _load_rates("I-A", None)
        if rates:
            applied_class, applied_roof = "I-A", "ANY"

    if not rates:
        return {
            "status": "no_benchmark",
            "message": f"No PWD plinth rate found for class {b_class}",
            "inputs": normalized,
            "per_sqft_rate": None,
            "per_sqm_rate": None,
            "total_project_cost": None,
            "breakup": None,
        }

    ground = next((r for r in rates if "ground" in str(r.get("floor") or "").lower()), rates[0])
    upper = (
        next(
            (
                r
                for r in rates
                if "upper" in str(r.get("floor") or "").lower()
                or "first" in str(r.get("floor") or "").lower()
            ),
            None,
        )
        or next((r for r in rates if r.get("additional_floor_rate") is not None), None)
        or ground
    )

    g_rate = float(ground.get("rate_per_sqm") or ground.get("rate") or 0)
    u_rate = float(
        upper.get("rate_per_sqm")
        or upper.get("additional_floor_rate")
        or upper.get("rate")
        or g_rate
    )

    base_cost = area_sqm * g_rate + area_sqm * max(0, floors - 1) * u_rate
    loc_mult = {"normal": 1.0, "urban": 1.08, "metro": 1.15, "rural": 0.94}[loc_zone]
    qual_mult = {"economy": 0.9, "standard": 1.0, "premium": 1.18}[qual]
    adjusted_base = base_cost * loc_mult * qual_mult

    services_amt = adjusted_base * 0.12 if inc_srv else 0.0
    ext_amt = adjusted_base * 0.08 if inc_ext else 0.0
    cont_amt = (adjusted_base + services_amt + ext_amt) * (cont_pct / 100.0)
    esc_amt = (adjusted_base + services_amt + ext_amt + cont_amt) * (esc_pct / 100.0)
    total = adjusted_base + services_amt + ext_amt + cont_amt + esc_amt

    tot_sqft = round2(area_sqft * floors)
    tot_sqm = round2(tot_sqft / SQFT_PER_SQM)
    per_sqft = round2(total / tot_sqft) if tot_sqft > 0 else 0.0
    exact_total = round2(per_sqft * tot_sqft) if tot_sqft > 0 else round2(total)
    per_sqm = round2(exact_total / tot_sqm) if tot_sqm > 0 else 0.0

    used_fallback = applied_class != b_class or applied_roof != roof
    roof_label = "any available roof type" if applied_roof == "ANY" else applied_roof
    return {
        "status": "ok",
        "message": (
            f"Quick estimate computed using fallback PWD plinth rates ({applied_class}, {roof_label})"
            if used_fallback
            else "Quick estimate computed using PWD plinth area norms"
        ),
        "inputs": normalized,
        "applied_pwd_reference": {
            "building_class": applied_class,
            "roof_type": applied_roof,
            "ground_floor_rate_per_sqm": round2(g_rate),
            "upper_floor_rate_per_sqm": round2(u_rate),
        },
        "total_area_sqm": tot_sqm,
        "total_area_sqft": tot_sqft,
        "per_sqm_rate": per_sqm,
        "per_sqft_rate": per_sqft,
        "total_project_cost": exact_total,
        "breakup": {
            "base_cost": round2(adjusted_base),
            "services_amount": round2(services_amt),
            "external_works_amount": round2(ext_amt),
            "contingency_amount": round2(cont_amt),
            "escalation_amount": round2(esc_amt),
        },
    }
