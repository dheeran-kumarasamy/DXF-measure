"""FastAPI router for /api/base-pricing/* endpoints."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, File, Form, UploadFile
from pydantic import BaseModel

from planohub.core.config import get_upload_root
from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.core.uploads import read_upload_with_limit, save_bytes_unique
from planohub.modules.base_pricing import service

router = APIRouter(
    prefix="/api/base-pricing",
    tags=["base-pricing"],
    dependencies=[Depends(get_current_user)],
)


class BulkLookupRequest(BaseModel):
    items: list[dict[str, Any]] | None = None


@router.get("/template")
async def get_base_pricing_template():
    return service.get_base_pricing_starter_template()


@router.get("/stage-factors")
async def get_pwd_stage_factors():
    return service.get_pwd_stage_factor_template()


@router.post("/parse")
async def parse_base_pricing(file: UploadFile | None = File(default=None)):
    if not file:
        raise PlatformError(400, "No file uploaded")
    raw = await read_upload_with_limit(file, 25 * 1024 * 1024)
    saved = save_bytes_unique(
        get_upload_root() / "base-pricing", "base-pricing", file.filename or "pricing.xlsx", raw
    )
    return service.parse_base_pricing_file(saved)


@router.post("/upload")
async def upload_base_pricing_file(
    file: UploadFile | None = File(default=None),
    columnMapping: str = Form(default="{}"),
    user: dict[str, Any] = Depends(get_current_user),
):
    if not file:
        raise PlatformError(400, "No file uploaded")
    org_id = user.get("organizationId")
    if not org_id:
        raise PlatformError(401, "Organization not found")
    try:
        mapping = json.loads(columnMapping) if isinstance(columnMapping, str) else columnMapping
    except Exception as exc:
        raise PlatformError(400, "Invalid column mapping") from exc

    raw = await read_upload_with_limit(file, 25 * 1024 * 1024)
    saved = save_bytes_unique(
        get_upload_root() / "base-pricing", "base-pricing", file.filename or "pricing.xlsx", raw
    )
    return await service.upload_base_pricing(saved, str(org_id), mapping or {})


@router.post("/bulk-lookup")
async def bulk_lookup_prices(body: BulkLookupRequest):
    if not isinstance(body.items, list):
        raise PlatformError(400, "Items must be an array")
    return service.bulk_lookup_prices_service(body.items)
