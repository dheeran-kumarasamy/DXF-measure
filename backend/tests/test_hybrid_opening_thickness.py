"""Focused tests for geometric host-wall association and /analyze hybrid thickness."""
import os
import sys

from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main
from opening_extractor import associate_opening_host_walls
from volume_calculator import calculate_net_volume, MM3_TO_M3


def _wall_run(
    run_id,
    x1_mm,
    y1_mm,
    x2_mm,
    y2_mm,
    thickness_mm,
    thickness_source="geometry",
    kind="double-line",
):
    return {
        "run_id": run_id,
        "kind": kind,
        "x1_mm": x1_mm,
        "y1_mm": y1_mm,
        "x2_mm": x2_mm,
        "y2_mm": y2_mm,
        "thickness_mm": thickness_mm,
        "thickness_source": thickness_source,
    }


def test_host_wall_associates_229_and_152_walls():
    wall_runs = [
        _wall_run(0, 0.0, 0.0, 8000.0, 0.0, 229.0),
        _wall_run(1, 0.0, 4000.0, 5000.0, 4000.0, 152.0),
    ]
    openings = [
        {"type": "window", "x_mm": 3000.0, "y_mm": 0.0, "width_mm": 1200.0, "measured_width_mm": 1200.0, "axis_deg": 0.0},
        {"type": "window", "x_mm": 2500.0, "y_mm": 4000.0, "width_mm": 1000.0, "measured_width_mm": 1000.0, "axis_deg": 0.0},
    ]
    associate_opening_host_walls(openings, wall_runs)
    assert openings[0]["wall_thickness_mm"] == 229.0
    assert openings[0]["host_wall_ambiguous"] is False
    assert openings[1]["wall_thickness_mm"] == 152.0
    assert openings[1]["host_wall_ambiguous"] is False


def test_host_wall_ambiguous_corner_falls_back_to_dominant():
    wall_runs = [
        _wall_run(0, 0.0, 0.0, 10000.0, 0.0, 229.0),
        _wall_run(1, 0.0, 0.0, 0.0, 2000.0, 152.0),
    ]
    # Door hinge placed right at corner junction without gap orientation -> ambiguous.
    openings = [
        {"type": "door", "x_mm": 0.0, "y_mm": 0.0, "width_mm": 900.0, "measured_width_mm": 900.0, "assumed_height_mm": 2100.0},
    ]
    associate_opening_host_walls(openings, wall_runs)
    assert "wall_thickness_mm" not in openings[0]
    assert openings[0]["host_wall_ambiguous"] is True

    wall_groups = [
        {"material": "Brickwall", "thickness_mm": 229.0, "total_length_mm": 10000.0, "segment_count": 1},
        {"material": "RC Wall", "thickness_mm": 152.0, "total_length_mm": 2000.0, "segment_count": 1},
    ]
    vol = calculate_net_volume(wall_groups, openings, wall_height_mm=3000.0)
    assert vol.deduction_thickness_source == "dominant_wall"
    assert vol.opening_deduction_total_m3 == round(900.0 * 229.0 * 2100.0 * MM3_TO_M3, 3)


def test_unassociated_distant_opening_uses_dominant_wall():
    wall_runs = [
        _wall_run(0, 0.0, 0.0, 8000.0, 0.0, 229.0),
    ]
    openings = [
        {"type": "window", "x_mm": 3000.0, "y_mm": 2500.0, "width_mm": 1200.0, "measured_width_mm": 1200.0, "axis_deg": 0.0},
    ]
    associate_opening_host_walls(openings, wall_runs)
    assert "wall_thickness_mm" not in openings[0]
    assert openings[0]["host_wall_ambiguous"] is False

    wall_groups = [
        {"material": "RC Wall", "thickness_mm": 152.0, "total_length_mm": 12000.0, "segment_count": 1},
        {"material": "Brickwall", "thickness_mm": 229.0, "total_length_mm": 8000.0, "segment_count": 1},
    ]
    vol = calculate_net_volume(wall_groups, openings, wall_height_mm=3000.0)
    assert vol.deduction_thickness_source == "dominant_wall"
    assert vol.opening_deduction_total_m3 == round(1200.0 * 152.0 * 1200.0 * MM3_TO_M3, 3)


def test_single_line_default_wall_not_treated_as_geometry_host():
    wall_runs = [
        _wall_run(0, 0.0, 0.0, 8000.0, 0.0, 228.6, thickness_source="default", kind="single-line"),
    ]
    openings = [
        {"type": "window", "x_mm": 3000.0, "y_mm": 0.0, "width_mm": 1200.0, "measured_width_mm": 1200.0, "axis_deg": 0.0},
    ]
    associate_opening_host_walls(openings, wall_runs)
    assert "wall_thickness_mm" not in openings[0]


def test_analyze_end_to_end_mixed_host_walls():
    # Build a synthetic metric DXF with a 229 mm wall (bottom) and a 152 mm wall (top),
    # each containing a double-line window symbol directly over the wall.
    dxf_content = "\n".join([
        "0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC",
        "0", "SECTION", "2", "ENTITIES",
        # 229 mm wall: y=0 and y=229, x=0..6000 (centreline y=114.5)
        "0", "LINE", "8", "Wall", "10", "0", "20", "0", "11", "6000", "21", "0",
        "0", "LINE", "8", "Wall", "10", "0", "20", "229", "11", "6000", "21", "229",
        # 152 mm wall: y=4000 and y=4152, x=0..4000 (centreline y=4076)
        "0", "LINE", "8", "Wall", "10", "0", "20", "4000", "11", "4000", "21", "4000",
        "0", "LINE", "8", "Wall", "10", "0", "20", "4152", "11", "4000", "21", "4152",
        # Window 1 on 229 mm wall: x=2000..3200, y=50 and y=180
        "0", "LINE", "8", "A-Window", "10", "2000", "20", "50", "11", "3200", "21", "50",
        "0", "LINE", "8", "A-Window", "10", "2000", "20", "180", "11", "3200", "21", "180",
        # Window 2 on 152 mm wall: x=1500..2500, y=4040 and y=4110
        "0", "LINE", "8", "A-Window", "10", "1500", "20", "4040", "11", "2500", "21", "4040",
        "0", "LINE", "8", "A-Window", "10", "1500", "20", "4110", "11", "2500", "21", "4110",
        "0", "ENDSEC", "0", "EOF", "",
    ]).encode("utf-8")

    client = TestClient(main.app)
    resp = client.post(
        "/analyze",
        files={"file": ("mixed_walls.dxf", dxf_content, "application/dxf")},
        data={"wall_height_mm": "3000"},
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    ops = payload["openings"]
    assert len(ops) == 2

    by_width = {round(o["width_mm"]): o for o in ops}
    assert by_width[1200]["wall_thickness_mm"] == 229.0
    assert by_width[1200]["deduction_thickness_mm"] == 229.0
    assert by_width[1200]["deduction_thickness_source"] == "geometry"

    assert by_width[1000]["wall_thickness_mm"] == 152.0
    assert by_width[1000]["deduction_thickness_mm"] == 152.0
    assert by_width[1000]["deduction_thickness_source"] == "geometry"

    expected_ded = round(((1200 * 229.0 * 1200) + (1000 * 152.0 * 1200)) * MM3_TO_M3, 3)
    assert payload["volume"]["deduction_m3"] == expected_ded
    assert payload["volume"]["deduction_thickness_source"] == "geometry"
    assert payload["volume"]["deduction_thickness_mm"] is None
