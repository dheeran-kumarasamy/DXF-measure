"""Duplicate detection and text-to-geometry reconciliation (BBS Phase 2).

Combines reinforcement candidates emitted by independent text & geometry
adapters without silently discarding discrepancies:
  - Exact duplicates (copy-pasted identical text or overlapping identical shapes)
    are merged while retaining every SourceReference.
  - Text + geometry candidates linked by LEADER lines or spatial proximity are
    reconciled into `representation="mixed"` records.
  - Disagreements in quantity, diameter, spacing, shape, or bar length emit
    explicit `ReconciliationConflict` records and mark the candidate `inferred`
    so mandatory engineering review is triggered before final approval.
"""
from __future__ import annotations

import hashlib
import math
from typing import Any

from bbs.models import (
    DXFInventory,
    ReconciliationConflict,
    ReinforcementCandidate,
    SourceReference,
)

_DUP_POS_TOL_MM = 15.0
_DUP_DIM_TOL_MM = 5.0
_PAIR_MAX_DIST_MM = 1200.0
_LEADER_END_TOL_MM = 250.0


def _dist(a: list[float] | None, b: list[float] | None) -> float:
    if not a or not b or len(a) < 2 or len(b) < 2:
        return float("inf")
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _conflict_id(kind: str, cids: list[str]) -> str:
    h = hashlib.sha1(f"{kind}|{'|'.join(sorted(cids))}".encode("utf-8")).hexdigest()[:10]
    return f"conf:{kind}:{h}"


def _merge_source_refs(dst: list[SourceReference], src: list[SourceReference]) -> list[SourceReference]:
    seen = {r.uid for r in dst}
    out = list(dst)
    for r in src:
        if r.uid not in seen:
            seen.add(r.uid)
            out.append(r)
    return out


def _deduplicate_candidates(
    candidates: list[ReinforcementCandidate],
) -> tuple[list[ReinforcementCandidate], list[ReconciliationConflict], int]:
    kept: list[ReinforcementCandidate] = []
    conflicts: list[ReconciliationConflict] = []
    merged_count = 0
    cell = 20.0
    spatial: dict[tuple[str, str, int, int], list[tuple[int, ReinforcementCandidate]]] = {}
    no_anchor: dict[tuple[str, str], list[tuple[int, ReinforcementCandidate]]] = {}

    for cand in candidates:
        matched_idx: int | None = None
        anchor = cand.anchor_xy_mm
        has_anchor = (
            anchor is not None
            and len(anchor) >= 2
            and math.isfinite(anchor[0])
            and math.isfinite(anchor[1])
        )
        if has_anchor:
            assert anchor is not None
            ix = math.floor(anchor[0] / cell)
            iy = math.floor(anchor[1] / cell)
            pool: list[tuple[int, ReinforcementCandidate]] = []
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    pool.extend(spatial.get((cand.representation, cand.layer, ix + dx, iy + dy), ()))
            if len(pool) > 1:
                pool.sort(key=lambda pair: pair[0])
        else:
            pool = no_anchor.get((cand.representation, cand.layer), [])

        for idx, existing in pool:
            if _dist(existing.anchor_xy_mm, cand.anchor_xy_mm) > _DUP_POS_TOL_MM:
                continue

            if cand.representation == "text":
                same_text = (
                    (existing.raw_text or "").strip().upper() == (cand.raw_text or "").strip().upper()
                    and existing.diameter_mm == cand.diameter_mm
                    and existing.quantity == cand.quantity
                    and existing.spacing_mm == cand.spacing_mm
                )
                if same_text:
                    matched_idx = idx
                    break
            elif cand.representation == "geometry":
                if existing.shape_hint != cand.shape_hint:
                    continue
                if existing.quantity != cand.quantity:
                    continue
                ek = set(existing.dimensions_mm.keys()) & set(cand.dimensions_mm.keys())
                if not ek:
                    continue
                if all(abs(existing.dimensions_mm[k] - cand.dimensions_mm[k]) <= _DUP_DIM_TOL_MM for k in ek):
                    matched_idx = idx
                    break

        if matched_idx is None:
            new_idx = len(kept)
            kept.append(cand)
            if has_anchor:
                assert anchor is not None
                key = (cand.representation, cand.layer, math.floor(anchor[0] / cell), math.floor(anchor[1] / cell))
                spatial.setdefault(key, []).append((new_idx, cand))
            else:
                no_anchor.setdefault((cand.representation, cand.layer), []).append((new_idx, cand))
            continue

        existing = kept[matched_idx]
        existing.source_refs = _merge_source_refs(existing.source_refs, cand.source_refs)
        merged_count += 1
        sev = "info" if cand.representation == "text" else "warning"
        conflicts.append(
            ReconciliationConflict(
                id=_conflict_id("dup", [existing.id, cand.id]),
                conflict_type="duplicate_exact",
                severity=sev,
                message=(
                    f"Merged duplicate {cand.representation} reinforcement entity "
                    f"('{cand.raw_text or cand.shape_hint}') on layer '{cand.layer}'."
                ),
                candidate_ids=[existing.id, cand.id],
                source_uids=[r.uid for r in existing.source_refs],
                details={"merged_into": existing.id},
            )
        )

    return kept, conflicts, merged_count


def _extract_leader_links(inventory: DXFInventory) -> list[tuple[list[float], list[float]]]:
    links: list[tuple[list[float], list[float]]] = []
    for ent in inventory.entities:
        if ent.entity_type != "LEADER" or ent.space not in ("model", "block_instance"):
            continue
        pts = ent.geometry.get("points_mm") or []
        if len(pts) >= 2:
            links.append((pts[0], pts[-1]))
    return links


def _are_leader_linked(
    txt_anchor: list[float] | None,
    geo_anchor: list[float] | None,
    leader_links: list[tuple[list[float], list[float]]],
) -> bool:
    if not txt_anchor or not geo_anchor or not leader_links:
        return False
    for p0, p1 in leader_links:
        if (
            (_dist(txt_anchor, p0) <= _LEADER_END_TOL_MM and _dist(geo_anchor, p1) <= _LEADER_END_TOL_MM)
            or (_dist(txt_anchor, p1) <= _LEADER_END_TOL_MM and _dist(geo_anchor, p0) <= _LEADER_END_TOL_MM)
        ):
            return True
    return False


def _is_pair_compatible(txt: ReinforcementCandidate, geo: ReinforcementCandidate) -> bool:
    t_is_stir = txt.role in ("stirrup", "tie", "crosstie") or txt.shape_hint in (
        "rectangular_stirrup",
        "circular_stirrup",
    )
    g_is_stir = geo.shape_hint in ("rectangular_stirrup", "circular_stirrup")
    if t_is_stir and g_is_stir:
        return True
    if not t_is_stir and not g_is_stir:
        # Longitudinal text vs dots, OR bar text vs open polyline/parallel array
        if geo.shape_hint == "dot_section":
            # A both-ways / distribution spacing callout (e.g. footing mesh "T12@150 B/W")
            # should NOT consume a column's longitudinal dot cluster.
            if txt.quantity is None and (
                txt.placement_zone == "both_ways"
                or txt.role in ("distribution", "temperature")
                or txt.spacing_mm is not None
            ):
                return False
            return txt.quantity is not None or txt.diameter_mm is not None
        return txt.diameter_mm is not None or txt.spacing_mm is not None
    return False


def _reconcile_text_and_geometry(
    candidates: list[ReinforcementCandidate],
    inventory: DXFInventory,
) -> tuple[list[ReinforcementCandidate], list[ReconciliationConflict], int]:
    text_cands = [c for c in candidates if c.representation == "text"]
    geo_cands = [c for c in candidates if c.representation == "geometry"]
    other_cands = [c for c in candidates if c.representation not in ("text", "geometry")]
    leader_links = _extract_leader_links(inventory)

    # Spatial index for leader endpoints (exact 250 mm tolerance -> 3x3 cell lookup)
    leader_cell = _LEADER_END_TOL_MM
    leader_end_grid: dict[tuple[int, int], list[tuple[list[float], list[float]]]] = {}
    for p0, p1 in leader_links:
        if len(p0) >= 2 and len(p1) >= 2 and all(math.isfinite(v) for v in (p0[0], p0[1], p1[0], p1[1])):
            leader_end_grid.setdefault((math.floor(p0[0] / leader_cell), math.floor(p0[1] / leader_cell)), []).append((p0, p1))
            leader_end_grid.setdefault((math.floor(p1[0] / leader_cell), math.floor(p1[1] / leader_cell)), []).append((p1, p0))

    # Spatial indices for geometry candidates (proximity <= 1200 mm and leader end <= 250 mm)
    prox_cell = _PAIR_MAX_DIST_MM
    geo_prox_grid: dict[tuple[int, int], list[int]] = {}
    geo_leader_grid: dict[tuple[int, int], list[int]] = {}
    for gi, gc in enumerate(geo_cands):
        ga = gc.anchor_xy_mm
        if ga and len(ga) >= 2 and math.isfinite(ga[0]) and math.isfinite(ga[1]):
            geo_prox_grid.setdefault((math.floor(ga[0] / prox_cell), math.floor(ga[1] / prox_cell)), []).append(gi)
            geo_leader_grid.setdefault((math.floor(ga[0] / leader_cell), math.floor(ga[1] / leader_cell)), []).append(gi)

    # Build scored candidate pairs: (leader_penalty, layer_penalty, distance_mm, t_idx, g_idx)
    pairs: list[tuple[int, int, float, int, int]] = []
    for ti, tc in enumerate(text_cands):
        ta = tc.anchor_xy_mm
        if not ta or len(ta) < 2 or not (math.isfinite(ta[0]) and math.isfinite(ta[1])):
            continue

        # 1. Leader-linked geometry candidates (exact O(1) cell lookup)
        linked_geo: set[int] = set()
        if leader_end_grid:
            tx, ty = math.floor(ta[0] / leader_cell), math.floor(ta[1] / leader_cell)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for p_near, p_far in leader_end_grid.get((tx + dx, ty + dy), ()):
                        if _dist(ta, p_near) > _LEADER_END_TOL_MM:
                            continue
                        fx, fy = math.floor(p_far[0] / leader_cell), math.floor(p_far[1] / leader_cell)
                        for fdx in (-1, 0, 1):
                            for fdy in (-1, 0, 1):
                                for gi in geo_leader_grid.get((fx + fdx, fy + fdy), ()):
                                    if gi in linked_geo:
                                        continue
                                    gc = geo_cands[gi]
                                    if not _is_pair_compatible(tc, gc):
                                        continue
                                    if _dist(gc.anchor_xy_mm, p_far) <= _LEADER_END_TOL_MM:
                                        linked_geo.add(gi)

        # 2. Proximity geometry candidates within _PAIR_MAX_DIST_MM
        px, py = math.floor(ta[0] / prox_cell), math.floor(ta[1] / prox_cell)
        seen_geo: set[int] = set(linked_geo)
        for gi in linked_geo:
            gc = geo_cands[gi]
            d = _dist(ta, gc.anchor_xy_mm)
            same_layer = 0 if tc.layer == gc.layer else 1
            pairs.append((0, same_layer, d, ti, gi))

        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for gi in geo_prox_grid.get((px + dx, py + dy), ()):
                    if gi in seen_geo:
                        continue
                    gc = geo_cands[gi]
                    if not _is_pair_compatible(tc, gc):
                        continue
                    d = _dist(ta, gc.anchor_xy_mm)
                    if d > _PAIR_MAX_DIST_MM:
                        continue
                    seen_geo.add(gi)
                    same_layer = 0 if tc.layer == gc.layer else 1
                    pairs.append((1, same_layer, d, ti, gi))

    pairs.sort(key=lambda p: (p[0], p[1], p[2]))
    used_text: set[int] = set()
    used_geo: set[int] = set()
    merged_results: list[ReinforcementCandidate] = []
    conflicts: list[ReconciliationConflict] = []
    mixed_count = 0

    for leader_flag, _layer_flag, dist_mm, ti, gi in pairs:
        if ti in used_text or gi in used_geo:
            continue
        used_text.add(ti)
        used_geo.add(gi)
        tc = text_cands[ti]
        gc = geo_cands[gi]
        mixed_count += 1

        pair_conflicts: list[ReconciliationConflict] = []
        combined_refs = _merge_source_refs(tc.source_refs, gc.source_refs)
        combined_uids = [r.uid for r in combined_refs]
        combined_dims = dict(gc.dimensions_mm)
        for k, v in tc.dimensions_mm.items():
            combined_dims.setdefault(k, v)

        # Check shape mismatch
        if (
            tc.shape_hint != "unknown"
            and gc.shape_hint not in ("unknown", "dot_section")
            and tc.shape_hint != gc.shape_hint
        ):
            pair_conflicts.append(
                ReconciliationConflict(
                    id=_conflict_id("shape", [tc.id, gc.id]),
                    conflict_type="shape_conflict",
                    severity="warning",
                    message=(
                        f"Text shape '{tc.shape_hint}' differs from graphical shape '{gc.shape_hint}'."
                    ),
                    candidate_ids=[tc.id, gc.id],
                    source_uids=combined_uids,
                    details={"text_shape": tc.shape_hint, "geometry_shape": gc.shape_hint},
                )
            )

        # Check quantity mismatch (e.g. text says 6-T16 vs 4 dots or 5 parallel bars)
        final_qty = tc.quantity if tc.quantity is not None else gc.quantity
        if tc.quantity is not None and gc.quantity is not None and tc.quantity != gc.quantity:
            pair_conflicts.append(
                ReconciliationConflict(
                    id=_conflict_id("qty", [tc.id, gc.id]),
                    conflict_type="text_geometry_mismatch",
                    severity="warning",
                    message=(
                        f"Text specifies {tc.quantity} bar(s) ('{tc.raw_text}'), "
                        f"but geometry shows {gc.quantity} bar(s)."
                    ),
                    candidate_ids=[tc.id, gc.id],
                    source_uids=combined_uids,
                    details={"text_quantity": tc.quantity, "geometry_quantity": gc.quantity},
                )
            )

        # Check diameter mismatch (when geometry inferred a diameter from dot/stroke width)
        final_dia = tc.diameter_mm if tc.diameter_mm is not None else gc.diameter_mm
        if (
            tc.diameter_mm is not None
            and gc.diameter_mm is not None
            and abs(tc.diameter_mm - gc.diameter_mm) > 2.0
        ):
            pair_conflicts.append(
                ReconciliationConflict(
                    id=_conflict_id("dia", [tc.id, gc.id]),
                    conflict_type="diameter_conflict",
                    severity="warning",
                    message=(
                        f"Text diameter ({tc.diameter_mm:g} mm) conflicts with graphical "
                        f"diameter hint ({gc.diameter_mm:g} mm)."
                    ),
                    candidate_ids=[tc.id, gc.id],
                    source_uids=combined_uids,
                    details={"text_diameter_mm": tc.diameter_mm, "geometry_diameter_mm": gc.diameter_mm},
                )
            )

        # Check spacing mismatch (parallel array vs annotation)
        final_spacing = tc.spacing_mm if tc.spacing_mm is not None else gc.spacing_mm
        if (
            tc.spacing_mm is not None
            and gc.spacing_mm is not None
            and abs(tc.spacing_mm - gc.spacing_mm) > max(20.0, 0.15 * tc.spacing_mm)
        ):
            pair_conflicts.append(
                ReconciliationConflict(
                    id=_conflict_id("spacing", [tc.id, gc.id]),
                    conflict_type="spacing_conflict",
                    severity="warning",
                    message=(
                        f"Text spacing ({tc.spacing_mm:g} mm) conflicts with drawn "
                        f"spacing ({gc.spacing_mm:g} mm)."
                    ),
                    candidate_ids=[tc.id, gc.id],
                    source_uids=combined_uids,
                    details={"text_spacing_mm": tc.spacing_mm, "geometry_spacing_mm": gc.spacing_mm},
                )
            )

        # Check length mismatch (explicit L= vs measured geometry)
        t_len = tc.dimensions_mm.get("total_length_mm")
        g_len = gc.dimensions_mm.get("total_length_mm") or gc.dimensions_mm.get("length_mm")
        if t_len is not None and g_len is not None:
            if abs(t_len - g_len) > max(50.0, 0.05 * t_len):
                pair_conflicts.append(
                    ReconciliationConflict(
                        id=_conflict_id("len", [tc.id, gc.id]),
                        conflict_type="text_geometry_mismatch",
                        severity="warning",
                        message=(
                            f"Text bar length ({t_len:g} mm) conflicts with measured DXF "
                            f"length ({g_len:g} mm)."
                        ),
                        candidate_ids=[tc.id, gc.id],
                        source_uids=combined_uids,
                        details={"text_length_mm": t_len, "geometry_length_mm": g_len},
                    )
                )

        # Check rectangular stirrup dimensions mismatch
        if "width_mm" in tc.dimensions_mm and "width_mm" in gc.dimensions_mm:
            if (
                abs(tc.dimensions_mm["width_mm"] - gc.dimensions_mm["width_mm"]) > 25.0
                or abs(
                    tc.dimensions_mm.get("depth_mm", 0.0)
                    - gc.dimensions_mm.get("depth_mm", 0.0)
                )
                > 25.0
            ):
                pair_conflicts.append(
                    ReconciliationConflict(
                        id=_conflict_id("rect", [tc.id, gc.id]),
                        conflict_type="text_geometry_mismatch",
                        severity="warning",
                        message="Text stirrup dimensions differ from measured DXF rectangle.",
                        candidate_ids=[tc.id, gc.id],
                        source_uids=combined_uids,
                        details={
                            "text_dims": {
                                "width_mm": tc.dimensions_mm.get("width_mm"),
                                "depth_mm": tc.dimensions_mm.get("depth_mm"),
                            },
                            "geometry_dims": {
                                "width_mm": gc.dimensions_mm.get("width_mm"),
                                "depth_mm": gc.dimensions_mm.get("depth_mm"),
                            },
                        },
                    )
                )

        conflicts.extend(pair_conflicts)

        fstat = dict(gc.field_status)
        fstat.update(tc.field_status)
        missing: list[str] = []
        if final_dia is None:
            missing.append("diameter_mm")
        if final_qty is None and final_spacing is None:
            missing.append("quantity_or_spacing")
        if not combined_dims and gc.shape_hint == "dot_section":
            missing.append("cutting_dimensions")

        has_conflict = bool(pair_conflicts)
        link_note = "leader-linked" if leader_flag == 0 else f"proximity-linked ({dist_mm:.0f} mm)"
        warnings = list(tc.warnings) + [f"Mixed reconciliation: {link_note}."]
        for pc in pair_conflicts:
            warnings.append(pc.message)

        if final_dia is None or (final_qty is None and final_spacing is None):
            status = "missing"
            confidence = 0.40
        elif has_conflict or tc.warnings:
            status = "inferred"
            confidence = 0.65
        else:
            status = "confirmed"
            confidence = 0.94 if leader_flag == 0 else 0.90

        merged_id = f"rebar:mix:{hashlib.sha1(f'{tc.id}|{gc.id}'.encode('utf-8')).hexdigest()[:10]}"
        merged_results.append(
            ReinforcementCandidate(
                id=merged_id,
                representation="mixed",
                adapter_name="text_geometry_reconciler",
                raw_text=tc.raw_text,
                bar_mark=tc.bar_mark or gc.bar_mark,
                element_ref=tc.element_ref or gc.element_ref,
                diameter_mm=final_dia,
                diameter_grade=tc.diameter_grade or gc.diameter_grade,
                quantity=final_qty,
                quantity_expression=tc.quantity_expression or gc.quantity_expression,
                layer_count=tc.layer_count or gc.layer_count,
                spacing_mm=final_spacing,
                spacing_zones_mm=tc.spacing_zones_mm or gc.spacing_zones_mm,
                stirrup_legs=tc.stirrup_legs or gc.stirrup_legs,
                role=tc.role if tc.role != "unknown" else gc.role,
                placement_zone=tc.placement_zone if tc.placement_zone != "unknown" else gc.placement_zone,
                shape_hint=gc.shape_hint if gc.shape_hint not in ("unknown", "dot_section") else tc.shape_hint,
                dimensions_mm=combined_dims,
                segments_mm=gc.segments_mm or tc.segments_mm,
                segment_angles_deg=gc.segment_angles_deg or tc.segment_angles_deg,
                hook_bend=tc.hook_bend or gc.hook_bend,
                lap_anchorage=tc.lap_anchorage or gc.lap_anchorage,
                anchor_xy_mm=gc.anchor_xy_mm or tc.anchor_xy_mm,
                layer=tc.layer,
                status=status,
                confidence=confidence,
                source_refs=combined_refs,
                field_status=fstat,
                missing_mandatory_fields=missing,
                warnings=warnings,
            )
        )

    for ti, tc in enumerate(text_cands):
        if ti not in used_text:
            merged_results.append(tc)
    for gi, gc in enumerate(geo_cands):
        if gi not in used_geo:
            merged_results.append(gc)
    merged_results.extend(other_cands)

    return merged_results, conflicts, mixed_count


def _detect_conflicting_annotations(
    candidates: list[ReinforcementCandidate],
) -> list[ReconciliationConflict]:
    """Flag contradictory annotations referencing the exact same (element_ref, bar_mark)."""
    by_key: dict[tuple[str, str], list[ReinforcementCandidate]] = {}
    for c in candidates:
        if c.element_ref and c.bar_mark:
            by_key.setdefault((c.element_ref, c.bar_mark), []).append(c)

    conflicts: list[ReconciliationConflict] = []
    for (eref, bmark), group in by_key.items():
        if len(group) < 2:
            continue
        dias = {c.diameter_mm for c in group if c.diameter_mm is not None}
        if len(dias) > 1:
            for c in group:
                if c.status == "confirmed":
                    c.status = "inferred"
            conflicts.append(
                ReconciliationConflict(
                    id=_conflict_id("mark_dia", [c.id for c in group]),
                    conflict_type="diameter_conflict",
                    severity="error",
                    message=(
                        f"Conflicting bar diameters {sorted(dias)} mm for element '{eref}' bar mark '{bmark}'."
                    ),
                    candidate_ids=[c.id for c in group],
                    source_uids=[r.uid for c in group for r in c.source_refs],
                    details={"element_ref": eref, "bar_mark": bmark, "diameters_mm": sorted(dias)},
                )
            )
        spacings = {c.spacing_mm for c in group if c.spacing_mm is not None}
        if len(spacings) > 1:
            for c in group:
                if c.status == "confirmed":
                    c.status = "inferred"
            conflicts.append(
                ReconciliationConflict(
                    id=_conflict_id("mark_sp", [c.id for c in group]),
                    conflict_type="spacing_conflict",
                    severity="warning",
                    message=(
                        f"Conflicting spacings {sorted(spacings)} mm for element '{eref}' bar mark '{bmark}'."
                    ),
                    candidate_ids=[c.id for c in group],
                    source_uids=[r.uid for c in group for r in c.source_refs],
                    details={"element_ref": eref, "bar_mark": bmark, "spacings_mm": sorted(spacings)},
                )
            )
    return conflicts


def reconcile_reinforcement_candidates(
    candidates: list[ReinforcementCandidate],
    inventory: DXFInventory,
) -> tuple[list[ReinforcementCandidate], list[ReconciliationConflict], int, int]:
    """Run deduplication, text<->geometry pairing, and cross-annotation conflict detection."""
    deduped, dup_conflicts, dup_count = _deduplicate_candidates(candidates)
    reconciled, pair_conflicts, mixed_count = _reconcile_text_and_geometry(deduped, inventory)
    mark_conflicts = _detect_conflicting_annotations(reconciled)

    all_conflicts = dup_conflicts + pair_conflicts + mark_conflicts
    # Deterministic ordering for stable UI and tests
    reconciled.sort(
        key=lambda c: (
            c.element_ref or "~",
            c.bar_mark or "~",
            c.layer,
            c.representation,
            c.id,
        )
    )
    return reconciled, all_conflicts, dup_count, mixed_count
