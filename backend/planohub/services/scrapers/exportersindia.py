"""ExportersIndia aggregator scraper replacing legacy MaterialTree source."""
from __future__ import annotations

import math
import re
import time
from datetime import datetime, timezone
from urllib.parse import quote

from planohub.services.scrapers.base import BaseScraper, ScrapedPrice, ScrapeTarget


class ExportersIndiaScraper(BaseScraper):
    def __init__(self, *, rate_limit_ms: int | None = None) -> None:
        super().__init__(source="aggregator_scraper", rate_limit_ms=rate_limit_ms)

    def _build_query(self, target: ScrapeTarget) -> str:
        cat = str(target.category_name or "").lower()
        term = target.search_term or target.material_name
        if "labour" in cat or "labor" in cat:
            return f"{term} labour wages {target.district_name} Tamil Nadu"
        return f"{term} price {target.district_name} Tamil Nadu"

    def _extract_company_names(self, html: str) -> list[str]:
        names: list[str] = []
        seen: set[str] = set()
        patterns = (
            r'class="companyname"[^>]*>\s*<a[^>]*>([^<]{2,80})</a>',
            r'class="company-?name"[^>]*>([^<]{2,80})</',
            r'<a[^>]+data-company="([^"]{2,80})"',
        )
        for pat in patterns:
            for m in re.finditer(pat, html, re.I):
                name = re.sub(r"\s+", " ", (m.group(1) or "").strip())
                if name and name.lower() not in seen:
                    seen.add(name.lower())
                    names.append(name[:80])

        kw = re.compile(
            r"\b(Pvt|Ltd|Limited|Enterprises|Traders|Industries|Trading|Supplier|Agency|Works)\b",
            re.I,
        )
        for m in re.finditer(r"<h[23][^>]*>([^<]{5,80})</h[23]>", html, re.I):
            text = (m.group(1) or "").strip()
            if kw.search(text) and text.lower() not in seen:
                seen.add(text.lower())
                names.append(text[:80])

        return names[:8]

    def _extract_prices(self, html: str) -> list[float]:
        values: list[float] = []
        for m in re.finditer(r"(?:₹|Rs\.?\s?|INR\s?)([\d,]+(?:\.\d+)?)", html, re.I):
            try:
                val = float(m.group(1).replace(",", ""))
            except ValueError:
                continue
            if math.isfinite(val) and 0 < val < 10_000_000:
                values.append(val)
        return values

    async def scrape(self, targets: list[ScrapeTarget]) -> list[ScrapedPrice]:
        results: list[ScrapedPrice] = []
        for target in targets:
            try:
                query = quote(self._build_query(target))
                url = f"https://www.exportersindia.com/search.php?q={query}"
                html = await self.fetch_with_retry(url)
                snapshot = self.write_raw_snapshot(
                    f"{target.material_id}_{target.district_id}_{int(time.time() * 1000)}.html",
                    html,
                )

                prices = self._extract_prices(html)
                if not prices:
                    continue

                sorted_prices = sorted(prices)
                median_price = round(sorted_prices[len(sorted_prices) // 2], 2)
                companies = self._extract_company_names(html)
                now = datetime.now(timezone.utc)

                if companies:
                    for company in companies:
                        results.append(
                            ScrapedPrice(
                                district_id=target.district_id,
                                material_id=target.material_id,
                                price=median_price,
                                brand_name=company,
                                source="aggregator_scraper",
                                scraped_at=now,
                                confidence=0.55,
                                raw_snapshot_path=snapshot,
                            )
                        )
                else:
                    results.append(
                        ScrapedPrice(
                            district_id=target.district_id,
                            material_id=target.material_id,
                            price=median_price,
                            source="aggregator_scraper",
                            scraped_at=now,
                            confidence=0.45,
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


MaterialTreeScraper = ExportersIndiaScraper
