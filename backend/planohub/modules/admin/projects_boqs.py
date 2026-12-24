"""Admin projects, BOQs, and invites management endpoints."""
from __future__ import annotations

import secrets
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends

from planohub.core.db import query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.modules.admin.rbac import (
    build_invite_link,
    log_admin_action,
    module_access_guard,
    parse_pagination,
)
from planohub.modules.auth.service import hash_invite_token
from planohub.modules.builder.schemas import BuilderFlexibleBody
from planohub.services import email as email_service

router = APIRouter()


@router.get("/projects")
async def list_projects(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM projects")
    rows = await query_all(
        """
        SELECT p.id, p.name, p.description, p.created_at,
               architect.email AS architect_email,
               client.email AS client_email,
               (SELECT COUNT(*)::int FROM boqs b WHERE b.project_id = p.id) AS boq_count,
               (SELECT COUNT(*)::int FROM estimates e WHERE e.project_id = p.id) AS estimate_count
        FROM projects p
        LEFT JOIN users architect ON architect.id = p.architect_id
        LEFT JOIN users client ON client.id = p.client_id
        ORDER BY p.created_at DESC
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


@router.patch("/projects/{project_id}")
async def update_project(
    project_id: str,
    body: BuilderFlexibleBody,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    raw = body.model_dump()
    updates: list[str] = []
    params: list[Any] = []

    if "name" in raw:
        norm_name = str(raw["name"] or "").strip()
        if not norm_name:
            raise PlatformError(400, "Project name is required")
        updates.append("name = %s")
        params.append(norm_name)

    if "description" in raw:
        updates.append("description = %s")
        params.append(str(raw["description"] or "").strip() or None)

    if "architectId" in raw:
        updates.append("architect_id = %s")
        params.append(raw["architectId"] or None)

    if "clientId" in raw:
        updates.append("client_id = %s")
        params.append(raw["clientId"] or None)

    if not updates:
        raise PlatformError(400, "No fields provided")

    params.append(project_id)
    updated = await query_one(
        f"""
        UPDATE projects
        SET {', '.join(updates)}
        WHERE id = %s
        RETURNING id, name, description, architect_id, client_id, created_at
        """,
        params,
    )
    if not updated:
        raise PlatformError(404, "Project not found")

    await log_admin_action(
        admin,
        "admin.projects.update",
        {"projectId": project_id, "updatedFields": list(raw.keys())},
    )
    return serialize_row(updated)


@router.delete("/projects/{project_id}")
async def delete_project(
    project_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT
                  (SELECT COUNT(*)::int FROM project_revisions WHERE project_id = %s) AS project_revision_count,
                  (SELECT COUNT(*)::int FROM boq_revisions WHERE project_id = %s) AS boq_revision_count,
                  (SELECT COUNT(*)::int FROM boqs WHERE project_id = %s) AS boq_count,
                  (SELECT COUNT(*)::int FROM builder_invitations WHERE project_id = %s) AS builder_invitation_count,
                  (SELECT COUNT(*)::int FROM user_invites WHERE project_id = %s) AS invite_count,
                  (SELECT COUNT(*)::int FROM estimates WHERE project_id = %s) AS estimate_count,
                  (SELECT COUNT(*)::int FROM awards WHERE project_id = %s) AS award_count,
                  (SELECT COUNT(*)::int FROM audit_logs WHERE project_id = %s) AS audit_log_count
                """,
                (project_id,) * 8,
            )
            impact = serialize_row(await cur.fetchone()) or {}

            await cur.execute(
                "SELECT file_path FROM boqs WHERE project_id = %s", (project_id,)
            )
            boq_files = [r["file_path"] for r in await cur.fetchall() if r.get("file_path")]

            await cur.execute(
                "SELECT id FROM estimates WHERE project_id = %s", (project_id,)
            )
            est_ids = [r["id"] for r in await cur.fetchall()]

            await cur.execute(
                "UPDATE projects SET boq_id = NULL WHERE id = %s", (project_id,)
            )
            await cur.execute("DELETE FROM awards WHERE project_id = %s", (project_id,))
            if est_ids:
                await cur.execute(
                    """
                    DELETE FROM awards
                    WHERE estimate_revision_id IN (
                      SELECT id FROM estimate_revisions WHERE estimate_id = ANY(%s::uuid[])
                    )
                    """,
                    (est_ids,),
                )
                await cur.execute(
                    "DELETE FROM estimate_revisions WHERE estimate_id = ANY(%s::uuid[])",
                    (est_ids,),
                )
                await cur.execute(
                    "DELETE FROM estimates WHERE id = ANY(%s::uuid[])", (est_ids,)
                )

            for tbl in (
                "user_invites",
                "builder_invitations",
                "boq_revisions",
                "project_revisions",
                "audit_logs",
                "boqs",
            ):
                await cur.execute(f"DELETE FROM {tbl} WHERE project_id = %s", (project_id,))

            await cur.execute(
                "DELETE FROM projects WHERE id = %s RETURNING id", (project_id,)
            )
            if not await cur.fetchone():
                raise PlatformError(404, "Project not found")

    for fpath in boq_files:
        try:
            Path(fpath).unlink(missing_ok=True)
        except OSError:
            pass

    await log_admin_action(
        admin,
        "admin.projects.delete",
        {"projectId": project_id, "impact": impact},
    )
    return {"success": True, "impact": impact}


@router.get("/boqs")
async def list_boqs(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM boqs")
    rows = await query_all(
        """
        SELECT b.id, b.project_id, p.name AS project_name, b.uploaded_by,
               uploader.email AS uploaded_by_email, b.file_name, b.file_type,
               b.file_size, b.uploaded_at AS created_at,
               CASE WHEN b.parsed_data IS NOT NULL THEN 'parsed' ELSE 'pending' END AS parsed_status
        FROM boqs b
        LEFT JOIN projects p ON p.id = b.project_id
        LEFT JOIN users uploader ON uploader.id = b.uploaded_by
        ORDER BY b.uploaded_at DESC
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


@router.delete("/boqs/{boq_id}")
async def delete_boq(
    boq_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, file_path, file_name, project_id FROM boqs WHERE id = %s",
                (boq_id,),
            )
            boq = await cur.fetchone()
            if not boq:
                raise PlatformError(404, "BOQ not found")
            await cur.execute(
                "UPDATE projects SET boq_id = NULL WHERE boq_id = %s", (boq_id,)
            )
            await cur.execute("DELETE FROM boqs WHERE id = %s", (boq_id,))

    if boq.get("file_path"):
        try:
            Path(boq["file_path"]).unlink(missing_ok=True)
        except OSError:
            pass

    await log_admin_action(
        admin,
        "admin.boqs.delete",
        {
            "boqId": boq_id,
            "fileName": boq["file_name"],
            "projectId": str(boq["project_id"]) if boq.get("project_id") else None,
        },
    )
    return {"success": True}


@router.get("/invites")
async def list_invites(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM user_invites")
    rows = await query_all(
        """
        SELECT ui.id, ui.email, ui.role, ui.project_id, p.name AS project_name,
               ui.organization_id, o.name AS organization_name,
               ui.created_at, ui.expires_at, ui.accepted_at,
               CASE
                 WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
                 WHEN ui.expires_at < now() THEN 'expired'
                 ELSE 'open'
               END AS status
        FROM user_invites ui
        LEFT JOIN projects p ON p.id = ui.project_id
        LEFT JOIN organizations o ON o.id = ui.organization_id
        ORDER BY ui.created_at DESC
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


@router.post("/invites/{invite_id}/resend")
async def resend_invite(
    invite_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    raw_token = secrets.token_hex(32)
    token_digest = hash_invite_token(raw_token)
    invite = await query_one(
        """
        UPDATE user_invites
        SET token = %s, expires_at = now() + interval '7 days', accepted_at = NULL
        WHERE id = %s
        RETURNING id, email, role, expires_at
        """,
        (token_digest, invite_id),
    )
    if not invite:
        raise PlatformError(404, "Invite not found")

    invite_link = build_invite_link(raw_token)
    email_sent = await email_service.send_invite_email(
        to=invite["email"],
        invite_link=invite_link,
        invitee_role=invite["role"],
    )
    await log_admin_action(
        admin,
        "admin.invites.resend",
        {"inviteId": invite_id, "email": invite["email"], "emailSent": email_sent},
    )
    ser = serialize_row(invite) or {}
    return {
        "success": True,
        "emailSent": email_sent,
        "expiresAt": ser.get("expires_at"),
    }


@router.delete("/invites/{invite_id}")
async def delete_invite(
    invite_id: str, admin: dict[str, Any] = Depends(module_access_guard)
):
    deleted = await query_one(
        "DELETE FROM user_invites WHERE id = %s RETURNING id, email", (invite_id,)
    )
    if not deleted:
        raise PlatformError(404, "Invite not found")

    await log_admin_action(
        admin,
        "admin.invites.delete",
        {"inviteId": invite_id, "email": deleted["email"]},
    )
    return {"success": True}
