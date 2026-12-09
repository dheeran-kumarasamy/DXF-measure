"""
Material Profile: save/load/match.
A profile is built once from a drawing with a legend (base drawing),
then reused across all sheets in the set.
"""
import json, os, math
from pathlib import Path

from ftin import mm_to_ftin

# Hatch → wall shape gate (mirrors wall_extractor's thickness band).
THICK_MIN_MM = 75.0
THICK_MAX_MM = 360.0
HATCH_MIN_ASPECT = 3.0   # long_edge / short_edge required for a linear wall

DEFAULT_PROFILE = {
    "profile_name": "ICON residential set",
    "source": "01__Base_Drawing.dxf",
    "materials": [
        {"name": "Brickwall",     "pattern": "ANSI32", "angle": 0,
         "thickness_mm": 229, "role": "wall"},
        {"name": "RC Wall",       "pattern": "AR-CONC","angle": 120,
         "thickness_mm": 152, "role": "wall"},
        {"name": "Stone Wall",    "pattern": "ANSI33", "angle": 0,
         "thickness_mm": None, "role": "wall"},
        {"name": "RC Column",     "pattern": "ANSI31", "angle": 90,
         "thickness_mm": None, "role": "column"},
        {"name": "Compound Wall", "pattern": "ANSI31", "angle": 0,
         "thickness_mm": 229, "role": "wall"},
        {"name": "MS Column",     "pattern": "ANSI37", "angle": 0,
         "thickness_mm": None, "role": "column"},
    ]
}

def load_profile(profiles_dir: str, name: str = "default") -> dict:
    path = Path(profiles_dir) / f"{name}.json"
    if path.exists():
        return json.loads(path.read_text())
    return DEFAULT_PROFILE

def save_profile(profiles_dir: str, profile: dict, name: str = "default"):
    Path(profiles_dir).mkdir(parents=True, exist_ok=True)
    path = Path(profiles_dir) / f"{name}.json"
    path.write_text(json.dumps(profile, indent=2))

def match_thickness(thickness_mm: float, profile: dict,
                    tolerance_mm: float = 5.0) -> str | None:
    """Return material name if thickness matches a profile wall entry."""
    for m in profile.get("materials", []):
        if m.get("role") != "wall": continue
        t = m.get("thickness_mm")
        if t is not None and abs(thickness_mm - t) <= tolerance_mm:
            return m["name"]
    return None


def _angle_close(a: float, b: float, tol: float = 5.0) -> bool:
    """True if angles a and b match modulo 180° within tol degrees."""
    return abs(((a - b + 90) % 180) - 90) <= tol


def match_profile_candidates(
    pattern: str,
    angle: float | None,
    thickness_mm: float,
    profile: dict,
    tolerance_mm: float = 5.0,
) -> list[dict]:
    """
    Return all profile materials matching pattern/angle/thickness constraints.

    ANSI31 dual-use rule is resolved using effective angle:
      - effective angle > 45° -> column role candidates
      - effective angle <= 45° -> wall role candidates
    """
    p = (pattern or "").upper()
    role_filter = None
    effective_angle = None if angle is None else float(angle) % 180.0
    ansi31_dual_use = False
    if p == "ANSI31" and effective_angle is not None:
        role_filter = "column" if effective_angle > 45.0 else "wall"
        ansi31_dual_use = True

    matches: list[dict] = []
    for m in profile.get("materials", []):
        if (m.get("pattern") or "").upper() != p:
            continue
        if role_filter and m.get("role") != role_filter:
            continue

        ma = m.get("angle")
        if not ansi31_dual_use and ma is not None and effective_angle is not None and not _angle_close(effective_angle, float(ma)):
            continue

        t = m.get("thickness_mm")
        if t is not None and abs(float(thickness_mm) - float(t)) > tolerance_mm:
            continue

        matches.append(m)

    return matches


def match_wall_material(pattern: str, angle: float, thickness_mm: float,
                        profile: dict, tolerance_mm: float = 5.0) -> str | None:
    """
    Match a hatch (pattern + angle + thickness) to a profile wall entry.
    Used to classify hatched walls (e.g. AR-CONC RC Wall) that have no
    parallel-line representation.
    """
    for m in match_profile_candidates(pattern, angle, thickness_mm, profile, tolerance_mm=tolerance_mm):
        if m.get("role") == "wall":
            return m["name"]
    return None


def hatch_wall_dimensions(hatch):
    """
    (short, long) characteristic edges of a hatch boundary, in drawing units.

    PREFER the per-loop-aware dims (thickness_native / length_native) computed by
    the parser's hatch_boundary_dimensions, which split on code 92 and bound each
    loop independently. The naïve overall bbox (width/height) is only a fallback:
    for an L-shaped multi-loop wall the bbox short edge is the whole patch width
    (e.g. 507″), which wrongly fails the wall-thickness gate and drops the wall
    (this was why the 9″ Compound Wall went missing). Returns (None, None) when
    no usable dimensions are available.
    """
    tn = getattr(hatch, "thickness_native", None)
    ln = getattr(hatch, "length_native", None)
    if tn and ln and tn > 0 and ln > 0:
        return min(tn, ln), max(tn, ln)
    w = getattr(hatch, "width", 0.0) or 0.0
    h = getattr(hatch, "height", 0.0) or 0.0
    if w <= 0 or h <= 0:
        return None, None
    return min(w, h), max(w, h)


def is_linear_wall_hatch(short_mm: float, long_mm: float) -> bool:
    """
    FIX B — a HATCH is a linear wall only if it is long-and-thin: its short
    bounding-box edge is within the wall-thickness band AND its aspect ratio is
    at least HATCH_MIN_ASPECT. Region/grid/legend fills (square-ish, or whole
    footprint area fills) are rejected.
    """
    if short_mm is None or short_mm <= 0:
        return False
    if not (THICK_MIN_MM <= short_mm <= THICK_MAX_MM):
        return False
    return (long_mm / short_mm) >= HATCH_MIN_ASPECT


def _longest_face_native(hatch):
    """Longest single boundary edge (consecutive-vertex distance) of a hatch."""
    verts = getattr(hatch, "verts", None) or []
    best = 0.0
    for i in range(1, len(verts)):
        (x0, y0), (x1, y1) = verts[i - 1], verts[i]
        d = math.hypot(x1 - x0, y1 - y0)
        if d > best:
            best = d
    return best


def extract_hatch_walls(hatches, profile: dict, unit_to_mm: float,
                        exclude_materials=(), legend_map=None) -> list:
    """
    Build wall RUN records from model-space HATCH entities (Change 3) — but only
    for hatches that pass the long-and-thin shape gate (FIX B), so region/legend
    fills never become walls. The compound wall lives ONLY as an ANSI31@≈0° hatch
    (no double-line pair), so this is the only path that finds it.

    Length follows the perimeter-trace convention (length_definition); the longest
    single face is also reported. When a legend_map is supplied the hatch is named
    by pattern+angle region; otherwise it matches the profile by pattern+angle+
    thickness. Materials already detected by the line-pair extractor are skipped.
    Returns a list of run records (same shape as build_wall_records output).
    """
    classify = None
    if legend_map:
        from legend_extractor import classify_material as classify

    exclude = set(exclude_materials or ())
    records: list = []
    for h in hatches or []:
        short_native, long_native = hatch_wall_dimensions(h)
        if short_native is None:
            continue
        short_mm = short_native * unit_to_mm
        long_mm = round(long_native * unit_to_mm, 1)
        if not is_linear_wall_hatch(short_mm, long_mm):
            continue

        pattern = getattr(h, "pattern", "")
        angle = getattr(h, "angle", 0.0) or 0.0
        source = "profile"
        if classify is not None:
            entry = classify(pattern, angle, legend_map)
            if entry is None or entry.get("role") != "wall":
                continue
            name = entry["label"]
            source = "legend"
        else:
            name = match_wall_material(pattern, angle, short_mm, profile)
        if name is None or name in exclude:
            continue

        longest_face_mm = round(_longest_face_native(h) * unit_to_mm, 1) or long_mm
        records.append({
            "run_id": f"hatch_{len(records)}",
            "material": name,
            "thickness_mm": round(short_mm, 1),
            "thickness_source": "geometry",
            "classification_source": source,
            "kind": "hatch",
            "length_definition": "perimeter-trace",
            "length_mm": long_mm,
            "gross_length_mm": long_mm,
            "net_length_mm": long_mm,
            "column_deduction_mm": 0.0,
            "length_ft_in": mm_to_ftin(long_mm),
            "longest_face_mm": longest_face_mm,
            "longest_face_ft_in": mm_to_ftin(longest_face_mm),
            "total_length_mm": long_mm,
            "total_length_m": round(long_mm / 1000, 3),
            "segment_count": 1,
            "line_ids": [],
            "mid_x_mm": round(getattr(h, "cx", 0.0) * unit_to_mm, 1),
            "mid_y_mm": round(getattr(h, "cy", 0.0) * unit_to_mm, 1),
            "segments": [],
        })
    return records
