"""Admin dealers, market price records, price alerts, and product inquiries management."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import psycopg
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from planohub.core.db import query_all, query_one
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.modules.admin.rbac import (
    UUID_V4_OR_V5_RE,
    get_admin_user_id,
    log_admin_action,
    module_access_guard,
    parse_pagination,
)
from planohub.modules.builder.schemas import BuilderFlexibleBody, to_float

router = APIRouter()


@router.get("/dealers")
async def list_dealers(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM dealers")
    rows = await query_all(
        """
        SELECT d.id, d.shop_name, d.email, d.city, d.state, d.is_approved, d.approval_date,
               d.created_at, d.user_id,
               (SELECT COUNT(*)::int FROM dealer_prices dp WHERE dp.dealer_id = d.id AND dp.is_active = true) AS price_count
        FROM dealers d
        ORDER BY d.created_at DESC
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


@router.patch("/dealers/{dealer_id}/approval")
async def update_dealer_approval(
    dealer_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    is_approved = bool(body.model_dump().get("isApproved"))
    admin_uid = get_admin_user_id(admin).strip()

    approver_id: str | None = None
    if is_approved and UUID_V4_OR_V5_RE.match(admin_uid):
        exists = await query_one(
            "SELECT 1 FROM users WHERE id = %s LIMIT 1", (admin_uid,)
        )
        if exists:
            approver_id = admin_uid

    updated = await query_one(
        """
        UPDATE dealers
        SET is_approved = %s,
            approval_date = CASE WHEN %s THEN now() ELSE NULL END,
            approved_by = CASE WHEN %s THEN %s::uuid ELSE NULL END,
            updated_at = now()
        WHERE id = %s
        RETURNING id, shop_name, is_approved, approval_date, approved_by
        """,
        (is_approved, is_approved, is_approved, approver_id, dealer_id),
    )
    if not updated:
        raise PlatformError(404, "Dealer not found")

    await log_admin_action(
        admin,
        "admin.dealers.approval",
        {"dealerId": dealer_id, "isApproved": is_approved},
    )
    return serialize_row(updated)


@router.get("/prices/records")
async def list_price_records(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM price_records")
    rows = await query_all(
        """
        SELECT pr.id, pr.material_id, pr.district_id, pr.price, pr.brand_name,
               pr.source, pr.scraped_at, pr.flagged, pr.created_at,
               m.name AS material_name, m.unit AS material_unit,
               d.name AS district_name
        FROM price_records pr
        JOIN materials m ON m.id = pr.material_id
        JOIN districts d ON d.id = pr.district_id
        ORDER BY pr.scraped_at DESC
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


@router.get("/prices/reference")
async def get_price_references(_admin: dict[str, Any] = Depends(module_access_guard)):
    materials = await query_all(
        "SELECT id, name, unit FROM materials ORDER BY name ASC"
    )
    districts = await query_all(
        "SELECT id, name, region FROM districts ORDER BY name ASC"
    )
    return {
        "materials": serialize_rows(materials),
        "districts": serialize_rows(districts),
    }


@router.post("/prices/records", status_code=201)
async def create_price_record(
    body: BuilderFlexibleBody, admin: dict[str, Any] = Depends(module_access_guard)
):
    raw = body.model_dump()
    material_id = raw.get("materialId")
    district_id = raw.get("districtId")
    price = raw.get("price")
    source = raw.get("source")
    if not material_id or not district_id or not price or not source:
        raise PlatformError(
            400, "materialId, districtId, price and source are required"
        )

    brand = str(raw.get("brandName") or "").strip() or None
    scraped_at = raw.get("scrapedAt") or datetime.now(timezone.utc).isoformat()
    created = await query_one(
        """
        INSERT INTO price_records (material_id, district_id, price, brand_name, source, scraped_at, flagged)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        RETURNING id, material_id, district_id, price, brand_name, source, scraped_at, flagged, created_at
        """,
        (
            str(material_id),
            str(district_id),
            to_float(price),
            brand,
            str(source).strip(),
            scraped_at,
            bool(raw.get("flagged")),
        ),
    )
    ser = serialize_row(created) or {}
    await log_admin_action(
        admin,
        "admin.prices.create",
        {
            "priceRecordId": ser.get("id"),
            "materialId": str(material_id),
            "districtId": str(district_id),
        },
    )
    return JSONResponse(status_code=201, content=ser)


@router.patch("/prices/records/{record_id}")
async def update_price_record(
    record_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    raw = body.model_dump()
    updates: list[str] = []
    params: list[Any] = []

    if "materialId" in raw and raw["materialId"] is not None:
        updates.append("material_id = %s")
        params.append(str(raw["materialId"]))
    if "districtId" in raw and raw["districtId"] is not None:
        updates.append("district_id = %s")
        params.append(str(raw["districtId"]))
    if "price" in raw and raw["price"] is not None:
        updates.append("price = %s")
        params.append(to_float(raw["price"]))
    if "brandName" in raw:
        updates.append("brand_name = %s")
        params.append(str(raw["brandName"] or "").strip() or None)
    if "source" in raw and raw["source"] is not None:
        updates.append("source = %s")
        params.append(str(raw["source"]).strip())
    if "scrapedAt" in raw and raw["scrapedAt"] is not None:
        updates.append("scraped_at = %s")
        params.append(str(raw["scrapedAt"]))
    if "flagged" in raw and raw["flagged"] is not None:
        updates.append("flagged = %s")
        params.append(bool(raw["flagged"]))

    if not updates:
        raise PlatformError(400, "No fields provided")

    params.append(record_id)
    updated = await query_one(
        f"""
        UPDATE price_records
        SET {', '.join(updates)}
        WHERE id = %s
        RETURNING id, material_id, district_id, price, brand_name, source, scraped_at, flagged, created_at
        """,
        params,
    )
    if not updated:
        raise PlatformError(404, "Price record not found")

    await log_admin_action(
        admin,
        "admin.prices.update",
        {"priceRecordId": record_id, "updatedFields": list(raw.keys())},
    )
    return serialize_row(updated)


@router.delete("/prices/records/{record_id}")
async def delete_price_record(
    record_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    deleted = await query_one(
        "DELETE FROM price_records WHERE id = %s RETURNING id", (record_id,)
    )
    if not deleted:
        raise PlatformError(404, "Price record not found")

    await log_admin_action(admin, "admin.prices.delete", {"priceRecordId": record_id})
    return {"success": True}


@router.get("/prices/alerts")
async def list_price_alerts(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM price_alerts")
    rows = await query_all(
        """
        SELECT pa.id, pa.condition, pa.threshold, pa.is_active, pa.last_triggered_at, pa.created_at,
               u.email AS user_email, m.name AS material_name, d.name AS district_name
        FROM price_alerts pa
        JOIN users u ON u.id = pa.user_id
        JOIN materials m ON m.id = pa.material_id
        JOIN districts d ON d.id = pa.district_id
        ORDER BY pa.created_at DESC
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


@router.get("/prices/inquiries")
async def list_product_inquiries(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    try:
        total_row = await query_one("SELECT COUNT(*)::int AS count FROM product_inquiries")
        rows = await query_all(
            """
            WITH latest_inquiry_prices AS (
              SELECT DISTINCT ON (pr.material_id, pr.district_id)
                pr.material_id, pr.district_id, pr.price
              FROM price_records pr
              ORDER BY pr.material_id, pr.district_id, pr.scraped_at DESC, pr.created_at DESC
            )
            SELECT pi.id, pi.user_id, pi.material_id, pi.district_id,
                   pi.requested_quantity,
                   COALESCE(pi.quoted_price, lip.price) AS quoted_price,
                   pi.specification, pi.requested_location, pi.status,
                   pi.admin_notes, pi.resolved_at, pi.created_at, pi.updated_at,
                   u.email AS user_email,
                   COALESCE(NULLIF(TRIM(o.name), ''), NULLIF(TRIM(dl.shop_name), ''), split_part(u.email, '@', 1)) AS requester_name,
                   COALESCE(
                     NULLIF(TRIM(pi.requested_phone_number), ''),
                     NULLIF(TRIM(u.phone_number), ''),
                     NULLIF(TRIM(dl.contact_number), '')
                   ) AS requester_contact_number,
                   m.name AS material_name, m.unit AS material_unit,
                   d.name AS district_name
            FROM product_inquiries pi
            JOIN users u ON u.id = pi.user_id
            LEFT JOIN organizations o ON o.id = u.organization_id
            LEFT JOIN dealers dl ON dl.user_id = u.id
            LEFT JOIN latest_inquiry_prices lip
              ON lip.material_id = pi.material_id AND lip.district_id = pi.district_id
            JOIN materials m ON m.id = pi.material_id
            JOIN districts d ON d.id = pi.district_id
            ORDER BY pi.created_at DESC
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
    except psycopg.Error as err:
        if err.sqlstate == "42P01":
            return {
                "items": [],
                "pagination": {"page": 1, "pageSize": 25, "total": 0},
            }
        raise


@router.patch("/prices/inquiries/{inquiry_id}/status")
async def update_product_inquiry_status(
    inquiry_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    iid = inquiry_id.strip()
    if not iid:
        raise PlatformError(400, "inquiryId is required")
    raw = body.model_dump()
    status = str(raw.get("status") or "").strip().lower()
    if status not in {"pending", "resolved"}:
        raise PlatformError(400, "status must be pending or resolved")
    admin_notes = (
        str(raw["adminNotes"]).strip() if raw.get("adminNotes") is not None else None
    )

    try:
        updated = await query_one(
            """
            UPDATE product_inquiries
            SET status = %s::varchar,
                admin_notes = COALESCE(%s, admin_notes),
                resolved_at = CASE WHEN %s::varchar = 'resolved' THEN now() ELSE NULL END,
                updated_at = now()
            WHERE id = %s
            RETURNING id, status, admin_notes, resolved_at, updated_at
            """,
            (status, admin_notes, status, iid),
        )
    except psycopg.Error as err:
        if err.sqlstate == "42P01":
            raise PlatformError(
                503, "Product inquiry schema is missing. Run database migrations."
            ) from err
        raise

    if not updated:
        raise PlatformError(404, "Product inquiry not found")

    await log_admin_action(
        admin,
        "admin.prices.inquiry.update",
        {
            "inquiryId": iid,
            "status": status,
            **({"adminNotes": admin_notes} if admin_notes else {}),
        },
    )
    return serialize_row(updated)
