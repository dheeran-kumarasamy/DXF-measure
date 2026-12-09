"""
Deterministic volume-calculator tests. No API, no fixtures.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from volume_calculator import calculate_net_volume, MM3_TO_M3


def test_single_wall_gross_volume():
    # 10 m wall (10000mm) × 229mm thick × 3000mm high
    walls = [{"material": "Brickwall", "thickness_mm": 229,
              "total_length_mm": 10000, "segment_count": 1,
              "classification_source": "profile"}]
    res = calculate_net_volume(walls, [], wall_height_mm=3000)
    expected = 10000 * 229 * 3000 * MM3_TO_M3
    assert abs(res.gross_total_m3 - round(expected, 3)) < 1e-3
    assert res.net_total_m3 == res.gross_total_m3   # no openings
    assert res.opening_count == 0


def test_opening_deduction_applied():
    walls = [{"material": "Brickwall", "thickness_mm": 229,
              "total_length_mm": 10000, "segment_count": 1,
              "classification_source": "profile"}]
    openings = [
        {"type": "door",   "width_mm": 900,  "assumed_height_mm": 2100},
        {"type": "window", "width_mm": 1200, "assumed_height_mm": 1200},
    ]
    res = calculate_net_volume(walls, openings, wall_height_mm=3000)

    deduction_mm3 = (900 * 229 * 2100) + (1200 * 229 * 1200)
    expected_deduction = round(deduction_mm3 * MM3_TO_M3, 3)
    assert abs(res.opening_deduction_total_m3 - expected_deduction) < 1e-3
    assert res.opening_count == 2
    assert res.net_total_m3 < res.gross_total_m3


def test_vent_not_deducted():
    walls = [{"material": "Brickwall", "thickness_mm": 229,
              "total_length_mm": 5000, "segment_count": 1,
              "classification_source": "profile"}]
    openings = [{"type": "vent", "width_mm": 300, "assumed_height_mm": 300}]
    res = calculate_net_volume(walls, openings, wall_height_mm=3000)
    assert res.opening_deduction_total_m3 == 0.0
    assert res.opening_count == 0


def test_dominant_thickness_used_for_openings():
    # Longer wall (RC, 152mm) dominates; opening deducts against 152mm.
    walls = [
        {"material": "Brickwall", "thickness_mm": 229,
         "total_length_mm": 2000, "segment_count": 1, "classification_source": "profile"},
        {"material": "RC Wall", "thickness_mm": 152,
         "total_length_mm": 20000, "segment_count": 1, "classification_source": "profile"},
    ]
    openings = [{"type": "door", "width_mm": 1000, "assumed_height_mm": 2100}]
    res = calculate_net_volume(walls, openings, wall_height_mm=3000)
    expected = round(1000 * 152 * 2100 * MM3_TO_M3, 3)
    assert abs(res.opening_deduction_total_m3 - expected) < 1e-3


def test_warnings_passed_through():
    res = calculate_net_volume([], [], wall_height_mm=3000,
                               warnings=["test warning"])
    assert res.reconciliation_warnings == ["test warning"]
