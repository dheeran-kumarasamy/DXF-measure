"""FastAPI routes for the BBS module (Phase 1: Inventory & Normalisation).

Active Phase 1 endpoints:
  - POST /bbs/analyze
  - GET  /bbs/projects
  - GET  /bbs/projects/{project_id}
  - PUT  /bbs/projects/{project_id}

Upcoming endpoints (added in later phases without altering Phase 1 contracts):
  - POST /bbs/projects/{project_id}/calculate      (Phase 5)
  - GET  /bbs/projects/{project_id}/schedule       (Phase 5/6)
  - GET  /bbs/projects/{project_id}/export/excel   (Phase 6)
  - GET  /bbs/projects/{project_id}/export/pdf     (Phase 6)
"""
from __future__ import annotations

import asyncio
import gc
import math
import os
import re
from pathlib import Path
from typing import Any, Callable

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response

from bbs.dxf_inventory import build_dxf_inventory
from bbs.element_classifier import classify_and_associate
from bbs.engineering import calculate_bbs, is_2502_456_preset
from bbs.errors import BBSError
from bbs.extraction import extract_reinforcement
from bbs.models import (
    BBSAnalyzeResponse,
    BBSCalculateRequest,
    BBSOptimizeRequest,
    BBSProjectListResponse,
    BBSProjectResponse,
    BBSProjectUpdateRequest,
    BBSScheduleReport,
    EntityRecord,
    StockOptimizationReport,
)
from bbs.procurement import optimize_stock_lengths
from bbs.reporting import generate_bbs_excel, generate_bbs_pdf
from bbs.storage import (
    create_project,
    list_projects,
    load_classification,
    load_extraction,
    load_inventory,
    load_optimization,
    load_project,
    load_schedule,
    save_optimization,
    save_schedule,
    update_project,
)
from bbs.verification import compute_approval_readiness


def _actor_from_user(user: dict[str, Any] | None) -> str:
    if not user:
        return "anonymous"
    return str(user.get("email") or user.get("name") or user.get("sub") or "authenticated")


def _filter_entities(
    entities: list[EntityRecord],
    *,
    space: str | None = None,
    layer: str | None = None,
    entity_type: str | None = None,
    limit: int = 5000,
    offset: int = 0,
) -> tuple[list[EntityRecord], int]:
    space_norm = (space or "").strip().lower()
    layer_norm = (layer or "").strip()
    etype_norm = (entity_type or "").strip().upper()

    filtered = entities
    if space_norm:
        filtered = [e for e in filtered if e.space.lower() == space_norm]
    if layer_norm:
        filtered = [e for e in filtered if e.layer == layer_norm]
    if etype_norm:
        filtered = [e for e in filtered if e.entity_type.upper() == etype_norm]

    total_filtered = len(filtered)
    safe_offset = max(0, offset)
    safe_limit = max(1, min(limit, 50_000))
    return filtered[safe_offset : safe_offset + safe_limit], total_filtered


def build_bbs_router(auth_dependency: Callable[..., Any] | None = None) -> APIRouter:
    """Create the /bbs router wired to the host app's auth dependency."""
    router = APIRouter(prefix="/bbs", tags=["BBS"])
    deps = [Depends(auth_dependency)] if auth_dependency is not None else []

    def _get_user_dep() -> Callable[..., Any]:
        if auth_dependency is not None:
            return auth_dependency

        def _anon() -> None:
            return None

        return _anon

    user_dep = _get_user_dep()

    @router.post("/analyze", response_model=BBSAnalyzeResponse)
    async def analyze_bbs_dxf(
        file: UploadFile = File(...),
        project_name: str = Form(""),
        unit_override: str = Form(""),
        scale_override: float = Form(1.0),
        notes: str = Form(""),
        include_entities: bool = Form(False),
        include_extraction: bool = Form(True),
        include_classification: bool = Form(True),
        user: dict[str, Any] | None = Depends(user_dep),
    ) -> BBSAnalyzeResponse:
        max_mb = int(os.environ.get("MAX_FILE_SIZE_MB", "50"))
        filename = file.filename or "drawing.dxf"
        suffix = Path(filename).suffix.lower()
        if suffix != ".dxf":
            raise BBSError(
                415,
                "unsupported_media_type",
                "Only .dxf files are supported",
                {"allowed_suffixes": [".dxf"]},
            )

        if not math.isfinite(scale_override) or scale_override <= 0:
            raise BBSError(
                422,
                "bbs_invalid_scale_override",
                "scale_override must be a positive finite number.",
                {"scale_override": scale_override},
            )

        raw_bytes = await file.read()
        if len(raw_bytes) > max_mb * 1024 * 1024:
            raise BBSError(
                413,
                "file_too_large",
                f"File exceeds {max_mb} MB limit",
                {"max_mb": max_mb},
            )

        clean_unit = unit_override.strip() or None
        try:
            inventory = await asyncio.to_thread(
                build_dxf_inventory,
                raw_bytes,
                filename,
                unit_override=clean_unit,
                scale_override=float(scale_override),
            )
            extraction = await asyncio.to_thread(extract_reinforcement, inventory)
            classification = await asyncio.to_thread(
                classify_and_associate, inventory, extraction
            )
            project = await asyncio.to_thread(
                create_project,
                raw_bytes=raw_bytes,
                file_name=filename,
                inventory=inventory,
                extraction=extraction,
                classification=classification,
                project_name=project_name.strip() or None,
                unit_override=clean_unit,
                scale_override=float(scale_override),
                notes=notes,
                actor=_actor_from_user(user),
            )
        except BBSError:
            raise
        except Exception as exc:
            raise BBSError(
                500,
                "bbs_analyze_failed",
                "BBS inventory analysis failed unexpectedly.",
                {"reason": str(exc)},
            ) from exc

        inv_summary = inventory.to_summary()
        readiness = compute_approval_readiness(inventory, extraction, classification)
        layers = inventory.layers
        blocks = inventory.blocks
        repeated_patterns = inventory.repeated_patterns
        text_preview = inventory.text_preview
        entities_out = inventory.entities if include_entities else None
        if not include_entities:
            inventory.entities.clear()
        del inventory, raw_bytes
        gc.collect()

        return BBSAnalyzeResponse(
            project=project,
            inventory_summary=inv_summary,
            layers=layers,
            blocks=blocks,
            repeated_patterns=repeated_patterns,
            text_preview=text_preview,
            extraction_summary=extraction.to_summary(),
            extraction=extraction if include_extraction else None,
            classification_summary=classification.to_summary(),
            classification=classification if include_classification else None,
            approval_readiness=readiness,
            entities=entities_out,
        )

    @router.get("/projects", response_model=BBSProjectListResponse, dependencies=deps)
    def list_bbs_projects() -> BBSProjectListResponse:
        return BBSProjectListResponse(projects=list_projects())

    @router.get("/projects/{project_id}", response_model=BBSProjectResponse, dependencies=deps)
    def get_bbs_project(
        project_id: str,
        include_entities: bool = Query(False),
        include_extraction: bool = Query(True),
        include_classification: bool = Query(True),
        space: str | None = Query(None),
        layer: str | None = Query(None),
        entity_type: str | None = Query(None),
        limit: int = Query(5000, ge=1, le=50_000),
        offset: int = Query(0, ge=0),
    ) -> BBSProjectResponse:
        project = load_project(project_id)
        inventory = load_inventory(project_id)
        extraction = load_extraction(project_id)
        classification = load_classification(project_id)
        entities_out: list[EntityRecord] | None = None
        filtered_count = 0
        if include_entities:
            entities_out, filtered_count = _filter_entities(
                inventory.entities,
                space=space,
                layer=layer,
                entity_type=entity_type,
                limit=limit,
                offset=offset,
            )
        return BBSProjectResponse(
            project=project,
            inventory_summary=inventory.to_summary(),
            layers=inventory.layers,
            blocks=inventory.blocks,
            repeated_patterns=inventory.repeated_patterns,
            text_preview=inventory.text_preview,
            extraction_summary=(
                extraction.to_summary() if extraction is not None else project.extraction_summary
            ),
            extraction=extraction if include_extraction else None,
            classification_summary=(
                classification.to_summary()
                if classification is not None
                else project.classification_summary
            ),
            classification=classification if include_classification else None,
            approval_readiness=compute_approval_readiness(inventory, extraction, classification),
            entities=entities_out,
            entities_total=len(inventory.entities),
            entities_filtered=filtered_count if include_entities else len(inventory.entities),
        )

    @router.put("/projects/{project_id}", response_model=BBSProjectResponse)
    def put_bbs_project(
        project_id: str,
        patch: BBSProjectUpdateRequest,
        include_entities: bool = Query(False),
        include_extraction: bool = Query(True),
        include_classification: bool = Query(True),
        user: dict[str, Any] | None = Depends(user_dep),
    ) -> BBSProjectResponse:
        project, inventory, extraction, classification = update_project(
            project_id,
            patch,
            actor=_actor_from_user(user),
        )
        return BBSProjectResponse(
            project=project,
            inventory_summary=inventory.to_summary(),
            layers=inventory.layers,
            blocks=inventory.blocks,
            repeated_patterns=inventory.repeated_patterns,
            text_preview=inventory.text_preview,
            extraction_summary=(
                extraction.to_summary() if extraction is not None else project.extraction_summary
            ),
            extraction=extraction if include_extraction else None,
            classification_summary=(
                classification.to_summary()
                if classification is not None
                else project.classification_summary
            ),
            classification=classification if include_classification else None,
            approval_readiness=compute_approval_readiness(inventory, extraction, classification),
            entities=inventory.entities if include_entities else None,
            entities_total=len(inventory.entities),
            entities_filtered=len(inventory.entities),
        )

    @router.post("/projects/{project_id}/calculate", response_model=BBSScheduleReport)
    def calculate_bbs_project(
        project_id: str,
        req: BBSCalculateRequest = BBSCalculateRequest(),
        user: dict[str, Any] | None = Depends(user_dep),
    ) -> BBSScheduleReport:
        project = load_project(project_id)
        inventory = load_inventory(project_id)
        extraction = load_extraction(project_id)
        classification = load_classification(project_id)
        if extraction is None or classification is None:
            raise BBSError(
                400,
                "bbs_project_incomplete",
                "Extraction and classification reports are required before calculation.",
            )

        is_prelim = False
        if project.status != "approved":
            if not req.allow_preliminary:
                readiness = compute_approval_readiness(inventory, extraction, classification)
                raise BBSError(
                    422,
                    "bbs_project_not_approved",
                    "BBS project must be approved before final calculation (or pass allow_preliminary=true for preliminary quantities).",
                    {"blockers": [b.model_dump() for b in readiness.blockers]},
                )
            is_prelim = True

        if req.rules is not None:
            rules = req.rules
        elif req.use_is_code_preset:
            rules = is_2502_456_preset()
        else:
            raise BBSError(
                422,
                "bbs_rules_required",
                "Explicit detailing rules are required (provide 'rules' with approved_by_user=true or set use_is_code_preset=true).",
            )

        schedule = calculate_bbs(
            project_id=project.id,
            project_name=project.name,
            file_name=project.file_name,
            extraction=extraction,
            classification=classification,
            rules=rules,
            is_preliminary=is_prelim,
        )
        save_schedule(project_id, schedule, actor=_actor_from_user(user), note=req.note)
        return schedule

    @router.get("/projects/{project_id}/schedule", response_model=BBSScheduleReport, dependencies=deps)
    def get_bbs_schedule(project_id: str) -> BBSScheduleReport:
        return load_schedule(project_id)

    def _safe_filename_stem(raw_name: str) -> str:
        stem = Path(raw_name or "bbs").stem
        cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-")
        return cleaned or "bbs"

    @router.post("/projects/{project_id}/optimize", response_model=StockOptimizationReport)
    def optimize_bbs_project(
        project_id: str,
        req: BBSOptimizeRequest = BBSOptimizeRequest(),
        user: dict[str, Any] | None = Depends(user_dep),
    ) -> StockOptimizationReport:
        schedule = load_schedule(project_id)
        report = optimize_stock_lengths(
            schedule,
            stock_length_m=req.stock_length_m,
            per_diameter_stock_length_m=req.per_diameter_stock_length_m,
            kerf_mm=req.kerf_mm,
        )
        save_optimization(project_id, report, actor=_actor_from_user(user), note=req.note)
        return report

    @router.get("/projects/{project_id}/optimization", response_model=StockOptimizationReport, dependencies=deps)
    def get_bbs_optimization(project_id: str) -> StockOptimizationReport:
        opt = load_optimization(project_id, required=True)
        assert opt is not None
        return opt

    @router.get("/projects/{project_id}/export/excel", dependencies=deps)
    def export_bbs_excel(
        project_id: str,
        include_optimization: bool = Query(True),
    ) -> Response:
        schedule = load_schedule(project_id)
        opt = load_optimization(project_id) if include_optimization else None
        xlsx_bytes = generate_bbs_excel(schedule, optimization=opt)
        fname = f"{_safe_filename_stem(schedule.project_name or schedule.file_name)}.bbs.xlsx"
        return Response(
            content=xlsx_bytes,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )

    @router.get("/projects/{project_id}/export/pdf", dependencies=deps)
    def export_bbs_pdf(
        project_id: str,
        include_optimization: bool = Query(True),
    ) -> Response:
        schedule = load_schedule(project_id)
        opt = load_optimization(project_id) if include_optimization else None
        pdf_bytes = generate_bbs_pdf(schedule, optimization=opt)
        fname = f"{_safe_filename_stem(schedule.project_name or schedule.file_name)}.bbs.pdf"
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )

    return router
