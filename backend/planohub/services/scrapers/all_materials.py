"""Comprehensive multi-source material scraper across all Tamil Nadu districts."""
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
from planohub.services.scrapers.flipkart import FlipkartScraper
from planohub.services.scrapers.indiamart import IndiaMartScraper
from planohub.services.scrapers.olx import OLXScraper
from planohub.services.scrapers.tradekey import TradeKeyScraper

SEARCH_TERM_OVERRIDES: dict[str, str] = {
    "ppc": "Portland Pozzolana Cement PPC",
    "opc": "Ordinary Portland Cement OPC 53 grade",
    "psc": "Portland Slag Cement PSC",
    "white cement": "white cement wall finish JK Birla",
    "acc": "ACC cement building material",
    "tmt": "TMT steel bar Fe500",
    "hsd": "High Speed Diesel HSD fuel",
    "lpg": "LPG cooking gas cylinder",
    "ms": "mild steel MS pipe bar",
    "gi": "galvanised iron GI pipe sheet",
    "pvc": "PVC pipe water supply plumbing",
    "upvc": "UPVC window door frame",
    "cpvc": "CPVC hot water pipe plumbing",
}


class AllMaterialsScraper:
    def __init__(self) -> None:
        self.india_mart = IndiaMartScraper()
        self.material_tree = ExportersIndiaScraper()
        self.flipkart = FlipkartScraper()
        self.trade_key = TradeKeyScraper()
        self.olx = OLXScraper()

    async def get_all_targets(self) -> list[ScrapeTarget]:
        has_active_row = await query_one(
            """
            SELECT EXISTS (
              SELECT 1
              FROM information_schema.columns
              WHERE table_name = 'materials' AND column_name = 'is_active'
            ) AS has_is_active
            """
        )
        has_active = bool((has_active_row or {}).get("has_is_active"))
        predicate = "WHERE m.is_active = true" if has_active else ""
        rows = await query_all(
            f"""
            SELECT DISTINCT
              d.id AS district_id,
              d.name AS district_name,
              m.id AS material_id,
              m.name AS material_name,
              m.sort_order,
              c.name AS category_name
            FROM districts d
            CROSS JOIN materials m
            JOIN material_categories c ON c.id = m.category_id
            {predicate}
            ORDER BY d.name ASC, m.name ASC
            """
        )
        targets: list[ScrapeTarget] = []
        for r in rows:
            name = str(r["material_name"])
            override = SEARCH_TERM_OVERRIDES.get(name.lower().strip())
            targets.append(
                ScrapeTarget(
                    district_id=str(r["district_id"]),
                    district_name=str(r["district_name"]),
                    material_id=str(r["material_id"]),
                    material_name=name,
                    category_name=str(r["category_name"]),
                    search_term=override,
                )
            )
        return targets

    async def _safe_scrape(self, scraper: Any, targets: list[ScrapeTarget]) -> list[Any]:
        try:
            return await scraper.scrape(targets)
        except Exception as exc:
            print(f"[all-materials-scraper] {scraper.source} failed: {exc}")
            return []

    async def run(self) -> dict[str, Any]:
        targets = await self.get_all_targets()
        results = await asyncio.gather(
            self._safe_scrape(self.india_mart, targets),
            self._safe_scrape(self.material_tree, targets),
            self._safe_scrape(self.flipkart, targets),
            self._safe_scrape(self.trade_key, targets),
            self._safe_scrape(self.olx, targets),
        )
        all_rows = [rec for sub in results for rec in sub]
        best = merge_best_prices(all_rows, include_brand=False)

        inserted = 0
        for rec in best:
            try:
                await persist_scraped_price(rec, check_anomaly=False)
                inserted += 1
            except Exception as exc:
                print(
                    f"[all-materials-scraper] Failed to persist record for material {rec.material_id}: {exc}"
                )

        cov = await query_one(
            """
            SELECT COUNT(DISTINCT district_id)::int AS districts_covered
            FROM price_records pr
            WHERE pr.scraped_at >= NOW() - INTERVAL '24 hours'
              AND pr.source IN ('indiamart_scraper', 'aggregator_scraper', 'flipkart_scraper', 'tradekey_scraper', 'olx_scraper')
            """
        )
        src_rows = await query_all(
            """
            SELECT DISTINCT source
            FROM price_records pr
            WHERE pr.scraped_at >= NOW() - INTERVAL '24 hours'
              AND pr.source IN ('indiamart_scraper', 'aggregator_scraper', 'flipkart_scraper', 'tradekey_scraper', 'olx_scraper')
            ORDER BY source
            """
        )
        return {
            "targets": len(targets),
            "scraped": len(all_rows),
            "inserted": inserted,
            "districtsWithData": int((cov or {}).get("districts_covered") or 0),
            "sourcesUsed": [str(r["source"]) for r in src_rows],
            "completedAt": datetime.now(timezone.utc).isoformat(),
        }
