"""Admin team CRUD and self-permissions endpoints."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from planohub.core.db import execute, query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.core.security import hash_password, require_super_admin
from planohub.modules.admin.rbac import (
    ALL_MODULE_KEYS,
    get_admin_user_id,
    log_admin_action,
    module_access_guard,
)
from planohub.modules.builder.schemas import BuilderFlexibleBody

router = APIRouter()


@router.get("/my-permissions")
async def get_my_permissions(
    user: dict[str, Any] = Depends(module_access_guard),
):
    admin_role = str(user.get("adminRole") or "super_admin")
    if admin_role == "super_admin":
        return {"adminRole": "super_admin", "modules": list(ALL_MODULE_KEYS)}

    rows = await query_all(
        "SELECT module_key FROM admin_module_permissions WHERE user_id = %s",
        (user.get("userId"),),
    )
    return {
        "adminRole": "admin_team",
        "modules": [r["module_key"] for r in rows],
    }


@router.get("/team")
async def list_admin_team(
    _user: dict[str, Any] = Depends(require_super_admin),
):
    rows = await query_all(
        """
        SELECT u.id, u.email, u.admin_role, u.is_active, u.created_at, u.last_login_at,
               COALESCE(
                 json_agg(amp.module_key ORDER BY amp.module_key)
                   FILTER (WHERE amp.module_key IS NOT NULL),
                 '[]'
               ) AS modules
        FROM users u
        LEFT JOIN admin_module_permissions amp ON amp.user_id = u.id
        WHERE u.role = 'admin'
        GROUP BY u.id
        ORDER BY u.admin_role ASC, u.created_at ASC
        """
    )
    return {"items": serialize_rows(rows)}


@router.post("/team", status_code=201)
async def create_admin_team_member(
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(require_super_admin),
):
    raw = body.model_dump()
    email = str(raw.get("email") or "").strip().lower()
    password = str(raw.get("password") or "").strip()
    modules = raw.get("modules") if isinstance(raw.get("modules"), list) else []

    if not email or not password:
        raise PlatformError(400, "email and password are required")
    if len(password) < 6:
        raise PlatformError(400, "Password must be at least 6 characters")

    invalid = [k for k in modules if k not in ALL_MODULE_KEYS]
    if invalid:
        raise PlatformError(400, f"Invalid module keys: {', '.join(invalid)}")

    granted_by = get_admin_user_id(user) or None
    pw_hash = hash_password(password)

    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id FROM users WHERE LOWER(TRIM(email)) = %s LIMIT 1",
                (email,),
            )
            if await cur.fetchone():
                raise PlatformError(409, "A user with this email already exists")

            await cur.execute(
                """
                INSERT INTO users (email, password_hash, role, admin_role, is_active)
                VALUES (%s, %s, 'admin', 'admin_team', true)
                RETURNING id, email, admin_role, is_active, created_at
                """,
                (email, pw_hash),
            )
            new_user = serialize_row(await cur.fetchone()) or {}

            if modules:
                await cur.executemany(
                    "INSERT INTO admin_module_permissions (user_id, module_key, granted_by) VALUES (%s, %s, %s)",
                    [(new_user["id"], mod, granted_by) for mod in modules],
                )

    await log_admin_action(
        user,
        "admin.team.create",
        {"newUserId": new_user["id"], "email": email, "modules": modules},
    )
    return JSONResponse(status_code=201, content={**new_user, "modules": modules})


@router.put("/team/{user_id}/permissions")
async def update_admin_team_permissions(
    user_id: str,
    body: BuilderFlexibleBody,
    user: dict[str, Any] = Depends(require_super_admin),
):
    raw = body.model_dump()
    modules = raw.get("modules") if isinstance(raw.get("modules"), list) else []
    invalid = [k for k in modules if k not in ALL_MODULE_KEYS]
    if invalid:
        raise PlatformError(400, f"Invalid module keys: {', '.join(invalid)}")

    granted_by = get_admin_user_id(user) or None
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, admin_role FROM users WHERE id = %s AND role = 'admin' LIMIT 1",
                (user_id,),
            )
            row = await cur.fetchone()
            if not row:
                raise PlatformError(404, "Admin team user not found")
            if row.get("admin_role") != "admin_team":
                raise PlatformError(
                    400, "Permissions can only be set on admin_team users"
                )

            await cur.execute(
                "DELETE FROM admin_module_permissions WHERE user_id = %s",
                (user_id,),
            )
            if modules:
                await cur.executemany(
                    "INSERT INTO admin_module_permissions (user_id, module_key, granted_by) VALUES (%s, %s, %s)",
                    [(user_id, mod, granted_by) for mod in modules],
                )

    await log_admin_action(
        user,
        "admin.team.permissions_update",
        {"targetUserId": user_id, "modules": modules},
    )
    return {"success": True, "userId": user_id, "modules": modules}


@router.delete("/team/{user_id}")
async def delete_admin_team_member(
    user_id: str, user: dict[str, Any] = Depends(require_super_admin)
):
    if user_id == get_admin_user_id(user):
        raise PlatformError(400, "You cannot remove yourself from the admin team")

    deleted = await query_one(
        """
        DELETE FROM users
        WHERE id = %s AND role = 'admin' AND admin_role = 'admin_team'
        RETURNING id, email
        """,
        (user_id,),
    )
    if not deleted:
        raise PlatformError(404, "Admin team user not found")

    await log_admin_action(
        user,
        "admin.team.delete",
        {"targetUserId": user_id, "email": deleted["email"]},
    )
    return {"success": True}
