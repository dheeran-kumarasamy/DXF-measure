"""ScraperManager coordinating source runs, confidence deduplication, and anomaly quarantine."""
from __future__ import annotations

import os
from datetime import datetime, timezone
from typing import Any

from planohub.core.db import query_all
from planohub.services.scrapers.base import (
    ScrapedPrice,
    ScrapeTarget,
    merge_best_prices,
    persist_scraped_price,
)
from planohub.services.scrapers.exportersindia import ExportersIndiaScraper
from planohub.services.scrapers.indiamart import IndiaMartScraper
from planohub.services.scrapers.pwd_schedule import PWDScheduleScraper


class ScraperManager:
    def __init__(self) -> None:
        self.india_mart = IndiaMartScraper()
        self.pwd = PWDScheduleScraper()
        self.aggregator = ExportersIndiaScraper()

    async def get_targets(self) -> list[ScrapeTarget]:
        raw_limit = int(os.environ.get("SCRAPER_TARGET_LIMIT") or "0")
        sql = """
          SELECT
            d.id AS district_id,
            d.name AS district_name,
            m.id AS material_id,
            m.name AS material_name,
            c.name AS category_name
          FROM districts d
          CROSS JOIN materials m
          JOIN material_categories c ON c.id = m.category_id
          ORDER BY d.name ASC, c.sort_order ASC, m.sort_order ASC, m.name ASC
        """
        params: list[Any] = []
        if raw_limit > 0:
            sql += " LIMIT %s"
            params.append(raw_limit)
        rows = await query_all(sql, params)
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

    async def run(self, source: str | None = None) -> dict[str, Any]:
        targets = await self.get_targets()
        collections: list[list[ScrapedPrice]] = []

        if not source or source == "indiamart":
            if (os.environ.get("SCRAPER_INDIAMART_ENABLED") or "true").lower() == "true":
                collections.append(await self.india_mart.scrape(targets))

        if not source or source == "pwd":
            if (os.environ.get("SCRAPER_PWD_ENABLED") or "true").lower() == "true":
                collections.append(await self.pwd.scrape(targets))

        if not source or source == "aggregator":
            collections.append(await self.aggregator.scrape(targets))

        flat = [rec for sub in collections for rec in sub]
        merged = merge_best_prices(flat, include_brand=True)
        anomaly_threshold = float(os.environ.get("PRICE_ANOMALY_THRESHOLD") or "0.3")

        inserted = 0
        flagged = 0
        for rec in merged:
            try:
                status = await persist_scraped_price(
                    rec, check_anomaly=True, anomaly_threshold=anomaly_threshold
                )
                if status["inserted"]:
                    inserted += 1
                if status["flagged"]:
                    flagged += 1
            except Exception as exc:
                print(f"Failed persisting price record: {exc}")

        return {
            "source": source or "all",
            "targets": len(targets),
            "scraped": len(flat),
            "inserted": inserted,
            "flagged": flagged,
            "completedAt": datetime.now(timezone.utc).isoformat(),
        }
