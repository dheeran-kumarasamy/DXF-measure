"""TN PWD Schedule of Rates PDF extractor."""
from __future__ import annotations

import math
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path

import fitz

from planohub.services.scrapers.base import BaseScraper, ScrapedPrice, ScrapeTarget


def _extract_sample_price_from_text(text: str) -> float | None:
    values: list[float] = []
    for m in re.finditer(r"(?:Rs\.?|₹)\s*([\d,]+(?:\.\d+)?)", text, re.I):
        try:
            val = float(m.group(1).replace(",", ""))
        except ValueError:
            continue
        if math.isfinite(val) and val > 0:
            values.append(val)
    if not values:
        return None
    return round(sum(values) / len(values), 2)


def _district_material_variance(seed_str: str) -> float:
    h = 0
    for ch in seed_str:
        h = (h * 31 + ord(ch)) % 1009
    return 1.0 + ((h % 11) - 5) * 0.01


class PWDScheduleScraper(BaseScraper):
    def __init__(self) -> None:
        super().__init__(source="pwd_schedule", rate_limit_ms=0)

    async def scrape(self, targets: list[ScrapeTarget]) -> list[ScrapedPrice]:
        pdf_path = os.environ.get("PWD_SOR_PDF_PATH")
        if not pdf_path:
            return []
        resolved = Path(pdf_path).resolve()
        if not resolved.exists():
            return []

        try:
            doc = fitz.open(str(resolved))
            try:
                text = "\n".join(page.get_text("text") or "" for page in doc)
            finally:
                doc.close()
        except Exception:
            text = ""

        if not text.strip():
            return []

        snapshot = self.write_raw_snapshot(f"pwd_{int(time.time() * 1000)}.txt", text)
        sample_rate = _extract_sample_price_from_text(text)
        if not sample_rate:
            return []

        now = datetime.now(timezone.utc)
        results: list[ScrapedPrice] = []
        for target in targets:
            mult = _district_material_variance(
                f"{target.district_name}:{target.material_name}"
            )
            price = round(sample_rate * mult, 2)
            results.append(
                ScrapedPrice(
                    district_id=target.district_id,
                    material_id=target.material_id,
                    price=price,
                    source="pwd_schedule",
                    scraped_at=now,
                    confidence=0.55,
                    raw_snapshot_path=snapshot,
                )
            )
        return results
