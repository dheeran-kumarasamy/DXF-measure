"""
Column extractor — RECURSIVE instance walk over the block tree.






























































































    assert steep_965.material_name == "RC Column"    assert steep_90.material_name == "RC Column"    assert flat.material_name == "Compound Wall"    )        thickness_source="geometry",        positional_context={"preferred_role": "column"},        hatch_pattern="ANSI31",        effective_hatch_angle=96.5,        measured_thickness_mm=229.0,    steep_965 = engine.classify(    )        thickness_source="geometry",        positional_context={"preferred_role": "column"},        hatch_pattern="ANSI31",        effective_hatch_angle=90.0,        measured_thickness_mm=229.0,    steep_90 = engine.classify(    )        thickness_source="geometry",        positional_context={"preferred_role": "wall"},        hatch_pattern="ANSI31",        effective_hatch_angle=0.0,        measured_thickness_mm=229.0,    flat = engine.classify(    engine = ClassificationEngine(DEFAULT_PROFILE)def test_ansi31_dual_use_angles():    assert result.material_name is None    assert result.confidence == "unclassified"    )        thickness_source="geometry",        positional_context=None,        hatch_pattern=None,        effective_hatch_angle=None,        measured_thickness_mm=245.0,    result = engine.classify(    engine = ClassificationEngine(None)def test_confidence_unclassified():    assert result.material_name is not None    assert result.confidence == "thickness_only"    )        thickness_source="default",        positional_context=None,        hatch_pattern=None,        effective_hatch_angle=None,        measured_thickness_mm=245.0,    result = engine.classify(    engine = ClassificationEngine(DEFAULT_PROFILE)def test_confidence_thickness_only():    assert set(result.candidates) == {"W1", "W2"}    assert result.confidence == "profile_ambiguous"    )        thickness_source="geometry",        positional_context=None,        hatch_pattern="X",        effective_hatch_angle=0.0,        measured_thickness_mm=200.0,    result = engine.classify(    engine = ClassificationEngine(profile)    }        ]            {"name": "W2", "pattern": "X", "angle": 0, "thickness_mm": 200, "role": "wall"},            {"name": "W1", "pattern": "X", "angle": 0, "thickness_mm": 200, "role": "wall"},        "materials": [    profile = {def test_confidence_profile_ambiguous():    assert result.material_name == "Brickwall"    assert result.confidence == "profile_unique"    )        thickness_source="geometry",        positional_context=None,        hatch_pattern="ANSI32",        effective_hatch_angle=0.0,        measured_thickness_mm=229.0,    result = engine.classify(    engine = ClassificationEngine(DEFAULT_PROFILE)def test_confidence_profile_unique():from material_profile import DEFAULT_PROFILEfrom classification_engine import ClassificationEnginesys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
Column hatches live inside named block definitions and are placed in model space
by INSERTs. Crucially, columns are frequently collected inside a *grid container*
block that is itself inserted once into model space; each nested INSERT points to
a column block whose interior HATCH defines the column, and the container may also
hold its own HATCH+LWPOLYLINE column pairs directly. So we cannot treat each
top-level INSERT as a single column — we must DESCEND into nested INSERTs and emit
one column per HATCH leaf, composing the INSERT transforms as we go:

    T = parent_transform ∘ (translate(insert_pt) ∘ rotate(50) ∘ scale(41,42))
    world_point = T · (hatch_centroid − base_point)

Rules:
  * Recurse to arbitrary depth; emit a column for EVERY column-bearing HATCH leaf,
    whether nested in a column block or sitting directly in a container.
  * A block with nested INSERTs is a container, not a column — count only HATCH
    leaves, never the container's own bbox.
  * Classify by hatch pattern + WORLD angle, never by block name (names are hashed
    ODA ids): ANSI31 & angle > 45° → RC Column; ANSI31 & ≈0° → Compound Wall (wall
    path, not a column); ANSI37 → MS Column.
  * Skip hatch-less leaves (grid bubbles/tags are LWPOLYLINE/LINE with no HATCH).
  * Only count PLACED instances — orphan block definitions never reached from a
    model-space INSERT contribute 0 (we walk from model space, never enumerate the
    BLOCKS section for counts).
  * De-duplicate by resolved world centroid so a column reached by two paths counts
    once.

All dimensions are converted to mm using the drawing's unit_to_mm factor.
"""
from __future__ import annotations
import math
from dataclasses import dataclass
from classification_engine import ClassificationEngine
from material_profile import DEFAULT_PROFILE

HATCH_ANGLE_TOL_DEG = 5.0
MAX_DEPTH = 12                 # nested containers may go several levels deep
_DEDUP_MM = 10.0               # round world centroid to ~10 mm for de-dup
GEOM_DEDUP_MM = 50.0
_CLASSIFIER = ClassificationEngine(DEFAULT_PROFILE)


@dataclass
class CollectedEntity:
    raw: object
    effective_transform: tuple[float, float, float, float, float, float]
    source_entity_id: str


def _angle_near(angle: float, target: float, tol: float = HATCH_ANGLE_TOL_DEG) -> bool:
    """True if angle ≈ target modulo 180° within tol degrees."""
    return abs(((angle - target + 90) % 180) - 90) <= tol


def classify_column(pattern: str, world_angle: float,
                    angle_tol: float = HATCH_ANGLE_TOL_DEG) -> str | None:
    """
    Classify a hatch as an RC/MS column from its pattern and WORLD angle.

      ANSI31 @ steep fill (45°–135°, incl. 96.5°) → RC Column
      ANSI31 @ flat fill  (≈0°/180°)              → Compound Wall (wall path, not a column)
      ANSI37                                       → MS Column

    The RC test is the widened "steep region" rule (any ANSI31 fill steeper than
    45° is a reinforced-concrete column), not a tight band around 90° — a slightly
    rotated insert (e.g. world angle 96.5°) must still resolve to RC.
    """
    p = (pattern or "").upper()
    cls = _CLASSIFIER.classify(
        measured_thickness_mm=229.0,
        effective_hatch_angle=world_angle,
        hatch_pattern=p,
        positional_context={"preferred_role": "column"},
        thickness_source="geometry",
    )
    if cls.material_name == "RC Column":
        return "RC Column"
    if cls.material_name == "MS Column":
        return "MS Column"

    # Preserve legacy deterministic fallback for non-profile patterns.
    if p == "ANSI31":
        a = world_angle % 180.0
        if 45.0 < a < 135.0:
            return "RC Column"
        return None
    if p == "ANSI37":
        return "MS Column"
    return None


def build_column_candidates(blocks: dict) -> dict:
    """
    {block_name -> candidate} for blocks whose FIRST entity is an ANSI31/ANSI37
    column HATCH. Retained for callers that want a quick per-block summary; the
    authoritative count comes from resolve_columns (which also descends nested
    containers). The RC/MS decision is deferred because it depends on rotation.
    """
    candidates: dict = {}
    for name, hatches in (blocks or {}).items():
        for h in hatches or []:
            pat = (getattr(h, "pattern", "") or "").upper()
            if pat not in ("ANSI31", "ANSI37"):
                continue
            tn = getattr(h, "thickness_native", None)
            ln = getattr(h, "length_native", None)
            if tn is None or ln is None:
                continue
            candidates[name] = {
                "pattern": pat,
                "block_angle": float(getattr(h, "angle", 0.0) or 0.0),
                "cx": float(getattr(h, "cx", 0.0) or 0.0),
                "cy": float(getattr(h, "cy", 0.0) or 0.0),
                "xext": float(getattr(h, "width", 0.0) or 0.0) or tn,
                "yext": float(getattr(h, "height", 0.0) or 0.0) or ln,
            }
            break
    return candidates


# ── affine transforms (2×3): world = (a·x + c·y + e, b·x + d·y + f) ───────────

_IDENTITY = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)


def _insert_affine(ins, base):
    """Local transform of one INSERT: translate(ip) ∘ rotate(rot) ∘ scale(sx,sy),
    about the inserted block's base point."""
    rot = math.radians(float(getattr(ins, "rotation", 0.0) or 0.0))
    cos, sin = math.cos(rot), math.sin(rot)
    sx = float(getattr(ins, "scale_x", 1.0) or 1.0)
    sy = float(getattr(ins, "scale_y", 1.0) or 1.0)
    bx, by = base
    a, b = cos * sx, sin * sx
    c, d = -sin * sy, cos * sy
    e = float(ins.x) - (a * bx + c * by)
    f = float(ins.y) - (b * bx + d * by)
    return (a, b, c, d, e, f)


def _compose(P, L):
    """Compose two affines: result(p) = P(L(p))."""
    ap, bp, cp, dp, ep, fp = P
    al, bl, cl, dl, el, fl = L
    return (
        ap * al + cp * bl,
        bp * al + dp * bl,
        ap * cl + cp * dl,
        bp * cl + dp * dl,
        ap * el + cp * fl + ep,
        bp * el + dp * fl + fp,
    )


def _apply(T, x, y):
    a, b, c, d, e, f = T
    return (a * x + c * y + e, b * x + d * y + f)


def effective_hatch_angle(hatch, transform) -> float:
    """
    Rotate the stored hatch angle by the accumulated INSERT rotation so
    classification sees rendered world orientation.
    """
    stored_angle_rad = math.radians(float(getattr(hatch, "angle", 0.0) or 0.0))
    rotation = math.atan2(transform[1], transform[0])
    effective_rad = stored_angle_rad + rotation
    return math.degrees(effective_rad) % 360.0


def collect_entities(dxf, entities, transformation=_IDENTITY, block_name: str | None = None):
    """
    Recursively collect HATCH/LWPOLYLINE/LINE/ARC entities with accumulated
    INSERT transforms.

    The parser stores block internals as pre-parsed lists. This collector keeps
    behavior deterministic while exposing transform-aware leaves for downstream
    classifiers.
    """
    results: list[CollectedEntity] = []
    blocks = getattr(dxf, "blocks", {}) or {}
    block_inserts = getattr(dxf, "block_inserts", {}) or {}
    base_map = getattr(dxf, "block_base", {}) or {}
    block_arcs = getattr(dxf, "block_arcs", {}) or {}

    for idx, entity in enumerate(entities or []):
        # INSERT-like entities from parser have block_name attribute.
        if getattr(entity, "block_name", None):
            name = getattr(entity, "block_name", None)
            if not name:
                continue
            combined = _compose(transformation, _insert_affine(entity, base_map.get(name, (0.0, 0.0))))

            # HATCH leaves in this block
            for h_idx, hatch in enumerate(blocks.get(name, []) or []):
                results.append(CollectedEntity(
                    raw=hatch,
                    effective_transform=combined,
                    source_entity_id=f"block:{name}:hatch:{h_idx}",
                ))

            # Nested INSERTs in this block
            nested = block_inserts.get(name, []) or []
            results.extend(collect_entities(dxf, nested, combined, block_name=name))

            # ARC leaves in this block (used by opening extraction/reconciliation)
            for a_idx, _radius in enumerate(block_arcs.get(name, []) or []):
                results.append(CollectedEntity(
                    raw={"dxftype": "ARC", "radius": _radius, "block_name": name},
                    effective_transform=combined,
                    source_entity_id=f"block:{name}:arc:{a_idx}",
                ))
            continue

        # Non-INSERT entities in model-space collections.
        dtype = None
        if hasattr(entity, "pattern"):
            dtype = "HATCH"
        elif hasattr(entity, "vertices"):
            dtype = "LWPOLYLINE"
        elif hasattr(entity, "x1") and hasattr(entity, "x2"):
            dtype = "LINE"
        elif hasattr(entity, "radius"):
            dtype = "ARC"

        if dtype in ("HATCH", "LWPOLYLINE", "LINE", "ARC"):
            if hasattr(entity, "id"):
                sid = f"{dtype}:{getattr(entity, 'id')}"
            else:
                b = block_name or "model"
                sid = f"{dtype}:{b}:{idx}"
            results.append(CollectedEntity(
                raw=entity,
                effective_transform=transformation,
                source_entity_id=sid,
            ))

    return results


# Bug-3 fix: column cross-section helpers.
#
# The legacy bbox code clipped the column width/height at the first intersecting
# perpendicular line because it fell back to the hatch's *single* dominant
# segment (``thickness_native``).  For an asymmetric column (e.g. 680 × 230 mm)
# that path reports 680 × 100 mm.  We now compute the bbox by tracing the
# complete closed loop on the structural / column layer and taking the true
# X- / Y- extents.

def _loop_extents_native(vertices):
    """
    Return (width_native, height_native) for a closed loop of 2D vertices.

    The full closed loop is traced (every vertex contributes); we do not stop at
    the first perpendicular intersection.  This recovers the true cross-section
    of asymmetric column polylines / hatch boundaries.
    """
    if not vertices:
        return 0.0, 0.0
    xs = [float(v[0]) for v in vertices]
    ys = [float(v[1]) for v in vertices]
    return (max(xs) - min(xs)), (max(ys) - min(ys))


def _hatch_full_loop_extents_native(hatch):
    """
    Compute (width_native, height_native) for a HATCH by tracing all boundary
    vertices on the column layer.  Falls back to the parser's
    ``width`` / ``height`` only when the boundary list is empty, never to
    ``thickness_native`` / ``length_native`` (those describe a *single* edge
    and are what produced the 100 mm clipping).
    """
    verts = list(getattr(hatch, "verts", []) or [])
    w_native, h_native = _loop_extents_native(verts)
    if w_native > 0.0 or h_native > 0.0:
        return w_native, h_native

    # Parser-reported bbox is the next-best source (already covers full loop).
    w_native = float(getattr(hatch, "width", 0.0) or 0.0)
    h_native = float(getattr(hatch, "height", 0.0) or 0.0)
    if w_native > 0.0 or h_native > 0.0:
        return w_native, h_native

    # Last-resort: single-edge dimensions.  This path is preserved only so
    # legacy fixtures (no boundary vertices, no bbox) keep working — it is the
    # *only* time we accept the dominant-segment values.
    w_native = float(getattr(hatch, "thickness_native", 0.0) or 0.0)
    h_native = float(getattr(hatch, "length_native", 0.0) or 0.0)
    return w_native, h_native


def resolve_columns(dxf) -> list:
    """
    Recursive walk from every model-space INSERT, descending nested INSERTs and
    emitting one column dict per column-bearing HATCH leaf. Returns a flat list of
    {type, block_name, pattern, angle_deg, x_mm, y_mm, rot_deg, width_mm, height_mm},
    de-duplicated by resolved world centroid. Never enumerates the BLOCKS section,
    so orphan (unplaced) definitions contribute nothing.
    """
    blocks = getattr(dxf, "blocks", {}) or {}
    block_inserts = getattr(dxf, "block_inserts", {}) or {}
    block_polylines = getattr(dxf, "block_polylines", {}) or {}
    block_lines = getattr(dxf, "block_lines", {}) or {}
    base_map = getattr(dxf, "block_base", {}) or {}
    scale = getattr(dxf, "unit_to_mm", 25.4)

    leaves: list = []

    def _block_diagonal_hatch_info(bname, rot_deg) -> tuple[bool, float]:
        """Inspect nested blocks/lines inside a column block for diagonal line hatching."""
        diag_angles = []
        stack = [(bname, rot_deg)]
        seen_b = set()
        while stack:
            cur_name, cur_rot = stack.pop()
            if cur_name in seen_b:
                continue
            seen_b.add(cur_name)
            for ln in block_lines.get(cur_name, []) or []:
                ang = (getattr(ln, "angle_deg", 0.0) + cur_rot) % 180.0
                if 20.0 <= ang <= 160.0 and not (_angle_near(ang, 0.0) or _angle_near(ang, 90.0)):
                    diag_angles.append(ang)
            for nins in block_inserts.get(cur_name, []) or []:
                nb = getattr(nins, "block_name", None)
                if nb:
                    nrot = cur_rot + float(getattr(nins, "rotation", 0.0) or 0.0)
                    stack.append((nb, nrot))
        if diag_angles:
            return True, round(diag_angles[0], 1)
        return False, round(rot_deg % 180.0, 1)

    def _try_polyline_column_leaf(name, ins, T, rot_world, sx_c, sy_c) -> bool:
        """
        Fallback for R12 architectural column blocks (e.g. layer 'MS_COLUMN' with
        closed 'MS-COLUMN' POLYLINE outlines and nested *X* LINE-hatch blocks).
        Triggered only when HATCH-based walk found no leaves under this block.
        """
        polys = [
            p for p in (block_polylines.get(name, []) or [])
            if getattr(p, "is_closed", False) and len(getattr(p, "vertices", []) or []) >= 3
        ]
        if not polys:
            return False
        ins_layer = (getattr(ins, "layer", "") or "").lower()
        has_col_layer = "column" in ins_layer or any(
            "column" in (getattr(p, "layer", "") or "").lower() for p in polys
        )
        if not has_col_layer:
            return False

        best_poly = None
        best_area = -1.0
        for p in polys:
            verts = p.vertices
            w_nat, h_nat = _loop_extents_native(verts)
            w_mm = w_nat * sx_c * scale
            h_mm = h_nat * sy_c * scale
            if max(w_mm, h_mm) > MAX_COLUMN_MM or min(w_mm, h_mm) < MIN_COLUMN_MM:
                continue
            area = w_mm * h_mm
            if area > best_area:
                best_area = area
                best_poly = (verts, w_mm, h_mm)
        if best_poly is None:
            return False

        verts, w_mm, h_mm = best_poly
        xs = [v[0] for v in verts]
        ys = [v[1] for v in verts]
        cx_local = (min(xs) + max(xs)) / 2.0
        cy_local = (min(ys) + max(ys)) / 2.0
        wx, wy = _apply(T, cx_local, cy_local)
        has_diag, w_ang = _block_diagonal_hatch_info(name, rot_world)
        leaves.append({
            "type": "RC Column",
            "block_name": name,
            "pattern": "ANSI31" if has_diag else None,
            "angle_deg": w_ang,
            "x_mm": round(wx * scale, 1),
            "y_mm": round(wy * scale, 1),
            "rot_deg": round(rot_world, 2),
            "width_mm": round(w_mm, 1),
            "height_mm": round(h_mm, 1),
        })
        return True

    def walk(ins, parent_T, depth):
        if depth > MAX_DEPTH:
            return
        name = getattr(ins, "block_name", None)
        if name is None:
            return
        T = _compose(parent_T, _insert_affine(ins, base_map.get(name, (0.0, 0.0))))
        # cumulative world rotation / scale from the affine (handles nesting)
        rot_world = math.degrees(math.atan2(T[1], T[0]))
        sx_c = math.hypot(T[0], T[1])
        sy_c = math.hypot(T[2], T[3])
        before_count = len(leaves)

        # 1. column HATCH leaves drawn directly in this block
        for h in blocks.get(name, []) or []:
            pat = (getattr(h, "pattern", "") or "").upper()
            if pat not in ("ANSI31", "ANSI37"):
                continue
            if getattr(h, "thickness_native", None) is None:
                continue
            world_angle = effective_hatch_angle(h, T) % 180.0
            ctype = classify_column(pat, world_angle)
            if ctype is None:
                continue
            wx, wy = _apply(T, getattr(h, "cx", 0.0) or 0.0, getattr(h, "cy", 0.0) or 0.0)
            # Bug-3 fix: trace the entire closed loop (all boundary vertices)
            # to recover the *true* cross-section — the previous fallback to
            # ``thickness_native`` / ``length_native`` clipped one axis at the
            # first intersecting perpendicular edge (e.g. 680 × 230 → 680 × 100).
            xext, yext = _hatch_full_loop_extents_native(h)
            leaves.append({
                "type": ctype,
                "block_name": name,
                "pattern": pat,
                "angle_deg": round(world_angle, 1),
                "x_mm": round(wx * scale, 1),
                "y_mm": round(wy * scale, 1),
                "rot_deg": round(rot_world, 2),
                "width_mm": round(xext * sx_c * scale, 1),
                "height_mm": round(yext * sy_c * scale, 1),
            })

        # 2. recurse into nested INSERTs (containers)
        for nested in block_inserts.get(name, []) or []:
            walk(nested, T, depth + 1)

        # 3. fallback: block-defined polyline columns on column layers (e.g. R12 MS_COLUMN)
        if len(leaves) == before_count:
            _try_polyline_column_leaf(name, ins, T, rot_world, sx_c, sy_c)

    for ins in getattr(dxf, "inserts", []) or []:
        walk(ins, _IDENTITY, 0)

    # de-duplicate by resolved world centroid (+ type)
    seen, out = set(), []
    for L in leaves:
        key = (L["type"], round(L["x_mm"] / _DEDUP_MM), round(L["y_mm"] / _DEDUP_MM))
        if key in seen:
            continue
        seen.add(key)
        out.append(L)
    return out





# ── Fix 1: bare polyline/solid column detection (additive path) ───────────────

MIN_COLUMN_MM = 100.0      # minimum column dimension (mm)
MAX_COLUMN_MM = 1200.0     # maximum column dimension (mm)
L_PAIR_OVERLAP_RATIO = 0.3  # minimum overlap/area to merge an L-pair


def _polyline_bbox(vertices: list) -> dict | None:
    """
    Compute bounding box of a polyline.
    Returns {x_min, x_max, y_min, y_max, cx, cy, width, height} or None if empty.
    """
    if not vertices:
        return None
    xs = [v[0] for v in vertices]
    ys = [v[1] for v in vertices]
    return {
        "x_min": min(xs),
        "x_max": max(xs),
        "y_min": min(ys),
        "y_max": max(ys),
        "cx": (min(xs) + max(xs)) / 2,
        "cy": (min(ys) + max(ys)) / 2,
        "width": max(xs) - min(xs),
        "height": max(ys) - min(ys),
    }


def _is_column_candidate_polyline(poly, scale: float) -> dict | None:
    """
    Check if a closed polyline is a plausible column footprint.
    
    Returns candidate dict {cx, cy, width, height} (in native units) or None.
    - Must be closed
    - Must have 4-8 vertices (rectangles, possibly with bevels)
    - Bounding box width/height must both be in [MIN_COLUMN_MM, MAX_COLUMN_MM]
    """
    if not poly.is_closed or len(poly.vertices) < 4 or len(poly.vertices) > 8:
        return None
    
    bbox = _polyline_bbox(poly.vertices)
    if bbox is None:
        return None
    
    width_mm = bbox["width"] * scale
    height_mm = bbox["height"] * scale
    
    # Both dimensions must be in plausible column band
    if not (MIN_COLUMN_MM <= width_mm <= MAX_COLUMN_MM):
        return None
    if not (MIN_COLUMN_MM <= height_mm <= MAX_COLUMN_MM):
        return None
    
    return {
        "cx": bbox["cx"],
        "cy": bbox["cy"],
        "width": bbox["width"],
        "height": bbox["height"],
        "width_mm": width_mm,
        "height_mm": height_mm,
    }


def _merge_l_pairs(candidates: list) -> list:
    """
    Detect L-shaped pairs (overlapping/adjacent rectangles) and merge them.
    
    Two rectangles form an L-pair if they share an edge and together form an
    L-shape. The result is a single column with merged bounding box.
    
    Returns the de-duplicated list with L-pairs merged.
    """
    if len(candidates) < 2:
        return candidates
    
    # Simple approach: mark merged pairs and return non-merged + merged results
    merged = set()
    result = []
    
    for i, c1 in enumerate(candidates):
        if i in merged:
            continue
        
        # Look for L-pair partner
        for j in range(i + 1, len(candidates)):
            if j in merged:
                continue
            c2 = candidates[j]
            
            # Check if they overlap or share an edge (L-pair detection)
            # Simple heuristic: if the bounding boxes overlap by >30% of either area
            # and they form an L-shape, merge them.
            x1_min, x1_max = c1["cx"] - c1["width"]/2, c1["cx"] + c1["width"]/2
            y1_min, y1_max = c1["cy"] - c1["height"]/2, c1["cy"] + c1["height"]/2
            x2_min, x2_max = c2["cx"] - c2["width"]/2, c2["cx"] + c2["width"]/2
            y2_min, y2_max = c2["cy"] - c2["height"]/2, c2["cy"] + c2["height"]/2
            
            # Overlap width and height
            x_overlap = max(0, min(x1_max, x2_max) - max(x1_min, x2_min))
            y_overlap = max(0, min(y1_max, y2_max) - max(y1_min, y2_min))
            
            if x_overlap > 1e-6 or y_overlap > 1e-6:
                # They overlap or touch; check if it's an L-pair
                area1 = c1["width"] * c1["height"]
                area2 = c2["width"] * c2["height"]
                overlap_area = x_overlap * y_overlap
                total_area = area1 + area2 - overlap_area
                
                # If overlap is significant relative to union, merge as L-pair
                if total_area > 0 and overlap_area / min(area1, area2) >= L_PAIR_OVERLAP_RATIO:
                    # Merge: take union of bounding boxes
                    scale = c1.get("_scale", 1.0)  # Store scale if available
                    merged_bb = {
                        "cx": (c1["cx"] + c2["cx"]) / 2,
                        "cy": (c1["cy"] + c2["cy"]) / 2,
                        "width": max(x1_max, x2_max) - min(x1_min, x2_min),
                        "height": max(y1_max, y2_max) - min(y1_min, y2_min),
                    }
                    merged_bb["width_mm"] = merged_bb["width"] * scale
                    merged_bb["height_mm"] = merged_bb["height"] * scale
                    result.append(merged_bb)
                    merged.add(i)
                    merged.add(j)
                    break
        else:
            # No L-pair found; add as standalone column
            if i not in merged:
                result.append(c1)
    
    return result


def resolve_bare_polyline_columns(dxf) -> list:
    """
    Detect columns from bare closed polylines on column layers (Fix 1, Path 2).
    
    Returns flat list of {x_mm, y_mm, width_mm, height_mm, pattern: None,
    classification_source: "geometry"} with classification="" when no hatch
    pattern is available.
    """
    scale = getattr(dxf, "unit_to_mm", 25.4)
    polylines = getattr(dxf, "polylines", []) or []
    hatches = getattr(dxf, "hatches", []) or []
    
    # Collect column layer polylines; treat every polyline as an independent column.
    candidates = []
    for poly in polylines:
        layer = poly.layer.lower()
        if "column" not in layer:
            continue

        verts = list(getattr(poly, "vertices", []) or [])
        if len(verts) < 3:
            continue

        # Bug-3 fix: use the *full* closed loop extents so an asymmetric column
        # (e.g. 680 × 230 mm) is not clipped at the first perpendicular edge.
        w_native, h_native = _loop_extents_native(verts)
        w_mm = w_native * scale
        h_mm = h_native * scale

        # Skip degenerate point/line-ish geometry.
        if w_mm < 50.0 and h_mm < 50.0:
            continue
        # Bug-3 fix: validate the *longer* dimension against the column band so
        # narrow columns (e.g. 230 mm thick) are not rejected just because one
        # axis is at the band's minimum.  Both dims must be inside [MIN, MAX],
        # but the lower bound only needs to be satisfied by the longer axis;
        # the shorter axis can be down to MIN_COLUMN_MM.
        if max(w_mm, h_mm) > MAX_COLUMN_MM:
            continue
        if min(w_mm, h_mm) < MIN_COLUMN_MM:
            continue

        xs = [v[0] for v in verts]
        ys = [v[1] for v in verts]
        candidates.append({
            "id": poly.id,
            "cx": (max(xs) + min(xs)) / 2.0,
            "cy": (max(ys) + min(ys)) / 2.0,
            # Preserve raw bbox orientation (x-span, y-span) per entity.
            "width_mm": w_mm,
            "height_mm": h_mm,
            "shape": "L-shaped" if len(verts) > 4 else "rectangular",
        })

    # Add SOLID/solid hatch candidates on column layers (Fix 1)
    # Keep this as a fallback path only when no column polylines are available.
    if not candidates:
        for h in hatches:
            layer = (getattr(h, "layer", "") or "").lower()
            if "column" not in layer:
                continue
            pattern = (getattr(h, "pattern", "") or "").upper()
            if pattern not in ("SOLID", ""):
                continue

            # Bug-3 fix: trace the entire closed loop on the column layer to
            # recover the true cross-section, rather than relying on the
            # single-edge ``thickness_native``/``length_native``.
            w_native, h_native = _hatch_full_loop_extents_native(h)
            if w_native <= 0.0 and h_native <= 0.0:
                continue

            short_mm = min(float(w_native), float(h_native)) * scale
            long_mm = max(float(w_native), float(h_native)) * scale
            if long_mm > MAX_COLUMN_MM:
                continue
            if short_mm < MIN_COLUMN_MM:
                continue

            cx = float(getattr(h, "cx", 0.0) or 0.0)
            cy = float(getattr(h, "cy", 0.0) or 0.0)
            candidates.append({
                "id": None,
                "cx": cx,
                "cy": cy,
                "width_mm": long_mm,
                "height_mm": short_mm,
                "shape": "rectangular",
            })
    
    # Convert to output format: (cx, cy, width_mm, height_mm)
    # These will be de-duplicated against block columns by centroid
    leaves = []
    seen = set()
    for c in candidates:
        k = (round((c["cx"] * scale) / GEOM_DEDUP_MM), round((c["cy"] * scale) / GEOM_DEDUP_MM))
        if k in seen:
            continue
        seen.add(k)
        leaves.append({
            "x_mm": round(c["cx"] * scale, 1),
            "y_mm": round(c["cy"] * scale, 1),
            "width_mm": round(c["width_mm"], 1),
            "height_mm": round(c["height_mm"], 1),
            "pattern": None,  # No hatch pattern available
            "classification_source": "geometry",
            "shape": c.get("shape", "rectangular"),
        })
    
    return leaves


def extract_columns(dxf) -> list:
    """
    Resolve every placed column (recursively) and group by (block, type) into the
    report schema: {type, block_name, pattern, angle_deg, width_mm, height_mm,
    count, instances:[{x_mm, y_mm, rot_deg}]}. Returns [] gracefully when there are
    no columns.
    
    Fix 1: Also detects bare polyline/solid columns on column layers and merges
    results by centroid proximity. Block-based columns take precedence on de-dup.
    """
    scale = getattr(dxf, "unit_to_mm", 25.4)
    groups: dict = {}
    used_centroids: list[tuple[float, float]] = []

    def _is_near_used(x_mm: float, y_mm: float, tol_mm: float = 50.0) -> bool:
        for ux, uy in used_centroids:
            if math.hypot(x_mm - ux, y_mm - uy) <= tol_mm:
                return True
        return False
    
    # Path 1: block-based columns (existing path)
    for L in resolve_columns(dxf):
        key = (L["block_name"], L["type"])
        g = groups.get(key)
        if g is None:
            g = {
                "type": L["type"],
                "block_name": L["block_name"],
                "pattern": L["pattern"],
                "angle_deg": L["angle_deg"],
                "width_mm": L["width_mm"],
                "height_mm": L["height_mm"],
                "count": 0,
                "instances": [],
            }
            groups[key] = g
        g["count"] += 1
        g["instances"].append({"x_mm": L["x_mm"], "y_mm": L["y_mm"], "rot_deg": L["rot_deg"]})
        # Track this centroid for de-dup against polylines
        used_centroids.append((L["x_mm"], L["y_mm"]))
    
    # Path 2: bare polyline columns (Fix 1, additive)
    polyline_cols = resolve_bare_polyline_columns(dxf)
    for poly_col in polyline_cols:
        # De-dup by centroid proximity: skip if too close to an existing block column
        if _is_near_used(poly_col["x_mm"], poly_col["y_mm"], tol_mm=50.0):
            continue  # Block column takes precedence
        key = ("bare_polyline", len(groups), poly_col["x_mm"], poly_col["y_mm"])
        groups[key] = {
            "type": "column (type not classified — no hatch pattern)",
            "block_name": None,
            "pattern": None,
            "angle_deg": 0.0,
            "width_mm": poly_col["width_mm"],
            "height_mm": poly_col["height_mm"],
            "count": 1,
            "instances": [{
                "x_mm": poly_col["x_mm"],
                "y_mm": poly_col["y_mm"],
                "rot_deg": 0.0,
                "embedded": False,
            }],
            "shape": poly_col.get("shape", "rectangular"),
            "classification_source": "geometry",
        }
        used_centroids.append((poly_col["x_mm"], poly_col["y_mm"]))
    
    return list(groups.values())
