"""Dedicated Tamil Nadu labour wage scraper across all districts."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any

from planohub.core.db import query_all, query_one
from planohub.services.scrapers.base import (
    ScrapeTarget,
    merge_best_prices,
    persist_scraped_price,
)
from planohub.services.scrapers.exportersindia import ExportersIndiaScraper
from planohub.services.scrapers.indiamart import IndiaMartScraper


class LabourScraper:
    def __init__(self) -> None:
        self.india_mart = IndiaMartScraper()
        self.aggregator = ExportersIndiaScraper()

    async def get_labour_targets(self) -> list[ScrapeTarget]:
        rows = await query_all(
            """
            SELECT
              d.id AS district_id,
              d.name AS district_name,
              m.id AS material_id,
              m.name AS material_name,
              c.name AS category_name
            FROM districts d
            CROSS JOIN materials m
            JOIN material_categories c ON c.id = m.category_id
            WHERE LOWER(c.name) LIKE '%%labour%%' OR LOWER(c.name) LIKE '%%labor%%'
            ORDER BY d.name ASC, m.sort_order ASC, m.name ASC
            """
        )
        return [
            ScrapeTarget(
                district_id=str(r["district_id"]),
                district_name=str(r["district_name"]),
                material_id=str(r["material_id"]),
                material_name=str(r["material_name"]),
                category_name=str(r["category_name"]),
            )
            for r in rows
        ]

    async def run(self) -> dict[str, Any]:
        targets = await self.get_labour_targets()
        india_rows, agg_rows = await asyncio.gather(
            self.india_mart.scrape(targets),
            self.aggregator.scrape(targets),
        )
        all_rows = [*india_rows, *agg_rows]
        best = merge_best_prices(all_rows, include_brand=True)

        inserted = 0
        for rec in best:
            try:
                await persist_scraped_price(rec, check_anomaly=False)
                inserted += 1
            except Exception as exc:
                print(f"[labour-scraper] Failed to persist price record: {exc}")

        cov = await query_one(
            """
            SELECT COUNT(DISTINCT district_id)::int AS districts_covered
            FROM price_records pr
            JOIN materials m ON m.id = pr.material_id
            JOIN material_categories c ON c.id = m.category_id
            WHERE (LOWER(c.name) LIKE '%%labour%%' OR LOWER(c.name) LIKE '%%labor%%')
              AND pr.scraped_at >= NOW() - INTERVAL '24 hours'
              AND pr.source IN ('indiamart_scraper', 'aggregator_scraper')
            """
        )
        districts_with_data = int((cov or {}).get("districts_covered") or 0)
        return {
            "targets": len(targets),
            "scraped": len(all_rows),
            "inserted": inserted,
            "districtsWithData": districts_with_data,
            "completedAt": datetime.now(timezone.utc).isoformat(),
        }
