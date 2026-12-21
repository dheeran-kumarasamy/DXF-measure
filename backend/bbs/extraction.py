"""Phase 2 reinforcement extraction orchestrator.

Runs registered consultant-independent adapters in priority order, captures
drawing-wide structural notes, quarantines ambiguous text annotations, and
runs duplicate detection + text<->geometry reconciliation.

AI safety invariant:
  Deterministic parsing runs exclusively by default. Any future optional AI
  interpretation adapter must only inspect `ambiguous_annotations` and may
  never invent missing engineering quantities or bypass user confirmation.
"""
from __future__ import annotations

from collections import Counter

from bbs import BBS_SCHEMA_VERSION
from bbs.adapters import AdapterRegistry, create_default_adapter_registry
from bbs.models import (
    AmbiguousAnnotation,
    DXFInventory,
    ReinforcementCandidate,
    ReinforcementExtractionReport,
)
from bbs.reconciliation import reconcile_reinforcement_candidates
from bbs.text_rebar_parser import extract_drawing_general_notes


def extract_reinforcement(
    inventory: DXFInventory,
    *,
    registry: AdapterRegistry | None = None,
) -> ReinforcementExtractionReport:
    """Execute Phase 2 deterministic extraction and reconciliation on a DXFInventory."""
    active_registry = registry if registry is not None else create_default_adapter_registry()
    adapters_run = active_registry.list_adapters()
    adapter_outputs = active_registry.run_all(inventory)

    raw_candidates: list[ReinforcementCandidate] = []
    ambiguous: list[AmbiguousAnnotation] = []
    for item in adapter_outputs:
        if item.kind == "reinforcement_candidate" and "candidate" in item.payload:
            raw_candidates.append(ReinforcementCandidate.model_validate(item.payload["candidate"]))
        elif item.kind == "ambiguous_annotation" and "annotation" in item.payload:
            ambiguous.append(AmbiguousAnnotation.model_validate(item.payload["annotation"]))

    drawing_notes = extract_drawing_general_notes(inventory)
    reconciled, conflicts, dup_count, mixed_count = reconcile_reinforcement_candidates(
        raw_candidates, inventory
    )

    warnings: list[str] = []
    if inventory.units.effective_unit_to_mm is None:
        warnings.append(
            "Graphical reinforcement recognition skipped because drawing units are unresolved; "
            "provide unit_override before running geometry extraction."
        )
    if ambiguous:
        warnings.append(
            f"{len(ambiguous)} annotation(s) contain reinforcement hints but could not be parsed "
            "deterministically and were queued for manual review."
        )
    unresolved = sum(1 for c in conflicts if not c.resolved and c.severity in ("warning", "error"))
    if unresolved:
        warnings.append(
            f"{unresolved} warning/error conflict(s) detected during duplicate and text-geometry reconciliation."
        )

    status_counts = dict(sorted(Counter(c.status for c in reconciled).items()))
    rep_counts = dict(sorted(Counter(c.representation for c in reconciled).items()))

    return ReinforcementExtractionReport(
        schema_version=BBS_SCHEMA_VERSION,
        phase=2,
        adapters_run=adapters_run,
        candidates=reconciled,
        conflicts=conflicts,
        ambiguous_annotations=ambiguous,
        drawing_notes=drawing_notes,
        duplicates_merged_count=dup_count,
        mixed_reconciled_count=mixed_count,
        status_counts=status_counts,
        representation_counts=rep_counts,
        warnings=warnings,
    )
