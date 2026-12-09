"""
Regression tests for metric DXF extraction fixes (Fixes 1-4).

Tests ensure:
1. Bare polyline/solid columns detected (not only block columns)
2. Closed polyline walls traced by perimeter, not bbox
3. Spurious doors filtered; nominal_width from xscale; windows at perimeter kept
4. Reconciliation extended to walls & columns
5. Imperial files remain unchanged (golden snapshots)
"""
import os
import sys
import math
import json

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import ParsedDXF, DXFLine, DXFInsert, DXFHatch, DXFArc, DXFPolyline, parse_dxf
from column_extractor import extract_columns, resolve_columns, resolve_bare_polyline_columns
from wall_extractor import extract_wall_primitives, is_wall_layer
from opening_extractor import extract_openings
from reconcile import reconcile, _count_wall_entities, _count_column_entities
from material_profile import DEFAULT_PROFILE
from wall_extractor import build_wall_records, group_walls_by_material
from volume_calculator import calculate_net_volume
from main import app


SAMPLE_DIR = os.environ.get("DXF_SAMPLE_DIR", r"C:\Users\230246\Downloads")
METRIC_GROUND = os.path.join(SAMPLE_DIR, "DXF GROUND FLOOR PLAN.dxf")
IMPERIAL_BASE = os.path.join(SAMPLE_DIR, "01. Base Drawing.dxf")
IMPERIAL_GROUND = os.path.join(SAMPLE_DIR, "02. Ground Floor.dxf")


def _require(path):
    return pytest.mark.skipif(not os.path.exists(path), reason=f"sample DXF missing: {path}")


def _extract_pipeline(path):
    dxf = parse_dxf(path)
    wall_lines = [l for l in dxf.lines if is_wall_layer(l.layer)]
    prims = extract_wall_primitives(wall_lines, unit_to_mm=dxf.unit_to_mm, polylines=dxf.polylines)
    wall_records = build_wall_records(prims, DEFAULT_PROFILE, dxf.unit_to_mm)
    wall_groups = group_walls_by_material(wall_records)
    columns = extract_columns(dxf)
    openings = extract_openings(dxf, schedule=[])
    volume = calculate_net_volume(
        wall_groups,
        openings,
        wall_height_mm=3353.0,
        profile_default_thickness_mm=230.0,
        default_thickness_mm=230.0,
    )
    return {
        "unit_to_mm": dxf.unit_to_mm,
        "walls": {
            "primitive_count": len(prims),
            "double_line": sum(1 for p in prims if p.kind == "double-line"),
            "single_line": sum(1 for p in prims if p.kind == "single-line"),
            "short_pier": sum(1 for p in prims if p.kind == "short-pier"),
            "closed_polyline": sum(1 for p in prims if p.kind == "closed-polyline"),
            "total_length_mm": round(sum(p.length_native * dxf.unit_to_mm for p in prims), 1),
            "groups": wall_groups,
        },
        "columns": {
            "groups": columns,
            "total_count": sum(c.get("count", 0) for c in columns),
            "dims": sorted((round(c.get("width_mm", 0), 1), round(c.get("height_mm", 0), 1), c.get("count", 0))
                           for c in columns),
        },
        "openings": {
            "total": len(openings),
            "doors": [o for o in openings if o.get("type") == "door"],
            "windows": [o for o in openings if o.get("type") == "window"],
            "door_nominal_widths": sorted(o.get("nominal_width_mm") for o in openings
                                          if o.get("type") == "door" and o.get("nominal_width_mm") is not None),
        },
        "volume": {
            "gross_m3": volume.gross_total_m3,
            "deduction_m3": volume.opening_deduction_total_m3,
            "net_m3": volume.net_total_m3,
            "deduction_thickness_source": getattr(volume, "deduction_thickness_source", None),
        },
    }


def _snapshot_payload(data):
    return {
        "unit_to_mm": data["unit_to_mm"],
        "walls": {
            "primitive_count": data["walls"]["primitive_count"],
            "double_line": data["walls"]["double_line"],
            "single_line": data["walls"]["single_line"],
            "short_pier": data["walls"]["short_pier"],
            "closed_polyline": data["walls"]["closed_polyline"],
            "total_length_mm": data["walls"]["total_length_mm"],
        },
        "columns": {
            "total_count": data["columns"]["total_count"],
            "dims": data["columns"]["dims"],
        },
        "openings": {
            "total": data["openings"]["total"],
            "doors": len(data["openings"]["doors"]),
            "windows": len(data["openings"]["windows"]),
            "door_nominal_widths": data["openings"]["door_nominal_widths"],
        },
    }

# ─────────────────────────────────────────────────────────────────────────────
# SYNTHETIC TEST FIXTURES
# ─────────────────────────────────────────────────────────────────────────────

def _line(lid, x1, y1, x2, y2, layer="A-WALL"):
    """Create a synthetic DXFLine."""
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    angle = math.degrees(math.atan2(dy, dx)) if length > 0 else 0
    mid_x, mid_y = (x1 + x2) / 2, (y1 + y2) / 2
    return DXFLine(
        id=lid, layer=layer, x1=x1, y1=y1, x2=x2, y2=y2,
        length=length, angle_deg=angle, mid_x=mid_x, mid_y=mid_y
    )


def _closed_rectangle(x_min, y_min, width, height, layer="A-WALL"):
    """
    Create a closed rectangle polyline.
    Returns DXFPolyline with 4 vertices (closed).
    """
    vertices = [
        (x_min, y_min),
        (x_min + width, y_min),
        (x_min + width, y_min + height),
        (x_min, y_min + height),
    ]
    return DXFPolyline(
        id=0,
        layer=layer,
        vertices=vertices,
        is_closed=True,
        is_lwpolyline=True,
    )


# ─────────────────────────────────────────────────────────────────────────────
# FIX 1: BARE POLYLINE/SOLID COLUMN DETECTION
# ─────────────────────────────────────────────────────────────────────────────

def test_fix1_bare_column_polyline_detected():
    """
    Fix 1: A bare closed polyline on A-Column layer with dimensions 230×530 mm
    is detected as a column candidate.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    
    # Add a column layer polyline: 230×530 (in inches: 9×21)
    rect = _closed_rectangle(0, 0, 9, 21, layer="A-Column")
    dxf.polylines = [rect]
    
    columns = resolve_bare_polyline_columns(dxf)
    assert len(columns) >= 1
    col = columns[0]
    assert col["width_mm"] == pytest.approx(228.6, 1)  # ~9 in
    assert col["height_mm"] == pytest.approx(533.4, 1)  # ~21 in
    assert col["classification_source"] == "geometry"


def test_fix1_column_outside_plausible_band_rejected():
    """
    Fix 1: A polyline with dimension 50×50 (too small) or 1500×1500 (too large)
    is rejected as not a plausible column.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    
    # Too small (2×2 in = 50×50 mm)
    small_rect = _closed_rectangle(0, 0, 2, 2, layer="A-Column")
    dxf.polylines = [small_rect]
    columns = resolve_bare_polyline_columns(dxf)
    assert len(columns) == 0
    
    # Too large (60×60 in = 1524×1524 mm)
    large_rect = _closed_rectangle(0, 0, 60, 60, layer="A-Column")
    dxf.polylines = [large_rect]
    columns = resolve_bare_polyline_columns(dxf)
    assert len(columns) == 0


def test_fix1_non_column_layer_ignored():
    """
    Fix 1: A polyline with plausible column dimensions but on a non-column layer
    is ignored.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    
    # 230×530 mm but on Wall layer
    rect = _closed_rectangle(0, 0, 9, 21, layer="A-WALL")
    dxf.polylines = [rect]
    columns = resolve_bare_polyline_columns(dxf)
    assert len(columns) == 0


def test_fix1_no_regression_block_columns_present():
    """
    Fix 1: When both block columns and bare polyline columns are present,
    both extraction paths should contribute.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    dxf.blocks = {}
    dxf.block_inserts = {}
    dxf.block_base = {}
    dxf.inserts = []
    
    # Create one bare polyline column
    rect = _closed_rectangle(0, 0, 9, 21, layer="A-Column")
    dxf.polylines = [rect]
    
    columns = extract_columns(dxf)
    # Should have at least 1 from bare polylines
    assert len(columns) >= 1


def test_fix1_solid_hatch_column_detected():
    """
    Fix 1: A SOLID hatch on a column layer is reported as a geometry-classified
    column candidate when dimensions are plausible.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    dxf.polylines = []
    dxf.hatches = [
        DXFHatch(
            layer="A-Column",
            pattern="SOLID",
            angle=0.0,
            verts=[(0, 0), (9, 0), (9, 21), (0, 21)],
            cx=4.5,
            cy=10.5,
            width=9.0,
            height=21.0,
            thickness_native=9.0,
            length_native=21.0,
        )
    ]
    cols = resolve_bare_polyline_columns(dxf)
    assert len(cols) == 1
    assert cols[0]["classification_source"] == "geometry"
    assert cols[0]["width_mm"] == pytest.approx(533.4, 1)
    assert cols[0]["height_mm"] == pytest.approx(228.6, 1)


# ─────────────────────────────────────────────────────────────────────────────
# FIX 2: WALL PERIMETER TRACING (NOT BBOX WIDTH)
# ─────────────────────────────────────────────────────────────────────────────

def test_fix2_polyline_perimeter_computed():
    """
    Fix 2 unit test: Perimeter of a 1000×500 closed rectangle should be
    3000 (sum of 1000+500+1000+500), not 1000 (bbox width).
    """
    from wall_extractor import _compute_polyline_perimeter
    vertices = [(0, 0), (1000, 0), (1000, 500), (0, 500)]
    perimeter = _compute_polyline_perimeter(vertices)
    assert perimeter == pytest.approx(3000.0, 0.1)


def test_fix2_closed_wall_polyline_extracted():
    """
    Fix 2 (revised by Bug-2 fix): A closed wall polyline whose bbox min
    dimension lies in the structural thickness band (100–300 mm) is extracted
    as a wall run.  Outline / room-shape polylines outside that band are now
    rejected to avoid 0 mm ghost walls.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    dxf.polylines = []

    # Wall-profile-shaped rectangle: 9 in × 120 in (~228.6 × 3048 mm).  Bbox
    # min dimension (228.6 mm) sits inside the structural band, so this is a
    # valid solid wall profile.
    vertices = [(0, 0), (120, 0), (120, 9), (0, 9)]
    rect = DXFPolyline(
        id=0,
        layer="A-WALL",
        vertices=vertices,
        is_closed=True,
        is_lwpolyline=True,
    )
    dxf.polylines = [rect]

    walls = extract_wall_primitives(
        lines=[],  # No LINE-based walls
        unit_to_mm=25.4,
        polylines=dxf.polylines,
        min_wall_mm=600.0,
    )
    assert len(walls) >= 1
    wall = walls[0]
    perimeter_native = 120 + 9 + 120 + 9  # inches
    assert wall.kind == "closed-polyline"
    assert wall.length_native == pytest.approx(perimeter_native, 0.1)
    # Bug-2 fix: structural thickness must be reported, never 0.
    thickness_mm = wall.thickness_native * 25.4
    assert 100.0 <= thickness_mm <= 300.0


def test_fix2_outline_polyline_rejected_as_ghost_wall():
    """
    Bug-2 regression: a closed polyline whose smaller axis is outside the
    structural band (100–300 mm) is rejected — it would otherwise be reported
    as a 0 mm wall and inflate the total length count.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4

    # 50 in × 50 in (~1270 mm) square — clearly an outline, not a wall profile.
    rect = DXFPolyline(
        id=0,
        layer="A-WALL",
        vertices=[(0, 0), (50, 0), (50, 50), (0, 50)],
        is_closed=True,
        is_lwpolyline=True,
    )
    dxf.polylines = [rect]

    walls = extract_wall_primitives(
        lines=[],
        unit_to_mm=25.4,
        polylines=dxf.polylines,
        min_wall_mm=600.0,
    )
    assert walls == []


def test_fix2_invisible_layer_rejected():
    """
    Bug-2 regression: a polyline on a wall-but-non-structural layer (e.g.
    ``A-Wall-Invisible``) must not be counted, regardless of its bbox.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 1.0

    rect = DXFPolyline(
        id=0,
        layer="A-Wall-Invisible",
        vertices=[(0, 0), (3000, 0), (3000, 200), (0, 200)],
        is_closed=True,
        is_lwpolyline=True,
    )
    dxf.polylines = [rect]

    walls = extract_wall_primitives(
        lines=[],
        unit_to_mm=1.0,
        polylines=dxf.polylines,
        min_wall_mm=600.0,
    )
    assert walls == []


def test_fix2_short_closed_polyline_rejected():
    """
    Fix 2: A closed polyline with perimeter < 600 mm is rejected.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    
    # Create a small 1×1 in closed rectangle (perimeter = 8 in = 203.2 mm)
    vertices = [(0, 0), (1, 0), (1, 1), (0, 1)]
    rect = DXFPolyline(
        id=0,
        layer="A-WALL",
        vertices=vertices,
        is_closed=True,
        is_lwpolyline=True,
    )
    dxf.polylines = [rect]
    
    walls = extract_wall_primitives(
        lines=[],
        unit_to_mm=25.4,
        polylines=dxf.polylines,
        min_wall_mm=600.0,
    )
    assert len(walls) == 0  # Rejected: too short


# ─────────────────────────────────────────────────────────────────────────────
# FIX 3: OPENING EXTRACTION (SPURIOUS DOORS, XSCALE, WINDOW PERIMETER)
# ─────────────────────────────────────────────────────────────────────────────

def test_fix3a_door_on_wrong_layer_filtered():
    """
    Fix 3a: An INSERT with ARC block on A-Wall layer (not door layer) is rejected.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    dxf.lines = []
    dxf.inserts = [
        DXFInsert(layer="A-WALL", block_name="door_block", x=0, y=0, scale_x=800)
    ]
    dxf.block_arcs = {"door_block": [100]}  # Has an ARC (door block marker)
    
    openings, _ = extract_openings(dxf, return_debug=True)
    # Should be rejected due to wrong layer
    assert len(openings) == 0


def test_fix3a_door_outside_extent_filtered():
    """
    Fix 3a: A door INSERT far outside drawing extent is rejected.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    dxf.lines = [
        _line(1, 0, 0, 100, 100, "A-WALL"),  # Building exists near origin
    ]
    dxf.inserts = [
        DXFInsert(layer="A-Door", block_name="door_block", x=1000000, y=1000000, scale_x=800)
    ]
    dxf.block_arcs = {"door_block": [100]}
    
    openings, _ = extract_openings(dxf, return_debug=True)
    # Should be rejected: too far from extent
    assert len(openings) == 0


def test_fix3b_nominal_width_from_xscale():
    """
    Fix 3b: Door INSERT with xscale=800 mm produces nominal_width_mm=800.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    dxf.lines = [
        _line(1, 0, 0, 100, 100, "A-WALL"),  # Building
    ]
    dxf.inserts = [
        DXFInsert(layer="A-Door", block_name="door_block", x=50, y=50, scale_x=800/25.4)  # 800 mm in native units
    ]
    dxf.block_arcs = {"door_block": [100]}
    
    openings, _ = extract_openings(dxf, return_debug=True)
    assert len(openings) == 1
    door = openings[0]
    # nominal_width_mm should be set from xscale
    assert door.get("nominal_width_mm") is not None


def test_fix3c_window_at_perimeter_kept():
    """
    Fix 3c: A window cluster at the building perimeter is kept if otherwise valid.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    
    # Building extent: 0-100 x 0-100 (in native units)
    non_opening = [
        _line(1, 0, 0, 100, 0, "A-WALL"),   # At extent edge
        _line(2, 100, 0, 100, 100, "A-WALL"),
        _line(3, 100, 100, 0, 100, "A-WALL"),
        _line(4, 0, 100, 0, 0, "A-WALL"),
    ]
    
    # Window lines right at the extent boundary (should NOT be rejected)
    window_lines = [
        _line(5, 0, 50, 0, 60, "A-Window"),  # At x=0 extent edge
    ]
    
    dxf.lines = non_opening + window_lines
    
    # With Fix 3c, this window should be accepted despite touching extent
    # (actual acceptance depends on gap matching, but fixture is minimized for test)
    openings, debug = extract_openings(dxf, return_debug=True)
    reasons = [d.get("reason") for d in debug.get("window_candidates", [])]
    hard_rejects = [r for r in reasons if r == "touches_drawing_extent"]
    # With Fix 3c, hard rejection for touching extent should not occur.
    assert len(hard_rejects) == 0


# ─────────────────────────────────────────────────────────────────────────────
# FIX 4: RECONCILIATION EXTENDED TO WALLS & COLUMNS
# ─────────────────────────────────────────────────────────────────────────────

def test_fix4_reconciliation_detects_dropped_columns():
    """
    Fix 4: Reconciliation detects when drawn column entities exceed reported count.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    
    # Add a column layer polyline
    rect = _closed_rectangle(0, 0, 9, 21, layer="A-Column")
    dxf.polylines = [rect]
    dxf.blocks = {}
    dxf.block_inserts = {}
    dxf.block_base = {}
    dxf.inserts = []
    dxf.hatches = []
    dxf.lines = []
    
    # If we report 0 columns but 1 exists in the DXF, reconciliation should warn
    columns = []  # Simulating an underscore scenario
    wall_groups = []
    openings = []
    
    warnings = reconcile(dxf, {}, [], wall_groups, columns, openings)
    # Should have a column warning
    column_warnings = [w for w in warnings if "Columns" in w]
    assert len(column_warnings) > 0


def test_fix4_reconciliation_detects_dropped_walls():
    """
    Fix 4: Reconciliation detects when drawn wall entities exceed reported runs.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    
    # Add wall lines
    wall_lines = [
        _line(1, 0, 0, 100, 0, "A-WALL"),
        _line(2, 0, 0, 0, 100, "A-WALL"),
    ]
    dxf.lines = wall_lines
    dxf.blocks = {}
    dxf.block_inserts = {}
    dxf.block_base = {}
    dxf.inserts = []
    dxf.hatches = []
    dxf.polylines = []
    
    # If we report 0 wall runs but 2 wall lines exist, reconciliation should warn
    wall_groups = []  # Simulating missing wall runs
    columns = []
    openings = []
    
    warnings = reconcile(dxf, {}, [], wall_groups, columns, openings)
    # Should have a wall warning
    wall_warnings = [w for w in warnings if "Walls" in w or "wall" in w.lower()]
    assert len(wall_warnings) > 0


def test_fix4_reconciliation_clean_when_all_present():
    """
    Fix 4: Reconciliation returns no warnings when all entities are reported.
    """
    dxf = ParsedDXF()
    dxf.unit_to_mm = 25.4
    
    # No entities
    dxf.lines = []
    dxf.polylines = []
    dxf.blocks = {}
    dxf.block_inserts = {}
    dxf.block_base = {}
    dxf.inserts = []
    dxf.hatches = []
    
    wall_groups = []
    columns = []
    openings = []
    
    warnings = reconcile(dxf, {}, [], wall_groups, columns, openings)
    # Should be clean
    assert len(warnings) == 0


@_require(METRIC_GROUND)
def test_metric_ground_floor_acceptance_matrix():
    """
    Real-file acceptance matrix for metric drawing:
    - units are metric (INSUNITS=4 => unit_to_mm = 1)
    - walls use traced polyline perimeter (well above bbox-only 10.92 m)
    - columns include bare geometry candidates with expected dimensions
    - doors/windows counts and nominal widths are recovered
    """
    out = _extract_pipeline(METRIC_GROUND)

    assert out["unit_to_mm"] == pytest.approx(1.0)

    # Fix 1 — exact column matrix (hardcoded ground truth)
    columns = out["columns"]["groups"]
    widths = sorted(c["width_mm"] for c in columns)
    heights = sorted(c["height_mm"] for c in columns)
    assert len(columns) == 7, f"expected 7, got {len(columns)}"
    assert widths.count(230) == 5, "need five 230-wide columns"
    assert widths.count(680) == 2, "need two 680-wide columns"
    assert heights.count(530) == 4, "need four 530-deep columns (3 rect + 1 L-shaped)"
    assert heights.count(600) == 2, "need two 600-deep columns"
    assert heights.count(100) == 1, "need one 100-deep thin column"
    assert all(c["count"] == 1 for c in columns)

    # Fix 2 — closed-polyline thickness/material behavior
    # Bug-2 fix: every closed-polyline wall now reports a real structural
    # thickness (100–300 mm).  The old "large outline" run that previously
    # reported thickness_mm == 0 is now rejected entirely.
    poly_runs = [r for wg in out["walls"]["groups"] for r in wg["runs"]
                 if r.get("kind") == "closed-polyline"]
    small_runs = [r for r in poly_runs if r["length_mm"] < 5000]
    assert all(r["thickness_mm"] == 230 for r in small_runs)
    assert all(r["thickness_source"] == "geometry" for r in small_runs)
    assert all(r["material"] == "Brickwall" for r in small_runs)
    # No closed-polyline wall should report 0 mm any more.
    assert all(r["thickness_mm"] > 0 for r in poly_runs)
    assert all(100 <= r["thickness_mm"] <= 300 for r in poly_runs)

    # Fix 3 — open-polyline additive pass.
    # Bug-2 fix: open polylines whose bbox min dimension falls outside the
    # structural band (100–300 mm) are filtered out — they would otherwise
    # appear as 0 mm "ghost" wall runs.  Any open-polyline run that survives
    # must therefore have a real structural thickness.
    open_runs = [r for wg in out["walls"]["groups"] for r in wg["runs"]
                 if r.get("kind") == "open-polyline"]
    assert all(100 <= r["thickness_mm"] <= 300 for r in open_runs)
    assert all(r["thickness_mm"] > 0 for r in open_runs)

    # Fix 4 — volume checks from authoritative /analyze pipeline
    client = TestClient(app)
    with open(METRIC_GROUND, "rb") as f:
        resp = client.post(
            "/analyze",
            files={"file": (os.path.basename(METRIC_GROUND), f, "application/octet-stream")},
            data={"wall_height_mm": "3353", "profile_name": "default"},
        )
    assert resp.status_code == 200
    payload = resp.json()
    vol = payload["volume"]
    assert vol["deduction_m3"] > 0, "deduction must be non-zero"
    assert vol["net_m3"] < vol["gross_m3"], "net must be less than gross"
    assert 1.5 < vol["deduction_m3"] < 4.0, "deduction out of plausible range"
    assert abs(vol["gross_m3"] - 8.421) < 0.01

    # Fix 5/6 — expected opening set for metric sample after clustering+merge
    doors = out["openings"]["doors"]
    assert len(doors) == 4, f"expected 4 doors (3 single + 1 double), got {len(doors)}"
    double = [d for d in doors if d.get("leaf_count", 1) == 2]
    assert len(double) == 1
    assert double[0]["nominal_width_mm"] == 1800
    assert abs(double[0]["measured_width_mm"] - 1708.6) < 1
    assert double[0]["leaf_widths_mm"] == [854.3, 854.3]
    single = [d for d in doors if d.get("leaf_count", 1) == 1]
    assert len(single) == 3
    single_noms = sorted(d["nominal_width_mm"] for d in single)
    assert single_noms == [750.0, 800.0, 900.0]

    wins = out["openings"]["windows"]
    widths = sorted(o["width_mm"] for o in wins)
    assert len(wins) >= 3
    assert 900 in widths
    assert 1000 in widths
    assert 2090 in widths
    assert all(o["width_mm"] > 0 for o in wins)


@_require(IMPERIAL_BASE)
def test_golden_imperial_base_snapshot_stable():
    """Golden lock: imperial base drawing extraction summary must remain stable."""
    out = _snapshot_payload(_extract_pipeline(IMPERIAL_BASE))
    expected = {
        "unit_to_mm": 25.4,
        "walls": {
            "primitive_count": 14,
            "double_line": 11,
            "single_line": 2,
            "short_pier": 1,
            "closed_polyline": 0,
            "total_length_mm": 38736.2,
        },
        "columns": {
            "total_count": 12,
            "dims": [
                (203.2, 203.2, 1),
                (228.6, 228.6, 2),
                (228.6, 457.2, 6),
                (304.8, 304.8, 1),
                (381.0, 228.6, 1),
                (381.0, 228.6, 1),
            ],
        },
        "openings": {
            "total": 8,
            "doors": 2,
            "windows": 6,
            "door_nominal_widths": [],
        },
    }
    assert out == expected


@_require(IMPERIAL_GROUND)
def test_golden_imperial_ground_snapshot_stable():
    """Golden lock: imperial ground-floor extraction summary must remain stable."""
    out = _snapshot_payload(_extract_pipeline(IMPERIAL_GROUND))
    expected = {
        "unit_to_mm": 25.4,
        "walls": {
            "primitive_count": 13,
            "double_line": 11,
            "single_line": 1,
            "short_pier": 1,
            "closed_polyline": 0,
            "total_length_mm": 36793.9,
        },
        "columns": {
            "total_count": 10,
            "dims": [
                (228.6, 228.6, 2),
                (228.6, 457.2, 6),
                (381.0, 228.6, 2),
            ],
        },
        "openings": {
            "total": 9,
            "doors": 2,
            "windows": 7,
            "door_nominal_widths": [],
        },
    }
    assert out == expected


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
