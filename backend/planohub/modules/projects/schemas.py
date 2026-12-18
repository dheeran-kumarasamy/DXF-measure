"""Pydantic schemas for projects endpoints."""
from __future__ import annotations

from typing import Any

from pydantic import BaseModel


class CreateProjectRequest(BaseModel):
    name: str | None = None
    blockName: str | None = None
    description: str | None = None
    siteAddress: str | None = None
    latitude: Any = None
    longitude: Any = None
    startDate: str | None = None
    durationMonths: Any = None
    buildingType: str | None = None
    floorsAboveGround: Any = None
    floorsBelowGround: Any = None
    currencyCode: str | None = "INR"
    clientOrgId: str | None = None


class InviteTeamMemberRequest(BaseModel):
    email: str | None = None
