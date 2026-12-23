"""Builder bidding workflow: project access, BOQ items, spec confirmation, and estimate submission."""
from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

import psycopg

from planohub.core.config import get_upload_root
from planohub.core.db import execute, query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.core.spreadsheets import read_tabular_rows_from_path
from planohub.modules.builder.deviations import (
    detect_market_deviations,
    detect_previous_project_rate_increases,
    resolve_deviation_threshold_percent,
    resolve_previous_project_increase_threshold_percent,
)
from planohub.modules.builder.revisions import build_auto_revision_notes
from planohub.modules.builder.schemas import (
    categorize_cost_totals,
    normalize_margin_config,
    to_float,
)


async def resolve_builder_organization_id(
    user_id: str, project_id: str | None = None
) -> str | None:
    """Resolve the organization UUID for a builder from users or accepted invites."""
    row = await query_one(
        "SELECT organization_id FROM users WHERE id = %s LIMIT 1", (user_id,)
    )
    if row and row.get("organization_id"):
        return str(row["organization_id"])

    if project_id:
        inv = await query_one(
            """
            SELECT organization_id
            FROM user_invites
            WHERE user_id = %s
              AND project_id = %s
              AND accepted_at IS NOT NULL
              AND organization_id IS NOT NULL
            ORDER BY accepted_at DESC
            LIMIT 1
            """,
            (user_id, project_id),
        )
        if inv and inv.get("organization_id"):
            return str(inv["organization_id"])

    any_inv = await query_one(
        """
        SELECT organization_id
        FROM user_invites
        WHERE user_id = %s
          AND accepted_at IS NOT NULL
          AND organization_id IS NOT NULL
        ORDER BY accepted_at DESC
        LIMIT 1
        """,
        (user_id,),
    )
    return str(any_inv["organization_id"]) if any_inv and any_inv.get("organization_id") else None


async def assert_builder_project_access(user_id: str, project_id: str) -> None:
    """Verify the builder has an accepted invitation (or valid open email-matched invite) for the project."""
    try:
        row = await query_one(
            """
            SELECT 1
            FROM user_invites ui
            JOIN users u ON u.id = %s
            WHERE ui.project_id = %s
              AND ui.cancelled_at IS NULL
              AND (
                (ui.user_id = u.id AND ui.accepted_at IS NOT NULL)
                OR (
                  ui.role = 'builder'
                  AND u.role = 'builder'
                  AND LOWER(TRIM(ui.email)) = LOWER(TRIM(u.email))
                  AND ui.accepted_at IS NULL
                  AND ui.expires_at > NOW()
                )
              )
            LIMIT 1
            """,
            (user_id, project_id),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        row = await query_one(
            """
            SELECT 1
            FROM user_invites ui
            JOIN users u ON u.id = %s
            WHERE ui.project_id = %s
              AND (
                (ui.user_id = u.id AND ui.accepted_at IS NOT NULL)
                OR (
                  ui.role = 'builder'
                  AND u.role = 'builder'
                  AND LOWER(TRIM(ui.email)) = LOWER(TRIM(u.email))
                  AND ui.accepted_at IS NULL
                  AND ui.expires_at > NOW()
                )
              )
            LIMIT 1
            """,
            (user_id, project_id),
        )
    if not row:
        raise PlatformError(
            403, "You are not invited to this project", code="PROJECT_ACCESS_DENIED"
        )


async def get_available_projects(user_id: str) -> list[dict[str, Any]]:
    try:
        rows = await query_all(
            """
            SELECT DISTINCT ON (p.id, boq.version_number)
              p.id,
              p.name,
              p.block_name,
              p.description,
              p.created_at,
              pr.site_address,
              pr.tentative_start_date,
              pr.duration_months,
              boq.id AS boq_id,
              boq.version_number AS boq_version_number,
              boq.uploaded_at AS boq_uploaded_at,
              COALESCE(boq.validation_status, 'validated') AS boq_validation_status,
              e.id AS estimate_id,
              e.status AS estimate_status
            FROM projects p
            JOIN users u ON u.id = %s
            JOIN user_invites ui ON ui.project_id = p.id
              AND ui.role = 'builder'
              AND ui.cancelled_at IS NULL
              AND (
                (ui.user_id = u.id AND ui.accepted_at IS NOT NULL)
                OR (
                  u.role = 'builder'
                  AND LOWER(TRIM(ui.email)) = LOWER(TRIM(u.email))
                  AND ui.accepted_at IS NULL
                  AND ui.expires_at > NOW()
                )
              )
            LEFT JOIN LATERAL (
              SELECT site_address, tentative_start_date, duration_months
              FROM project_revisions
              WHERE project_id = p.id
              ORDER BY revision_number DESC
              LIMIT 1
            ) pr ON true
            LEFT JOIN LATERAL (
              SELECT b.id, b.version_number, b.uploaded_at, b.validation_status
              FROM boqs b
              WHERE b.project_id = p.id
                AND COALESCE(b.validation_status, 'validated') = 'validated'
                AND (ui.boq_version_number IS NULL OR b.version_number = ui.boq_version_number)
              ORDER BY b.version_number DESC
              LIMIT 1
            ) boq ON true
            LEFT JOIN estimates e
              ON e.project_id = p.id
             AND u.organization_id IS NOT NULL
             AND e.builder_org_id = u.organization_id
             AND COALESCE(e.boq_version_number, 0) = COALESCE(boq.version_number, 0)
            WHERE boq.id IS NOT NULL
            ORDER BY p.id, boq.version_number DESC, p.created_at DESC
            """,
            (user_id,),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        rows = await query_all(
            """
            SELECT DISTINCT ON (p.id, boq.version_number)
              p.id,
              p.name,
              p.block_name,
              p.description,
              p.created_at,
              pr.site_address,
              pr.tentative_start_date,
              pr.duration_months,
              boq.id AS boq_id,
              boq.version_number AS boq_version_number,
              boq.uploaded_at AS boq_uploaded_at,
              e.id AS estimate_id,
              e.status AS estimate_status
            FROM projects p
            JOIN users u ON u.id = %s
            JOIN user_invites ui ON ui.project_id = p.id
              AND ui.role = 'builder'
              AND (
                (ui.user_id = u.id AND ui.accepted_at IS NOT NULL)
                OR (
                  u.role = 'builder'
                  AND LOWER(TRIM(ui.email)) = LOWER(TRIM(u.email))
                  AND ui.accepted_at IS NULL
                  AND ui.expires_at > NOW()
                )
              )
            LEFT JOIN LATERAL (
              SELECT site_address, tentative_start_date, duration_months
              FROM project_revisions
              WHERE project_id = p.id
              ORDER BY revision_number DESC
              LIMIT 1
            ) pr ON true
            LEFT JOIN LATERAL (
              SELECT b.id, b.version_number, b.uploaded_at
              FROM boqs b
              WHERE b.project_id = p.id
                AND (ui.boq_version_number IS NULL OR b.version_number = ui.boq_version_number)
              ORDER BY b.version_number DESC
              LIMIT 1
            ) boq ON true
            LEFT JOIN estimates e
              ON e.project_id = p.id
             AND u.organization_id IS NOT NULL
             AND e.builder_org_id = u.organization_id
             AND COALESCE(e.boq_version_number, 0) = COALESCE(boq.version_number, 0)
            WHERE boq.id IS NOT NULL
            ORDER BY p.id, boq.version_number DESC, p.created_at DESC
            """,
            (user_id,),
        )
    return serialize_rows(rows)


async def mark_estimate_in_progress(
    project_id: str, user_id: str, builder_org_id: str
) -> dict[str, str]:
    await assert_builder_project_access(user_id, project_id)
    existing = await query_one(
        """
        SELECT id, status
        FROM estimates
        WHERE project_id = %s AND builder_org_id = %s
        ORDER BY created_at DESC
        LIMIT 1
        """,
        (project_id, builder_org_id),
    )
    if not existing:
        await execute(
            "INSERT INTO estimates (project_id, builder_org_id, status) VALUES (%s, %s, 'draft')",
            (project_id, builder_org_id),
        )
        return {"status": "draft"}

    current_status = str(existing.get("status") or "").lower()
    if current_status in {"submitted", "approved", "awarded"}:
        return {"status": current_status}

    await execute("UPDATE estimates SET status = 'draft' WHERE id = %s", (existing["id"],))
    return {"status": "draft"}


async def _fetch_boq_specification_row(
    project_id: str, version_number: int | None = None
) -> dict[str, Any] | None:
    params: list[Any] = [project_id]
    version_filter = ""
    if version_number and version_number > 0:
        params.append(version_number)
        version_filter = "AND b.version_number = %s"

    try:
        return await query_one(
            f"""
            SELECT b.id, b.version_number, b.material_specification, b.brand_guidance,
                   b.spec_document_url, b.uploaded_at
            FROM boqs b
            WHERE b.project_id = %s
              AND COALESCE(b.validation_status, 'validated') = 'validated'
              {version_filter}
            ORDER BY b.version_number DESC
            LIMIT 1
            """,
            params,
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        row = await query_one(
            f"""
            SELECT b.id, b.version_number, b.uploaded_at
            FROM boqs b
            WHERE b.project_id = %s
              {version_filter}
            ORDER BY b.version_number DESC
            LIMIT 1
            """,
            params,
        )
        if not row:
            return None
        return {
            **row,
            "material_specification": None,
            "brand_guidance": None,
            "spec_document_url": None,
        }


async def get_project_boq_specification_context(
    project_id: str,
    user_id: str,
    builder_org_id: str,
    version_number: int | None = None,
) -> dict[str, Any] | None:
    await assert_builder_project_access(user_id, project_id)
    boq = await _fetch_boq_specification_row(project_id, version_number)
    if not boq:
        return None

    confirmation: dict[str, Any] | None = None
    try:
        conf_row = await query_one(
            """
            SELECT confirmation_message, comments, has_substitutes, substitute_details, confirmed_at
            FROM boq_builder_spec_confirmations
            WHERE boq_id = %s AND builder_org_id = %s
            LIMIT 1
            """,
            (boq["id"], builder_org_id),
        )
        if conf_row:
            ser = serialize_row(conf_row) or {}
            confirmation = {
                "confirmationMessage": str(ser.get("confirmation_message") or ""),
                "comments": str(ser.get("comments") or ""),
                "hasSubstitutes": bool(ser.get("has_substitutes")),
                "substituteDetails": str(ser.get("substitute_details") or ""),
                "confirmedAt": ser.get("confirmed_at") or None,
            }
    except psycopg.Error as err:
        if err.sqlstate != "42P01":
            raise

    ser_boq = serialize_row(boq) or {}
    return {
        "boqId": ser_boq["id"],
        "boqVersionNumber": int(ser_boq.get("version_number") or 0),
        "materialSpecification": str(ser_boq.get("material_specification") or ""),
        "brandGuidance": str(ser_boq.get("brand_guidance") or ""),
        "specDocumentUrl": str(ser_boq.get("spec_document_url") or ""),
        "uploadedAt": ser_boq.get("uploaded_at") or None,
        "confirmation": confirmation,
    }


async def confirm_project_boq_specification(
    project_id: str,
    user_id: str,
    builder_org_id: str,
    data: dict[str, Any],
) -> dict[str, Any] | None:
    await assert_builder_project_access(user_id, project_id)
    boq = await _fetch_boq_specification_row(project_id, data.get("boqVersionNumber"))
    if not boq:
        raise PlatformError(400, "BOQ not found for this project")

    confirmation_msg = str(data.get("confirmationMessage") or "").strip()
    comments = str(data.get("comments") or "").strip()
    has_substitutes = bool(data.get("hasSubstitutes"))
    substitute_details = str(data.get("substituteDetails") or "").strip()

    if not confirmation_msg:
        raise PlatformError(400, "Confirmation message is required before submitting estimate")
    if has_substitutes and not substitute_details and not comments:
        raise PlatformError(
            400,
            "Please include substitute details or comments when substitutes are selected",
        )

    await execute(
        """
        INSERT INTO boq_builder_spec_confirmations (
          boq_id, project_id, builder_org_id, confirmed_by,
          confirmation_message, comments, has_substitutes, substitute_details, confirmed_at, updated_at
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NOW(), NOW())
        ON CONFLICT (boq_id, builder_org_id)
        DO UPDATE SET
          confirmed_by = EXCLUDED.confirmed_by,
          confirmation_message = EXCLUDED.confirmation_message,
          comments = EXCLUDED.comments,
          has_substitutes = EXCLUDED.has_substitutes,
          substitute_details = EXCLUDED.substitute_details,
          confirmed_at = NOW(),
          updated_at = NOW()
        """,
        (
            boq["id"],
            project_id,
            builder_org_id,
            user_id,
            confirmation_msg,
            comments or None,
            has_substitutes,
            substitute_details or None,
        ),
    )

    try:
        proj = await query_one(
            """
            SELECT p.name, architect_user.organization_id AS architect_org_id, o.name AS builder_org_name
            FROM projects p
            LEFT JOIN users architect_user ON architect_user.id = p.architect_id
            LEFT JOIN organizations o ON o.id = %s
            WHERE p.id = %s
            LIMIT 1
            """,
            (builder_org_id, project_id),
        )
        project_name = str((proj or {}).get("name") or "Project")
        architect_org_id = (proj or {}).get("architect_org_id")
        builder_org_name = str((proj or {}).get("builder_org_name") or "Builder")

        if architect_org_id:
            architects = await query_all(
                """
                SELECT id
                FROM users
                WHERE organization_id = %s
                  AND role = 'architect'
                  AND COALESCE(is_active, true) = true
                """,
                (architect_org_id,),
            )
            msg = f"{builder_org_name} confirmed BOQ material specifications for {project_name}."
            metadata = json.dumps(
                {
                    "type": "boq_specification_confirmation",
                    "projectId": project_id,
                    "boqId": str(boq["id"]),
                    "boqVersionNumber": int(boq["version_number"]),
                    "builderOrgId": str(builder_org_id),
                    "builderOrgName": builder_org_name,
                    "confirmationMessage": confirmation_msg,
                    "comments": comments,
                    "hasSubstitutes": has_substitutes,
                    "substituteDetails": substitute_details,
                }
            )
            for arch in architects:
                await execute(
                    "INSERT INTO notifications (user_id, message, metadata) VALUES (%s, %s, %s::jsonb)",
                    (arch["id"], msg, metadata),
                )
    except psycopg.Error as err:
        if err.sqlstate != "42P01":
            raise

    return await get_project_boq_specification_context(
        project_id, user_id, builder_org_id, int(boq["version_number"])
    )


def _resolve_file_path(file_path: str) -> Path:
    candidate = Path(file_path)
    if candidate.is_absolute():
        return candidate
    cwd_path = Path.cwd() / candidate
    if cwd_path.exists():
        return cwd_path
    upload_root = get_upload_root()
    if (upload_root / candidate).exists():
        return upload_root / candidate
    if (upload_root.parent / candidate).exists():
        return upload_root.parent / candidate
    return cwd_path


async def get_project_boq_items(
    project_id: str, user_id: str, version_number: int | None = None
) -> list[dict[str, Any]]:
    await assert_builder_project_access(user_id, project_id)
    params: list[Any] = [project_id]
    version_filter = ""
    if version_number and version_number > 0:
        params.append(version_number)
        version_filter = "AND b.version_number = %s"

    try:
        row = await query_one(
            f"""
            SELECT b.file_path, b.column_mapping, b.parsed_data
            FROM boqs b
            WHERE b.project_id = %s
              AND COALESCE(b.validation_status, 'validated') = 'validated'
              {version_filter}
            ORDER BY b.version_number DESC
            LIMIT 1
            """,
            params,
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        row = await query_one(
            f"""
            SELECT b.file_path, b.column_mapping
            FROM boqs b
            WHERE b.project_id = %s
              {version_filter}
            ORDER BY b.version_number DESC
            LIMIT 1
            """,
            params,
        )

    if not row:
        return []

    parsed_data = row.get("parsed_data")
    if isinstance(parsed_data, list):
        items: list[dict[str, Any]] = []
        for idx, item in enumerate(parsed_data):
            if not isinstance(item, dict):
                continue
            qty_clean = re.sub(r"[^0-9.]", "", str(item.get("qty") or "0"))
            qty = to_float(qty_clean)
            name = str(item.get("item") or "").strip()
            if not name or qty <= 0:
                continue
            raw_src = str(item.get("source") or "architect_standard").strip().lower()
            origin = (
                "builder_added"
                if raw_src == "builder_additional"
                else (
                    "architect_additional"
                    if raw_src == "architect_additional"
                    else "architect_standard"
                )
            )
            items.append(
                {
                    "id": idx + 1,
                    "item": name,
                    "qty": qty,
                    "uom": str(item.get("uom") or "").strip(),
                    "rate": 0,
                    "total": 0,
                    "line_item_origin": origin,
                    "stageName": str(item.get("stageName")).strip() if item.get("stageName") else None,
                    "heading1": str(item.get("heading1")).strip() if item.get("heading1") else None,
                    "heading2": str(item.get("heading2")).strip() if item.get("heading2") else None,
                }
            )
        return items

    abs_path = _resolve_file_path(str(row.get("file_path") or ""))
    table_rows = read_tabular_rows_from_path(abs_path)
    if not table_rows:
        return []

    headers = [str(h).strip() for h in table_rows[0]]
    mapping = row.get("column_mapping") or {}

    def _find_header(mapped: Any, pattern: str, fallback_idx: int) -> int:
        if isinstance(mapped, str) and mapped in headers:
            return headers.index(mapped)
        for idx, h in enumerate(headers):
            if re.search(pattern, h, re.I):
                return idx
        return fallback_idx if fallback_idx < len(headers) else -1

    item_idx = _find_header(mapping.get("item"), r"item|description|name", 0)
    qty_idx = _find_header(mapping.get("qty"), r"qty|quantity", 1)
    uom_idx = _find_header(mapping.get("uom"), r"uom|unit", 2)

    items = []
    for idx, r in enumerate(table_rows[1:]):
        if not any(r):
            continue
        item_name = str(r[item_idx] or "").strip() if 0 <= item_idx < len(r) else ""
        qty_clean = re.sub(
            r"[^0-9.]", "", str(r[qty_idx] or "0") if 0 <= qty_idx < len(r) else "0"
        )
        qty = to_float(qty_clean)
        uom = str(r[uom_idx] or "").strip() if 0 <= uom_idx < len(r) else ""
        if item_name and qty > 0:
            items.append(
                {
                    "id": idx + 1,
                    "item": item_name,
                    "qty": qty,
                    "uom": uom,
                    "rate": 0,
                    "total": 0,
                }
            )
    return items


async def get_builder_base_pricing(builder_org_id: str) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT item_name, rate, uom, category
        FROM base_pricing
        WHERE builder_org_id = %s
        ORDER BY item_name
        """,
        (builder_org_id,),
    )
    return [
        {
            "item": r["item_name"],
            "rate": float(r["rate"]),
            "uom": r["uom"],
            "category": r["category"],
        }
        for r in rows
    ]


async def _persist_builder_added_items_to_base_pricing(
    cur: Any, builder_org_id: str, priced_items: list[dict[str, Any]]
) -> None:
    deduped: dict[str, dict[str, Any]] = {}
    for item in priced_items:
        if str(item.get("lineItemOrigin") or "").lower() != "builder_added":
            continue
        name = str(item.get("item") or "").strip()
        uom = str(item.get("uom") or "unit").strip() or "unit"
        cat = str(item.get("category") or "Material").strip() or "Material"
        rate = to_float(item.get("rate"))
        if name and rate > 0:
            deduped[f"{name.lower()}|{uom.lower()}"] = {
                "itemName": name,
                "uom": uom,
                "category": cat,
                "rate": rate,
            }

    for row in deduped.values():
        await cur.execute(
            """
            SELECT id
            FROM base_pricing
            WHERE builder_org_id = %s
              AND LOWER(item_name) = LOWER(%s)
              AND LOWER(uom) = LOWER(%s)
            LIMIT 1
            """,
            (builder_org_id, row["itemName"], row["uom"]),
        )
        if await cur.fetchone():
            continue
        await cur.execute(
            """
            INSERT INTO base_pricing (builder_org_id, item_name, uom, category, rate)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (builder_org_id, row["itemName"], row["uom"], row["category"], row["rate"]),
        )


async def create_or_update_estimate(
    project_id: str,
    user_id: str,
    builder_org_id: str,
    priced_items: list[dict[str, Any]],
    margin_config: dict[str, Any] | None = None,
    notes: str | None = None,
    basic_material_cost: Any = None,
    boq_version_number: int | None = None,
) -> dict[str, Any]:
    await assert_builder_project_access(user_id, project_id)
    effective_margin = (
        dict(margin_config)
        if isinstance(margin_config, dict)
        else {"overallMargin": 10, "laborUplift": 5, "machineryUplift": 5}
    )

    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT b.id, b.version_number, b.material_specification, b.brand_guidance, b.spec_document_url
                FROM boqs b
                WHERE b.project_id = %s
                  AND (%s::int IS NULL OR b.version_number = %s)
                ORDER BY b.version_number DESC
                LIMIT 1
                """,
                (project_id, boq_version_number, boq_version_number),
            )
            target_boq = await cur.fetchone()
            if target_boq:
                has_guidance = any(
                    bool(str(target_boq.get(k) or "").strip())
                    for k in ("material_specification", "brand_guidance", "spec_document_url")
                )
                if has_guidance:
                    await cur.execute(
                        """
                        SELECT 1
                        FROM boq_builder_spec_confirmations
                        WHERE boq_id = %s AND builder_org_id = %s
                        LIMIT 1
                        """,
                        (target_boq["id"], builder_org_id),
                    )
                    if not await cur.fetchone():
                        raise PlatformError(
                            400,
                            "Please review and confirm the architect material specification before submitting the estimate.",
                        )

            effective_boq_version = (
                boq_version_number
                if boq_version_number is not None
                else (
                    int(target_boq["version_number"])
                    if target_boq and target_boq.get("version_number") is not None
                    else None
                )
            )

            await cur.execute(
                """
                SELECT id, boq_version_number
                FROM estimates
                WHERE project_id = %s
                  AND builder_org_id = %s
                  AND COALESCE(boq_version_number, 0) = COALESCE(%s::int, 0)
                LIMIT 1
                """,
                (project_id, builder_org_id, effective_boq_version),
            )
            existing_est = await cur.fetchone()
            if not existing_est and effective_boq_version is not None:
                await cur.execute(
                    """
                    SELECT id, boq_version_number
                    FROM estimates
                    WHERE project_id = %s
                      AND builder_org_id = %s
                      AND boq_version_number IS NULL
                    LIMIT 1
                    """,
                    (project_id, builder_org_id),
                )
                existing_est = await cur.fetchone()

            if existing_est:
                estimate_id = str(existing_est["id"])
                await cur.execute(
                    """
                    UPDATE estimates
                    SET status = 'draft',
                        boq_version_number = COALESCE(boq_version_number, %s)
                    WHERE id = %s
                    """,
                    (effective_boq_version, estimate_id),
                )
            else:
                await cur.execute(
                    """
                    INSERT INTO estimates (project_id, builder_org_id, status, boq_version_number)
                    VALUES (%s, %s, 'draft', %s)
                    RETURNING id
                    """,
                    (project_id, builder_org_id, effective_boq_version),
                )
                estimate_id = str((await cur.fetchone())["id"])

            totals = categorize_cost_totals(priced_items)
            labor_uplift = to_float(effective_margin.get("laborUplift"))
            machinery_uplift = to_float(effective_margin.get("machineryUplift"))
            overall_margin = to_float(effective_margin.get("overallMargin"))

            labor_with_uplift = totals["laborTotal"] * (1.0 + labor_uplift / 100.0)
            machinery_with_uplift = totals["machineryTotal"] * (
                1.0 + machinery_uplift / 100.0
            )
            subtotal_with_uplifts = (
                totals["materialTotal"]
                + labor_with_uplift
                + machinery_with_uplift
                + totals["otherTotal"]
            )
            grand_total = subtotal_with_uplifts * (1.0 + overall_margin / 100.0)

            await cur.execute(
                """
                SELECT revision_number, pricing_snapshot, grand_total
                FROM estimate_revisions
                WHERE estimate_id = %s
                ORDER BY revision_number DESC
                LIMIT 1
                """,
                (estimate_id,),
            )
            latest_rev = await cur.fetchone()

            await cur.execute(
                """
                SELECT COALESCE(MAX(revision_number), 0) + 1 AS next_rev
                FROM estimate_revisions
                WHERE estimate_id = %s
                """,
                (estimate_id,),
            )
            revision_number = int((await cur.fetchone())["next_rev"])

            norm_margin = normalize_margin_config(effective_margin)
            raw_bmc = to_float(basic_material_cost, float("nan"))
            persisted_bmc = max(0.0, raw_bmc) if math.isfinite(raw_bmc) else None
            persisted_margin = {
                **effective_margin,
                "basicMaterialCost": persisted_bmc,
            }

            cleaned_notes = str(notes or "").strip()
            final_notes = (
                cleaned_notes
                if cleaned_notes
                else await build_auto_revision_notes(
                    revision_number,
                    (latest_rev or {}).get("pricing_snapshot"),
                    priced_items,
                    to_float((latest_rev or {}).get("grand_total")),
                    to_float(grand_total),
                    norm_margin,
                )
            )

            await cur.execute(
                "SELECT id FROM boq_revisions WHERE project_id = %s ORDER BY revision_number DESC LIMIT 1",
                (project_id,),
            )
            boq_rev = await cur.fetchone()

            await cur.execute(
                """
                INSERT INTO estimate_revisions (
                  estimate_id, revision_number, source, boq_revision_id,
                  pricing_snapshot, margin_config, grand_total, notes
                ) VALUES (%s, %s, 'builder', %s, %s::jsonb, %s::jsonb, %s, %s)
                """,
                (
                    estimate_id,
                    revision_number,
                    boq_rev["id"] if boq_rev else None,
                    json.dumps(priced_items),
                    json.dumps(persisted_margin),
                    grand_total,
                    final_notes or None,
                ),
            )
            await cur.execute(
                "UPDATE estimates SET status = 'submitted' WHERE id = %s", (estimate_id,)
            )

            informational_alerts: list[dict[str, Any]] = []
            dev_threshold = resolve_deviation_threshold_percent()
            deviation_items = await detect_market_deviations(cur, priced_items, dev_threshold)

            prev_threshold = resolve_previous_project_increase_threshold_percent()
            prev_increases = await detect_previous_project_rate_increases(
                cur, builder_org_id, project_id, priced_items, prev_threshold
            )

            if prev_increases["items"]:
                max_inc = max(to_float(i.get("increasePercent")) for i in prev_increases["items"])
                prev_name = prev_increases["previousProjectName"] or "previous project"
                info_msg = (
                    f"{len(prev_increases['items'])} material unit rate(s) increased by more than "
                    f"{prev_threshold:g}% compared to {prev_name}. This is informational only."
                )
                informational_alerts.append(
                    {
                        "type": "previous_project_unit_price_increase",
                        "title": "Informational Price Increase Alert",
                        "message": info_msg,
                        "thresholdPercent": prev_threshold,
                        "itemCount": len(prev_increases["items"]),
                        "previousProjectId": prev_increases["previousProjectId"],
                        "previousProjectName": prev_name,
                        "maxIncreasePercent": max_inc,
                        "items": prev_increases["items"][:25],
                    }
                )

                try:
                    async with conn.transaction():
                        await cur.execute(
                            "INSERT INTO notifications (user_id, message, metadata) VALUES (%s, %s, %s::jsonb)",
                            (
                                user_id,
                                info_msg,
                                json.dumps(
                                    {
                                        "type": "builder_previous_project_price_increase_info",
                                        "canIgnore": True,
                                        "thresholdPercent": prev_threshold,
                                        "projectId": project_id,
                                        "estimateId": estimate_id,
                                        "revisionNumber": revision_number,
                                        "previousProjectId": prev_increases["previousProjectId"],
                                        "previousProjectName": prev_name,
                                        "maxIncreasePercent": max_inc,
                                        "itemCount": len(prev_increases["items"]),
                                        "items": prev_increases["items"][:25],
                                    }
                                ),
                            ),
                        )
                except psycopg.Error as err:
                    if err.sqlstate != "42P01":
                        raise

                await cur.execute(
                    """
                    INSERT INTO audit_logs (project_id, user_id, action, metadata)
                    VALUES (%s, %s, 'BUILDER_PREVIOUS_PROJECT_PRICE_INCREASE_INFO', %s::jsonb)
                    """,
                    (
                        project_id,
                        user_id,
                        json.dumps(
                            {
                                "estimateId": estimate_id,
                                "revisionNumber": revision_number,
                                "thresholdPercent": prev_threshold,
                                "previousProjectId": prev_increases["previousProjectId"],
                                "previousProjectName": prev_name,
                                "itemCount": len(prev_increases["items"]),
                                "maxIncreasePercent": max_inc,
                            }
                        ),
                    ),
                )

            if deviation_items:
                await cur.execute("SELECT name FROM projects WHERE id = %s LIMIT 1", (project_id,))
                proj_row = await cur.fetchone()
                proj_name = str((proj_row or {}).get("name") or "Project")
                above_items = [d for d in deviation_items if d["deviationDirection"] == "above_market"]
                below_items = [d for d in deviation_items if d["deviationDirection"] == "below_market"]
                max_dev = max(to_float(d["deviationPercent"]) for d in deviation_items)
                max_above = max([to_float(d["deviationPercent"]) for d in above_items], default=0.0)
                max_below = max([to_float(d["deviationPercent"]) for d in below_items], default=0.0)
                if above_items and below_items:
                    dev_dir = "mixed"
                    dir_msg = "above/below"
                elif below_items:
                    dev_dir = "below_market"
                    dir_msg = "below"
                else:
                    dev_dir = "above_market"
                    dir_msg = "above"

                dev_meta = {
                    "projectId": project_id,
                    "projectName": proj_name,
                    "estimateId": estimate_id,
                    "revisionNumber": revision_number,
                    "builderOrgId": str(builder_org_id),
                    "thresholdPercent": dev_threshold,
                    "deviationCount": len(deviation_items),
                    "maxDeviationPercent": max_dev,
                    "maxAboveDeviationPercent": max_above,
                    "maxBelowDeviationPercent": max_below,
                    "aboveMarketCount": len(above_items),
                    "belowMarketCount": len(below_items),
                    "deviationDirection": dev_dir,
                    "items": deviation_items[:25],
                }
                await cur.execute(
                    """
                    INSERT INTO audit_logs (project_id, user_id, action, metadata)
                    VALUES (%s, %s, 'ESTIMATE_MARKET_DEVIATION_ALERT', %s::jsonb)
                    """,
                    (project_id, user_id, json.dumps(dev_meta)),
                )

                try:
                    async with conn.transaction():
                        await cur.execute(
                            """
                            SELECT id
                            FROM users
                            WHERE role = 'admin' AND COALESCE(is_active, true) = true
                            """
                        )
                        admins = await cur.fetchall()
                        notify_msg = (
                            f"Market deviation alert: {len(deviation_items)} item(s) deviated {dir_msg} "
                            f"market benchmark by >= {dev_threshold:g}% for {proj_name}."
                        )
                        notify_meta = json.dumps(
                            {
                                "type": "estimate_market_deviation",
                                "projectId": project_id,
                                "estimateId": estimate_id,
                                "revisionNumber": revision_number,
                                "deviationCount": len(deviation_items),
                                "maxDeviationPercent": max_dev,
                                "maxAboveDeviationPercent": max_above,
                                "maxBelowDeviationPercent": max_below,
                                "aboveMarketCount": len(above_items),
                                "belowMarketCount": len(below_items),
                                "deviationDirection": dev_dir,
                            }
                        )
                        for admin_row in admins:
                            await cur.execute(
                                "INSERT INTO notifications (user_id, message, metadata) VALUES (%s, %s, %s::jsonb)",
                                (admin_row["id"], notify_msg, notify_meta),
                            )
                except psycopg.Error as err:
                    if err.sqlstate != "42P01":
                        raise

            await cur.execute(
                """
                INSERT INTO audit_logs (project_id, user_id, action, metadata)
                VALUES (%s, %s, 'ESTIMATE_SUBMITTED', %s::jsonb)
                """,
                (
                    project_id,
                    user_id,
                    json.dumps({"estimateId": estimate_id, "revisionNumber": revision_number}),
                ),
            )
            await _persist_builder_added_items_to_base_pricing(
                cur, builder_org_id, priced_items
            )

    return {
        "estimateId": estimate_id,
        "revisionNumber": revision_number,
        "subtotalWithUplifts": subtotal_with_uplifts,
        "grandTotal": grand_total,
        "informationalAlerts": informational_alerts,
    }


async def get_submitted_estimates(builder_org_id: str) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT
          e.id AS estimate_id,
          e.project_id,
          e.boq_version_number,
          p.name AS project_name,
          p.block_name AS project_block_name,
          ao.name AS architect_designer_org_name,
          er.id AS revision_id,
          er.revision_number,
          rev_stats.revision_count,
          er.grand_total,
          er.submitted_at,
          er.notes,
          review.action AS latest_review_action,
          review.metadata AS latest_review_metadata,
          review.created_at AS latest_review_at,
          COALESCE(
            (er.margin_config->>'overallMargin')::numeric,
            (er.margin_config->>'marginPercent')::numeric,
            0
          ) AS margin_percent
        FROM estimates e
        JOIN projects p ON p.id = e.project_id
        LEFT JOIN users architect_user ON architect_user.id = p.architect_id
        LEFT JOIN organizations ao ON ao.id = architect_user.organization_id
        JOIN LATERAL (
          SELECT id, revision_number, grand_total, submitted_at, notes, margin_config
          FROM estimate_revisions
          WHERE estimate_id = e.id
          ORDER BY revision_number DESC
          LIMIT 1
        ) er ON true
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::int AS revision_count
          FROM estimate_revisions rr
          WHERE rr.estimate_id = e.id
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
        WHERE e.builder_org_id = %s
          AND e.status = 'submitted'
        ORDER BY er.submitted_at DESC NULLS LAST, e.created_at DESC
        """,
        (builder_org_id,),
    )
    out = []
    for row in serialize_rows(rows):
        metadata = row.get("latest_review_metadata") or {}
        action = row.get("latest_review_action")
        review_status = (
            "changes_requested"
            if action == "ESTIMATE_RESUBMISSION_REQUEST"
            else (
                "approved"
                if action == "ESTIMATE_REVIEW_APPROVED"
                else ("commented" if action == "ESTIMATE_REVIEW_COMMENT" else None)
            )
        )
        row["latest_review_status"] = review_status
        row["latest_review_comment"] = metadata.get("comment") or None
        row["latest_review_revision_id"] = metadata.get("revisionId") or None
        out.append(row)
    return out


async def get_builder_estimate_history(
    builder_org_id: str, estimate_id: str
) -> dict[str, Any]:
    est = await query_one(
        """
        SELECT e.id AS estimate_id, e.project_id, e.status, p.name AS project_name, p.block_name AS project_block_name
        FROM estimates e
        JOIN projects p ON p.id = e.project_id
        WHERE e.id = %s AND e.builder_org_id = %s
        LIMIT 1
        """,
        (estimate_id, builder_org_id),
    )
    if not est:
        raise PlatformError(404, "Estimate not found")

    revisions = await query_all(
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
        SELECT id, action, metadata, created_at
        FROM audit_logs
        WHERE project_id = %s
          AND action IN ('ESTIMATE_REVIEW_COMMENT','ESTIMATE_RESUBMISSION_REQUEST','ESTIMATE_REVIEW_APPROVED')
          AND (metadata->>'estimateId') = %s
        ORDER BY created_at ASC
        """,
        (est["project_id"], estimate_id),
    )

    reviews = []
    for r in serialize_rows(reviews_raw):
        meta = r.get("metadata") or {}
        action = r.get("action")
        status = (
            "changes_requested"
            if action == "ESTIMATE_RESUBMISSION_REQUEST"
            else ("approved" if action == "ESTIMATE_REVIEW_APPROVED" else "commented")
        )
        reviews.append(
            {
                "id": r["id"],
                "action": action,
                "status": status,
                "comment": meta.get("comment") or None,
                "revision_id": meta.get("revisionId") or None,
                "created_at": r.get("created_at"),
            }
        )

    ser_revs = serialize_rows(revisions)
    return {
        "estimate": serialize_row(est),
        "revisionCount": len(ser_revs),
        "revisions": ser_revs,
        "reviews": reviews,
    }
