"""
Tests for AutoCAD R12 (AC1009) architectural DXF plans using:
  - R12 POLYLINE -> VERTEX -> SEQEND chains (in ENTITIES and BLOCKS)
  - Alternate layer convention: '0' structural walls, 'W' window boxes,
    'GLASS' 2-vertex glazing lines, 'D' door inserts (swing & arc-less),
    'MS_COLUMN' polyline+hatch blocks, and 'JOINERY_LEGEND' callouts
  - 'JOINERIES LIST' tabular schedules (TYPE / SIZE NxM / ft'in' without ")
"""
import os
import sys
import tempfile

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main
from column_extractor import extract_columns
from dxf_parser import parse_dxf
from opening_extractor import extract_openings, physical_opening_count
from schedule_parser import feet_inches_to_mm, parse_opening_heights, parse_opening_schedule
from wall_extractor import extract_wall_primitives, is_wall_layer, select_wall_geometry


def _kv(*pairs) -> str:
    return "".join(f"{c}\n{v}\n" for c, v in pairs)


def _r12_polyline(layer: str, pts: list[tuple[float, float]], flags: int = 1) -> str:
    out = _kv((0, "POLYLINE"), (8, layer), (66, 1), (70, flags))
    for x, y in pts:
        out += _kv((0, "VERTEX"), (8, layer), (10, x), (20, y))
    out += _kv((0, "SEQEND"), (8, layer))
    return out


def _line(layer: str, x1: float, y1: float, x2: float, y2: float) -> str:
    return _kv((0, "LINE"), (8, layer), (10, x1), (20, y1), (11, x2), (21, y2))


def _text(layer: str, x: float, y: float, text: str) -> str:
    return _kv((0, "TEXT"), (8, layer), (10, x), (20, y), (1, text))


def _build_synthetic_r12_plan() -> str:
    header = _kv(
        (0, "SECTION"), (2, "HEADER"),
        (9, "$ACADVER"), (1, "AC1009"),
        (9, "$LUNITS"), (70, 4),
        (0, "ENDSEC"),
    )

    # Blocks:
    # 1) Swing door '33D' with local frame span 39" along X, arc radius 34"
    # 2) Folding arc-less door 'FD_BLK' on 96" Y-span
    # 3) Column 'COL_BLK' 15" x 9" R12 polyline + nested diagonal hatch block '*X1'
    blk_x1 = (
        _kv((0, "BLOCK"), (8, "0"), (2, "*X1"), (70, 1), (10, 0), (20, 0))
        + _line("0", 2.0, 2.0, 7.0, 7.0)
        + _line("0", 6.0, 2.0, 11.0, 7.0)
        + _kv((0, "ENDBLK"), (8, "0"))
    )
    blk_33d = (
        _kv((0, "BLOCK"), (8, "D"), (2, "33D"), (70, 0), (10, 0), (20, 0))
        + _kv((0, "ARC"), (8, "D"), (10, -36.5), (20, -3.0), (40, 34.0), (50, 270.0), (51, 0.0))
        + _line("D", -39.0, 0.0, -36.0, 0.0)
        + _line("D", 0.0, 0.0, -3.0, 0.0)
        + _line("D", -36.0, -37.0, -36.0, -3.0)
        + _kv((0, "ENDBLK"), (8, "D"))
    )
    blk_fd = (
        _kv((0, "BLOCK"), (8, "D"), (2, "FD_BLK"), (70, 0), (10, 0), (20, 0))
        + _line("D", 0.0, 0.0, 0.0, 96.0)
        + _line("D", 9.0, 0.0, 9.0, 96.0)
        + _line("D", 4.5, 0.0, 4.5, 96.0)
        + _kv((0, "ENDBLK"), (8, "D"))
    )
    blk_col = (
        _kv((0, "BLOCK"), (8, "MS_COLUMN"), (2, "COL_BLK"), (70, 0), (10, 0), (20, 0))
        + _r12_polyline("MS-COLUMN", [(0, 0), (15, 0), (15, 9), (0, 9)], flags=1)
        + _r12_polyline("MS-COLUMN", [(1, 1), (14, 1), (14, 8), (1, 8)], flags=1)
        + _kv((0, "INSERT"), (8, "MS-COLUMN"), (2, "*X1"), (10, 0), (20, 0))
        + _kv((0, "ENDBLK"), (8, "MS_COLUMN"))
    )
    blocks = _kv((0, "SECTION"), (2, "BLOCKS")) + blk_x1 + blk_33d + blk_fd + blk_col + _kv((0, "ENDSEC"))

    # Modelspace ENTITIES:
    # Rectangular room with 9" walls on layer '0', an internal 4.5" partition on '0',
    # concentric W1 (72" x 9"), oversized W2 (120" x 9"), GLASS FG2 (144"),
    # Door inserts on layer 'D' (4'0" J1/D1 + 8'0" FD), 2 MS_COLUMN inserts,
    # JOINERY_LEGEND stacked & single callouts, and JOINERIES LIST schedule.
    ents = _kv((0, "SECTION"), (2, "ENTITIES"))

    # North wall left + right of W1 (72" gap: 100..172)
    ents += _line("0", 0, 200, 100, 200) + _line("0", 0, 191, 100, 191)
    ents += _line("0", 172, 200, 320, 200) + _line("0", 172, 191, 320, 191)
    # West wall (vertical 9")
    ents += _line("0", 0, 0, 9, 0) + _line("0", 0, 0, 0, 191) + _line("0", 9, 0, 9, 191)
    # East wall split by W2 (120" gap: 30..150)
    ents += _line("0", 311, 0, 311, 30) + _line("0", 320, 0, 320, 30)
    ents += _line("0", 311, 150, 311, 191) + _line("0", 320, 150, 320, 191)
    # South wall split by FD (96" gap: 110..206)
    ents += _line("0", 0, 0, 110, 0) + _line("0", 0, 9, 110, 9)
    ents += _line("0", 206, 0, 320, 0) + _line("0", 206, 9, 320, 9)
    # Interior 4.5" partition wall (horizontal at y=100..104.5)
    ents += _line("0", 9, 100, 100, 100) + _line("0", 9, 104.5, 100, 104.5)

    # Window W1 concentric pair (72" x 9" outer + 64" x 1" inner)
    ents += _r12_polyline("W", [(100, 191), (172, 191), (172, 200), (100, 200)], flags=1)
    ents += _r12_polyline("W", [(104, 194.5), (168, 194.5), (168, 195.5), (104, 195.5)], flags=1)
    # Wide window W2 (9" x 120" > 2500 mm)
    ents += _r12_polyline("W", [(311, 30), (320, 30), (320, 150), (311, 150)], flags=1)
    ents += _r12_polyline("W", [(315, 34), (316, 34), (316, 146), (315, 146)], flags=1)
    # Fixed glass 2-vertex polyline (flags=1 bit erroneously set on 2-vert R12 segment)
    ents += _r12_polyline("GLASS", [(120, 102.25), (264, 102.25)], flags=1)

    # Doors: J1/D1 scaled 1.23077x (=48"=1219.2mm) on 4.5" wall; FD_BLK rot=90 (=96"=2438.4mm)
    ents += _kv((0, "INSERT"), (8, "D"), (2, "33D"), (10, 148), (20, 104.5), (41, 1.230769), (42, 1.230769), (50, 0))
    ents += _kv((0, "INSERT"), (8, "D"), (2, "FD_BLK"), (10, 206), (20, 0), (41, 1), (42, 1), (50, 90))

    # Columns on MS_COLUMN
    ents += _kv((0, "INSERT"), (8, "MS_COLUMN"), (2, "COL_BLK"), (10, 0), (20, 191), (41, 1), (42, 1), (50, 0))
    ents += _kv((0, "INSERT"), (8, "MS_COLUMN"), (2, "COL_BLK"), (10, 305), (20, 191), (41, 1), (42, 1), (50, 0))

    # JOINERY_LEGEND tags (including stacked J1 over D1)
    ents += _text("JOINERY_LEGEND", 135, 208, "W1")
    ents += _text("JOINERY_LEGEND", 328, 90, "W2")
    ents += _text("JOINERY_LEGEND", 190, 110, "FG2")
    ents += _text("JOINERY_LEGEND", 125, 115, "J1")
    ents += _text("JOINERY_LEGEND", 125, 107, "D1")
    ents += _text("JOINERY_LEGEND", 158, 12, "FD")

    # JOINERIES LIST schedule at x >= 500
    ents += _text("TITLE", 500, 320, "3. Ground Floor Lintel Height - 8'0\"")
    ents += _text("TITLE", 550, 300, "JOINERIES LIST")
    ents += _text("TITLE", 500, 280, "TYPE")
    ents += _text("TITLE", 540, 280, "DESCRIPTION")
    ents += _text("TITLE", 620, 280, "SIZE")
    ents += _text("TITLE", 670, 280, "SILL")
    ents += _text("TITLE", 705, 280, "LINTEL")
    ents += _text("TITLE", 745, 280, "NOS")
    rows = [
        (260, "J1/D1", "DOOR", '4\'0"X8\'0"', "--", '8\'0"'),
        (245, "FD", "FRENCH DOOR", '8\'0"X8\'0"', "--", '8\'0"'),
        (230, "FG2", "FIXED GLASS", '12\'0"X8\'0"', "--", '8\'0"'),
        (215, "W1", "WINDOW", '6\'0"X6\'0"', '2\'0"', '8\'0"'),
        (200, "W2", "WINDOW", '10\'0"X6\'0"', '2\'0"', '8\'0"'),
    ]
    for ry, t_name, desc, size, sill, lintel in rows:
        ents += (
            _text("TEXT", 500, ry, t_name)
            + _text("TEXT", 540, ry, desc)
            + _text("TEXT", 620, ry, size)
            + _text("TEXT", 670, ry, sill)
            + _text("TEXT", 705, ry, lintel)
        )

    ents += _kv((0, "ENDSEC"), (0, "EOF"))
    return header + blocks + ents


def test_r12_parser_assembles_vertices_and_blocks():
    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(_build_synthetic_r12_plan())
        path = f.name
    try:
        dxf = parse_dxf(path)
    finally:
        os.unlink(path)

    assert dxf.acadver == "AC1009"
    # 4 W polylines + 1 2-vertex GLASS polyline preserved
    w_polys = [p for p in dxf.polylines if p.layer == "W"]
    glass_polys = [p for p in dxf.polylines if p.layer == "GLASS"]
    assert len(w_polys) == 4
    assert all(p.is_closed and len(p.vertices) == 4 for p in w_polys)
    assert len(glass_polys) == 1
    assert len(glass_polys[0].vertices) == 2 and glass_polys[0].is_closed is False
    assert "COL_BLK" in dxf.block_polylines
    assert len(dxf.block_lines.get("FD_BLK", [])) == 3
    assert any(lyr == "JOINERY_LEGEND" for _, _, _, lyr in dxf.text_records)


def test_feet_inches_and_joineries_schedule_parser():
    # Regression guard for inches missing trailing '"' like 3'6'
    assert abs(feet_inches_to_mm("3'6'") - 1066.8) < 0.1
    assert abs(feet_inches_to_mm("5'0'") - 1524.0) < 0.1
    assert feet_inches_to_mm("REFER SECTION") == 0.0
    assert feet_inches_to_mm("--") == 0.0

    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(_build_synthetic_r12_plan())
        path = f.name
    try:
        dxf = parse_dxf(path)
    finally:
        os.unlink(path)

    sched = parse_opening_schedule(dxf.texts)
    by_name = {r["name"]: r for r in sched}
    assert set(by_name) == {"J1/D1", "FD", "FG2", "W1", "W2"}
    assert by_name["W2"]["width_mm"] == 3048.0
    assert by_name["W2"]["height_mm"] == 1828.8
    assert by_name["FD"]["width_mm"] == 2438.4
    assert by_name["FG2"]["width_mm"] == 3657.6

    heights = parse_opening_heights(["SILL LEVEL 2'0\"", "3. Ground Floor Lintel Height - 8'0\""])
    assert heights["sill_level_mm"] == 609.6
    assert heights["lintel_level_mm"] == 2438.4
    assert heights["height_mm"] == 1828.8


def test_r12_analyze_pipeline_reads_walls_columns_doors_windows_and_glass():
    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(_build_synthetic_r12_plan())
        path = f.name
    try:
        dxf = parse_dxf(path)
        wl, wp, conv = select_wall_geometry(dxf)
        assert conv == {"zero_is_walls": True, "w_is_windows": True}
        assert wl and all(l.layer == "0" for l in wl)
        assert wp == []

        cols = extract_columns(dxf)
        assert sum(c["count"] for c in cols) == 2
        assert all(c["type"] == "RC Column" for c in cols)

        client = TestClient(main.app)
        with open(path, "rb") as fh:
            resp = client.post("/analyze", files={"file": ("r12_plan.dxf", fh, "application/dxf")})
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["schedule"]["count"] == 5
        assert len(data["walls"]) == 2  # 9" (228.6 mm) + 4.5" (114.3 mm)
        by_name = {o.get("name"): o for o in data["openings"]}
        assert set(by_name) == {"W1", "W2", "FG2", "J1/D1", "FD"}
        assert by_name["W2"]["measured_width_mm"] == 3048.0
        assert by_name["FG2"]["measured_width_mm"] == 3657.6
        assert by_name["J1/D1"]["measured_width_mm"] == 1219.2
        assert by_name["FD"]["measured_width_mm"] == 2438.4
        assert by_name["J1/D1"]["wall_thickness_mm"] == 114.3
        assert by_name["W1"]["wall_thickness_mm"] == 228.6
    finally:
        os.unlink(path)


def test_w_layer_still_works_as_wall_layer_when_standard():
    assert is_wall_layer("W")
    raw = (
        _kv((0, "SECTION"), (2, "HEADER"), (9, "$ACADVER"), (1, "AC1027"), (0, "ENDSEC"))
        + _kv((0, "SECTION"), (2, "ENTITIES"))
        + _line("W", 0, 0, 120, 0)
        + _line("W", 0, 9, 120, 9)
        + _kv((0, "ENDSEC"), (0, "EOF"))
    )
    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(raw)
        path = f.name
    try:
        dxf = parse_dxf(path)
        wl, _wp, conv = select_wall_geometry(dxf)
        assert conv == {"zero_is_walls": False, "w_is_windows": False}
        assert len(wl) == 2 and all(l.layer == "W" for l in wl)
    finally:
        os.unlink(path)


_USER_GROUND_FLOOR = (
    "/Users/sindhujachandrasekar/.gemini/antigravity/brain/"
    "581c86c7-67dc-426a-8791-52805f7cff1d/.user_uploaded/media_1797403203096_87b55706.dxf"
)


@pytest.mark.skipif(not os.path.exists(_USER_GROUND_FLOOR), reason="Uploaded Ground_Floor_Plan.dxf fixture absent")
def test_uploaded_ground_floor_plan_end_to_end():
    client = TestClient(main.app)
    with open(_USER_GROUND_FLOOR, "rb") as f:
        resp = client.post("/analyze", files={"file": ("Ground_Floor_Plan.dxf", f, "application/dxf")})
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["schedule"]["count"] == 25
    assert sum(c["count"] for c in data["columns"]) == 29
    assert len(data["openings"]) == 27
    doors = [o for o in data["openings"] if o["type"] == "door"]
    windows = [o for o in data["openings"] if o["type"] == "window"]
    assert len(doors) == 10
    assert len(windows) == 17
    names = {o.get("name") for o in data["openings"] if o.get("name")}
    assert {"MD", "PD", "FD", "W1", "W2", "W3", "W4", "KW", "KW1", "KW2", "V1", "V2", "V3", "FG", "FG1", "FG2", "FG3"} <= names


def test_horizontal_180_0_wall_pair_does_not_corrupt_to_90_deg():
    """Parallel horizontal faces at ~0° and ~180° must average to horizontal, never ~90°."""
    raw = (
        _kv((0, "SECTION"), (2, "HEADER"), (9, "$ACADVER"), (1, "AC1009"), (0, "ENDSEC"))
        + _kv((0, "SECTION"), (2, "ENTITIES"))
        + _line("0", 0.0, 0.0, 120.0, 1e-6)       # angle ≈ 0.0°
        + _line("0", 0.0, 9.0, 120.0, 9.0 - 1e-6) # angle ≈ 180.0°
        + _kv((0, "ENDSEC"), (0, "EOF"))
    )
    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(raw)
        path = f.name
    try:
        dxf = parse_dxf(path)
        prims = extract_wall_primitives(dxf.lines, unit_to_mm=25.4)
        assert len(prims) == 1
        p = prims[0]
        assert min(p.angle_deg % 180.0, 180.0 - (p.angle_deg % 180.0)) < 1.0
        assert abs(p.ax2 - p.ax1) > 100.0
    finally:
        os.unlink(path)


def test_tight_schedule_rows_and_section_banners_not_fused():
    """Rows pitched < 12 units apart (e.g. 11.4\") and 'WINDOW SCHEDULE' banners stay separate."""
    cells = [
        (550.0, 500.0, "JOINERIES LIST"),
        (500.0, 480.0, "TYPE"),
        (540.0, 480.0, "DESCRIPTION"),
        (600.0, 480.0, "SIZE"),
        (650.0, 480.0, "SILL"),
        (690.0, 480.0, "LINTEL"),
        (730.0, 480.0, "NOS"),
        (550.0, 468.0, "DOOR SCHEDULE"),
        # Tight ~11.4"-12.0" row spacing
        (500.0, 456.0, "J2/D2"), (540.0, 456.3, "DOOR"), (600.0, 456.1, '3\'0"X8\'0"'), (650.0, 456.0, "--"), (690.0, 456.2, '8\'0"'),
        (500.0, 444.0, "J3/D5"), (540.0, 444.2, "DOOR"), (600.0, 444.0, '3\'0"X8\'0"'), (650.0, 444.1, "--"), (690.0, 444.4, '8\'0"'),
        (500.0, 432.6, "DO2"),   (540.0, 432.6, "OUTER  DOOR"), (600.0, 432.4, '4\'6"X8\'0"'), (650.0, 432.6, "--"), (690.0, 432.9, '8\'0"'),
        (500.0, 420.5, "FD1"),   (540.0, 420.5, "FRENCH  DOOR"), (600.0, 420.2, '8\'0"X8\'0"'), (650.0, 420.5, "--"), (690.0, 420.8, '8\'0"'),
        (550.0, 400.0, "WINDOW SCHEDULE"),
        (500.0, 388.4, "W12"),   (540.0, 388.4, "WINDOW"), (600.0, 388.2, '6\'0"X6\'0"'), (650.0, 388.5, '2\'0"'), (690.0, 388.8, '8\'0"'),
    ]
    rows = parse_opening_schedule(cells)
    by_name = {r["name"]: r for r in rows}
    assert list(by_name) == ["J2/D2", "J3/D5", "DO2", "FD1", "W12"]
    assert by_name["DO2"]["width_mm"] == 1371.6
    assert by_name["FD1"]["width_mm"] == 2438.4
    assert by_name["W12"]["description"] == "WINDOW"


def test_ajar_two_line_door_glass_door_insert_furniture_skip_and_handrail_filter():
    """Verify 2-line ajar door centering, GLASS door INSERT extraction, FURNITURE skip, and GLASS handrail filter."""
    header = _kv((0, "SECTION"), (2, "HEADER"), (9, "$ACADVER"), (1, "AC1009"), (9, "$LUNITS"), (70, 4), (0, "ENDSEC"))

    # 1) 2-line ajar single-leaf door (closed leaf on x=30, open blade at 240 deg)
    blk_ajar = (
        _kv((0, "BLOCK"), (8, "D"), (2, "AJAR2"), (70, 0), (10, 0), (20, 0))
        + _line("D", 30.0, 36.0, 30.0, 0.0)
        + _line("D", 30.0, 36.0, 12.0, 4.8)
        + _kv((0, "ARC"), (8, "D"), (10, 30.0), (20, 36.0), (40, 36.0), (50, 210.0), (51, 270.0))
        + _kv((0, "ENDBLK"), (8, "D"))
    )
    # 2) Double-leaf frameless swinging entrance door on layer GLASS (72" hinge-to-hinge span)
    blk_glass_door = (
        _kv((0, "BLOCK"), (8, "GLASS"), (2, "GLDOOR2"), (70, 0), (10, 200.0), (20, 300.0))
        + _line("GLASS", 200.0, 333.5, 230.0, 314.0)
        + _line("GLASS", 272.0, 333.5, 242.0, 314.0)
        + _kv((0, "ARC"), (8, "GLASS"), (10, 200.0), (20, 333.5), (40, 36.0), (50, 290.0), (51, 360.0))
        + _kv((0, "ARC"), (8, "GLASS"), (10, 272.0), (20, 333.5), (40, 36.0), (50, 180.0), (51, 250.0))
        + _kv((0, "ENDBLK"), (8, "GLASS"))
    )
    # 3) Furniture block containing arcs on layer FURNITURE (must not be counted as a door)
    blk_chair = (
        _kv((0, "BLOCK"), (8, "FURNITURE"), (2, "CHAIR"), (70, 0), (10, 0), (20, 0))
        + _kv((0, "ARC"), (8, "FUR"), (10, 0.0), (20, 0.0), (40, 10.0), (50, 0.0), (51, 180.0))
        + _kv((0, "ENDBLK"), (8, "FURNITURE"))
    )
    blocks = _kv((0, "SECTION"), (2, "BLOCKS")) + blk_ajar + blk_glass_door + blk_chair + _kv((0, "ENDSEC"))

    ents = _kv((0, "SECTION"), (2, "ENTITIES"))
    # Outer 9" (228.6 mm) room walls with a 61.5" (61.5" = 72*0.854) gap at x=0 along West wall
    ents += _line("0", 0.0, 0.0, 240.0, 0.0) + _line("0", 0.0, 9.0, 240.0, 9.0)
    ents += _line("0", 0.0, 200.0, 240.0, 200.0) + _line("0", 0.0, 209.0, 240.0, 209.0)
    ents += _line("0", 0.0, 9.0, 0.0, 60.0) + _line("0", 9.0, 9.0, 9.0, 60.0)
    ents += _line("0", 0.0, 121.5, 0.0, 200.0) + _line("0", 9.0, 121.5, 9.0, 200.0)
    ents += _line("0", 0.0, 60.0, 9.0, 60.0) + _line("0", 0.0, 121.5, 9.0, 121.5)
    # Interior 4.5" (114.3 mm) vertical partition at x=120..124.5 with ajar door opening at y=60..96
    ents += _line("0", 120.0, 96.0, 120.0, 200.0) + _line("0", 124.5, 96.0, 124.5, 200.0)

    # Inserts:
    # Ajar door scaled 1x at (x=122.25 - 30 = 92.25, y=60) so closed leaf lies right along x=122.25, y=60..96
    ents += _kv((0, "INSERT"), (8, "D"), (2, "AJAR2"), (10, 92.25), (20, 60.0), (41, 1.0), (42, 1.0), (50, 0.0))
    # Double glass entrance door at x=4.5, rotated 90°, scaled 0.854167 -> hinges along x=4.5, y=60..121.5 (span 61.5")
    ents += _kv((0, "INSERT"), (8, "GLASS"), (2, "GLDOOR2"), (10, 38.0), (20, 60.0), (41, -0.8541667), (42, 0.8541667), (50, 90.0))
    # Furniture insert with arcs (must be ignored by opening count & extractor)
    ents += _kv((0, "INSERT"), (8, "FURNITURE"), (2, "CHAIR"), (10, 180.0), (20, 100.0), (41, 1.0), (42, 1.0), (50, 0.0))
    # Open interior glass handrail polyline (untagged, not in wall gap, labeled HANDRAILING TO DETAIL -> must be rejected)
    ents += _r12_polyline("GLASS", [(20.0, 150.0), (210.0, 150.0)], flags=0)
    ents += _text("TEXT", 60.0, 152.0, "HANDRAILING TO DETAIL")
    # Valid untagged glass window polyline anchored between two perpendicular wall faces? Not needed; add 1 W window box
    ents += _r12_polyline("W", [(150.0, 200.0), (210.0, 200.0), (210.0, 209.0), (150.0, 209.0)], flags=1)
    ents += _kv((0, "ENDSEC"), (0, "EOF"))

    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(header + blocks + ents)
        path = f.name
    try:
        dxf = parse_dxf(path)
        assert physical_opening_count(dxf) == 3  # 1 W window + 2 doors (no furniture, no handrail)
        client = TestClient(main.app)
        with open(path, "rb") as fh:
            resp = client.post("/analyze", files={"file": ("typical_like.dxf", fh, "application/dxf")})
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert not any("dropped" in w.lower() for w in data.get("reconciliation_warnings", []))
        assert len(data["openings"]) == 3
        doors = [o for o in data["openings"] if o["type"] == "door"]
        assert len(doors) == 2
        ajar = next(d for d in doors if d.get("block") == "AJAR2")
        glass = next(d for d in doors if d.get("block") == "GLDOOR2")
        assert ajar["wall_thickness_mm"] == 114.3
        assert glass["wall_thickness_mm"] == 228.6
        assert abs(glass["measured_width_mm"] - 1562.1) <= 1.0
    finally:
        os.unlink(path)
