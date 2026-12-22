"""File-based persistence for BBS projects (no database, no migrations).

Each project lives under `<BBS_STORAGE_DIR>/<project_id>/` with:
  - `source.dxf`          (immutable original upload for complete traceability)
  - `inventory.json`      (Phase 1 normalised DXF inventory)
  - `extraction.json`     (Phase 2 reinforcement extraction & reconciliation report)
  - `classification.json` (Phase 3 structural classification & association report)
  - `schedule.json`       (Phase 5 deterministic BBS calculation schedule)
  - `optimization.json`   (Phase 7 optional stock-length cutting optimisation)
  - `project.json`        (metadata, overrides, status, audit history)

All writes use temp-file + `os.replace` for atomic updates.
"""
from __future__ import annotations

import gc
import json
import os
import re
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bbs import BBS_CURRENT_PHASE
from bbs.dxf_inventory import build_dxf_inventory
from bbs.element_classifier import classify_and_associate
from bbs.errors import BBSError
from bbs.extraction import extract_reinforcement
from bbs.models import (
    AuditEntry,
    BBSScheduleReport,
    BBSProject,
    BBSProjectListItem,
    BBSProjectUpdateRequest,
    ClassificationReport,
    DXFInventory,
    ReinforcementExtractionReport,
    StockOptimizationReport,
)
from bbs.verification import apply_verification_patch

_PROJECT_ID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def get_storage_dir() -> Path:
    raw = os.environ.get("BBS_STORAGE_DIR", "").strip()
    if raw:
        return Path(raw).resolve()
    return (Path.cwd() / "uploads" / "bbs").resolve()


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def validate_project_id(project_id: str) -> str:
    pid = str(project_id or "").strip().lower()
    if not _PROJECT_ID_RE.match(pid):
        raise BBSError(
            400,
            "bbs_invalid_project_id",
            "Invalid BBS project ID format.",
            {"project_id": project_id},
        )
    return pid


def _project_dir(project_id: str) -> Path:
    pid = validate_project_id(project_id)
    root = get_storage_dir()
    candidate = (root / pid).resolve()
    if candidate.parent != root:
        raise BBSError(400, "bbs_invalid_project_id", "Project path escapes storage root.")
    return candidate


def _atomic_write_bytes(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(target.parent), prefix=f".{target.name}.")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp_path, target)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def _atomic_write_json(target: Path, payload: dict[str, Any]) -> None:
    """Stream compact JSON directly to disk to avoid holding duplicate large buffers in RAM."""
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(target.parent), prefix=f".{target.name}.")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp_path, target)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def _atomic_write_model_json(target: Path, model: Any) -> None:
    """Serialize a Pydantic model directly via pydantic-core without a model_dump() dict copy."""
    _atomic_write_bytes(target, model.model_dump_json().encode("utf-8"))


def create_project(
    *,
    raw_bytes: bytes,
    file_name: str,
    inventory: DXFInventory,
    extraction: ReinforcementExtractionReport | None = None,
    classification: ClassificationReport | None = None,
    project_name: str | None = None,
    unit_override: str | None = None,
    scale_override: float = 1.0,
    notes: str = "",
    actor: str = "anonymous",
) -> BBSProject:
    project_id = str(uuid.uuid4())
    pdir = _project_dir(project_id)
    now = _utc_now_iso()
    clean_name = (project_name or "").strip() or Path(file_name).stem or "Untitled BBS Project"
    clean_unit = (unit_override or "").strip().lower() or None

    ext_summary = extraction.to_summary() if extraction is not None else None
    cls_summary = classification.to_summary() if classification is not None else None
    needs_review = (
        inventory.units.status in ("inferred", "missing")
        or (
            ext_summary is not None
            and (
                ext_summary.unresolved_conflict_count > 0
                or ext_summary.ambiguous_annotation_count > 0
                or ext_summary.status_counts.get("missing", 0) > 0
            )
        )
        or (
            cls_summary is not None
            and (
                cls_summary.unassociated_candidate_count > 0
                or cls_summary.status_counts.get("missing", 0) > 0
            )
        )
    )
    status = "review_required" if needs_review else "inventory_ready"
    project = BBSProject(
        id=project_id,
        name=clean_name,
        file_name=file_name,
        file_sha256=inventory.file_sha256,
        file_size_bytes=inventory.file_size_bytes,
        phase=BBS_CURRENT_PHASE,
        status=status,
        created_at=now,
        updated_at=now,
        created_by=actor,
        unit_override=clean_unit,
        scale_override=float(scale_override or 1.0),
        notes=notes or "",
        metadata={},
        inventory_summary=inventory.to_summary(),
        extraction_summary=ext_summary,
        classification_summary=cls_summary,
        audit_history=[
            AuditEntry(
                timestamp=now,
                actor=actor,
                action="project_created",
                new_value={
                    "file_name": file_name,
                    "unit_name": inventory.units.unit_name,
                    "unit_status": inventory.units.status,
                    "scale_override": float(scale_override or 1.0),
                    "rebar_candidate_count": ext_summary.candidate_count if ext_summary else 0,
                    "conflict_count": ext_summary.conflict_count if ext_summary else 0,
                    "structural_element_count": cls_summary.element_count if cls_summary else 0,
                },
                note="Phase 1 inventory, Phase 2 extraction, and Phase 3 classification completed.",
            )
        ],
    )

    _atomic_write_bytes(pdir / "source.dxf", raw_bytes)
    _atomic_write_model_json(pdir / "inventory.json", inventory)
    if extraction is not None:
        _atomic_write_model_json(pdir / "extraction.json", extraction)
    if classification is not None:
        _atomic_write_model_json(pdir / "classification.json", classification)
    _atomic_write_model_json(pdir / "project.json", project)
    gc.collect()
    return project


def load_project(project_id: str) -> BBSProject:
    pdir = _project_dir(project_id)
    meta_path = pdir / "project.json"
    if not meta_path.is_file():
        raise BBSError(404, "bbs_project_not_found", f"BBS project '{project_id}' not found.")
    try:
        return BBSProject.model_validate_json(meta_path.read_bytes())
    except Exception as exc:
        raise BBSError(
            500,
            "bbs_project_corrupt",
            f"Could not load BBS project '{project_id}': {exc}",
        ) from exc


def load_inventory(project_id: str) -> DXFInventory:
    pdir = _project_dir(project_id)
    inv_path = pdir / "inventory.json"
    if not inv_path.is_file():
        raise BBSError(
            404,
            "bbs_inventory_not_found",
            f"Inventory for BBS project '{project_id}' not found.",
        )
    try:
        return DXFInventory.model_validate_json(inv_path.read_bytes())
    except Exception as exc:
        raise BBSError(
            500,
            "bbs_inventory_corrupt",
            f"Could not load inventory for BBS project '{project_id}': {exc}",
        ) from exc


def load_extraction(project_id: str) -> ReinforcementExtractionReport | None:
    pdir = _project_dir(project_id)
    ext_path = pdir / "extraction.json"
    if not ext_path.is_file():
        return None
    try:
        return ReinforcementExtractionReport.model_validate_json(ext_path.read_bytes())
    except Exception as exc:
        raise BBSError(
            500,
            "bbs_extraction_corrupt",
            f"Could not load extraction report for BBS project '{project_id}': {exc}",
        ) from exc


def load_classification(project_id: str) -> ClassificationReport | None:
    pdir = _project_dir(project_id)
    cls_path = pdir / "classification.json"
    if not cls_path.is_file():
        return None
    try:
        return ClassificationReport.model_validate_json(cls_path.read_bytes())
    except Exception as exc:
        raise BBSError(
            500,
            "bbs_classification_corrupt",
            f"Could not load classification report for BBS project '{project_id}': {exc}",
        ) from exc


def save_schedule(
    project_id: str,
    schedule: BBSScheduleReport,
    *,
    actor: str = "anonymous",
    note: str | None = None,
) -> BBSProject:
    pdir = _project_dir(project_id)
    project = load_project(project_id)
    now = _utc_now_iso()
    _atomic_write_json(pdir / "schedule.json", schedule.model_dump())
    project.schedule_summary = schedule.to_summary()
    project.phase = max(project.phase, 5)
    project.updated_at = now
    project.audit_history.append(
        AuditEntry(
            timestamp=now,
            actor=actor,
            action="bbs_calculated",
            new_value={
                "is_preliminary": schedule.is_preliminary,
                "bar_mark_count": schedule.complete_building_bbs.bar_mark_count,
                "total_weight_kg": round(schedule.complete_building_bbs.total_weight_kg, 4),
                "code_standard": schedule.rules_applied.code_standard,
            },
            note=note or "Deterministic BBS calculation completed.",
        )
    )
    _atomic_write_json(pdir / "project.json", project.model_dump())
    return project


def load_schedule(project_id: str) -> BBSScheduleReport:
    pdir = _project_dir(project_id)
    # Validate project exists first
    load_project(project_id)
    sch_path = pdir / "schedule.json"
    if not sch_path.is_file():
        raise BBSError(
            404,
            "bbs_schedule_not_calculated",
            f"BBS schedule has not been calculated yet for project '{project_id}'. Call POST /bbs/projects/{project_id}/calculate first.",
        )
    try:
        return BBSScheduleReport.model_validate_json(sch_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise BBSError(
            500,
            "bbs_schedule_corrupt",
            f"Could not load schedule for BBS project '{project_id}': {exc}",
        ) from exc


def save_optimization(
    project_id: str,
    optimization: StockOptimizationReport,
    *,
    actor: str = "anonymous",
    note: str | None = None,
) -> BBSProject:
    pdir = _project_dir(project_id)
    project = load_project(project_id)
    now = _utc_now_iso()
    _atomic_write_json(pdir / "optimization.json", optimization.model_dump())
    project.optimization_summary = optimization.to_summary()
    project.phase = max(project.phase, 7)
    project.updated_at = now
    project.audit_history.append(
        AuditEntry(
            timestamp=now,
            actor=actor,
            action="bbs_stock_optimized",
            new_value={
                "stock_length_m": optimization.default_stock_length_m,
                "kerf_mm": optimization.kerf_mm,
                "total_stock_bars_required": optimization.total_stock_bars_required,
                "overall_wastage_pct": round(optimization.overall_wastage_pct, 2),
            },
            note=note or "Optional stock-length cutting optimisation completed.",
        )
    )
    _atomic_write_json(pdir / "project.json", project.model_dump())
    return project


def load_optimization(project_id: str, *, required: bool = False) -> StockOptimizationReport | None:
    pdir = _project_dir(project_id)
    load_project(project_id)
    opt_path = pdir / "optimization.json"
    if not opt_path.is_file():
        if required:
            raise BBSError(
                404,
                "bbs_optimization_not_found",
                f"Stock-length optimisation has not been run yet for project '{project_id}'. Call POST /bbs/projects/{project_id}/optimize first.",
            )
        return None
    try:
        return StockOptimizationReport.model_validate_json(opt_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise BBSError(
            500,
            "bbs_optimization_corrupt",
            f"Could not load optimisation report for BBS project '{project_id}': {exc}",
        ) from exc


def list_projects() -> list[BBSProjectListItem]:
    root = get_storage_dir()
    if not root.exists():
        return []
    items: list[BBSProjectListItem] = []
    for child in sorted(root.iterdir()):
        if not child.is_dir() or not _PROJECT_ID_RE.match(child.name.lower()):
            continue
        meta_path = child / "project.json"
        if not meta_path.is_file():
            continue
        try:
            proj = BBSProject.model_validate_json(meta_path.read_text(encoding="utf-8"))
            inv_sum = proj.inventory_summary
            ext_sum = proj.extraction_summary
            cls_sum = proj.classification_summary
            items.append(
                BBSProjectListItem(
                    id=proj.id,
                    name=proj.name,
                    file_name=proj.file_name,
                    phase=proj.phase,
                    status=proj.status,
                    created_at=proj.created_at,
                    updated_at=proj.updated_at,
                    unit_name=inv_sum.units.unit_name,
                    unit_status=inv_sum.units.status,
                    layer_count=inv_sum.layer_count,
                    block_count=inv_sum.block_count,
                    model_entity_count=inv_sum.model_entity_count,
                    rebar_candidate_count=ext_sum.candidate_count if ext_sum else 0,
                    conflict_count=ext_sum.conflict_count if ext_sum else 0,
                    structural_element_count=cls_sum.element_count if cls_sum else 0,
                )
            )
        except Exception:
            continue
    items.sort(key=lambda item: item.updated_at, reverse=True)
    return items


def update_project(
    project_id: str,
    patch: BBSProjectUpdateRequest,
    *,
    actor: str = "anonymous",
) -> tuple[BBSProject, DXFInventory, ReinforcementExtractionReport | None, ClassificationReport | None]:
    pdir = _project_dir(project_id)
    project = load_project(project_id)
    inventory = load_inventory(project_id)
    extraction = load_extraction(project_id)
    classification = load_classification(project_id)
    now = _utc_now_iso()
    fields_set = patch.model_fields_set
    renormalize = False

    if "name" in fields_set and patch.name is not None:
        new_name = patch.name.strip()
        if not new_name:
            raise BBSError(422, "bbs_invalid_name", "Project name cannot be empty.")
        if new_name != project.name:
            project.audit_history.append(
                AuditEntry(
                    timestamp=now,
                    actor=actor,
                    action="field_updated",
                    field="name",
                    old_value=project.name,
                    new_value=new_name,
                )
            )
            project.name = new_name

    if "notes" in fields_set and patch.notes is not None and patch.notes != project.notes:
        project.audit_history.append(
            AuditEntry(
                timestamp=now,
                actor=actor,
                action="field_updated",
                field="notes",
                old_value=project.notes,
                new_value=patch.notes,
            )
        )
        project.notes = patch.notes

    if "metadata" in fields_set and patch.metadata is not None:
        project.audit_history.append(
            AuditEntry(
                timestamp=now,
                actor=actor,
                action="metadata_updated",
                field="metadata",
                old_value=project.metadata,
                new_value=patch.metadata,
            )
        )
        project.metadata = patch.metadata

    if "unit_override" in fields_set:
        norm_unit = (patch.unit_override or "").strip().lower() or None
        if norm_unit != project.unit_override:
            project.audit_history.append(
                AuditEntry(
                    timestamp=now,
                    actor=actor,
                    action="unit_override_updated",
                    field="unit_override",
                    old_value=project.unit_override,
                    new_value=norm_unit,
                )
            )
            project.unit_override = norm_unit
            renormalize = True

    if "scale_override" in fields_set and patch.scale_override is not None:
        new_scale = float(patch.scale_override)
        if new_scale != project.scale_override:
            project.audit_history.append(
                AuditEntry(
                    timestamp=now,
                    actor=actor,
                    action="scale_override_updated",
                    field="scale_override",
                    old_value=project.scale_override,
                    new_value=new_scale,
                )
            )
            project.scale_override = new_scale
            renormalize = True

    if renormalize:
        src_path = pdir / "source.dxf"
        if not src_path.is_file():
            raise BBSError(
                404,
                "bbs_source_dxf_missing",
                "Stored source.dxf is missing; cannot re-normalise inventory.",
            )
        inventory = build_dxf_inventory(
            src_path.read_bytes(),
            project.file_name,
            unit_override=project.unit_override,
            scale_override=project.scale_override,
        )
        extraction = extract_reinforcement(inventory)
        classification = classify_and_associate(inventory, extraction)
        ext_summary = extraction.to_summary()
        cls_summary = classification.to_summary()
        project.inventory_summary = inventory.to_summary()
        project.extraction_summary = ext_summary
        project.classification_summary = cls_summary
        project.phase = BBS_CURRENT_PHASE
        needs_review = (
            inventory.units.status in ("inferred", "missing")
            or (
                ext_summary.unresolved_conflict_count > 0
                or ext_summary.ambiguous_annotation_count > 0
                or ext_summary.status_counts.get("missing", 0) > 0
            )
            or (
                cls_summary.unassociated_candidate_count > 0
                or cls_summary.status_counts.get("missing", 0) > 0
            )
        )
        project.status = "review_required" if needs_review else "inventory_ready"
        project.audit_history.append(
            AuditEntry(
                timestamp=now,
                actor=actor,
                action="inventory_renormalized",
                new_value={
                    "unit_name": inventory.units.unit_name,
                    "unit_status": inventory.units.status,
                    "effective_unit_to_mm": inventory.units.effective_unit_to_mm,
                    "rebar_candidate_count": ext_summary.candidate_count,
                    "structural_element_count": cls_summary.element_count,
                },
            )
        )
        _atomic_write_model_json(pdir / "inventory.json", inventory)
        _atomic_write_model_json(pdir / "extraction.json", extraction)
        _atomic_write_model_json(pdir / "classification.json", classification)

    ext_changed, cls_changed = apply_verification_patch(
        project=project,
        inventory=inventory,
        extraction=extraction,
        classification=classification,
        patch=patch,
        actor=actor,
        now=now,
    )
    if ext_changed and extraction is not None:
        _atomic_write_json(pdir / "extraction.json", extraction.model_dump())
    if cls_changed and classification is not None:
        _atomic_write_json(pdir / "classification.json", classification.model_dump())

    project.updated_at = now
    _atomic_write_json(pdir / "project.json", project.model_dump())
    return project, inventory, extraction, classification
