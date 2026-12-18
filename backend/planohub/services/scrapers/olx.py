"""OLX India local marketplace scraper."""
from __future__ import annotations

import math
import re
import time
from datetime import datetime, timezone
from urllib.parse import quote

from planohub.services.scrapers.base import BaseScraper, ScrapedPrice, ScrapeTarget


class OLXScraper(BaseScraper):
    def __init__(self, *, rate_limit_ms: int | None = 2500) -> None:
        super().__init__(source="olx_scraper", rate_limit_ms=rate_limit_ms)

    def _extract_prices_and_brand(
        self, html: str
    ) -> tuple[list[float], str | None]:
        prices: list[float] = []
        for m in re.finditer(r"(?:₹|Rs\.?\s?)([\d,]+(?:\.\d+)?)", html, re.I):
            try:
                val = float(m.group(1).replace(",", ""))
            except ValueError:
                continue
            if math.isfinite(val) and 0 < val < 10_000_000:
                prices.append(val)

        brand: str | None = None
        title_match = re.search(r"<title[^>]*>([^<]*)</title>", html, re.I)
        if title_match and title_match.group(1):
            parts = re.split(r"[-•|]", title_match.group(1).strip())
            if len(parts) > 1:
                b = parts[1].strip()[:80]
                if b:
                    brand = b
        return (prices, brand)

    async def scrape(self, targets: list[ScrapeTarget]) -> list[ScrapedPrice]:
        results: list[ScrapedPrice] = []
        for target in targets:
            try:
                term = target.search_term or target.material_name
                url = f"https://www.olx.in/search?q={quote(term)}&state=TN"
                html = await self.fetch_with_retry(url)
                snapshot = self.write_raw_snapshot(
                    f"{target.material_id}_{target.district_id}_olx_{int(time.time() * 1000)}.html",
                    html,
                )
                prices, brand = self._extract_prices_and_brand(html)
                if not prices:
                    continue
                s_prices = sorted(prices)
                mid = len(s_prices) // 2
                if len(s_prices) % 2 == 0:
                    median = (s_prices[mid - 1] + s_prices[mid]) / 2.0
                else:
                    median = s_prices[mid]
                results.append(
                    ScrapedPrice(
                        district_id=target.district_id,
                        material_id=target.material_id,
                        price=round(median, 2),
                        brand_name=brand,
                        source="olx_scraper",
                        scraped_at=datetime.now(timezone.utc),
                        confidence=0.50,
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
