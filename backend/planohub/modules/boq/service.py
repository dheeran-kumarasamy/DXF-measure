"""BOQ persistence, versioning, notifications, ownership checks, and deletion."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import psycopg

from planohub.core.db import execute, query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row
from planohub.modules.boq.parser import parse_boq_file
from planohub.modules.projects.service import resolve_canonical_project_id

_has_guidance_cache: bool | None = None
_has_validation_cache: bool | None = None


async def ensure_boq_validation_schema() -> None:
    """Idempotently add BOQ validation tracking columns to existing databases."""
    global _has_validation_cache
    try:
        # Check non-blocking metadata first so we don't take an ACCESS EXCLUSIVE
        # lock on `boqs` on every restart once the columns already exist.
        if await _has_boq_validation_columns():
            return
        async with transaction() as conn:
            async with conn.cursor() as cur:
                await cur.execute("SET LOCAL lock_timeout = '10s'")
                await cur.execute(
                    """
                    ALTER TABLE boqs
                      ADD COLUMN IF NOT EXISTS validation_status VARCHAR(32) NOT NULL DEFAULT 'validated',
                      ADD COLUMN IF NOT EXISTS validated_by UUID REFERENCES users(id),
                      ADD COLUMN IF NOT EXISTS validated_at TIMESTAMP WITH TIME ZONE,
                      ADD COLUMN IF NOT EXISTS validation_notes TEXT,
                      ADD COLUMN IF NOT EXISTS source_type VARCHAR(40) NOT NULL DEFAULT 'manual'
                    """
                )
        _has_validation_cache = True
    except Exception as exc:
        print(f"[BOQ Schema] Validation column migration skipped: {exc}")


async def _has_boq_validation_columns() -> bool:
    global _has_validation_cache
    if _has_validation_cache is not None:
        return _has_validation_cache
    row = await query_one(
        """
        SELECT COUNT(*)::int AS cnt FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'boqs'
          AND column_name IN ('validation_status', 'validated_by', 'validated_at', 'validation_notes', 'source_type')
        """
    )
    _has_validation_cache = int((row or {}).get("cnt") or 0) >= 5
    return _has_validation_cache


async def _has_boq_guidance_columns() -> bool:
    global _has_guidance_cache
    if _has_guidance_cache is not None:
        return _has_guidance_cache
    row = await query_one(
        """
        SELECT COUNT(*)::int AS cnt FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'boqs'
          AND column_name IN ('material_specification', 'brand_guidance', 'spec_document_url')
        """
    )
    _has_guidance_cache = int((row or {}).get("cnt") or 0) >= 3
    return _has_guidance_cache


async def check_project_ownership(incoming_project_id: str, user_id: str) -> str:
    row = await query_one(
        """
        SELECT p.id
        FROM projects p
        JOIN users requester ON requester.id = %s
        JOIN users project_architect ON project_architect.id = p.architect_id
        WHERE p.id = %s AND LOWER(requester.role) = 'architect'
          AND (p.architect_id = requester.id
               OR (requester.organization_id IS NOT NULL
                   AND requester.organization_id = project_architect.organization_id))
        LIMIT 1
        """,
        (user_id, incoming_project_id),
    )
    if row:
        return str(row["id"])

    mapped = await query_one(
        """
        SELECT p.id
        FROM boq_projects bp
        JOIN users requester ON requester.id = %s
        JOIN projects p ON p.id = COALESCE(
            bp.source_project_id,
            CASE WHEN bp.notes ~ 'source_project_id:[0-9a-fA-F-]{36}'
                 THEN substring(bp.notes from 'source_project_id:([0-9a-fA-F-]{36})')::uuid
                 ELSE NULL END
        )
        JOIN users project_architect ON project_architect.id = p.architect_id
        WHERE bp.id = %s AND LOWER(requester.role) = 'architect'
          AND (p.architect_id = requester.id
               OR (requester.organization_id IS NOT NULL
                   AND requester.organization_id = project_architect.organization_id))
        LIMIT 1
        """,
        (user_id, incoming_project_id),
    )
    if mapped:
        return str(mapped["id"])

    raise PlatformError(
        403, "You do not have access to this project.", use_message_key=True
    )


async def _notify_invited_builders_on_revision(
    conn: Any, target_project_id: str, actor_user_id: str
) -> int:
    proj = await (
        await conn.execute("SELECT id, name FROM projects WHERE id = %s LIMIT 1", (target_project_id,))
    ).fetchone()
    proj_name = str((proj or {}).get("name") or "Project")

    builders = await (
        await conn.execute(
            """
            SELECT DISTINCT ui.user_id
            FROM user_invites ui
            JOIN users u ON u.id = ui.user_id
            WHERE ui.project_id = %s AND ui.role = 'builder'
              AND ui.accepted_at IS NOT NULL AND ui.user_id IS NOT NULL
              AND COALESCE(u.is_active, true) = true
            """,
            (target_project_id,),
        )
    ).fetchall()
    if not builders:
        return 0

    msg = f"BOQ has been revised for {proj_name}. Please review the update and resubmit your estimate."
    for b in builders:
        await conn.execute(
            """
            INSERT INTO notifications (user_id, message, is_read, metadata, created_at)
            VALUES (%s, %s, false, %s::jsonb, now())
            """,
            (
                b["user_id"],
                msg,
                json.dumps(
                    {
                        "type": "BOQ_REVISED_RESUBMIT_ESTIMATE",
                        "projectId": target_project_id,
                        "projectName": proj_name,
                        "triggeredBy": actor_user_id,
                    }
                ),
            ),
        )

    await conn.execute(
        """
        INSERT INTO audit_logs (project_id, user_id, action, metadata)
        VALUES (%s, %s, 'BOQ_REVISED_NOTIFY_BUILDERS', %s::jsonb)
        """,
        (
            target_project_id,
            actor_user_id,
            json.dumps(
                {
                    "recipients": len(builders),
                    "projectName": proj_name,
                    "reason": "request_estimate_resubmission",
                }
            ),
        ),
    )
    return len(builders)


async def upload_boq(
    *,
    project_id: str,
    user_id: str,
    file_path: Path,
    file_name: str,
    mimetype: str,
    file_size: int,
    file_bytes: bytes,
    column_mapping: dict[str, str] | None = None,
) -> dict[str, Any]:
    parsed = await parse_boq_file(
        file_bytes, mimetype, override_mapping=column_mapping, original_filename=file_name
    )
    safe_type = str(mimetype or "application/octet-stream")[:50]

    try:
        async with transaction() as conn:
            nv = await (
                await conn.execute(
                    "SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version FROM boqs WHERE project_id = %s",
                    (project_id,),
                )
            ).fetchone()
            next_version = int((nv or {}).get("next_version") or 1)

            inserted = await (
                await conn.execute(
                    """
                    INSERT INTO boqs (
                        project_id, uploaded_by, file_name, file_path, file_type, file_size,
                        column_mapping, parsed_data, version_number
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb, %s)
                    RETURNING *
                    """,
                    (
                        project_id,
                        user_id,
                        file_name,
                        str(file_path),
                        safe_type,
                        file_size,
                        json.dumps(parsed["mapping"]),
                        json.dumps(parsed["items"]),
                        next_version,
                    ),
                )
            ).fetchone()

            try:
                async with conn.transaction():
                    await conn.execute(
                        "UPDATE projects SET boq_id = %s WHERE id = %s",
                        (inserted["id"], project_id),
                    )
            except psycopg.Error as err:
                if err.sqlstate != "42703":
                    raise

            if next_version > 1:
                await _notify_invited_builders_on_revision(conn, project_id, user_id)

            await conn.execute(
                "UPDATE user_invites SET expires_at = CURRENT_TIMESTAMP WHERE project_id = %s AND accepted_at IS NULL",
                (project_id,),
            )
    except Exception:
        file_path.unlink(missing_ok=True)
        raise

    return {"message": "BOQ uploaded successfully", "boq": serialize_row(inserted)}


async def check_existing_boq(project_id: str) -> dict[str, Any] | None:
    row = await query_one(
        "SELECT id, file_name FROM boqs WHERE project_id = %s ORDER BY version_number DESC LIMIT 1",
        (project_id,),
    )
    return serialize_row(row)


async def get_boq_by_project(
    project_id: str, version_number: int | None = None
) -> dict[str, Any] | None:
    canonical_id = await resolve_canonical_project_id(project_id)
    params: list[Any] = [canonical_id]
    ver_filter = ""
    if version_number and version_number > 0:
        ver_filter = "AND b.version_number = %s"
        params.append(version_number)

    has_g = await _has_boq_guidance_columns()
    has_v = await _has_boq_validation_columns()
    g_select = (
        "b.material_specification, b.brand_guidance, b.spec_document_url,"
        if has_g
        else "NULL::text AS material_specification, NULL::text AS brand_guidance, NULL::text AS spec_document_url,"
    )
    v_select = (
        "COALESCE(b.validation_status, 'validated') AS validation_status, b.validated_by, b.validated_at, b.validation_notes, COALESCE(b.source_type, 'manual') AS source_type, COALESCE(vu.email, '') AS validated_by_email,"
        if has_v
        else "'validated'::text AS validation_status, NULL::uuid AS validated_by, NULL::timestamptz AS validated_at, NULL::text AS validation_notes, 'manual'::text AS source_type, ''::text AS validated_by_email,"
    )
    v_join = "LEFT JOIN users vu ON b.validated_by = vu.id" if has_v else ""
    row = await query_one(
        f"""
        SELECT b.id, b.project_id, b.version_number, b.file_name, b.file_path, b.file_type,
               b.file_size, b.column_mapping, b.parsed_data, {g_select} {v_select}
               b.uploaded_at, COALESCE(u.email, '') AS uploaded_by_name
        FROM boqs b
        LEFT JOIN users u ON b.uploaded_by = u.id
        {v_join}
        WHERE b.project_id = %s {ver_filter}
        ORDER BY b.version_number DESC
        LIMIT 1
        """,
        params,
    )
    if not row:
        return None
    res = serialize_row(row) or {}
    raw_pd = res.get("parsed_data")
    if isinstance(raw_pd, str):
        try:
            raw_pd = json.loads(raw_pd)
        except Exception:
            raw_pd = []
    if isinstance(raw_pd, dict) and isinstance(raw_pd.get("items"), list):
        items = raw_pd["items"]
    elif isinstance(raw_pd, list):
        items = raw_pd
    else:
        items = []
    if not items and res.get("file_path") and res.get("column_mapping"):
        try:
            fp = Path(res["file_path"])
            if fp.is_file():
                mapping = (
                    json.loads(res["column_mapping"])
                    if isinstance(res["column_mapping"], str)
                    else res["column_mapping"]
                )
                ext = fp.suffix.lower()
                mime = (
                    "application/pdf"
                    if ext == ".pdf"
                    else (
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        if ext in {".xlsx", ".xls"}
                        else "text/csv"
                    )
                )
                parsed = await parse_boq_file(fp.read_bytes(), mime, mapping, fp.name)
                items = parsed.get("items") or []
        except Exception:
            items = []
    res["items"] = items
    return res


async def get_boq_versions(project_id: str) -> dict[str, Any]:
    canonical_id = await resolve_canonical_project_id(project_id)
    has_v = await _has_boq_validation_columns()
    v_cols = (
        "COALESCE(b.validation_status, 'validated') AS validation_status, b.validated_at, COALESCE(b.source_type, 'manual') AS source_type, COALESCE(vu.email, '') AS validated_by_email"
        if has_v
        else "'validated'::text AS validation_status, NULL::timestamptz AS validated_at, 'manual'::text AS source_type, ''::text AS validated_by_email"
    )
    v_join = "LEFT JOIN users vu ON b.validated_by = vu.id" if has_v else ""
    rows = await query_all(
        f"""
        SELECT b.id, b.version_number, b.file_name, b.uploaded_at, b.file_size,
               {v_cols},
               u.email AS uploaded_by_email
        FROM boqs b
        LEFT JOIN users u ON b.uploaded_by = u.id
        {v_join}
        WHERE b.project_id = %s
        ORDER BY b.version_number DESC
        """,
        (canonical_id,),
    )
    if rows:
        return {
            "projectId": canonical_id,
            "versions": [
                {
                    "version": r["version_number"],
                    "id": str(r["id"]),
                    "fileName": r["file_name"],
                    "uploadedAt": r["uploaded_at"].isoformat() if r.get("uploaded_at") else None,
                    "fileSize": r["file_size"],
                    "uploadedBy": r.get("uploaded_by_email") or "System",
                    "uploadedByEmail": r.get("uploaded_by_email"),
                    "validationStatus": str(r.get("validation_status") or "validated"),
                    "validatedAt": r["validated_at"].isoformat() if r.get("validated_at") else None,
                    "validatedByEmail": r.get("validated_by_email") or None,
                    "sourceType": str(r.get("source_type") or "manual"),
                }
                for r in rows
            ],
            "hasVersions": True,
        }
    return {"projectId": canonical_id, "versions": [], "hasVersions": False}


async def save_json_boq(
    project_id: str,
    user_id: str,
    items: list[dict[str, Any]],
    guidance: dict[str, str] | None = None,
    *,
    validation_status: str | None = None,
    source_type: str = "manual",
    file_name: str | None = None,
) -> dict[str, Any]:
    canonical_id = await resolve_canonical_project_id(project_id)
    await ensure_boq_validation_schema()
    has_g = await _has_boq_guidance_columns()
    has_v = await _has_boq_validation_columns()

    clean_source = str(source_type or "manual").strip().lower() or "manual"
    if validation_status in {"pending_validation", "validated"}:
        resolved_status = validation_status
    elif clean_source == "dxf_takeoff":
        resolved_status = "pending_validation"
    else:
        resolved_status = "validated"

    async with transaction() as conn:
        nv = await (
            await conn.execute(
                "SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version FROM boqs WHERE project_id = %s",
                (canonical_id,),
            )
        ).fetchone()
        next_ver = int((nv or {}).get("next_version") or 1)
        default_prefix = "DXF Takeoff BOQ" if clean_source == "dxf_takeoff" else "Manual BOQ"
        fname = str(file_name or "").strip() or f"{default_prefix} v{next_ver}"

        if has_g and has_v:
            ins = await (
                await conn.execute(
                    """
                    INSERT INTO boqs (
                        project_id, uploaded_by, file_name, file_path, file_type, file_size,
                        parsed_data, version_number, material_specification, brand_guidance, spec_document_url,
                        validation_status, validated_by, validated_at, source_type
                    )
                    VALUES (
                        %s, %s, %s, '', 'application/json', 0, %s::jsonb, %s, %s, %s, %s,
                        %s, %s, CASE WHEN %s = 'validated' THEN CURRENT_TIMESTAMP ELSE NULL END, %s
                    )
                    RETURNING id, version_number, validation_status, source_type
                    """,
                    (
                        canonical_id,
                        user_id,
                        fname,
                        json.dumps(items),
                        next_ver,
                        str((guidance or {}).get("materialSpecification") or "").strip() or None,
                        str((guidance or {}).get("brandGuidance") or "").strip() or None,
                        str((guidance or {}).get("specDocumentUrl") or "").strip() or None,
                        resolved_status,
                        user_id if resolved_status == "validated" else None,
                        resolved_status,
                        clean_source,
                    ),
                )
            ).fetchone()
        elif has_g:
            ins = await (
                await conn.execute(
                    """
                    INSERT INTO boqs (
                        project_id, uploaded_by, file_name, file_path, file_type, file_size,
                        parsed_data, version_number, material_specification, brand_guidance, spec_document_url
                    )
                    VALUES (%s, %s, %s, '', 'application/json', 0, %s::jsonb, %s, %s, %s, %s)
                    RETURNING id, version_number
                    """,
                    (
                        canonical_id,
                        user_id,
                        fname,
                        json.dumps(items),
                        next_ver,
                        str((guidance or {}).get("materialSpecification") or "").strip() or None,
                        str((guidance or {}).get("brandGuidance") or "").strip() or None,
                        str((guidance or {}).get("specDocumentUrl") or "").strip() or None,
                    ),
                )
            ).fetchone()
        else:
            ins = await (
                await conn.execute(
                    """
                    INSERT INTO boqs (
                        project_id, uploaded_by, file_name, file_path, file_type, file_size,
                        parsed_data, version_number
                    )
                    VALUES (%s, %s, %s, '', 'application/json', 0, %s::jsonb, %s)
                    RETURNING id, version_number
                    """,
                    (canonical_id, user_id, fname, json.dumps(items), next_ver),
                )
            ).fetchone()

        boq_id = str(ins["id"])
        try:
            async with conn.transaction():
                await conn.execute(
                    "UPDATE projects SET boq_id = %s WHERE id = %s",
                    (boq_id, canonical_id),
                )
        except psycopg.Error as err:
            if err.sqlstate != "42703":
                raise

        if resolved_status == "validated" and next_ver > 1:
            await _notify_invited_builders_on_revision(conn, canonical_id, user_id)

    return {
        "id": boq_id,
        "project_id": canonical_id,
        "version_number": next_ver,
        "file_name": fname,
        "validation_status": str(ins.get("validation_status") or resolved_status),
        "source_type": str(ins.get("source_type") or clean_source),
        "items": items,
    }


async def update_boq_items(
    project_id: str,
    user_id: str,
    items: list[dict[str, Any]],
    version_number: int | None = None,
    guidance: dict[str, str] | None = None,
    validation_status: str | None = None,
) -> dict[str, Any]:
    canonical_id = await resolve_canonical_project_id(project_id)
    if version_number:
        target = await query_one(
            "SELECT id, version_number FROM boqs WHERE project_id = %s AND version_number = %s LIMIT 1",
            (canonical_id, version_number),
        )
    else:
        target = await query_one(
            "SELECT id, version_number FROM boqs WHERE project_id = %s ORDER BY version_number DESC LIMIT 1",
            (canonical_id,),
        )
    if not target:
        raise PlatformError(
            400,
            f"BOQ version v{version_number} not found for this project"
            if version_number
            else "BOQ not found",
        )

    has_g = await _has_boq_guidance_columns()
    has_v = await _has_boq_validation_columns()
    next_status = (
        validation_status
        if validation_status in {"pending_validation", "validated"}
        else "pending_validation"
    )
    if has_g and has_v:
        validated_by_val = user_id if next_status == "validated" else None
        row = await query_one(
            """
            UPDATE boqs
            SET parsed_data = %s::jsonb,
                uploaded_by = %s,
                uploaded_at = CURRENT_TIMESTAMP,
                material_specification = CASE WHEN %s::boolean THEN %s ELSE material_specification END,
                brand_guidance = CASE WHEN %s::boolean THEN %s ELSE brand_guidance END,
                spec_document_url = CASE WHEN %s::boolean THEN %s ELSE spec_document_url END,
                validation_status = %s,
                validated_by = %s::uuid,
                validated_at = CASE WHEN %s::text = 'validated' THEN CURRENT_TIMESTAMP ELSE NULL END
            WHERE id = %s
            RETURNING *
            """,
            (
                json.dumps(items),
                user_id,
                guidance is not None,
                str((guidance or {}).get("materialSpecification") or "").strip() or None,
                guidance is not None,
                str((guidance or {}).get("brandGuidance") or "").strip() or None,
                guidance is not None,
                str((guidance or {}).get("specDocumentUrl") or "").strip() or None,
                next_status,
                validated_by_val,
                next_status,
                target["id"],
            ),
        )
    elif has_g:
        row = await query_one(
            """
            UPDATE boqs
            SET parsed_data = %s::jsonb,
                uploaded_by = %s,
                uploaded_at = CURRENT_TIMESTAMP,
                material_specification = CASE WHEN %s::boolean THEN %s ELSE material_specification END,
                brand_guidance = CASE WHEN %s::boolean THEN %s ELSE brand_guidance END,
                spec_document_url = CASE WHEN %s::boolean THEN %s ELSE spec_document_url END
            WHERE id = %s
            RETURNING *
            """,
            (
                json.dumps(items),
                user_id,
                guidance is not None,
                str((guidance or {}).get("materialSpecification") or "").strip() or None,
                guidance is not None,
                str((guidance or {}).get("brandGuidance") or "").strip() or None,
                guidance is not None,
                str((guidance or {}).get("specDocumentUrl") or "").strip() or None,
                target["id"],
            ),
        )
    else:
        row = await query_one(
            """
            UPDATE boqs
            SET parsed_data = %s::jsonb, uploaded_by = %s, uploaded_at = CURRENT_TIMESTAMP
            WHERE id = %s RETURNING *
            """,
            (json.dumps(items), user_id, target["id"]),
        )
    if not row:
        raise PlatformError(400, "BOQ not found")
    return serialize_row(row) or {}


async def validate_boq(
    project_id: str,
    user_id: str,
    *,
    version_number: int | None = None,
    items: list[dict[str, Any]] | None = None,
    guidance: dict[str, str] | None = None,
    validation_notes: str | None = None,
) -> dict[str, Any]:
    canonical_id = await resolve_canonical_project_id(project_id)
    await ensure_boq_validation_schema()
    has_g = await _has_boq_guidance_columns()
    has_v = await _has_boq_validation_columns()

    existing = await get_boq_by_project(canonical_id, version_number)
    if not existing:
        raise PlatformError(
            404,
            f"BOQ version v{version_number} not found for this project"
            if version_number
            else "No BOQ found to validate",
        )

    final_items = items if items is not None else (existing.get("items") or [])
    if not final_items:
        raise PlatformError(400, "Cannot validate an empty BOQ")

    notes_clean = str(validation_notes or "").strip() or None
    boq_id = existing["id"]
    boq_version = int(existing.get("version_number") or 1)

    async with transaction() as conn:
        if has_g and has_v:
            updated = await (
                await conn.execute(
                    """
                    UPDATE boqs
                    SET parsed_data = %s::jsonb,
                        material_specification = CASE WHEN %s::boolean THEN %s ELSE material_specification END,
                        brand_guidance = CASE WHEN %s::boolean THEN %s ELSE brand_guidance END,
                        spec_document_url = CASE WHEN %s::boolean THEN %s ELSE spec_document_url END,
                        validation_status = 'validated',
                        validated_by = %s,
                        validated_at = CURRENT_TIMESTAMP,
                        validation_notes = COALESCE(%s, validation_notes)
                    WHERE id = %s
                    RETURNING *
                    """,
                    (
                        json.dumps(final_items),
                        guidance is not None,
                        str((guidance or {}).get("materialSpecification") or "").strip() or None,
                        guidance is not None,
                        str((guidance or {}).get("brandGuidance") or "").strip() or None,
                        guidance is not None,
                        str((guidance or {}).get("specDocumentUrl") or "").strip() or None,
                        user_id,
                        notes_clean,
                        boq_id,
                    ),
                )
            ).fetchone()
        else:
            updated = await (
                await conn.execute(
                    "UPDATE boqs SET parsed_data = %s::jsonb WHERE id = %s RETURNING *",
                    (json.dumps(final_items), boq_id),
                )
            ).fetchone()

        try:
            async with conn.transaction():
                await conn.execute(
                    "UPDATE projects SET boq_id = %s WHERE id = %s",
                    (boq_id, canonical_id),
                )
        except psycopg.Error as err:
            if err.sqlstate != "42703":
                raise

        if boq_version > 1:
            await _notify_invited_builders_on_revision(conn, canonical_id, user_id)

        await conn.execute(
            """
            INSERT INTO audit_logs (project_id, user_id, action, metadata)
            VALUES (%s, %s, 'BOQ_VALIDATED', %s::jsonb)
            """,
            (
                canonical_id,
                user_id,
                json.dumps(
                    {
                        "boqId": str(boq_id),
                        "versionNumber": boq_version,
                        "itemCount": len(final_items),
                        "validationNotes": notes_clean,
                    }
                ),
            ),
        )

    res_boq = serialize_row(updated) or {}
    res_boq["items"] = final_items
    res_boq["validation_status"] = str(res_boq.get("validation_status") or "validated")
    return {
        "message": "BOQ validated and locked for builder estimation",
        "boq": res_boq,
        "items": final_items,
    }


async def delete_boq(project_id: str) -> dict[str, str]:
    async with transaction() as conn:
        rows = await (
            await conn.execute("SELECT id, file_path FROM boqs WHERE project_id = %s", (project_id,))
        ).fetchall()
        if not rows:
            raise PlatformError(400, "BOQ not found")
        for r in rows:
            if r.get("file_path"):
                Path(r["file_path"]).unlink(missing_ok=True)
        await conn.execute("UPDATE projects SET boq_id = NULL WHERE id = %s", (project_id,))
        await conn.execute("DELETE FROM boqs WHERE project_id = %s", (project_id,))
    return {"message": "BOQ deleted successfully"}
