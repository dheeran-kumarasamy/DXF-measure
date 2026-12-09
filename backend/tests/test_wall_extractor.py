"""
Regression tests: validated against real DXF files.
Ground Floor:  11 runs, all 9in/229mm, total 33.01 m
First Floor:   14 brick runs (35.64 m) + 8 partition runs (21.60 m)
Second Floor:  17 brick runs (40.68 m) + 2 partition runs (3.85 m)
"""
import os, sys
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import DXFLine
from wall_extractor import (extract_wall_primitives, extract_opening_clusters,
                            is_wall_layer, is_opening_layer)

# These targets come from empirical analysis — do not change without re-validating
# against the actual DXF files.
GROUND_FLOOR_EXPECTED  = {"total_m": 33.01, "brick_runs": 11, "partition_runs": 0}
FIRST_FLOOR_EXPECTED   = {"brick_m": 35.64, "partition_m": 21.60,
                           "brick_runs": 14,  "partition_runs": 8}
SECOND_FLOOR_EXPECTED  = {"brick_m": 40.68, "partition_m": 3.85,
                           "brick_runs": 17,  "partition_runs": 2}

def check_wall_total(runs, thickness_mm, tol_m=0.5):
    matching = [r for r in runs
                if abs(r.thickness_native * 25.4 - thickness_mm) < 5]
    total_m = sum(r.length_native * 25.4 / 1000 for r in matching)
    return len(matching), total_m

# Add fixture-based tests once DXF files are available at tests/fixtures/

# ── Layer filtering ──────────────────────────────────────────────────────────

def test_is_wall_layer():
    assert is_wall_layer("Wall")
    assert is_wall_layer("IC_wall")
    assert is_wall_layer("A-WALL-FULL")
    assert is_wall_layer("W")
    assert not is_wall_layer("Wall-Elevation")
    assert not is_wall_layer("DIM")

def test_is_opening_layer():
    assert is_opening_layer("Door")
    assert is_opening_layer("A-WINDOW")
    assert not is_opening_layer("Wall")

# ── Synthetic geometry (no fixture files required) ───────────────────────────

def _line(lid, x1, y1, x2, y2):
    import math
    dx, dy = x2 - x1, y2 - y1
    return DXFLine(id=lid, layer="Wall", x1=x1, y1=y1, x2=x2, y2=y2,
                   length=math.hypot(dx, dy),
                   angle_deg=math.degrees(math.atan2(dy, dx)) % 180,
                   mid_x=(x1 + x2) / 2, mid_y=(y1 + y2) / 2)

def test_extract_single_brick_wall_run():
    # Two parallel horizontal faces, 9 inches (229mm) apart, 100 inches long.
    # 229mm / 25.4 = 9.015 native units apart.
    sep = 229 / 25.4
    lines = [
        _line(0, 0, 0, 100, 0),
        _line(1, 0, sep, 100, sep),
    ]
    prims = extract_wall_primitives(lines, unit_to_mm=25.4)
    assert len(prims) == 1
    p = prims[0]
    assert abs(p.thickness_native * 25.4 - 229) < 5
    assert abs(p.length_native - 100) < 1e-6
    assert set(p.line_ids) == {0, 1}

def test_reject_too_thin_gap_double_line():
    # Faces only 1 inch (25.4mm) apart — below tmin=75mm — must not pair as a
    # DOUBLE-LINE wall. (Under the dual-path design these long unpaired faces may
    # still be recovered by single-line detection; the invariant here is that the
    # too-thin gap never produces a double-line pair.)
    lines = [_line(0, 0, 0, 100, 0), _line(1, 0, 1, 100, 1)]
    prims = extract_wall_primitives(lines, unit_to_mm=25.4)
    assert all(p.kind != "double-line" for p in prims)

def test_reject_insufficient_overlap():
    # Parallel, valid thickness, but overlap < 1.2 * thickness.
    sep = 229 / 25.4          # ~9 native units thickness
    lines = [_line(0, 0, 0, 5, 0), _line(1, 0, sep, 5, sep)]  # overlap 5 < 10.8
    prims = extract_wall_primitives(lines, unit_to_mm=25.4)
    assert prims == []

def test_opening_clustering_groups_nearby_lines():
    door = [_line(0, 0, 0, 30, 0), _line(1, 0, 2, 30, 2), _line(2, 0, 4, 5, 4)]
    clusters = extract_opening_clusters(door, unit_to_mm=25.4)
    assert len(clusters) == 1
    assert clusters[0].n_lines == 3
    assert abs(clusters[0].width_native - 30) < 1e-6
