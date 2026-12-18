"""Threshold-based user price alert evaluator and notification dispatcher."""
from __future__ import annotations

import json

from planohub.core.db import execute, query_all


async def process_price_alerts(
    material_id: str, district_id: str, new_price: float
) -> int:
    """Evaluate active alerts for a material/district and create notifications."""
    active_alerts = await query_all(
        """
        SELECT
          pa.id,
          pa.user_id,
          pa.condition,
          pa.threshold,
          m.name AS material_name,
          d.name AS district_name
        FROM price_alerts pa
        JOIN materials m ON m.id = pa.material_id
        JOIN districts d ON d.id = pa.district_id
        WHERE pa.material_id = %s
          AND pa.district_id = %s
          AND pa.is_active = true
        """,
        (material_id, district_id),
    )

    triggered = 0
    for alert in active_alerts:
        threshold = float(alert["threshold"])
        condition = str(alert["condition"] or "")
        matched = (condition == "above" and new_price > threshold) or (
            condition == "below" and new_price < threshold
        )
        if not matched:
            continue

        await execute(
            "UPDATE price_alerts SET last_triggered_at = now(), updated_at = now() WHERE id = %s",
            (alert["id"],),
        )
        direction = "above" if condition == "above" else "below"
        msg = (
            f"{alert['material_name']} in {alert['district_name']} is now "
            f"₹{new_price:.2f}, {direction} your threshold ₹{threshold:.2f}."
        )
        await execute(
            """
            INSERT INTO notifications (user_id, message, is_read, metadata, created_at)
            VALUES (%s, %s, false, %s::jsonb, now())
            """,
            (
                alert["user_id"],
                msg,
                json.dumps(
                    {
                        "type": "price_alert",
                        "materialId": str(material_id),
                        "districtId": str(district_id),
                        "currentPrice": new_price,
                        "threshold": threshold,
                        "condition": condition,
                    }
                ),
            ),
        )
        triggered += 1

    return triggered
