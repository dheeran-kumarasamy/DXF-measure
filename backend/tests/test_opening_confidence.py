import math
import os
import sys
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import DXFLine
from opening_extractor import extract_openings
from wall_extractor import derive_wall_gaps


def _line(lid, layer, x1, y1, x2, y2):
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


def test_derive_wall_gaps_finds_both_orientations():
    wall_lines = [
        _line(1, "IC_wall", 0, 0, 20, 0),
        _line(2, "IC_wall", 25, 0, 50, 0),
        _line(3, "IC_wall", 100, 0, 100, 20),
        _line(4, "IC_wall", 100, 25, 100, 50),
    ]
    gaps = derive_wall_gaps(wall_lines, unit_to_mm=25.4, gap_min_mm=80.0, gap_max_mm=2000.0)
    assert len(gaps) >= 2
    assert any(abs((g.get("axis_angle_deg") or 0.0) - 0.0) <= 1.0 for g in gaps)
    assert any(abs((g.get("axis_angle_deg") or 0.0) - 90.0) <= 1.0 for g in gaps)


def test_window_single_line_requires_gap_match():
    win_line = _line(10, "Window", 0, 0, 24, 0)
    context = _line(99, "IC_wall", -200, -200, 200, -200)
    context2 = _line(100, "IC_wall", -200, 200, 200, 200)
    dxf = SimpleNamespace(lines=[win_line, context, context2], inserts=[], block_arcs={})

    openings = extract_openings(dxf, schedule=[], wall_gaps=[])
    assert not any(o.get("type") == "window" for o in openings)

    wall_gaps = [{
        "id": "G1",
        "axis_angle_deg": 0.0,
        "x1_mm": 0.0,
        "y1_mm": 0.0,
        "x2_mm": 609.6,
        "y2_mm": 0.0,
        "width_mm": 609.6,
    }]
    openings = extract_openings(dxf, schedule=[], wall_gaps=wall_gaps)
    windows = [o for o in openings if o.get("type") == "window"]
    assert len(windows) == 1
    assert windows[0].get("confidence") == "high"
    assert windows[0].get("gap_id") == "G1"


def test_window_parallel_cluster_can_be_medium_without_gap():
    l1 = _line(20, "Window", 0, 0, 24, 0)
    l2 = _line(21, "Window", 0, 6, 24, 6)
    context = _line(199, "IC_wall", -200, -200, 200, -200)
    context2 = _line(200, "IC_wall", -200, 200, 200, 200)
    dxf = SimpleNamespace(lines=[l1, l2, context, context2], inserts=[], block_arcs={})

    openings = extract_openings(dxf, schedule=[], wall_gaps=[])
    windows = [o for o in openings if o.get("type") == "window"]
    assert len(windows) == 1
    assert windows[0].get("confidence") == "medium"
    assert windows[0].get("gap_id") is None
