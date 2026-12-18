"""FastAPI router for /projects and /api/projects endpoints."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends

from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.modules.projects import service
from planohub.modules.projects.schemas import (
    CreateProjectRequest,
    InviteTeamMemberRequest,
)

ALLOWED_BUILDING_TYPES = {"Residential", "Commercial", "Industrial", "Multistory"}


def _build_project_router(prefix: str) -> APIRouter:
    r = APIRouter(
        prefix=prefix, tags=["projects"], dependencies=[Depends(get_current_user)]
    )

    @r.get("")
    @r.get("/")
    async def list_projects(user: dict[str, Any] = Depends(get_current_user)):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        return await service.get_projects(str(uid) if uid else None)

    @r.post("")
    @r.post("/")
    async def create_project(
        body: CreateProjectRequest, user: dict[str, Any] = Depends(get_current_user)
    ):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        if not uid:
            raise PlatformError(401, "Unauthorized")

        block_name = str(body.blockName or "").strip()
        currency = str(body.currencyCode or "INR").strip().upper()

        if (
            not body.name
            or not block_name
            or not body.siteAddress
            or not body.startDate
            or not body.durationMonths
            or not body.buildingType
            or body.latitude is None
            or body.longitude is None
        ):
            raise PlatformError(400, "Missing required project fields")

        if currency not in {"INR", "USD"}:
            raise PlatformError(400, "Invalid currency code")
        if str(body.buildingType) not in ALLOWED_BUILDING_TYPES:
            raise PlatformError(400, "Invalid building type")

        try:
            f_above = int(body.floorsAboveGround)
            if float(body.floorsAboveGround) != f_above:
                raise ValueError
        except (TypeError, ValueError) as exc:
            raise PlatformError(
                400, "Floors above natural ground level must be at least 1"
            ) from exc
        if f_above < 1:
            raise PlatformError(
                400, "Floors above natural ground level must be at least 1"
            )

        try:
            f_below = int(body.floorsBelowGround)
            if float(body.floorsBelowGround) != f_below:
                raise ValueError
        except (TypeError, ValueError) as exc:
            raise PlatformError(
                400, "Floors below natural ground level must be 0 or more"
            ) from exc
        if f_below < 0:
            raise PlatformError(
                400, "Floors below natural ground level must be 0 or more"
            )

        try:
            lat = float(body.latitude)
            lng = float(body.longitude)
        except (TypeError, ValueError) as exc:
            raise PlatformError(400, "Valid latitude and longitude are required") from exc

        return await service.create_project_with_revision(
            {
                "name": body.name,
                "blockName": block_name,
                "description": body.description,
                "siteAddress": body.siteAddress,
                "latitude": lat,
                "longitude": lng,
                "startDate": body.startDate,
                "durationMonths": body.durationMonths,
                "buildingType": body.buildingType,
                "floorsAboveGround": f_above,
                "floorsBelowGround": f_below,
                "currencyCode": currency,
                "userId": str(uid),
            }
        )

    @r.get("/{project_id}")
    async def get_project(
        project_id: str, user: dict[str, Any] = Depends(get_current_user)
    ):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        if not uid:
            raise PlatformError(401, "Unauthorized")
        return await service.get_project_by_id(project_id, str(uid))

    @r.get("/{project_id}/team-members")
    async def get_team_members(
        project_id: str, user: dict[str, Any] = Depends(get_current_user)
    ):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        if not uid:
            raise PlatformError(401, "Unauthorized")
        return await service.get_project_team_members(project_id, str(uid))

    @r.post("/{project_id}/invite-team-member")
    async def invite_team_member(
        project_id: str,
        body: InviteTeamMemberRequest,
        user: dict[str, Any] = Depends(get_current_user),
    ):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        if not uid:
            raise PlatformError(401, "Unauthorized")
        email = str(body.email or "").strip()
        if not email:
            raise PlatformError(400, "Email is required")
        return await service.invite_team_member_to_project(project_id, str(uid), email)

    return r


projects_router = _build_project_router("/projects")
api_projects_router = _build_project_router("/api/projects")
