"""
Regression tests for 04__Second_Floor.dxf bug fixes.

The fixture is optional in-repo; tests skip cleanly unless the file is present
at SECOND_FLOOR_DXF or DXF_SAMPLE_DIR/04__Second_Floor.dxf.
"""
import os
import sys
from collections import defaultdict

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import parse_dxf
from wall_extractor import (
    extract_wall_primitives,
    build_wall_records,
    is_wall_layer,
    derive_wall_gaps,
)
from opening_extractor import extract_openings, MAX_WINDOW_MM
from schedule_parser import parse_opening_schedule
from material_profile import DEFAULT_PROFILE


SAMPLE_DIR = os.environ.get("DXF_SAMPLE_DIR", r"C:\Users\230246\Downloads")
SECOND_FLOOR = os.environ.get(
    "SECOND_FLOOR_DXF",
    os.path.join(SAMPLE_DIR, "04__Second_Floor.dxf"),
)


requires_second_floor = pytest.mark.skipif(
    not os.path.exists(SECOND_FLOOR),
    reason=f"second-floor DXF not found: {SECOND_FLOOR}",
)


def _run_second_floor():
    dxf = parse_dxf(SECOND_FLOOR)
    u2mm = dxf.unit_to_mm

    wall_lines = [l for l in dxf.lines if is_wall_layer(l.layer)]
    primitives = extract_wall_primitives(wall_lines, unit_to_mm=u2mm)
    wall_gaps = derive_wall_gaps(wall_lines, unit_to_mm=u2mm)
    wall_records = build_wall_records(primitives, DEFAULT_PROFILE, u2mm)

    schedule = parse_opening_schedule(dxf.texts)
    openings = extract_openings(dxf, schedule, wall_gaps=wall_gaps)
    return wall_records, openings, wall_gaps


@requires_second_floor
def test_wall_run_dedup_on_shared_face_line():
    wall_records, _, _ = _run_second_floor()

    # No two runs may share a source line_id after shared-face dedup.
    owner = defaultdict(set)
    for rec in wall_records:
        for lid in rec.get("line_ids", []):
            owner[lid].add(rec.get("run_id"))
    assert all(len(v) == 1 for v in owner.values())

    # Specific bug: lines 97/98/99 should yield exactly one run.
    runs_with_97 = [r for r in wall_records if 97 in (r.get("line_ids") or [])]
    assert len(runs_with_97) == 1
    run = runs_with_97[0]
    assert 98 in run.get("line_ids", [])
    assert 99 in run.get("line_ids", [])
    assert abs((run.get("length_mm") or 0) - 5513.6) <= 1.0
    assert abs((run.get("thickness_mm") or 0) - 228.6) <= 5.0


@requires_second_floor
def test_opening_filters_remove_phantom_windows_keep_real_clusters_and_doors():
    _, openings, wall_gaps = _run_second_floor()

    widths = [
        float(o.get("measured_width_mm") or o.get("width_mm") or 0)
        for o in openings
    ]
    widths = [w for w in widths if w > 0]

    # Sanity cap holds globally.
    assert all(w <= MAX_WINDOW_MM + 1e-6 for w in widths)

    # Confirmed false positives are gone.
    for bad in (19401.5, 5435.6, 2133.6, 1557.2):
        assert not any(abs(w - bad) <= 50.0 for w in widths)

    # Independent gap detector should produce both horizontal + vertical gaps.
    assert len(wall_gaps) >= 12
    vertical = [g for g in wall_gaps if abs((g.get("axis_angle_deg") or 0.0) - 90.0) <= 5.0]
    assert len(vertical) > 0

    # Gap widths required by the regression case.
    gap_widths = [float(g.get("width_mm") or 0.0) for g in wall_gaps]
    for expected in (2438.4, 3048.0, 609.6):
        assert any(abs(w - expected) <= 120.0 for w in gap_widths)

    windows = [o for o in openings if o.get("type") == "window"]
    assert 4 <= len(windows) <= 6

    high = [o for o in windows if o.get("confidence") == "high"]
    medium = [o for o in windows if o.get("confidence") == "medium"]
    assert len(high) >= 3
    assert len(medium) >= 2

    # Genuine window widths survive.
    for good in (609.6, 2438.4, 2448.9, 3048.0):
        assert any(abs(w - good) <= 120.0 for w in widths)

    # Stricter exclusions remain rejected.
    for bad in (19401.5, 5435.6, 5854.5, 2133.6, 1557.2, 1632.1):
        assert not any(abs(w - bad) <= 50.0 for w in widths)

    # Opening count should stay tight after filtering.
    assert len(openings) < 14

    # Door INSERT path non-regression: keep all three Door 4' blocks.
    door_4 = [o for o in openings if o.get("block") == "Door 4'"]
    assert len(door_4) == 3
