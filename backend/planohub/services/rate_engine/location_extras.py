"""Location-based percentage extras and lift/depth charges per TN PWD rules."""
from __future__ import annotations

from typing import Any

from planohub.modules.base_pricing.calculator import round2


class LocationExtrasEngine:
    def calculate(
        self,
        zone: dict[str, Any],
        labour_total: float,
        material_total: float,
        works_total: float,
        conveyance_total: float,
        head_load_total: float,
    ) -> dict[str, Any]:
        labour_extra = labour_total * (zone["labour_extra_percent"] / 100.0)
        material_extra = material_total * (zone["material_extra_percent"] / 100.0)
        works_extra = works_total * (zone["works_extra_percent"] / 100.0)
        conveyance_extra = conveyance_total * (zone["conveyance_extra_percent"] / 100.0)
        head_load_extra = head_load_total * (zone["head_load_extra_percent"] / 100.0)

        return {
            "labour_extra": round2(labour_extra),
            "material_extra": round2(material_extra),
            "works_extra": round2(works_extra),
            "conveyance_extra": round2(conveyance_extra),
            "head_load_extra": round2(head_load_extra),
            "total_extra": round2(
                labour_extra + material_extra + works_extra + conveyance_extra + head_load_extra
            ),
            "zone_name": zone["zone_name"],
        }


def calculate_lift_charges(
    direct_cost: float,
    height_above_gl: float | None = None,
    depth_below_gl: float | None = None,
) -> float:
    extra_percent = 0.0
    if height_above_gl and height_above_gl > 3:
        extra_percent += (height_above_gl - 3.0) * 1.0
    if depth_below_gl and depth_below_gl > 1.5:
        extra_percent += (depth_below_gl - 1.5) * 1.5
    return round2(direct_cost * (extra_percent / 100.0))


location_extras_engine = LocationExtrasEngine()
