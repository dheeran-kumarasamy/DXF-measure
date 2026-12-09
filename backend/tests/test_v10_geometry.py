"""
v10 geometry fixes: INSERT transform (Change 1), feet-inches, short-pier recovery
(Change 5), corner-aware column subtraction (Change 6), wall/opening de-dup
(Change 7). Synthetic-geometry unit tests; all offline.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import ParsedDXF, DXFInsert, DXFHatch, DXFLine
from column_extractor import extract_columns
from wall_extractor import extract_wall_primitives
from wall_adjust import subtract_columns, dedupe_runs_vs_openings
from ftin import mm_to_ftin


def _ln(i, x1, y1, x2, y2, layer="Wall"):
    return DXFLine(id=i, layer=layer, x1=x1, y1=y1, x2=x2, y2=y2,
                   length=math.hypot(x2 - x1, y2 - y1),
                   angle_deg=math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180,
                   mid_x=(x1 + x2) / 2, mid_y=(y1 + y2) / 2)


# ── Change 1: INSERT transform ────────────────────────────────────────────────

def _dxf_one_block(rot):
    d = ParsedDXF(); d.unit_to_mm = 25.4
    h = DXFHatch(layer="0", pattern="ANSI31", angle=90, verts=[],
                 cx=100.0, cy=50.0, width=9.0, height=18.0,
                 thickness_native=9.0, length_native=18.0)
    d.blocks = {"c": [h]}
    d.block_base = {"c": (0.0, 0.0)}
    d.inserts = [DXFInsert(layer="0", block_name="c", x=10.0, y=20.0, rotation=rot)]
    return d


def test_insert_transform_no_rotation():
    cols = extract_columns(_dxf_one_block(0.0))
    inst = cols[0]["instances"][0]
    assert abs(inst["x_mm"] - 110.0 * 25.4) < 0.1   # (10 + 100)
    assert abs(inst["y_mm"] - 70.0 * 25.4) < 0.1    # (20 + 50)
    assert "at_origin" not in inst


def test_insert_transform_with_rotation():
    # rot 30° keeps the hatch steep (world 120° -> still RC). Position:
    # world = (10,20) + R30·(100,50) = (71.60, 113.30)
    cols = extract_columns(_dxf_one_block(30.0))
    inst = cols[0]["instances"][0]
    assert cols[0]["type"] == "RC Column"
    assert abs(inst["x_mm"] - 71.60 * 25.4) < 1.0
    assert abs(inst["y_mm"] - 113.30 * 25.4) < 1.0


# ── feet-inches ───────────────────────────────────────────────────────────────

def test_mm_to_ftin():
    assert mm_to_ftin(228.6) == "0'-9\""
    assert mm_to_ftin(304.8) == "1'-0\""
    assert mm_to_ftin(0.0) == "0'-0\""
    assert mm_to_ftin(6553.2) == "21'-6\""          # 258 in
    assert mm_to_ftin(None) == ""


# ── Change 5: short-pier recovery ─────────────────────────────────────────────

def test_short_pier_recovered():
    # outer face 18" + inner face 9", 9" apart, overlap 9" (< 1.2×t, ≥ 0.5×t)
    lines = [_ln(0, 0, 0, 18, 0), _ln(1, 0, 9, 9, 9)]
    prims = extract_wall_primitives(lines, unit_to_mm=25.4)
    piers = [p for p in prims if p.kind == "short-pier"]
    assert len(piers) == 1
    assert abs(piers[0].thickness_native - 9) < 0.5
    assert abs(piers[0].length_native - 9) < 0.5        # clear (shorter) face


def test_strong_pair_not_a_pier():
    # two long parallel faces, full overlap -> double-line, not a short pier
    lines = [_ln(0, 0, 0, 40, 0), _ln(1, 0, 9, 40, 9)]
    prims = extract_wall_primitives(lines, unit_to_mm=25.4)
    assert any(p.kind == "double-line" for p in prims)
    assert not any(p.kind == "short-pier" for p in prims)


# ── Change 6: corner-aware column subtraction ────────────────────────────────

def _run(rid=0):
    return {"run_id": rid, "kind": "double-line", "x1_mm": 0.0, "y1_mm": 0.0,
            "x2_mm": 3000.0, "y2_mm": 0.0, "thickness_mm": 228.6,
            "gross_length_mm": 3000.0, "net_length_mm": 3000.0,
            "column_deduction_mm": 0.0}


def test_embedded_column_subtracts_and_flags():
    r = _run()
    cols = [{"type": "RC Column", "width_mm": 228.6, "height_mm": 457.2,
             "instances": [{"x_mm": 1500.0, "y_mm": 0.0, "rot_deg": 0.0}]}]
    area = subtract_columns([r], cols)
    assert abs(r["net_length_mm"] - (3000.0 - 228.6)) < 1      # x-extent along run
    assert abs(r["column_deduction_mm"] - 228.6) < 1
    assert cols[0]["instances"][0]["embedded"] is True
    assert abs(area - 228.6 * 457.2) < 1


def test_free_standing_column_no_subtraction():
    r = _run()
    cols = [{"type": "RC Column", "width_mm": 228.6, "height_mm": 457.2,
             "instances": [{"x_mm": 1500.0, "y_mm": 5000.0, "rot_deg": 0.0}]}]
    area = subtract_columns([r], cols)
    assert r["net_length_mm"] == 3000.0
    assert cols[0]["instances"][0]["embedded"] is False
    assert area == 0.0


def test_short_pier_protected_from_columns():
    pier = {"run_id": 1, "kind": "short-pier", "x1_mm": 0.0, "y1_mm": 0.0,
            "x2_mm": 229.0, "y2_mm": 0.0, "thickness_mm": 228.6,
            "gross_length_mm": 229.0, "net_length_mm": 229.0,
            "column_deduction_mm": 0.0}
    cols = [{"type": "RC Column", "width_mm": 228.6, "height_mm": 228.6,
             "instances": [{"x_mm": 114.0, "y_mm": 0.0, "rot_deg": 0.0}]}]
    subtract_columns([pier], cols)
    assert pier["net_length_mm"] == 229.0     # a tiny nib is never zeroed by a column


# ── Change 7: wall/opening de-dup ─────────────────────────────────────────────

def test_dedupe_single_line_window():
    runs = [
        {"kind": "single-line", "mid_x_mm": 1000.0, "mid_y_mm": 1000.0,
         "gross_length_mm": 1943.6, "material": "Brickwall"},
        {"kind": "double-line", "mid_x_mm": 1000.0, "mid_y_mm": 1000.0,
         "gross_length_mm": 1943.6, "material": "Brickwall"},
    ]
    openings = [{"type": "window", "x_mm": 1000.0, "y_mm": 1500.0,
                 "measured_width_mm": 1943.6}]
    kept, dropped = dedupe_runs_vs_openings(runs, openings)
    assert len(dropped) == 1 and dropped[0]["kind"] == "single-line"
    assert len(kept) == 1 and kept[0]["kind"] == "double-line"   # confident wall kept


def test_dedupe_keeps_distant_run():
    runs = [{"kind": "single-line", "mid_x_mm": 0.0, "mid_y_mm": 0.0,
             "gross_length_mm": 1943.6}]
    openings = [{"type": "window", "x_mm": 50000.0, "y_mm": 0.0,
                 "measured_width_mm": 1943.6}]
    kept, dropped = dedupe_runs_vs_openings(runs, openings)
    assert len(kept) == 1 and not dropped
