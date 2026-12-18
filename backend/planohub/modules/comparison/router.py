"""FastAPI router for project bid comparison and head-architect awards."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.modules.builder.schemas import BuilderFlexibleBody
from planohub.modules.comparison import service

router = APIRouter(tags=["comparison"])


@router.get("/projects/{project_id}/comparison")
async def get_project_comparison(
    project_id: str, _user: dict[str, Any] = Depends(get_current_user)
):
    return await service.fetch_comparison(project_id)


@router.post("/projects/{project_id}/award")
async def award_project(
    project_id: str,
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(get_current_user),
):
    raw = body.model_dump()
    estimate_revision_id = raw.get("estimateRevisionId")
    if not estimate_revision_id:
        raise PlatformError(400, "estimateRevisionId is required")
    return await service.create_award(
        project_id, str(estimate_revision_id), user.get("userId")
    )
