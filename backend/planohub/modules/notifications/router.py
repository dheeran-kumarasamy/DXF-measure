"""FastAPI router for /api/notifications endpoint."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query

from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.modules.prices import service as prices_service

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


@router.get("")
@router.get("/")
async def list_notifications(
    unread: str = Query(default="false"),
    user: dict[str, Any] = Depends(get_current_user),
):
    uid = user.get("userId")
    if not uid:
        raise PlatformError(401, "Unauthorized")
    return await prices_service.get_notifications(str(uid), unread == "true")
