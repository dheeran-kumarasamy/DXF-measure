"""
Entity-level reconciliation (handoff §11-#7).

Geometry is the single authority. Reconciliation here does NOT compare a second
(LLM) measurement; it independently re-derives what is physically present in the
DXF and checks the authoritative output against it, by ENTITY IDENTITY rather
than by totals. Counts that happen to match while the underlying entity SETS
differ (the classic "opening_count 10 == 10" coincidence that hid a missing
6.4 m gate) are surfaced explicitly.

Two outputs:

  reconcile(...)          -> list[str]  INTEGRITY warnings only. A finding here
                                        means the output dropped/duplicated an
                                        entity that exists in the file (a real
                                        bug). A clean drawing yields [].

  reconcile_schedule(...) -> dict       INFORMATIONAL schedule↔geometry map:
                                        which scheduled openings were drawn, which
                                        measured openings have no schedule row
                                        (e.g. the gate), and whether equal totals
                                        are masking unequal sets. This is NOT an
                                        error channel — benign schedule/plan gaps
                                        (gates, openings drawn on other sheets)
                                        live here, not in reconciliation_warnings.
"""
from __future__ import annotations
from collections import Counter

from column_extractor import resolve_columns, resolve_bare_polyline_columns
from opening_extractor import physical_opening_count
from material_profile import hatch_wall_dimensions, is_linear_wall_hatch
from legend_extractor import classify_material
from wall_extractor import (
    MIN_FACE_MM,
    MIN_WALL_MM,
    PIER_MIN_FACE_MM,
    STRUCTURAL_THICKNESS_MAX_MM,
    STRUCTURAL_THICKNESS_MIN_MM,
    THICK_MAX_MM,
    THICK_MIN_MM,
    _compute_polyline_perimeter,
    is_wall_layer,
)


def _is_wall_layer(name: str) -> bool:
    """Check if a layer name indicates a structural wall layer."""
    return is_wall_layer(name)


def _has_parallel_wall_mate(line, candidates: list, u: float) -> bool:
    """True when `line` can pair cleanly as part of a double-line/pier wall."""
    import math
    tmin = THICK_MIN_MM / u
    tmax = THICK_MAX_MM / u
    la = getattr(line, "angle_deg", 0.0) % 180.0
    ux = math.cos(math.radians(la))
    uy = math.sin(math.radians(la))
    nx, ny = -uy, ux
    pa0 = min(line.x1 * ux + line.y1 * uy, line.x2 * ux + line.y2 * uy)
    pa1 = max(line.x1 * ux + line.y1 * uy, line.x2 * ux + line.y2 * uy)
    off_a = line.mid_x * nx + line.mid_y * ny

    for other in candidates:
        if getattr(other, "id", None) == getattr(line, "id", None):
            continue
        oa = getattr(other, "angle_deg", 0.0) % 180.0
        da = abs(la - oa)
        if min(da, 180.0 - da) > 2.0:
            continue
        off_b = other.mid_x * nx + other.mid_y * ny
        sep = abs(off_a - off_b)
        if not (tmin <= sep <= tmax):
            continue
        pb0 = min(other.x1 * ux + other.y1 * uy, other.x2 * ux + other.y2 * uy)
        pb1 = max(other.x1 * ux + other.y1 * uy, other.x2 * ux + other.y2 * uy)
        ov = max(0.0, min(pa1, pb1) - max(pa0, pb0))
        if ov >= 0.5 * sep:
            return True
    return False


def _expected_wall_entity_keys(dxf) -> set[str]:
    """
    Collect physical wall-bearing entity IDs ('line:<id>', 'poly:<id>') capable
    of forming structural wall runs (excluding tiny sub-face/titleblock stubs,
    R12 'W' window boxes when layer '0' carries walls, and non-structural
    0-mm room outlines).
    """
    u = getattr(dxf, "unit_to_mm", 25.4)
    keys: set[str] = set()
    from wall_extractor import decompose_complex_wall_polylines, select_wall_geometry

    sel_lines, sel_polys, conv = select_wall_geometry(dxf)
    if conv.get("zero_is_walls"):
        wall_lines = list(sel_lines or [])
        wall_polys = []
    else:
        wall_lines = [l for l in (getattr(dxf, "lines", []) or []) if _is_wall_layer(l.layer)]
        wall_polys = [p for p in (getattr(dxf, "polylines", []) or []) if _is_wall_layer(p.layer)]
        if conv.get("w_is_windows"):
            wall_polys = [p for p in wall_polys if (getattr(p, "layer", "") or "").strip().lower() != "w"]

    all_poly_segs, _ = decompose_complex_wall_polylines(wall_polys, unit_to_mm=u)
    pair_pool = wall_lines + all_poly_segs

    for ln in wall_lines:
        len_mm = float(getattr(ln, "length", 0.0) or 0.0) * u
        if len_mm >= MIN_FACE_MM or (len_mm >= PIER_MIN_FACE_MM and _has_parallel_wall_mate(ln, pair_pool, u)):
            keys.add(f"line:{ln.id}")

    for p in wall_polys:
        verts = getattr(p, "vertices", None) or []
        if len(verts) < 3:
            continue
        xs = [v[0] for v in verts]
        ys = [v[1] for v in verts]
        min_bbox_mm = min((max(xs) - min(xs)) * u, (max(ys) - min(ys)) * u)
        in_band = STRUCTURAL_THICKNESS_MIN_MM <= min_bbox_mm <= STRUCTURAL_THICKNESS_MAX_MM
        if p.is_closed:
            perim_mm = _compute_polyline_perimeter(verts) * u
            if perim_mm < MIN_WALL_MM:
                continue
            if in_band:
                keys.add(f"poly:{p.id}")
            elif len(verts) > 4:
                segs, _ = decompose_complex_wall_polylines([p], unit_to_mm=u)
                if any(_has_parallel_wall_mate(s, segs + wall_lines, u) for s in segs):
                    keys.add(f"poly:{p.id}")
        else:
            if in_band:
                keys.add(f"poly:{p.id}")
            else:
                segs, _ = decompose_complex_wall_polylines([p], unit_to_mm=u)
                if any(_has_parallel_wall_mate(s, segs + wall_lines, u) for s in segs):
                    keys.add(f"poly:{p.id}")

    return keys


def _count_wall_entities(dxf) -> int:
    """Count wall-bearing entities physically present in the DXF."""
    return len(_expected_wall_entity_keys(dxf))


def _count_column_entities(dxf) -> int:
    """
    Count column-bearing entities physically present:
    - Block column leafs (via resolve_columns)
    - Closed polylines on column layers (via resolve_bare_polyline_columns)
    """
    block_cols = sum(1 for _ in resolve_columns(dxf))
    poly_cols = sum(1 for _ in resolve_bare_polyline_columns(dxf))
    return block_cols + poly_cols


def reconcile(dxf, legend_map, schedule, wall_groups, columns, openings) -> list:
    """
    INTEGRITY check: every entity physically in the DXF must reach the output.
    Fix 4: Extended reconciliation for walls and columns.
    """
    warnings: list[str] = []
    u = getattr(dxf, "unit_to_mm", 25.4)

    # ── Columns: independently recount (Fix 4: now includes bare polylines) ────
    expected_cols = _count_column_entities(dxf)
    reported_cols = sum(c.get("count", 0) for c in (columns or []))
    if reported_cols < expected_cols:
        warnings.append(
            f"Columns: {expected_cols} column entities present in the DXF but "
            f"{reported_cols} reported (a column entity was dropped).")

    # ── Walls: independently recount / verify by entity identity ───────────────
    expected_wall_keys = _expected_wall_entity_keys(dxf)
    expected_walls = len(expected_wall_keys)
    reported_runs = [r for g in (wall_groups or []) for r in (g.get("runs") or [])]
    reported_walls = sum(g.get("run_count", 0) for g in (wall_groups or []))

    consumed_wall_keys: set[str] = set()
    for r in reported_runs:
        srcs = r.get("source_entity_id")
        if isinstance(srcs, list):
            consumed_wall_keys.update(str(s) for s in srcs)
        elif isinstance(srcs, str):
            consumed_wall_keys.add(srcs)
        for pid in (r.get("poly_ids") or []):
            consumed_wall_keys.add(f"poly:{pid}")
        if r.get("kind") not in ("closed-polyline", "open-polyline"):
            for lid in (r.get("line_ids") or []):
                consumed_wall_keys.add(f"line:{lid}")
        else:
            for lid in (r.get("line_ids") or []):
                consumed_wall_keys.add(f"poly:{lid}")

    if expected_walls > 0:
        if reported_runs and consumed_wall_keys:
            missing_walls = len(expected_wall_keys - consumed_wall_keys)
            if missing_walls > 0:
                reported_matched = expected_walls - missing_walls
                warnings.append(
                    f"Walls: {expected_walls} wall-bearing entities present in the DXF but "
                    f"only {reported_matched} runs reported ({missing_walls} entities were dropped)."
                )
        elif expected_walls > reported_walls:
            warnings.append(
                f"Walls: {expected_walls} wall-bearing entities present in the DXF but "
                f"only {reported_walls} runs reported ({expected_walls - reported_walls} entities were dropped)."
            )

    # ── Openings: independently recount drawn opening ENTITIES ───────────────
    expected_ops = physical_opening_count(dxf)
    if len(openings or []) < expected_ops:
        warnings.append(
            f"Openings: {expected_ops} drawn opening entities present in the DXF "
            f"but only {len(openings or [])} in the output (an entity was dropped).")

    # ── Walls: a linear wall hatch present but not surfaced as a group ────────
    if legend_map:
        seen = {g.get("material") for g in (wall_groups or [])}
        for h in getattr(dxf, "hatches", []) or []:
            entry = classify_material(getattr(h, "pattern", ""),
                                      getattr(h, "angle", 0.0) or 0.0, legend_map)
            if not entry or entry.get("role") != "wall":
                continue
            s, l = hatch_wall_dimensions(h)
            if s is None:
                continue
            if is_linear_wall_hatch(s * u, l * u) and entry["label"] not in seen:
                warnings.append(
                    f"Wall material '{entry['label']}' present as a linear hatch "
                    f"but not grouped.")
                break

    return warnings


def reconcile_schedule(openings, schedule) -> dict:
    """
    INFORMATIONAL identity-level schedule↔geometry reconciliation.

    Matches drawn openings to schedule rows by tag (name); a row's Nos is its
    expected drawn count. Surfaces:
      * scheduled_not_drawn — schedule rows with fewer drawn symbols than Nos
      * drawn_not_scheduled — measured openings with no schedule row (e.g. gate)
      * totals_equal_sets_differ — Nos total equals drawn count yet the sets
        differ (the false-equality that once masked the missing gate)
    """
    openings = openings or []
    schedule = schedule or []

    drawn_by_name = Counter(o.get("name") for o in openings if o.get("name"))

    matched, scheduled_not_drawn = [], []
    for r in schedule:
        nos = max(1, r.get("nos", 1) or 1)
        drawn = drawn_by_name.get(r.get("name"), 0)
        entry = {"name": r.get("name"), "description": r.get("description", ""),
                 "width_mm": r.get("width_mm"), "nos": nos, "drawn": drawn}
        matched.append(entry)
        if drawn < nos:
            scheduled_not_drawn.append(entry)

    drawn_not_scheduled = [
        {"type": o.get("type"),
         "measured_width_mm": o.get("measured_width_mm"),
         "block": o.get("block")}
        for o in openings if not o.get("name")
    ]

    nos_total = sum(max(1, r.get("nos", 1) or 1) for r in schedule)
    totals_equal_sets_differ = bool(schedule) and (nos_total == len(openings)) and \
        bool(scheduled_not_drawn or drawn_not_scheduled)

    return {
        "matched": matched,
        "scheduled_not_drawn": scheduled_not_drawn,
        "drawn_not_scheduled": drawn_not_scheduled,
        "schedule_nos_total": nos_total,
        "drawn_total": len(openings),
        "totals_equal_sets_differ": totals_equal_sets_differ,
        "clean": not scheduled_not_drawn and not drawn_not_scheduled,
    }
