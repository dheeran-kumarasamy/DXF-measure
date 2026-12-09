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


def _is_wall_layer(name: str) -> bool:
    """Check if a layer name indicates a wall layer."""
    n = name.lower()
    return 'wall' in n and 'elevation' not in n


def _count_wall_entities(dxf) -> int:
    """
    Count wall-bearing entities physically present:
    - LINE entities on wall layers
    - Closed polylines on wall layers
    """
    count = 0
    # Wall lines
    wall_lines = [l for l in getattr(dxf, "lines", []) or []
                  if _is_wall_layer(l.layer)]
    count += len(wall_lines)
    
    # Wall polylines (closed)
    wall_polys = [p for p in getattr(dxf, "polylines", []) or []
                  if _is_wall_layer(p.layer) and p.is_closed]
    count += len(wall_polys)
    
    return count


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

    # ── Walls: independently recount (Fix 4: new check for wall entities) ─────
    expected_walls = _count_wall_entities(dxf)
    reported_walls = sum(g.get("run_count", 0) for g in (wall_groups or []))
    if expected_walls > reported_walls:
        warnings.append(
            f"Walls: {expected_walls} wall-bearing entities present in the DXF but "
            f"only {reported_walls} runs reported ({expected_walls - reported_walls} entities were dropped).")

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
