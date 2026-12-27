from types import SimpleNamespace

from main import _unit_label
from plan_builder import build_plan


def test_unit_label_covers_feet_and_cm():
    assert _unit_label(1) == "inches"
    assert _unit_label(2) == "feet"
    assert _unit_label(4) == "mm"
    assert _unit_label(5) == "cm"
    assert _unit_label(6) == "metres"


def test_build_plan_emits_closed_polylines_scaled_by_unit_to_mm():
    poly = SimpleNamespace(
        layer="L-POOL",
        is_closed=True,
        vertices=[(0.0, 0.0), (350.0, 0.0), (350.0, 250.0), (0.0, 250.0)],
    )
    small_poly = SimpleNamespace(
        layer="L-SYMBOL",
        is_closed=True,
        vertices=[(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0)],
    )
    # In centimetres: 350 x 250 cm = 3.5 x 2.5 m = 8.75 m²
    dxf_cm = SimpleNamespace(
        unit_to_mm=10.0,
        lines=[],
        polylines=[poly, small_poly],
    )
    plan_cm = build_plan(dxf_cm, [], [], [])
    assert len(plan_cm["closed_polylines"]) == 1
    p = plan_cm["closed_polylines"][0]
    assert p["layer"] == "L-POOL"
    assert abs(p["area_m2"] - 8.75) < 0.001
    assert abs(p["perimeter_m"] - 12.0) < 0.001
    assert p["maxx"] == 3500.0
    assert p["maxy"] == 2500.0
