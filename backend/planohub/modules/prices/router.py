"""FastAPI router for /api/prices/* endpoints."""
from __future__ import annotations

import math
import re
from typing import Any

import psycopg
from fastapi import APIRouter, Depends, Query, Response
from fastapi.responses import JSONResponse

from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.modules.builder.schemas import BuilderFlexibleBody, to_float
from planohub.modules.prices import service
from planohub.modules.prices.dealer_router import router as dealer_router

router = APIRouter(prefix="/api/prices", tags=["prices"])


def _require_user_id(user: dict[str, Any]) -> str:
    uid = user.get("userId")
    if not uid:
        raise PlatformError(401, "Unauthorized")
    return str(uid)


@router.get("/districts")
async def list_districts():
    try:
        return await service.get_all_districts()
    except psycopg.Error as err:
        if err.sqlstate == "42P01":
            raise PlatformError(
                503, "Price tracker schema is missing. Run database migrations."
            ) from err
        raise


@router.get("/categories")
async def list_categories():
    try:
        return await service.get_all_categories_with_materials()
    except psycopg.Error as err:
        if err.sqlstate == "42P01":
            raise PlatformError(
                503, "Price tracker schema is missing. Run database migrations."
            ) from err
        raise


@router.get("/district/{district_id}")
async def get_district_prices(
    district_id: str,
    category: str = Query(default="Cement"),
    hierarchy: str = Query(default="false"),
):
    return await service.get_district_category_prices(
        district_id, category, hierarchy=(hierarchy == "true")
    )


@router.get("/compare")
async def compare_prices(
    districts: str = Query(default=""), category: str = Query(default="Cement")
):
    dist_list = [d.strip() for d in districts.split(",") if d.strip()]
    return await service.compare_district_prices(dist_list, category)


@router.get("/history/{material_id}/{district_id}")
async def get_history(
    material_id: str, district_id: str, range: str | None = Query(default=None)
):
    return await service.get_price_history(material_id, district_id, range)


@router.get("/material/{material_id}/comparison")
async def get_material_prices_comparison(
    material_id: str, location: str | None = Query(default=None)
):
    if not material_id:
        raise PlatformError(400, "materialId is required")
    return await service.get_material_prices_with_dealers(
        material_id, (location or "").strip() or None
    )


@router.get("/bookmarks")
async def list_bookmarks(user: dict[str, Any] = Depends(get_current_user)):
    uid = _require_user_id(user)
    try:
        return await service.get_bookmarks(uid)
    except psycopg.Error as err:
        if err.sqlstate == "42P01":
            return []
        raise


@router.post("/bookmarks", status_code=201)
async def create_bookmark(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    district_id = body.model_dump().get("district_id")
    if not district_id:
        raise PlatformError(400, "district_id is required")
    created = await service.add_bookmark(uid, str(district_id))
    return JSONResponse(status_code=201, content=created)


@router.delete("/bookmarks/{bookmark_id}", status_code=204)
async def remove_bookmark(
    bookmark_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    deleted = await service.delete_bookmark(uid, bookmark_id)
    if not deleted:
        raise PlatformError(404, "Bookmark not found")
    return Response(status_code=204)


@router.get("/alerts")
async def list_alerts(user: dict[str, Any] = Depends(get_current_user)):
    uid = _require_user_id(user)
    try:
        return await service.get_alerts(uid)
    except psycopg.Error as err:
        if err.sqlstate == "42P01":
            return []
        raise


@router.post("/alerts", status_code=201)
async def create_price_alert(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    raw = body.model_dump()
    material_id = raw.get("material_id")
    district_id = raw.get("district_id")
    condition = raw.get("condition")
    threshold = raw.get("threshold")
    if not material_id or not district_id or not condition or threshold is None:
        raise PlatformError(
            400, "material_id, district_id, condition, threshold are required"
        )
    if condition not in {"above", "below"}:
        raise PlatformError(400, "condition must be above or below")
    created = await service.create_alert(
        uid,
        material_id=str(material_id),
        district_id=str(district_id),
        condition=condition,
        threshold=to_float(threshold),
    )
    return JSONResponse(status_code=201, content=created)


@router.put("/alerts/{alert_id}")
async def update_price_alert(
    alert_id: str,
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _require_user_id(user)
    raw = body.model_dump()
    condition = raw.get("condition")
    if condition is not None and condition not in {"above", "below"}:
        raise PlatformError(400, "condition must be above or below")
    threshold = to_float(raw["threshold"]) if raw.get("threshold") is not None else None
    is_active = raw.get("is_active") if isinstance(raw.get("is_active"), bool) else None
    updated = await service.update_alert(
        uid,
        alert_id,
        condition=condition,
        threshold=threshold,
        is_active=is_active,
    )
    if not updated:
        raise PlatformError(404, "Alert not found")
    return updated


@router.delete("/alerts/{alert_id}", status_code=204)
async def remove_price_alert(
    alert_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    deleted = await service.delete_alert(uid, alert_id)
    if not deleted:
        raise PlatformError(404, "Alert not found")
    return Response(status_code=204)


@router.get("/notifications")
async def list_notifications_under_prices(
    unread: str = Query(default="false"),
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _require_user_id(user)
    return await service.get_notifications(uid, unread == "true")


@router.post("/inquiries", status_code=201)
async def submit_product_inquiry(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    raw = body.model_dump()
    material_id = raw.get("material_id")
    district_id = raw.get("district_id")
    requested_quantity = raw.get("requested_quantity")
    trimmed_spec = str(raw.get("specification") or "").strip()
    requested_location = str(raw.get("requested_location") or "").strip()
    requested_phone = str(raw.get("requested_phone_number") or "").strip()

    if (
        not material_id
        or not district_id
        or requested_quantity is None
        or not trimmed_spec
        or not requested_location
        or not requested_phone
    ):
        raise PlatformError(
            400,
            "material_id, district_id, requested_quantity, specification, requested_location, requested_phone_number are required",
        )

    qty = to_float(requested_quantity, float("nan"))
    if not math.isfinite(qty) or qty <= 0:
        raise PlatformError(
            400,
            "0 should not be given in quantity or specification. requested_quantity must be greater than 0",
        )
    if re.match(r"^0+(\.0+)?$", trimmed_spec):
        raise PlatformError(400, "0 should not be given in quantity or specification")

    quoted_raw = raw.get("quoted_price")
    quoted_val = to_float(quoted_raw, float("nan")) if quoted_raw is not None else float("nan")
    created = await service.create_product_inquiry(
        uid,
        {
            "material_id": str(material_id),
            "district_id": str(district_id),
            "requested_quantity": qty,
            "specification": trimmed_spec,
            "requested_location": requested_location,
            "requested_phone_number": requested_phone,
            "quoted_price": quoted_val if math.isfinite(quoted_val) else None,
        },
    )
    return JSONResponse(status_code=201, content=created)


router.include_router(dealer_router)
