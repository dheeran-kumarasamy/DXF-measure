"""TradeKey B2B wholesale scraper."""
from __future__ import annotations

import math
import re
import time
from datetime import datetime, timezone
from urllib.parse import quote

from planohub.services.scrapers.base import BaseScraper, ScrapedPrice, ScrapeTarget


class TradeKeyScraper(BaseScraper):
    def __init__(self, *, rate_limit_ms: int | None = 2500) -> None:
        super().__init__(source="tradekey_scraper", rate_limit_ms=rate_limit_ms)

    def _build_query(self, target: ScrapeTarget) -> str:
        cat = str(target.category_name or "").lower()
        term = target.search_term or target.material_name
        return (
            f"{term} daily labour rate"
            if ("labour" in cat or "labor" in cat)
            else f"{term} wholesale price"
        )

    def _extract_brand_and_price(
        self, html: str
    ) -> tuple[str | None, float | None]:
        brand: str | None = None
        m_match = re.search(
            r"(?:Manufacturer|Supplier|Company)[\s:]*([a-zA-Z][a-zA-Z0-9&+./()\- ]{1,80})",
            html,
            re.I,
        )
        if m_match and m_match.group(1):
            cleaned = re.sub(r"\s+", " ", m_match.group(1))
            cleaned = re.sub(r"[^a-zA-Z0-9&+./()\- ]", "", cleaned).strip()[:80]
            if cleaned:
                brand = cleaned

        p_match = re.search(
            r"(?:Price|Cost)[\s:]*(?:₹|USD\s?\$|Rs\.?\s?)([\d,]+(?:\.\d+)?)",
            html,
            re.I,
        )
        if p_match:
            try:
                price = float(p_match.group(1).replace(",", ""))
                if math.isfinite(price) and price > 0:
                    return (brand, price)
            except ValueError:
                pass
        return (brand, None)

    async def scrape(self, targets: list[ScrapeTarget]) -> list[ScrapedPrice]:
        results: list[ScrapedPrice] = []
        for target in targets:
            try:
                url = f"https://www.tradekey.com/search_company/{quote(self._build_query(target))}"
                html = await self.fetch_with_retry(url)
                snapshot = self.write_raw_snapshot(
                    f"{target.material_id}_{target.district_id}_tradekey_{int(time.time() * 1000)}.html",
                    html,
                )
                brand, price = self._extract_brand_and_price(html)
                if not price or price <= 0:
                    continue
                results.append(
                    ScrapedPrice(
                        district_id=target.district_id,
                        material_id=target.material_id,
                        price=price,
                        brand_name=brand,
                        source="tradekey_scraper",
                        scraped_at=datetime.now(timezone.utc),
                        confidence=0.60,
                        raw_snapshot_path=snapshot,
                    )
                )
            except Exception as exc:
                self.log_structured(
                    {
                        "level": "error",
                        "district": target.district_name,
                        "material": target.material_name,
                        "error": str(exc),
                    }
                )
        return results
