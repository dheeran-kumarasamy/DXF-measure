"""Shared types, Pydantic schemas, and normalizers for the builder module."""
from __future__ import annotations

import math
import re
from typing import Any

from pydantic import BaseModel, ConfigDict


def to_float(value: Any, default: float = 0.0) -> float:
    """Safely convert input into a finite float."""
    try:
        num = float(value)
    except (TypeError, ValueError):
        return default
    return num if math.isfinite(num) else default


def normalize_indian_phone(value: str | None) -> str:
    """Normalize phone strings into `+91 XXXXXXXXXX` when valid."""
    digits = re.sub(r"\D", "", str(value or ""))
    if not digits or digits == "91":
        return ""
    if digits.startswith("91") and len(digits) <= 12:
        local = digits[2:12]
    elif len(digits) > 10:
        local = digits[-10:]
    else:
        local = digits
    if not local:
        return ""
    return f"+91 {local}"


def normalize_margin_config(raw: dict[str, Any] | None = None) -> dict[str, float]:
    """Normalize margin/uplift settings with builder defaults (10 / 5 / 5)."""
    data = raw or {}
    overall = to_float(data.get("overallMargin"), float("nan"))
    labor = to_float(data.get("laborUplift"), float("nan"))
    machinery = to_float(data.get("machineryUplift"), float("nan"))
    return {
        "overallMargin": max(overall, 0.0) if math.isfinite(overall) else 10.0,
        "laborUplift": max(labor, 0.0) if math.isfinite(labor) else 5.0,
        "machineryUplift": max(machinery, 0.0) if math.isfinite(machinery) else 5.0,
    }


def categorize_cost_totals(priced_items: list[dict[str, Any]]) -> dict[str, float]:
    """Sum item totals into material, labor, machinery, and other buckets."""
    material_total = 0.0
    labor_total = 0.0
    machinery_total = 0.0
    other_total = 0.0
    for item in priced_items or []:
        category = str(item.get("category") or "material").lower()
        total = to_float(item.get("total"))
        if "labor" in category or "labour" in category:
            labor_total += total
        elif "mach" in category:
            machinery_total += total
        elif "other" in category:
            other_total += total
        else:
            material_total += total
    return {
        "materialTotal": material_total,
        "laborTotal": labor_total,
        "machineryTotal": machinery_total,
        "otherTotal": other_total,
    }


def calculate_grand_total(
    priced_items: list[dict[str, Any]], margin_config: dict[str, float]
) -> float:
    """Compute grand total including category uplifts and overall margin."""
    totals = categorize_cost_totals(priced_items)
    labor_with_uplift = totals["laborTotal"] * (1.0 + margin_config["laborUplift"] / 100.0)
    machinery_with_uplift = totals["machineryTotal"] * (
        1.0 + margin_config["machineryUplift"] / 100.0
    )
    subtotal_with_uplifts = (
        totals["materialTotal"]
        + labor_with_uplift
        + machinery_with_uplift
        + totals["otherTotal"]
    )
    return subtotal_with_uplifts * (1.0 + margin_config["overallMargin"] / 100.0)


class BuilderFlexibleBody(BaseModel):
    """Permissive JSON body preserving Express controller validation behavior."""

    model_config = ConfigDict(extra="allow")
