"""
Dual-path wall extractor (Path B).

  Path B-1 — double-line walls: parallel-face pairing.
  Path B-2 — single-line walls: unpaired wall faces chained by endpoint gap.

Each detected wall run is reported as its OWN record — collinear/distinct runs
are never summed into composite walls. Lengths are reported as outer face, inner
face and centreline so the headline value matches one-face CAD measurement.

All distances/lengths are computed in the DXF's native unit; the caller supplies
unit_to_mm. Tunables below are the validated values from
reference/corrected_wall_extractor.py.
"""
from __future__ import annotations
import math
from collections import defaultdict
from dataclasses import dataclass, field

from dxf_parser import DXFLine
from material_profile import match_thickness
from classification_engine import ClassificationEngine
from ftin import mm_to_ftin

# ── validated tunables (see reference/corrected_wall_extractor.py) ───────────
ANGLE_TOL_DEG  = 2.0      # parallelism tolerance (mod 180)
THICK_MIN_MM   = 75.0     # wall thickness band (~3 in)
THICK_MAX_MM   = 360.0    #                     (~14 in)
OVERLAP_FACTOR = 1.2      # double-line overlap must exceed 1.2 × thickness
MIN_FACE_MM    = 457.2    # ignore lines shorter than this as wall faces (18 in)
MIN_WALL_MM    = 600.0    # drop single-line features shorter than this (jambs/jogs)
CHAIN_GAP_MM   = 1200.0   # join single-line segments within this gap into one feature
DEFAULT_THK_MM = 228.6    # profile/default thickness for single-line walls (9 in)
MAX_WALL_THICKNESS_MM = 500.0

# Named tolerances used by Bug-1 safeguards.
PARALLEL_TOL_DEG = 2.0
THICKNESS_TOL_MM = 5.0
# 0 mm by default: merge only touching/overlapping collinear segments.
# Positive values can over-merge adjacent wall runs on dense drawings and shift
# double-line counts away from the validated reference extractor.
COLLINEAR_GAP_MAX_MM = 0.0
PIER_MIN_FACE_MM = 200.0      # minimum face length for short-pier detection
COLLINEAR_POS_BUCKET_MM = 15.0
WALL_GAP_BUCKET_TOL_MM = 50.0
WALL_GAP_MIN_MM = 100.0
WALL_GAP_MAX_MM = 4000.0
FRAGMENT_STITCH_POS_BUCKET_MM = 12.0
FRAGMENT_STITCH_GAP_FLOOR_MM = 60.0

@dataclass
class WallPrimitive:
    """One detected wall run. Each run is its own record — never a sum of runs."""
    id: int
    length_native: float   # headline length (native units) = outer face
    thickness_native: float
    angle_deg: float
    mid_x: float; mid_y: float
    line_ids: list[int]    # source line IDs that make up this run
    kind: str = "double-line"          # "double-line" | "single-line" | "short-pier"
    outer_face_native: float = 0.0
    inner_face_native: float = 0.0
    centreline_native: float = 0.0     # overlap interval of the two faces
    n_segments: int = 1
    thickness_source: str = "geometry" # "geometry" (measured) | "default" (assumed)
    # run AXIS endpoints (native units) — the centreline span, used by column
    # subtraction (Change 6) and opening de-dup (Change 7)
    ax1: float = 0.0; ay1: float = 0.0
    ax2: float = 0.0; ay2: float = 0.0
    poly_ids: list[int] = field(default_factory=list)

@dataclass
class OpeningCluster:
    """A cluster of lines representing one door or window."""
    id: int
    width_native: float    # longest line in cluster
    n_lines: int
    mid_x: float; mid_y: float
    line_ids: list[int]


@dataclass
class MergedFace:
    """Logical wall face obtained by stitching collinear line segments."""
    id: int
    x1: float; y1: float
    x2: float; y2: float
    length: float
    angle_deg: float
    mid_x: float; mid_y: float
    line_ids: list[int]

# ── Layer filtering (§4.0 rules) ────────────────────────────────────────────

# Bug-2 fix: layer-name fragments that mark *non-structural* geometry.
# Even if the layer name contains "wall" (e.g. "A-Wall-Invisible", "Wall-Grid"),
# any of these tokens disqualifies it from contributing to wall length.
_NON_STRUCTURAL_LAYER_TOKENS = (
    "elevation",
    "invisible",
    "hidden",
    "grid",
    "centerline",
    "centreline",
    "center-line",
    "layout",
    "defpoints",
    "annotation",
    "dim",
    "hatch-only",
)

# Short exact layer codes that are commonly used for structural walls.
_WALL_LAYER_EXACT = (
    "w",
)

# Bug-2 fix: structural wall thickness band (mm).  Anything outside this band
# is *not* a solid wall profile and must be dropped instead of being reported
# as a 0 mm "ghost" wall.
STRUCTURAL_THICKNESS_MIN_MM = 100.0
STRUCTURAL_THICKNESS_MAX_MM = 300.0


def _layer_has_non_structural_token(name: str) -> bool:
    n = (name or "").lower()
    return any(tok in n for tok in _NON_STRUCTURAL_LAYER_TOKENS)


def is_wall_layer(name: str) -> bool:
    """
    Return True only for layers that legitimately carry structural wall geometry.

    Bug-2 fix: layer names that *contain* 'wall' but also reference an invisible,
    grid, layout, centerline, or defpoints layer (e.g. ``A-Wall-Invisible``) are
    rejected — they would otherwise pollute the wall pool with phantom 0 mm
    runs.
    """
    n = (name or "").strip().lower()
    if n in _WALL_LAYER_EXACT:
        return True
    if "wall" not in n:
        return False
    if _layer_has_non_structural_token(n):
        return False
    return True

def is_opening_layer(name: str) -> bool:
    n = name.lower()
    return 'door' in n or 'window' in n


# ── Fix 2: closed polyline wall tracing ──────────────────────────────────────

def _compute_polyline_perimeter(vertices: list) -> float:
    """
    Compute perimeter of a closed polyline by summing segment lengths.
    Returns perimeter in native units.
    """
    if len(vertices) < 2:
        return 0.0
    total = 0.0
    for i in range(len(vertices)):
        x1, y1 = vertices[i]
        x2, y2 = vertices[(i + 1) % len(vertices)]
        total += math.hypot(x2 - x1, y2 - y1)
    return total


def _poly_bbox_mm(poly, unit_to_mm: float) -> tuple[float, float] | None:
    verts = getattr(poly, "vertices", None) or []
    if len(verts) < 2:
        return None
    xs = [v[0] for v in verts]
    ys = [v[1] for v in verts]
    return ((max(xs) - min(xs)) * unit_to_mm, (max(ys) - min(ys)) * unit_to_mm)


def select_wall_geometry(dxf) -> tuple[list, list, dict]:
    """
    Select structural wall LINEs and POLYLINEs while resolving naming conflicts
    in architectural CAD conventions.

    Standard convention: 'Wall' / 'IC_wall' / 'A-WALL' / 'W' carry walls.
    Alternate R12 / Indian CAD convention (e.g. Ground_Floor_Plan.dxf):
    structural walls are drawn as parallel double-line pairs on layer '0', while
    layer 'W' holds closed window frame rectangles (paired with outer/inner
    boxes), 'D' holds door inserts, and 'GLASS' holds fixed glass lines.

    To avoid breaking existing drawings that put wall lines on 'W', layer '0'
    is activated only when explicit 'wall'-named layers are absent, layer 'W' has
    no wall LINEs, any closed 'W' polylines match window frame characteristics,
    and layer '0' provides parallel double-line structural wall pairs.
    """
    lines = getattr(dxf, "lines", []) or []
    polylines = getattr(dxf, "polylines", []) or []
    inserts = getattr(dxf, "inserts", []) or []
    u = getattr(dxf, "unit_to_mm", 25.4)

    explicit_wall_lines = [
        l for l in lines
        if is_wall_layer(l.layer) and (l.layer or "").strip().lower() != "w"
    ]
    explicit_wall_polys = [
        p for p in polylines
        if is_wall_layer(p.layer) and (p.layer or "").strip().lower() != "w"
    ]
    w_lines = [l for l in lines if (l.layer or "").strip().lower() == "w"]
    w_polys = [p for p in polylines if (p.layer or "").strip().lower() == "w"]

    if explicit_wall_lines or explicit_wall_polys or w_lines:
        wall_polys = [p for p in polylines if is_wall_layer(p.layer)]
        return explicit_wall_lines + w_lines, wall_polys, {
            "zero_is_walls": False,
            "w_is_windows": False,
        }

    # Check if 'W' polylines are window frames (rectangles in 100-300 mm depth
    # or thin concentric inner glazing frames <= 4500 mm long) rather than a
    # multi-vertex building perimeter wall.
    w_looks_like_windows = False
    if w_polys:
        all_small_rects = True
        for p in w_polys:
            dims = _poly_bbox_mm(p, u)
            if dims is None:
                continue
            short_mm = min(dims)
            long_mm = max(dims)
            if len(getattr(p, "vertices", []) or []) > 6 or long_mm > 4500.0 or short_mm > 350.0:
                all_small_rects = False
                break
        w_looks_like_windows = all_small_rects

    # Corroborating R12 architectural opening/joinery layers.
    has_arch_opening_layers = any(
        (getattr(e, "layer", "") or "").strip().lower() in ("d", "glass", "joinery_legend")
        for e in (list(inserts) + list(polylines) + list(lines))
    )

    zero_lines = [l for l in lines if (l.layer or "").strip() == "0"]
    zero_has_double_walls = False
    if zero_lines and (not w_polys or w_looks_like_windows or has_arch_opening_layers):
        # Quick check: does layer '0' actually form multiple parallel structural wall pairs?
        probe = extract_wall_primitives(zero_lines, unit_to_mm=u)
        dl_count = sum(1 for p in probe if p.kind in ("double-line", "short-pier"))
        zero_has_double_walls = dl_count >= 4

    if zero_has_double_walls:
        return zero_lines, [], {
            "zero_is_walls": True,
            "w_is_windows": bool(w_polys) and (w_looks_like_windows or has_arch_opening_layers),
        }

    # Default fallback preserves 422 no_wall_geometry when empty and existing 'W' wall polylines.
    return [], w_polys, {"zero_is_walls": False, "w_is_windows": False}


def _extract_closed_polyline_walls(polylines, unit_to_mm, min_wall_mm=MIN_WALL_MM) -> list:
    """
    Extract closed polylines on wall layers as wall primitives (Fix 2).
    
    For each closed polyline on a wall layer:
    - Compute perimeter by summing segment lengths
    - Skip if perimeter < min_wall_mm
    - Treat as a single wall run with length = perimeter
    - Return as WallPrimitive objects
    
    NOTE: This path is intentionally conservative to avoid false detections.
    Only real closed wall polylines that are NOT already LINE entities are included.
    """
    walls = []
    primitive_id = 0
    
    for poly in polylines or []:
        if not is_wall_layer(poly.layer):
            continue
        if not poly.is_closed:
            continue
        
        perimeter_native = _compute_polyline_perimeter(poly.vertices)
        perimeter_mm = perimeter_native * unit_to_mm
        
        if perimeter_mm < min_wall_mm:
            continue  # Skip very short closed polylines
        
        # Compute bounding box for centroid and angle
        if len(poly.vertices) < 3:
            continue
        xs = [v[0] for v in poly.vertices]
        ys = [v[1] for v in poly.vertices]
        mid_x = (min(xs) + max(xs)) / 2
        mid_y = (min(ys) + max(ys)) / 2
        
        # Estimate angle from longest segment
        max_seg_len = 0
        seg_angle = 0
        for i in range(len(poly.vertices)):
            x1, y1 = poly.vertices[i]
            x2, y2 = poly.vertices[(i + 1) % len(poly.vertices)]
            seg_len = math.hypot(x2 - x1, y2 - y1)
            if seg_len > max_seg_len:
                max_seg_len = seg_len
                seg_angle = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180
        
        # Create axis span for the polyline centroid
        ax1, ay1 = mid_x, mid_y
        ax2, ay2 = mid_x + math.cos(math.radians(seg_angle)), \
                   mid_y + math.sin(math.radians(seg_angle))
        
        bbox_w_mm = (max(xs) - min(xs)) * unit_to_mm
        bbox_h_mm = (max(ys) - min(ys)) * unit_to_mm
        thickness_candidate = min(bbox_w_mm, bbox_h_mm)

        # Bug-2 fix: closed polylines on wall layers must resolve to a real
        # structural thickness (100–300 mm) before being reported as a wall.
        # Otherwise the report shows a 0 mm "ghost" wall (centerline, layout
        # grid, or invisible polyline pretending to be a wall).
        if not (STRUCTURAL_THICKNESS_MIN_MM <= thickness_candidate <= STRUCTURAL_THICKNESS_MAX_MM):
            continue
        thickness_mm = round(thickness_candidate)
        thickness_native = thickness_mm / unit_to_mm
        thickness_source = "geometry"

        walls.append(WallPrimitive(
            id=primitive_id,
            length_native=perimeter_native,
            thickness_native=thickness_native,
            angle_deg=seg_angle,
            mid_x=mid_x,
            mid_y=mid_y,
            line_ids=[poly.id],
            kind="closed-polyline",
            outer_face_native=perimeter_native,
            inner_face_native=perimeter_native,
            centreline_native=perimeter_native,
            n_segments=1,
            thickness_source=thickness_source,
            ax1=ax1,
            ay1=ay1,
            ax2=ax2,
            ay2=ay2,
            poly_ids=[poly.id],
        ))
        primitive_id += 1
    
    return walls


def _extract_compact_open_polyline_walls(polylines, unit_to_mm) -> tuple[list[WallPrimitive], set[int]]:
    """Extract simple narrow (100–300 mm bbox) open wall polylines directly."""
    walls: list[WallPrimitive] = []
    handled_ids: set[int] = set()
    for poly in polylines or []:
        if not is_wall_layer(getattr(poly, "layer", "")):
            continue
        if "elev" in (getattr(poly, "layer", "") or "").lower():
            continue
        if getattr(poly, "is_closed", False):
            continue

        verts = list(getattr(poly, "vertices", []) or [])
        if len(verts) < 3:
            continue

        length_native = 0.0
        for i in range(len(verts) - 1):
            length_native += math.dist(verts[i], verts[i + 1])
        length_mm = length_native * unit_to_mm
        if length_mm < 100.0:
            continue

        xs = [p[0] for p in verts]
        ys = [p[1] for p in verts]
        mid_x = (min(xs) + max(xs)) / 2.0
        mid_y = (min(ys) + max(ys)) / 2.0

        bbox_w_mm = (max(xs) - min(xs)) * unit_to_mm
        bbox_h_mm = (max(ys) - min(ys)) * unit_to_mm
        t_candidate = min(bbox_w_mm, bbox_h_mm)
        if not (STRUCTURAL_THICKNESS_MIN_MM <= t_candidate <= STRUCTURAL_THICKNESS_MAX_MM):
            continue

        thickness_mm = round(t_candidate)
        thickness_native = thickness_mm / unit_to_mm
        seg_angle = 0.0
        max_seg_len = -1.0
        for i in range(len(verts) - 1):
            x1, y1 = verts[i]
            x2, y2 = verts[i + 1]
            seg_len = math.hypot(x2 - x1, y2 - y1)
            if seg_len > max_seg_len:
                max_seg_len = seg_len
                seg_angle = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180

        pid = getattr(poly, "id", None)
        if pid is not None:
            handled_ids.add(pid)
        ax = _axis_endpoints(verts, seg_angle)
        walls.append(WallPrimitive(
            id=len(walls),
            length_native=length_native,
            thickness_native=thickness_native,
            angle_deg=seg_angle,
            mid_x=mid_x,
            mid_y=mid_y,
            line_ids=[pid] if pid is not None else [],
            kind="open-polyline",
            outer_face_native=length_native,
            inner_face_native=length_native,
            centreline_native=length_native,
            n_segments=1,
            thickness_source="geometry",
            ax1=ax[0], ay1=ax[1], ax2=ax[2], ay2=ax[3],
            poly_ids=[pid] if pid is not None else [],
        ))
    return walls, handled_ids


def decompose_complex_wall_polylines(
    polylines,
    unit_to_mm: float = 25.4,
    excluded_poly_ids: set[int] | None = None,
) -> tuple[list[DXFLine], dict[int, int]]:
    """
    Decompose multi-vertex perimeter / room wall polylines (and open wall
    polylines wider than a single strip) into edge segments with unique negative
    synthetic IDs so opposite wall faces pair cleanly via Path B-1 / B-1b and
    expose wall gaps without admitting 0 mm ghost outlines.
    """
    seg_lines: list[DXFLine] = []
    seg_to_poly: dict[int, int] = {}
    excluded = excluded_poly_ids or set()
    seg_counter = 0

    for idx, poly in enumerate(polylines or []):
        if not is_wall_layer(getattr(poly, "layer", "")):
            continue
        if "elev" in (getattr(poly, "layer", "") or "").lower():
            continue
        pid = getattr(poly, "id", idx)
        if pid in excluded:
            continue
        verts = list(getattr(poly, "vertices", []) or [])
        is_closed = bool(getattr(poly, "is_closed", False))
        # Closed perimeter polygons have >4 vertices (reject simple 4-vertex
        # room squares from turning into wall ghosts; they still need parallel
        # face pairs within 75-360 mm to survive Path B-1 anyway).
        if is_closed and len(verts) <= 4:
            continue
        if not is_closed and len(verts) < 3:
            continue

        seg_count = len(verts) if is_closed else len(verts) - 1
        for i in range(seg_count):
            x1, y1 = verts[i]
            x2, y2 = verts[(i + 1) % len(verts)]
            length = math.hypot(x2 - x1, y2 - y1)
            if length <= 1e-6:
                continue
            seg_counter += 1
            seg_id = -(100_000 + seg_counter)
            ang = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180.0
            seg_lines.append(DXFLine(
                id=seg_id,
                layer=poly.layer,
                x1=x1, y1=y1, x2=x2, y2=y2,
                length=length,
                angle_deg=ang,
                mid_x=(x1 + x2) / 2.0,
                mid_y=(y1 + y2) / 2.0,
            ))
            seg_to_poly[seg_id] = pid

    return seg_lines, seg_to_poly


def collect_wall_gap_lines(
    wall_lines,
    wall_polylines=None,
    unit_to_mm: float = 25.4,
    min_wall_mm: float = MIN_WALL_MM,
) -> list:
    """
    Combine raw wall LINEs with decomposed wall-polyline edge segments so
    derive_wall_gaps sees openings in polyline-drawn exterior & interior walls.
    """
    base = list(wall_lines or [])
    if not wall_polylines:
        return base
    compact_closed = _extract_closed_polyline_walls(
        wall_polylines, unit_to_mm=unit_to_mm, min_wall_mm=min_wall_mm
    )
    compact_closed_ids = {pid for w in compact_closed for pid in (w.poly_ids or [])}
    _, compact_open_ids = _extract_compact_open_polyline_walls(wall_polylines, unit_to_mm)
    seg_lines, _ = decompose_complex_wall_polylines(
        wall_polylines,
        unit_to_mm=unit_to_mm,
        excluded_poly_ids=compact_closed_ids | compact_open_ids,
    )
    return base + seg_lines


def derive_wall_gaps(
    lines,
    unit_to_mm: float = 25.4,
    bucket_tol_mm: float = WALL_GAP_BUCKET_TOL_MM,
    gap_min_mm: float = WALL_GAP_MIN_MM,
    gap_max_mm: float = WALL_GAP_MAX_MM,
    layer_pred=None,
):
    """
    Independent wall-gap pass across all wall LINE entities.

    Gaps are extracted from interval spaces between merged/touching wall-face
    segments grouped by orientation and perpendicular offset buckets.
    """
    buckets = {"horizontal": defaultdict(list), "vertical": defaultdict(list)}
    accept_layer = layer_pred or is_wall_layer

    for ln in lines or []:
        if not accept_layer(getattr(ln, "layer", "")):
            continue
        dx = ln.x2 - ln.x1
        dy = ln.y2 - ln.y1
        if abs(dx) < 1e-9 and abs(dy) < 1e-9:
            continue

        angle = math.degrees(math.atan2(dy, dx)) % 180.0
        horizontal = angle < 45.0 or angle > 135.0

        x1_mm = ln.x1 * unit_to_mm
        y1_mm = ln.y1 * unit_to_mm
        x2_mm = ln.x2 * unit_to_mm
        y2_mm = ln.y2 * unit_to_mm

        if horizontal:
            perp_mm = (y1_mm + y2_mm) / 2.0
            key = round(perp_mm / bucket_tol_mm)
            t0, t1 = sorted((x1_mm, x2_mm))
            buckets["horizontal"][key].append((t0, t1, perp_mm))
        else:
            perp_mm = (x1_mm + x2_mm) / 2.0
            key = round(perp_mm / bucket_tol_mm)
            t0, t1 = sorted((y1_mm, y2_mm))
            buckets["vertical"][key].append((t0, t1, perp_mm))

    gaps = []
    gid = 1
    for orientation, grouped in buckets.items():
        for _, intervals in grouped.items():
            if len(intervals) < 2:
                continue
            intervals.sort(key=lambda x: x[0])
            merged = []
            cur0, cur1, _ = intervals[0]
            perps = [intervals[0][2]]
            for t0, t1, p in intervals[1:]:
                if t0 <= cur1 + 1.0:
                    cur1 = max(cur1, t1)
                    perps.append(p)
                else:
                    merged.append((cur0, cur1, sum(perps) / len(perps)))
                    cur0, cur1 = t0, t1
                    perps = [p]
            merged.append((cur0, cur1, sum(perps) / len(perps)))

            for i in range(len(merged) - 1):
                a0, a1, ap = merged[i]
                b0, _b1, bp = merged[i + 1]
                width_mm = b0 - a1
                if width_mm < gap_min_mm or width_mm > gap_max_mm:
                    continue
                perp_mm = (ap + bp) / 2.0
                if orientation == "horizontal":
                    x1_mm, y1_mm = a1, perp_mm
                    x2_mm, y2_mm = b0, perp_mm
                    axis_angle = 0.0
                else:
                    x1_mm, y1_mm = perp_mm, a1
                    x2_mm, y2_mm = perp_mm, b0
                    axis_angle = 90.0

                gaps.append({
                    "id": f"G{gid}",
                    "orientation": orientation,
                    "axis_angle_deg": axis_angle,
                    "offset_mm": round(perp_mm, 1),
                    "x1_mm": round(x1_mm, 1),
                    "y1_mm": round(y1_mm, 1),
                    "x2_mm": round(x2_mm, 1),
                    "y2_mm": round(y2_mm, 1),
                    "cx_mm": round((x1_mm + x2_mm) / 2.0, 1),
                    "cy_mm": round((y1_mm + y2_mm) / 2.0, 1),
                    "width_mm": round(width_mm, 1),
                })
                gid += 1

    return gaps

# ── Perpendicular distance from midpoint of b to line a ─────────────────────

def _perp_dist(a, b) -> float:
    dx = a.x2 - a.x1; dy = a.y2 - a.y1
    nx, ny = -dy, dx
    n = math.hypot(nx, ny)
    if n == 0: return 1e9
    return abs((b.mid_x - a.x1)*nx + (b.mid_y - a.y1)*ny) / n

# ── Overlap along shared direction ──────────────────────────────────────────

def _overlap(a, b) -> float:
    dx = a.x2 - a.x1; dy = a.y2 - a.y1
    n = math.hypot(dx, dy)
    if n == 0: return 0
    ux, uy = dx/n, dy/n
    def pr(x, y): return (x - a.x1)*ux + (y - a.y1)*uy
    pa = sorted([pr(a.x1, a.y1), pr(a.x2, a.y2)])
    pb = sorted([pr(b.x1, b.y1), pr(b.x2, b.y2)])
    return max(0.0, min(pa[1], pb[1]) - max(pa[0], pb[0]))

# ── Nearest-endpoint gap between two segments ────────────────────────────────

def _seg_gap(a, b) -> float:
    pa = [(a.x1, a.y1), (a.x2, a.y2)]
    pb = [(b.x1, b.y1), (b.x2, b.y2)]
    return min(math.hypot(p[0]-q[0], p[1]-q[1]) for p in pa for q in pb)


def _project_interval(line, ux, uy):
    t1 = line.x1 * ux + line.y1 * uy
    t2 = line.x2 * ux + line.y2 * uy
    return (min(t1, t2), max(t1, t2))


def _stitch_short_face_fragments(lines, unit_to_mm, min_face_mm,
                                 parallel_tol_deg, tmin_mm, tmax_mm):
    """
    Recover wall-face fragments split by T-junction notches before pairing.

    Why this exists:
      A valid double-line wall can have one face split into short collinear
      pieces by a perpendicular wall abutment (typical 114.3 mm notch). Those
      pieces are often shorter than ``MIN_FACE_MM`` and are excluded from the
      primary face pool, causing the wall to be dropped.

    Strategy:
      * consider only short wall-layer segments (< MIN_FACE_MM),
      * bucket by orientation + perpendicular offset,
      * stitch adjacent pieces only when the separating gap is in a plausible
        wall-thickness band (≈ partition notch),
      * emit a synthetic merged face once the stitched span reaches MIN_FACE_MM.

    The synthetic face participates only in Path B-1 pairing; source line_ids are
    preserved for reconciliation/debug visibility.
    """
    short_native = min_face_mm / unit_to_mm
    short = [ln for ln in (lines or []) if 0 < ln.length < short_native]
    if not short:
        return []

    n_ang_buckets = max(1, round(180.0 / parallel_tol_deg))
    by_bucket = defaultdict(list)
    for ln in short:
        ang = ln.angle_deg % 180.0
        ang_bucket = round(ang / parallel_tol_deg) % n_ang_buckets
        theta = ang_bucket * parallel_tol_deg
        r = math.radians(theta)
        nx, ny = -math.sin(r), math.cos(r)
        pos_mm = (ln.mid_x * nx + ln.mid_y * ny) * unit_to_mm
        pos_bucket = round(pos_mm / FRAGMENT_STITCH_POS_BUCKET_MM)
        by_bucket[(ang_bucket, pos_bucket)].append(ln)

    stitched = []
    synthetic_id = -1
    gap_floor = FRAGMENT_STITCH_GAP_FLOOR_MM / unit_to_mm
    gap_ceil = tmax_mm / unit_to_mm
    min_span_native = min_face_mm / unit_to_mm

    for (ang_bucket, _), members in by_bucket.items():
        if len(members) < 2:
            continue
        theta = ang_bucket * parallel_tol_deg
        r = math.radians(theta)
        ux, uy = math.cos(r), math.sin(r)
        nx, ny = -uy, ux

        items = []
        for ln in members:
            t0, t1 = _project_interval(ln, ux, uy)
            p = ln.mid_x * nx + ln.mid_y * ny
            items.append((t0, t1, p, ln))
        items.sort(key=lambda x: x[0])

        chain = [items[0]]
        for item in items[1:]:
            prev = chain[-1]
            gap = item[0] - prev[1]
            if gap_floor <= gap <= gap_ceil:
                chain.append(item)
                continue

            if len(chain) >= 2:
                t_min = min(c[0] for c in chain)
                t_max = max(c[1] for c in chain)
                if (t_max - t_min) >= min_span_native:
                    p_const = sum(c[2] for c in chain) / len(chain)
                    x1, y1 = ux * t_min + nx * p_const, uy * t_min + ny * p_const
                    x2, y2 = ux * t_max + nx * p_const, uy * t_max + ny * p_const
                    stitched.append(MergedFace(
                        id=synthetic_id,
                        x1=x1,
                        y1=y1,
                        x2=x2,
                        y2=y2,
                        length=max(0.0, t_max - t_min),
                        angle_deg=theta % 180.0,
                        mid_x=(x1 + x2) / 2.0,
                        mid_y=(y1 + y2) / 2.0,
                        line_ids=[c[3].id for c in chain],
                    ))
                    synthetic_id -= 1
            chain = [item]

        if len(chain) >= 2:
            t_min = min(c[0] for c in chain)
            t_max = max(c[1] for c in chain)
            if (t_max - t_min) >= min_span_native:
                p_const = sum(c[2] for c in chain) / len(chain)
                x1, y1 = ux * t_min + nx * p_const, uy * t_min + ny * p_const
                x2, y2 = ux * t_max + nx * p_const, uy * t_max + ny * p_const
                stitched.append(MergedFace(
                    id=synthetic_id,
                    x1=x1,
                    y1=y1,
                    x2=x2,
                    y2=y2,
                    length=max(0.0, t_max - t_min),
                    angle_deg=theta % 180.0,
                    mid_x=(x1 + x2) / 2.0,
                    mid_y=(y1 + y2) / 2.0,
                    line_ids=[c[3].id for c in chain],
                ))
                synthetic_id -= 1

    return stitched


def _merge_collinear_faces(lines, unit_to_mm, parallel_tol_deg, collinear_gap_max_mm):
    """
    Merge collinear face segments before parallel pairing.

    Why: one physical wall face may be split by an opening (e.g. inner face with
    two segments). Pairing before merge can create duplicate runs that share one
    outer face. Merging first yields one logical face and one wall run.
    """
    if not lines:
        return [], []

    n_ang_buckets = max(1, round(180.0 / parallel_tol_deg))
    by_bucket = defaultdict(list)
    for ln in lines:
        ang = ln.angle_deg % 180.0
        ang_bucket = round(ang / parallel_tol_deg) % n_ang_buckets
        bucket_theta = ang_bucket * parallel_tol_deg
        r = math.radians(bucket_theta)
        nx, ny = -math.sin(r), math.cos(r)
        pos_mm = (ln.mid_x * nx + ln.mid_y * ny) * unit_to_mm
        pos_bucket = round(pos_mm / COLLINEAR_POS_BUCKET_MM)
        by_bucket[(ang_bucket, pos_bucket)].append(ln)

    merged = []
    gaps = []
    merged_id = 0
    gap_id = 1
    for (ang_bucket, _pos_bucket), members in by_bucket.items():
        theta = ang_bucket * parallel_tol_deg
        r = math.radians(theta)
        ux, uy = math.cos(r), math.sin(r)
        nx, ny = -uy, ux

        items = []
        for ln in members:
            t0, t1 = _project_interval(ln, ux, uy)
            p = ln.mid_x * nx + ln.mid_y * ny
            items.append((t0, t1, p, ln))
        items.sort(key=lambda x: x[0])

        gap_native = collinear_gap_max_mm / unit_to_mm
        chain = [items[0]]
        for item in items[1:]:
            prev = chain[-1]
            if item[0] - prev[1] <= gap_native:
                chain.append(item)
            else:
                _emit_chain(chain, theta, ux, uy, nx, ny, unit_to_mm,
                            merged, gaps, merged_id, gap_id)
                merged_id = len(merged)
                gap_id = len(gaps) + 1
                chain = [item]
        _emit_chain(chain, theta, ux, uy, nx, ny, unit_to_mm,
                    merged, gaps, merged_id, gap_id)
        merged_id = len(merged)
        gap_id = len(gaps) + 1

    return merged, gaps


def _emit_chain(chain, theta, ux, uy, nx, ny, unit_to_mm,
                merged_out, gaps_out, merged_id_start, gap_id_start):
    chain = sorted(chain, key=lambda x: x[0])
    p_const = sum(x[2] for x in chain) / len(chain)
    t_min = min(x[0] for x in chain)
    t_max = max(x[1] for x in chain)
    line_ids = [x[3].id for x in chain]

    x1, y1 = ux * t_min + nx * p_const, uy * t_min + ny * p_const
    x2, y2 = ux * t_max + nx * p_const, uy * t_max + ny * p_const
    length = max(0.0, t_max - t_min)
    merged_out.append(MergedFace(
        id=merged_id_start,
        x1=x1, y1=y1, x2=x2, y2=y2,
        length=length,
        angle_deg=theta % 180.0,
        mid_x=(x1 + x2) / 2,
        mid_y=(y1 + y2) / 2,
        line_ids=line_ids,
    ))

    # Stitched gaps represent potential opening slots on this wall face.
    gid = gap_id_start
    for idx in range(len(chain) - 1):
        a = chain[idx]
        b = chain[idx + 1]
        gap_native = b[0] - a[1]
        if gap_native <= 1e-6:
            continue
        gx1 = ux * a[1] + nx * p_const
        gy1 = uy * a[1] + ny * p_const
        gx2 = ux * b[0] + nx * p_const
        gy2 = uy * b[0] + ny * p_const
        gaps_out.append({
            "id": f"G{gid}",
            "axis_angle_deg": theta % 180.0,
            "offset_mm": round(p_const * unit_to_mm, 1),
            "x1_mm": round(gx1 * unit_to_mm, 1),
            "y1_mm": round(gy1 * unit_to_mm, 1),
            "x2_mm": round(gx2 * unit_to_mm, 1),
            "y2_mm": round(gy2 * unit_to_mm, 1),
            "cx_mm": round(((gx1 + gx2) / 2) * unit_to_mm, 1),
            "cy_mm": round(((gy1 + gy2) / 2) * unit_to_mm, 1),
            "width_mm": round(gap_native * unit_to_mm, 1),
        })
        gid += 1


def _shared_face_dedup(primitives, unit_to_mm, parallel_tol_deg=PARALLEL_TOL_DEG,
                       thickness_tol_mm=THICKNESS_TOL_MM,
                       dedup_same_side: bool = False):
    """
    Defensive guard: collapse duplicate runs that share a physical face line.

    Why: if one face is paired against split collinear mates, two runs can share
    a line_id and double-count length. We keep one (longest) when geometry
    indicates they are the same run.
    """
    kept = []
    for p in sorted(primitives, key=lambda x: (-x.length_native, -x.thickness_native)):
        p_ids = set(p.line_ids)
        duplicate = False
        for q in kept:
            shares_id = bool(p_ids & set(q.line_ids))
            da = abs(p.angle_deg - q.angle_deg)
            da = min(da, 180 - da)
            if da > parallel_tol_deg:
                continue

            ar = math.radians(q.angle_deg)
            nx, ny = -math.sin(ar), math.cos(ar)
            perp_sep_mm = abs((p.mid_x - q.mid_x) * nx + (p.mid_y - q.mid_y) * ny) * unit_to_mm
            thk_p_mm = abs(p.thickness_native * unit_to_mm)
            thk_q_mm = abs(q.thickness_native * unit_to_mm)

            ov = _overlap(
                type("Tmp", (), {"x1": p.ax1, "y1": p.ay1, "x2": p.ax2, "y2": p.ay2})(),
                type("Tmp", (), {"x1": q.ax1, "y1": q.ay1, "x2": q.ax2, "y2": q.ay2})(),
            )
            if ov <= 1e-6:
                continue

            if shares_id:
                thk_diff_ok = abs(thk_p_mm - thk_q_mm) <= thickness_tol_mm
                # When dedup_same_side is enabled (layer '0' stepped/niche walls),
                # two runs sharing a face line whose strips overlap on the same
                # side of that face line are double-counts (e.g. a 4.5" niche
                # paired inside a 9.0" wall using the outer 9" face).
                strips_overlap_same_side = (
                    dedup_same_side
                    and perp_sep_mm <= abs(thk_q_mm - thk_p_mm) * 0.5 + 35.0
                )
                if thk_diff_ok and perp_sep_mm <= min(max(20.0, 0.25 * thk_p_mm), 80.0):
                    q.line_ids = sorted(set(q.line_ids) | p_ids)
                    duplicate = True
                    break
                if strips_overlap_same_side and ov >= 0.5 * min(p.length_native, q.length_native):
                    q.line_ids = sorted(set(q.line_ids) | p_ids)
                    duplicate = True
                    break
            elif dedup_same_side:
                # Collapse near-coincident duplicate double-line/short-pier CAD traces
                # (e.g. duplicated lines at identical midpoint & thickness).
                if (
                    abs(thk_p_mm - thk_q_mm) <= thickness_tol_mm
                    and perp_sep_mm <= 25.0
                    and ov >= 0.8 * min(p.length_native, q.length_native)
                ):
                    q.line_ids = sorted(set(q.line_ids) | p_ids)
                    duplicate = True
                    break
        if not duplicate:
            kept.append(p)
    return kept

# ── Run axis span: project points onto a direction through their centroid ─────

def _circular_mean_180(a_deg: float, b_deg: float) -> float:
    """Circular mean of two axial angles modulo 180° (prevents 0°/180° averaging to 90°)."""
    a = a_deg % 180.0
    b = b_deg % 180.0
    if abs(b - a) > 90.0:
        b += 180.0 if b < a else -180.0
    return ((a + b) / 2.0) % 180.0


def _axis_endpoints(pts, angle_deg):
    """Return (x1,y1,x2,y2): the run centreline span along angle_deg through the
    centroid of pts. Used by column subtraction and opening de-dup."""
    rad = math.radians(angle_deg)
    ux, uy = math.cos(rad), math.sin(rad)
    n = len(pts)
    cx = sum(p[0] for p in pts) / n
    cy = sum(p[1] for p in pts) / n
    ts = [(p[0] - cx) * ux + (p[1] - cy) * uy for p in pts]
    t0, t1 = min(ts), max(ts)
    return (cx + t0 * ux, cy + t0 * uy, cx + t1 * ux, cy + t1 * uy)

# ── Path B: dual-path wall extraction ────────────────────────────────────────

def extract_wall_primitives(
    lines,               # list of DXFLine (filtered to wall layers by caller)
    tmin_mm: float = THICK_MIN_MM,
    tmax_mm: float = THICK_MAX_MM,
    ang_tol_deg: float = ANGLE_TOL_DEG,
    unit_to_mm: float = 25.4,
    min_face_mm: float = MIN_FACE_MM,
    overlap_factor: float = OVERLAP_FACTOR,
    min_wall_mm: float = MIN_WALL_MM,
    chain_gap_mm: float = CHAIN_GAP_MM,
    default_thk_mm: float = DEFAULT_THK_MM,
    collinear_gap_max_mm: float = COLLINEAR_GAP_MAX_MM,
    return_opening_gaps: bool = False,
    polylines: list = None,  # Fix 2: optional polylines for closed-wall detection
    dedup_same_side: bool = False,
) -> list[WallPrimitive]:
    """
    Detect wall runs from LINE entities. Each run is returned as its own
    WallPrimitive — distinct runs are never merged/summed.

    Path B-1 pairs parallel faces (double-line walls); Path B-2 chains the
    leftover unpaired faces into single-line walls. ``min_wall_mm`` and
    ``chain_gap_mm`` are exposed for tuning per drawing set.
    """
    tmin = tmin_mm / unit_to_mm
    tmax = tmax_mm / unit_to_mm
    min_face = min_face_mm / unit_to_mm

    # Pre-extract compact rectangular closed/open wall polylines and decompose
    # complex multi-vertex perimeter / open polylines into synthetic face lines
    # so Path B-1 / B-1b pairs their opposite wall faces cleanly.
    compact_closed_walls: list[WallPrimitive] = []
    compact_open_walls: list[WallPrimitive] = []
    poly_seg_lines: list[DXFLine] = []
    seg_to_poly: dict[int, int] = {}
    if polylines:
        compact_closed_walls = _extract_closed_polyline_walls(
            polylines,
            unit_to_mm=unit_to_mm,
            min_wall_mm=min_wall_mm,
        )
        compact_open_walls, handled_open_ids = _extract_compact_open_polyline_walls(
            polylines,
            unit_to_mm=unit_to_mm,
        )
        handled_poly_ids = {
            pid for w in compact_closed_walls for pid in (w.poly_ids or w.line_ids)
        } | handled_open_ids
        poly_seg_lines, seg_to_poly = decompose_complex_wall_polylines(
            polylines,
            unit_to_mm=unit_to_mm,
            excluded_poly_ids=handled_poly_ids,
        )

    all_candidate_lines = list(lines or []) + poly_seg_lines

    # Only lines long enough to be a wall face participate in either path.
    faces = [ln for ln in all_candidate_lines if ln.length >= min_face]

    # Legacy opening-gap output (optional): keep this side-output for callers
    # that request return_opening_gaps, but do not use merged faces for wall
    # pairing/chaining so reference wall counts remain stable.
    _merged_faces_unused, opening_gaps = _merge_collinear_faces(
        faces,
        unit_to_mm=unit_to_mm,
        parallel_tol_deg=ang_tol_deg,
        collinear_gap_max_mm=collinear_gap_max_mm,
    )

    face_pool = [
        MergedFace(
            id=ln.id,
            x1=ln.x1,
            y1=ln.y1,
            x2=ln.x2,
            y2=ln.y2,
            length=ln.length,
            angle_deg=ln.angle_deg,
            mid_x=ln.mid_x,
            mid_y=ln.mid_y,
            line_ids=[ln.id],
        )
        for ln in faces
    ]
    face_pool.extend(_stitch_short_face_fragments(
        all_candidate_lines,
        unit_to_mm=unit_to_mm,
        min_face_mm=min_face_mm,
        parallel_tol_deg=ang_tol_deg,
        tmin_mm=tmin_mm,
        tmax_mm=tmax_mm,
    ))

    walls: list[WallPrimitive] = []
    used_face_ids: set[int] = set()

    # ── Path B-1: double-line walls (parallel face pairs) ────────────────────
    pairs = []
    for i in range(len(face_pool)):
        for j in range(i+1, len(face_pool)):
            a, b = face_pool[i], face_pool[j]
            da = abs(a.angle_deg - b.angle_deg)
            da = min(da, 180 - da)
            if da > ang_tol_deg: continue
            t = _perp_dist(a, b)
            if not (tmin <= t <= tmax): continue
            ov = _overlap(a, b)
            if ov < overlap_factor * t: continue
            outer = max(a.length, b.length)
            pairs.append((outer, a, b, t, ov))

    # De-duplicate direction-doubles / multi-segment faces of the SAME run:
    # keep the longest pair per (thickness, orientation, midpoint) cell.
    best = set()
    for outer, a, b, t, ov in sorted(pairs, key=lambda p: -p[0]):
        ang = _circular_mean_180(a.angle_deg, b.angle_deg)
        mx = (a.mid_x + b.mid_x) / 2
        my = (a.mid_y + b.mid_y) / 2
        key = (round(t * unit_to_mm),       # 1 mm thickness bucket
               round(ang / 5) % 36,         # 5° orientation bucket (mod 180)
               round(mx * unit_to_mm / 152), # ~6 in midpoint bucket
               round(my * unit_to_mm / 152))
        if key in best: continue
        best.add(key)
        used_face_ids.add(a.id); used_face_ids.add(b.id)
        pts = [(a.x1, a.y1), (a.x2, a.y2), (b.x1, b.y1), (b.x2, b.y2)]
        ax = _axis_endpoints(pts, ang)
        walls.append(WallPrimitive(
            id=len(walls), length_native=outer, thickness_native=t,
            angle_deg=ang, mid_x=mx, mid_y=my,
            line_ids=sorted(set(a.line_ids + b.line_ids)),
            kind="double-line",
            outer_face_native=outer, inner_face_native=min(a.length, b.length),
            centreline_native=ov, n_segments=1, thickness_source="geometry",
            ax1=ax[0], ay1=ax[1], ax2=ax[2], ay2=ax[3]))

    # ── Path B-1b: short piers (Change 5) ────────────────────────────────────
    # A real short pier (e.g. a 9″ brick nib by a door) can fail the 1.2×t
    # double-line overlap test. Recover it: a parallel (≤2°), in-band pair whose
    # overlap is ≥ 0.5×t (but < 1.2×t, else it was already a double-line) and
    # whose faces are still unconsumed becomes a short pier. Faces down to ~8″
    # participate so the short inner face can pair. length = the clear (shorter)
    # face. The 0.5×t floor + thickness band reject junction/end-cap false pairs.
    short_faces = [ln for ln in face_pool
                   if ln.length * unit_to_mm >= PIER_MIN_FACE_MM and ln.id not in used_face_ids]
    # Also include raw lines that are long enough for a pier but too short
    # to have passed the main min_face filter (e.g. a 9″ inner face).
    short_min = PIER_MIN_FACE_MM / unit_to_mm
    extra_pier = [
        MergedFace(
            id=ln.id, x1=ln.x1, y1=ln.y1, x2=ln.x2, y2=ln.y2,
            length=ln.length, angle_deg=ln.angle_deg,
            mid_x=ln.mid_x, mid_y=ln.mid_y, line_ids=[ln.id],
        )
        for ln in all_candidate_lines
        if short_min <= ln.length < min_face and ln.id not in used_face_ids
    ]
    short_faces = short_faces + extra_pier
    pier_pairs = []
    for i in range(len(short_faces)):
        for j in range(i + 1, len(short_faces)):
            a, b = short_faces[i], short_faces[j]
            da = abs(a.angle_deg - b.angle_deg); da = min(da, 180 - da)
            if da > ang_tol_deg: continue
            t = _perp_dist(a, b)
            if not (tmin <= t <= tmax): continue
            ov = _overlap(a, b)
            # Only defer to Path B-1 when BOTH faces already qualified for Path B-1
            # (>= min_face). Otherwise piers in [200 mm, min_face) with ov >= 1.2*t
            # (e.g. 1'0"–1'6" 9" brick piers) fall into a dead zone and vanish.
            both_full_face = (a.length >= min_face and b.length >= min_face)
            if ov < 0.5 * t or (both_full_face and ov >= overlap_factor * t):
                continue
            pier_pairs.append((min(a.length, b.length), a, b, t, ov))
    for clear, a, b, t, ov in sorted(pier_pairs, key=lambda p: -p[0]):
        if a.id in used_face_ids or b.id in used_face_ids: continue
        used_face_ids.add(a.id); used_face_ids.add(b.id)
        ang = _circular_mean_180(a.angle_deg, b.angle_deg)
        pts = [(a.x1, a.y1), (a.x2, a.y2), (b.x1, b.y1), (b.x2, b.y2)]
        cx = sum(p[0] for p in pts) / 4; cy = sum(p[1] for p in pts) / 4
        ax = _axis_endpoints(pts, ang)
        walls.append(WallPrimitive(
            id=len(walls), length_native=clear, thickness_native=t,
            angle_deg=ang, mid_x=cx, mid_y=cy,
            line_ids=sorted(set(a.line_ids + b.line_ids)),
            kind="short-pier",
            outer_face_native=max(a.length, b.length),
            inner_face_native=min(a.length, b.length),
            centreline_native=ov, n_segments=1, thickness_source="geometry",
            ax1=ax[0], ay1=ax[1], ax2=ax[2], ay2=ax[3]))

    # ── Path B-2: single-line walls (unpaired REAL faces, chained into features) ──
    # Do not feed decomposed polyline edges into single-line mode so unpaired
    # room outlines / step returns never turn into 0-pair ghost walls.
    singles = [
        ln for ln in face_pool
        if ln.id not in used_face_ids
        and all(lid not in seg_to_poly for lid in ln.line_ids)
    ]
    by_id = {ln.id: ln for ln in singles}
    parent = {ln.id: ln.id for ln in singles}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]; x = parent[x]
        return x

    ids = list(by_id)
    for x in range(len(ids)):
        for y in range(x+1, len(ids)):
            if _seg_gap(by_id[ids[x]], by_id[ids[y]]) * unit_to_mm <= chain_gap_mm:
                parent[find(ids[x])] = find(ids[y])

    comps = defaultdict(list)
    for i in ids:
        comps[find(i)].append(i)

    thk_native = default_thk_mm / unit_to_mm
    for members in comps.values():
        total = sum(by_id[i].length for i in members)
        if total * unit_to_mm < min_wall_mm:   # drop jambs / jogs
            continue
        # headline geometry: longest member sets orientation / position
        lead = max(members, key=lambda i: by_id[i].length)
        ln = by_id[lead]
        pts = [(by_id[i].x1, by_id[i].y1) for i in members] + \
              [(by_id[i].x2, by_id[i].y2) for i in members]
        ax = _axis_endpoints(pts, ln.angle_deg)
        walls.append(WallPrimitive(
            id=len(walls), length_native=total, thickness_native=thk_native,
            angle_deg=ln.angle_deg, mid_x=ln.mid_x, mid_y=ln.mid_y,
            line_ids=sorted({lid for mid in members for lid in by_id[mid].line_ids}), kind="single-line",
            outer_face_native=total, inner_face_native=total,
            centreline_native=total,
            n_segments=sum(len(by_id[i].line_ids) for i in members),
            thickness_source="default",
            ax1=ax[0], ay1=ax[1], ax2=ax[2], ay2=ax[3]))

    # ── Fix 2 & Fix 3: compact closed/open polyline boxes (additive path) ───
    if polylines:
        walls.extend(compact_closed_walls)
        for ow in compact_open_walls:
            if any(math.hypot((w.mid_x - ow.mid_x) * unit_to_mm,
                              (w.mid_y - ow.mid_y) * unit_to_mm) <= 50.0 for w in walls):
                continue
            walls.append(ow)

    walls = _shared_face_dedup(walls, unit_to_mm=unit_to_mm,
                               parallel_tol_deg=ang_tol_deg,
                               thickness_tol_mm=THICKNESS_TOL_MM,
                               dedup_same_side=dedup_same_side)

    # Translate synthetic polyline edge IDs back into poly_ids + real line_ids,
    # keeping only structural thicknesses (100–300 mm) for pure polyline pairs.
    final_walls: list[WallPrimitive] = []
    for w in walls:
        if (w.thickness_native or 0.0) * unit_to_mm <= 0.0:
            continue
        if seg_to_poly and any(lid in seg_to_poly for lid in (w.line_ids or [])):
            pids = sorted({seg_to_poly[lid] for lid in w.line_ids if lid in seg_to_poly})
            real_lids = [lid for lid in w.line_ids if lid not in seg_to_poly]
            thk_mm = w.thickness_native * unit_to_mm
            if not real_lids and not (STRUCTURAL_THICKNESS_MIN_MM <= thk_mm <= STRUCTURAL_THICKNESS_MAX_MM):
                continue
            w.poly_ids = sorted(set((w.poly_ids or []) + pids))
            w.line_ids = real_lids
            if w.poly_ids and w.kind in ("double-line", "short-pier"):
                w.kind = "polyline-double-line"
        final_walls.append(w)

    walls = sorted(final_walls, key=lambda p: -p.length_native)
    if return_opening_gaps:
        return walls, opening_gaps
    return walls


# ── Wall reporting: one record per run (no grouping) ─────────────────────────

def build_wall_records(primitives, profile: dict, unit_to_mm: float) -> list[dict]:
    """
    Convert detected wall runs into per-wall report records. Geometry is
    authoritative for length (no LLM cross-check); material is classified by
    matching thickness against the Material Profile.
    """
    records = []
    engine = ClassificationEngine(profile)
    for idx, p in enumerate(primitives):
        thickness_mm = round(p.thickness_native * unit_to_mm, 1)
        length_mm = round(p.length_native * unit_to_mm, 1)
        # Preserve existing thickness-first material behavior while routing
        # through the centralized classifier contract.
        by_thickness = match_thickness(thickness_mm, profile)
        cls = engine.classify(
            measured_thickness_mm=thickness_mm,
            effective_hatch_angle=None,
            hatch_pattern=None,
            positional_context=None,
            thickness_source=p.thickness_source if p.thickness_source in ("geometry", "default") else "geometry",
        )
        material = by_thickness or cls.material_name
        if by_thickness:
            confidence = "profile_unique"
            classification_source = "profile"
            candidates = []
        else:
            confidence = cls.confidence
            classification_source = "thickness_only"
            candidates = cls.candidates
        poly_ids = list(getattr(p, "poly_ids", None) or [])
        real_line_ids = [] if p.kind in ("closed-polyline", "open-polyline") and poly_ids else list(p.line_ids or [])
        source_entities = [f"line:{lid}" for lid in real_line_ids] + [f"poly:{pid}" for pid in poly_ids]
        records.append({
            "run_id": idx,
            "material": material or f"{round(thickness_mm/25.4)}\" wall (material not classified)",
            "thickness_mm": thickness_mm,
            "thickness_source": p.thickness_source,
            "classification_source": classification_source,
            "classification_confidence": confidence,
            "material_candidates": candidates,
            "kind": p.kind,
            "length_definition": "outer-face",
            "outer_face_mm": round(p.outer_face_native * unit_to_mm, 1),
            "inner_face_mm": round(p.inner_face_native * unit_to_mm, 1),
            "centreline_mm": round(p.centreline_native * unit_to_mm, 1),
            "length_mm": length_mm,                       # headline = outer face
            "gross_length_mm": length_mm,                 # before column subtraction
            "net_length_mm": length_mm,                   # after subtraction (Change 6)
            "column_deduction_mm": 0.0,
            "length_ft_in": mm_to_ftin(length_mm),
            "total_length_mm": length_mm,                 # one run per record
            "total_length_m": round(length_mm / 1000, 3),
            "segment_count": p.n_segments,
            "angle_deg": round(p.angle_deg, 2),
            "line_ids": p.line_ids,
            "poly_ids": poly_ids,
            "source_entity_id": source_entities,
            "mid_x_mm": round(p.mid_x * unit_to_mm, 1),
            "mid_y_mm": round(p.mid_y * unit_to_mm, 1),
            # run axis endpoints (mm) for column subtraction + opening de-dup
            "x1_mm": round(p.ax1 * unit_to_mm, 1),
            "y1_mm": round(p.ay1 * unit_to_mm, 1),
            "x2_mm": round(p.ax2 * unit_to_mm, 1),
            "y2_mm": round(p.ay2 * unit_to_mm, 1),
            "segments": [],
        })
    return records


def group_walls_by_material(records, legend_map=None) -> list:
    """
    Fix 5 — group individual wall runs by material into one entry each:
        {material, thickness_mm, classification_source, run_count,
         total_length_mm, total_length_m, runs:[...]}.
    classification_source becomes "legend" when the material name was learned
    from the drawing's legend; otherwise it keeps the run's own source.
    Output is sorted by descending total length for deterministic ordering.
    """
    legend_labels = set()
    if legend_map:
        legend_labels = {v.get("label") for v in legend_map.values()}

    groups: dict = {}
    for r in records:
        mat = r.get("material", "Unclassified")
        g = groups.get(mat)
        if g is None:
            src = r.get("classification_source", "thickness_only")
            if mat in legend_labels:
                src = "legend"
            g = {
                "material": mat,
                "thickness_mm": r.get("thickness_mm"),
                "classification_source": src,
                "run_count": 0,
                "gross_length_mm": 0.0,
                "net_length_mm": 0.0,
                "column_deduction_mm": 0.0,
                "total_length_mm": 0.0,
                "total_length_m": 0.0,
                "runs": [],
            }
            groups[mat] = g
        g["run_count"] += 1
        _gross = r.get("gross_length_mm") or r.get("length_mm") or r.get("total_length_mm") or 0
        _net = r.get("net_length_mm")
        if _net is None:
            _net = r.get("length_mm") or r.get("total_length_mm") or 0
        g["gross_length_mm"] += _gross
        g["net_length_mm"] += _net
        g["column_deduction_mm"] += r.get("column_deduction_mm", 0.0)
        g["runs"].append(r)

    out = list(groups.values())
    for g in out:
        _finalize_group(g)
    out.sort(key=lambda g: (-g["gross_length_mm"], g["material"]))
    return out


def _finalize_group(g) -> None:
    """Round group totals; net is the headline (drives volume); add ft-in."""
    g["gross_length_mm"] = round(g["gross_length_mm"], 1)
    g["net_length_mm"] = round(g["net_length_mm"], 1)
    g["column_deduction_mm"] = round(g["column_deduction_mm"], 1)
    # net length is the headline quantity used downstream (volume)
    g["total_length_mm"] = g["net_length_mm"]
    g["total_length_m"] = round(g["net_length_mm"] / 1000, 3)
    g["gross_length_ft_in"] = mm_to_ftin(g["gross_length_mm"])
    g["net_length_ft_in"] = mm_to_ftin(g["net_length_mm"])
    g["column_deduction_ft_in"] = mm_to_ftin(g["column_deduction_mm"])
    g["run_count"] = len(g["runs"])
    g["segment_count"] = g["run_count"]   # volume calculator reads segment_count


def _recompute_group_totals(g) -> None:
    g["run_count"] = len(g["runs"])
    g["total_length_mm"] = round(sum(r.get("total_length_mm", r.get("length_mm", 0) or 0)
                                     for r in g["runs"]), 1)
    g["total_length_m"] = round(g["total_length_mm"] / 1000, 3)
    g["segment_count"] = g["run_count"]


def split_compound_wall_advisory(wall_groups, legend_map=None) -> list:
    """
    Task 3 — ADVISORY Brick/Compound split, no LLM.

    Brickwall and Compound Wall share a thickness (≈228.6 mm), so thickness alone
    cannot separate them. This applies the §4.3 positional heuristic: the most
    peripheral run (farthest from the centroid of the group's runs — i.e. on the
    drawing's outer boundary) is tagged Compound Wall. It is purely advisory and:

      * runs ONLY when the legend actually contains a Compound-Wall material
        (real evidence — never fabricates a material the drawing doesn't define),
      * moves exactly ONE run, never changing the measured totals,
      * flags the result classification_source = "thickness+position(advisory)".

    Returns the (possibly) re-split, re-sorted group list. Non-destructive and
    deterministic; a no-op when there is no evidence or too few runs.
    """
    if not legend_map:
        return wall_groups

    compound_label = next(
        (v.get("label") for v in legend_map.values()
         if v.get("role") == "wall" and "compound" in (v.get("label") or "").lower()),
        None)
    if not compound_label:
        return wall_groups

    # Already split (a Compound group exists) → nothing to do.
    if any(g.get("material") == compound_label for g in wall_groups):
        return wall_groups

    # Source = largest group whose runs carry positions and that has ≥3 runs.
    source = next((g for g in sorted(wall_groups, key=lambda g: -g.get("total_length_mm", 0))
                   if g.get("run_count", 0) >= 3
                   and all("mid_x_mm" in r for r in g["runs"])), None)
    if source is None:
        return wall_groups

    cx = sum(r["mid_x_mm"] for r in source["runs"]) / len(source["runs"])
    cy = sum(r["mid_y_mm"] for r in source["runs"]) / len(source["runs"])

    def dist2(r):
        return (r["mid_x_mm"] - cx) ** 2 + (r["mid_y_mm"] - cy) ** 2

    # Most peripheral run; tie-break to the longer run for determinism.
    peripheral = max(source["runs"], key=lambda r: (dist2(r), r.get("total_length_mm", 0)))

    source["runs"] = [r for r in source["runs"] if r is not peripheral]
    _recompute_group_totals(source)

    pr = dict(peripheral)
    pr["material"] = compound_label
    pr["classification_source"] = "thickness+position(advisory)"
    compound_group = {
        "material": compound_label,
        "thickness_mm": peripheral.get("thickness_mm"),
        "classification_source": "thickness+position(advisory)",
        "advisory": True,
        "run_count": 0,
        "total_length_mm": 0.0,
        "total_length_m": 0.0,
        "runs": [pr],
    }
    _recompute_group_totals(compound_group)

    out = wall_groups + [compound_group]
    out.sort(key=lambda g: (-g["total_length_mm"], g["material"]))
    return out

# ── Opening clustering ────────────────────────────────────────────────────────

def extract_opening_clusters(
    lines,                 # DXFLine list filtered to opening layers
    cluster_tol_mm: float = 762,   # 30 inches in mm
    unit_to_mm: float = 25.4,
) -> list[OpeningCluster]:
    tol = cluster_tol_mm / unit_to_mm
    clusters = []
    for ln in lines:
        placed = False
        for cl in clusters:
            if abs(cl['cx'] - ln.mid_x) < tol and abs(cl['cy'] - ln.mid_y) < tol:
                cl['items'].append(ln)
                cl['cx'] = sum(i.mid_x for i in cl['items']) / len(cl['items'])
                cl['cy'] = sum(i.mid_y for i in cl['items']) / len(cl['items'])
                placed = True; break
        if not placed:
            clusters.append({'cx': ln.mid_x, 'cy': ln.mid_y, 'items': [ln]})

    result = []
    for cid, cl in enumerate(clusters):
        max_len = max(i.length for i in cl['items'])
        if max_len < 10 / unit_to_mm: continue  # skip < 10mm scraps
        result.append(OpeningCluster(
            id=cid, width_native=max_len,
            n_lines=len(cl['items']),
            mid_x=cl['cx'], mid_y=cl['cy'],
            line_ids=[i.id for i in cl['items']]))

    return sorted(result, key=lambda c: -c.width_native)
