"""Admin module permissions, super-admin guard, pagination, and audit helpers."""
from __future__ import annotations

import json
import re
from typing import Any

from fastapi import Depends, Query, Request

from planohub.core.config import get_frontend_base_url
from planohub.core.db import execute, query_one
from planohub.core.exceptions import PlatformError
from planohub.core.security import require_admin

ALL_MODULE_KEYS: tuple[str, ...] = (
    "overview",
    "users",
    "organizations",
    "projects",
    "boqs",
    "invites",
    "dealers",
    "estimation-projects",
    "estimates",
    "deviations",
    "rates-analysis",
    "prices",
    "audit",
)

UUID_V4_OR_V5_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    re.I,
)

MODULE_PATH_MAP: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"^/dashboard"), "overview"),
    (re.compile(r"^/users"), "users"),
    (re.compile(r"^/organizations"), "organizations"),
    (re.compile(r"^/projects"), "projects"),
    (re.compile(r"^/boqs"), "boqs"),
    (re.compile(r"^/invites"), "invites"),
    (re.compile(r"^/dealers"), "dealers"),
    (re.compile(r"^/estimation-projects"), "estimation-projects"),
    (re.compile(r"^/estimates"), "estimates"),
    (re.compile(r"^/deviation-alerts"), "deviations"),
    (re.compile(r"^/rates-analysis"), "rates-analysis"),
    (re.compile(r"^/prices"), "prices"),
    (re.compile(r"^/audit(?:-logs)?"), "audit"),
    (re.compile(r"^/scrapers"), "overview"),
)


async def module_access_guard(
    request: Request, user: dict[str, Any] = Depends(require_admin)
) -> dict[str, Any]:
    """Enforce super_admin bypass or per-module permissions for admin_team users."""
    admin_role = str(user.get("adminRole") or "super_admin")
    if admin_role == "super_admin":
        return user

    subpath = request.url.path
    if subpath.startswith("/api/admin"):
        subpath = subpath[len("/api/admin") :] or "/"

    if re.match(r"^/(team|my-permissions)(/|$)", subpath):
        return user

    matched_key: str | None = None
    for pattern, key in MODULE_PATH_MAP:
        if pattern.search(subpath):
            matched_key = key
            break

    if not matched_key:
        return user

    row = await query_one(
        """
        SELECT 1
        FROM admin_module_permissions
        WHERE user_id = %s AND module_key = %s
        LIMIT 1
        """,
        (user.get("userId"), matched_key),
    )
    if not row:
        raise PlatformError(403, "Access to this module is restricted")
    return user


def parse_pagination(
    page: int = Query(default=1, ge=1),
    pageSize: int = Query(default=20, ge=1, le=100),
) -> tuple[int, int, int]:
    """FastAPI dependency returning `(page, page_size, offset)`."""
    return page, pageSize, (page - 1) * pageSize


def get_admin_user_id(user: dict[str, Any]) -> str:
    return str(user.get("userId") or "")


async def log_admin_action(
    user: dict[str, Any], action: str, metadata: dict[str, Any]
) -> None:
    admin_uid = get_admin_user_id(user)
    if not admin_uid:
        return
    try:
        await execute(
            "INSERT INTO audit_logs (project_id, user_id, action, metadata) VALUES (NULL, %s, %s, %s::jsonb)",
            (admin_uid, action, json.dumps(metadata, default=str)),
        )
    except Exception as exc:
        print(f"Admin audit log failed ({action}): {exc}")


async def has_column(table_name: str, column_name: str) -> bool:
    row = await query_one(
        """
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = current_schema()
          AND table_name = %s
          AND column_name = %s
        LIMIT 1
        """,
        (table_name, column_name),
    )
    return row is not None


def build_invite_link(token: str) -> str:
    return f"{get_frontend_base_url().rstrip('/')}/accept-invite?token={token}"
