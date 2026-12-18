"""TN PWD Annexure-V conveyance charges calculator."""
from __future__ import annotations

from typing import Any

from planohub.modules.base_pricing.calculator import round2
from planohub.services.rate_engine.price_lookup import price_lookup


class ConveyanceCalculator:
    async def calculate(
        self,
        material_group: str,
        distance_km: float,
        terrain: str = "plains",
    ) -> tuple[float, dict[str, Any] | None]:
        if distance_km <= 0:
            return 0.0, None

        slabs = await price_lookup.get_conveyance_slabs(terrain)
        slab = self._find_best_slab(slabs, material_group)
        if not slab:
            return 0.0, None

        base_rate = self._get_slab_rate(slab, distance_km)
        total_rate = (base_rate * slab["coefficient"]) + slab["loading_charges"] + slab["unloading_charges"]
        return round2(total_rate), slab

    @staticmethod
    def _find_best_slab(
        slabs: list[dict[str, Any]], material_group: str
    ) -> dict[str, Any] | None:
        mg_low = material_group.lower()
        for s in slabs:
            if s["material_group"].lower() == mg_low:
                return s
        for s in slabs:
            sm_low = s["material_group"].lower()
            if sm_low in mg_low or mg_low in sm_low:
                return s
        for s in slabs:
            if "Miscellaneous" in s["material_group"]:
                return s
        return None

    @staticmethod
    def _get_slab_rate(slab: dict[str, Any], distance_km: float) -> float:
        if distance_km <= 10:
            return float(slab["rate_0_10km"])
        if distance_km <= 20:
            return float(slab["rate_10_20km"])
        if distance_km <= 40:
            return float(slab["rate_20_40km"])
        if distance_km <= 80:
            return float(slab["rate_40_80km"])
        return float(slab["rate_above_80km"])

    @staticmethod
    def map_resource_to_conveyance_group(resource_category: str) -> str:
        cat = resource_category.lower()
        if "cement" in cat:
            return "Cement (Bags)"
        if "steel" in cat or "iron" in cat:
            return "Steel / Iron"
        if "brick" in cat or "block" in cat:
            return "Bricks"
        if "sand" in cat or "aggregate" in cat or "earth" in cat:
            return "Sand / Earth / Gravel"
        if "stone" in cat:
            return "Stone Aggregate (20mm/40mm)"
        if "timber" in cat or "wood" in cat or "plywood" in cat:
            return "Timber / Wood"
        if "pipe" in cat:
            return "Pipes (PVC/GI/CI)"
        if "tile" in cat or "granite" in cat or "marble" in cat:
            return "Tiles / Granite / Marble"
        return "Miscellaneous / General"


conveyance_calculator = ConveyanceCalculator()
