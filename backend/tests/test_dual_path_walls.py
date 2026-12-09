"""
Regression tests for the dual-path wall extractor (v3.1 fix).

Covers all four root causes:
  1. distinct runs are reported separately (never summed into composites)
  2. outer/inner/centreline reported; headline length = outer face
  3. single-line walls detected, chained, and sub-MIN_WALL_MM fragments dropped
  4. m³ -> ft³ uses 35.3147

No DXF fixtures or API required — synthetic geometry only.
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import DXFLine
from wall_extractor import extract_wall_primitives, build_wall_records
from material_profile import DEFAULT_PROFILE
from volume_calculator import calculate_net_volume, M3_TO_FT3

IN = 25.4  # native unit -> mm


def _line(lid, x1, y1, x2, y2, layer="Wall"):
    dx, dy = x2 - x1, y2 - y1
    return DXFLine(id=lid, layer=layer, x1=x1, y1=y1, x2=x2, y2=y2,
                   length=math.hypot(dx, dy),
                   angle_deg=math.degrees(math.atan2(dy, dx)) % 180,
                   mid_x=(x1 + x2) / 2, mid_y=(y1 + y2) / 2)


# ── Root cause 2: outer / inner / centreline ─────────────────────────────────

def test_double_line_reports_three_lengths():
    sep = 229 / IN                       # ~9 native units thick
    lines = [_line(0, 0, 0, 100, 0),     # 100" outer face
             _line(1, 10, sep, 100, sep)]  # 90" inner face, offset start
    prims = extract_wall_primitives(lines, unit_to_mm=IN)
    assert len(prims) == 1
    p = prims[0]
    assert p.kind == "double-line"
    assert p.thickness_source == "geometry"
    assert abs(p.outer_face_native * IN - 2540.0) < 1.0      # 100"
    assert abs(p.inner_face_native * IN - 2286.0) < 1.0      # 90"
    assert abs(p.centreline_native * IN - 2286.0) < 1.0      # overlap = 90"
    # headline length uses the outer face
    assert abs(p.length_native - p.outer_face_native) < 1e-9


# ── Root cause 1: distinct runs are NOT merged ───────────────────────────────

def test_distinct_runs_reported_separately():
    sep = 229 / IN
    lines = [
        _line(0, 0, 0, 100, 0), _line(1, 0, sep, 100, sep),            # run A: 100"
        _line(2, 0, 5000, 60, 5000), _line(3, 0, 5000 + sep, 60, 5000 + sep),  # run B: 60"
    ]
    prims = extract_wall_primitives(lines, unit_to_mm=IN)
    assert len(prims) == 2                       # two separate walls, not one
    lengths_mm = sorted(round(p.length_native * IN) for p in prims)
    assert lengths_mm == [1524, 2540]            # 60" and 100", never 4064 composite
    assert all(p.kind == "double-line" for p in prims)


# ── Root cause 3: single-line detection, chaining, fragment drop ─────────────

def test_single_line_chaining_and_fragment_drop():
    lines = [
        _line(0, 0, 0, 40, 0),       # 40" face
        _line(1, 45, 0, 80, 0),      # 35" face, 5" gap -> chains with #0
        _line(2, 0, 5000, 20, 5000), # isolated 20" stub (508mm) -> dropped (<600mm)
    ]
    prims = extract_wall_primitives(lines, unit_to_mm=IN)
    assert len(prims) == 1
    w = prims[0]
    assert w.kind == "single-line"
    assert w.n_segments == 2
    assert w.thickness_source == "default"
    assert abs(w.thickness_native * IN - 228.6) < 0.1
    assert abs(w.length_native * IN - (75 * IN)) < 1.0    # 40" + 35" = 75"


def test_min_wall_and_chain_gap_are_configurable():
    # Two 40" faces with a 30" gap. Default chain gap (1200mm ~ 47") joins them;
    # a tightened chain gap (300mm ~ 12") leaves them as two separate features.
    lines = [_line(0, 0, 0, 40, 0), _line(1, 70, 0, 110, 0)]  # 30" gap = 762mm

    joined = extract_wall_primitives(lines, unit_to_mm=IN)
    assert len(joined) == 1 and joined[0].n_segments == 2

    split = extract_wall_primitives(lines, unit_to_mm=IN, chain_gap_mm=300.0)
    assert len(split) == 2                                   # each 40" >= MIN_WALL

    # Raising MIN_WALL_MM above 40" (1016mm) drops both as fragments.
    none_ = extract_wall_primitives(lines, unit_to_mm=IN,
                                    chain_gap_mm=300.0, min_wall_mm=1100.0)
    assert none_ == []


# ── build_wall_records: shape + profile classification ───────────────────────

def test_build_wall_records_classifies_and_keeps_frontend_keys():
    sep = 229 / IN
    lines = [_line(0, 0, 0, 100, 0), _line(1, 0, sep, 100, sep)]
    prims = extract_wall_primitives(lines, unit_to_mm=IN)
    recs = build_wall_records(prims, DEFAULT_PROFILE, IN)
    assert len(recs) == 1
    r = recs[0]
    assert r["material"] == "Brickwall"
    assert r["classification_source"] == "profile"
    # keys the frontend / volume calculator rely on must still exist
    for k in ("material", "thickness_mm", "segment_count",
              "total_length_mm", "total_length_m", "classification_source"):
        assert k in r
    # new per-wall fields
    for k in ("kind", "outer_face_mm", "inner_face_mm", "centreline_mm",
              "length_mm", "thickness_source"):
        assert k in r


# ── Root cause 4: ft³ conversion ─────────────────────────────────────────────

def test_ft3_conversion_uses_35_3147():
    walls = [{"material": "Brickwall", "thickness_mm": 229,
              "total_length_mm": 100000, "segment_count": 1,
              "classification_source": "profile"}]
    res = calculate_net_volume(walls, [], wall_height_mm=3000)
    # ~68.7 m³ -> ~2426 ft³, never the broken ~1.9 value
    assert abs(res.gross_total_ft3 - res.gross_total_m3 * M3_TO_FT3) < 0.5
    assert abs(res.net_total_ft3 - res.net_total_m3 * M3_TO_FT3) < 0.5
    assert res.net_total_ft3 > res.net_total_m3        # ft³ value is larger
