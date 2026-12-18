"""Flipkart search HTML price and brand scraper."""
from __future__ import annotations

import math
import re
import time
from datetime import datetime, timezone
from urllib.parse import quote

from planohub.services.scrapers.base import BaseScraper, ScrapedPrice, ScrapeTarget


def _extract_brand(html: str) -> str | None:
    seller_match = re.search(
        r"(?:Seller|Brand)[\s:]*([^<\n]*(?:[a-zA-Z][a-zA-Z0-9\s&+./()\-]*)?)",
        html,
        re.I,
    )
    if seller_match and seller_match.group(1):
        val = seller_match.group(1).strip()[:80]
        if val:
            return val
    brand_tag = re.search(
        r'<span[^>]*class="[^"]*brand[^"]*"[^>]*>([^<]*)</span>', html, re.I
    )
    if brand_tag and brand_tag.group(1):
        val = brand_tag.group(1).strip()[:80]
        if val:
            return val
    return None


class FlipkartScraper(BaseScraper):
    def __init__(self, *, rate_limit_ms: int | None = 3000) -> None:
        super().__init__(source="flipkart_scraper", rate_limit_ms=rate_limit_ms)

    def _build_query(self, target: ScrapeTarget) -> str:
        cat = str(target.category_name or "").lower()
        term = target.search_term or target.material_name
        return f"{term} labour" if ("labour" in cat or "labor" in cat) else term

    async def scrape(self, targets: list[ScrapeTarget]) -> list[ScrapedPrice]:
        results: list[ScrapedPrice] = []
        for target in targets:
            try:
                url = f"https://www.flipkart.com/search?q={quote(self._build_query(target))}"
                html = await self.fetch_with_retry(url)
                snapshot = self.write_raw_snapshot(
                    f"{target.material_id}_{target.district_id}_flipkart_{int(time.time() * 1000)}.html",
                    html,
                )

                prices: list[float] = []
                for m in re.finditer(r"₹([\d,]+(?:\.\d+)?)", html, re.I):
                    try:
                        val = float(m.group(1).replace(",", ""))
                    except ValueError:
                        continue
                    if math.isfinite(val) and val > 0:
                        prices.append(val)
                    if len(prices) >= 10:
                        break
                if not prices:
                    continue

                avg_price = round(sum(prices) / len(prices), 2)
                results.append(
                    ScrapedPrice(
                        district_id=target.district_id,
                        material_id=target.material_id,
                        price=avg_price,
                        brand_name=_extract_brand(html),
                        source="flipkart_scraper",
                        scraped_at=datetime.now(timezone.utc),
                        confidence=0.65,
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
