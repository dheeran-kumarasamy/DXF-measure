"""Market benchmark deviation and prior-project rate increase detection."""
from __future__ import annotations

import os
import re
from typing import Any

from planohub.modules.builder.schemas import to_float


def normalize_comparable_text(value: str | None) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", str(value or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def resolve_deviation_threshold_percent() -> float:
    raw = to_float(os.environ.get("BUILDER_MARKET_DEVIATION_THRESHOLD_PERCENT", 20), 20.0)
    return max(0.0, raw)


def resolve_previous_project_increase_threshold_percent() -> float:
    raw = to_float(
        os.environ.get("BUILDER_PREVIOUS_PROJECT_DEVIATION_THRESHOLD_PERCENT", 10),
        10.0,
    )
    return max(0.0, raw)


def is_material_category(category: str | None) -> bool:
    normalized = str(category or "material").lower()
    if "labor" in normalized or "labour" in normalized:
        return False
    if "mach" in normalized or "other" in normalized:
        return False
    return True


def find_best_market_benchmark(
    item_name: str, item_uom: str, benchmarks: list[dict[str, Any]]
) -> dict[str, Any] | None:
    target_name = normalize_comparable_text(item_name)
    target_uom = normalize_comparable_text(item_uom)
    if not target_name:
        return None

    for entry in benchmarks:
        b_name = normalize_comparable_text(entry.get("material_name"))
        b_uom = normalize_comparable_text(entry.get("market_unit"))
        if b_name == target_name and (not target_uom or b_uom == target_uom):
            return entry

    for entry in benchmarks:
        if normalize_comparable_text(entry.get("material_name")) == target_name:
            return entry

    for entry in benchmarks:
        b_name = normalize_comparable_text(entry.get("material_name"))
        if b_name and (b_name in target_name or target_name in b_name):
            return entry

    return None


async def detect_market_deviations(
    cur: Any, priced_items: list[dict[str, Any]], threshold_percent: float
) -> list[dict[str, Any]]:
    """Compare builder material rates against latest district-averaged market benchmarks."""
    await cur.execute(
        """
        WITH latest AS (
          SELECT DISTINCT ON (pr.material_id, pr.district_id)
            pr.material_id,
            pr.district_id,
            pr.price,
            pr.scraped_at
          FROM price_records pr
          WHERE pr.price > 0
          ORDER BY pr.material_id, pr.district_id, pr.scraped_at DESC
        )
        SELECT
          m.id AS material_id,
          m.name AS material_name,
          m.unit AS market_unit,
          AVG(latest.price)::numeric(12,2) AS avg_market_price
        FROM latest
        JOIN materials m ON m.id = latest.material_id
        GROUP BY m.id, m.name, m.unit
        """
    )
    rows = await cur.fetchall()
    benchmarks = []
    for row in rows:
        avg_price = to_float(row.get("avg_market_price"))
        if avg_price > 0:
            benchmarks.append(
                {
                    "material_id": str(row.get("material_id") or ""),
                    "material_name": str(row.get("material_name") or ""),
                    "market_unit": row.get("market_unit"),
                    "avg_market_price": avg_price,
                }
            )

    if not benchmarks:
        return []

    deviations: list[dict[str, Any]] = []
    for item in priced_items or []:
        if not is_material_category(item.get("category")):
            continue
        boq_rate = to_float(item.get("rate"))
        if boq_rate <= 0:
            continue
        boq_name = str(item.get("item") or "").strip()
        boq_uom = str(item.get("uom") or "").strip()
        if not boq_name:
            continue

        benchmark = find_best_market_benchmark(boq_name, boq_uom, benchmarks)
        if not benchmark:
            continue
        market_rate = benchmark["avg_market_price"]
        if market_rate <= 0:
            continue

        signed_pct = round(((boq_rate - market_rate) / market_rate) * 100.0, 2)
        abs_pct = round(abs(signed_pct), 2)
        if abs_pct < threshold_percent:
            continue

        qty = to_float(item.get("qty"))
        estimated_excess = round((boq_rate - market_rate) * qty, 2)
        direction = "above_market" if signed_pct >= 0 else "below_market"

        deviations.append(
            {
                "boqItemId": int(to_float(item.get("id"))),
                "boqItemName": boq_name,
                "boqItemUom": boq_uom,
                "matchedMaterialName": benchmark["material_name"],
                "matchedMaterialUom": benchmark["market_unit"],
                "builderRate": boq_rate,
                "marketRate": market_rate,
                "deviationPercent": abs_pct,
                "deviationPercentSigned": signed_pct,
                "deviationDirection": direction,
                "quantity": qty,
                "estimatedExcess": estimated_excess,
            }
        )

    deviations.sort(key=lambda d: d["deviationPercent"], reverse=True)
    return deviations


def _build_comparable_rate_index(items: list[dict[str, Any]]) -> dict[str, float]:
    rate_index: dict[str, float] = {}
    for item in items or []:
        if not is_material_category(item.get("category")):
            continue
        name = normalize_comparable_text(item.get("item"))
        uom = normalize_comparable_text(item.get("uom"))
        rate = to_float(item.get("rate"))
        if not name or rate <= 0:
            continue
        if uom:
            rate_index[f"{name}::{uom}"] = rate
        if name not in rate_index:
            rate_index[name] = rate
    return rate_index


async def detect_previous_project_rate_increases(
    cur: Any,
    builder_org_id: str,
    current_project_id: str,
    priced_items: list[dict[str, Any]],
    threshold_percent: float,
) -> dict[str, Any]:
    """Compare current unit rates against this builder org's most recently submitted other project."""
    await cur.execute(
        """
        SELECT
          e.project_id,
          p.name AS project_name,
          er.pricing_snapshot
        FROM estimate_revisions er
        JOIN estimates e ON e.id = er.estimate_id
        JOIN projects p ON p.id = e.project_id
        WHERE e.builder_org_id = %s
          AND e.project_id <> %s
          AND er.submitted_at IS NOT NULL
          AND er.pricing_snapshot IS NOT NULL
        ORDER BY er.submitted_at DESC
        LIMIT 1
        """,
        (builder_org_id, current_project_id),
    )
    prev_row = await cur.fetchone()
    if not prev_row:
        return {"previousProjectId": "", "previousProjectName": "", "items": []}

    prev_project_id = str(prev_row.get("project_id") or "")
    prev_project_name = str(prev_row.get("project_name") or "")
    prev_snapshot = prev_row.get("pricing_snapshot")
    if not isinstance(prev_snapshot, list) or not prev_snapshot:
        return {
            "previousProjectId": prev_project_id,
            "previousProjectName": prev_project_name,
            "items": [],
        }

    prev_rate_index = _build_comparable_rate_index(prev_snapshot)
    if not prev_rate_index:
        return {
            "previousProjectId": prev_project_id,
            "previousProjectName": prev_project_name,
            "items": [],
        }

    increases: list[dict[str, Any]] = []
    for item in priced_items or []:
        if not is_material_category(item.get("category")):
            continue
        current_rate = to_float(item.get("rate"))
        if current_rate <= 0:
            continue
        norm_name = normalize_comparable_text(item.get("item"))
        norm_uom = normalize_comparable_text(item.get("uom"))
        if not norm_name:
            continue

        matched_prev = (
            prev_rate_index.get(f"{norm_name}::{norm_uom}") if norm_uom else None
        )
        if matched_prev is None:
            matched_prev = prev_rate_index.get(norm_name)
        prev_rate = to_float(matched_prev)
        if prev_rate <= 0:
            continue

        increase_pct = round(((current_rate - prev_rate) / prev_rate) * 100.0, 2)
        if increase_pct <= threshold_percent:
            continue

        increases.append(
            {
                "boqItemId": int(to_float(item.get("id"))),
                "boqItemName": str(item.get("item") or "").strip() or "item",
                "boqItemUom": str(item.get("uom") or "").strip(),
                "currentRate": current_rate,
                "previousRate": prev_rate,
                "increasePercent": increase_pct,
            }
        )

    increases.sort(key=lambda i: i["increasePercent"], reverse=True)
    return {
        "previousProjectId": prev_project_id,
        "previousProjectName": prev_project_name,
        "items": increases,
    }
