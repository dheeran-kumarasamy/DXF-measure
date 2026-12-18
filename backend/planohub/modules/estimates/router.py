"""FastAPI router for estimate drafts, submissions, reviews, and team approvals."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query

from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.modules.builder.schemas import BuilderFlexibleBody, to_float
from planohub.modules.estimates import service

router = APIRouter(tags=["estimates"])


def _extract_user_id(user: dict[str, Any]) -> str | None:
    uid = user.get("userId") or user.get("id") or user.get("sub")
    return str(uid) if uid else None


@router.post("/projects/{project_id}/estimates")
async def create_estimate_draft(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    return await service.create_draft(project_id, user.get("organizationId"))


@router.post("/estimates/{estimate_id}/submit")
async def submit_estimate_revision(
    estimate_id: str,
    body: BuilderFlexibleBody | None = None,
    user: dict[str, Any] = Depends(get_current_user),
):
    raw = body.model_dump() if body else {}
    return await service.submit_revision(
        estimate_id,
        _extract_user_id(user),
        to_float(raw.get("marginPercent"), 0.0),
        raw.get("notes"),
    )


@router.get("/projects/{project_id}/my-estimate")
async def get_my_estimate(
    project_id: str, user: dict[str, Any] = Depends(get_current_user)
):
    return await service.get_builder_estimate(project_id, user.get("organizationId"))


@router.get("/projects/{project_id}/estimates")
async def get_project_estimates(
    project_id: str,
    boqVersion: str | None = Query(default=None),
    _user: dict[str, Any] = Depends(get_current_user),
):
    version_filter: int | None = None
    if boqVersion and boqVersion.strip():
        try:
            version_filter = int(boqVersion.strip())
        except ValueError:
            version_filter = None
    return await service.get_all_project_estimates(project_id, version_filter)


@router.post("/projects/{project_id}/estimates/{estimate_id}/review")
async def post_estimate_review(
    project_id: str,
    estimate_id: str,
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _extract_user_id(user)
    if not uid:
        raise PlatformError(401, "Unauthorized")
    raw = body.model_dump()
    status = str(raw.get("status") or "commented")
    if status not in {"commented", "changes_requested", "approved"}:
        raise PlatformError(400, "Invalid review status")
    comment = str(raw.get("comment") or "")
    revision_id = str(raw["revisionId"]) if raw.get("revisionId") else None
    return await service.add_review_comment(
        project_id, estimate_id, uid, status, comment, revision_id
    )


@router.get("/projects/{project_id}/estimates/{estimate_id}/history")
async def get_estimate_history(
    project_id: str,
    estimate_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
):
    return await service.get_estimate_history(project_id, estimate_id)


@router.get("/architect/team-approvals")
async def get_team_approval_log(
    projectId: str | None = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = _extract_user_id(user)
    if not uid:
        raise PlatformError(401, "Unauthorized")
    return await service.get_team_approval_log(uid, projectId)
