"""FastAPI router for /api/builder/* endpoints."""
from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Query, UploadFile

from planohub.core.config import get_upload_root
from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.core.uploads import read_upload_with_limit, save_bytes_unique
from planohub.modules.builder import bidding, optimizer, profile
from planohub.modules.builder.schemas import (
    BuilderFlexibleBody,
    normalize_indian_phone,
    to_float,
)

MAX_PORTFOLIO_PHOTOS = 10
MAX_PHOTO_BYTES = 5 * 1024 * 1024

router = APIRouter(prefix="/api/builder", tags=["builder"])


def _require_user_id(user: dict[str, Any]) -> str:
    uid = user.get("userId")
    if not uid:
        raise PlatformError(401, "Unauthorized")
    return str(uid)


async def _require_builder_org(
    user: dict[str, Any], project_id: str | None = None
) -> tuple[str, str]:
    uid = _require_user_id(user)
    org_id = user.get("organizationId") or await bidding.resolve_builder_organization_id(
        uid, project_id
    )
    if not org_id:
        raise PlatformError(401, "Unauthorized")
    return uid, str(org_id)


def _parse_optional_version(raw: Any) -> int | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    try:
        val = int(s)
        return val if val > 0 else None
    except ValueError:
        return None


@router.get("/profile")
async def get_my_builder_profile(user: dict[str, Any] = Depends(get_current_user)):
    uid = _require_user_id(user)
    prof = await profile.get_builder_profile(uid)
    return prof if prof else {"profileComplete": False}


@router.put("/profile")
async def update_my_builder_profile(
    body: BuilderFlexibleBody, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    raw = body.model_dump()

    normalized_phone = normalize_indian_phone(str(raw.get("contactPhone") or ""))
    if normalized_phone and not re.match(r"^\+91\s\d{10}$", normalized_phone):
        raise PlatformError(
            400,
            "Contact phone must be a valid Indian number in format +91 8765434556",
        )

    payload: dict[str, Any] = {}
    for key in (
        "companyName",
        "serviceLocations",
        "specialties",
        "pastProjects",
        "portfolioLinks",
        "isVisibleToArchitects",
    ):
        if key in raw:
            payload[key] = raw[key]
    if "contactPhone" in raw:
        payload["contactPhone"] = normalized_phone or None
    if isinstance(raw.get("portfolioPhotos"), list):
        payload["portfolioPhotos"] = [
            str(x or "").strip() for x in raw["portfolioPhotos"] if str(x or "").strip()
        ]
    if "teamSize" in raw and raw["teamSize"] is not None:
        payload["teamSize"] = int(to_float(raw["teamSize"]))
    elif "teamSize" in raw:
        payload["teamSize"] = None
    if "minProjectBudget" in raw and raw["minProjectBudget"] is not None:
        payload["minProjectBudget"] = to_float(raw["minProjectBudget"])
    elif "minProjectBudget" in raw:
        payload["minProjectBudget"] = None

    return await profile.upsert_builder_profile(uid, payload)


@router.post("/profile/photos")
async def upload_my_builder_portfolio_photos(
    photos: list[UploadFile] = File(default=[]),
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _require_user_id(user)
    if not photos:
        raise PlatformError(400, "No photos uploaded")
    if len(photos) > MAX_PORTFOLIO_PHOTOS:
        raise PlatformError(400, "You can upload at most 10 photos")

    file_blobs: list[tuple[str, bytes]] = []
    for photo in photos:
        ctype = str(photo.content_type or "")
        if not ctype.startswith("image/"):
            raise PlatformError(400, "Only image files are allowed")
        blob = await read_upload_with_limit(
            photo,
            MAX_PHOTO_BYTES,
            too_large_message="Each photo must be 5MB or smaller",
        )
        file_blobs.append((photo.filename or "photo.png", blob))

    existing = await profile.get_builder_profile(uid)
    existing_photos = (
        list(existing.get("portfolioPhotos") or []) if existing else []
    )
    if len(existing_photos) + len(file_blobs) > MAX_PORTFOLIO_PHOTOS:
        raise PlatformError(400, "Portfolio can contain at most 10 photos")

    target_dir = get_upload_root() / "builder-portfolio"
    saved_paths: list[Path] = []
    try:
        for orig_name, blob in file_blobs:
            saved = save_bytes_unique(target_dir, "portfolio", orig_name, blob)
            saved_paths.append(saved)
        new_rel = [f"builder-portfolio/{p.name}" for p in saved_paths]
        updated = await profile.upsert_builder_profile(
            uid, {"portfolioPhotos": [*existing_photos, *new_rel]}
        )
        return {
            "message": "Portfolio photos uploaded",
            "portfolioPhotos": (updated or {}).get("portfolioPhotos") or [],
        }
    except Exception:
        for p in saved_paths:
            p.unlink(missing_ok=True)
        raise


@router.get("/directory")
async def list_builders_for_architect(user: dict[str, Any] = Depends(get_current_user)):
    org_id = user.get("organizationId")
    if not org_id:
        raise PlatformError(400, "No organization associated with this account")
    return await profile.list_builder_profiles_for_org(str(org_id))


@router.get("/projects/{project_id}/rating")
async def get_project_awarded_builder_rating(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    uid = _require_user_id(user)
    org_id = user.get("organizationId")
    if not org_id:
        raise PlatformError(400, "No organization associated with this account")
    return await profile.get_project_builder_rating(project_id, uid, str(org_id))


@router.post("/projects/{project_id}/rating")
@router.put("/projects/{project_id}/rating")
async def submit_project_awarded_builder_rating(
    project_id: str,
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _require_user_id(user)
    org_id = user.get("organizationId")
    if not org_id:
        raise PlatformError(400, "No organization associated with this account")
    return await profile.upsert_project_builder_rating(
        project_id, uid, str(org_id), body.model_dump()
    )


@router.get("/available-projects")
async def get_available_projects(user: dict[str, Any] = Depends(get_current_user)):
    uid = _require_user_id(user)
    return await bidding.get_available_projects(uid)


@router.get("/projects/{project_id}/boq-items")
async def get_project_boq_items(
    project_id: str,
    version: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _require_user_id(user)
    return await bidding.get_project_boq_items(
        project_id, uid, _parse_optional_version(version)
    )


@router.get("/projects/{project_id}/boq-specification")
async def get_project_boq_specification_context(
    project_id: str,
    version: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    uid, org_id = await _require_builder_org(user, project_id)
    return await bidding.get_project_boq_specification_context(
        project_id, uid, org_id, _parse_optional_version(version)
    )


@router.post("/projects/{project_id}/boq-specification/confirm")
async def confirm_project_boq_specification(
    project_id: str,
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(get_current_user),
):
    uid, org_id = await _require_builder_org(user, project_id)
    raw = body.model_dump()
    raw_ver = raw.get("boqVersionNumber")
    version_num = None
    if raw_ver is not None and str(raw_ver).strip() != "":
        version_num = _parse_optional_version(raw_ver)

    context = await bidding.confirm_project_boq_specification(
        project_id,
        uid,
        org_id,
        {
            "confirmationMessage": str(raw.get("confirmationMessage") or ""),
            "comments": str(raw.get("comments") or ""),
            "hasSubstitutes": bool(raw.get("hasSubstitutes")),
            "substituteDetails": str(raw.get("substituteDetails") or ""),
            "boqVersionNumber": version_num,
        },
    )
    return {
        "message": "BOQ specification confirmation saved",
        "context": context,
    }


@router.post("/projects/{project_id}/in-progress")
async def mark_project_in_progress(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    uid, org_id = await _require_builder_org(user, project_id)
    return await bidding.mark_estimate_in_progress(project_id, uid, org_id)


@router.get("/base-pricing")
async def get_builder_base_pricing(user: dict[str, Any] = Depends(get_current_user)):
    _, org_id = await _require_builder_org(user)
    return await bidding.get_builder_base_pricing(org_id)


@router.post("/projects/{project_id}/estimate")
async def create_or_update_estimate(
    project_id: str,
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(get_current_user),
):
    uid, org_id = await _require_builder_org(user, project_id)
    raw = body.model_dump()
    raw_ver = raw.get("boqVersionNumber")
    parsed_version: int | None = None
    if raw_ver is not None and str(raw_ver).strip() != "":
        try:
            ver_int = int(str(raw_ver))
        except ValueError as exc:
            raise PlatformError(400, "boqVersionNumber must be a positive integer") from exc
        if ver_int <= 0:
            raise PlatformError(400, "boqVersionNumber must be a positive integer")
        parsed_version = ver_int

    priced_items = raw.get("pricedItems") if isinstance(raw.get("pricedItems"), list) else []
    return await bidding.create_or_update_estimate(
        project_id,
        uid,
        org_id,
        priced_items,
        raw.get("marginConfig"),
        raw.get("notes"),
        raw.get("basicMaterialCost"),
        parsed_version,
    )


@router.post("/projects/{project_id}/optimize-target")
async def optimize_estimate_target(
    project_id: str,
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _require_user_id(user)
    raw = body.model_dump()
    target_total = to_float(raw.get("targetTotal"), float("nan"))
    if not math.isfinite(target_total) or target_total <= 0:
        raise PlatformError(
            400, "targetTotal must be a positive number", code="INVALID_OPTIMIZER_INPUT"
        )

    priced_items = raw.get("pricedItems")
    if not isinstance(priced_items, list) or not priced_items:
        raise PlatformError(
            400, "pricedItems are required", code="INVALID_OPTIMIZER_INPUT"
        )

    guardrails = raw.get("selectedGuardrails")
    return await optimizer.suggest_target_optimizations(
        project_id,
        uid,
        target_total,
        priced_items,
        raw.get("marginConfig"),
        raw.get("hardFail") if isinstance(raw.get("hardFail"), bool) else None,
        guardrails if isinstance(guardrails, list) else [],
        raw.get("projectContext"),
    )


@router.get("/submitted-estimates")
async def get_submitted_estimates(user: dict[str, Any] = Depends(get_current_user)):
    _, org_id = await _require_builder_org(user)
    return await bidding.get_submitted_estimates(org_id)


@router.get("/submitted-estimates/{estimate_id}/history")
async def get_submitted_estimate_history(
    estimate_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    _, org_id = await _require_builder_org(user)
    return await bidding.get_builder_estimate_history(org_id, estimate_id)
