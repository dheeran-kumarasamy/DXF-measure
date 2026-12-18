"""Base HTTP scraper utilities, rate limiting, snapshot logging, and DB persistence helpers."""
from __future__ import annotations

import asyncio
import json
import os
import random
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

from planohub.core.config import get_scraper_data_dir
from planohub.core.db import execute, query_one
from planohub.services.alerts.price_alerts import process_price_alerts


@dataclass(slots=True)
class ScrapeTarget:
    district_id: str
    district_name: str
    material_id: str
    material_name: str
    category_name: str | None = None
    search_term: str | None = None


@dataclass(slots=True)
class ScrapedPrice:
    district_id: str
    material_id: str
    price: float
    source: str
    scraped_at: datetime
    confidence: float
    brand_name: str | None = None
    raw_snapshot_path: str | None = None


class BaseScraper(ABC):
    """Shared async HTTP retry client, raw HTML/text archival, and structured logger."""

    def __init__(
        self,
        *,
        source: str,
        rate_limit_ms: int | None = None,
        user_agents: list[str] | None = None,
        proxy_url: str | None = None,
        retries: int = 3,
    ) -> None:
        self.source = source
        env_rate = int(float(os.environ.get("SCRAPER_RATE_LIMIT_MS") or "2000"))
        self.rate_limit_ms = env_rate if rate_limit_ms is None else rate_limit_ms
        if user_agents is not None:
            self.user_agents = user_agents
        else:
            self.user_agents = [
                u.strip()
                for u in (os.environ.get("SCRAPER_USER_AGENTS") or "").split(",")
                if u.strip()
            ]
        self.proxy_url = proxy_url or os.environ.get("SCRAPER_PROXY_URL") or None
        self.retries = retries

    def pick_user_agent(self) -> str:
        if not self.user_agents:
            return "Mozilla/5.0 (compatible; TNPriceTrackerBot/1.0; +https://example.com/bot)"
        return random.choice(self.user_agents)

    async def fetch_with_retry(self, url: str) -> str:
        last_err: Exception | None = None
        for attempt in range(self.retries):
            try:
                if self.rate_limit_ms > 0:
                    await asyncio.sleep(self.rate_limit_ms / 1000.0)
                target_url = (
                    f"{self.proxy_url}{quote(url, safe='')}" if self.proxy_url else url
                )
                async with httpx.AsyncClient(
                    timeout=20.0, follow_redirects=True
                ) as client:
                    resp = await client.get(
                        target_url, headers={"user-agent": self.pick_user_agent()}
                    )
                if resp.status_code >= 400:
                    raise RuntimeError(f"HTTP {resp.status_code} for {url}")
                return resp.text
            except Exception as exc:
                last_err = exc
                wait_s = (self.rate_limit_ms * (2**attempt)) / 1000.0
                if wait_s > 0:
                    await asyncio.sleep(wait_s)
        raise last_err if last_err else RuntimeError("Failed to fetch URL")

    def write_raw_snapshot(self, filename: str, content: str) -> str:
        target_dir = get_scraper_data_dir() / self.source
        target_dir.mkdir(parents=True, exist_ok=True)
        file_path = target_dir / filename
        file_path.write_text(content, encoding="utf-8")
        return str(file_path)

    def log_structured(self, payload: dict[str, Any]) -> None:
        event = {
            "source": self.source,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            **payload,
        }
        print(json.dumps(event))

    @abstractmethod
    async def scrape(self, targets: list[ScrapeTarget]) -> list[ScrapedPrice]:
        """Scrape target material/district combinations."""


def merge_best_prices(
    records: list[ScrapedPrice], *, include_brand: bool = True
) -> list[ScrapedPrice]:
    """Keep highest-confidence (then freshest, then branded) record per target key."""
    best: dict[str, ScrapedPrice] = {}
    for rec in records:
        if include_brand:
            key = f"{rec.material_id}:{rec.district_id}:{(rec.brand_name or '').lower()}"
        else:
            key = f"{rec.material_id}:{rec.district_id}"

        prev = best.get(key)
        if not prev:
            best[key] = rec
            continue

        replace = False
        if rec.confidence > prev.confidence:
            replace = True
        elif rec.confidence == prev.confidence:
            if rec.scraped_at > prev.scraped_at:
                replace = True
            elif (
                rec.scraped_at == prev.scraped_at
                and rec.brand_name
                and not prev.brand_name
            ):
                replace = True
        if replace:
            best[key] = rec

    return list(best.values())


async def persist_scraped_price(
    record: ScrapedPrice,
    *,
    check_anomaly: bool = False,
    anomaly_threshold: float = 0.3,
) -> dict[str, bool]:
    """Insert a scraped price or quarantine anomalous swings into flagged_prices."""
    if check_anomaly:
        latest = await query_one(
            """
            SELECT price
            FROM price_records
            WHERE material_id = %s
              AND district_id = %s
              AND COALESCE(brand_name, '') = COALESCE(%s, '')
            ORDER BY scraped_at DESC
            LIMIT 1
            """,
            (record.material_id, record.district_id, record.brand_name),
        )
        prev_price = float(latest["price"]) if latest and latest.get("price") else None
        if prev_price and prev_price > 0:
            diff_ratio = abs(record.price - prev_price) / prev_price
            if diff_ratio > anomaly_threshold:
                await execute(
                    """
                    INSERT INTO flagged_prices (
                      material_id, district_id, previous_price, new_price,
                      diff_ratio, source, scraped_at, raw_snapshot_path
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        record.material_id,
                        record.district_id,
                        prev_price,
                        record.price,
                        diff_ratio,
                        record.source,
                        record.scraped_at,
                        record.raw_snapshot_path,
                    ),
                )
                return {"inserted": False, "flagged": True}

    await execute(
        """
        INSERT INTO price_records (
          material_id, district_id, price, brand_name, source, scraped_at, flagged, created_at
        )
        VALUES (%s, %s, %s, %s, %s, %s, false, now())
        """,
        (
            record.material_id,
            record.district_id,
            record.price,
            record.brand_name,
            record.source,
            record.scraped_at,
        ),
    )

    if check_anomaly:
        await process_price_alerts(
            record.material_id, record.district_id, record.price
        )

    return {"inserted": True, "flagged": False}
