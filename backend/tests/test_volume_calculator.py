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


def test_host_wall_thickness_229_used_over_dominant_and_profile():
    # Dominant wall is 152 mm, profile default is 230 mm, but opening has host 229 mm.
    walls = [
        {"material": "RC Wall", "thickness_mm": 152,
         "total_length_mm": 20000, "segment_count": 1, "classification_source": "profile"},
        {"material": "Brickwall", "thickness_mm": 229,
         "total_length_mm": 4000, "segment_count": 1, "classification_source": "profile"},
    ]
    openings = [{"type": "window", "width_mm": 1200, "assumed_height_mm": 1200,
                 "wall_thickness_mm": 229.0}]
    res = calculate_net_volume(walls, openings, wall_height_mm=3000,
                               profile_default_thickness_mm=230.0)
    expected = round(1200 * 229.0 * 1200 * MM3_TO_M3, 3)
    assert res.opening_deduction_total_m3 == expected
    assert res.deduction_thickness_source == "geometry"
    assert res.deduction_thickness_mm == 229.0
    assert openings[0]["deduction_thickness_mm"] == 229.0
    assert openings[0]["deduction_thickness_source"] == "geometry"


def test_host_wall_thickness_152_used_over_dominant_and_profile():
    walls = [
        {"material": "Brickwall", "thickness_mm": 229,
         "total_length_mm": 20000, "segment_count": 1, "classification_source": "profile"},
        {"material": "RC Wall", "thickness_mm": 152,
         "total_length_mm": 4000, "segment_count": 1, "classification_source": "profile"},
    ]
    openings = [{"type": "door", "width_mm": 1000, "assumed_height_mm": 2100,
                 "wall_thickness_mm": 152.0}]
    res = calculate_net_volume(walls, openings, wall_height_mm=3000,
                               profile_default_thickness_mm=230.0)
    expected = round(1000 * 152.0 * 2100 * MM3_TO_M3, 3)
    assert res.opening_deduction_total_m3 == expected
    assert res.deduction_thickness_source == "geometry"
    assert res.deduction_thickness_mm == 152.0


def test_profile_fallback_when_no_host_and_no_usable_dominant_wall():
    walls = [
        {"material": "Invalid", "thickness_mm": 0,
         "total_length_mm": 10000, "segment_count": 1, "classification_source": "unknown"},
    ]
    openings = [{"type": "door", "width_mm": 1000, "assumed_height_mm": 2100}]
    res = calculate_net_volume(walls, openings, wall_height_mm=3000,
                               profile_default_thickness_mm=215.0,
                               default_thickness_mm=230.0)
    expected = round(1000 * 215.0 * 2100 * MM3_TO_M3, 3)
    assert res.opening_deduction_total_m3 == expected
    assert res.deduction_thickness_source == "profile_fallback"
    assert res.deduction_thickness_mm == 215.0


def test_default_fallback_when_no_usable_profile_default():
    openings = [{"type": "door", "width_mm": 1000, "assumed_height_mm": 2100}]
    res = calculate_net_volume([], openings, wall_height_mm=3000,
                               profile_default_thickness_mm=0.0,
                               default_thickness_mm=230.0)
    expected = round(1000 * 230.0 * 2100 * MM3_TO_M3, 3)
    assert res.opening_deduction_total_m3 == expected
    assert res.deduction_thickness_source == "default_fallback"
    assert res.deduction_thickness_mm == 230.0


def test_multiple_openings_use_respective_thicknesses():
    walls = [
        {"material": "Brickwall", "thickness_mm": 229,
         "total_length_mm": 15000, "segment_count": 1, "classification_source": "profile"},
        {"material": "RC Wall", "thickness_mm": 152,
         "total_length_mm": 5000, "segment_count": 1, "classification_source": "profile"},
    ]
    openings = [
        {"type": "window", "width_mm": 1200, "assumed_height_mm": 1200, "wall_thickness_mm": 229.0},
        {"type": "door", "width_mm": 900, "assumed_height_mm": 2100, "wall_thickness_mm": 152.0},
        {"type": "window", "width_mm": 1000, "assumed_height_mm": 1200},  # falls back to dominant 229
    ]
    res = calculate_net_volume(walls, openings, wall_height_mm=3000)
    expected_mm3 = (1200 * 229.0 * 1200) + (900 * 152.0 * 2100) + (1000 * 229.0 * 1200)
    assert res.opening_deduction_total_m3 == round(expected_mm3 * MM3_TO_M3, 3)
    assert res.deduction_thickness_source == "mixed"
    assert res.deduction_thickness_mm is None
    assert openings[0]["deduction_thickness_mm"] == 229.0
    assert openings[0]["deduction_thickness_source"] == "geometry"
    assert openings[1]["deduction_thickness_mm"] == 152.0
    assert openings[1]["deduction_thickness_source"] == "geometry"
    assert openings[2]["deduction_thickness_mm"] == 229.0
    assert openings[2]["deduction_thickness_source"] == "dominant_wall"


def test_invalid_opening_thickness_falls_back_safely():
    walls = [
        {"material": "RC Wall", "thickness_mm": 152,
         "total_length_mm": 10000, "segment_count": 1, "classification_source": "profile"},
    ]
    openings = [
        {"type": "door", "width_mm": 1000, "assumed_height_mm": 2100, "wall_thickness_mm": -50},
        {"type": "window", "width_mm": 1000, "assumed_height_mm": 1200, "wall_thickness_mm": 0},
        {"type": "window", "width_mm": 1000, "assumed_height_mm": 1200, "wall_thickness_mm": "bad"},
    ]
    res = calculate_net_volume(walls, openings, wall_height_mm=3000)
    expected_mm3 = (1000 * 152 * 2100) + (1000 * 152 * 1200) + (1000 * 152 * 1200)
    assert res.opening_deduction_total_m3 == round(expected_mm3 * MM3_TO_M3, 3)
    assert res.deduction_thickness_source == "dominant_wall"
    assert all(o["deduction_thickness_mm"] == 152.0 for o in openings)
    assert all(o["deduction_thickness_source"] == "dominant_wall" for o in openings)
