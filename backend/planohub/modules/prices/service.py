"""Market price tracker queries, comparison, bookmarks, alerts, and inquiries."""
from __future__ import annotations

import asyncio
import os
import re
from datetime import date, datetime
from typing import Any
from weakref import WeakKeyDictionary

import psycopg
from planohub.core.db import execute, query_all, query_one
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows


def _parse_range_to_days(range_str: str | None) -> int:
    if not range_str:
        return 90
    match = re.match(r"^(\d+)(d)?$", range_str.strip(), re.I)
    if not match:
        return 90
    days = int(match.group(1))
    if days <= 0:
        return 90
    return min(days, 365)


def _resolve_trend(latest: float, baseline: float | None) -> tuple[str, float]:
    if baseline is None or baseline <= 0:
        return ("stable", 0.0)
    pct = round(((latest - baseline) / baseline) * 100.0, 2)
    if abs(pct) < 0.5:
        return ("stable", pct)
    return ("up" if pct > 0 else "down", pct)


def _iso_str(val: Any) -> str:
    if isinstance(val, (datetime, date)):
        return val.isoformat()
    if val:
        return str(val)
    return ""


REGION_LABELS: dict[str, str] = {
    "north": "North Tamil Nadu",
    "west": "West Tamil Nadu · Kongu Industrial Belt",
    "central": "Central Tamil Nadu · Cauvery Delta",
    "south": "South Tamil Nadu · Coastal & Heritage Corridor",
}

DISTRICT_DETAILS: dict[str, dict[str, str]] = {
    "Chennai": {"headquarters": "Chennai", "pinPrefix": "600", "zoneType": "Metro / Coastal Port Hub", "summary": "High-rise commercial & residential hub; bulk OPC/PPC cement, TMT steel & coastal anti-corrosion demand."},
    "Coimbatore": {"headquarters": "Coimbatore", "pinPrefix": "641", "zoneType": "Western Industrial Corridor", "summary": "Major manufacturing & crusher belt; strong M-Sand, blue metal aggregate & steel fabrication supply."},
    "Madurai": {"headquarters": "Madurai", "pinPrefix": "625", "zoneType": "Southern Urban Hub", "summary": "Key southern distribution point for red clay bricks, fly ash blocks, OPC cement & TMT bars."},
    "Tiruchirappalli": {"headquarters": "Tiruchirappalli", "pinPrefix": "620", "zoneType": "Central Transit Hub", "summary": "Central Tamil Nadu cement corridor (Ariyalur-Dalmiapuram belt) with competitive PPC/OPC rates."},
    "Salem": {"headquarters": "Salem", "pinPrefix": "636", "zoneType": "Steel & Mineral Belt", "summary": "Proximity to Salem steel plants and granite quarries keeps TMT and crushed aggregate supply steady."},
    "Tirunelveli": {"headquarters": "Tirunelveli", "pinPrefix": "627", "zoneType": "Southern Mineral Zone", "summary": "Deep-south cement, limestone, and red brick production zone serving residential & infrastructure builds."},
    "Erode": {"headquarters": "Erode", "pinPrefix": "638", "zoneType": "Kongu Agri-Industrial", "summary": "Active textile & commercial warehouse builds driving AAC block, steel, and M-Sand volume."},
    "Vellore": {"headquarters": "Vellore", "pinPrefix": "632", "zoneType": "North-West Transit Belt", "summary": "Institutional, hospital, and highway corridor with strong brick kiln & crushed stone availability."},
    "Thoothukudi": {"headquarters": "Thoothukudi", "pinPrefix": "628", "zoneType": "Deep-Sea Port & Coastal", "summary": "Maritime port city; imported coal/slag supply supports coastal PSC cement & timber depots."},
    "Dindigul": {"headquarters": "Dindigul", "pinPrefix": "624", "zoneType": "Southern Foothills", "summary": "Hill-fringe & plains mix supplying quarry aggregates, granite, and chamber bricks."},
    "Thanjavur": {"headquarters": "Thanjavur", "pinPrefix": "613", "zoneType": "Cauvery Delta", "summary": "Delta alluvial foundation conditions prioritize raft/pile steel, river/M-sand, and fly ash blocks."},
    "Virudhunagar": {"headquarters": "Virudhunagar", "pinPrefix": "626", "zoneType": "Southern Cement & Quarry Belt", "summary": "Home to major cement works and stone crushers providing factory-gate cement & aggregate pricing."},
    "Tiruppur": {"headquarters": "Tiruppur", "pinPrefix": "641", "zoneType": "Industrial Factory Hub", "summary": "Pre-engineered industrial sheds & housing drive wide-flange steel, solid blocks, and RMC demand."},
    "Kancheepuram": {"headquarters": "Kancheepuram", "pinPrefix": "631", "zoneType": "Chennai Fringe Growth Belt", "summary": "Fast-urbanizing industrial & housing belt near Sriperumbudur/Oragadam automotive corridors."},
    "Cuddalore": {"headquarters": "Cuddalore", "pinPrefix": "607", "zoneType": "East Coast Industrial", "summary": "Coastal saline-zone projects emphasize PSC cement, corrosion-resistant TMT & fly-ash masonry."},
    "Kanyakumari": {"headquarters": "Nagercoil", "pinPrefix": "629", "zoneType": "Southernmost Coastal & Hills", "summary": "High rainfall coastal/hill builds favor sloped clay-tile roofing, granite rubble & timber."},
    "Karur": {"headquarters": "Karur", "pinPrefix": "639", "zoneType": "Central Crusher Belt", "summary": "Major crushed M-Sand, P-Sand, and quarry metal supplier across central & western districts."},
    "Nagapattinam": {"headquarters": "Nagapattinam", "pinPrefix": "611", "zoneType": "Coastal Delta", "summary": "Cyclone-resilient coastal concrete specs with high-grade PPC/PSC cement & coated rebar."},
    "Namakkal": {"headquarters": "Namakkal", "pinPrefix": "637", "zoneType": "Logistics & Poultry Shed Belt", "summary": "Transport hub lowering inter-district freight rates for steel, timber, and structural concrete."},
    "Perambalur": {"headquarters": "Perambalur", "pinPrefix": "621", "zoneType": "Central Cement Corridor", "summary": "Surrounded by limestone-cement clusters supporting economical cement procurement."},
    "Pudukkottai": {"headquarters": "Pudukkottai", "pinPrefix": "622", "zoneType": "Granite & Quarry Region", "summary": "Rich stone quarry cluster delivering competitive blue metal and masonry stone supply."},
    "Ramanathapuram": {"headquarters": "Ramanathapuram", "pinPrefix": "623", "zoneType": "Coastal Peninsula", "summary": "Coastal haulage adds freight margin; PSC cement and hollow concrete blocks are widely used."},
    "Sivaganga": {"headquarters": "Sivaganga", "pinPrefix": "630", "zoneType": "Southern Heritage Belt", "summary": "Traditional Chettinad lime/brick craftsmanship alongside modern RCC & AAC block construction."},
    "Theni": {"headquarters": "Theni", "pinPrefix": "625", "zoneType": "Western Ghats Foothills", "summary": "Valley terrain balancing hillside rubble stone masonry and residential RCC structures."},
    "The Nilgiris": {"headquarters": "Udhagamandalam (Ooty)", "pinPrefix": "643", "zoneType": "Hill Station / Western Ghats", "summary": "Steep-gradient haulage premiums apply; sloped roofs, stone retaining walls & timber joinery."},
    "Tiruvarur": {"headquarters": "Tiruvarur", "pinPrefix": "610", "zoneType": "Cauvery Delta Plains", "summary": "Clay-soil delta region relying on deep footings, M-Sand, and local fly ash brick supply."},
    "Villupuram": {"headquarters": "Villupuram", "pinPrefix": "605", "zoneType": "Northern Highway Corridor", "summary": "NH-45 logistics link supporting steady red brick, M-Sand, and cement deliveries."},
    "Ariyalur": {"headquarters": "Ariyalur", "pinPrefix": "621", "zoneType": "Tamil Nadu Cement Bowl", "summary": "Primary limestone & cement manufacturing hub with lowest source-gate cement rates."},
    "Krishnagiri": {"headquarters": "Krishnagiri", "pinPrefix": "635", "zoneType": "Hosur Border Quarry & Auto Hub", "summary": "Granite, P-Sand, and industrial warehousing hub adjacent to Bengaluru metropolitan corridor."},
    "Dharmapuri": {"headquarters": "Dharmapuri", "pinPrefix": "636", "zoneType": "North-West Granite Zone", "summary": "Quarried granite stone, solid concrete blocks, and residential RCC frame supply."},
    "Tiruvannamalai": {"headquarters": "Tiruvannamalai", "pinPrefix": "606", "zoneType": "North-Central Belt", "summary": "Growing residential & temple-town construction driving red clay brick and OPC/PPC demand."},
    "Chengalpattu": {"headquarters": "Chengalpattu", "pinPrefix": "603", "zoneType": "Chennai Southern Growth Belt", "summary": "GST Road IT & residential corridor with strong RMC, AAC block, and TMT steel demand."},
    "Kallakurichi": {"headquarters": "Kallakurichi", "pinPrefix": "606", "zoneType": "Central-North Agri & Quarry Belt", "summary": "Emerging residential & rural infrastructure market fed by Salem-Villupuram material corridors."},
    "Mayiladuthurai": {"headquarters": "Mayiladuthurai", "pinPrefix": "609", "zoneType": "Coastal Cauvery Delta", "summary": "Delta alluvial builds prioritizing fly ash bricks, M-Sand, and corrosion-resistant steel."},
    "Ranipet": {"headquarters": "Ranipet", "pinPrefix": "632", "zoneType": "Industrial & Leather Corridor", "summary": "Industrial sheds and NH-48 transit hub with steady aggregate, cement, and steel supply."},
    "Tenkasi": {"headquarters": "Tenkasi", "pinPrefix": "627", "zoneType": "Western Ghats Foothills", "summary": "Foothill residential & resort builds using red clay bricks, quarry metal, and tile roofing."},
    "Tirupathur": {"headquarters": "Tirupathur", "pinPrefix": "635", "zoneType": "North-West Transit Belt", "summary": "Serving residential & institutional builds between Vellore and Krishnagiri granite belts."},
    "Tiruvallur": {"headquarters": "Tiruvallur", "pinPrefix": "602", "zoneType": "Chennai Industrial & Logistics Belt", "summary": "High-volume warehousing, industrial parks, and suburban housing driving bulk cement & steel."},
}


_CATALOG_LOCKS: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = WeakKeyDictionary()
_CATALOG_STATUS: dict[str, Any] = {
    "status": "pending",
    "districts": None,
    "categories": None,
    "error": None,
}


def _get_catalog_lock() -> asyncio.Lock:
    loop = asyncio.get_running_loop()
    lock = _CATALOG_LOCKS.get(loop)
    if lock is None:
        lock = asyncio.Lock()
        _CATALOG_LOCKS[loop] = lock
    return lock


def get_price_catalog_status() -> dict[str, Any]:
    return dict(_CATALOG_STATUS)


async def ensure_price_tracker_catalog(*, days: int = 30) -> dict[str, Any]:
    """Ensure districts state column exists and auto-seed Price Tracker catalog when empty."""
    lock = _get_catalog_lock()
    async with lock:
        try:
            try:
                await execute(
                    "ALTER TABLE districts ADD COLUMN IF NOT EXISTS state VARCHAR(120) NOT NULL DEFAULT 'Tamil Nadu'"
                )
            except Exception as ddl_exc:
                print(f"[PriceTracker] State column notice: {ddl_exc}")

            dist_cnt_row = await query_one("SELECT COUNT(*)::int AS cnt FROM districts")
            cat_cnt_row = await query_one("SELECT COUNT(*)::int AS cnt FROM material_categories")
            dist_cnt = int((dist_cnt_row or {}).get("cnt") or 0)
            cat_cnt = int((cat_cnt_row or {}).get("cnt") or 0)

            if dist_cnt < 38 or cat_cnt < 6:
                from planohub.scripts.seed import seed_price_tracker

                summary = await seed_price_tracker(days=days)
                dist_cnt = int(summary.get("districts") or dist_cnt)
                cat_cnt = int(summary.get("categories") or cat_cnt)
                print(f"[PriceTracker] Auto-seeded catalog & prices: {summary}")

            _CATALOG_STATUS.update(
                {
                    "status": "ready",
                    "districts": dist_cnt,
                    "categories": cat_cnt,
                    "error": None,
                }
            )
            return dict(_CATALOG_STATUS)
        except Exception as exc:
            _CATALOG_STATUS.update(
                {
                    "status": "error",
                    "error": str(exc),
                }
            )
            print(f"[PriceTracker] Auto-seed error: {exc}")
            raise


async def _fetch_district_rows() -> list[dict[str, Any]]:
    try:
        return await query_all(
            "SELECT id, name, region, lat, lng, COALESCE(state, 'Tamil Nadu') AS state FROM districts ORDER BY name ASC"
        )
    except psycopg.errors.UndefinedColumn:
        return await query_all(
            "SELECT id, name, region, lat, lng FROM districts ORDER BY name ASC"
        )


async def get_all_districts() -> list[dict[str, Any]]:
    rows = await _fetch_district_rows()
    if not rows and not os.environ.get("PYTEST_CURRENT_TEST"):
        try:
            await ensure_price_tracker_catalog()
            rows = await _fetch_district_rows()
        except Exception:
            pass

    enriched: list[dict[str, Any]] = []
    for row in serialize_rows(rows):
        name = str(row.get("name") or "")
        region = str(row.get("region") or "central")
        meta = DISTRICT_DETAILS.get(name, {})
        enriched.append(
            {
                **row,
                "state": row.get("state") or "Tamil Nadu",
                "regionLabel": REGION_LABELS.get(region, "Tamil Nadu"),
                "headquarters": meta.get("headquarters") or name,
                "pinPrefix": meta.get("pinPrefix") or "600",
                "zoneType": meta.get("zoneType") or "Regional Hub",
                "summary": meta.get("summary")
                or f"Tracked district market rates and supplier pricing in {name}, Tamil Nadu.",
            }
        )
    return enriched


async def _fetch_category_material_rows() -> list[dict[str, Any]]:
    return await query_all(
        """
        SELECT
          c.id AS category_id,
          c.name AS category_name,
          c.icon,
          c.sort_order AS category_sort,
          m.id AS material_id,
          m.name AS material_name,
          m.unit,
          m.sort_order AS material_sort
        FROM material_categories c
        LEFT JOIN materials m ON m.category_id = c.id
        ORDER BY c.sort_order ASC, c.name ASC, m.sort_order ASC, m.name ASC
        """
    )


async def get_all_categories_with_materials() -> list[dict[str, Any]]:
    rows = await _fetch_category_material_rows()
    distinct_cats = {str(r.get("category_id")) for r in rows if r.get("category_id")}
    if len(distinct_cats) < 6 and not os.environ.get("PYTEST_CURRENT_TEST"):
        try:
            await ensure_price_tracker_catalog()
            rows = await _fetch_category_material_rows()
        except Exception:
            pass
    cats: dict[str, dict[str, Any]] = {}
    for row in serialize_rows(rows):
        cid = str(row["category_id"])
        if cid not in cats:
            cats[cid] = {
                "id": cid,
                "name": row["category_name"],
                "icon": row["icon"],
                "materials": [],
            }
        if row.get("material_id"):
            cats[cid]["materials"].append(
                {
                    "id": str(row["material_id"]),
                    "categoryId": cid,
                    "name": row["material_name"],
                    "unit": row["unit"],
                }
            )
    return list(cats.values())


async def _resolve_district(district_input: str) -> dict[str, Any] | None:
    row = await query_one(
        "SELECT id, name FROM districts WHERE id::text = %s OR LOWER(name) = LOWER(%s) LIMIT 1",
        (district_input, district_input),
    )
    return serialize_row(row)


async def _resolve_category(category_input: str) -> dict[str, Any] | None:
    row = await query_one(
        "SELECT id, name FROM material_categories WHERE id::text = %s OR LOWER(name) = LOWER(%s) LIMIT 1",
        (category_input, category_input),
    )
    return serialize_row(row)


async def get_district_category_prices(
    district_input: str, category_input: str, *, hierarchy: bool = False
) -> dict[str, Any]:
    district = await _resolve_district(district_input)
    if not district:
        raise PlatformError(404, "District not found")
    category = await _resolve_category(category_input)
    if not category:
        raise PlatformError(404, "Category not found")

    if hierarchy:
        rows = await query_all(
            """
            WITH admin_prices AS (
              SELECT DISTINCT ON (pr.material_id)
                pr.material_id, pr.price, pr.brand_name, pr.scraped_at
              FROM price_records pr
              WHERE pr.district_id = %s
                AND pr.source ILIKE '%%admin%%'
              ORDER BY pr.material_id, pr.scraped_at DESC
            ),
            dealer_avg AS (
              SELECT dp.material_id, AVG(dp.price) AS price
              FROM dealer_prices dp
              JOIN dealers d ON d.id = dp.dealer_id
              WHERE d.is_approved = true
                AND dp.is_active = true
                AND (
                  LOWER(TRIM(COALESCE(d.city, ''))) = LOWER(TRIM(%s))
                  OR LOWER(TRIM(COALESCE(d.location, ''))) LIKE '%%' || LOWER(TRIM(%s)) || '%%'
                )
              GROUP BY dp.material_id
            ),
            scraped AS (
              SELECT DISTINCT ON (pr.material_id)
                pr.material_id, pr.price, pr.brand_name, pr.scraped_at
              FROM price_records pr
              WHERE pr.district_id = %s
                AND pr.source NOT ILIKE '%%admin%%'
              ORDER BY pr.material_id, pr.scraped_at DESC
            )
            SELECT
              m.id AS material_id,
              m.name AS material_name,
              m.unit,
              COALESCE(ap.price, da.price, sc.price, 0) AS latest_price,
              CASE
                WHEN ap.price IS NOT NULL THEN ap.brand_name
                WHEN da.price IS NOT NULL THEN NULL
                ELSE sc.brand_name
              END AS brand_name,
              CASE
                WHEN ap.price IS NOT NULL THEN 'admin'
                WHEN da.price IS NOT NULL THEN 'dealer_avg'
                WHEN sc.price IS NOT NULL THEN 'scraped'
                ELSE 'unavailable'
              END AS source,
              CASE
                WHEN ap.price IS NOT NULL THEN ap.scraped_at
                WHEN da.price IS NOT NULL THEN NOW()
                WHEN sc.price IS NOT NULL THEN sc.scraped_at
                ELSE NOW()
              END AS last_updated
            FROM materials m
            JOIN material_categories c ON c.id = m.category_id
            LEFT JOIN admin_prices ap ON ap.material_id = m.id
            LEFT JOIN dealer_avg da ON da.material_id = m.id
            LEFT JOIN scraped sc ON sc.material_id = m.id
            WHERE c.id = %s
            ORDER BY m.sort_order ASC, m.name ASC
            """,
            (district["id"], district["name"], district["name"], district["id"], category["id"]),
        )
        prices = []
        for row in serialize_rows(rows):
            brand = row.get("brand_name")
            prices.append(
                {
                    "materialPriceId": f"{row['material_id']}:{str(brand or 'generic').lower()}",
                    "materialId": row["material_id"],
                    "materialName": row["material_name"],
                    "brandName": brand or None,
                    "unit": row["unit"],
                    "price": float(row["latest_price"]) if row.get("latest_price") else 0.0,
                    "trend": "stable",
                    "percentChange": 0.0,
                    "source": row.get("source") or "scraped",
                    "lastUpdated": _iso_str(row.get("last_updated")),
                }
            )
        return {"district": district, "category": category, "prices": prices}

    rows = await query_all(
        """
        WITH latest AS (
          SELECT DISTINCT ON (pr.material_id, COALESCE(pr.brand_name, ''))
            pr.material_id,
            pr.price,
            pr.brand_name,
            pr.source,
            pr.scraped_at
          FROM price_records pr
          WHERE pr.district_id = %s
          ORDER BY pr.material_id, COALESCE(pr.brand_name, ''), pr.scraped_at DESC
        ),
        baseline AS (
          SELECT DISTINCT ON (pr.material_id, COALESCE(pr.brand_name, ''))
            pr.material_id,
            pr.brand_name,
            pr.price,
            pr.scraped_at
          FROM price_records pr
          JOIN latest l ON l.material_id = pr.material_id
            AND COALESCE(l.brand_name, '') = COALESCE(pr.brand_name, '')
          WHERE pr.district_id = %s
            AND pr.scraped_at <= l.scraped_at - interval '30 days'
          ORDER BY pr.material_id, COALESCE(pr.brand_name, ''), pr.scraped_at DESC
        )
        SELECT
          m.id AS material_id,
          m.name AS material_name,
          m.unit,
          l.price AS latest_price,
          l.brand_name,
          l.source,
          l.scraped_at AS last_updated,
          b.price AS baseline_price
        FROM materials m
        JOIN material_categories c ON c.id = m.category_id
        LEFT JOIN latest l ON l.material_id = m.id
        LEFT JOIN baseline b ON b.material_id = m.id
          AND COALESCE(b.brand_name, '') = COALESCE(l.brand_name, '')
        WHERE c.id = %s
        ORDER BY m.sort_order ASC, m.name ASC, COALESCE(l.brand_name, '') ASC
        """,
        (district["id"], district["id"], category["id"]),
    )
    prices = []
    for row in serialize_rows(rows):
        latest_price = float(row["latest_price"]) if row.get("latest_price") else 0.0
        baseline_price = (
            float(row["baseline_price"]) if row.get("baseline_price") else None
        )
        trend, pct = _resolve_trend(latest_price, baseline_price)
        brand = row.get("brand_name")
        prices.append(
            {
                "materialPriceId": f"{row['material_id']}:{str(brand or 'generic').lower()}",
                "materialId": row["material_id"],
                "materialName": row["material_name"],
                "brandName": brand or None,
                "unit": row["unit"],
                "price": latest_price,
                "trend": trend,
                "percentChange": pct,
                "source": row.get("source") or "n/a",
                "lastUpdated": _iso_str(row.get("last_updated")),
            }
        )
    return {"district": district, "category": category, "prices": prices}


async def compare_district_prices(
    district_inputs: list[str], category_input: str
) -> dict[str, Any]:
    category = await _resolve_category(category_input)
    if not category:
        raise PlatformError(400, "Category not found")

    trimmed = [d.strip() for d in district_inputs if d and d.strip()]
    if len(trimmed) < 2:
        raise PlatformError(400, "At least 2 districts required for comparison")

    selected: list[dict[str, Any]] = []
    for item in trimmed[:4]:
        d = await _resolve_district(item)
        if d:
            selected.append(d)

    if len(selected) < 2:
        raise PlatformError(400, "At least 2 valid districts are required")

    mat_rows = await query_all(
        "SELECT id, name, unit FROM materials WHERE category_id = %s ORDER BY sort_order ASC, name ASC",
        (category["id"],),
    )

    district_map: dict[str, dict[str, float | None]] = {}
    for d in selected:
        rows = await query_all(
            """
            WITH latest AS (
              SELECT DISTINCT ON (pr.material_id)
                pr.material_id, pr.price
              FROM price_records pr
              WHERE pr.district_id = %s
              ORDER BY pr.material_id, pr.scraped_at DESC
            )
            SELECT m.id AS material_id, latest.price
            FROM materials m
            LEFT JOIN latest ON latest.material_id = m.id
            WHERE m.category_id = %s
            ORDER BY m.sort_order ASC, m.name ASC
            """,
            (d["id"], category["id"]),
        )
        district_map[d["name"].lower()] = {
            str(r["material_id"]): (float(r["price"]) if r.get("price") else None)
            for r in rows
        }

    return {
        "category": category,
        "materials": [
            {
                "materialId": str(r["id"]),
                "materialName": r["name"],
                "unit": r["unit"],
            }
            for r in mat_rows
        ],
        "districts": {
            d["name"].lower(): district_map[d["name"].lower()] for d in selected
        },
    }


async def get_price_history(
    material_id: str, district_id: str, range_str: str | None = None
) -> list[dict[str, Any]]:
    days = _parse_range_to_days(range_str)
    rows = await query_all(
        """
        SELECT
          scraped_at::date AS date,
          AVG(price)::numeric(12,2) AS price,
          MIN(source) AS source
        FROM price_records
        WHERE material_id = %s
          AND district_id = %s
          AND scraped_at >= now() - (%s || ' days')::interval
        GROUP BY scraped_at::date
        ORDER BY date ASC
        """,
        (material_id, district_id, str(days)),
    )
    return [
        {"date": row["date"], "price": float(row["price"]), "source": row["source"]}
        for row in serialize_rows(rows)
    ]


async def get_bookmarks(user_id: str) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT ub.id, ub.district_id, d.name AS district_name, ub.created_at
        FROM user_bookmarks ub
        JOIN districts d ON d.id = ub.district_id
        WHERE ub.user_id = %s
        ORDER BY ub.created_at DESC
        """,
        (user_id,),
    )
    return serialize_rows(rows)


async def add_bookmark(user_id: str, district_id: str) -> dict[str, Any]:
    row = await query_one(
        """
        INSERT INTO user_bookmarks (user_id, district_id)
        VALUES (%s, %s)
        ON CONFLICT (user_id, district_id)
        DO UPDATE SET district_id = EXCLUDED.district_id
        RETURNING id, user_id, district_id, created_at
        """,
        (user_id, district_id),
    )
    return serialize_row(row) or {}


async def delete_bookmark(user_id: str, bookmark_id: str) -> int:
    return await execute(
        "DELETE FROM user_bookmarks WHERE id = %s AND user_id = %s",
        (bookmark_id, user_id),
    )


async def get_alerts(user_id: str) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT
          pa.id,
          pa.material_id,
          m.name AS material_name,
          pa.district_id,
          d.name AS district_name,
          pa.condition,
          pa.threshold,
          pa.is_active,
          pa.last_triggered_at,
          pa.created_at,
          pa.updated_at
        FROM price_alerts pa
        JOIN materials m ON m.id = pa.material_id
        JOIN districts d ON d.id = pa.district_id
        WHERE pa.user_id = %s
        ORDER BY pa.created_at DESC
        """,
        (user_id,),
    )
    return serialize_rows(rows)


async def create_alert(
    user_id: str,
    *,
    material_id: str,
    district_id: str,
    condition: str,
    threshold: float,
) -> dict[str, Any]:
    row = await query_one(
        """
        INSERT INTO price_alerts (
          user_id, material_id, district_id, condition, threshold, is_active, created_at, updated_at
        )
        VALUES (%s, %s, %s, %s, %s, true, now(), now())
        RETURNING *
        """,
        (user_id, material_id, district_id, condition, threshold),
    )
    return serialize_row(row) or {}


async def update_alert(
    user_id: str,
    alert_id: str,
    *,
    condition: str | None = None,
    threshold: float | None = None,
    is_active: bool | None = None,
) -> dict[str, Any] | None:
    existing = await query_one(
        "SELECT * FROM price_alerts WHERE id = %s AND user_id = %s LIMIT 1",
        (alert_id, user_id),
    )
    if not existing:
        return None
    updated = await query_one(
        """
        UPDATE price_alerts
        SET
          condition = COALESCE(%s, condition),
          threshold = COALESCE(%s, threshold),
          is_active = COALESCE(%s, is_active),
          updated_at = now()
        WHERE id = %s AND user_id = %s
        RETURNING *
        """,
        (condition, threshold, is_active, alert_id, user_id),
    )
    return serialize_row(updated)


async def delete_alert(user_id: str, alert_id: str) -> int:
    return await execute(
        "DELETE FROM price_alerts WHERE id = %s AND user_id = %s",
        (alert_id, user_id),
    )


async def get_notifications(user_id: str, unread_only: bool = False) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT id, user_id, message, is_read, metadata, created_at
        FROM notifications
        WHERE user_id = %s AND (%s::boolean = false OR is_read = false)
        ORDER BY created_at DESC
        LIMIT 200
        """,
        (user_id, unread_only),
    )
    return serialize_rows(rows)


async def create_product_inquiry(
    user_id: str, payload: dict[str, Any]
) -> dict[str, Any]:
    row = await query_one(
        """
        INSERT INTO product_inquiries (
          user_id, material_id, district_id, requested_quantity, specification,
          requested_location, requested_phone_number, quoted_price, status, created_at, updated_at
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'pending', now(), now())
        RETURNING
          id, user_id, material_id, district_id, requested_quantity, specification,
          requested_location, requested_phone_number, quoted_price, status,
          admin_notes, resolved_at, created_at, updated_at
        """,
        (
            user_id,
            payload["material_id"],
            payload["district_id"],
            payload["requested_quantity"],
            payload["specification"],
            payload["requested_location"],
            payload["requested_phone_number"],
            payload.get("quoted_price"),
        ),
    )
    return serialize_row(row) or {}


async def get_material_prices_with_dealers(
    material_id: str, district_filter: str | None = None
) -> dict[str, Any]:
    market_sql = """
      WITH latest AS (
        SELECT DISTINCT ON (pr.material_id, pr.district_id)
          pr.price, pr.source, pr.scraped_at, pr.district_id
        FROM price_records pr
        WHERE pr.material_id = %s
        ORDER BY pr.material_id, pr.district_id, pr.scraped_at DESC
      )
      SELECT
        'market' AS source_type,
        d.name AS location,
        d.region,
        l.price,
        l.source,
        l.scraped_at
      FROM latest l
      JOIN districts d ON d.id = l.district_id
    """
    m_params: list[Any] = [material_id]
    if district_filter:
        market_sql += " WHERE d.name = %s OR d.region = %s"
        m_params.extend([district_filter, district_filter])
    market_sql += " ORDER BY l.price ASC"
    market_rows = serialize_rows(await query_all(market_sql, m_params))

    dealer_sql = """
      SELECT
        'dealer' AS source_type,
        d.shop_name AS location,
        d.city AS location_detail,
        dp.price,
        d.user_id AS dealer_id,
        dp.updated_at AS last_updated
      FROM dealer_prices dp
      JOIN dealers d ON d.id = dp.dealer_id
      WHERE dp.material_id = %s AND dp.is_active = true AND d.is_approved = true
    """
    d_params: list[Any] = [material_id]
    if district_filter:
        dealer_sql += " AND (d.city = %s OR d.state = %s)"
        d_params.extend([district_filter, district_filter])
    dealer_sql += " ORDER BY dp.price ASC"
    dealer_rows = serialize_rows(await query_all(dealer_sql, d_params))

    combined = sorted(
        [*market_rows, *dealer_rows], key=lambda item: float(item.get("price") or 0)
    )
    return {
        "marketPrices": market_rows,
        "dealerPrices": dealer_rows,
        "combined": combined,
    }
