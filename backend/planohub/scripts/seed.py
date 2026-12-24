"""Idempotent 38-district Tamil Nadu price tracker catalog & 90-day synthetic history seeder."""
from __future__ import annotations

import asyncio
import math
from datetime import datetime, timedelta, timezone
from typing import Any

from planohub.core.db import close_db_pool, init_db_pool, transaction

DISTRICTS: list[dict[str, Any]] = [
    {"name": "Chennai", "region": "north", "lat": 13.0827, "lng": 80.2707},
    {"name": "Coimbatore", "region": "west", "lat": 11.0168, "lng": 76.9558},
    {"name": "Madurai", "region": "south", "lat": 9.9252, "lng": 78.1198},
    {"name": "Tiruchirappalli", "region": "central", "lat": 10.7905, "lng": 78.7047},
    {"name": "Salem", "region": "west", "lat": 11.6643, "lng": 78.146},
    {"name": "Tirunelveli", "region": "south", "lat": 8.7139, "lng": 77.7567},
    {"name": "Erode", "region": "west", "lat": 11.341, "lng": 77.7172},
    {"name": "Vellore", "region": "north", "lat": 12.9165, "lng": 79.1325},
    {"name": "Thoothukudi", "region": "south", "lat": 8.7642, "lng": 78.1348},
    {"name": "Dindigul", "region": "south", "lat": 10.3673, "lng": 77.98},
    {"name": "Thanjavur", "region": "central", "lat": 10.7867, "lng": 79.1378},
    {"name": "Virudhunagar", "region": "south", "lat": 9.568, "lng": 77.9624},
    {"name": "Tiruppur", "region": "west", "lat": 11.1085, "lng": 77.3411},
    {"name": "Kancheepuram", "region": "north", "lat": 12.8342, "lng": 79.7036},
    {"name": "Cuddalore", "region": "north", "lat": 11.7447, "lng": 79.768},
    {"name": "Kanyakumari", "region": "south", "lat": 8.0883, "lng": 77.5385},
    {"name": "Karur", "region": "central", "lat": 10.9577, "lng": 78.0766},
    {"name": "Nagapattinam", "region": "central", "lat": 10.7662, "lng": 79.8449},
    {"name": "Namakkal", "region": "west", "lat": 11.2194, "lng": 78.1674},
    {"name": "Perambalur", "region": "central", "lat": 11.2342, "lng": 78.8805},
    {"name": "Pudukkottai", "region": "central", "lat": 10.3797, "lng": 78.8208},
    {"name": "Ramanathapuram", "region": "south", "lat": 9.3706, "lng": 78.83},
    {"name": "Sivaganga", "region": "south", "lat": 9.847, "lng": 78.4836},
    {"name": "Theni", "region": "south", "lat": 10.0104, "lng": 77.4768},
    {"name": "The Nilgiris", "region": "west", "lat": 11.4064, "lng": 76.6932},
    {"name": "Tiruvarur", "region": "central", "lat": 10.7669, "lng": 79.6368},
    {"name": "Villupuram", "region": "north", "lat": 11.939, "lng": 79.4924},
    {"name": "Ariyalur", "region": "central", "lat": 11.1385, "lng": 79.0756},
    {"name": "Krishnagiri", "region": "west", "lat": 12.5266, "lng": 78.214},
    {"name": "Dharmapuri", "region": "west", "lat": 12.1277, "lng": 78.1579},
    {"name": "Tiruvannamalai", "region": "north", "lat": 12.2253, "lng": 79.0747},
    {"name": "Chengalpattu", "region": "north", "lat": 12.6819, "lng": 79.9888},
    {"name": "Kallakurichi", "region": "north", "lat": 11.7384, "lng": 78.9639},
    {"name": "Mayiladuthurai", "region": "central", "lat": 11.1018, "lng": 79.6520},
    {"name": "Ranipet", "region": "north", "lat": 12.9275, "lng": 79.3330},
    {"name": "Tenkasi", "region": "south", "lat": 8.9594, "lng": 77.3161},
    {"name": "Tirupathur", "region": "north", "lat": 12.4950, "lng": 78.5678},
    {"name": "Tiruvallur", "region": "north", "lat": 13.1439, "lng": 79.9089},
]

CATEGORIES: list[dict[str, Any]] = [
    {
        "name": "Cement",
        "icon": "🧱",
        "materials": [
            {"name": "OPC 53 Grade", "unit": "per bag (50kg)"},
            {"name": "PPC", "unit": "per bag (50kg)"},
            {"name": "PSC", "unit": "per bag (50kg)"},
            {"name": "White Cement", "unit": "per bag (5kg)"},
        ],
    },
    {
        "name": "Sand & Gravel",
        "icon": "🏖️",
        "materials": [
            {"name": "River Sand", "unit": "per unit (100 cft)"},
            {"name": "M-Sand", "unit": "per unit (100 cft)"},
            {"name": "P-Sand", "unit": "per unit (100 cft)"},
            {"name": "Blue Metal 20mm", "unit": "per unit (100 cft)"},
            {"name": "Blue Metal 40mm", "unit": "per unit (100 cft)"},
            {"name": "Gravel", "unit": "per unit (100 cft)"},
        ],
    },
    {
        "name": "Steel / TMT",
        "icon": "🏗️",
        "materials": [
            {"name": "TMT 8mm Fe500D", "unit": "per kg"},
            {"name": "TMT 10mm Fe500D", "unit": "per kg"},
            {"name": "TMT 12mm Fe500D", "unit": "per kg"},
            {"name": "TMT 16mm Fe500D", "unit": "per kg"},
            {"name": "TMT 20mm Fe500D", "unit": "per kg"},
            {"name": "Binding Wire", "unit": "per kg"},
        ],
    },
    {
        "name": "Bricks / Blocks",
        "icon": "🧱",
        "materials": [
            {"name": "Red Clay Brick", "unit": "per piece"},
            {"name": "Fly Ash Brick", "unit": "per piece"},
            {"name": "Solid Block 6 inch", "unit": "per piece"},
            {"name": "Solid Block 8 inch", "unit": "per piece"},
            {"name": "Hollow Block 6 inch", "unit": "per piece"},
            {"name": "Hollow Block 8 inch", "unit": "per piece"},
            {"name": "AAC Block", "unit": "per piece"},
        ],
    },
    {
        "name": "Wood / Timber",
        "icon": "🪵",
        "materials": [
            {"name": "Teak", "unit": "per cft"},
            {"name": "Sal", "unit": "per cft"},
            {"name": "Mango", "unit": "per cft"},
            {"name": "Pine", "unit": "per cft"},
            {"name": "Plywood 19mm BWR", "unit": "per sqft"},
            {"name": "Plywood 12mm Commercial", "unit": "per sqft"},
        ],
    },
    {
        "name": "Labour",
        "icon": "👷",
        "materials": [
            {"name": "Mason", "unit": "per day"},
            {"name": "Helper", "unit": "per day"},
            {"name": "Bar Bender", "unit": "per day"},
            {"name": "Carpenter", "unit": "per day"},
            {"name": "Electrician", "unit": "per day"},
            {"name": "Plumber", "unit": "per day"},
            {"name": "Painter", "unit": "per day"},
            {"name": "Tile Layer", "unit": "per day"},
        ],
    },
]

BASE_PRICES: dict[str, float] = {
    "OPC 53 Grade": 430,
    "PPC": 390,
    "PSC": 370,
    "White Cement": 280,
    "River Sand": 6500,
    "M-Sand": 5200,
    "P-Sand": 4800,
    "Blue Metal 20mm": 3900,
    "Blue Metal 40mm": 3600,
    "Gravel": 3400,
    "TMT 8mm Fe500D": 70,
    "TMT 10mm Fe500D": 69,
    "TMT 12mm Fe500D": 68,
    "TMT 16mm Fe500D": 67,
    "TMT 20mm Fe500D": 66,
    "Binding Wire": 74,
    "Red Clay Brick": 9,
    "Fly Ash Brick": 7,
    "Solid Block 6 inch": 45,
    "Solid Block 8 inch": 56,
    "Hollow Block 6 inch": 40,
    "Hollow Block 8 inch": 50,
    "AAC Block": 72,
    "Teak": 2700,
    "Sal": 1800,
    "Mango": 1400,
    "Pine": 1100,
    "Plywood 19mm BWR": 112,
    "Plywood 12mm Commercial": 72,
    "Mason": 1200,
    "Helper": 750,
    "Bar Bender": 1100,
    "Carpenter": 1300,
    "Electrician": 1400,
    "Plumber": 1350,
    "Painter": 1000,
    "Tile Layer": 1250,
}

REGION_FACTOR = {"north": 1.05, "south": 1.0, "west": 0.95, "central": 0.98}


def _day_fluctuation(day_offset: int) -> float:
    return 1.0 + math.sin(day_offset / 6.0) * 0.02 + (day_offset / 90.0) * 0.03


def _district_variance(seed_str: str) -> float:
    h = 0
    for ch in seed_str:
        h = (h * 31 + ord(ch)) % 997
    return 1.0 + ((h % 11) - 5) * 0.003


async def seed_price_tracker(*, days: int = 90) -> dict[str, int]:
    """Seed districts, material categories, materials, and synthetic price history."""
    effective_days = max(1, int(days))
    async with transaction() as conn:
        async with conn.cursor() as cur:
            d_names = [d["name"] for d in DISTRICTS]
            d_regions = [d["region"] for d in DISTRICTS]
            d_lats = [d["lat"] for d in DISTRICTS]
            d_lngs = [d["lng"] for d in DISTRICTS]
            await cur.execute(
                """
                INSERT INTO districts (name, region, lat, lng, created_at, updated_at)
                SELECT u.name, u.region, u.lat, u.lng, now(), now()
                FROM UNNEST(%s::text[], %s::text[], %s::numeric[], %s::numeric[])
                     AS u(name, region, lat, lng)
                ON CONFLICT (name)
                DO UPDATE SET
                  region = EXCLUDED.region,
                  lat = EXCLUDED.lat,
                  lng = EXCLUDED.lng,
                  updated_at = now()
                """,
                (d_names, d_regions, d_lats, d_lngs),
            )

            c_names = [cat["name"] for cat in CATEGORIES]
            c_icons = [cat["icon"] for cat in CATEGORIES]
            c_orders = list(range(1, len(CATEGORIES) + 1))
            await cur.execute(
                """
                INSERT INTO material_categories (name, icon, sort_order)
                SELECT u.name, u.icon, u.sort_order
                FROM UNNEST(%s::text[], %s::text[], %s::int[])
                     AS u(name, icon, sort_order)
                ON CONFLICT (name)
                DO UPDATE SET icon = EXCLUDED.icon, sort_order = EXCLUDED.sort_order
                """,
                (c_names, c_icons, c_orders),
            )

            m_cat_names: list[str] = []
            m_names: list[str] = []
            m_units: list[str] = []
            m_orders: list[int] = []
            for cat in CATEGORIES:
                for m_idx, mat in enumerate(cat["materials"]):
                    m_cat_names.append(cat["name"])
                    m_names.append(mat["name"])
                    m_units.append(mat["unit"])
                    m_orders.append(m_idx + 1)

            await cur.execute(
                """
                INSERT INTO materials (category_id, name, unit, sort_order)
                SELECT c.id, u.name, u.unit, u.sort_order
                FROM UNNEST(%s::text[], %s::text[], %s::text[], %s::int[])
                     AS u(cat_name, name, unit, sort_order)
                JOIN material_categories c ON c.name = u.cat_name
                ON CONFLICT (category_id, name)
                DO UPDATE SET unit = EXCLUDED.unit, sort_order = EXCLUDED.sort_order
                """,
                (m_cat_names, m_names, m_units, m_orders),
            )

            await cur.execute("SELECT id, name, region FROM districts")
            district_rows = await cur.fetchall()
            await cur.execute("SELECT id, name FROM materials")
            material_rows = await cur.fetchall()

            await cur.execute("DELETE FROM price_records WHERE source = 'seed_generator'")

            now = datetime.now(timezone.utc)
            mat_ids: list[str] = []
            dist_ids: list[str] = []
            scaled_bases: list[float] = []
            for d in district_rows:
                r_factor = REGION_FACTOR.get(d["region"], 1.0)
                for m in material_rows:
                    base = BASE_PRICES.get(m["name"], 100.0)
                    l_factor = _district_variance(f"{d['name']}:{m['name']}")
                    mat_ids.append(str(m["id"]))
                    dist_ids.append(str(d["id"]))
                    scaled_bases.append(base * r_factor * l_factor)

            inserted_records = 0
            if mat_ids:
                await cur.execute(
                    """
                    INSERT INTO price_records (material_id, district_id, price, source, scraped_at, flagged, created_at)
                    SELECT
                      u.material_id,
                      u.district_id,
                      ROUND((
                        u.scaled_base *
                        (1.0 + SIN(gs.day_offset::double precision / 6.0) * 0.02 + (gs.day_offset::double precision / 90.0) * 0.03)
                      )::numeric, 2),
                      'seed_generator',
                      %s::timestamptz - make_interval(days => (%s - gs.day_offset)),
                      false,
                      now()
                    FROM UNNEST(%s::uuid[], %s::uuid[], %s::double precision[])
                         AS u(material_id, district_id, scaled_base)
                    CROSS JOIN generate_series(0, %s) AS gs(day_offset)
                    """,
                    (
                        now,
                        effective_days - 1,
                        mat_ids,
                        dist_ids,
                        scaled_bases,
                        effective_days - 1,
                    ),
                )
                inserted_records = cur.rowcount or (len(mat_ids) * effective_days)

    return {
        "districts": len(DISTRICTS),
        "categories": len(CATEGORIES),
        "materials": len(material_rows),
        "records": inserted_records,
    }


async def _main() -> None:
    await init_db_pool()
    try:
        summary = await seed_price_tracker()
        print(f"✅ Price tracker seed completed: {summary}")
    finally:
        await close_db_pool()


if __name__ == "__main__":
    asyncio.run(_main())
