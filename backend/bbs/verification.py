"""Verification mutation service and approval gate for BBS (Phase 4).

Enforces the core engineering integrity rules:
  - Every manual edit, addition, rejection, and resolution preserves original
    SourceReference entries and appends an immutable AuditEntry.
  - Three explicit statuses: `confirmed`, `inferred`, `missing`.
  - Final BBS approval (`status="approved"`) is strictly BLOCKED while any
    mandatory detail remains unresolved (unconfirmed units, open warning/error
    conflicts, ambiguous annotations, inferred/missing active candidates,
    missing mandatory bar fields, unassociated active candidates, or missing
    element floor/section metadata).
  - Any subsequent edit revokes `approved` status back to `review_required`.
"""
from __future__ import annotations

import uuid
from collections import Counter
from typing import Any

from bbs.errors import BBSError
from bbs.models import (
    ApprovalBlocker,
    ApprovalReadiness,
    AuditEntry,
    BBSProject,
    BBSProjectUpdateRequest,
    ClassificationReport,
    DXFInventory,
    ExtractedFieldProvenance,
    RebarAssociation,
    ReinforcementCandidate,
    ReinforcementExtractionReport,
    SourceReference,
)


def _compute_candidate_missing(cand: ReinforcementCandidate) -> list[str]:
    missing: list[str] = []
    if cand.diameter_mm is None:
        missing.append("diameter_mm")
    if cand.quantity is None and cand.spacing_mm is None:
        missing.append("quantity_or_spacing")
    if not cand.dimensions_mm and not cand.segments_mm:
        missing.append("cutting_dimensions")
    return missing


def _recompute_extraction_counts(extraction: ReinforcementExtractionReport) -> None:
    active = [c for c in extraction.candidates if not c.rejected]
    extraction.status_counts = dict(sorted(Counter(c.status for c in active).items()))
    extraction.representation_counts = dict(
        sorted(Counter(c.representation for c in active).items())
    )


def _recompute_classification_counts(
    classification: ClassificationReport,
    extraction: ReinforcementExtractionReport,
) -> None:
    active_ids = {c.id for c in extraction.candidates if not c.rejected}
    classification.associations = [
        a for a in classification.associations if a.candidate_id in active_ids
    ]
    classification.unassociated_candidate_ids = [
        cid for cid in classification.unassociated_candidate_ids if cid in active_ids
    ]
    for el in classification.elements:
        el.associated_candidate_ids = [
            cid for cid in el.associated_candidate_ids if cid in active_ids
        ]
        missing: list[str] = []
        if not el.dimensions_mm:
            missing.append("section_dimensions")
        elif el.element_type in ("column", "footing", "beam", "plinth_beam") and not (
            "depth_mm" in el.dimensions_mm
            or "height_mm" in el.dimensions_mm
            or "diameter_mm" in el.dimensions_mm
        ):
            missing.append("element_depth_or_height")
        elif el.element_type in ("slab", "retaining_wall") and "thickness_mm" not in el.dimensions_mm:
            missing.append("element_thickness")
        if el.floor_status == "missing" or el.floor_level == "UNASSIGNED":
            missing.append("floor_level")
        if not el.associated_candidate_ids:
            missing.append("reinforcement_entries")
        el.missing_details = missing

    classification.element_type_counts = dict(
        sorted(Counter(e.element_type for e in classification.elements).items())
    )
    classification.floor_counts = dict(
        sorted(Counter(e.floor_level for e in classification.elements).items())
    )
    classification.association_method_counts = dict(
        sorted(Counter(a.method for a in classification.associations).items())
    )
    classification.status_counts = dict(
        sorted(Counter(e.status for e in classification.elements).items())
    )


def _reassign_candidate_to_element(
    cand: ReinforcementCandidate,
    element_id: str,
    classification: ClassificationReport,
    *,
    actor: str,
    now: str,
) -> None:
    target = next((e for e in classification.elements if e.id == element_id), None)
    if target is None:
        raise BBSError(
            404,
            "bbs_element_not_found",
            f"Structural element '{element_id}' not found.",
        )

    for el in classification.elements:
        if cand.id in el.associated_candidate_ids:
            el.associated_candidate_ids = [x for x in el.associated_candidate_ids if x != cand.id]

    classification.associations = [
        a for a in classification.associations if a.candidate_id != cand.id
    ]
    classification.unassociated_candidate_ids = [
        cid for cid in classification.unassociated_candidate_ids if cid != cand.id
    ]

    target.associated_candidate_ids.append(cand.id)
    cand.element_ref = target.mark or cand.element_ref
    classification.associations.append(
        RebarAssociation(
            candidate_id=cand.id,
            element_id=target.id,
            element_mark=target.mark,
            element_type=target.element_type,
            method="manual",
            confidence=1.0,
            status="confirmed",
            distance_mm=0.0,
            reason=f"Manually assigned by {actor}.",
            source_uids=[r.uid for r in cand.source_refs],
        )
    )
    cand.verification_history.append(
        AuditEntry(
            timestamp=now,
            actor=actor,
            action="reassigned_element",
            field="element_id",
            new_value=target.id,
            note=f"Assigned to {target.mark or target.element_type}.",
        )
    )


def compute_approval_readiness(
    inventory: DXFInventory,
    extraction: ReinforcementExtractionReport | None,
    classification: ClassificationReport | None,
) -> ApprovalReadiness:
    """Compute exact blockers preventing final BBS approval."""
    blockers: list[ApprovalBlocker] = []

    if inventory.units.status != "confirmed":
        blockers.append(
            ApprovalBlocker(
                code="units_unconfirmed",
                category="units",
                message=(
                    f"Drawing units are '{inventory.units.status}' "
                    f"({inventory.units.unit_name}); confirm unit_override before approving."
                ),
            )
        )

    active_cands: list[ReinforcementCandidate] = []
    rejected_count = 0
    confirmed_count = 0
    inferred_count = 0
    missing_count = 0

    if extraction is not None:
        rejected_count = sum(1 for c in extraction.candidates if c.rejected)
        active_cands = [c for c in extraction.candidates if not c.rejected]
        confirmed_count = sum(1 for c in active_cands if c.status == "confirmed")
        inferred_count = sum(1 for c in active_cands if c.status == "inferred")
        missing_count = sum(1 for c in active_cands if c.status == "missing")

        open_conflicts = [
            c for c in extraction.conflicts if not c.resolved and c.severity in ("warning", "error")
        ]
        if open_conflicts:
            blockers.append(
                ApprovalBlocker(
                    code="unresolved_conflicts",
                    category="conflict",
                    message=f"{len(open_conflicts)} warning/error reconciliation conflict(s) remain unresolved.",
                    target_ids=[c.id for c in open_conflicts],
                )
            )

        open_ambiguous = [a for a in extraction.ambiguous_annotations if not a.resolved]
        if open_ambiguous:
            blockers.append(
                ApprovalBlocker(
                    code="unresolved_ambiguous_annotations",
                    category="ambiguous",
                    message=f"{len(open_ambiguous)} ambiguous reinforcement annotation(s) remain unreviewed.",
                    target_ids=[a.uid for a in open_ambiguous],
                )
            )

        missing_cands = [c for c in active_cands if c.status == "missing" or _compute_candidate_missing(c)]
        if missing_cands:
            blockers.append(
                ApprovalBlocker(
                    code="missing_reinforcement_details",
                    category="candidate",
                    message=(
                        f"{len(missing_cands)} active reinforcement entry(ies) have missing mandatory "
                        "details (diameter, quantity/spacing, or cutting dimensions)."
                    ),
                    target_ids=[c.id for c in missing_cands],
                )
            )

        inferred_only = [
            c for c in active_cands if c.status == "inferred" and not _compute_candidate_missing(c)
        ]
        if inferred_only:
            blockers.append(
                ApprovalBlocker(
                    code="unapproved_inferred_candidates",
                    category="candidate",
                    message=(
                        f"{len(inferred_only)} inferred reinforcement entry(ies) require explicit "
                        "approval or rejection."
                    ),
                    target_ids=[c.id for c in inferred_only],
                )
            )

    if classification is not None:
        active_ids = {c.id for c in active_cands}
        unassoc = [cid for cid in classification.unassociated_candidate_ids if cid in active_ids]
        if unassoc:
            blockers.append(
                ApprovalBlocker(
                    code="unassociated_reinforcement",
                    category="association",
                    message=(
                        f"{len(unassoc)} active reinforcement entry(ies) are not assigned to any "
                        "structural element."
                    ),
                    target_ids=unassoc,
                )
            )

        missing_els = [
            e
            for e in classification.elements
            if e.status == "missing" or e.floor_status == "missing" or e.floor_level == "UNASSIGNED"
        ]
        if missing_els:
            blockers.append(
                ApprovalBlocker(
                    code="incomplete_elements",
                    category="element",
                    message=(
                        f"{len(missing_els)} structural element(s) are missing geometry or floor-level assignment."
                    ),
                    target_ids=[e.id for e in missing_els],
                )
            )

    return ApprovalReadiness(
        can_approve=len(blockers) == 0,
        blocker_count=len(blockers),
        blockers=blockers,
        confirmed_candidate_count=confirmed_count,
        inferred_candidate_count=inferred_count,
        missing_candidate_count=missing_count,
        rejected_candidate_count=rejected_count,
    )


def apply_verification_patch(
    *,
    project: BBSProject,
    inventory: DXFInventory,
    extraction: ReinforcementExtractionReport | None,
    classification: ClassificationReport | None,
    patch: BBSProjectUpdateRequest,
    actor: str,
    now: str,
) -> tuple[bool, bool]:
    """Mutate extraction/classification in-place based on verification patch.

    Returns (extraction_changed, classification_changed).
    """
    ext_changed = False
    cls_changed = False
    any_data_edit = False

    if patch.candidate_updates:
        if extraction is None:
            raise BBSError(400, "bbs_no_extraction", "Extraction report not available for this project.")
        by_id = {c.id: c for c in extraction.candidates}
        for upd in patch.candidate_updates:
            cand = by_id.get(upd.id)
            if cand is None:
                raise BBSError(404, "bbs_candidate_not_found", f"Candidate '{upd.id}' not found.")
            uset = upd.model_fields_set
            for fld in (
                "bar_mark",
                "element_ref",
                "diameter_mm",
                "diameter_grade",
                "quantity",
                "spacing_mm",
                "stirrup_legs",
                "role",
                "placement_zone",
                "shape_hint",
                "dimensions_mm",
                "segments_mm",
                "hook_bend",
                "lap_anchorage",
            ):
                if fld not in uset:
                    continue
                old_val = getattr(cand, fld)
                new_val = getattr(upd, fld)
                if new_val == old_val:
                    continue
                setattr(cand, fld, new_val)
                cand.field_status[fld] = ExtractedFieldProvenance(
                    status="confirmed",
                    source_uids=[r.uid for r in cand.source_refs],
                    raw_token=str(new_val) if new_val is not None else None,
                    note=upd.note or f"Updated manually by {actor}.",
                )
                entry = AuditEntry(
                    timestamp=now,
                    actor=actor,
                    action="candidate_edited",
                    field=fld,
                    old_value=old_val.model_dump() if hasattr(old_val, "model_dump") else old_val,
                    new_value=new_val.model_dump() if hasattr(new_val, "model_dump") else new_val,
                    note=upd.note,
                )
                cand.verification_history.append(entry)
                project.audit_history.append(
                    AuditEntry(
                        timestamp=now,
                        actor=actor,
                        action="candidate_edited",
                        field=f"{cand.id}.{fld}",
                        old_value=entry.old_value,
                        new_value=entry.new_value,
                        note=upd.note,
                    )
                )
                ext_changed = True
                any_data_edit = True

            if "element_id" in uset and upd.element_id:
                if classification is None:
                    raise BBSError(400, "bbs_no_classification", "Classification report not available.")
                _reassign_candidate_to_element(
                    cand, upd.element_id, classification, actor=actor, now=now
                )
                cls_changed = True
                ext_changed = True
                any_data_edit = True

            cand.missing_mandatory_fields = _compute_candidate_missing(cand)
            if "status" in uset and upd.status is not None:
                if upd.status == "confirmed" and cand.missing_mandatory_fields:
                    raise BBSError(
                        422,
                        "bbs_missing_mandatory_fields",
                        f"Cannot confirm '{cand.id}' while mandatory fields are missing: {cand.missing_mandatory_fields}",
                        {"candidate_id": cand.id, "missing_fields": cand.missing_mandatory_fields},
                    )
                if cand.status != upd.status:
                    old_st = cand.status
                    cand.status = upd.status
                    cand.verification_history.append(
                        AuditEntry(
                            timestamp=now,
                            actor=actor,
                            action="status_updated",
                            field="status",
                            old_value=old_st,
                            new_value=upd.status,
                            note=upd.note,
                        )
                    )
                    ext_changed = True
                    any_data_edit = True
            elif cand.missing_mandatory_fields:
                cand.status = "missing"
            elif ext_changed and cand.status == "missing":
                cand.status = "inferred"

    if patch.manual_candidates:
        if extraction is None:
            raise BBSError(400, "bbs_no_extraction", "Extraction report not available for this project.")
        for m in patch.manual_candidates:
            mid = f"rebar:manual:{uuid.uuid4().hex[:10]}"
            sref = SourceReference(
                uid=f"manual:{mid}",
                handle=None,
                entity_type="MANUAL",
                space="model",
                layer=m.layer or "MANUAL",
            )
            cand = ReinforcementCandidate(
                id=mid,
                representation="manual",
                adapter_name="manual_user_entry",
                raw_text=m.note,
                bar_mark=m.bar_mark,
                element_ref=m.element_ref,
                diameter_mm=m.diameter_mm,
                diameter_grade=m.diameter_grade,
                quantity=m.quantity,
                spacing_mm=m.spacing_mm,
                stirrup_legs=m.stirrup_legs,
                role=m.role,
                placement_zone=m.placement_zone,
                shape_hint=m.shape_hint,
                dimensions_mm=dict(m.dimensions_mm or {}),
                segments_mm=list(m.segments_mm or []),
                hook_bend=m.hook_bend,
                lap_anchorage=m.lap_anchorage,
                layer=m.layer or "MANUAL",
                confidence=1.0,
                source_refs=[sref],
                verification_history=[
                    AuditEntry(
                        timestamp=now,
                        actor=actor,
                        action="manual_candidate_added",
                        new_value={"diameter_mm": m.diameter_mm, "quantity": m.quantity, "spacing_mm": m.spacing_mm},
                        note=m.note,
                    )
                ],
            )
            cand.missing_mandatory_fields = _compute_candidate_missing(cand)
            cand.status = "missing" if cand.missing_mandatory_fields else "confirmed"
            extraction.candidates.append(cand)
            project.audit_history.append(
                AuditEntry(
                    timestamp=now,
                    actor=actor,
                    action="manual_candidate_added",
                    field=mid,
                    new_value={"diameter_mm": m.diameter_mm, "element_id": m.element_id, "element_ref": m.element_ref},
                    note=m.note,
                )
            )
            ext_changed = True
            any_data_edit = True

            if classification is not None:
                if m.element_id:
                    _reassign_candidate_to_element(
                        cand, m.element_id, classification, actor=actor, now=now
                    )
                elif m.element_ref:
                    el = next(
                        (e for e in classification.elements if (e.mark or "").upper() == m.element_ref.upper()),
                        None,
                    )
                    if el is not None:
                        _reassign_candidate_to_element(
                            cand, el.id, classification, actor=actor, now=now
                        )
                    else:
                        classification.unassociated_candidate_ids.append(cand.id)
                else:
                    classification.unassociated_candidate_ids.append(cand.id)
                cls_changed = True

    if patch.candidate_actions:
        if extraction is None:
            raise BBSError(400, "bbs_no_extraction", "Extraction report not available for this project.")
        by_id = {c.id: c for c in extraction.candidates}
        for act in patch.candidate_actions:
            cand = by_id.get(act.id)
            if cand is None:
                raise BBSError(404, "bbs_candidate_not_found", f"Candidate '{act.id}' not found.")
            if act.action == "approve":
                missing = _compute_candidate_missing(cand)
                cand.missing_mandatory_fields = missing
                if missing:
                    raise BBSError(
                        422,
                        "bbs_missing_mandatory_fields",
                        f"Cannot approve '{cand.id}' while mandatory fields are missing: {missing}",
                        {"candidate_id": cand.id, "missing_fields": missing},
                    )
                cand.rejected = False
                cand.rejection_note = None
                cand.status = "confirmed"
            elif act.action == "reject":
                cand.rejected = True
                cand.rejection_note = act.note or "Rejected during review."
            elif act.action == "restore":
                cand.rejected = False
                cand.rejection_note = None
                missing = _compute_candidate_missing(cand)
                cand.missing_mandatory_fields = missing
                cand.status = "missing" if missing else "inferred"
            elif act.action == "mark_missing":
                cand.rejected = False
                cand.status = "missing"

            entry = AuditEntry(
                timestamp=now,
                actor=actor,
                action=f"candidate_{act.action}",
                field=cand.id,
                new_value={"status": cand.status, "rejected": cand.rejected},
                note=act.note,
            )
            cand.verification_history.append(entry)
            project.audit_history.append(entry)
            ext_changed = True
            cls_changed = True
            any_data_edit = True

    if patch.element_updates:
        if classification is None:
            raise BBSError(400, "bbs_no_classification", "Classification report not available.")
        el_by_id = {e.id: e for e in classification.elements}
        for eupd in patch.element_updates:
            el = el_by_id.get(eupd.id)
            if el is None:
                raise BBSError(404, "bbs_element_not_found", f"Element '{eupd.id}' not found.")
            eset = eupd.model_fields_set
            for fld in ("mark", "element_type", "floor_level", "instance_count", "dimensions_mm", "status"):
                if fld not in eset or getattr(eupd, fld) is None:
                    continue
                old_v = getattr(el, fld)
                new_v = getattr(eupd, fld)
                if fld == "floor_level":
                    new_v = str(new_v).strip().upper()
                    el.floor_status = "missing" if new_v == "UNASSIGNED" or not new_v else "confirmed"
                elif fld == "instance_count":
                    el.instance_count_status = "confirmed"
                if old_v != new_v:
                    setattr(el, fld, new_v)
                    entry = AuditEntry(
                        timestamp=now,
                        actor=actor,
                        action="element_edited",
                        field=f"{el.id}.{fld}",
                        old_value=old_v,
                        new_value=new_v,
                        note=eupd.note,
                    )
                    el.verification_history.append(entry)
                    project.audit_history.append(entry)
                    cls_changed = True
                    any_data_edit = True

    if patch.conflict_resolutions:
        if extraction is None:
            raise BBSError(400, "bbs_no_extraction", "Extraction report not available.")
        conf_by_id = {c.id: c for c in extraction.conflicts}
        for cr in patch.conflict_resolutions:
            conf = conf_by_id.get(cr.id)
            if conf is None:
                raise BBSError(404, "bbs_conflict_not_found", f"Conflict '{cr.id}' not found.")
            conf.resolved = cr.resolved
            conf.resolution_note = cr.resolution_note
            project.audit_history.append(
                AuditEntry(
                    timestamp=now,
                    actor=actor,
                    action="conflict_resolved" if cr.resolved else "conflict_reopened",
                    field=conf.id,
                    new_value=cr.resolved,
                    note=cr.resolution_note,
                )
            )
            ext_changed = True
            any_data_edit = True

    if patch.ambiguous_resolutions:
        if extraction is None:
            raise BBSError(400, "bbs_no_extraction", "Extraction report not available.")
        amb_by_uid = {a.uid: a for a in extraction.ambiguous_annotations}
        for ar in patch.ambiguous_resolutions:
            amb = amb_by_uid.get(ar.uid)
            if amb is None:
                raise BBSError(404, "bbs_ambiguous_not_found", f"Ambiguous annotation '{ar.uid}' not found.")
            amb.resolved = ar.resolved
            amb.resolution_note = ar.resolution_note
            project.audit_history.append(
                AuditEntry(
                    timestamp=now,
                    actor=actor,
                    action="ambiguous_resolved" if ar.resolved else "ambiguous_reopened",
                    field=amb.uid,
                    new_value=ar.resolved,
                    note=ar.resolution_note,
                )
            )
            ext_changed = True
            any_data_edit = True

    if extraction is not None and ext_changed:
        _recompute_extraction_counts(extraction)
        project.extraction_summary = extraction.to_summary()

    if classification is not None and extraction is not None and (cls_changed or ext_changed):
        _recompute_classification_counts(classification, extraction)
        project.classification_summary = classification.to_summary()

    # Enforce approval gate if caller requested status="approved"
    if patch.status == "approved":
        readiness = compute_approval_readiness(inventory, extraction, classification)
        if not readiness.can_approve:
            raise BBSError(
                422,
                "bbs_approval_blocked",
                f"Cannot approve BBS: {readiness.blocker_count} unresolved blocker(s) remain.",
                {"blockers": [b.model_dump() for b in readiness.blockers]},
            )
        project.status = "approved"
        project.audit_history.append(
            AuditEntry(
                timestamp=now,
                actor=actor,
                action="bbs_approved",
                field="status",
                new_value="approved",
                note="All mandatory details verified and conflicts resolved.",
            )
        )
    elif patch.status is not None and patch.status != project.status:
        project.status = patch.status
        project.audit_history.append(
            AuditEntry(
                timestamp=now,
                actor=actor,
                action="status_updated",
                field="status",
                new_value=patch.status,
            )
        )
    elif any_data_edit and project.status == "approved":
        project.status = "review_required"
        project.audit_history.append(
            AuditEntry(
                timestamp=now,
                actor=actor,
                action="approval_revoked_on_edit",
                field="status",
                old_value="approved",
                new_value="review_required",
                note="Project modified after approval; re-approval required.",
            )
        )

    return ext_changed, cls_changed
