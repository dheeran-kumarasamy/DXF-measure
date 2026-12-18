"""Core TN PWD SOR rate computation engine."""
from __future__ import annotations

import asyncio
from typing import Any

from planohub.core.exceptions import PlatformError
from planohub.modules.base_pricing.calculator import round2
from planohub.services.rate_engine.conveyance import (
    ConveyanceCalculator,
    conveyance_calculator,
)
from planohub.services.rate_engine.location_extras import (
    calculate_lift_charges,
    location_extras_engine,
)
from planohub.services.rate_engine.price_lookup import price_lookup
from planohub.services.rate_engine.schemas import ComputeRateInput


async def compute_rate(data: ComputeRateInput) -> dict[str, Any]:
    template = await price_lookup.get_template(data.template_id)
    if not template:
        raise PlatformError(400, f"Template not found: {data.template_id}")
    if not template.get("line_items"):
        raise PlatformError(400, f"Template {template['code']} has no line items")

    zone = (
        await price_lookup.get_location_zone(data.location_zone_id)
        if data.location_zone_id
        else None
    )

    breakdown: list[dict[str, Any]] = []
    material_total = 0.0
    labour_total = 0.0
    equipment_total = 0.0
    conveyance_total = 0.0
    works_rate_total = 0.0

    for item in template["line_items"]:
        if item.get("sub_template_id"):
            sub_input = data.model_copy(update={"template_id": item["sub_template_id"]})
            sub_result = await compute_rate(sub_input)
            coeff = float(item["coefficient"])
            breakdown.append(
                {
                    "line_item_id": item["id"],
                    "resource_code": f"SUB:{sub_result['template_code']}",
                    "resource_name": sub_result["template_name"],
                    "resource_type": "sub_template",
                    "unit": sub_result["unit"],
                    "coefficient": coeff,
                    "basic_rate": sub_result["final_rate"],
                    "wastage_percent": 0,
                    "effective_rate": sub_result["final_rate"],
                    "amount": round2(sub_result["final_rate"] * coeff),
                    "conveyance_amount": 0,
                }
            )
            material_total += round2(sub_result["material_total"] * coeff)
            labour_total += round2(sub_result["labour_total"] * coeff)
            continue

        resource = item.get("resource")
        if not resource:
            continue

        wastage = (
            float(item["wastage_override"])
            if item.get("wastage_override") is not None
            else float(resource["wastage_percent"])
        )
        effective_rate = float(resource["basic_rate"]) * (1.0 + wastage / 100.0)
        coeff = float(item["coefficient"])
        amount = round2(effective_rate * coeff)

        conveyance_amount = 0.0
        if (
            resource["type"] == "material"
            and not resource["is_at_site"]
            and data.conveyance_distance_km
        ):
            group = ConveyanceCalculator.map_resource_to_conveyance_group(
                resource["category"]
            )
            conv_rate, _ = await conveyance_calculator.calculate(
                group, float(data.conveyance_distance_km), data.terrain or "plains"
            )
            conveyance_amount = round2(conv_rate * coeff)

        breakdown.append(
            {
                "line_item_id": item["id"],
                "resource_code": resource["unique_code"],
                "resource_name": resource["name"],
                "resource_type": resource["type"],
                "unit": resource["unit"],
                "coefficient": coeff,
                "basic_rate": resource["basic_rate"],
                "wastage_percent": wastage,
                "effective_rate": round2(effective_rate),
                "amount": amount,
                "conveyance_amount": conveyance_amount,
            }
        )

        rtype = resource["type"]
        if rtype == "material":
            material_total += amount
            conveyance_total += conveyance_amount
        elif rtype in {"labour", "head_load"}:
            labour_total += amount
        elif rtype == "equipment":
            equipment_total += amount
        elif rtype == "work_rate":
            works_rate_total += amount

    location_extras = (
        location_extras_engine.calculate(
            zone, labour_total, material_total, works_rate_total, conveyance_total, 0.0
        )
        if zone
        else None
    )
    extras_amount = location_extras["total_extra"] if location_extras else 0.0

    direct_cost = round2(
        material_total
        + labour_total
        + equipment_total
        + conveyance_total
        + works_rate_total
        + extras_amount
    )

    lift_charges = calculate_lift_charges(
        direct_cost, data.height_above_gl, data.depth_below_gl
    )
    cost_after_lift = round2(direct_cost + lift_charges)

    overhead_pct = (
        float(data.override_overhead)
        if data.override_overhead is not None
        else float(template["overhead_percent"])
    )
    profit_pct = (
        float(data.override_profit)
        if data.override_profit is not None
        else float(template["profit_percent"])
    )
    gst_pct = (
        float(data.override_gst)
        if data.override_gst is not None
        else float(template["gst_percent"])
    )

    overhead_amount = round2(cost_after_lift * (overhead_pct / 100.0))
    profit_amount = round2((cost_after_lift + overhead_amount) * (profit_pct / 100.0))
    subtotal_before_gst = round2(cost_after_lift + overhead_amount + profit_amount)
    gst_amount = round2(subtotal_before_gst * (gst_pct / 100.0))
    final_rate = round2(subtotal_before_gst + gst_amount)

    return {
        "template_id": template["id"],
        "template_code": template["code"],
        "template_name": template["name"],
        "unit": template["unit"],
        "breakdown": breakdown,
        "material_total": round2(material_total),
        "labour_total": round2(labour_total),
        "equipment_total": round2(equipment_total),
        "conveyance_total": round2(conveyance_total),
        "works_rate_total": round2(works_rate_total),
        "location_extras": location_extras,
        "lift_charges": lift_charges,
        "direct_cost": direct_cost,
        "overhead_percent": overhead_pct,
        "overhead_amount": overhead_amount,
        "profit_percent": profit_pct,
        "profit_amount": profit_amount,
        "subtotal_before_gst": subtotal_before_gst,
        "gst_percent": gst_pct,
        "gst_amount": gst_amount,
        "final_rate": final_rate,
    }


async def compute_rate_batch(inputs: list[ComputeRateInput]) -> list[dict[str, Any]]:
    return list(await asyncio.gather(*(compute_rate(inp) for inp in inputs)))
