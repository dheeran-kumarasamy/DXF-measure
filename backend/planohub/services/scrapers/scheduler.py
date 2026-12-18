"""APScheduler cron orchestration and manual scraper trigger entrypoints."""
from __future__ import annotations

import os
from typing import Any
from zoneinfo import ZoneInfo

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger

from planohub.core.config import parse_bool
from planohub.services.scrapers.all_materials import AllMaterialsScraper
from planohub.services.scrapers.labour import LabourScraper
from planohub.services.scrapers.manager import ScraperManager

_manager = ScraperManager()
_labour_scraper = LabourScraper()
_all_materials_scraper = AllMaterialsScraper()


async def run_scrapers(source: str | None = None) -> dict[str, Any]:
    return await _manager.run(source)


async def run_labour_scraper() -> dict[str, Any]:
    return await _labour_scraper.run()


async def run_all_materials_scraper() -> dict[str, Any]:
    return await _all_materials_scraper.run()


def start_scraper_scheduler() -> AsyncIOScheduler:
    """Register periodic and daily price-scraper jobs on AsyncIOScheduler."""
    tz_name = os.environ.get("CRON_TIMEZONE") or "Asia/Kolkata"
    tz = ZoneInfo(tz_name)
    scheduler = AsyncIOScheduler(timezone=tz)

    def _add(job_id: str, expr: str, fn: Any) -> None:
        scheduler.add_job(
            fn,
            trigger=CronTrigger.from_crontab(expr, timezone=tz),
            id=job_id,
            max_instances=1,
            coalesce=True,
            replace_existing=True,
        )

    _add("indiamart", "5 */6 * * *", lambda: _manager.run("indiamart"))
    _add("pwd", "10 3 * * 1", lambda: _manager.run("pwd"))
    _add("aggregator", "15 2 * * *", lambda: _manager.run("aggregator"))
    _add("all-materials-weekly", "0 4 * * 0", _all_materials_scraper.run)

    daily_specs = (
        ("indiamart-daily", "SCRAPER_DAILY_INDIAMART_ENABLED", "SCRAPER_DAILY_INDIAMART_CRON", "0 2 * * *", lambda: _manager.run("indiamart")),
        ("aggregator-daily", "SCRAPER_DAILY_AGGREGATOR_ENABLED", "SCRAPER_DAILY_AGGREGATOR_CRON", "10 2 * * *", lambda: _manager.run("aggregator")),
        ("pwd-daily", "SCRAPER_DAILY_PWD_ENABLED", "SCRAPER_DAILY_PWD_CRON", "20 2 * * *", lambda: _manager.run("pwd")),
        ("labour-daily", "SCRAPER_DAILY_LABOUR_ENABLED", "SCRAPER_DAILY_LABOUR_CRON", "30 2 * * *", _labour_scraper.run),
        ("all-materials-daily", "SCRAPER_DAILY_ALL_MATERIALS_ENABLED", "SCRAPER_DAILY_ALL_MATERIALS_CRON", "40 2 * * *", _all_materials_scraper.run),
    )
    for job_id, flag_env, cron_env, default_cron, fn in daily_specs:
        if parse_bool(os.environ.get(flag_env), True):
            expr = os.environ.get(cron_env) or default_cron
            _add(job_id, expr, fn)

    scheduler.start()
    print(f"✅ Price scraper schedules initialized (timezone: {tz_name})")
    return scheduler
