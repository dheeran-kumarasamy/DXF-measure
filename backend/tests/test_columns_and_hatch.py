"""
Tests for the two new features:
  Fix 1 — multi-loop HATCH boundary dimensions
  Fix 2 — column extractor (BLOCKS -> INSERT resolution)
  Fix 3 — RC Wall surfaced from a model-space hatch
"""
import os, sys
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import (hatch_boundary_dimensions, DXFHatch, DXFInsert,
                        ParsedDXF)
from column_extractor import classify_column, extract_columns
from material_profile import (DEFAULT_PROFILE, match_wall_material,
                              extract_hatch_walls)


# ── Fix 1: hatch_boundary_dimensions ─────────────────────────────────────────

def _rect_loop(x0, y0, w, h):
    """Group-code pairs for one rectangular boundary loop (4 vertices)."""
    return [
        ("92", "1"), ("93", "4"),
        ("10", str(x0)),     ("20", str(y0)),
        ("10", str(x0 + w)), ("20", str(y0)),
        ("10", str(x0 + w)), ("20", str(y0 + h)),
        ("10", str(x0)),     ("20", str(y0 + h)),
    ]


def _hatch_pairs(loops):
    pairs = [("0", "HATCH"), ("2", "ANSI32"), ("52", "0.0"),
             ("91", str(len(loops)))]
    for lp in loops:
        pairs += lp
    pairs += [("75", "1"), ("76", "1")]
    return pairs


def test_single_loop_brick_thickness():
    # 9" thick (across), 100" long face.
    pairs = _hatch_pairs([_rect_loop(0, 0, 100, 9)])
    t, L = hatch_boundary_dimensions(pairs)
    assert abs(t - 9.0) < 0.01
    assert abs(L - 100.0) < 0.01


def test_multi_loop_uses_thinnest_face():
    # Two separate loops (a wall return at a door reveal). The combined bbox
    # would read 84 x 24; per-loop bounding gives thickness = 6, length = 24.
    loop_a = _rect_loop(0, 0, 6, 24)     # 6 x 24 face
    loop_b = _rect_loop(60, 18, 24, 6)   # 24 x 6 face, far away
    t, L = hatch_boundary_dimensions(_hatch_pairs([loop_a, loop_b]))
    assert abs(t - 6.0) < 0.01          # thinnest min-edge, NOT 24
    assert abs(L - 24.0) < 0.01         # longest max-edge


def test_no_boundary_returns_none():
    assert hatch_boundary_dimensions([("0", "HATCH"), ("2", "ANSI32")]) == (None, None)


def test_accepts_int_codes():
    pairs = [(91, "1"), (92, "1"), (93, "4"),
             (10, "0"), (20, "0"), (10, "9"), (20, "0"),
             (10, "9"), (20, "100"), (10, "0"), (20, "100"), (75, "1")]
    t, L = hatch_boundary_dimensions(pairs)
    assert abs(t - 9.0) < 0.01 and abs(L - 100.0) < 0.01


# ── Fix 2: column classification + extraction ────────────────────────────────

def test_classify_column():
    assert classify_column("ANSI31", 90) == "RC Column"
    assert classify_column("ANSI31", 94) == "RC Column"
    assert classify_column("ANSI31", 96.5) == "RC Column"   # widened steep rule (>45°)
    assert classify_column("ANSI31", 46) == "RC Column"
    assert classify_column("ANSI37", 0) == "MS Column"
    assert classify_column("ANSI37", 180) == "MS Column"
    assert classify_column("ANSI32", 0) is None            # brick, not a column
    assert classify_column("ANSI31", 0) is None            # flat -> compound wall


def _col_hatch(pattern, angle, w, h):
    return DXFHatch(layer="0", pattern=pattern, angle=angle, verts=[],
                    thickness_native=w, length_native=h)


def test_extract_columns_groups_and_resolves_positions():
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    dxf.blocks = {
        "rc6": [_col_hatch("ANSI31", 90, 9, 18)],
        "ms1": [_col_hatch("ANSI37", 0, 12, 12)],
        "notcol": [_col_hatch("ANSI32", 0, 9, 9)],   # brick block -> ignored
    }
    dxf.inserts = [
        DXFInsert(layer="0", block_name="rc6", x=10, y=20),
        DXFInsert(layer="0", block_name="rc6", x=30, y=40),
        DXFInsert(layer="0", block_name="ms1", x=0, y=0),
        DXFInsert(layer="0", block_name="notcol", x=5, y=5),  # ignored
    ]
    cols = extract_columns(dxf)
    by_block = {c["block_name"]: c for c in cols}
    assert set(by_block) == {"rc6", "ms1"}

    rc = by_block["rc6"]
    assert rc["type"] == "RC Column"
    assert rc["count"] == 2
    assert abs(rc["width_mm"] - 228.6) < 0.1     # 9" -> 228.6
    assert abs(rc["height_mm"] - 457.2) < 0.1    # 18" -> 457.2

    ms = by_block["ms1"]
    assert ms["type"] == "MS Column"
    assert ms["count"] == 1
    # Change 1: positions are resolved via the transform; no at_origin fallback.
    for c in cols:
        for inst in c["instances"]:
            assert "at_origin" not in inst
            assert "x_mm" in inst and "y_mm" in inst


def test_first_classifiable_hatch_wins():
    dxf = ParsedDXF()
    dxf.blocks = {
        "blk": [_col_hatch("ANSI32", 0, 1, 1),    # not a column (grid fill)
                _col_hatch("ANSI31", 90, 9, 15)], # this determines the type
    }
    dxf.inserts = [DXFInsert(layer="0", block_name="blk", x=1, y=1)]
    cols = extract_columns(dxf)
    assert len(cols) == 1 and cols[0]["type"] == "RC Column"


def test_extract_columns_empty_when_no_blocks():
    dxf = ParsedDXF()
    assert extract_columns(dxf) == []


# ── Fix 3: RC Wall from a model-space hatch ──────────────────────────────────

def test_match_wall_material_rc_wall():
    name = match_wall_material("AR-CONC", 120, 152.0, DEFAULT_PROFILE)
    assert name == "RC Wall"


def test_extract_hatch_walls_surfaces_rc_wall():
    # AR-CONC hatch, ~6" (152mm) thick, 24" long — long-and-thin, passes FIX B.
    h = DXFHatch(layer="0", pattern="AR-CONC", angle=120, verts=[],
                 width=6.0, height=24.0,
                 thickness_native=6.0, length_native=24.0)
    groups = extract_hatch_walls([h], DEFAULT_PROFILE, 25.4,
                                 exclude_materials={"Brickwall"})
    assert len(groups) == 1
    g = groups[0]
    assert g["material"] == "RC Wall"
    assert abs(g["thickness_mm"] - 152.4) < 1.0
    assert g["classification_source"] == "profile"


def test_extract_hatch_walls_excludes_existing_material():
    # A brick hatch must not be double-counted when Path B already found brick.
    h = DXFHatch(layer="0", pattern="ANSI32", angle=0, verts=[],
                 thickness_native=9.0, length_native=120.0)
    groups = extract_hatch_walls([h], DEFAULT_PROFILE, 25.4,
                                 exclude_materials={"Brickwall"})
    assert groups == []
