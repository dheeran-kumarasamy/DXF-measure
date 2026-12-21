"""Unit tests covering multi-vertex wall polyline decomposition, polyline wall extent,
large two-layer glazing, door/bay opening reconciliation, and legend notice separation."""
from __future__ import annotations

import math
import os
import sys

from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main
from dxf_parser import DXFInsert, DXFLine, DXFPolyline, ParsedDXF
from opening_extractor import extract_openings, physical_opening_count
from reconcile import reconcile
from wall_extractor import (
    collect_wall_gap_lines,
    derive_wall_gaps,
    extract_wall_primitives,
    is_wall_layer,
)


def _line(lid: int, x1: float, y1: float, x2: float, y2: float, layer: str = "A-Wall") -> DXFLine:
    dx, dy = x2 - x1, y2 - y1
    return DXFLine(
        id=lid,
        layer=layer,
        x1=x1,
        y1=y1,
        x2=x2,
        y2=y2,
        length=math.hypot(dx, dy),
        angle_deg=math.degrees(math.atan2(dy, dx)) % 180.0,
        mid_x=(x1 + x2) / 2.0,
        mid_y=(y1 + y2) / 2.0,
    )


def test_multivertex_wall_polyline_pairs_opposite_faces_and_excludes_stubs():
    # L-shaped closed wall polygon (230 mm thick limbs spanning > 3000 mm overall)
    l_poly = DXFPolyline(
        id=204,
        layer="A-Wall",
        is_closed=True,
        is_lwpolyline=True,
        vertices=[
            (0.0, 0.0),
            (4000.0, 0.0),
            (4000.0, 230.0),
            (230.0, 230.0),
            (230.0, 3000.0),
            (0.0, 3000.0),
        ],
    )
    # Isolated unpaired 279 mm titleblock/stub line far away on A-Wall
    stub = _line(147, 15000.0, 0.0, 15000.0, 279.3, "A-Wall")
    dxf = ParsedDXF()
    dxf.unit_to_mm = 1.0
    dxf.polylines = [l_poly]
    dxf.lines = [stub]

    wall_lines = [l for l in dxf.lines if is_wall_layer(l.layer)]
    prims = extract_wall_primitives(wall_lines, unit_to_mm=1.0, polylines=dxf.polylines)

    assert len(prims) >= 2
    assert all(p.kind == "polyline-double-line" for p in prims)
    assert all(abs(p.thickness_native - 230.0) < 1e-6 for p in prims)
    assert all(204 in p.poly_ids for p in prims)

    from wall_extractor import build_wall_records, group_walls_by_material
    from material_profile import DEFAULT_PROFILE

    recs = build_wall_records(prims, DEFAULT_PROFILE, 1.0)
    groups = group_walls_by_material(recs)
    assert reconcile(dxf, None, [], groups, [], []) == []
    assert main._unconsumed_wall_warnings(dxf, recs) == []


def test_windows_inside_polyline_wing_not_rejected_as_outside_extent():
    # Put 4+ unrelated A-Wall lines on Right wing while Left wing is a closed polyline
    left_wall_poly = DXFPolyline(
        id=1,
        layer="A-Wall",
        is_closed=True,
        is_lwpolyline=True,
        vertices=[
            (0.0, 0.0),
            (230.0, 0.0),
            (230.0, 1000.0),
            (0.0, 1000.0),
        ],
    )
    left_wall_poly_top = DXFPolyline(
        id=2,
        layer="A-Wall",
        is_closed=True,
        is_lwpolyline=True,
        vertices=[
            (0.0, 2000.0),
            (230.0, 2000.0),
            (230.0, 3500.0),
            (0.0, 3500.0),
        ],
    )
    # 4 lines on Right wing (> 10m away)
    right_lines = [
        _line(10, 12000.0, 0.0, 15000.0, 0.0),
        _line(11, 12000.0, 230.0, 15000.0, 230.0),
        _line(12, 12000.0, 3000.0, 15000.0, 3000.0),
        _line(13, 12000.0, 3230.0, 15000.0, 3230.0),
    ]
    # Two-layer 1000 mm window on Left polyline wing + 4930 mm two-layer glazing on Left wing
    win_lines = [
        _line(20, 0.0, 1000.0, 0.0, 2000.0, "A-Window Opening"),
        _line(21, 115.0, 1000.0, 115.0, 2000.0, "A-Glass"),
        _line(22, 135.0, 1000.0, 135.0, 2000.0, "A-Glass"),
        _line(23, 230.0, 1000.0, 230.0, 2000.0, "A-Window Opening"),
        _line(30, 5000.0, 0.0, 5000.0, 4930.0, "A-Window Opening"),
        _line(31, 5105.0, 0.0, 5105.0, 4930.0, "A-Glass"),
        _line(32, 5125.0, 0.0, 5125.0, 4930.0, "A-Glass"),
        _line(33, 5230.0, 0.0, 5230.0, 4930.0, "A-Window Opening"),
    ]
    dxf = ParsedDXF()
    dxf.unit_to_mm = 1.0
    dxf.polylines = [left_wall_poly, left_wall_poly_top]
    dxf.lines = right_lines + win_lines

    gap_lines = collect_wall_gap_lines(right_lines, dxf.polylines, 1.0)
    gaps = derive_wall_gaps(gap_lines, unit_to_mm=1.0)
    openings, dbg = extract_openings(
        dxf,
        wall_gaps=gaps,
        wall_lines=right_lines,
        wall_polylines=dxf.polylines,
        return_debug=True,
    )
    widths = sorted(o["measured_width_mm"] for o in openings)
    assert widths == [1000.0, 4930.0], f"unexpected widths={widths}, debug={dbg}"


def test_double_leaf_door_and_wall_layer_block_reconcile_cleanly():
    dxf = ParsedDXF()
    dxf.unit_to_mm = 1.0
    dxf.block_arcs = {"D_BLK": [1.0], "STOVE": [41.2, 41.2, 41.2, 41.2]}
    dxf.inserts = [
        DXFInsert(id=1, layer="A-Doors", block_name="D_BLK", x=100.0, y=100.0, scale_x=900.0),
        DXFInsert(id=2, layer="A-Doors", block_name="D_BLK", x=260.0, y=100.0, scale_x=-900.0),
        # Non-door block placed on A-Wall with fixture arcs must not trigger phantom opening drop
        DXFInsert(id=3, layer="A-Wall", block_name="STOVE", x=500.0, y=500.0, scale_x=1.0),
    ]
    assert physical_opening_count(dxf) == 1
    openings = extract_openings(dxf)
    assert len(openings) == 1
    assert openings[0]["leaf_count"] == 2
    assert reconcile(dxf, None, [], [], [], openings) == []


def test_legend_notice_is_not_in_integrity_reconciliation_warnings(monkeypatch):
    monkeypatch.setenv("AUTH_ENABLED", "false")
    monkeypatch.setenv("AUTH_REQUIRED", "false")
    dxf_content = "\n".join([
        "0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC",
        "0", "SECTION", "2", "ENTITIES",
        "0", "LINE", "8", "A-Wall", "10", "0", "20", "0", "11", "3000", "21", "0",
        "0", "LINE", "8", "A-Wall", "10", "0", "20", "230", "11", "3000", "21", "230",
        "0", "ENDSEC", "0", "EOF", "",
    ]).encode("utf-8")

    with TestClient(main.app) as client:
        resp = client.post(
            "/analyze",
            files={"file": ("clean_no_legend.dxf", dxf_content, "application/dxf")},
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["reconciliation_warnings"] == []
    assert body["legend_status"]["present"] is False
    assert "Legend not detected" in (body["legend_status"].get("message") or "")
