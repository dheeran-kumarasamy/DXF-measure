"""
Geometry-based opening extractor (Fix 2) — fully deterministic, no LLM.

Windows are clustered from Window-layer LINEs into symbols (not counted per
line). Doors/gates are resolved from block ARC geometry (leaf width = arc
radius × |xscale|; a block with ≥2 arcs is a multi-leaf gate/door). The
Opening Schedule (Fix 6), when present, is authoritative for type, height
(lintel − sill) and nominal width; geometry stays authoritative for what is
physically drawn (counts/positions).
"""
from __future__ import annotations
import math
from collections import defaultdict

WINDOW_GAP_MM = 300.0      # chain Window-layer lines within this gap into a symbol
MIN_WINDOW_MM = 300.0      # ignore window scraps shorter than this
MAX_WINDOW_MM = 2500.0     # reject oversized spans (railings/outlines/slab edges)
MAX_LARGE_WINDOW_MM = 5000.0  # wide window / fixed-glass opening boxes & glass spans
JOINERY_TAG_MATCH_DIST_MM = 1200.0
WIDTH_MATCH_TOL_MM = 200.0  # schedule↔geometry width match tolerance
WINDOW_ORIENTATION_TOL_DEG = 12.0
WINDOW_SINGLE_LINE_LOW_CONF = True
EDGE_NEAR_EXTENT_MARGIN_RATIO = 0.03
WINDOW_GAP_WIDTH_TOL_MM = 300.0
WINDOW_GAP_POSITION_TOL_MM = 150.0
WINDOW_SHAPE_MIN_LINES = 2
WINDOW_SHAPE_MAX_LINES = 4
WINDOW_SHAPE_SPREAD_MAX_MM = 600.0
WINDOW_SHAPE_LENGTH_TOL_RATIO = 0.35
STD_DOOR_H_MM = 2100.0
STD_WINDOW_H_MM = 1200.0
HOST_WALL_THICKNESS_TOL_MM = 5.0
HOST_WALL_PERP_PAD_MM = 120.0
HOST_WALL_GAP_MATCH_DIST_MM = 250.0
HOST_WALL_GAP_WIDTH_TOL_MM = 300.0

# ─── Bug-1 fix: wall-path tolerance buffer ───────────────────────────────────
# Many DXFs draw window symbols directly over an unbroken wall — there is no
# physical "gap" entity in the polyline.  When a candidate cluster on a glass /
# window-opening layer is parallel-to and overlaps a real wall LINE within this
# spatial tolerance, treat it as a valid window even without a derived gap.
WINDOW_WALL_PROXIMITY_MM = 300.0          # perpendicular tolerance to wall axis
WINDOW_WALL_OVERLAP_FACTOR = 0.5          # ≥50% of cluster span must overlap wall
WALL_PROXIMITY_LAYERS = (
    "a-glass",
    "a-window opening",
    "a-window",
)

# ─── Column-aware opening boundaries (wall↔wall, wall↔column, column↔column) ──
# Central invariant: a column footprint edge is a valid opening jamb, exactly
# like a wall-face line.  These tunables drive the gap-anchored window seeding
# and single-line column-jamb promotion that recover windows packed against, or
# sandwiched between, embedded RC columns.
#
# Gap-anchored seeding: for every detected wall gap (a break in a wall face that
# is bounded by wall material OR a column on either end), gather the glazing
# LINEs that fall *inside* that gap span and emit one window for the gap.  This
# is robust against the union-find cluster collapse that previously fused several
# windows + bridging face lines into a single oversized, zero-width blob.
GAP_SEED_MAX_MM = 3500.0          # max plausible window width (applied to a gap)
GAP_SEED_PERP_TOL_MM = 270.0      # ≥ wall thickness so both wall faces capture
                                  # the same glazing lines (de-duped afterwards)
GAP_SEED_CONTAIN_MARGIN_MM = 90.0  # a glazing line must stay within the gap span
                                   # (+margin) — this rejects long bridging/face
                                   # lines that span solid wall between windows
GAP_SEED_MIN_COVER_RATIO = 0.45   # a glazing line must cover ≥45% of the gap
GAP_SEED_MIN_LINES = 1            # at least one contained glazing line
GAP_SEED_DEDUP_MM = 200.0         # collapse the two wall-face gaps of one window
JAMB_FACE_TOL_MM = 120.0          # endpoint "lands on a wall/column face" tol
COLUMN_FOOTPRINT_PAD_MM = 5.0     # tolerance when masking column-edge lines


def _column_footprints(columns, unit_to_mm):
    """
    Flatten the column report into axis-aligned footprint rectangles (mm).

    Each instance of every column group becomes a rectangle centred on
    (x_mm, y_mm) with the group's width/height.  These rectangles are used both
    as *jamb-capable boundaries* (a column face can close an opening) and to mask
    column-edge line segments out of the window line-clustering input.
    """
    rects = []
    for g in columns or []:
        w = float(g.get("width_mm") or 0.0)
        h = float(g.get("height_mm") or 0.0)
        if w <= 0.0 or h <= 0.0:
            continue
        for inst in g.get("instances", []) or []:
            cx = float(inst.get("x_mm") or 0.0)
            cy = float(inst.get("y_mm") or 0.0)
            rects.append({
                "cx": cx,
                "cy": cy,
                "w": w,
                "h": h,
                "minx": cx - w / 2.0,
                "maxx": cx + w / 2.0,
                "miny": cy - h / 2.0,
                "maxy": cy + h / 2.0,
                "type": g.get("type"),
            })
    return rects


def _line_in_column_footprint(line, unit_to_mm, footprints, pad=COLUMN_FOOTPRINT_PAD_MM):
    """True when a LINE lies on/inside a column footprint (an edge of the block)."""
    if not footprints:
        return False
    x1 = line.x1 * unit_to_mm
    y1 = line.y1 * unit_to_mm
    x2 = line.x2 * unit_to_mm
    y2 = line.y2 * unit_to_mm
    for f in footprints:
        if (f["minx"] - pad <= x1 <= f["maxx"] + pad and
                f["minx"] - pad <= x2 <= f["maxx"] + pad and
                f["miny"] - pad <= y1 <= f["maxy"] + pad and
                f["miny"] - pad <= y2 <= f["maxy"] + pad):
            return True
    return False


def _column_jamb_points(footprints):
    """
    Face-centre points of every column footprint — the locations a single
    glazing line's open end may legitimately abut.  Returns a list of (x, y) mm.
    """
    pts = []
    for f in footprints or []:
        cx, cy = f["cx"], f["cy"]
        pts.append((f["minx"], cy))
        pts.append((f["maxx"], cy))
        pts.append((cx, f["miny"]))
        pts.append((cx, f["maxy"]))
        # corners too (column abutting at a corner)
        pts.append((f["minx"], f["miny"]))
        pts.append((f["minx"], f["maxy"]))
        pts.append((f["maxx"], f["miny"]))
        pts.append((f["maxx"], f["maxy"]))
    return pts


def _line_orientation(line):
    """'h' (horizontal), 'v' (vertical) or 'd' (diagonal) within window tol."""
    a = (getattr(line, "angle_deg", 0.0) or 0.0) % 180.0
    if a <= WINDOW_ORIENTATION_TOL_DEG or a >= 180.0 - WINDOW_ORIENTATION_TOL_DEG:
        return "h"
    if abs(a - 90.0) <= WINDOW_ORIENTATION_TOL_DEG:
        return "v"
    return "d"


def _seed_windows_from_gaps(lines, wall_gaps, unit_to_mm, footprints):
    """
    Requirement 3 & 5 — gap/column-aware window seeding.

    For each detected wall gap (already produced for wall↔wall, wall↔column and
    column↔column boundaries, since a wall face simply breaks at the opening),
    collect the glazing LINEs that are parallel to the gap axis and *contained*
    within the gap span, then emit one window candidate per gap.  Long bridging
    "face" lines (which span solid wall between windows and previously fused
    clusters) are excluded by the containment test.

    Returns (seed_syms, consumed_line_ids).
    """
    seeds = []
    consumed = set()
    if not wall_gaps:
        return seeds, consumed

    for g in wall_gaps:
        gw = float(g.get("width_mm") or 0.0)
        if gw < MIN_WINDOW_MM or gw > GAP_SEED_MAX_MM:
            continue
        ax = (g.get("axis_angle_deg") or 0.0) % 180.0
        vertical = abs(ax - 90.0) <= WINDOW_ORIENTATION_TOL_DEG
        gx1 = float(g.get("x1_mm", 0.0)); gy1 = float(g.get("y1_mm", 0.0))
        gx2 = float(g.get("x2_mm", 0.0)); gy2 = float(g.get("y2_mm", 0.0))
        if vertical:
            g_perp = (gx1 + gx2) / 2.0
            gt0, gt1 = sorted((gy1, gy2))
        else:
            g_perp = (gy1 + gy2) / 2.0
            gt0, gt1 = sorted((gx1, gx2))

        matched = []
        for l in lines:
            if l.id in consumed:
                continue
            lang = (getattr(l, "angle_deg", 0.0) or 0.0) % 180.0
            da = abs(lang - ax)
            da = min(da, 180.0 - da)
            if da > WINDOW_ORIENTATION_TOL_DEG:
                continue
            x1 = l.x1 * unit_to_mm; y1 = l.y1 * unit_to_mm
            x2 = l.x2 * unit_to_mm; y2 = l.y2 * unit_to_mm
            if vertical:
                lperp = (x1 + x2) / 2.0
                lt0, lt1 = sorted((y1, y2))
            else:
                lperp = (y1 + y2) / 2.0
                lt0, lt1 = sorted((x1, x2))
            if abs(lperp - g_perp) > GAP_SEED_PERP_TOL_MM:
                continue
            # Containment: the glazing line must sit within the gap span; this
            # rejects long face/bridge lines that run across solid wall.
            if lt0 < gt0 - GAP_SEED_CONTAIN_MARGIN_MM:
                continue
            if lt1 > gt1 + GAP_SEED_CONTAIN_MARGIN_MM:
                continue
            if (lt1 - lt0) < GAP_SEED_MIN_COVER_RATIO * gw:
                continue
            matched.append(l)

        if len(matched) < GAP_SEED_MIN_LINES:
            continue

        xs = [c for l in matched for c in (l.x1, l.x2)]
        ys = [c for l in matched for c in (l.y1, l.y2)]
        cx = sum(c for l in matched for c in (l.x1, l.x2)) / (2 * len(matched))
        cy = sum(c for l in matched for c in (l.y1, l.y2)) / (2 * len(matched))
        bb = {
            "minx": min(xs) * unit_to_mm, "maxx": max(xs) * unit_to_mm,
            "miny": min(ys) * unit_to_mm, "maxy": max(ys) * unit_to_mm,
        }
        for l in matched:
            consumed.add(l.id)
        seeds.append({
            "measured_width_mm": round(gw, 1),
            "n_lines": len(matched),
            "cx": cx,
            "cy": cy,
            "confidence": "high",
            "gap_id": g.get("id"),
            "axis": ax,
            "bbox": bb,
            "reason": "gap_matched",
        })

    # De-duplicate the two wall-face gaps of one physical opening (they capture
    # the same glazing lines and produce the same centre/width).  Keep the first
    # (lowest gap id), preserving the historical widths of already-correct
    # windows.
    deduped = []
    seen = set()
    for s in seeds:
        key = (
            "v" if abs((s["axis"] % 180.0) - 90.0) <= WINDOW_ORIENTATION_TOL_DEG else "h",
            round((s["cx"] * unit_to_mm) / GAP_SEED_DEDUP_MM),
            round((s["cy"] * unit_to_mm) / GAP_SEED_DEDUP_MM),
        )
        if key in seen:
            continue
        seen.add(key)
        deduped.append(s)
    return deduped, consumed


def _split_cluster(members, unit_to_mm, footprints):
    """
    Requirement 2 — split an oversized cluster instead of rejecting it.

    Drops long bridging/face lines (length > MAX_WINDOW_MM, which are not
    glazing), separates the remainder by orientation (column-corner fusions mix
    H and V edges) and re-clusters each orientation group.  Returns a list of
    sub-clusters for independent re-evaluation.
    """
    glazing = [l for l in members if (l.length * unit_to_mm) <= MAX_WINDOW_MM]
    if not glazing:
        return []
    horiz = [l for l in glazing if _line_orientation(l) == "h"]
    vert = [l for l in glazing if _line_orientation(l) == "v"]
    subs = []
    for group in (horiz, vert):
        if group:
            subs.extend(_cluster_window_lines(group, unit_to_mm))
    return subs


def _single_line_column_jamb(line, unit_to_mm, footprints, wall_gaps):
    """
    Requirement 4 — promote a single glazing line when *both* of its ends abut a
    jamb-capable edge (a wall-face/gap end or a column face).  Returns True when
    the line is a valid window edge, else False.
    """
    jamb_pts = list(_column_jamb_points(footprints))
    for g in wall_gaps or []:
        jamb_pts.append((float(g.get("x1_mm", 0.0)), float(g.get("y1_mm", 0.0))))
        jamb_pts.append((float(g.get("x2_mm", 0.0)), float(g.get("y2_mm", 0.0))))
    if not jamb_pts:
        return False
    ends = [(line.x1 * unit_to_mm, line.y1 * unit_to_mm),
            (line.x2 * unit_to_mm, line.y2 * unit_to_mm)]
    bounded = 0
    for ex, ey in ends:
        if any(math.hypot(ex - px, ey - py) <= JAMB_FACE_TOL_MM for px, py in jamb_pts):
            bounded += 1
    return bounded >= 2


def _distance_between_lines_mm(a, b, unit_to_mm):
    pa = [(a.x1, a.y1), (a.x2, a.y2)]
    pb = [(b.x1, b.y1), (b.x2, b.y2)]
    return min(math.hypot((p[0] - q[0]) * unit_to_mm, (p[1] - q[1]) * unit_to_mm)
               for p in pa for q in pb)


def _cluster_window_and_glass_lines(window_opening_lines, glass_lines, unit_to_mm):
    all_lines = list(window_opening_lines or []) + list(glass_lines or [])
    clusters = []
    used = set()
    for i, line_a in enumerate(all_lines):
        if i in used:
            continue
        cluster = [line_a]
        used.add(i)
        for j, line_b in enumerate(all_lines):
            if j in used:
                continue
            if _distance_between_lines_mm(line_a, line_b, unit_to_mm) < 300.0:
                cluster.append(line_b)
                used.add(j)
        clusters.append(cluster)
    return clusters


def _cluster_width_mm(members, unit_to_mm):
    xs = [c for l in members for c in (l.x1, l.x2)]
    ys = [c for l in members for c in (l.y1, l.y2)]
    if not xs or not ys:
        return 0.0
    return max((max(xs) - min(xs)) * unit_to_mm, (max(ys) - min(ys)) * unit_to_mm)


def _merge_double_leaf_doors(doors):
    merged = []
    used = set()

    for i, da in enumerate(doors):
        if i in used:
            continue
        partner = None
        for j, db in enumerate(doors):
            if j in used or j == i:
                continue
            same_block = da.get("block") == db.get("block")
            opposite_mirror = da.get("mirrored") != db.get("mirrored")
            wa = float(da.get("nominal_width_mm") or 0)
            wb = float(db.get("nominal_width_mm") or 0)
            similar_nom = abs(wa - wb) <= 5
            near = math.dist((float(da.get("x_mm", 0)), float(da.get("y_mm", 0))),
                             (float(db.get("x_mm", 0)), float(db.get("y_mm", 0)))) <= 300
            if same_block and opposite_mirror and similar_nom and near:
                partner = (j, db)
                break

        if partner:
            j, db = partner
            used.add(i)
            used.add(j)
            aw = float(da.get("measured_width_mm") or 0)
            bw = float(db.get("measured_width_mm") or 0)
            an = float(da.get("nominal_width_mm") or 0)
            bn = float(db.get("nominal_width_mm") or 0)
            merged.append({
                **da,
                "leaf_count": 2,
                "leaf_widths_mm": [round(aw, 1), round(bw, 1)],
                "measured_width_mm": round(aw + bw, 1),
                "nominal_width_mm": round(an + bn, 1) if (an or bn) else None,
                "width_mm": round((an or aw) + (bn or bw), 1),
                "x_mm": round((float(da.get("x_mm", 0)) + float(db.get("x_mm", 0))) / 2.0, 1),
                "y_mm": round((float(da.get("y_mm", 0)) + float(db.get("y_mm", 0))) / 2.0, 1),
                "mirrored": None,
            })
        else:
            used.add(i)
            merged.append(da)

    return merged


def _is_window_layer(name: str) -> bool:
    n = (name or "").lower()
    return "window" in n and "elev" not in n


def _is_mixed_opening_layer(name: str) -> bool:
    n = (name or "").lower()
    return ("door" in n and "window" in n and "elev" not in n)


def _cluster_window_lines(lines, unit_to_mm):
    """Union-find chain Window LINEs into symbols by nearest-endpoint gap."""
    tol = WINDOW_GAP_MM / unit_to_mm
    parent = {l.id: l.id for l in lines}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a

    def gap(a, b):
        pa = [(a.x1, a.y1), (a.x2, a.y2)]
        pb = [(b.x1, b.y1), (b.x2, b.y2)]
        return min(math.hypot(p[0]-q[0], p[1]-q[1]) for p in pa for q in pb)

    for i in range(len(lines)):
        for j in range(i + 1, len(lines)):
            if gap(lines[i], lines[j]) <= tol:
                parent[find(lines[i].id)] = find(lines[j].id)

    comps = defaultdict(list)
    for l in lines:
        comps[find(l.id)].append(l)
    return list(comps.values())


def _cluster_span_mm(members, unit_to_mm):
    xs = [c for l in members for c in (l.x1, l.x2)]
    ys = [c for l in members for c in (l.y1, l.y2)]
    return max(max(xs) - min(xs), max(ys) - min(ys)) * unit_to_mm


def _cluster_bbox_mm(members, unit_to_mm):
    xs = [c for l in members for c in (l.x1, l.x2)]
    ys = [c for l in members for c in (l.y1, l.y2)]
    return {
        "minx": min(xs) * unit_to_mm,
        "maxx": max(xs) * unit_to_mm,
        "miny": min(ys) * unit_to_mm,
        "maxy": max(ys) * unit_to_mm,
    }


def _cluster_axis_angle(members):
    if not members:
        return None
    angles = []
    for l in members:
        a = l.angle_deg % 180
        angles.append(a)
    base = angles[0]
    for a in angles[1:]:
        da = abs(a - base)
        da = min(da, 180 - da)
        if da > WINDOW_ORIENTATION_TOL_DEG:
            return None

    # Stable mean on a modulo-180 axis. If a cluster straddles 0/180 wrap,
    # unwrap large angles for averaging.
    if (max(angles) - min(angles)) > 90:
        unwrapped = [a - 180 if a > 90 else a for a in angles]
        mean = sum(unwrapped) / len(unwrapped)
        return mean % 180
    return sum(angles) / len(angles)


def _touches_extent(bb, extent, margin_mm):
    if not extent:
        return False
    return (
        abs(bb["minx"] - extent["minx"]) <= margin_mm or
        abs(bb["maxx"] - extent["maxx"]) <= margin_mm or
        abs(bb["miny"] - extent["miny"]) <= margin_mm or
        abs(bb["maxy"] - extent["maxy"]) <= margin_mm
    )


def _wall_extent_mm(wall_lines, wall_polylines, unit_to_mm):
    xs = [c for l in (wall_lines or []) for c in (l.x1, l.x2)]
    ys = [c for l in (wall_lines or []) for c in (l.y1, l.y2)]
    for poly in wall_polylines or []:
        for vx, vy in getattr(poly, "vertices", None) or []:
            xs.append(vx)
            ys.append(vy)
    if not xs or not ys:
        return None
    return {
        "minx": min(xs) * unit_to_mm,
        "maxx": max(xs) * unit_to_mm,
        "miny": min(ys) * unit_to_mm,
        "maxy": max(ys) * unit_to_mm,
    }


def _line_extent_mm(lines, unit_to_mm):
    return _wall_extent_mm(lines, None, unit_to_mm)


def _distance_point_to_segment(px, py, x1, y1, x2, y2):
    vx, vy = x2 - x1, y2 - y1
    wx, wy = px - x1, py - y1
    c1 = vx * wx + vy * wy
    if c1 <= 0:
        return math.hypot(px - x1, py - y1)
    c2 = vx * vx + vy * vy
    if c2 <= c1:
        return math.hypot(px - x2, py - y2)
    b = c1 / c2
    bx, by = x1 + b * vx, y1 + b * vy
    return math.hypot(px - bx, py - by)


def _cluster_matches_wall_gap(cx_mm, cy_mm, width_mm, axis_angle, wall_gaps):
    if not wall_gaps:
        return None
    for g in wall_gaps:
        gap_width = float(g.get("width_mm", 0) or 0)
        if abs(gap_width - width_mm) > WINDOW_GAP_WIDTH_TOL_MM:
            continue
        ga = (g.get("axis_angle_deg", 0.0) or 0.0) % 180
        da = abs((axis_angle or 0) - ga)
        da = min(da, 180 - da)
        if da > WINDOW_ORIENTATION_TOL_DEG:
            continue
        d = _distance_point_to_segment(
            cx_mm,
            cy_mm,
            g.get("x1_mm", 0.0),
            g.get("y1_mm", 0.0),
            g.get("x2_mm", 0.0),
            g.get("y2_mm", 0.0),
        )
        if d <= WINDOW_GAP_POSITION_TOL_MM:
            return g
    return None


def _cluster_matches_wall_axis(
    cx_mm,
    cy_mm,
    width_mm,
    axis_angle,
    wall_lines,
    unit_to_mm,
    tol_mm: float = WINDOW_WALL_PROXIMITY_MM,
    overlap_factor: float = WINDOW_WALL_OVERLAP_FACTOR,
):
    """
    Bug-1 fix: tolerance-buffer match against the actual wall LINE path.

    Returns the matched wall line (or None).  A cluster matches when:

      * it is parallel to the wall line (within WINDOW_ORIENTATION_TOL_DEG),
      * its centre lies within `tol_mm` perpendicular distance of the wall axis,
      * its longitudinal span overlaps the wall segment by at least
        `overlap_factor` × cluster width.

    This recovers windows drawn directly over a continuous wall (no derived
    "gap" present), which previously triggered ``single_line_no_gap_match`` or
    ``shape_not_confident_without_gap`` rejection reasons.
    """
    if not wall_lines or axis_angle is None or width_mm <= 0:
        return None

    half_width = width_mm * 0.5
    min_overlap = max(0.0, overlap_factor * width_mm)

    for ln in wall_lines:
        # Native → mm endpoints.
        x1_mm = ln.x1 * unit_to_mm
        y1_mm = ln.y1 * unit_to_mm
        x2_mm = ln.x2 * unit_to_mm
        y2_mm = ln.y2 * unit_to_mm

        # Parallelism test (mod 180).
        wall_angle = (getattr(ln, "angle_deg", 0.0) or 0.0) % 180.0
        da = abs((axis_angle % 180.0) - wall_angle)
        da = min(da, 180 - da)
        if da > WINDOW_ORIENTATION_TOL_DEG:
            continue

        # Perpendicular distance from cluster centre to the wall segment.
        perp = _distance_point_to_segment(cx_mm, cy_mm, x1_mm, y1_mm, x2_mm, y2_mm)
        if perp > tol_mm:
            continue

        # Longitudinal overlap: project both onto the wall direction.
        wx, wy = (x2_mm - x1_mm), (y2_mm - y1_mm)
        wlen = math.hypot(wx, wy)
        if wlen < 1e-6:
            continue
        ux, uy = wx / wlen, wy / wlen

        # Project the wall (t-range) and the cluster footprint (centre ± half_width).
        wt0 = 0.0
        wt1 = wlen
        ct = (cx_mm - x1_mm) * ux + (cy_mm - y1_mm) * uy
        ct0, ct1 = ct - half_width, ct + half_width
        overlap = max(0.0, min(wt1, ct1) - max(wt0, ct0))
        if overlap < min_overlap:
            continue

        return ln

    return None


def _is_well_formed_window_shape(members, unit_to_mm, axis_angle):
    if axis_angle is None:
        return False
    if not (WINDOW_SHAPE_MIN_LINES <= len(members) <= WINDOW_SHAPE_MAX_LINES):
        return False

    lengths = [l.length * unit_to_mm for l in members]
    if not lengths:
        return False
    max_len = max(lengths)
    if max_len <= 0:
        return False
    # No length-ratio check here: a valid window symbol can have end-cap lines
    # that are shorter than the main span lines.  The span filter (MIN/MAX_WINDOW_MM)
    # already rejects outliers at the cluster level.

    r = math.radians(axis_angle)
    nx, ny = -math.sin(r), math.cos(r)
    perp_vals = []
    for l in members:
        mx = (l.x1 + l.x2) / 2.0
        my = (l.y1 + l.y2) / 2.0
        perp_vals.append((mx * nx + my * ny) * unit_to_mm)
    if not perp_vals:
        return False
    return (max(perp_vals) - min(perp_vals)) <= WINDOW_SHAPE_SPREAD_MAX_MM


def _centroid(members):
    xs = [c for l in members for c in (l.x1, l.x2)]
    ys = [c for l in members for c in (l.y1, l.y2)]
    return sum(xs) / len(xs), sum(ys) / len(ys)


def _type_from_description(desc: str) -> str:
    d = (desc or "").lower()
    if "slid" in d:
        return "door"          # sliding door
    if "door" in d:
        return "door"
    if "glaz" in d or "glad" in d or "glass" in d or "window" in d or "ventilator" in d:
        return "window"
    if "open" in d:
        return "opening"
    return "window"


def _match_schedule(width_mm, schedule, used_counts, allowed_types):
    """
    Nearest schedule row by width, within tolerance, restricted to compatible
    types (so a Window-layer symbol never matches a Door row) and respecting each
    row's Nos count (a row with Nos=2 can back two drawn symbols).
    """
    best, best_d = None, WIDTH_MATCH_TOL_MM
    for r in schedule or []:
        if _type_from_description(r["description"]) not in allowed_types:
            continue
        if used_counts.get(id(r), 0) >= max(1, r.get("nos", 1)):
            continue
        d = abs(r["width_mm"] - width_mm)
        if d < best_d:           # strict: ties prefer the earlier schedule row
            best, best_d = r, d
    return best


def _extract_plan_opening_tags(dxf, u: float) -> list[dict]:
    """
    Collect plan-space opening callout tags (e.g. JOINERY_LEGEND labels like W1,
    KW1, V1, MD, J1/D1) and merge vertically stacked label tokens into pairs.
    """
    records = getattr(dxf, "text_records", None) or []
    raw_tags = []
    for x, y, txt, layer in records:
        lyr = (layer or "").lower()
        if not any(tok in lyr for tok in ("joinery", "legend", "tag")):
            continue
        t = (txt or "").strip()
        if not t or len(t) > 16 or "schedule" in t.lower():
            continue
        raw_tags.append((x * u, y * u, t))

    if not raw_tags:
        return []

    used = [False] * len(raw_tags)
    clusters = []
    for i, (xi, yi, ti) in enumerate(raw_tags):
        if used[i]:
            continue
        used[i] = True
        group = [(xi, yi, ti)]
        for j, (xj, yj, tj) in enumerate(raw_tags):
            if used[j]:
                continue
            # Vertically stacked badge tokens (e.g. J1 over D1): same X column, close in Y.
            if abs(xi - xj) <= 200.0 and abs(yi - yj) <= 350.0:
                used[j] = True
                group.append((xj, yj, tj))
        group.sort(key=lambda g: -g[1])
        tokens = [g[2] for g in group]
        candidates = []
        if len(tokens) >= 2:
            candidates.append("/".join(tokens))
            candidates.append("/".join(reversed(tokens)))
        candidates.extend(tokens)
        clusters.append({
            "x_mm": sum(g[0] for g in group) / len(group),
            "y_mm": sum(g[1] for g in group) / len(group),
            "candidates": candidates,
            "consumed": False,
        })
    return clusters


def _match_schedule_by_tag(
    cx_mm: float,
    cy_mm: float,
    width_mm: float,
    schedule: list,
    used_counts: dict,
    allowed_types: set,
    plan_tags: list[dict],
):
    """Match an opening at (cx_mm, cy_mm) against the closest JOINERY_LEGEND tag + schedule."""
    if not plan_tags or not schedule:
        return None

    nearby = []
    for pt in plan_tags:
        if pt.get("consumed"):
            continue
        dist = math.hypot(pt["x_mm"] - cx_mm, pt["y_mm"] - cy_mm)
        if dist <= JOINERY_TAG_MATCH_DIST_MM:
            nearby.append((dist, pt))
    nearby.sort(key=lambda item: item[0])

    for _dist, pt in nearby:
        cand_norms = [c.strip().lower() for c in pt["candidates"] if c.strip()]
        # 1. Exact schedule name match first
        exact_hits = []
        for r in schedule:
            if _type_from_description(r.get("description", "")) not in allowed_types:
                continue
            if used_counts.get(id(r), 0) >= max(1, r.get("nos", 1)):
                continue
            rname = (r.get("name") or "").strip().lower()
            if rname in cand_norms and abs(float(r.get("width_mm") or 0) - width_mm) <= WIDTH_MATCH_TOL_MM * 1.5:
                exact_hits.append((abs(float(r.get("width_mm") or 0) - width_mm), r))
        if exact_hits:
            exact_hits.sort(key=lambda item: item[0])
            pt["consumed"] = True
            return exact_hits[0][1]

        # 2. Prefix match (e.g. plan tag 'DO3' matching schedule row 'DO' of same width)
        pref_hits = []
        for r in schedule:
            if _type_from_description(r.get("description", "")) not in allowed_types:
                continue
            if used_counts.get(id(r), 0) >= max(1, r.get("nos", 1)):
                continue
            rname = (r.get("name") or "").strip().lower()
            if rname and any(cn.startswith(rname) for cn in cand_norms):
                dw = abs(float(r.get("width_mm") or 0) - width_mm)
                if dw <= WIDTH_MATCH_TOL_MM:
                    pref_hits.append((dw, r))
        if pref_hits:
            pref_hits.sort(key=lambda item: item[0])
            pt["consumed"] = True
            return pref_hits[0][1]

    return None


def _outer_w_window_polylines(w_polys: list, u: float) -> list:
    """Drop concentric inner glazing frames inside outer 'W' window rectangles."""
    rects = []
    for p in w_polys or []:
        verts = getattr(p, "vertices", None) or []
        if len(verts) < 3 or not getattr(p, "is_closed", False):
            continue
        xs = [v[0] for v in verts]
        ys = [v[1] for v in verts]
        minx, maxx = min(xs), max(xs)
        miny, maxy = min(ys), max(ys)
        w_mm = (maxx - minx) * u
        h_mm = (maxy - miny) * u
        rects.append((w_mm * h_mm, p, minx, maxx, miny, maxy, w_mm, h_mm))
    rects.sort(key=lambda item: -item[0])

    outer = []
    for _area, p, minx, maxx, miny, maxy, w_mm, h_mm in rects:
        cx = (minx + maxx) / 2.0
        cy = (miny + maxy) / 2.0
        is_inner = False
        for o_minx, o_maxx, o_miny, o_maxy in outer:
            pad = 25.0 / u
            if (o_minx - pad <= cx <= o_maxx + pad and o_miny - pad <= cy <= o_maxy + pad
                    and minx >= o_minx - pad and maxx <= o_maxx + pad
                    and miny >= o_miny - pad and maxy <= o_maxy + pad):
                is_inner = True
                break
        if not is_inner:
            outer.append((minx, maxx, miny, maxy))
            yield p, minx, maxx, miny, maxy, w_mm, h_mm


def _transformed_door_block_metrics(dxf, ins, u: float) -> dict | None:
    """
    Resolve structural opening width, wall-line center, and wall axis angle from
    transformed block ARC/LINE/POLYLINE geometry when block scale_x is a dimensionless
    multiplier or when a door block (e.g. French Door) contains no ARC entities.
    """
    bn = getattr(ins, "block_name", None)
    if not bn:
        return None
    blk_lines = (getattr(dxf, "block_lines", {}) or {}).get(bn, []) or []
    blk_polys = (getattr(dxf, "block_polylines", {}) or {}).get(bn, []) or []
    arc_recs = (getattr(dxf, "block_arc_records", {}) or {}).get(bn, []) or []
    if not blk_lines and not blk_polys:
        return None

    bx, by = (getattr(dxf, "block_base", {}) or {}).get(bn, (0.0, 0.0))
    pts_local = []
    for ln in blk_lines:
        pts_local.append((ln.x1 - bx, ln.y1 - by))
        pts_local.append((ln.x2 - bx, ln.y2 - by))
    for poly in blk_polys:
        for vx, vy in getattr(poly, "vertices", []) or []:
            pts_local.append((vx - bx, vy - by))
    if len(pts_local) < 2:
        return None

    lxs = [p[0] for p in pts_local]
    lys = [p[1] for p in pts_local]
    min_lx, max_lx = min(lxs), max(lxs)
    min_ly, max_ly = min(lys), max(lys)
    dx_local = max_lx - min_lx
    dy_local = max_ly - min_ly
    if dx_local <= 1e-6 and dy_local <= 1e-6:
        return None

    sx = float(getattr(ins, "scale_x", 1.0) or 1.0)
    sy = float(getattr(ins, "scale_y", 1.0) or 1.0)
    rot_deg = float(getattr(ins, "rotation", 0.0) or 0.0)
    rad = math.radians(rot_deg)
    ca, sa = math.cos(rad), math.sin(rad)

    def _to_world_mm(lx: float, ly: float) -> tuple[float, float]:
        xs_i, ys_i = lx * sx, ly * sy
        return (
            (float(ins.x) + xs_i * ca - ys_i * sa) * u,
            (float(ins.y) + xs_i * sa + ys_i * ca) * u,
        )

    wpts = []
    for x, y in ((min_lx, min_ly), (min_lx, max_ly), (max_lx, min_ly), (max_lx, max_ly)):
        xs_i, ys_i = x * sx, y * sy
        wpts.append((float(ins.x) + xs_i * ca - ys_i * sa, float(ins.y) + xs_i * sa + ys_i * ca))
    world_bbox_mm = (
        min(p[0] for p in wpts) * u,
        min(p[1] for p in wpts) * u,
        max(p[0] for p in wpts) * u,
        max(p[1] for p in wpts) * u,
    )

    # Special case: minimal 2-line open-leaf door blocks without explicit jamb lines
    # (e.g. a 2-line ajar door symbol). Anchor centerline on the closed leaf
    # segment bounding the arc sweep rather than averaging over the open leaf tip.
    if len(arc_recs) == 1 and len(blk_lines) == 2 and not blk_polys:
        arc = arc_recs[0]
        h_tol = max(0.5, 0.1 * arc.radius)
        for ln in blk_lines:
            if abs(ln.length - arc.radius) > max(0.5, 0.15 * arc.radius):
                continue
            d1 = math.hypot(ln.x1 - arc.cx, ln.y1 - arc.cy)
            d2 = math.hypot(ln.x2 - arc.cx, ln.y2 - arc.cy)
            if min(d1, d2) > h_tol:
                continue
            tip_x, tip_y = (ln.x2, ln.y2) if d1 <= d2 else (ln.x1, ln.y1)
            leaf_ang = math.degrees(math.atan2(tip_y - arc.cy, tip_x - arc.cx)) % 360.0
            a_diffs = [
                min(abs(leaf_ang - (a % 360.0)), 360.0 - abs(leaf_ang - (a % 360.0)))
                for a in (arc.start_angle_deg, arc.end_angle_deg)
            ]
            if min(a_diffs) <= 5.0:
                ldx = abs(ln.x2 - ln.x1)
                ldy = abs(ln.y2 - ln.y1)
                mid_lx = ((ln.x1 + ln.x2) / 2.0) - bx
                mid_ly = ((ln.y1 + ln.y2) / 2.0) - by
                if ldx >= ldy:
                    w_mm = arc.radius * abs(sx) * u
                    axis_deg = rot_deg % 180.0
                else:
                    w_mm = arc.radius * abs(sy) * u
                    axis_deg = (rot_deg + 90.0) % 180.0
                wx_mm, wy_mm = _to_world_mm(mid_lx, mid_ly)
                return {
                    "width_mm": round(w_mm, 1),
                    "x_mm": round(wx_mm, 1),
                    "y_mm": round(wy_mm, 1),
                    "axis_deg": axis_deg,
                    "world_bbox_mm": world_bbox_mm,
                }

    # Identify opening width axis in block-local coordinates:
    # 1) High-aspect blocks (e.g. double doors or French doors) align width along
    #    the longer extent.
    # 2) Quarter-turn swing blocks (dx ≈ dy) anchor their wall frame near local 0:
    #    check which axis spans wider within a 10" jamb band around the base point.
    if max(dx_local, dy_local) > 1.5 * max(min(dx_local, dy_local), 1e-6):
        width_axis = "x" if dx_local >= dy_local else "y"
    else:
        band = max(10.0, 0.28 * min(dx_local, dy_local))
        x_near_y0 = [x for (x, y) in pts_local if abs(y) <= band]
        y_near_x0 = [y for (x, y) in pts_local if abs(x) <= band]
        span_x_band = (max(x_near_y0) - min(x_near_y0)) if len(x_near_y0) >= 2 else 0.0
        span_y_band = (max(y_near_x0) - min(y_near_x0)) if len(y_near_x0) >= 2 else 0.0
        width_axis = "x" if span_x_band >= span_y_band else "y"

    arc_centers_local = [(a.cx - bx, a.cy - by) for a in arc_recs]

    if width_axis == "x":
        width_mm = dx_local * abs(sx) * u
        mid_w = (min_lx + max_lx) / 2.0
        band_d = [y for (x, y) in pts_local if abs(y) <= max(10.0, 0.25 * dy_local)]
        if len(arc_centers_local) >= 2:
            ays = [c[1] for c in arc_centers_local]
            if (max(ays) - min(ays)) <= 2.0 and not band_d:
                mid_d = sum(ays) / len(ays)
            elif band_d:
                mid_d = (min(band_d) + max(band_d)) / 2.0
            else:
                mid_d = sum(ays) / len(ays)
        elif not arc_recs:
            # Look for long frame/track lines running along width_axis (handles
            # sliding/French doors whose threshold strip is offset from local y=0).
            frame_ys = [
                (ln.mid_y - by)
                for ln in blk_lines
                if ln.length >= max(4.0, 0.10 * dx_local)
                and min(abs((ln.angle_deg % 180.0)), 180.0 - abs((ln.angle_deg % 180.0))) <= 3.0
            ]
            if frame_ys and (max(frame_ys) - min(frame_ys)) <= max(12.0, 0.35 * dy_local):
                mid_d = (min(frame_ys) + max(frame_ys)) / 2.0
            elif band_d:
                mid_d = (min(band_d) + max(band_d)) / 2.0
            else:
                mid_d = (min_ly + max_ly) / 2.0
        elif band_d:
            mid_d = (min(band_d) + max(band_d)) / 2.0
        else:
            mid_d = (min_ly + max_ly) / 2.0
        local_cx, local_cy = mid_w, mid_d
        axis_deg = rot_deg % 180.0
    else:
        width_mm = dy_local * abs(sy) * u
        mid_w = (min_ly + max_ly) / 2.0
        band_d = [x for (x, y) in pts_local if abs(x) <= max(10.0, 0.25 * dx_local)]
        if len(arc_centers_local) >= 2:
            axs = [c[0] for c in arc_centers_local]
            if (max(axs) - min(axs)) <= 2.0 and not band_d:
                mid_d = sum(axs) / len(axs)
            elif band_d:
                mid_d = (min(band_d) + max(band_d)) / 2.0
            else:
                mid_d = sum(axs) / len(axs)
        elif not arc_recs:
            frame_xs = [
                (ln.mid_x - bx)
                for ln in blk_lines
                if ln.length >= max(4.0, 0.10 * dy_local)
                and abs((ln.angle_deg % 180.0) - 90.0) <= 3.0
            ]
            if frame_xs and (max(frame_xs) - min(frame_xs)) <= max(12.0, 0.35 * dx_local):
                mid_d = (min(frame_xs) + max(frame_xs)) / 2.0
            elif band_d:
                mid_d = (min(band_d) + max(band_d)) / 2.0
            else:
                mid_d = (min_lx + max_lx) / 2.0
        elif band_d:
            mid_d = (min(band_d) + max(band_d)) / 2.0
        else:
            mid_d = (min_lx + max_lx) / 2.0
        local_cx, local_cy = mid_d, mid_w
        axis_deg = (rot_deg + 90.0) % 180.0

    wx_mm, wy_mm = _to_world_mm(local_cx, local_cy)

    return {
        "width_mm": round(width_mm, 1),
        "x_mm": round(wx_mm, 1),
        "y_mm": round(wy_mm, 1),
        "axis_deg": axis_deg,
        "world_bbox_mm": world_bbox_mm,
    }


def _is_wall_glass_polyline(
    poly,
    wall_lines: list,
    wall_gaps: list | None,
    plan_tags: list[dict],
    text_records: list,
    u: float,
) -> bool:
    """
    Distinguish structural fixed-glass wall openings (FG*) from interior mirrors,
    office furniture glass partitions, or balcony/atrium glass railings drawn on 'GLASS'.
    """
    verts = getattr(poly, "vertices", []) or []
    if len(verts) < 2:
        return False
    xs = [v[0] for v in verts]
    ys = [v[1] for v in verts]
    w_mm = (max(xs) - min(xs)) * u
    h_mm = (max(ys) - min(ys)) * u
    span_mm = max(w_mm, h_mm)
    if span_mm < MIN_WINDOW_MM or span_mm > MAX_LARGE_WINDOW_MM:
        return False

    cx_mm = ((min(xs) + max(xs)) / 2.0) * u
    cy_mm = ((min(ys) + max(ys)) / 2.0) * u
    axis = 0.0 if w_mm >= h_mm else 90.0

    # A nearby joinery window/fixed-glass badge (FG*, W*, V*, SW*) is direct evidence.
    for pt in plan_tags or []:
        if math.hypot(pt["x_mm"] - cx_mm, pt["y_mm"] - cy_mm) <= JOINERY_TAG_MATCH_DIST_MM:
            for cand in pt.get("candidates", ()):
                c = cand.strip().lower()
                if c.startswith(("fg", "w", "kw", "sw", "v")):
                    return True

    if wall_gaps and _cluster_matches_wall_gap(cx_mm, cy_mm, span_mm, axis, wall_gaps):
        return True

    # Require structural wall jambs anchoring both ends and reject explicit railings.
    ux, uy = (1.0, 0.0) if axis == 0.0 else (0.0, 1.0)
    p1 = (cx_mm - ux * (span_mm * 0.5), cy_mm - uy * (span_mm * 0.5))
    p2 = (cx_mm + ux * (span_mm * 0.5), cy_mm + uy * (span_mm * 0.5))

    def _has_jamb(pt: tuple[float, float]) -> bool:
        for ln in wall_lines or []:
            for ex, ey in ((ln.x1 * u, ln.y1 * u), (ln.x2 * u, ln.y2 * u)):
                if math.hypot(ex - pt[0], ey - pt[1]) <= 200.0:
                    return True
            lx1, ly1, lx2, ly2 = ln.x1 * u, ln.y1 * u, ln.x2 * u, ln.y2 * u
            if (min(lx1, lx2) - 150.0 <= pt[0] <= max(lx1, lx2) + 150.0 and
                    min(ly1, ly2) - 150.0 <= pt[1] <= max(ly1, ly2) + 150.0):
                la = ln.angle_deg % 180.0
                da = abs(la - axis)
                if min(da, 180.0 - da) > 75.0:
                    return True
        return False

    if not (_has_jamb(p1) and _has_jamb(p2)):
        return False

    for tx, ty, txt, _lyr in text_records or []:
        if math.hypot(tx * u - cx_mm, ty * u - cy_mm) <= 1500.0:
            low = (txt or "").lower()
            if any(tok in low for tok in ("handrail", "railing", "balust")):
                return False

    if span_mm > 3600.0 and not _cluster_matches_wall_axis(cx_mm, cy_mm, span_mm, axis, wall_lines, u):
        return False

    return True


def _cluster_split_by_wall_piers(clusters, wall_geom_lines, unit_to_mm):
    """Split window line clusters accidentally chained across a solid wall pier."""
    if not wall_geom_lines:
        return clusters
    out = []
    for members in clusters:
        if len(members) <= 1:
            out.append(members)
            continue
        ax = _cluster_axis_angle(members)
        if ax is None:
            out.append(members)
            continue
        vertical = abs((ax % 180.0) - 90.0) <= WINDOW_ORIENTATION_TOL_DEG

        sub_clusters = [[]]
        if vertical:
            ordered = sorted(members, key=lambda l: min(l.y1, l.y2))
        else:
            ordered = sorted(members, key=lambda l: min(l.x1, l.x2))

        def _has_pier_between(a, b) -> bool:
            if vertical:
                ga0, ga1 = sorted((a.y1, a.y2))
                gb0, gb1 = sorted((b.y1, b.y2))
                p_center = ((a.x1 + a.x2) + (b.x1 + b.x2)) / 4.0
            else:
                ga0, ga1 = sorted((a.x1, a.x2))
                gb0, gb1 = sorted((b.x1, b.x2))
                p_center = ((a.y1 + a.y2) + (b.y1 + b.y2)) / 4.0
            gap_lo = min(ga1, gb1)
            gap_hi = max(ga0, gb0)
            if (gap_hi - gap_lo) * unit_to_mm < 100.0:
                return False
            for wl in wall_geom_lines:
                la = (getattr(wl, "angle_deg", 0.0) or 0.0) % 180.0
                da = abs(la - (ax % 180.0))
                if min(da, 180.0 - da) <= 60.0:
                    continue
                if vertical:
                    wx0, wx1 = sorted((wl.x1, wl.x2))
                    wy = (wl.y1 + wl.y2) / 2.0
                    if (gap_lo - 10.0 / unit_to_mm <= wy <= gap_hi + 10.0 / unit_to_mm
                            and wx0 - 50.0 / unit_to_mm <= p_center <= wx1 + 50.0 / unit_to_mm):
                        return True
                else:
                    wy0, wy1 = sorted((wl.y1, wl.y2))
                    wx = (wl.x1 + wl.x2) / 2.0
                    if (gap_lo - 10.0 / unit_to_mm <= wx <= gap_hi + 10.0 / unit_to_mm
                            and wy0 - 50.0 / unit_to_mm <= p_center <= wy1 + 50.0 / unit_to_mm):
                        return True
            return False

        sub_clusters[0].append(ordered[0])
        for ln in ordered[1:]:
            prev = sub_clusters[-1][-1]
            if _has_pier_between(prev, ln):
                sub_clusters.append([ln])
            else:
                sub_clusters[-1].append(ln)
        out.extend(sc for sc in sub_clusters if sc)
    return out


def _dedup_opposite_bay_window_clusters(clusters, unit_to_mm):
    """Collapse inner & outer frame clusters belonging to the same window bay span."""
    u = unit_to_mm
    meta = []
    for members in clusters:
        span_mm = _cluster_span_mm(members, u)
        if span_mm < MIN_WINDOW_MM:
            continue
        ax = _cluster_axis_angle(members)
        bb = _cluster_bbox_mm(members, u)
        cx, cy = _centroid(members)
        meta.append((members, span_mm, ax, bb, cx * u, cy * u))

    kept = []
    used = set()
    for i, (mi, wi, ai, bbi, cxi, cyi) in enumerate(meta):
        if i in used:
            continue
        used.add(i)
        group = list(mi)
        if ai is not None:
            vertical = abs((ai % 180.0) - 90.0) <= WINDOW_ORIENTATION_TOL_DEG
            for j, (mj, wj, aj, bbj, cxj, cyj) in enumerate(meta):
                if j in used or aj is None:
                    continue
                da = abs((ai % 180.0) - (aj % 180.0))
                if min(da, 180.0 - da) > WINDOW_ORIENTATION_TOL_DEG:
                    continue
                if abs(wi - wj) > 100.0:
                    continue
                if vertical:
                    long_ov = min(bbi["maxy"], bbj["maxy"]) - max(bbi["miny"], bbj["miny"])
                    perp_sep = abs(cxi - cxj)
                else:
                    long_ov = min(bbi["maxx"], bbj["maxx"]) - max(bbi["minx"], bbj["minx"])
                    perp_sep = abs(cyi - cyj)
                if perp_sep <= 700.0 and long_ov >= 0.85 * min(wi, wj):
                    used.add(j)
                    group.extend(mj)
        kept.append(group)
    return kept


def _count_physical_door_inserts(dxf, u: float) -> int:
    """Count distinct physical door/gate INSERTs matching extract_openings filters + double-leaf pairs."""
    block_arcs = getattr(dxf, "block_arcs", {}) or {}
    skip_layer_substrings = (
        "fur", "fit", "landscape", "elev", "tree", "text",
        "title", "joinery_legend", "site", "column", "wall",
    )
    kept = []
    for ins in (getattr(dxf, "inserts", []) or []):
        ilyr = (getattr(ins, "layer", "") or "").strip().lower()
        if any(tok in ilyr for tok in skip_layer_substrings):
            continue
        if ilyr == "d" or "door" in ilyr or block_arcs.get(getattr(ins, "block_name", None)):
            kept.append(ins)

    used = set()
    count = 0
    for i, a in enumerate(kept):
        if i in used:
            continue
        used.add(i)
        count += 1
        sax = float(getattr(a, "scale_x", 1.0) or 1.0)
        for j, b in enumerate(kept):
            if j in used or j == i:
                continue
            if getattr(a, "block_name", None) != getattr(b, "block_name", None):
                continue
            sbx = float(getattr(b, "scale_x", 1.0) or 1.0)
            if (sax < 0) == (sbx < 0):
                continue
            if abs(abs(sax) - abs(sbx)) * u > 50.0:
                continue
            dist_mm = math.hypot((a.x - b.x) * u, (a.y - b.y) * u)
            if dist_mm <= 300.0:
                used.add(j)
                break
    return count


def physical_opening_count(dxf) -> int:
    """
    Independently count the opening ENTITIES physically present in the drawing —
    window symbols (clustered Window-layer lines ≥ MIN_WINDOW_MM) plus door/gate
    block INSERTs (blocks that contain ARCs or door-layer blocks). Used by
    reconciliation to detect when the extractor drops an entity that exists in
    the file; deliberately does NOT call extract_openings so it stays non-circular.
    """
    u = getattr(dxf, "unit_to_mm", 25.4)
    wlines = [l for l in getattr(dxf, "lines", []) if _is_window_layer(l.layer)]
    try:
        from wall_extractor import select_wall_geometry, collect_wall_gap_lines  # type: ignore
        wl, wp, conv = select_wall_geometry(dxf)
        wall_geom_lines = collect_wall_gap_lines(wl, wp, u)
    except Exception:
        wl = []
        wp = []
        conv = {"w_is_windows": False}
        wall_geom_lines = []

    raw_clusters = _cluster_window_lines(wlines, u)
    split_clusters = _cluster_split_by_wall_piers(raw_clusters, wall_geom_lines, u)
    deduped_clusters = _dedup_opposite_bay_window_clusters(split_clusters, u)
    n_windows = len(deduped_clusters)

    if conv.get("w_is_windows"):
        w_polys = [p for p in (getattr(dxf, "polylines", []) or []) if (getattr(p, "layer", "") or "").strip().lower() == "w"]
        n_windows += sum(
            1 for _p, _mx, _Mx, _my, _My, wm, hm in _outer_w_window_polylines(w_polys, u)
            if MIN_WINDOW_MM <= max(wm, hm) <= MAX_LARGE_WINDOW_MM
        )
        plan_tags = _extract_plan_opening_tags(dxf, u)
        text_records = getattr(dxf, "text_records", None) or []
        for p in getattr(dxf, "polylines", []) or []:
            if (getattr(p, "layer", "") or "").strip().lower() == "glass":
                if _is_wall_glass_polyline(p, wl, None, plan_tags, text_records, u):
                    n_windows += 1

    return n_windows + _count_physical_door_inserts(dxf, u)


def extract_openings(dxf, schedule=None, wall_gaps=None, wall_lines=None,
                     columns=None, return_debug: bool = False,
                     wall_runs=None, w_is_windows: bool | None = None,
                     wall_polylines=None):
    """
    Return one opening record per drawn symbol, merged with the schedule.

    When return_debug=True, returns (openings, debug_info) where debug_info
    contains accepted/rejected window-cluster reasons for diagnostics.

    ``wall_lines`` (optional, Bug-1 fix): the structural wall LINE entities used
    to validate window candidates against a tolerance-buffer wall match. When
    omitted, the function falls back to scanning ``dxf.lines`` for wall layers.

    ``columns`` (optional): the detected column report.  Column footprint faces
    act as valid opening jambs, so windows bounded by wall↔column or
    column↔column are recovered (not just wall↔wall).  This also masks
    column-edge line segments out of the window line-clustering input so they no
    longer fuse glazing lines into oversized zero-width blobs.
    """
    u = getattr(dxf, "unit_to_mm", 25.4)
    schedule = schedule or []
    used_counts: dict = {}     # id(row) -> how many drawn symbols matched it
    openings = []
    cluster_debug = []

    # Resolve the set of wall lines/polylines used by extent and wall-axis matchers,
    # and resolve whether 'W' polylines represent windows instead of walls.
    if wall_lines is None or w_is_windows is None or wall_polylines is None:
        try:
            from wall_extractor import select_wall_geometry  # type: ignore
            auto_wall_lines, auto_wall_polys, conv = select_wall_geometry(dxf)
            if wall_lines is None:
                wall_lines = auto_wall_lines
            if wall_polylines is None:
                wall_polylines = auto_wall_polys
            if w_is_windows is None:
                w_is_windows = bool(conv.get("w_is_windows"))
        except Exception:
            if wall_lines is None:
                wall_lines = []
            if wall_polylines is None:
                wall_polylines = []
            if w_is_windows is None:
                w_is_windows = False

    plan_tags = _extract_plan_opening_tags(dxf, u)

    def _dbg(members, width_mm=None, status="rejected", reason="", confidence=None, gap_id=None):
        cx, cy = _centroid(members)
        cluster_debug.append({
            "n_lines": len(members),
            "width_mm": round(float(width_mm or 0.0), 1),
            "x_mm": round(cx * u, 1),
            "y_mm": round(cy * u, 1),
            "status": status,
            "reason": reason,
            "confidence": confidence,
            "gap_id": gap_id,
        })

    # ── A. Windows: two-layer pairing from A-Window Opening + A-Glass ───────
    wopen_lines = [l for l in dxf.lines if (getattr(l, "layer", "") or "").lower() == "a-window opening"]
    glass_lines = [l for l in dxf.lines if (getattr(l, "layer", "") or "").lower() == "a-glass"]
    wlines = [
        l for l in dxf.lines
        if _is_window_layer(l.layer) or _is_mixed_opening_layer(l.layer)
        or (getattr(l, "layer", "") or "").lower() in {"a-window opening", "a-glass"}
    ]
    # Compute drawing extent from non-opening lines only.  If we used window-layer
    # lines, a test (or drawing) with only window lines would make extent equal
    # the cluster bbox, triggering a false "touches_drawing_extent" rejection.
    non_opening_lines = [
        l for l in (getattr(dxf, "lines", []) or [])
        if not _is_window_layer(l.layer) and not _is_mixed_opening_layer(l.layer)
    ]
    extent = _line_extent_mm(non_opening_lines, u)
    margin_mm = 0.0
    if extent:
        span = max(extent["maxx"] - extent["minx"], extent["maxy"] - extent["miny"])
        margin_mm = span * EDGE_NEAR_EXTENT_MARGIN_RATIO

    # Plan-extent guard: include BOTH wall_lines and wall_polylines so mixed
    # polyline+line drawings cover every structural wing.
    wall_extent = _wall_extent_mm(wall_lines, wall_polylines, u)
    wall_extent_margin = 0.0
    if wall_extent:
        wspan = max(wall_extent["maxx"] - wall_extent["minx"],
                    wall_extent["maxy"] - wall_extent["miny"])
        wall_extent_margin = max(500.0, wspan * 0.02)

    wall_geom_count = len(wall_lines or []) + len(wall_polylines or [])

    def _inside_wall_extent(cx_mm, cy_mm):
        if not wall_extent or wall_geom_count < 4:
            return True
        return (wall_extent["minx"] - wall_extent_margin <= cx_mm <= wall_extent["maxx"] + wall_extent_margin and
                wall_extent["miny"] - wall_extent_margin <= cy_mm <= wall_extent["maxy"] + wall_extent_margin)

    # Column footprints — used both as jamb-capable opening boundaries and to mask
    # column-edge segments out of the clustering input (requirement 1).
    col_footprints = _column_footprints(columns, u)

    win_syms = []

    # ── A1. Gap-anchored seeding (requirements 3 & 5) ───────────────────────
    # A column edge is a valid jamb: wall-face gaps already exist at wall↔column
    # and column↔column openings (the wall face simply breaks there).  Seed one
    # window per gap that contains glazing lines.  This recovers windows packed
    # against / sandwiched between embedded columns and consumes their glazing
    # lines so the legacy clustering below cannot re-fuse them.
    seed_syms, consumed_ids = _seed_windows_from_gaps(wlines, wall_gaps, u, col_footprints)
    for s in seed_syms:
        win_syms.append(s)
        members_for_dbg = [l for l in wlines if l.id in consumed_ids]
        cluster_debug.append({
            "n_lines": s["n_lines"],
            "width_mm": round(float(s["measured_width_mm"]), 1),
            "x_mm": round(s["cx"] * u, 1),
            "y_mm": round(s["cy"] * u, 1),
            "status": "accepted",
            "reason": s.get("reason", "gap_matched"),
            "confidence": s.get("confidence", "high"),
            "gap_id": s.get("gap_id"),
        })

    # ── A2. Legacy clustering on the remaining (unconsumed) glazing lines ────
    # Mask column-edge segments (requirement 1) and exclude already-consumed
    # glazing lines so the union-find clustering cannot rebuild oversized blobs.
    def _avail(seq):
        return [l for l in (seq or [])
                if l.id not in consumed_ids
                and not _line_in_column_footprint(l, u, col_footprints)]

    clusters = _cluster_window_and_glass_lines(_avail(wopen_lines), _avail(glass_lines), u)
    if not clusters:
        clusters = _cluster_window_lines(_avail(wlines), u)

    # Requirement 2: split oversized clusters at column footprints / orientation
    # boundaries instead of rejecting them outright; preserve narrow two-layer
    # continuous fixed glazing (A-Window Opening + A-Glass) up to MAX_LARGE_WINDOW_MM.
    expanded = []
    for members in clusters:
        span_mm = _cluster_span_mm(members, u)
        oversized = (
            span_mm > MAX_WINDOW_MM
            or any((l.length * u) > MAX_WINDOW_MM for l in members)
        )
        if oversized and len(members) > 1:
            subs = _split_cluster(members, u, col_footprints)
            if subs:
                expanded.extend(subs)
                continue
            wo_cnt = sum(1 for l in members if (getattr(l, "layer", "") or "").lower() == "a-window opening")
            gl_cnt = sum(1 for l in members if (getattr(l, "layer", "") or "").lower() == "a-glass")
            ax_cand = _cluster_axis_angle(members)
            is_tight_two_layer = False
            if wo_cnt >= 1 and gl_cnt >= 1 and ax_cand is not None and span_mm <= MAX_LARGE_WINDOW_MM:
                rad = math.radians(ax_cand)
                nx, ny = -math.sin(rad), math.cos(rad)
                perps = [((l.x1 + l.x2) * 0.5 * nx + (l.y1 + l.y2) * 0.5 * ny) * u for l in members]
                if perps and (max(perps) - min(perps)) <= 500.0:
                    is_tight_two_layer = True
            if is_tight_two_layer:
                expanded.append(members)
            else:
                _dbg(members, _cluster_width_mm(members, u), status="rejected", reason="oversized_face_geometry_not_window")
        else:
            expanded.append(members)

    for members in expanded:
        width = _cluster_width_mm(members, u)
        wo_pre = sum(1 for l in members if (getattr(l, "layer", "") or "").lower() == "a-window opening")
        gl_pre = sum(1 for l in members if (getattr(l, "layer", "") or "").lower() == "a-glass")
        max_allowed_mm = MAX_LARGE_WINDOW_MM if (wo_pre >= 1 and gl_pre >= 1) else MAX_WINDOW_MM
        # Span sanity cap applied AFTER splitting (requirement: max after split).
        if width < MIN_WINDOW_MM or width > max_allowed_mm:
            _dbg(members, width, status="rejected", reason="cluster_span_out_of_bounds")
            continue

        bb = _cluster_bbox_mm(members, u)
        # Fix 3c: Don't reject windows just for touching drawing extent. Perimeter 
        # windows are normal. Only use this as part of confidence assessment.
        touches_extent = _touches_extent(bb, extent, margin_mm) if extent else False

        # Filter 2: orientation-consistent signature only (reject mixed H+V).
        axis = _cluster_axis_angle(members)
        if axis is None:
            _dbg(members, width, status="rejected", reason="mixed_cluster_orientation")
            continue

        cx, cy = _centroid(members)
        wo_count = sum(1 for l in members if (getattr(l, "layer", "") or "").lower() == "a-window opening")
        glass_count = sum(1 for l in members if (getattr(l, "layer", "") or "").lower() == "a-glass")
        gap_match = _cluster_matches_wall_gap(
            cx * u,
            cy * u,
            width,
            axis,
            wall_gaps,
        )

        # Bug-1 fix: tolerance-buffer wall-path match.  When the cluster sits on
        # an A-Glass / A-Window Opening / A-Window layer, parallel to and within
        # 300 mm of a real wall LINE, treat that as evidence the window is real
        # — even when no derived wall-gap exists.
        on_wall_layer = any(
            (getattr(l, "layer", "") or "").lower() in WALL_PROXIMITY_LAYERS
            for l in members
        )
        wall_axis_match = None
        if on_wall_layer and not gap_match:
            wall_axis_match = _cluster_matches_wall_axis(
                cx * u, cy * u, width, axis, wall_lines, u
            )

        # Single-line candidates with no wall-gap and no wall-axis match: promote
        # only when *both* ends abut a jamb-capable edge — a wall face or a
        # COLUMN face (requirement 4).  Otherwise reject with a specific reason
        # (never the blanket ``single_line_no_gap_match``).
        column_jamb = False
        if (
            WINDOW_SINGLE_LINE_LOW_CONF
            and len(members) == 1
            and not gap_match
            and not wall_axis_match
        ):
            column_jamb = _single_line_column_jamb(members[0], u, col_footprints, wall_gaps)
            if not column_jamb:
                _dbg(members, width, status="rejected", reason="single_line_open_end_unbounded")
                continue

        if wo_count >= 1 and glass_count >= 1:
            confidence = "high"
            measured_width = width
            gap_id = None
            reason = "two_layer_pair"
        elif gap_match:
            confidence = "high"
            measured_width = float(gap_match.get("width_mm") or width)
            gap_id = gap_match.get("id")
            reason = "gap_matched"
        elif wall_axis_match is not None:
            # Bug-1 fix: window drawn directly over a continuous wall.  Tolerance
            # buffer (≤300 mm to wall axis) confirms the symbol overlaps a real
            # wall path; classify as a valid window with medium confidence so
            # the width is still deducted from the wall's net length.
            confidence = "medium"
            measured_width = width
            gap_id = None
            reason = "wall_path_overlap"
        elif column_jamb:
            # Single glazing line bounded on both ends by a wall/column face.
            confidence = "medium"
            measured_width = width
            gap_id = None
            reason = "column_jamb"
        elif wo_count >= 2 and width <= max_allowed_mm:
            confidence = "medium"
            measured_width = width
            gap_id = None
            reason = "shape_only"
        elif _is_well_formed_window_shape(members, u, axis):
            confidence = "medium"
            measured_width = width
            gap_id = None
            reason = "shape_only"
        else:
            _dbg(members, width, status="rejected", reason="shape_not_confident_without_gap")
            continue

        # Plan-extent guard for non gap-matched (shape/medium) candidates only.
        if reason != "gap_matched" and not _inside_wall_extent(cx * u, cy * u):
            _dbg(members, width, status="rejected", reason="outside_wall_extent")
            continue

        win_syms.append({
            "measured_width_mm": measured_width,
            "n_lines": len(members),
            "cx": cx,
            "cy": cy,
            "confidence": confidence,
            "gap_id": gap_id,
            "axis": axis,
            "bbox": bb,
        })
        _dbg(
            members,
            measured_width,
            status="accepted",
            reason=reason,
            confidence=confidence,
            gap_id=gap_id,
        )
    # Merge split adjacent window clusters (same orientation and near-contiguous
    # span) into one physical opening. This recovers split two-layer symbols.
    merged_syms = []
    used_idx = set()
    for i, a in enumerate(win_syms):
        if i in used_idx:
            continue
        partner = None
        axis_a = a.get("axis")
        bb_a = a.get("bbox") or {}
        if axis_a is None:
            merged_syms.append(a)
            used_idx.add(i)
            continue

        vertical = abs((axis_a % 180) - 90.0) <= WINDOW_ORIENTATION_TOL_DEG

        def _window_pair_metrics(b):
            axis_b = b.get("axis")
            bb_b = b.get("bbox") or {}
            if axis_b is None:
                return None
            da = abs((axis_a % 180) - (axis_b % 180))
            da = min(da, 180 - da)
            if da > WINDOW_ORIENTATION_TOL_DEG:
                return None
            if vertical:
                perp_ov = min(bb_a.get("maxx", 0), bb_b.get("maxx", 0)) - max(bb_a.get("minx", 0), bb_b.get("minx", 0))
                g_dist = max(0.0, max(bb_a.get("miny", 0), bb_b.get("miny", 0)) - min(bb_a.get("maxy", 0), bb_b.get("maxy", 0)))
                m_width = max(bb_a.get("maxy", 0), bb_b.get("maxy", 0)) - min(bb_a.get("miny", 0), bb_b.get("miny", 0))
                span_ov = min(bb_a.get("maxy", 0), bb_b.get("maxy", 0)) - max(bb_a.get("miny", 0), bb_b.get("miny", 0))
                p_sep = abs(a.get("cx", 0.0) - b.get("cx", 0.0)) * u
            else:
                perp_ov = min(bb_a.get("maxy", 0), bb_b.get("maxy", 0)) - max(bb_a.get("miny", 0), bb_b.get("miny", 0))
                g_dist = max(0.0, max(bb_a.get("minx", 0), bb_b.get("minx", 0)) - min(bb_a.get("maxx", 0), bb_b.get("maxx", 0)))
                m_width = max(bb_a.get("maxx", 0), bb_b.get("maxx", 0)) - min(bb_a.get("minx", 0), bb_b.get("minx", 0))
                span_ov = min(bb_a.get("maxx", 0), bb_b.get("maxx", 0)) - max(bb_a.get("minx", 0), bb_b.get("minx", 0))
                p_sep = abs(a.get("cy", 0.0) - b.get("cy", 0.0)) * u
            return perp_ov, g_dist, m_width, span_ov, p_sep

        # Pass 1: prioritize pairing opposite-face bay frames sharing >=85% span.
        wa = float(a.get("measured_width_mm") or 0.0)
        for j, b in enumerate(win_syms):
            if j == i or j in used_idx:
                continue
            metrics = _window_pair_metrics(b)
            if metrics is None:
                continue
            _perp_ov, _g_dist, _m_width, span_ov, p_sep = metrics
            wb = float(b.get("measured_width_mm") or 0.0)
            if p_sep <= 700.0 and abs(wa - wb) <= 100.0 and span_ov >= 0.85 * min(wa, wb):
                partner = (j, b, max(wa, wb), a.get("gap_id") or b.get("gap_id"))
                break

        # Pass 2: end-to-end split symbol recovery (skip distinct matched wall gaps).
        if partner is None:
            for j, b in enumerate(win_syms):
                if j == i or j in used_idx:
                    continue
                if a.get("gap_id") and b.get("gap_id") and a.get("gap_id") != b.get("gap_id"):
                    continue
                metrics = _window_pair_metrics(b)
                if metrics is None:
                    continue
                perp_ov, g_dist, m_width, _span_ov, _p_sep = metrics
                if perp_ov < -300.0 or g_dist > 300.0 or m_width <= 0 or m_width > MAX_WINDOW_MM:
                    continue
                partner = (j, b, m_width, None)
                break

        if partner is None:
            merged_syms.append(a)
            used_idx.add(i)
            continue

        j, b, merged_width, merged_gap_id = partner
        used_idx.add(i)
        used_idx.add(j)
        merged_syms.append({
            "measured_width_mm": round(merged_width, 1),
            "n_lines": int(a.get("n_lines", 0)) + int(b.get("n_lines", 0)),
            "cx": (a.get("cx", 0.0) + b.get("cx", 0.0)) / 2.0,
            "cy": (a.get("cy", 0.0) + b.get("cy", 0.0)) / 2.0,
            "confidence": "high",
            "gap_id": merged_gap_id,
            "axis": axis_a,
            "bbox": {
                "minx": min((a.get("bbox") or {}).get("minx", 0.0), (b.get("bbox") or {}).get("minx", 0.0)),
                "maxx": max((a.get("bbox") or {}).get("maxx", 0.0), (b.get("bbox") or {}).get("maxx", 0.0)),
                "miny": min((a.get("bbox") or {}).get("miny", 0.0), (b.get("bbox") or {}).get("miny", 0.0)),
                "maxy": max((a.get("bbox") or {}).get("maxy", 0.0), (b.get("bbox") or {}).get("maxy", 0.0)),
            },
        })

    win_syms = merged_syms
    win_syms.sort(key=lambda s: -s["measured_width_mm"])

    # ── A3. R12 Architectural 'W' window boxes & 'GLASS' 2-vertex segments ──
    try:
        from dxf_parser import DXFLine as _DXFLine
    except Exception:
        _DXFLine = None

    def _add_explicit_opening_poly(poly, kind_label: str, minx, maxx, miny, maxy, w_mm, h_mm):
        span_mm = max(w_mm, h_mm)
        if span_mm < MIN_WINDOW_MM or span_mm > MAX_LARGE_WINDOW_MM:
            return
        cx = (minx + maxx) / 2.0
        cy = (miny + maxy) / 2.0
        cx_mm, cy_mm = cx * u, cy * u
        axis = 0.0 if w_mm >= h_mm else 90.0
        bb = {
            "minx": minx * u, "maxx": maxx * u,
            "miny": miny * u, "maxy": maxy * u,
        }
        gap_match = _cluster_matches_wall_gap(cx_mm, cy_mm, span_mm, axis, wall_gaps)
        wall_axis_match = None
        if not gap_match and wall_lines:
            wall_axis_match = _cluster_matches_wall_axis(cx_mm, cy_mm, span_mm, axis, wall_lines, u)
        if not gap_match and wall_axis_match is None and not _inside_wall_extent(cx_mm, cy_mm):
            return
        # De-dup against any line-clustered window already accepted at the same spot
        for existing in win_syms:
            if (abs(existing["cx"] * u - cx_mm) <= 200.0
                    and abs(existing["cy"] * u - cy_mm) <= 200.0):
                return
        if gap_match:
            measured_w = span_mm
            conf = "high"
            gid = gap_match.get("id")
            reason = f"{kind_label}_gap_matched"
        elif wall_axis_match is not None:
            measured_w = span_mm
            conf = "high" if kind_label == "w_box" else "medium"
            gid = None
            reason = f"{kind_label}_wall_overlap"
        else:
            measured_w = span_mm
            conf = "medium"
            gid = None
            reason = f"{kind_label}_geometry"

        win_syms.append({
            "measured_width_mm": round(measured_w, 1),
            "n_lines": len(getattr(poly, "vertices", []) or []),
            "cx": cx,
            "cy": cy,
            "confidence": conf,
            "gap_id": gid,
            "axis": axis,
            "bbox": bb,
            "source_entity_id": f"polyline:{getattr(poly, 'id', id(poly))}",
            "_glass_only": (kind_label == "glass"),
        })
        cluster_debug.append({
            "n_lines": len(getattr(poly, "vertices", []) or []),
            "width_mm": round(measured_w, 1),
            "x_mm": round(cx_mm, 1),
            "y_mm": round(cy_mm, 1),
            "status": "accepted",
            "reason": reason,
            "confidence": conf,
            "gap_id": gid,
        })

    dxf_polylines = getattr(dxf, "polylines", []) or []
    if w_is_windows:
        w_polys = [p for p in dxf_polylines if (getattr(p, "layer", "") or "").strip().lower() == "w"]
        for poly, minx, maxx, miny, maxy, w_mm, h_mm in _outer_w_window_polylines(w_polys, u):
            _add_explicit_opening_poly(poly, "w_box", minx, maxx, miny, maxy, w_mm, h_mm)

    text_records = getattr(dxf, "text_records", None) or []
    for poly in dxf_polylines:
        if (getattr(poly, "layer", "") or "").strip().lower() != "glass":
            continue
        if not _is_wall_glass_polyline(poly, wall_lines or [], wall_gaps, plan_tags, text_records, u):
            continue
        verts = getattr(poly, "vertices", []) or []
        xs = [v[0] for v in verts]; ys = [v[1] for v in verts]
        minx, maxx = min(xs), max(xs)
        miny, maxy = min(ys), max(ys)
        _add_explicit_opening_poly(
            poly, "glass", minx, maxx, miny, maxy,
            (maxx - minx) * u, (maxy - miny) * u,
        )

    win_syms.sort(key=lambda s: -s["measured_width_mm"])

    # Two-pass schedule attribution: match JOINERY_LEGEND plan tags first so
    # adjacent untagged windows don't steal tagged schedule rows of the same width.
    win_row_assignments: list[tuple[dict, dict | None]] = []
    unmatched_win_indices = []
    for sym in win_syms:
        measured_width = float(sym["measured_width_mm"])
        cx_mm = round(sym["cx"] * u, 1)
        cy_mm = round(sym["cy"] * u, 1)
        row = _match_schedule_by_tag(
            cx_mm, cy_mm, measured_width, schedule, used_counts, {"window"}, plan_tags
        )
        if row:
            used_counts[id(row)] = used_counts.get(id(row), 0) + 1
            win_row_assignments.append((sym, row))
        else:
            unmatched_win_indices.append(len(win_row_assignments))
            win_row_assignments.append((sym, None))

    for idx in unmatched_win_indices:
        sym, _ = win_row_assignments[idx]
        if sym.get("_glass_only"):
            # For bare GLASS polylines without an FG tag, only fallback to fixed-glass rows
            glass_rows = [r for r in schedule if "glass" in (r.get("description") or "").lower()]
            row = _match_schedule(float(sym["measured_width_mm"]), glass_rows, used_counts, {"window"})
        else:
            row = _match_schedule(float(sym["measured_width_mm"]), schedule, used_counts, {"window"})
        if row:
            used_counts[id(row)] = used_counts.get(id(row), 0) + 1
            win_row_assignments[idx] = (sym, row)

    for sym, row in win_row_assignments:
        measured_width = float(sym["measured_width_mm"])
        n_lines = sym["n_lines"]
        cx = sym["cx"]
        cy = sym["cy"]
        confidence = sym["confidence"]
        gap_id = sym["gap_id"]

        loc = {"x_mm": round(cx * u, 1), "y_mm": round(cy * u, 1)}
        axis_val = sym.get("axis")
        sid = sym.get("source_entity_id") or f"window_cluster:{round(cx * u, 1)}:{round(cy * u, 1)}"
        if row:
            otype = _type_from_description(row["description"])
            row_h = float(row.get("height_mm") or 0.0)
            h_val = row_h if row_h > 0.0 else STD_WINDOW_H_MM
            h_src = "schedule" if row_h > 0.0 else "assumed_standard"
            openings.append({
                "type": otype,
                "name": row["name"],
                "description": row["description"],
                "measured_width_mm": round(measured_width, 1),
                "nominal_width_mm": row["width_mm"],
                "width_mm": round(measured_width, 1),
                "height_mm": h_val,
                "assumed_height_mm": h_val,       # volume-compat key
                "height_source": h_src,
                "sill_level_mm": row["sill_mm"],
                "lintel_level_mm": row["lintel_mm"],
                "n_lines": n_lines,
                "confidence": confidence,
                "gap_id": gap_id,
                "source": "geometry+schedule",
                "source_entity_id": sid,
                "_axis_deg": axis_val,
                **loc,
            })
        else:
            openings.append({
                "type": "window",
                "measured_width_mm": round(measured_width, 1),
                "nominal_width_mm": None,
                "width_mm": round(measured_width, 1),
                "height_mm": STD_WINDOW_H_MM,
                "assumed_height_mm": STD_WINDOW_H_MM,
                "height_source": "assumed_standard",
                "n_lines": n_lines,
                "confidence": confidence,
                "gap_id": gap_id,
                "source": "geometry",
                "source_entity_id": sid,
                "_axis_deg": axis_val,
                **loc,
            })

    # ── B. Doors / gates: resolve INSERTs of blocks on door layers ('*door*', 'D')
    # and swinging glass-door INSERTs on layer 'GLASS' containing ARC swings.
    block_arcs = getattr(dxf, "block_arcs", {}) or {}
    door_candidates = []
    for ins in getattr(dxf, "inserts", []) or []:
        ins_layer = (getattr(ins, "layer", "") or "").strip().lower()
        radii = block_arcs.get(getattr(ins, "block_name", None))
        is_door_layer = ("door" in ins_layer) or (ins_layer == "d") or (ins_layer == "glass" and bool(radii))
        if not is_door_layer:
            continue

        sx_raw = float(getattr(ins, "scale_x", 1.0) or 1.0)
        xs = abs(sx_raw)
        xscale_is_mm_nom = (500.0 <= xs * u <= 1500.0)
        geom_metrics = _transformed_door_block_metrics(dxf, ins, u)

        # Require either arc radii or transformed block geometry on a door layer.
        if not radii and geom_metrics is None:
            continue

        # Decide whether transformed block geometry gives the structural frame width:
        # True when there are no arcs (e.g. folding French Door FD), or on exact
        # 'D' / 'GLASS' architectural blocks where scale_x multiplies a non-unit base block.
        use_geom_door = (
            geom_metrics is not None
            and (not radii or (not xscale_is_mm_nom and (ins_layer in {"d", "glass"} or geom_metrics["width_mm"] > sum(r * xs * u for r in radii))))
        )

        if use_geom_door:
            x_mm = geom_metrics["x_mm"]
            y_mm = geom_metrics["y_mm"]
            total_width = geom_metrics["width_mm"]
            leaf_count = len(radii) if radii else 1
            leaves = sorted((r * xs * u for r in radii), reverse=True) if radii else [total_width]
            is_gate = leaf_count >= 2 and total_width > 3000.0
            nominal_width_mm = total_width
            axis_deg = geom_metrics["axis_deg"]
        else:
            x_mm = round(ins.x * u, 1)
            y_mm = round(ins.y * u, 1)
            leaves = sorted((r * xs * u for r in radii), reverse=True)
            leaf_count = len(leaves)
            total_width = round(sum(leaves), 1)
            is_gate = leaf_count >= 2
            nominal_width_mm = xs * u if xscale_is_mm_nom else None
            axis_deg = None

        if extent:
            extent_width = extent["maxx"] - extent["minx"]
            extent_height = extent["maxy"] - extent["miny"]
            extent_span = max(extent_width, extent_height)
            max_margin = max(1000.0, extent_span * EDGE_NEAR_EXTENT_MARGIN_RATIO)
            if (x_mm < extent["minx"] - max_margin or x_mm > extent["maxx"] + max_margin or
                y_mm < extent["miny"] - max_margin or y_mm > extent["maxy"] + max_margin):
                continue

        door_candidates.append({
            "ins": ins,
            "x_mm": x_mm,
            "y_mm": y_mm,
            "total_width": total_width,
            "leaves": leaves,
            "leaf_count": leaf_count,
            "is_gate": is_gate,
            "nominal_width_mm": nominal_width_mm,
            "match_width": total_width if use_geom_door else (max(leaves) if leaf_count == 1 else total_width),
            "mirrored": False if use_geom_door else ((getattr(ins, "scale_x", 1.0) or 1.0) < 0),
            "at_origin": (round(ins.x * u, 1) == 0 and round(ins.y * u, 1) == 0),
            "axis_deg": axis_deg,
        })

    # Two-pass schedule match for doors: tag match first, then width match.
    door_rows = []
    unmatched_door_idx = []
    for cand in door_candidates:
        row = _match_schedule_by_tag(
            cand["x_mm"], cand["y_mm"], cand["match_width"],
            schedule, used_counts, {"door", "opening"}, plan_tags,
        )
        if row:
            used_counts[id(row)] = used_counts.get(id(row), 0) + 1
            door_rows.append((cand, row))
        else:
            unmatched_door_idx.append(len(door_rows))
            door_rows.append((cand, None))

    for idx in unmatched_door_idx:
        cand, _ = door_rows[idx]
        row = _match_schedule(cand["match_width"], schedule, used_counts, {"door", "opening"})
        if row:
            used_counts[id(row)] = used_counts.get(id(row), 0) + 1
            door_rows[idx] = (cand, row)

    door_records = []
    for cand, row in door_rows:
        ins = cand["ins"]
        total_width = cand["total_width"]
        leaves = cand["leaves"]
        leaf_count = cand["leaf_count"]
        is_gate = cand["is_gate"]
        nominal_width_mm = cand["nominal_width_mm"]
        x_mm, y_mm = cand["x_mm"], cand["y_mm"]

        rec = {
            "type": "gate" if is_gate else "door",
            "measured_width_mm": total_width,
            "leaf_count": leaf_count,
            "leaf_widths_mm": [round(x, 1) for x in leaves],
            "block": ins.block_name,
            "mirrored": (getattr(ins, "scale_x", 1.0) or 1.0) < 0,
            "n_lines": 0,
            "x_mm": x_mm,
            "y_mm": y_mm,
            "source_entity_id": f"insert:{getattr(ins, 'id', ins.block_name)}",
        }
        if cand["axis_deg"] is not None:
            rec["_axis_deg"] = cand["axis_deg"]
        if cand["at_origin"]:
            rec["at_origin"] = True
        if row:
            row_h = float(row.get("height_mm") or 0.0)
            h_val = row_h if row_h > 0.0 else STD_DOOR_H_MM
            h_src = "schedule" if row_h > 0.0 else "assumed_standard"
            rec.update({
                "type": _type_from_description(row["description"]) if not is_gate else "gate",
                "name": row["name"],
                "description": row["description"],
                "nominal_width_mm": row["width_mm"],
                "width_mm": row["width_mm"],
                "height_mm": h_val,
                "assumed_height_mm": h_val,
                "height_source": h_src,
                "sill_level_mm": row["sill_mm"],
                "lintel_level_mm": row["lintel_mm"],
                "source": "geometry+schedule",
            })
        else:
            rec.update({
                "nominal_width_mm": round(nominal_width_mm, 1) if nominal_width_mm else None,
                "width_mm": total_width,
                "height_mm": STD_DOOR_H_MM,
                "assumed_height_mm": STD_DOOR_H_MM,
                "height_source": "assumed_standard",
                "source": "geometry",
            })
        door_records.append(rec)

    door_records = _merge_double_leaf_doors(door_records)
    openings.extend(door_records)

    if wall_runs is not None:
        associate_opening_host_walls(
            openings,
            wall_runs,
            wall_gaps=wall_gaps,
            wall_lines=wall_lines,
            columns=columns,
            unit_to_mm=u,
        )
    for op in openings:
        op.pop("_axis_deg", None)

    if return_debug:
        accepted = sum(1 for d in cluster_debug if d["status"] == "accepted")
        rejected = len(cluster_debug) - accepted
        return openings, {
            "window_candidates": cluster_debug,
            "accepted_count": accepted,
            "rejected_count": rejected,
        }
    return openings


def _valid_positive_float(value) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num) or num <= 0.0:
        return None
    return num


def _prepare_host_wall_segments(wall_runs) -> list[dict]:
    """Filter wall runs to segments with reliable geometric thickness and endpoints."""
    segments = []
    for run in wall_runs or []:
        if not isinstance(run, dict):
            continue
        if run.get("kind") == "closed-polyline":
            continue
        if run.get("thickness_source") == "default":
            continue
        thickness = _valid_positive_float(run.get("thickness_mm"))
        if thickness is None:
            continue
        try:
            x1 = float(run["x1_mm"])
            y1 = float(run["y1_mm"])
            x2 = float(run["x2_mm"])
            y2 = float(run["y2_mm"])
        except (KeyError, TypeError, ValueError):
            continue
        if not all(math.isfinite(v) for v in (x1, y1, x2, y2)):
            continue
        length = math.hypot(x2 - x1, y2 - y1)
        if length < 10.0:
            continue
        ux, uy = (x2 - x1) / length, (y2 - y1) / length
        nx, ny = -uy, ux
        angle = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180.0
        segments.append({
            "x1": x1, "y1": y1, "x2": x2, "y2": y2,
            "length": length,
            "ux": ux, "uy": uy,
            "nx": nx, "ny": ny,
            "angle": angle,
            "thickness": thickness,
        })
    return segments


def _resolve_opening_axis(opening: dict, wall_gaps) -> float | None:
    """Resolve an opening's axis angle (mod 180) from cluster axis or unique matching gap."""
    raw_axis = opening.get("_axis_deg")
    if raw_axis is None:
        raw_axis = opening.get("axis_deg")
    if raw_axis is not None and not isinstance(raw_axis, bool):
        try:
            a = float(raw_axis)
            if math.isfinite(a):
                return a % 180.0
        except (TypeError, ValueError):
            pass

    if not wall_gaps:
        return None

    gap_id = opening.get("gap_id")
    if gap_id is not None:
        for g in wall_gaps:
            if g.get("id") == gap_id and g.get("axis_angle_deg") is not None:
                return float(g["axis_angle_deg"]) % 180.0

    ox = opening.get("x_mm")
    oy = opening.get("y_mm")
    ow = _valid_positive_float(opening.get("measured_width_mm") or opening.get("width_mm"))
    if ox is None or oy is None or ow is None:
        return None

    matched_angles = []
    for g in wall_gaps:
        gw = _valid_positive_float(g.get("width_mm"))
        if gw is None or abs(gw - ow) > HOST_WALL_GAP_WIDTH_TOL_MM:
            continue
        if g.get("axis_angle_deg") is None:
            continue
        d = _distance_point_to_segment(
            float(ox), float(oy),
            float(g.get("x1_mm", 0.0)), float(g.get("y1_mm", 0.0)),
            float(g.get("x2_mm", 0.0)), float(g.get("y2_mm", 0.0)),
        )
        if d <= HOST_WALL_GAP_MATCH_DIST_MM:
            matched_angles.append(float(g["axis_angle_deg"]) % 180.0)

    if not matched_angles:
        return None
    base = matched_angles[0]
    for a in matched_angles[1:]:
        da = abs(a - base)
        if min(da, 180.0 - da) > WINDOW_ORIENTATION_TOL_DEG:
            return None
    return base


def _gap_has_structural_bridge(
    ox: float,
    oy: float,
    width: float,
    seg: dict,
    s_center: float,
    col_bboxes_mm: list[tuple[float, float, float, float]],
    wall_lines: list,
    u: float,
) -> bool:
    """
    Check whether an axial gap (up to ~450 mm) between an opening jamb and a
    collinear wall segment is occupied by an embedded column or short wall pier.
    """
    half_w = width * 0.5
    s0_op, s1_op = s_center - half_w, s_center + half_w
    if s1_op < 0.0:
        g_s0, g_s1 = s1_op, 0.0
    elif s0_op > seg["length"]:
        g_s0, g_s1 = seg["length"], s0_op
    else:
        return False
    mid_s = 0.5 * (g_s0 + g_s1)
    gx = seg["x1"] + mid_s * seg["ux"]
    gy = seg["y1"] + mid_s * seg["uy"]
    half_t = seg["thickness"] * 0.5 + 30.0

    for rect in col_bboxes_mm:
        minx = rect["minx"]
        miny = rect["miny"]
        maxx = rect["maxx"]
        maxy = rect["maxy"]
        if (minx - 30.0) <= gx <= (maxx + 30.0) and (miny - 30.0) <= gy <= (maxy + 30.0):
            return True

    seg_ang = seg["angle"]
    p0x = seg["x1"] + g_s0 * seg["ux"]
    p0y = seg["y1"] + g_s0 * seg["uy"]
    p1x = seg["x1"] + g_s1 * seg["ux"]
    p1y = seg["y1"] + g_s1 * seg["uy"]
    pad = 40.0
    g_minx, g_maxx = min(p0x, p1x) - half_t - pad, max(p0x, p1x) + half_t + pad
    g_miny, g_maxy = min(p0y, p1y) - half_t - pad, max(p0y, p1y) + half_t + pad
    parallel_hits = 0
    for ln in wall_lines or []:
        lm = ln.length * u
        if lm < 150.0 or lm > 600.0:
            continue
        la = ln.angle_deg % 180.0
        da = abs(la - seg_ang)
        if min(da, 180.0 - da) > WINDOW_ORIENTATION_TOL_DEG:
            continue
        mx, my = ln.mid_x * u, ln.mid_y * u
        if g_minx <= mx <= g_maxx and g_miny <= my <= g_maxy:
            perp = abs((mx - seg["x1"]) * seg["nx"] + (my - seg["y1"]) * seg["ny"])
            if perp <= half_t:
                parallel_hits += 1
    return parallel_hits >= 2


def _resolve_opening_thickness(
    opening: dict,
    segments: list[dict],
    wall_gaps,
    col_bboxes_mm: list[tuple[float, float, float, float]] | None = None,
    wall_lines: list | None = None,
    unit_to_mm: float = 25.4,
) -> tuple[float | None, bool]:
    """
    Match one opening against reliable geometric wall segments.
    Returns (thickness_mm, is_ambiguous).
    """
    ox_raw, oy_raw = opening.get("x_mm"), opening.get("y_mm")
    if ox_raw is None or oy_raw is None or not segments:
        return None, False
    try:
        ox, oy = float(ox_raw), float(oy_raw)
    except (TypeError, ValueError):
        return None, False
    if not (math.isfinite(ox) and math.isfinite(oy)):
        return None, False

    width = _valid_positive_float(opening.get("measured_width_mm") or opening.get("width_mm")) or 0.0
    axis = _resolve_opening_axis(opening, wall_gaps)

    candidates = []
    for seg in segments:
        perp = abs((ox - seg["x1"]) * seg["nx"] + (oy - seg["y1"]) * seg["ny"])
        perp_tol = (seg["thickness"] / 2.0) + HOST_WALL_PERP_PAD_MM
        if perp > perp_tol:
            continue

        s = (ox - seg["x1"]) * seg["ux"] + (oy - seg["y1"]) * seg["uy"]
        if axis is not None:
            da = abs(axis - seg["angle"])
            if min(da, 180.0 - da) > WINDOW_ORIENTATION_TOL_DEG:
                continue
            overlap = 0.0
            half_w = width * 0.5
            if width > 0.0:
                overlap = min(seg["length"], s + half_w) - max(0.0, s - half_w)
                axial_gap = max(0.0, max(-(s + half_w), (s - half_w) - seg["length"]))
                min_overlap = min(200.0, 0.5 * width)
                if overlap < min_overlap and axial_gap > JAMB_FACE_TOL_MM:
                    continue
            else:
                axial_gap = 0.0 if 0.0 <= s <= seg["length"] else min(abs(s), abs(s - seg["length"]))
                if axial_gap > JAMB_FACE_TOL_MM:
                    continue
            score = (0 if overlap > 0 else 1, perp, axial_gap)
        else:
            overlap = 0.0
            axial_gap = 0.0 if 0.0 <= s <= seg["length"] else min(abs(s), abs(s - seg["length"]))
            if axial_gap > JAMB_FACE_TOL_MM:
                continue
            score = (0 if axial_gap == 0.0 else 1, perp, axial_gap)

        candidates.append((score, perp, axial_gap, overlap, seg["thickness"]))

    # Bridge across embedded RC columns or short masonry piers (up to ~450 mm)
    # only when pass 1 found no direct adjacent host segment.
    if not candidates and axis is not None and width > 0.0 and (col_bboxes_mm or wall_lines):
        half_w = width * 0.5
        for seg in segments:
            da = abs(axis - seg["angle"])
            if min(da, 180.0 - da) > WINDOW_ORIENTATION_TOL_DEG:
                continue
            perp = abs((ox - seg["x1"]) * seg["nx"] + (oy - seg["y1"]) * seg["ny"])
            if perp > min(90.0, seg["thickness"] * 0.5 + 35.0):
                continue
            s = (ox - seg["x1"]) * seg["ux"] + (oy - seg["y1"]) * seg["uy"]
            axial_gap = max(0.0, max(-(s + half_w), (s - half_w) - seg["length"]))
            if not (JAMB_FACE_TOL_MM < axial_gap <= 450.0):
                continue
            if _gap_has_structural_bridge(
                ox, oy, width, seg, s, col_bboxes_mm or [], wall_lines or [], unit_to_mm
            ):
                candidates.append(((2, perp, axial_gap), perp, axial_gap, 0.0, seg["thickness"]))

    if not candidates:
        return None, False

    thicknesses = [c[4] for c in candidates]
    if max(thicknesses) - min(thicknesses) > HOST_WALL_THICKNESS_TOL_MM:
        # Prefer strictly coaxial contacting segments when any conflicting
        # thickness candidate sits laterally displaced (>120 mm further off-axis).
        direct = [c for c in candidates if c[1] <= min(35.0, c[4] * 0.25) and (c[3] > 0.0 or c[2] <= 35.0)]
        if direct:
            d_thks = [c[4] for c in direct]
            if max(d_thks) - min(d_thks) <= HOST_WALL_THICKNESS_TOL_MM:
                best_d_perp = min(c[1] for c in direct)
                others = [c for c in candidates if abs(c[4] - d_thks[0]) > HOST_WALL_THICKNESS_TOL_MM]
                if others and all(c[1] >= best_d_perp + 120.0 for c in others):
                    direct.sort(key=lambda item: item[0])
                    return round(direct[0][4], 1), False
        return None, True

    candidates.sort(key=lambda item: item[0])
    return round(candidates[0][4], 1), False


def associate_opening_host_walls(
    openings: list[dict],
    wall_runs,
    wall_gaps=None,
    wall_lines: list | None = None,
    columns: list | None = None,
    unit_to_mm: float = 25.4,
) -> list[dict]:
    """
    Associate each opening with its geometric host wall thickness when reliable.

    Ambiguous associations (multiple matching walls with conflicting thicknesses)
    and unassociated openings leave ``wall_thickness_mm`` unset so downstream
    volume calculation falls back to the dominant wall thickness.
    """
    segments = _prepare_host_wall_segments(wall_runs)
    col_bboxes = _column_footprints(columns, unit_to_mm) if columns else []
    for op in openings or []:
        if not isinstance(op, dict):
            continue
        if _valid_positive_float(op.get("wall_thickness_mm")) is not None:
            op.setdefault("host_wall_ambiguous", False)
            continue
        thickness, ambiguous = _resolve_opening_thickness(
            op, segments, wall_gaps, col_bboxes_mm=col_bboxes, wall_lines=wall_lines, unit_to_mm=unit_to_mm
        )
        if thickness is not None:
            op["wall_thickness_mm"] = thickness
            op["host_wall_ambiguous"] = False
        else:
            op.pop("wall_thickness_mm", None)
            op["host_wall_ambiguous"] = ambiguous
    return openings
