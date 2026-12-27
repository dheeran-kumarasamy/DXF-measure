"""Admin users and organizations management endpoints."""
from __future__ import annotations

import secrets
from typing import Any

import psycopg
from fastapi import APIRouter, Depends, Query

from planohub.core.db import query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.core.security import hash_password
from planohub.modules.admin.rbac import (
    has_column,
    log_admin_action,
    module_access_guard,
    parse_pagination,
)
from planohub.modules.builder.schemas import BuilderFlexibleBody

router = APIRouter()


@router.get("/users")
async def list_users(
    role: str = Query(default=""),
    search: str = Query(default=""),
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _user: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    role_clean = role.strip().lower()
    search_clean = search.strip().lower()

    where: list[str] = []
    params: list[Any] = []
    if role_clean:
        where.append("LOWER(u.role) = %s")
        params.append(role_clean)
    if search_clean:
        where.append("LOWER(u.email) LIKE %s")
        params.append(f"%{search_clean}%")
    where_sql = f"WHERE {' AND '.join(where)}" if where else ""

    has_dxf_col = await has_column("users", "dxf_takeoff_enabled")
    dxf_select = (
        "COALESCE(u.dxf_takeoff_enabled, false) AS dxf_takeoff_enabled"
        if has_dxf_col
        else "false AS dxf_takeoff_enabled"
    )
    total_row = await query_one(
        f"SELECT COUNT(*)::int AS count FROM users u {where_sql}", params
    )
    rows = await query_all(
        f"""
        SELECT u.id, u.email, u.role, u.org_role, u.organization_id, u.created_at,
               u.last_login_at, COALESCE(u.is_active, true) AS is_active,
               {dxf_select},
               o.name AS organization_name
        FROM users u
        LEFT JOIN organizations o ON o.id = u.organization_id
        {where_sql}
        ORDER BY u.created_at DESC
        LIMIT %s OFFSET %s
        """,
        [*params, page_size, offset],
    )
    return {
        "items": serialize_rows(rows),
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "total": int((total_row or {}).get("count") or 0),
        },
    }


@router.get("/users/{user_id}")
async def get_user_detail(
    user_id: str, _admin: dict[str, Any] = Depends(module_access_guard)
):
    has_dxf_col = await has_column("users", "dxf_takeoff_enabled")
    dxf_select = (
        "COALESCE(u.dxf_takeoff_enabled, false) AS dxf_takeoff_enabled"
        if has_dxf_col
        else "false AS dxf_takeoff_enabled"
    )
    user_row = await query_one(
        f"""
        SELECT u.id, u.email, u.role, u.org_role, u.organization_id, u.created_at,
               u.last_login_at, COALESCE(u.is_active, true) AS is_active,
               {dxf_select},
               o.name AS organization_name
        FROM users u
        LEFT JOIN organizations o ON o.id = u.organization_id
        WHERE u.id = %s
        LIMIT 1
        """,
        (user_id,),
    )
    if not user_row:
        raise PlatformError(404, "User not found")

    projects = await query_all(
        """
        SELECT id, name, description, created_at
        FROM projects
        WHERE architect_id = %s OR client_id = %s
        ORDER BY created_at DESC
        LIMIT 50
        """,
        (user_id, user_id),
    )
    invites = await query_all(
        """
        SELECT id, email, role, project_id, organization_id, created_at, expires_at, accepted_at
        FROM user_invites
        WHERE user_id = %s OR LOWER(TRIM(email)) = (
          SELECT LOWER(TRIM(email)) FROM users WHERE id = %s
        )
        ORDER BY created_at DESC
        LIMIT 50
        """,
        (user_id, user_id),
    )
    dealer_profile = await query_one(
        "SELECT * FROM dealers WHERE user_id = %s LIMIT 1", (user_id,)
    )
    return {
        "user": serialize_row(user_row),
        "projects": serialize_rows(projects),
        "invites": serialize_rows(invites),
        "dealerProfile": serialize_row(dealer_profile),
    }


@router.patch("/users/{user_id}")
async def update_user(
    user_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    raw = body.model_dump()
    updates: list[str] = []
    params: list[Any] = []

    if "role" in raw and raw["role"] is not None:
        norm_role = str(raw["role"]).strip().lower()
        if norm_role not in {"architect", "builder", "client", "dealer", "admin"}:
            raise PlatformError(400, "Invalid role")
        updates.append("role = %s")
        params.append(norm_role)

    if "orgRole" in raw:
        norm_org = str(raw["orgRole"] or "").strip().lower()
        if norm_org and norm_org not in {"head", "member"}:
            raise PlatformError(400, "Invalid orgRole")
        updates.append("org_role = %s")
        params.append(norm_org or None)

    if "organizationId" in raw:
        updates.append("organization_id = %s")
        params.append(raw["organizationId"] or None)

    if "isActive" in raw and raw["isActive"] is not None:
        updates.append("is_active = %s")
        params.append(bool(raw["isActive"]))

    has_dxf_col = await has_column("users", "dxf_takeoff_enabled")
    if "dxfTakeoffEnabled" in raw and raw["dxfTakeoffEnabled"] is not None:
        if not has_dxf_col:
            raise PlatformError(
                503,
                "Database migration 038_add_builder_dxf_access.sql has not been applied yet.",
            )
        updates.append("dxf_takeoff_enabled = %s")
        params.append(bool(raw["dxfTakeoffEnabled"]))

    if not updates:
        raise PlatformError(400, "No fields provided")

    dxf_ret = (
        "COALESCE(dxf_takeoff_enabled, false) AS dxf_takeoff_enabled"
        if has_dxf_col
        else "false AS dxf_takeoff_enabled"
    )
    params.append(user_id)
    updated = await query_one(
        f"""
        UPDATE users
        SET {', '.join(updates)}
        WHERE id = %s
        RETURNING id, email, role, org_role, organization_id,
                  COALESCE(is_active, true) AS is_active, {dxf_ret}
        """,
        params,
    )
    if not updated:
        raise PlatformError(404, "User not found")

    await log_admin_action(
        admin,
        "admin.users.update",
        {"targetUserId": user_id, "updatedFields": list(raw.keys())},
    )
    return serialize_row(updated)


@router.delete("/users/{user_id}")
async def delete_user(
    user_id: str,
    mode: str = Query(default="soft"),
    admin: dict[str, Any] = Depends(module_access_guard),
):
    mode_norm = mode.strip().lower()
    if mode_norm not in {"soft", "hard"}:
        raise PlatformError(400, "Invalid delete mode. Use 'soft' or 'hard'.")

    existing = await query_one("SELECT id FROM users WHERE id = %s", (user_id,))
    if not existing:
        raise PlatformError(404, "User not found")

    try:
        async with transaction() as conn:
            if mode_norm == "hard":
                await conn.execute("DELETE FROM users WHERE id = %s", (user_id,))
            else:
                await conn.execute(
                    "UPDATE users SET is_active = false WHERE id = %s", (user_id,)
                )
    except psycopg.Error as err:
        if err.sqlstate == "23503" and mode_norm == "hard":
            raise PlatformError(
                409,
                "Cannot hard delete this user because related records still exist. Use soft delete or remove related data first.",
            ) from err
        raise

    await log_admin_action(
        admin, "admin.users.delete", {"targetUserId": user_id, "mode": mode_norm}
    )
    return {"success": True, "mode": mode_norm}


@router.post("/users/{user_id}/reset-password")
async def reset_user_password(
    user_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    temp_password = secrets.token_urlsafe(6)
    pw_hash = hash_password(temp_password)
    updated = await query_one(
        "UPDATE users SET password_hash = %s WHERE id = %s RETURNING id, email",
        (pw_hash, user_id),
    )
    if not updated:
        raise PlatformError(404, "User not found")

    await log_admin_action(
        admin, "admin.users.reset_password", {"targetUserId": user_id}
    )
    return {
        "success": True,
        "user": serialize_row(updated),
        "tempPassword": temp_password,
    }


@router.get("/organizations")
async def list_organizations(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    has_arch_org = await has_column("projects", "architect_org_id")
    has_client_org = await has_column("projects", "client_org_id")
    has_arch_id = await has_column("projects", "architect_id")

    project_count_sql = "0::int AS project_count"
    if has_arch_org or has_client_org:
        conds = []
        if has_arch_org:
            conds.append("p.architect_org_id = o.id")
        if has_client_org:
            conds.append("p.client_org_id = o.id")
        project_count_sql = f"(SELECT COUNT(*)::int FROM projects p WHERE {' OR '.join(conds)}) AS project_count"
    elif has_arch_id:
        project_count_sql = (
            "(SELECT COUNT(*)::int FROM projects p JOIN users owner ON owner.id = p.architect_id "
            "WHERE owner.organization_id = o.id) AS project_count"
        )

    total_row = await query_one("SELECT COUNT(*)::int AS count FROM organizations")
    rows = await query_all(
        f"""
        SELECT o.id, o.name, o.type, o.created_at,
               (SELECT COUNT(*)::int FROM users u WHERE u.organization_id = o.id) AS member_count,
               {project_count_sql}
        FROM organizations o
        ORDER BY o.created_at DESC
        LIMIT %s OFFSET %s
        """,
        (page_size, offset),
    )
    return {
        "items": serialize_rows(rows),
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "total": int((total_row or {}).get("count") or 0),
        },
    }


@router.patch("/organizations/{organization_id}")
async def update_organization(
    organization_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    raw = body.model_dump()
    updates: list[str] = []
    params: list[Any] = []

    if "name" in raw:
        norm_name = str(raw["name"] or "").strip()
        if not norm_name:
            raise PlatformError(400, "Organization name is required")
        updates.append("name = %s")
        params.append(norm_name)

    if "type" in raw:
        norm_type = str(raw["type"] or "").strip().lower()
        if norm_type not in {"architect", "builder", "client"}:
            raise PlatformError(400, "Invalid organization type")
        updates.append("type = %s")
        params.append(norm_type)

    if not updates:
        raise PlatformError(400, "No fields provided")

    params.append(organization_id)
    updated = await query_one(
        f"UPDATE organizations SET {', '.join(updates)} WHERE id = %s RETURNING id, name, type, created_at",
        params,
    )
    if not updated:
        raise PlatformError(404, "Organization not found")

    await log_admin_action(
        admin,
        "admin.organizations.update",
        {"organizationId": organization_id, "updatedFields": list(raw.keys())},
    )
    return serialize_row(updated)


@router.delete("/organizations/{organization_id}")
async def delete_organization(
    organization_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT
                  (SELECT COUNT(*)::int FROM users WHERE organization_id = %s) AS user_count,
                  (SELECT COUNT(*)::int FROM projects WHERE architect_org_id = %s OR client_org_id = %s) AS project_count,
                  (SELECT COUNT(*)::int FROM user_invites WHERE organization_id = %s) AS invite_count,
                  (SELECT COUNT(*)::int FROM dealers WHERE organization_id = %s) AS dealer_count,
                  (SELECT COUNT(*)::int FROM estimates WHERE builder_org_id = %s) AS estimate_count,
                  (SELECT COUNT(*)::int FROM base_pricing WHERE builder_org_id = %s) AS base_pricing_count,
                  (SELECT COUNT(*)::int FROM builder_invitations WHERE builder_org_id = %s) AS builder_invitation_count
                """,
                (organization_id,) * 8,
            )
            impact = serialize_row(await cur.fetchone()) or {}

            await cur.execute(
                "UPDATE users SET organization_id = NULL, org_role = NULL WHERE organization_id = %s",
                (organization_id,),
            )
            for sql in (
                "UPDATE projects SET architect_org_id = NULL WHERE architect_org_id = %s",
                "UPDATE projects SET client_org_id = NULL WHERE client_org_id = %s",
                "UPDATE user_invites SET organization_id = NULL WHERE organization_id = %s",
                "UPDATE dealers SET organization_id = NULL WHERE organization_id = %s",
                "UPDATE estimates SET builder_org_id = NULL WHERE builder_org_id = %s",
                "UPDATE base_pricing SET builder_org_id = NULL WHERE builder_org_id = %s",
                "UPDATE builder_invitations SET builder_org_id = NULL WHERE builder_org_id = %s",
            ):
                await cur.execute(sql, (organization_id,))

            await cur.execute(
                "DELETE FROM organizations WHERE id = %s RETURNING id",
                (organization_id,),
            )
            if not await cur.fetchone():
                raise PlatformError(404, "Organization not found")

    await log_admin_action(
        admin,
        "admin.organizations.delete",
        {"organizationId": organization_id, "impact": impact},
    )
    return {"success": True, "impact": impact}
