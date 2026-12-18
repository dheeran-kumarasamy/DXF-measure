"""CLI entrypoint to scrape daily labour rates across all districts."""
from __future__ import annotations

import asyncio

from planohub.core.db import close_db_pool, init_db_pool
from planohub.services.scrapers.labour import LabourScraper


async def _main() -> None:
    await init_db_pool()
    try:
        result = await LabourScraper().run()
        print(f"✅ Labour scrape completed: {result}")
    finally:
        await close_db_pool()


if __name__ == "__main__":
    asyncio.run(_main())
