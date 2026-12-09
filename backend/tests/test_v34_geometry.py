"""
v3.4 geometry fixes — proof the two classifiers actually run:

  FIX A — column ANSI31 classification uses the WORLD angle
          world = (block_space_hatch_angle + insert_rotation) mod 180
  FIX B — a HATCH is a wall only if long-and-thin (short edge in the thickness
          band AND aspect >= HATCH_MIN_ASPECT); region/legend fills are rejected
  FIX C — gross volume sums only real walls (no phantom compound wall)

Plus an integration check on the real base drawing (skips if absent).
"""
import os, sys
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import parse_dxf, DXFHatch, DXFInsert, ParsedDXF
from column_extractor import classify_column, extract_columns
from material_profile import (DEFAULT_PROFILE, extract_hatch_walls,
                              is_linear_wall_hatch)
from wall_extractor import (extract_wall_primitives, build_wall_records,
                            is_wall_layer)
from volume_calculator import calculate_net_volume, M3_TO_FT3


def _hatch(pattern, angle, w, h):
    return DXFHatch(layer="0", pattern=pattern, angle=angle, verts=[],
                    width=w, height=h, thickness_native=w, length_native=h)


# ── FIX A — column world angle ───────────────────────────────────────────────

def test_classify_column_world_angle():
    assert classify_column("ANSI31", (96.5 + 353.5) % 180) == "RC Column"  # 90°
    assert classify_column("ANSI31", 90) == "RC Column"
    assert classify_column("ANSI31", 0) is None        # compound wall, not column
    assert classify_column("ANSI31", 96.5) == "RC Column"  # widened steep rule (>45°)
    assert classify_column("ANSI37", (0 + 270) % 180) == "MS Column"


def test_rotation_recovers_rc_column():
    # block-space hatch 96.5°, INSERT rotation 353.5° -> world 90° -> RC
    dxf = ParsedDXF(); dxf.unit_to_mm = 25.4
    dxf.blocks = {"blk": [_hatch("ANSI31", 96.5, 9, 18)]}
    dxf.inserts = [DXFInsert(layer="0", block_name="blk", x=10, y=10, rotation=353.5)]
    cols = extract_columns(dxf)
    assert len(cols) == 1
    assert cols[0]["type"] == "RC Column"
    assert cols[0]["count"] == 1
    assert abs(cols[0]["angle_deg"] - 90.0) < 0.1


def test_no_rotation_block_space_96_5_is_rc_column():
    # widened steep rule: rotation 0 -> world 96.5 (>45°) -> RC column
    dxf = ParsedDXF(); dxf.unit_to_mm = 25.4
    dxf.blocks = {"blk": [_hatch("ANSI31", 96.5, 9, 18)]}
    dxf.inserts = [DXFInsert(layer="0", block_name="blk", x=10, y=10, rotation=0.0)]
    cols = extract_columns(dxf)
    assert len(cols) == 1 and cols[0]["type"] == "RC Column"


def test_flat_ansi31_is_not_a_column():
    # flat ANSI31 (world ≈ 0°) is a Compound Wall, never a column
    dxf = ParsedDXF(); dxf.unit_to_mm = 25.4
    dxf.blocks = {"blk": [_hatch("ANSI31", 0.0, 9, 18)]}
    dxf.inserts = [DXFInsert(layer="0", block_name="blk", x=10, y=10, rotation=0.0)]
    assert extract_columns(dxf) == []


def test_ansi37_is_ms_under_rotation():
    dxf = ParsedDXF(); dxf.unit_to_mm = 25.4
    dxf.blocks = {"ms": [_hatch("ANSI37", 0.0, 12, 12)]}
    dxf.inserts = [DXFInsert(layer="0", block_name="ms", x=1, y=1, rotation=270.0)]
    cols = extract_columns(dxf)
    assert len(cols) == 1 and cols[0]["type"] == "MS Column"


def test_parser_reads_insert_rotation_code_50():
    def pair(c, v): return f"{c}\n{v}\n"
    dxf = (pair(0, "SECTION") + pair(2, "HEADER")
           + pair(9, "$INSUNITS") + pair(70, "1") + pair(0, "ENDSEC")
           + pair(0, "SECTION") + pair(2, "ENTITIES")
           + pair(0, "INSERT") + pair(8, "0") + pair(2, "blk")
           + pair(10, "5") + pair(20, "6") + pair(50, "353.5")
           + pair(0, "ENDSEC") + pair(0, "EOF"))
    import tempfile
    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(dxf); path = f.name
    d = parse_dxf(path); os.unlink(path)
    assert len(d.inserts) == 1
    assert abs(d.inserts[0].rotation - 353.5) < 1e-6


# ── FIX B — hatch shape gate ─────────────────────────────────────────────────

def test_region_fill_rejected():
    assert is_linear_wall_hatch(12876.3, 18487.1) is False   # short edge ≫ band
    assert is_linear_wall_hatch(557.5, 1074.5) is False       # aspect 1.93 < 3
    assert is_linear_wall_hatch(228.6, 228.6) is False        # square swatch


def test_long_thin_hatch_accepted():
    assert is_linear_wall_hatch(228.6, 3657.6) is True        # band ok, aspect 16
    assert is_linear_wall_hatch(152.4, 609.6) is True         # RC wall, aspect 4


def test_extract_hatch_walls_accepts_compound_wall():
    # v10 Change 3: the L-shaped Compound Wall (ANSI31@0) must be RECOVERED. Its
    # naïve bbox (12876 x 18487) is square-ish, but the per-loop dims are 9 x 727.8
    # (a real 9" wall), so hatch_wall_dimensions must prefer those and accept it.
    h = DXFHatch(layer="0", pattern="ANSI31", angle=0, verts=[],
                 width=12876.3 / 25.4, height=18487.1 / 25.4,
                 thickness_native=9.0, length_native=727.8)
    recs = extract_hatch_walls([h], DEFAULT_PROFILE, 25.4)
    assert len(recs) == 1
    assert recs[0]["material"] == "Compound Wall"
    assert abs(recs[0]["thickness_mm"] - 228.6) < 1.0
    assert recs[0]["kind"] == "hatch"


# ── FIX A+B+C — integration on the real base drawing ─────────────────────────

_BASE_CANDIDATES = [
    r"C:\Users\230246\Downloads\01.Base Drawing (With Measurement).dxf",
    r"C:\Users\230246\Downloads\01. Base Drawing.dxf",
    os.environ.get("BASE_DXF", ""),
]


def _base_path():
    for p in _BASE_CANDIDATES:
        if p and os.path.exists(p):
            return p
    return None


def _assemble(path, height_mm=3353.0):
    d = parse_dxf(path)
    u = d.unit_to_mm
    wl = [l for l in d.lines if is_wall_layer(l.layer)]
    walls = build_wall_records(extract_wall_primitives(wl, unit_to_mm=u),
                               DEFAULT_PROFILE, u)
    existing = {g.get("material") for g in walls}
    walls += extract_hatch_walls(d.hatches, DEFAULT_PROFILE, u,
                                 exclude_materials=existing)
    cols = extract_columns(d)
    vol = calculate_net_volume(walls, [], height_mm)
    return walls, cols, vol


@pytest.mark.skipif(_base_path() is None, reason="base drawing DXF not found")
def test_integration_base_drawing():
    walls, cols, vol = _assemble(_base_path())
    rc = sum(c["count"] for c in cols if c["type"] == "RC Column")
    ms = sum(c["count"] for c in cols if c["type"] == "MS Column")

    # v10 Change 3: Compound Wall is recovered as its own hatch-derived wall.
    assert any(w.get("material") == "Compound Wall" for w in walls)
    assert any(w.get("material") == "Brickwall" for w in walls)
    # v10 Change 1: every column resolves into the drawing (no at_origin).
    assert rc == 10, f"expected 10 RC columns, got {rc}"
    assert ms == 2, f"expected 2 MS columns, got {ms}"
    assert not any(i.get("at_origin") for c in cols for i in c["instances"])
    assert vol.gross_total_m3 > 0
    assert abs(vol.gross_total_ft3 - vol.gross_total_m3 * M3_TO_FT3) < 0.5


@pytest.mark.skipif(_base_path() is None, reason="sample DXFs not found")
@pytest.mark.parametrize("name", ["02. Ground Floor.dxf", "03. First Floor.dxf"])
def test_no_phantom_compound_wall_on_other_sheets(name):
    path = os.path.join(os.path.dirname(_base_path()), name)
    if not os.path.exists(path):
        pytest.skip(f"{name} missing")
    walls, _, vol = _assemble(path)
    assert not any(w.get("material") == "Compound Wall" for w in walls)
    assert abs(vol.gross_total_ft3 - vol.gross_total_m3 * M3_TO_FT3) < 0.5
