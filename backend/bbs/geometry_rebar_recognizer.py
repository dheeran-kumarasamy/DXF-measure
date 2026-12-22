"""Layer-independent graphical reinforcement recognizer (BBS Phase 2).

Uses pure geometric invariants — NEVER fixed DXF layer names — to identify
reinforcement candidates from DXF polylines, lines, and circles:
  1. Rectangular stirrups / closed ties:
     - Concentric inset rectangles inside larger concrete outlines (15..100 mm cover band)
     - Polylines with corner hook legs / bulge fillets
     - Polylines drawn with rebar-scale constant width (5.5..42 mm)
  2. Circular stirrups / helical ties:
     - Concentric inner CIRCLE inside a larger CIRCLE (15..100 mm cover band)
  3. Open bar shapes (L-bar, U-bar, cranked bar, custom segmented bar):
     - Classified by segment count & interior turn angles, retaining exact
       `segments_mm` and `segment_angles_deg`.
  4. Parallel uniform-spacing bar arrays:
     - >= 3 parallel equal-length LINEs or 1-segment LWPOLYLINEs spaced 50..400 mm
       apart -> grouped distribution candidate with count, spacing, and bar length.
  5. Rebar cross-section dot clusters:
     - Small CIRCLEs (diameter 5.5..42 mm) enclosed inside a closed rectangle/circle
       -> grouped longitudinal bar candidate with exact dot count.

All geometry-only detections are tagged `status="inferred"` so engineering
verification or paired text annotations are required before confirming steel
quantities or diameters.
"""
from __future__ import annotations

import hashlib
import math
from collections import defaultdict
from statistics import median
from typing import Any

from bbs.models import (
    BarShapeHint,
    DXFInventory,
    EntityRecord,
    ExtractedFieldProvenance,
    ReinforcementCandidate,
    ReinforcementRole,
    SourceReference,
)
from bbs.text_rebar_parser import STANDARD_REBAR_DIAMETERS_MM

_REBAR_DOT_MIN_MM = 5.5
_REBAR_DOT_MAX_MM = 42.0
_STIRRUP_MIN_SIDE_MM = 80.0
_STIRRUP_MAX_SIDE_MM = 1500.0
_COVER_INSET_MIN_MM = 12.0
_COVER_INSET_MAX_MM = 120.0
_ARRAY_MIN_COUNT = 3
_ARRAY_SPACING_MIN_MM = 45.0
_ARRAY_SPACING_MAX_MM = 450.0


def _source_ref(ent: EntityRecord) -> SourceReference:
    return SourceReference(
        uid=ent.uid,
        handle=ent.handle,
        entity_type=ent.entity_type,
        space=ent.space,
        layer=ent.layer,
        block_name=ent.block_name,
        block_path=ent.block_path,
    )


def _cand_id(kind: str, uids: list[str]) -> str:
    h = hashlib.sha1(f"{kind}|{'|'.join(sorted(uids))}".encode("utf-8")).hexdigest()[:10]
    return f"rebar:geo:{kind}:{h}"


def _nearest_std_dia(raw_dia: float) -> float | None:
    best = min(STANDARD_REBAR_DIAMETERS_MM, key=lambda d: abs(d - raw_dia))
    return best if abs(best - raw_dia) <= 0.8 else None


def _bbox_center(bbox: list[float] | None) -> list[float] | None:
    if not bbox or len(bbox) != 4:
        return None
    return [round((bbox[0] + bbox[2]) / 2.0, 3), round((bbox[1] + bbox[3]) / 2.0, 3)]


def _segment_lengths_and_turns(verts: list[list[float]]) -> tuple[list[float], list[float], list[float]]:
    """Return (segment_lengths_mm, signed_turns_deg, abs_turns_deg) for an open polyline."""
    segs: list[float] = []
    vecs: list[tuple[float, float]] = []
    for i in range(len(verts) - 1):
        dx = verts[i + 1][0] - verts[i][0]
        dy = verts[i + 1][1] - verts[i][1]
        length = math.hypot(dx, dy)
        if length < 1.0:
            continue
        segs.append(round(length, 3))
        vecs.append((dx / length, dy / length))

    signed_turns: list[float] = []
    abs_turns: list[float] = []
    for i in range(len(vecs) - 1):
        ax, ay = vecs[i]
        bx, by = vecs[i + 1]
        dot = max(-1.0, min(1.0, ax * bx + ay * by))
        cross = ax * by - ay * bx
        angle = math.degrees(math.atan2(cross, dot))
        signed_turns.append(round(angle, 2))
        abs_turns.append(round(abs(angle), 2))
    return segs, signed_turns, abs_turns


def _classify_open_polyline(
    segs: list[float],
    signed_turns: list[float],
    abs_turns: list[float],
) -> BarShapeHint | None:
    if not segs:
        return None
    # Remove near-zero collinear bends
    if len(segs) == 1:
        return "straight"
    if all(t <= 10.0 for t in abs_turns):
        return "straight"
    if len(segs) == 2 and 65.0 <= abs_turns[0] <= 115.0:
        return "l_bar"
    if len(segs) == 3:
        t1, t2 = abs_turns[0], abs_turns[1]
        same_sign = (signed_turns[0] * signed_turns[1]) > 0
        if 65.0 <= t1 <= 115.0 and 65.0 <= t2 <= 115.0 and same_sign:
            return "u_bar"
        # Z / offset crank with ~25..65 deg bends
        if 20.0 <= t1 <= 70.0 and 20.0 <= t2 <= 70.0 and not same_sign:
            return "cranked"
    if len(segs) >= 4:
        crank_turns = [t for t in abs_turns if 25.0 <= t <= 65.0]
        if len(crank_turns) >= 2:
            return "cranked"
        if all(65.0 <= t <= 115.0 for t in abs_turns) and len(segs) <= 6:
            return "custom"
    return "custom" if len(segs) >= 2 else None


def _is_inside_bbox(inner: list[float], outer: list[float], tol: float = 1.0) -> bool:
    return (
        inner[0] >= outer[0] + tol
        and inner[1] >= outer[1] + tol
        and inner[2] <= outer[2] - tol
        and inner[3] <= outer[3] - tol
    )


def _rect_cover_inset(inner: list[float], outer: list[float]) -> float | None:
    if not _is_inside_bbox(inner, outer, tol=0.5):
        return None
    gaps = [
        inner[0] - outer[0],
        outer[2] - inner[2],
        inner[1] - outer[1],
        outer[3] - inner[3],
    ]
    if all(_COVER_INSET_MIN_MM <= g <= _COVER_INSET_MAX_MM for g in gaps):
        # Verify roughly uniform cover (max - min <= 35 mm)
        if (max(gaps) - min(gaps)) <= 35.0:
            return round(sum(gaps) / 4.0, 2)
    return None


def _has_stirrup_evidence_closed(
    ent: EntityRecord,
    rect_origin_grid: dict[tuple[int, int], list[EntityRecord]],
) -> tuple[bool, float | None, str, float]:
    """Return (is_stirrup, cover_mm, reason, confidence)."""
    bbox = ent.bbox_mm
    if not bbox:
        return False, None, "", 0.0
    w = bbox[2] - bbox[0]
    h = bbox[3] - bbox[1]
    short_s, long_s = min(w, h), max(w, h)
    if not (_STIRRUP_MIN_SIDE_MM <= short_s <= _STIRRUP_MAX_SIDE_MM and long_s <= 2500.0):
        return False, None, "", 0.0

    # Evidence 1: concentric inset inside a larger closed rectangle (cover band).
    # Valid outer min-corners lie within [bbox[0]-120, bbox[0]-12] x [bbox[1]-120, bbox[1]-12].
    best_cover: float | None = None
    if math.isfinite(bbox[0]) and math.isfinite(bbox[1]):
        cell = _COVER_INSET_MAX_MM
        ix = math.floor(bbox[0] / cell)
        iy = math.floor(bbox[1] / cell)
        for gx in (ix - 1, ix):
            for gy in (iy - 1, iy):
                for other in rect_origin_grid.get((gx, gy), ()):
                    if other.uid == ent.uid or not other.bbox_mm:
                        continue
                    cov = _rect_cover_inset(bbox, other.bbox_mm)
                    if cov is not None and (best_cover is None or cov < best_cover):
                        best_cover = cov
    if best_cover is not None:
        return True, best_cover, f"Concentric inside outer boundary (~{best_cover:g} mm inset)", 0.88

    # Evidence 2: closed polyline with bulge corner fillets OR 5..8 vertices (hooks)
    has_bulge = bool(ent.geometry.get("has_bulge"))
    vc = int(ent.geometry.get("vertex_count") or 0)
    if has_bulge and 4 <= vc <= 12:
        return True, None, "Closed polyline with curved bend corner fillets", 0.82
    if 5 <= vc <= 8:
        const_w = float(ent.geometry.get("constant_width_mm") or 0.0)
        if _REBAR_DOT_MIN_MM <= const_w <= _REBAR_DOT_MAX_MM:
            return True, None, "Closed polyline with hook vertices and rebar-scale stroke width", 0.85

    # Evidence 3: drawn with rebar-scale polyline constant width (6..40 mm)
    const_w = float(ent.geometry.get("constant_width_mm") or 0.0)
    if _REBAR_DOT_MIN_MM <= const_w <= _REBAR_DOT_MAX_MM and 4 <= vc <= 6:
        return True, None, f"Closed polyline with rebar-scale constant width ({const_w:g} mm)", 0.72

    return False, None, "", 0.0


def _detect_parallel_bar_arrays(
    segments: list[tuple[EntityRecord, float, float, float, float, float, float]],
    *,
    adapter_name: str,
) -> tuple[list[ReinforcementCandidate], set[str]]:
    """Group >= 3 parallel equal-length segments spaced 45..450 mm apart."""
    # Bucket by (layer, angle rounded to 2 deg, length rounded to 25 mm)
    buckets: dict[tuple[str, int, int], list[tuple[EntityRecord, float, float, float, float, float, float]]] = defaultdict(list)
    for item in segments:
        ent, _x1, _y1, _x2, _y2, length_mm, angle_deg = item
        if length_mm < 250.0:
            continue
        ang_bucket = int(round((angle_deg % 180.0) / 2.0)) % 90
        len_bucket = int(round(length_mm / 25.0))
        buckets[(ent.layer, ang_bucket, len_bucket)].append(item)

    candidates: list[ReinforcementCandidate] = []
    consumed_uids: set[str] = set()

    for (layer, _ab, _lb), items in buckets.items():
        if len(items) < _ARRAY_MIN_COUNT:
            continue
        # Compute perpendicular offset & longitudinal span along representative angle
        ref_ang = math.radians(items[0][6])
        ux, uy = math.cos(ref_ang), math.sin(ref_ang)
        nx, ny = -uy, ux

        enriched = []
        for item in items:
            ent, x1, y1, x2, y2, length_mm, _ang = item
            mx, my = (x1 + x2) / 2.0, (y1 + y2) / 2.0
            perp = mx * nx + my * ny
            p0 = min(x1 * ux + y1 * uy, x2 * ux + y2 * uy)
            p1 = max(x1 * ux + y1 * uy, x2 * ux + y2 * uy)
            enriched.append((perp, p0, p1, mx, my, length_mm, ent))
        enriched.sort(key=lambda r: r[0])

        # Split into overlapping parallel clusters with uniform spacing
        clusters: list[list[Any]] = []
        cur = [enriched[0]]
        for nxt in enriched[1:]:
            prev = cur[-1]
            gap = nxt[0] - prev[0]
            ov = min(nxt[2], prev[2]) - max(nxt[1], prev[1])
            min_len = min(nxt[5], prev[5])
            if (
                _ARRAY_SPACING_MIN_MM <= gap <= _ARRAY_SPACING_MAX_MM
                and ov >= 0.6 * min_len
            ):
                cur.append(nxt)
            else:
                if len(cur) >= _ARRAY_MIN_COUNT:
                    clusters.append(cur)
                cur = [nxt]
        if len(cur) >= _ARRAY_MIN_COUNT:
            clusters.append(cur)

        for cl in clusters:
            gaps = [cl[i + 1][0] - cl[i][0] for i in range(len(cl) - 1)]
            med_gap = float(median(gaps))
            if med_gap <= 0:
                continue
            # Require reasonable spacing uniformity (within 20%)
            if any(abs(g - med_gap) > max(15.0, 0.20 * med_gap) for g in gaps):
                continue

            uids = [r[6].uid for r in cl]
            consumed_uids.update(uids)
            med_len = round(float(median(r[5] for r in cl)), 2)
            spacing_mm = round(med_gap, 1)
            avg_x = round(sum(r[3] for r in cl) / len(cl), 3)
            avg_y = round(sum(r[4] for r in cl) / len(cl), 3)
            const_ws = [
                float(r[6].geometry.get("constant_width_mm") or 0.0)
                for r in cl
                if float(r[6].geometry.get("constant_width_mm") or 0.0) > 0
            ]
            dia_hint = None
            field_status: dict[str, ExtractedFieldProvenance] = {
                "quantity": ExtractedFieldProvenance(
                    status="inferred",
                    source_uids=uids,
                    note="Counted from parallel uniform-spacing bar array",
                ),
                "spacing_mm": ExtractedFieldProvenance(
                    status="inferred",
                    source_uids=uids,
                    note="Median perpendicular pitch across parallel lines",
                ),
                "dimensions_mm": ExtractedFieldProvenance(
                    status="inferred",
                    source_uids=uids,
                    note="Median segment length measured from DXF geometry",
                ),
            }
            missing = []
            warnings = [
                "Graphical bar array detected without text specification; confirm bar diameter and role."
            ]
            if const_ws:
                std_d = _nearest_std_dia(float(median(const_ws)))
                if std_d is not None:
                    dia_hint = std_d
                    field_status["diameter_mm"] = ExtractedFieldProvenance(
                        status="inferred",
                        source_uids=uids,
                        note="Inferred from polyline constant width; verify against callout.",
                    )
            if dia_hint is None:
                missing.append("diameter_mm")

            candidates.append(
                ReinforcementCandidate(
                    id=_cand_id("array", uids),
                    representation="geometry",
                    adapter_name=adapter_name,
                    diameter_mm=dia_hint,
                    quantity=len(cl),
                    spacing_mm=spacing_mm,
                    spacing_zones_mm=[spacing_mm],
                    role="unknown",
                    shape_hint="straight",
                    dimensions_mm={"length_mm": med_len},
                    segments_mm=[med_len],
                    anchor_xy_mm=[avg_x, avg_y],
                    layer=layer,
                    status="missing" if dia_hint is None else "inferred",
                    confidence=0.68 if dia_hint is None else 0.78,
                    source_refs=[_source_ref(r[6]) for r in cl],
                    field_status=field_status,
                    missing_mandatory_fields=missing,
                    warnings=warnings,
                )
            )

    return candidates, consumed_uids


def recognize_inventory_geometry_reinforcement(
    inventory: DXFInventory,
    *,
    adapter_name: str = "generic_geometry_rebar",
) -> list[ReinforcementCandidate]:
    """Recognize reinforcement candidates from DXF geometry alone."""
    candidates: list[ReinforcementCandidate] = []
    if inventory.units.effective_unit_to_mm is None:
        # Without known scale, geometry dimensions cannot safely match mm rebar bands.
        return candidates

    model_ents = [e for e in inventory.entities if e.space in ("model", "block_instance")]

    closed_rects: list[EntityRecord] = []
    open_polys: list[EntityRecord] = []
    circles: list[EntityRecord] = []
    straight_segs: list[tuple[EntityRecord, float, float, float, float, float, float]] = []

    for ent in model_ents:
        if ent.entity_type in ("LWPOLYLINE", "POLYLINE"):
            if ent.is_closed:
                closed_rects.append(ent)
            else:
                open_polys.append(ent)
                verts = ent.geometry.get("vertices_mm") or []
                if len(verts) == 2 and not ent.geometry.get("has_bulge"):
                    x1, y1 = verts[0]
                    x2, y2 = verts[1]
                    length = math.hypot(x2 - x1, y2 - y1)
                    ang = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180.0
                    straight_segs.append((ent, x1, y1, x2, y2, length, ang))
        elif ent.entity_type == "LINE":
            g = ent.geometry
            straight_segs.append(
                (
                    ent,
                    float(g["x1_mm"]),
                    float(g["y1_mm"]),
                    float(g["x2_mm"]),
                    float(g["y2_mm"]),
                    float(g["length_mm"]),
                    float(g["angle_deg"]),
                )
            )
        elif ent.entity_type == "CIRCLE":
            circles.append(ent)

    # 1. Closed rectangular stirrups / ties (spatial index avoids O(N^2) scans)
    rect_origin_grid: dict[tuple[int, int], list[EntityRecord]] = defaultdict(list)
    for ent in closed_rects:
        bb = ent.bbox_mm
        if bb and math.isfinite(bb[0]) and math.isfinite(bb[1]):
            rect_origin_grid[
                (math.floor(bb[0] / _COVER_INSET_MAX_MM), math.floor(bb[1] / _COVER_INSET_MAX_MM))
            ].append(ent)

    stirrup_boxes: list[tuple[EntityRecord, list[float]]] = []
    for ent in closed_rects:
        is_st, cover_mm, reason, conf = _has_stirrup_evidence_closed(ent, rect_origin_grid)
        if not is_st or not ent.bbox_mm:
            continue
        bb = ent.bbox_mm
        w = round(bb[2] - bb[0], 2)
        h = round(bb[3] - bb[1], 2)
        dims: dict[str, float] = {
            "width_mm": min(w, h),
            "depth_mm": max(w, h),
            "perimeter_mm": round(float(ent.geometry.get("total_length_mm") or (2.0 * (w + h))), 2),
        }
        if cover_mm is not None:
            dims["detected_cover_inset_mm"] = cover_mm
        const_w = float(ent.geometry.get("constant_width_mm") or 0.0)
        dia_hint = _nearest_std_dia(const_w) if _REBAR_DOT_MIN_MM <= const_w <= _REBAR_DOT_MAX_MM else None

        fstat: dict[str, ExtractedFieldProvenance] = {
            "shape_hint": ExtractedFieldProvenance(status="inferred", source_uids=[ent.uid], note=reason),
            "dimensions_mm": ExtractedFieldProvenance(status="inferred", source_uids=[ent.uid], note="Measured from DXF closed polyline"),
        }
        missing = ["quantity_or_spacing"]
        if dia_hint is not None:
            fstat["diameter_mm"] = ExtractedFieldProvenance(
                status="inferred", source_uids=[ent.uid], note="From polyline constant width"
            )
        else:
            missing.append("diameter_mm")

        stirrup_boxes.append((ent, bb))
        candidates.append(
            ReinforcementCandidate(
                id=_cand_id("rect_stirrup", [ent.uid]),
                representation="geometry",
                adapter_name=adapter_name,
                diameter_mm=dia_hint,
                role="stirrup",
                shape_hint="rectangular_stirrup",
                dimensions_mm=dims,
                anchor_xy_mm=_bbox_center(bb),
                layer=ent.layer,
                status="inferred",
                confidence=conf,
                source_refs=[_source_ref(ent)],
                field_status=fstat,
                missing_mandatory_fields=missing,
                warnings=[f"{reason}; confirm bar diameter, spacing, and hook details."],
            )
        )

    # 2. Circular stirrups / helical ties (concentric inner circle inside outer circle)
    circ_cell = 20.0
    circle_grid: dict[tuple[int, int], list[EntityRecord]] = defaultdict(list)
    for ent in circles:
        cx = float(ent.geometry.get("cx_mm") or 0.0)
        cy = float(ent.geometry.get("cy_mm") or 0.0)
        if math.isfinite(cx) and math.isfinite(cy):
            circle_grid[(math.floor(cx / circ_cell), math.floor(cy / circ_cell))].append(ent)

    circ_boxes: list[tuple[EntityRecord, float, float, float]] = []
    for ent in circles:
        d = float(ent.geometry.get("diameter_mm") or 0.0)
        cx = float(ent.geometry.get("cx_mm") or 0.0)
        cy = float(ent.geometry.get("cy_mm") or 0.0)
        if not (120.0 <= d <= 2000.0) or not (math.isfinite(cx) and math.isfinite(cy)):
            continue
        ix = math.floor(cx / circ_cell)
        iy = math.floor(cy / circ_cell)
        best_cov: float | None = None
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for other in circle_grid.get((ix + dx, iy + dy), ()):
                    if other.uid == ent.uid:
                        continue
                    od = float(other.geometry.get("diameter_mm") or 0.0)
                    ocx = float(other.geometry.get("cx_mm") or 0.0)
                    ocy = float(other.geometry.get("cy_mm") or 0.0)
                    if od <= d or math.hypot(ocx - cx, ocy - cy) > 20.0:
                        continue
                    radial_gap = (od - d) / 2.0
                    if _COVER_INSET_MIN_MM <= radial_gap <= _COVER_INSET_MAX_MM:
                        if best_cov is None or radial_gap < best_cov:
                            best_cov = round(radial_gap, 2)
        if best_cov is None:
            continue
        circ_boxes.append((ent, cx, cy, d / 2.0))
        candidates.append(
            ReinforcementCandidate(
                id=_cand_id("circ_stirrup", [ent.uid]),
                representation="geometry",
                adapter_name=adapter_name,
                role="stirrup",
                shape_hint="circular_stirrup",
                dimensions_mm={
                    "diameter_mm": round(d, 2),
                    "circumference_mm": round(float(ent.geometry.get("circumference_mm") or math.pi * d), 2),
                    "detected_cover_inset_mm": best_cov,
                },
                anchor_xy_mm=[round(cx, 3), round(cy, 3)],
                layer=ent.layer,
                status="inferred",
                confidence=0.86,
                source_refs=[_source_ref(ent)],
                field_status={
                    "shape_hint": ExtractedFieldProvenance(
                        status="inferred",
                        source_uids=[ent.uid],
                        note=f"Concentric circle inside outer boundary (~{best_cov:g} mm radial inset)",
                    ),
                    "dimensions_mm": ExtractedFieldProvenance(
                        status="inferred", source_uids=[ent.uid], note="Measured circle diameter"
                    ),
                },
                missing_mandatory_fields=["diameter_mm", "quantity_or_spacing"],
                warnings=["Graphical circular tie/stirrup detected; confirm bar diameter and spacing."],
            )
        )

    # 3. Rebar cross-section dot clusters inside stirrup / closed section boundaries
    dot_circles = [
        c
        for c in circles
        if _REBAR_DOT_MIN_MM <= float(c.geometry.get("diameter_mm") or 0.0) <= _REBAR_DOT_MAX_MM
    ]
    used_dots: set[str] = set()
    # Check rectangular containers (prefer stirrup boxes, else any plausible closed rect)
    container_rects: list[tuple[EntityRecord, list[float]]] = list(stirrup_boxes)
    stirrup_uids = {e.uid for e, _ in stirrup_boxes}
    for ent in closed_rects:
        if ent.uid in stirrup_uids or not ent.bbox_mm:
            continue
        w = ent.bbox_mm[2] - ent.bbox_mm[0]
        h = ent.bbox_mm[3] - ent.bbox_mm[1]
        if _STIRRUP_MIN_SIDE_MM <= min(w, h) <= 2000.0 and max(w, h) <= 3000.0:
            container_rects.append((ent, ent.bbox_mm))

    # Group dots by smallest enclosing container using a spatial grid (avoids O(N*M) scans)
    box_cell = 1000.0
    rect_grid: dict[tuple[int, int], list[tuple[EntityRecord, list[float], float]]] = defaultdict(list)
    oversized_rects: list[tuple[EntityRecord, list[float], float]] = []
    for ent, bb in container_rects:
        if not all(math.isfinite(v) for v in bb):
            continue
        entry = (ent, bb, (bb[2] - bb[0]) * (bb[3] - bb[1]))
        gx0, gx1 = math.floor(bb[0] / box_cell), math.floor(bb[2] / box_cell)
        gy0, gy1 = math.floor(bb[1] / box_cell), math.floor(bb[3] / box_cell)
        if (gx1 - gx0 + 1) * (gy1 - gy0 + 1) <= 25:
            for gx in range(gx0, gx1 + 1):
                for gy in range(gy0, gy1 + 1):
                    rect_grid[(gx, gy)].append(entry)
        else:
            oversized_rects.append(entry)

    circ_box_grid: dict[tuple[int, int], list[tuple[EntityRecord, float, float, float]]] = defaultdict(list)
    for ent, ocx, ocy, rad in circ_boxes:
        if not (math.isfinite(ocx) and math.isfinite(ocy) and math.isfinite(rad)):
            continue
        gx0, gx1 = math.floor((ocx - rad) / box_cell), math.floor((ocx + rad) / box_cell)
        gy0, gy1 = math.floor((ocy - rad) / box_cell), math.floor((ocy + rad) / box_cell)
        for gx in range(gx0, gx1 + 1):
            for gy in range(gy0, gy1 + 1):
                circ_box_grid[(gx, gy)].append((ent, ocx, ocy, rad))

    container_dots: dict[str, tuple[EntityRecord, list[float], list[EntityRecord]]] = {}
    for dot in dot_circles:
        cx = float(dot.geometry.get("cx_mm") or 0.0)
        cy = float(dot.geometry.get("cy_mm") or 0.0)
        if not (math.isfinite(cx) and math.isfinite(cy)):
            continue
        key = (math.floor(cx / box_cell), math.floor(cy / box_cell))
        candidates_rect = rect_grid.get(key, ())
        matches = [
            entry
            for entry in (*candidates_rect, *oversized_rects)
            if entry[1][0] <= cx <= entry[1][2] and entry[1][1] <= cy <= entry[1][3]
        ]
        if matches:
            matches.sort(key=lambda m: m[2])
            best_ent, best_bb, _area = matches[0]
            bucket = container_dots.setdefault(best_ent.uid, (best_ent, best_bb, []))
            bucket[2].append(dot)
            used_dots.add(dot.uid)
            continue
        # Check enclosing circular stirrups
        c_matches = [
            (ent, ocx, ocy, rad)
            for ent, ocx, ocy, rad in circ_box_grid.get(key, ())
            if math.hypot(cx - ocx, cy - ocy) <= rad
        ]
        if c_matches:
            c_matches.sort(key=lambda m: m[3])
            best_ent, ocx, ocy, rad = c_matches[0]
            bb = [ocx - rad, ocy - rad, ocx + rad, ocy + rad]
            bucket = container_dots.setdefault(best_ent.uid, (best_ent, bb, []))
            bucket[2].append(dot)
            used_dots.add(dot.uid)

    for _cid, (host_ent, host_bb, dots) in container_dots.items():
        if len(dots) < 2:
            continue
        raw_dias = [float(d.geometry.get("diameter_mm") or 0.0) for d in dots]
        med_dia = float(median(raw_dias))
        std_dia = _nearest_std_dia(med_dia)
        dot_uids = [d.uid for d in dots]
        warnings = ["Longitudinal bar count inferred from circular cross-section dots inside boundary."]
        fstat = {
            "quantity": ExtractedFieldProvenance(
                status="inferred", source_uids=dot_uids, note=f"{len(dots)} bar dots grouped inside {host_ent.uid}"
            ),
            "shape_hint": ExtractedFieldProvenance(
                status="inferred", source_uids=dot_uids, note="Cross-section rebar circles"
            ),
        }
        if std_dia is not None:
            fstat["diameter_mm"] = ExtractedFieldProvenance(
                status="inferred",
                source_uids=dot_uids,
                note=f"Median circle diameter {med_dia:.1f} mm matched {std_dia:g} mm (verify against text callout)",
            )
            if abs(max(raw_dias) - min(raw_dias)) > 1.5:
                warnings.append("Mixed bar-dot diameters inside one group; split by diameter during review.")
        else:
            warnings.append(f"Non-standard circle dot diameter ({med_dia:.1f} mm); verify bar diameter.")

        candidates.append(
            ReinforcementCandidate(
                id=_cand_id("dot_cluster", dot_uids),
                representation="geometry",
                adapter_name=adapter_name,
                diameter_mm=std_dia,
                quantity=len(dots),
                role="main",
                shape_hint="dot_section",
                dimensions_mm={"drawn_dot_diameter_mm": round(med_dia, 2)},
                anchor_xy_mm=_bbox_center(host_bb),
                layer=dots[0].layer,
                status="inferred" if std_dia is not None else "missing",
                confidence=0.80 if std_dia is not None else 0.55,
                source_refs=[_source_ref(d) for d in dots],
                field_status=fstat,
                missing_mandatory_fields=(["cutting_dimensions"] if std_dia is not None else ["diameter_mm", "cutting_dimensions"]),
                warnings=warnings,
            )
        )

    # 4. Parallel equal-length bar arrays
    array_cands, array_consumed_uids = _detect_parallel_bar_arrays(
        straight_segs, adapter_name=adapter_name
    )
    candidates.extend(array_cands)

    # 5. Open multi-segment bar shapes (L-bar, U-bar, cranked bar, rebar-width straight bar)
    for ent in open_polys:
        if ent.uid in array_consumed_uids:
            continue
        verts = ent.geometry.get("vertices_mm") or []
        if len(verts) < 2:
            continue
        const_w = float(ent.geometry.get("constant_width_mm") or 0.0)
        has_bar_width = _REBAR_DOT_MIN_MM <= const_w <= _REBAR_DOT_MAX_MM
        segs, signed_turns, abs_turns = _segment_lengths_and_turns(verts)
        shape = _classify_open_polyline(segs, signed_turns, abs_turns)
        if shape is None:
            continue
        # Only emit plain 1-segment straight polyline when drawn with rebar-scale width
        if shape == "straight" and not has_bar_width:
            continue
        # Filter out huge building outlines or tiny ticks
        total_len = float(ent.geometry.get("total_length_mm") or sum(segs))
        if total_len < 150.0 or total_len > 25_000.0:
            continue
        # Require either rebar-scale width OR classic bar shape (l_bar / u_bar / cranked) with reasonable legs
        if shape == "custom" and not has_bar_width:
            continue
        if shape in ("l_bar", "u_bar", "cranked") and not has_bar_width:
            # Skip tiny annotation arrows/leader ticks
            if max(segs) < 200.0 or min(segs) < 60.0:
                continue

        dia_hint = _nearest_std_dia(const_w) if has_bar_width else None
        role: ReinforcementRole = "unknown"
        fstat = {
            "shape_hint": ExtractedFieldProvenance(
                status="inferred", source_uids=[ent.uid], note=f"Segment turn angles: {abs_turns}"
            ),
            "dimensions_mm": ExtractedFieldProvenance(
                status="inferred", source_uids=[ent.uid], note="Measured from DXF open polyline"
            ),
        }
        missing = ["quantity_or_spacing"]
        if dia_hint is not None:
            fstat["diameter_mm"] = ExtractedFieldProvenance(
                status="inferred", source_uids=[ent.uid], note=f"From polyline constant width ({const_w:g} mm)"
            )
        else:
            missing.append("diameter_mm")

        candidates.append(
            ReinforcementCandidate(
                id=_cand_id(shape, [ent.uid]),
                representation="geometry",
                adapter_name=adapter_name,
                diameter_mm=dia_hint,
                role=role,
                shape_hint=shape,
                dimensions_mm={
                    "total_length_mm": round(total_len, 2),
                    **{f"seg_{i + 1}_mm": seg_len for i, seg_len in enumerate(segs[:12])},
                },
                segments_mm=segs,
                segment_angles_deg=abs_turns,
                anchor_xy_mm=_bbox_center(ent.bbox_mm),
                layer=ent.layer,
                status="inferred",
                confidence=0.80 if has_bar_width else 0.62,
                source_refs=[_source_ref(ent)],
                field_status=fstat,
                missing_mandatory_fields=missing,
                warnings=[
                    f"Graphical {shape} candidate detected; confirm diameter, quantity/spacing, and bend deductions."
                ],
            )
        )

    return candidates
