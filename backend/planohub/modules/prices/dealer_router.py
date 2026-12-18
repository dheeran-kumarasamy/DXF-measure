"""FastAPI router for /api/prices/dealers/* endpoints."""
from __future__ import annotations

from typing import Any

import psycopg
from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse

from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.modules.builder.schemas import BuilderFlexibleBody, to_float
from planohub.modules.prices import dealer_service

router = APIRouter(prefix="/dealers", tags=["dealers"])


def _require_user_id(user: dict[str, Any]) -> str:
    uid = user.get("userId")
    if not uid:
        raise PlatformError(401, "Unauthorized")
    return str(uid)


@router.post("/profile", status_code=201)
async def create_dealer_profile(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    raw = body.model_dump()
    shop_name = str(raw.get("shopName") or "").strip()
    email = str(raw.get("email") or "").strip()
    if not shop_name or not email:
        raise PlatformError(400, "shopName and email are required")

    prof = await dealer_service.create_dealer_profile(
        uid,
        shop_name,
        email,
        raw.get("location"),
        raw.get("contactNumber"),
        raw.get("city"),
        raw.get("state"),
        raw.get("organizationId"),
        raw.get("productCategoryId"),
    )
    return JSONResponse(status_code=201, content=prof)


@router.get("/profile")
async def get_dealer_profile(user: dict[str, Any] = Depends(get_current_user)):
    uid = _require_user_id(user)
    prof = await dealer_service.get_dealer_by_user_id(uid)
    if not prof:
        raise PlatformError(404, "Dealer profile not found")
    return prof


@router.put("/profile")
async def update_dealer_profile(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    dealer = await dealer_service.get_dealer_by_user_id(uid)
    if not dealer:
        raise PlatformError(404, "Dealer profile not found")

    raw = body.model_dump()
    if isinstance(raw.get("productCategoryIds"), list) and len(raw["productCategoryIds"]) == 0:
        raise PlatformError(400, "At least one product category is required")

    updates: dict[str, Any] = {}
    for key in (
        "shopName",
        "location",
        "contactNumber",
        "email",
        "city",
        "state",
        "productCategoryId",
        "productCategoryIds",
    ):
        if key in raw:
            updates[key] = raw[key]

    return await dealer_service.update_dealer_profile(dealer["id"], updates)


@router.get("/list")
async def list_approved_dealers():
    return await dealer_service.get_all_approved_dealers()


@router.get("/list/city/{city}")
async def get_dealers_by_city(city: str):
    if not city.strip():
        raise PlatformError(400, "City parameter is required")
    return await dealer_service.get_dealers_by_city(city)


@router.post("/prices/set", status_code=201)
async def set_price_for_material(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    dealer = await dealer_service.get_dealer_by_user_id(uid)
    if not dealer:
        raise PlatformError(
            404, "Dealer profile not found. Please complete your profile first."
        )

    raw = body.model_dump()
    material_id = str(raw.get("materialId") or "").strip()
    price = to_float(raw.get("price"), -1.0)
    unit_of_sale = str(raw.get("unitOfSale") or "").strip()
    if not material_id or price <= 0:
        raise PlatformError(400, "materialId and valid price are required")
    if not unit_of_sale:
        raise PlatformError(400, "unitOfSale (UOM) is required")

    min_qty = raw.get("minimumQuantity")
    try:
        res = await dealer_service.set_dealer_price(
            dealer["id"],
            material_id,
            price,
            int(to_float(min_qty)) if min_qty is not None else None,
            unit_of_sale,
            raw.get("notes"),
        )
    except psycopg.Error as err:
        if "materials" in str(err).lower():
            raise PlatformError(400, "Invalid material ID") from err
        raise
    return JSONResponse(status_code=201, content=res)


@router.get("/prices")
async def get_dealer_prices(
    onlyActive: str = Query(default="true"),
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _require_user_id(user)
    dealer = await dealer_service.get_dealer_by_user_id(uid)
    if not dealer:
        raise PlatformError(404, "Dealer profile not found")
    return await dealer_service.get_dealer_prices(
        dealer["id"], onlyActive != "false"
    )


@router.post("/prices/bulk")
async def bulk_set_prices(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    dealer = await dealer_service.get_dealer_by_user_id(uid)
    if not dealer:
        raise PlatformError(
            404, "Dealer profile not found. Please complete your profile first."
        )

    raw = body.model_dump()
    prices = raw.get("prices")
    if not isinstance(prices, list) or not prices:
        raise PlatformError(400, "prices array is required")

    results: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    for pdata in prices:
        if not isinstance(pdata, dict):
            continue
        material_id = pdata.get("materialId")
        price_val = to_float(pdata.get("price"), -1.0)
        unit_of_sale = str(pdata.get("unitOfSale") or "").strip()
        if not material_id or price_val <= 0:
            errors.append(
                {
                    "materialId": material_id,
                    "error": "Valid materialId and price are required",
                }
            )
            continue
        if not unit_of_sale:
            errors.append(
                {"materialId": material_id, "error": "unitOfSale (UOM) is required"}
            )
            continue
        min_qty = pdata.get("minimumQuantity")
        try:
            saved = await dealer_service.set_dealer_price(
                dealer["id"],
                str(material_id),
                price_val,
                int(to_float(min_qty)) if min_qty is not None else None,
                unit_of_sale,
                pdata.get("notes"),
            )
            results.append(saved)
        except Exception as exc:
            errors.append({**pdata, "error": str(exc)})

    payload: dict[str, Any] = {
        "success": len(results),
        "failed": len(errors),
        "results": results,
    }
    if errors:
        payload["errors"] = errors
    return payload


@router.get("/prices/material/{material_id}")
async def get_prices_for_material(
    material_id: str, city: str | None = Query(default=None)
):
    if not material_id:
        raise PlatformError(400, "materialId is required")
    return await dealer_service.get_dealer_prices_by_material(material_id, city)


@router.get("/prices/{price_id}/history")
async def get_price_history(
    price_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    dealer_price = await dealer_service.get_dealer_price(price_id)
    if not dealer_price:
        raise PlatformError(404, "Price entry not found")
    dealer = await dealer_service.get_dealer_by_user_id(uid)
    if not dealer or dealer["id"] != dealer_price["dealerId"]:
        raise PlatformError(403, "Unauthorized access")
    return await dealer_service.get_dealer_price_history(price_id)


@router.delete("/prices/{price_id}")
async def deactivate_price(
    price_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    dealer_price = await dealer_service.get_dealer_price(price_id)
    if not dealer_price:
        raise PlatformError(404, "Price entry not found")
    dealer = await dealer_service.get_dealer_by_user_id(uid)
    if not dealer or dealer["id"] != dealer_price["dealerId"]:
        raise PlatformError(403, "Unauthorized access")
    await dealer_service.deactivate_dealer_price(price_id)
    return {"message": "Price deactivated successfully"}


@router.post("/admin/approve")
async def approve_dealer_profile(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    dealer_id = str(body.model_dump().get("dealerId") or "").strip()
    if not dealer_id:
        raise PlatformError(400, "dealerId is required")
    return await dealer_service.approve_dealer_profile(dealer_id, uid)


@router.get("/{dealer_id}")
async def get_dealer_by_id(dealer_id: str):
    if not dealer_id:
        raise PlatformError(400, "dealerId is required")
    dealer = await dealer_service.get_dealer_by_id(dealer_id)
    if not dealer:
        raise PlatformError(404, "Dealer not found")
    return dealer
