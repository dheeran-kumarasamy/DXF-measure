"""
Post-extraction wall adjustments (all geometry, deterministic):

  Change 7 — de-duplicate a wall run that coincides with an opening (e.g. a
             Wall-layer line drawn over a window). Prefer the opening.
  Change 6 — corner-aware RC-column subtraction. Each RC column footprint is
             projected onto every wall run; the 1-D overlap is subtracted from
             that run (net = gross − Σ overlaps). A corner column subtracts its
             width from one run and its depth from the perpendicular run — those
             are different physical dimensions occupying the L-corner, so no
             brick is double-removed. Free-standing columns (center > thickness/2
             from every run) subtract nothing.
"""
from __future__ import annotations
import math

GRAZE_MM = 101.6          # ignore overlaps shorter than ~4 in
DEDUP_WIDTH_TOL_MM = 100.0   # run width vs opening width
DEDUP_DIST_MM = 3000.0       # run↔opening proximity (single-line runs only)


# ── Change 7 — wall/opening de-dup ───────────────────────────────────────────

def dedupe_runs_vs_openings(records, openings):
    """
    Drop a wall run that is really an opening artifact. Only SINGLE-LINE runs
    (low-confidence, no parallel partner) are eligible — confident double-line
    walls and short piers are never removed. A single-line run is dropped when an
    opening shares its width and lies near it (a Wall-layer line drawn at a window
    reveal: same width, on the same opening, offset by the wall depth). Returns
    (kept_records, dropped_records).
    """
    kept, dropped = [], []
    for r in records:
        if r.get("kind") != "single-line":
            kept.append(r); continue
        rmx, rmy = r.get("mid_x_mm", 0.0), r.get("mid_y_mm", 0.0)
        rlen = r.get("gross_length_mm", r.get("length_mm", 0.0))
        is_dup = False
        for o in openings or []:
            ox, oy = o.get("x_mm"), o.get("y_mm")
            ow = o.get("measured_width_mm") or o.get("width_mm")
            if ox is None or oy is None or not ow:
                continue
            if abs(rlen - ow) <= DEDUP_WIDTH_TOL_MM and \
               math.hypot(rmx - ox, rmy - oy) <= DEDUP_DIST_MM:
                is_dup = True
                break
        (dropped if is_dup else kept).append(r)
    return kept, dropped


# ── Change 6 — corner-aware column subtraction ───────────────────────────────

def _footprint_axes(width_mm, height_mm, rot_deg):
    """Half-axis vectors of a (rotated) rectangular footprint."""
    r = math.radians(rot_deg or 0.0)
    c, s = math.cos(r), math.sin(r)
    u = ((width_mm / 2) * c, (width_mm / 2) * s)        # along footprint x
    v = (-(height_mm / 2) * s, (height_mm / 2) * c)     # along footprint y
    return u, v


def _overlap_on_run(run, cx, cy, u, v):
    """1-D overlap length of a column footprint on a run axis, or 0 if it does
    not straddle the run centreline / span.

    Corner-aware: a column whose centre sits at (or just beyond) a run ENDPOINT —
    i.e. an L-corner where two perpendicular runs meet — still occupies the wall
    there, so the run span is extended by the column's half-extent at each end.
    The result is capped to the column's full footprint and to the run length, and
    a column genuinely far from the run (centre many widths past the end) still
    returns 0. This is what recovers corner RC columns the plain span test missed.
    """
    x1, y1 = run.get("x1_mm", 0.0), run.get("y1_mm", 0.0)
    x2, y2 = run.get("x2_mm", 0.0), run.get("y2_mm", 0.0)
    dx, dy = x2 - x1, y2 - y1
    L = math.hypot(dx, dy)
    if L < 1e-6:
        return 0.0
    dxu, dyu = dx / L, dy / L            # unit direction
    nxu, nyu = -dyu, dxu                 # unit normal
    s = (cx - x1) * dxu + (cy - y1) * dyu        # column centre along run
    perp = (cx - x1) * nxu + (cy - y1) * nyu     # offset from centreline
    half_along = abs(u[0] * dxu + u[1] * dyu) + abs(v[0] * dxu + v[1] * dyu)
    thickness = run.get("thickness_mm", 0.0) or 0.0
    # touching: the column centre is within half the wall thickness (+~1") of the
    # run centreline — i.e. it sits inside this wall.
    if abs(perp) > thickness / 2 + 25.4:
        return 0.0
    # extend the span by the column half-extent so an L-corner column (centre at a
    # run endpoint) is treated as fully occupying the wall at that corner.
    margin = half_along
    lo = max(-margin, s - half_along)
    hi = min(L + margin, s + half_along)
    ov = min(hi - lo, 2 * half_along, L)
    return ov if ov > GRAZE_MM else 0.0


def subtract_columns(records, columns):
    """
    Subtract embedded RC-column overlaps from wall-run net lengths (mutates the
    run records in place: net_length_mm, column_deduction_mm) and tags each
    column embedded / embedded_in_runs. Returns the total embedded RC footprint
    area (mm²) for the volume deduction.
    """
    embedded_area_mm2 = 0.0
    for g in columns or []:
        if g.get("type") != "RC Column":
            for inst in g.get("instances", []):
                inst["embedded"] = False
            g["embedded"] = False
            continue
        w = g.get("width_mm", 0.0) or 0.0
        h = g.get("height_mm", 0.0) or 0.0
        any_embedded = False
        for inst in g.get("instances", []):
            cx, cy = inst.get("x_mm", 0.0), inst.get("y_mm", 0.0)
            u, v = _footprint_axes(w, h, inst.get("rot_deg", 0.0))
            hit_runs = []
            for r in records:
                if r.get("kind") == "short-pier":
                    continue   # a tiny nib is its own wall; don't let a column zero it
                ov = _overlap_on_run(r, cx, cy, u, v)
                if ov <= 0:
                    continue
                r["net_length_mm"] = round(r.get("net_length_mm", r["gross_length_mm"]) - ov, 1)
                r["column_deduction_mm"] = round(r.get("column_deduction_mm", 0.0) + ov, 1)
                hit_runs.append(r.get("run_id"))
            inst["embedded"] = bool(hit_runs)
            inst["embedded_in_runs"] = hit_runs
            if hit_runs:
                any_embedded = True
                embedded_area_mm2 += w * h
        g["embedded"] = any_embedded
    # clamp nets to >= 0
    for r in records:
        if r.get("net_length_mm", 0.0) < 0:
            r["net_length_mm"] = 0.0
    return embedded_area_mm2
