"""IndiaMART Next.js SSR scraper extracting ISQ brands, city suppliers, and price filters."""
from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

from planohub.services.scrapers.base import BaseScraper, ScrapedPrice, ScrapeTarget


def _normalize_brand(value: str) -> str:
    cleaned = re.sub(r"\s+", " ", value)
    cleaned = re.sub(r"[^a-zA-Z0-9&+./()\- ]", "", cleaned).strip()
    return cleaned[:80]


class IndiaMartScraper(BaseScraper):
    def __init__(self, *, rate_limit_ms: int | None = None) -> None:
        super().__init__(source="indiamart_scraper", rate_limit_ms=rate_limit_ms)

    def _parse_next_data(self, html: str) -> dict[str, Any] | None:
        match = re.search(
            r'<script id="__NEXT_DATA__" type="application/json">([\s\S]*?)</script>',
            html,
        )
        if not match:
            return None
        try:
            data = json.loads(match.group(1))
            return data if isinstance(data, dict) else None
        except Exception:
            return None

    def _extract_isq_brands(self, products: list[Any]) -> list[str]:
        brands: list[str] = []
        seen: set[str] = set()
        for product in products:
            if not isinstance(product, dict):
                continue
            for spec in product.get("isq") or []:
                if not isinstance(spec, dict):
                    continue
                if str(spec.get("name") or "").lower() == "brand":
                    for opt in spec.get("options") or []:
                        if isinstance(opt, str) and opt and opt != "Other" and len(opt) > 1:
                            b = _normalize_brand(opt)
                            if b and b not in seen:
                                seen.add(b)
                                brands.append(b)
        return brands[:12]

    def _extract_price_from_filters(self, filters: list[Any]) -> float | None:
        if not filters:
            return None
        bounded = [
            f
            for f in filters
            if isinstance(f, dict)
            and float(f.get("minPrice") or 0) > 0
            and float(f.get("maxPrice") or 0) > 0
        ]
        if not bounded:
            first = filters[0] if isinstance(filters[0], dict) else {}
            min_p = float(first.get("minPrice") or 0)
            return min_p * 1.5 if min_p > 0 else None
        mid = bounded[len(bounded) // 2]
        return (float(mid["minPrice"]) + float(mid["maxPrice"])) / 2.0

    def _find_city_mcat_url(
        self, products: list[Any], district_name: str
    ) -> str | None:
        slug = re.sub(r"\s+", "-", district_name.lower().strip())
        for product in products:
            if not isinstance(product, dict):
                continue
            for entry in product.get("lat_long_city_data") or []:
                if not isinstance(entry, dict):
                    continue
                for city, data in entry.items():
                    if re.sub(r"\s+", "-", str(city).lower().strip()) == slug:
                        if isinstance(data, dict) and isinstance(
                            data.get("city_mcat_url"), str
                        ):
                            return data["city_mcat_url"]
            filename = product.get("filename")
            if isinstance(filename, str) and filename:
                return f"https://dir.indiamart.com/{slug}/{filename}.html"
        return None

    def _extract_company_names(self, next_data: dict[str, Any]) -> list[str]:
        pp = (next_data.get("props") or {}).get("pageProps") or {}
        if not isinstance(pp, dict):
            return []
        candidates = (
            (pp.get("supplierData") or {}).get("suppliers")
            or (pp.get("productData") or {}).get("suppliers")
            or pp.get("listings")
            or pp.get("results")
            or []
        )
        names: list[str] = []
        for item in candidates:
            if not isinstance(item, dict):
                continue
            name = (
                item.get("companyName")
                or item.get("company_name")
                or item.get("company")
                or item.get("name")
            )
            if isinstance(name, str) and len(name) > 2:
                names.append(_normalize_brand(name))
            if len(names) >= 10:
                break
        return names

    async def scrape(self, targets: list[ScrapeTarget]) -> list[ScrapedPrice]:
        results: list[ScrapedPrice] = []
        now = datetime.now(timezone.utc)

        for target in targets:
            try:
                term = target.search_term or target.material_name
                query = quote(f"{term} {target.district_name} Tamil Nadu market price")
                url = f"https://dir.indiamart.com/search.mp?ss={query}"
                html = await self.fetch_with_retry(url)
                snapshot = self.write_raw_snapshot(
                    f"{target.material_id}_{target.district_id}_{int(time.time() * 1000)}.html",
                    html,
                )

                next_data = self._parse_next_data(html)
                if not next_data:
                    self.log_structured(
                        {
                            "level": "warn",
                            "district": target.district_name,
                            "material": target.material_name,
                            "message": "IndiaMART: no __NEXT_DATA__ found in response",
                        }
                    )
                    continue

                page_props = (next_data.get("props") or {}).get("pageProps") or {}
                products = (
                    (page_props.get("productData") or {}).get("products")
                    or page_props.get("products")
                    or []
                )
                isq_brands = self._extract_isq_brands(products)
                price_filters = (page_props.get("priceData") or {}).get("filters") or []
                estimated = self._extract_price_from_filters(price_filters)

                company_brands: list[str] = []
                city_url = self._find_city_mcat_url(products, target.district_name)
                if city_url:
                    try:
                        city_html = await self.fetch_with_retry(city_url)
                        city_next = self._parse_next_data(city_html)
                        if city_next:
                            company_brands = self._extract_company_names(city_next)
                    except Exception:
                        pass

                if not estimated:
                    continue

                all_brands = list(dict.fromkeys([*company_brands, *isq_brands]))
                price_val = round(estimated, 2)
                if all_brands:
                    for brand in all_brands:
                        results.append(
                            ScrapedPrice(
                                district_id=target.district_id,
                                material_id=target.material_id,
                                price=price_val,
                                brand_name=brand,
                                source="indiamart_scraper",
                                scraped_at=now,
                                confidence=0.70,
                                raw_snapshot_path=snapshot,
                            )
                        )
                else:
                    results.append(
                        ScrapedPrice(
                            district_id=target.district_id,
                            material_id=target.material_id,
                            price=price_val,
                            source="indiamart_scraper",
                            scraped_at=now,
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
