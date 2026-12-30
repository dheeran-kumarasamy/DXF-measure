"""FastAPI routers for /api/boq/* and /projects/* BOQ endpoints."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, Depends, File, Form, UploadFile
from fastapi.responses import FileResponse, Response

from planohub.core.config import get_boq_upload_max_bytes, get_upload_root
from planohub.core.exceptions import PlatformError
from planohub.core.security import get_current_user
from planohub.core.uploads import read_upload_with_limit, save_bytes_unique
from planohub.modules.boq import service
from planohub.modules.boq.export_report import (
    generate_boq_studio_excel,
    generate_boq_studio_pdf,
)
from planohub.modules.boq.parser import parse_boq_file

ALLOWED_MIME_TYPES = {
    "application/pdf",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/csv",
    "application/octet-stream",
}
ALLOWED_EXTENSIONS = {".pdf", ".csv", ".xls", ".xlsx"}


def _clean_items(
    raw_items: Any, include_headings: bool = False, allow_blank_qty: bool = False
) -> list[dict[str, Any]]:
    if not isinstance(raw_items, list):
        return []
    out = []
    for r in raw_items:
        if not isinstance(r, dict):
            continue
        item = str(r.get("item") or "").strip()
        qty = r.get("qty")
        uom = str(r.get("uom") or "").strip()
        qty_str = str(qty if qty is not None else "").strip()
        if not item or not uom:
            continue
        if not qty_str and not allow_blank_qty:
            continue
        src = str(r.get("source") or "architect_standard").strip().lower()
        if src not in {"architect_additional", "architect_standard", "builder_additional"}:
            src = "architect_standard"
        entry: dict[str, Any] = {
            "item": item,
            "qty": qty if qty_str else "",
            "uom": uom,
            "source": src,
        }
        if include_headings:
            entry["stageName"] = str(r.get("stageName") or r.get("stage_name") or "").strip() or None
            entry["heading1"] = str(r.get("heading1") or r.get("heading_1") or "").strip() or None
            entry["heading2"] = str(r.get("heading2") or r.get("heading_2") or "").strip() or None
            sl_no = str(r.get("slNo") or r.get("sl_no") or "").strip()
            if sl_no:
                entry["slNo"] = sl_no
            if "rate" in r:
                rate_val = r.get("rate")
                entry["rate"] = rate_val if rate_val not in (None, "") else ""
            if "populatedFromDxf" in r:
                entry["populatedFromDxf"] = bool(r.get("populatedFromDxf"))
            if "formulaTrace" in r and r.get("formulaTrace") not in (None, ""):
                entry["formulaTrace"] = str(r.get("formulaTrace"))
            if "isEstimatedRebar" in r:
                entry["isEstimatedRebar"] = bool(r.get("isEstimatedRebar"))
            if isinstance(r.get("levels"), dict):
                entry["levels"] = r.get("levels")
            if isinstance(r.get("structuralDesign"), dict):
                entry["structuralDesign"] = r.get("structuralDesign")
        out.append(entry)
    return out


def _extract_guidance(body: dict[str, Any]) -> dict[str, str] | None:
    if any(k in body for k in ("materialSpecification", "brandGuidance", "specDocumentUrl")):
        return {
            "materialSpecification": str(body.get("materialSpecification") or ""),
            "brandGuidance": str(body.get("brandGuidance") or ""),
            "specDocumentUrl": str(body.get("specDocumentUrl") or ""),
        }
    return None


def _build_boq_router(prefix: str, *, include_parse: bool, include_get_root: bool) -> APIRouter:
    r = APIRouter(prefix=prefix, tags=["boq"])

    if include_parse:
        @r.post("/export/excel")
        async def export_boq_excel(
            body: dict[str, Any] = Body(...),
            _user: dict[str, Any] = Depends(get_current_user),
        ):
            data, filename = generate_boq_studio_excel(body)
            return Response(
                content=data,
                media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                headers={"Content-Disposition": f'attachment; filename="{filename}"'},
            )

        @r.post("/export/pdf")
        async def export_boq_pdf(
            body: dict[str, Any] = Body(...),
            _user: dict[str, Any] = Depends(get_current_user),
        ):
            data, filename = generate_boq_studio_pdf(body)
            return Response(
                content=data,
                media_type="application/pdf",
                headers={"Content-Disposition": f'attachment; filename="{filename}"'},
            )

        @r.post("/parse")
        async def parse_boq(
            boq: UploadFile | None = File(default=None),
            _user: dict[str, Any] = Depends(get_current_user),
        ):
            if not boq:
                raise PlatformError(400, "No file uploaded")
            raw = await read_upload_with_limit(boq, get_boq_upload_max_bytes())
            return await parse_boq_file(
                raw, boq.content_type or "", original_filename=boq.filename or ""
            )

    @r.post("/{project_id}/upload")
    async def upload_boq(
        project_id: str,
        boq: UploadFile | None = File(default=None),
        columnMapping: str | None = Form(default=None),
        mapping: str | None = Form(default=None),
        user: dict[str, Any] = Depends(get_current_user),
    ):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        if not uid:
            raise PlatformError(401, "Unauthorized user.")
        canonical_id = await service.check_project_ownership(project_id, str(uid))
        if not boq:
            raise PlatformError(400, "No file uploaded")

        ext = Path(boq.filename or "").suffix.lower()
        mime = boq.content_type or ""
        if mime not in ALLOWED_MIME_TYPES and ext not in ALLOWED_EXTENSIONS:
            raise PlatformError(
                400, "Invalid file type. Only PDF, Excel, and CSV files are allowed"
            )

        raw = await read_upload_with_limit(boq, get_boq_upload_max_bytes())
        saved = save_bytes_unique(
            get_upload_root() / "boq" / canonical_id, "boq", boq.filename or "boq.xlsx", raw
        )

        col_map: dict[str, str] | None = None
        raw_map = columnMapping or mapping
        if raw_map:
            try:
                parsed = json.loads(raw_map)
                if isinstance(parsed, dict):
                    col_map = parsed
            except Exception:
                col_map = None

        return await service.upload_boq(
            project_id=canonical_id,
            user_id=str(uid),
            file_path=saved,
            file_name=boq.filename or saved.name,
            mimetype=mime,
            file_size=len(raw),
            file_bytes=raw,
            column_mapping=col_map,
        )

    @r.get("/{project_id}/check")
    async def check_boq(
        project_id: str, _user: dict[str, Any] = Depends(get_current_user)
    ):
        existing = await service.check_existing_boq(project_id)
        return {"existing": bool(existing), "boq": existing}

    @r.get("/{project_id}/versions")
    async def get_boq_versions(
        project_id: str, _user: dict[str, Any] = Depends(get_current_user)
    ):
        return await service.get_boq_versions(project_id)

    @r.post("/{project_id}/items")
    async def submit_boq_items(
        project_id: str,
        body: dict[str, Any] = Body(...),
        user: dict[str, Any] = Depends(get_current_user),
    ):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        if not uid:
            raise PlatformError(401, "Unauthorized user")
        canonical_id = await service.check_project_ownership(project_id, str(uid))
        items = _clean_items(body.get("items"), include_headings=True, allow_blank_qty=True)
        if not items:
            raise PlatformError(400, "At least one BOQ item is required")
        guidance = _extract_guidance(body)
        raw_status = str(body.get("validationStatus") or "").strip().lower()
        val_status = raw_status if raw_status in {"pending_validation", "validated"} else None
        source_type = str(body.get("sourceType") or "manual").strip().lower() or "manual"
        file_name = str(body.get("fileName") or "").strip() or None
        boq = await service.save_json_boq(
            canonical_id,
            str(uid),
            items,
            guidance,
            validation_status=val_status,
            source_type=source_type,
            file_name=file_name,
        )
        return {"message": "BOQ submitted successfully", "boq": boq}

    @r.patch("/{project_id}/items")
    async def update_boq_items(
        project_id: str,
        body: dict[str, Any] = Body(...),
        user: dict[str, Any] = Depends(get_current_user),
    ):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        if not uid:
            raise PlatformError(401, "Unauthorized user")
        canonical_id = await service.check_project_ownership(project_id, str(uid))
        items = _clean_items(body.get("items"), include_headings=True, allow_blank_qty=True)
        if not items:
            raise PlatformError(400, "At least one BOQ item is required")

        raw_ver = body.get("boqVersionNumber")
        ver_num: int | None = None
        if raw_ver not in (None, ""):
            try:
                ver_num = int(str(raw_ver))
            except ValueError as exc:
                raise PlatformError(
                    400, "boqVersionNumber must be a positive integer"
                ) from exc
            if ver_num <= 0:
                raise PlatformError(400, "boqVersionNumber must be a positive integer")

        guidance = _extract_guidance(body)
        raw_status = str(body.get("validationStatus") or "").strip().lower()
        val_status = raw_status if raw_status in {"pending_validation", "validated"} else None
        boq = await service.update_boq_items(
            canonical_id, str(uid), items, ver_num, guidance, val_status
        )
        return {"message": "BOQ updated successfully", "boq": boq, "items": items}

    @r.post("/{project_id}/validate")
    async def validate_boq(
        project_id: str,
        body: dict[str, Any] = Body(default_factory=dict),
        user: dict[str, Any] = Depends(get_current_user),
    ):
        uid = user.get("userId") or user.get("id") or user.get("sub")
        if not uid:
            raise PlatformError(401, "Unauthorized user")
        canonical_id = await service.check_project_ownership(project_id, str(uid))

        raw_ver = body.get("boqVersionNumber")
        ver_num: int | None = None
        if raw_ver not in (None, ""):
            try:
                ver_num = int(str(raw_ver))
            except ValueError as exc:
                raise PlatformError(
                    400, "boqVersionNumber must be a positive integer"
                ) from exc
            if ver_num <= 0:
                raise PlatformError(400, "boqVersionNumber must be a positive integer")

        items: list[dict[str, Any]] | None = None
        if "items" in body:
            items = _clean_items(body.get("items"), include_headings=True, allow_blank_qty=True)
            if not items:
                raise PlatformError(400, "At least one BOQ item is required")

        guidance = _extract_guidance(body)
        validation_notes = str(body.get("validationNotes") or "").strip() or None
        return await service.validate_boq(
            canonical_id,
            str(uid),
            version_number=ver_num,
            items=items,
            guidance=guidance,
            validation_notes=validation_notes,
        )

    if include_get_root:
        @r.get("/{project_id}")
        async def get_boq(
            project_id: str,
            version: str | None = None,
            _user: dict[str, Any] = Depends(get_current_user),
        ):
            ver_num: int | None = None
            if version and version.strip():
                try:
                    n = int(version.strip())
                    if n > 0:
                        ver_num = n
                except ValueError:
                    pass
            res = await service.get_boq_by_project(project_id, ver_num)
            if not res:
                raise PlatformError(404, "BOQ not found")
            return res

    @r.get("/{project_id}/download")
    async def download_boq(
        project_id: str, _user: dict[str, Any] = Depends(get_current_user)
    ):
        boq = await service.get_boq_by_project(project_id)
        if not boq:
            raise PlatformError(404, "BOQ not found")
        fp = Path(boq.get("file_path") or "")
        if not fp.is_file():
            raise PlatformError(404, "BOQ file missing on disk")
        return FileResponse(path=str(fp), filename=boq.get("file_name") or fp.name)

    @r.delete("/{project_id}")
    async def delete_boq(
        project_id: str, _user: dict[str, Any] = Depends(get_current_user)
    ):
        return await service.delete_boq(project_id)

    return r


api_boq_router = _build_boq_router("/api/boq", include_parse=True, include_get_root=True)
projects_boq_router = _build_boq_router("/projects", include_parse=False, include_get_root=False)
