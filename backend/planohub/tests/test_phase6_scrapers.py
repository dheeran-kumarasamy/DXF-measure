"""Phase 6 tests: Offline HTML/PDF scrapers, confidence merge, anomaly quarantine, alerts, and scheduler."""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import fitz
import pytest

from planohub.services.scrapers.all_materials import AllMaterialsScraper
from planohub.services.scrapers.base import ScrapeTarget
from planohub.services.scrapers.exportersindia import ExportersIndiaScraper
from planohub.services.scrapers.flipkart import FlipkartScraper
from planohub.services.scrapers.indiamart import IndiaMartScraper
from planohub.services.scrapers.labour import LabourScraper
from planohub.services.scrapers.manager import ScraperManager
from planohub.services.scrapers.olx import OLXScraper
from planohub.services.scrapers.pwd_schedule import PWDScheduleScraper
from planohub.services.scrapers.scheduler import start_scraper_scheduler
from planohub.services.scrapers.tradekey import TradeKeyScraper
from planohub.tests.conftest import ensure_test_database


@pytest.mark.asyncio
async def test_all_individual_scrapers_offline_fixtures(monkeypatch, tmp_path):
    monkeypatch.setenv("SCRAPER_DATA_DIR", str(tmp_path / "raw"))
    monkeypatch.setenv("SCRAPER_RATE_LIMIT_MS", "0")

    target = ScrapeTarget(
        district_id="d1",
        district_name="Chennai",
        material_id="m1",
        material_name="OPC 53 Grade",
        category_name="Cement",
    )

    # 1. IndiaMART __NEXT_DATA__
    search_blob = {
        "props": {
            "pageProps": {
                "productData": {
                    "products": [
                        {
                            "filename": "opc-53-cement",
                            "isq": [{"name": "Brand", "options": ["UltraTech", "Dalmia", "Other"]}],
                            "lat_long_city_data": [
                                {"Chennai": {"city_mcat_url": "https://dir.indiamart.com/chennai/opc-53-cement.html"}}
                            ],
                        }
                    ]
                },
                "priceData": {"filters": [{"minPrice": 400, "maxPrice": 460}]},
            }
        }
    }
    city_blob = {
        "props": {
            "pageProps": {
                "supplierData": {"suppliers": [{"companyName": "Coromandel Supply Co"}]}
            }
        }
    }
    indiamart_search_html = f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(search_blob)}</script></html>'
    indiamart_city_html = f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(city_blob)}</script></html>'

    im = IndiaMartScraper(rate_limit_ms=0)
    with patch.object(
        im,
        "fetch_with_retry",
        new=AsyncMock(side_effect=[indiamart_search_html, indiamart_city_html]),
    ):
        im_res = await im.scrape([target])
    assert len(im_res) == 3
    assert {r.brand_name for r in im_res} == {"Coromandel Supply Co", "UltraTech", "Dalmia"}
    assert all(r.price == 430.0 and r.confidence == 0.70 for r in im_res)

    # 2. ExportersIndia
    exp_html = """
      <div class="companyname"><a href="#">Sri Murugan Traders</a></div>
      <p>Price ₹410 per bag and Rs. 430 per bag and INR 450</p>
    """
    exp = ExportersIndiaScraper(rate_limit_ms=0)
    with patch.object(exp, "fetch_with_retry", new=AsyncMock(return_value=exp_html)):
        exp_res = await exp.scrape([target])
    assert len(exp_res) == 1
    assert exp_res[0].brand_name == "Sri Murugan Traders"
    assert exp_res[0].price == 430.0
    assert exp_res[0].source == "aggregator_scraper"

    # 3. Flipkart
    fk_html = "<div>Brand: ACC Gold</div><span>₹420</span><span>₹440</span>"
    fk = FlipkartScraper(rate_limit_ms=0)
    with patch.object(fk, "fetch_with_retry", new=AsyncMock(return_value=fk_html)):
        fk_res = await fk.scrape([target])
    assert len(fk_res) == 1
    assert fk_res[0].price == 430.0
    assert fk_res[0].brand_name == "ACC Gold"

    # 4. TradeKey
    tk_html = "<div>Supplier: Deccan Cement Corp</div><div>Price: Rs. 415</div>"
    tk = TradeKeyScraper(rate_limit_ms=0)
    with patch.object(tk, "fetch_with_retry", new=AsyncMock(return_value=tk_html)):
        tk_res = await tk.scrape([target])
    assert len(tk_res) == 1
    assert tk_res[0].price == 415.0
    assert tk_res[0].brand_name == "Deccan Cement Corp"

    # 5. OLX
    olx_html = "<title>OPC Cement - Kaveri Hardware | Chennai</title><div>₹390 ₹410 ₹450</div>"
    olx = OLXScraper(rate_limit_ms=0)
    with patch.object(olx, "fetch_with_retry", new=AsyncMock(return_value=olx_html)):
        olx_res = await olx.scrape([target])
    assert len(olx_res) == 1
    assert olx_res[0].price == 410.0
    assert olx_res[0].brand_name == "Kaveri Hardware"

    # 6. PWD SOR PDF
    pdf_path = tmp_path / "pwd.pdf"
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 72), "Tamil Nadu PWD SOR Rate Schedule\nCement bag: Rs. 400.00\nSteel kg: Rs. 800.00")
    doc.save(str(pdf_path))
    doc.close()

    monkeypatch.setenv("PWD_SOR_PDF_PATH", str(pdf_path))
    pwd = PWDScheduleScraper()
    pwd_res = await pwd.scrape([target])
    assert len(pwd_res) == 1
    assert pwd_res[0].source == "pwd_schedule"
    assert 500 <= pwd_res[0].price <= 700  # mean 600 ±5% variance


@pytest.mark.asyncio
async def test_scraper_manager_anomaly_alerts_and_scheduler(monkeypatch, tmp_path):
    from planohub.core.db import close_db_pool, init_db_pool, query_all, transaction

    test_url = ensure_test_database()
    monkeypatch.setenv("DATABASE_URL", test_url)
    monkeypatch.setenv("SCRAPER_DATA_DIR", str(tmp_path / "raw"))
    monkeypatch.setenv("SCRAPER_RATE_LIMIT_MS", "0")
    monkeypatch.setenv("PRICE_ANOMALY_THRESHOLD", "0.3")
    monkeypatch.setenv("SCRAPER_TARGET_LIMIT", "1")
    monkeypatch.setenv("SCRAPER_PWD_ENABLED", "false")

    uid = uuid.uuid4().hex[:8]
    await init_db_pool(test_url)
    try:
        async with transaction() as conn:
            user = await (
                await conn.execute(
                    "INSERT INTO users (email, role) VALUES (%s, 'architect') RETURNING id",
                    (f"sc-{uid}@example.com",),
                )
            ).fetchone()
            dist = await (
                await conn.execute(
                    "INSERT INTO districts (name, region, lat, lng) VALUES (%s, 'north', 13.0, 80.0) RETURNING id, name",
                    (f"000ScrapeDist {uid}",),
                )
            ).fetchone()
            cat = await (
                await conn.execute(
                    "INSERT INTO material_categories (name, icon, sort_order) VALUES (%s, 'pickaxe', 0) RETURNING id",
                    (f"000LabourCat {uid}",),
                )
            ).fetchone()
            mat = await (
                await conn.execute(
                    "INSERT INTO materials (category_id, name, unit, sort_order) VALUES (%s, %s, 'per day', 0) RETURNING id, name",
                    (cat["id"], f"000Mason {uid}"),
                )
            ).fetchone()
            # Baseline previous price = 1000
            await conn.execute(
                """
                INSERT INTO price_records (material_id, district_id, price, brand_name, source, scraped_at, flagged)
                VALUES (%s, %s, 1000.00, 'Alpha Brand', 'seed_generator', %s, false)
                """,
                (mat["id"], dist["id"], datetime.now(timezone.utc) - timedelta(days=2)),
            )
            # Active price alert triggering when > 1050
            await conn.execute(
                """
                INSERT INTO price_alerts (user_id, material_id, district_id, condition, threshold, is_active)
                VALUES (%s, %s, %s, 'above', 1050.00, true)
                """,
                (user["id"], mat["id"], dist["id"]),
            )

        target = ScrapeTarget(
            district_id=str(dist["id"]),
            district_name=dist["name"],
            material_id=str(mat["id"]),
            material_name=mat["name"],
            category_name=f"000LabourCat {uid}",
        )

        # Case A: +10% (1100 vs 1000) -> accepted, inserts price_record & triggers price alert
        normal_blob = {
            "props": {
                "pageProps": {
                    "productData": {
                        "products": [{"isq": [{"name": "Brand", "options": ["Alpha Brand"]}]}]
                    },
                    "priceData": {"filters": [{"minPrice": 1100, "maxPrice": 1100}]},
                }
            }
        }
        normal_html = f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(normal_blob)}</script></html>'

        mgr = ScraperManager()
        with patch.object(mgr, "get_targets", new=AsyncMock(return_value=[target])), patch.object(
            mgr.india_mart, "fetch_with_retry", new=AsyncMock(return_value=normal_html)
        ), patch.object(mgr.aggregator, "scrape", new=AsyncMock(return_value=[])):
            res_ok = await mgr.run()
        assert res_ok["inserted"] == 1
        assert res_ok["flagged"] == 0

        alerts_fired = await query_all(
            "SELECT message FROM notifications WHERE user_id = %s", (user["id"],)
        )
        assert len(alerts_fired) == 1
        assert "above your threshold" in alerts_fired[0]["message"]

        # Case B: +90% spike (2100 vs 1100) -> quarantined in flagged_prices
        spike_blob = {
            "props": {
                "pageProps": {
                    "productData": {
                        "products": [{"isq": [{"name": "Brand", "options": ["Alpha Brand"]}]}]
                    },
                    "priceData": {"filters": [{"minPrice": 2100, "maxPrice": 2100}]},
                }
            }
        }
        spike_html = f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(spike_blob)}</script></html>'
        with patch.object(mgr, "get_targets", new=AsyncMock(return_value=[target])), patch.object(
            mgr.india_mart, "fetch_with_retry", new=AsyncMock(return_value=spike_html)
        ), patch.object(mgr.aggregator, "scrape", new=AsyncMock(return_value=[])):
            res_spike = await mgr.run()
        assert res_spike["inserted"] == 0
        assert res_spike["flagged"] == 1

        flagged_rows = await query_all(
            "SELECT new_price, review_status FROM flagged_prices WHERE material_id = %s AND district_id = %s",
            (mat["id"], dist["id"]),
        )
        assert len(flagged_rows) == 1
        assert float(flagged_rows[0]["new_price"]) == 2100.0
        assert flagged_rows[0]["review_status"] == "pending"

        # Verify LabourScraper + AllMaterialsScraper orchestration cleanly
        ls = LabourScraper()
        with patch.object(ls, "get_labour_targets", new=AsyncMock(return_value=[target])), patch.object(
            ls.india_mart, "fetch_with_retry", new=AsyncMock(return_value=normal_html)
        ), patch.object(ls.aggregator, "scrape", new=AsyncMock(return_value=[])):
            ls_res = await ls.run()
        assert ls_res["inserted"] == 1

        ams = AllMaterialsScraper()
        with patch.object(ams, "get_all_targets", new=AsyncMock(return_value=[target])), patch.object(
            ams.india_mart, "fetch_with_retry", new=AsyncMock(return_value=normal_html)
        ), patch.object(ams.material_tree, "scrape", new=AsyncMock(return_value=[])), patch.object(
            ams.flipkart, "scrape", new=AsyncMock(return_value=[])
        ), patch.object(
            ams.trade_key, "scrape", new=AsyncMock(return_value=[])
        ), patch.object(
            ams.olx, "scrape", new=AsyncMock(return_value=[])
        ):
            ams_res = await ams.run()
        assert ams_res["inserted"] == 1
        assert "indiamart_scraper" in ams_res["sourcesUsed"]

        # Verify APScheduler registers all 9 expected cron jobs & shuts down cleanly
        scheduler = start_scraper_scheduler()
        try:
            job_ids = {job.id for job in scheduler.get_jobs()}
            assert {
                "indiamart",
                "pwd",
                "aggregator",
                "all-materials-weekly",
                "indiamart-daily",
                "aggregator-daily",
                "pwd-daily",
                "labour-daily",
                "all-materials-daily",
            }.issubset(job_ids)
        finally:
            scheduler.shutdown(wait=False)
    finally:
        await close_db_pool()
