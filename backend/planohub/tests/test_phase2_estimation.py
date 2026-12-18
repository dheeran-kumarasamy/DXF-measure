"""Phase 2 tests: Base pricing calculator, TN PWD SOR rate engine, estimation workspace, Excel export, and DXF->BOQ mapper."""
from __future__ import annotations

import io
import uuid

import httpx
import openpyxl
import pytest
import pytest_asyncio

from planohub.core.security import sign_auth_token
from planohub.modules.base_pricing.calculator import (
    FloorBOQ,
    ProjectBOQ,
    SteelByDiameter,
    calc_steel_weight_mt,
    estimate_project,
)
from planohub.scripts.seed_sor import seed_sor
from planohub.services.dxf_to_boq import map_dxf_analysis_to_boq
from planohub.tests.conftest import ensure_test_database
from platform_app import create_platform_app


@pytest_asyncio.fixture
async def client(monkeypatch):
    test_url = ensure_test_database()
    seed_sor(conninfo=test_url)
    monkeypatch.setenv("DATABASE_URL", test_url)
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-32-chars-minimum")
    app = create_platform_app()

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as ac:
            yield ac


def test_residential_boq_calculator_parity():
    steel = SteelByDiameter(dia10=100, dia16=50)
    mt = calc_steel_weight_mt(steel)
    assert abs(mt - ((100 * 0.617 + 50 * 1.580) / 1000.0)) < 1e-9

    proj = ProjectBOQ(
        projectName="Abi Residence",
        clientName="Abi",
        contractor="BuildCo",
        date="2026-01-01",
        totalBuiltUpArea=1200,
        floors=[
            FloorBOQ(
                zone="GroundFloor",
                builtUpArea=1200,
                excavation={"upTo5ft": 500, "above5ft": 100},
                pcc=200,
                rcc={"footing": 100, "column": 150, "roofSlab": 400},
                steel=steel,
                masonry={"nineInch": 300, "fourPointFiveInch": 250},
                painting={"whiteWash": 1000, "interiorEmulsion": 800},
                fabrication={"msGrill": 50, "balconyHandrail": 20},
                joinery={"mainDoor": 1, "windows": 80},
                electrical={"totalPoints": 20},
                plumbing={"totalFixtures": 5},
            ),
            FloorBOQ(
                zone="OuterFormation",
                builtUpArea=0,
                backFill=150,
            ),
        ],
    )
    est = estimate_project(proj)
    assert est["partA"]["total"] > 0
    assert est["partB"]["total"] > 0
    assert est["partC"]["civil"] == round(150 * 44.0, 2)  # OuterFormation uses bringEarthFromOutside rate
    assert est["grandTotal"] == round(
        est["partA"]["total"] + est["partB"]["total"] + est["partC"]["total"], 2
    )


def test_dxf_to_boq_mapper_imperial_and_metric():
    sample_analysis = {
        "file": "ground.dxf",
        "wall_height_mm": 3000,
        "walls": [
            {"material": "Brick Masonry", "thickness_mm": 230, "gross_length_mm": 10000, "net_length_mm": 10000},
            {"material": "Partition Brick", "thickness_mm": 115, "gross_length_mm": 4000, "net_length_mm": 4000},
        ],
        "columns": [{"width_mm": 230, "height_mm": 230, "count": 4}],
        "openings": [
            {"type": "door", "width_mm": 900, "height_mm": 2100},
            {"type": "window", "width_mm": 1200, "height_mm": 1200},
        ],
        "volume": {"net_m3": 7.5},
    }
    imp = map_dxf_analysis_to_boq(sample_analysis, target_system="imperial_builder")
    uoms = {i["uom"] for i in imp["items"]}
    assert {"cft", "sft", "nos"}.issubset(uoms)

    met = map_dxf_analysis_to_boq(sample_analysis, target_system="metric_sor")
    met_uoms = {i["uom"] for i in met["items"]}
    assert {"cum", "sqm", "nos"}.issubset(met_uoms)


@pytest.mark.asyncio
async def test_base_pricing_endpoints_parse_upload_and_lookup(client: httpx.AsyncClient):
    from planohub.core.db import query_one, transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'builder') RETURNING id",
                (f"BP Builder {uid}",),
            )
        ).fetchone()
        user = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id) VALUES (%s, 'builder', %s) RETURNING id",
                (f"bp-{uid}@example.com", org["id"]),
            )
        ).fetchone()

    token = sign_auth_token(
        user_id=str(user["id"]), role="builder", organization_id=str(org["id"])
    )
    headers = {"Authorization": f"Bearer {token}"}

    tmpl = await client.get("/api/base-pricing/template", headers=headers)
    assert tmpl.status_code == 200
    assert len(tmpl.json()["rows"]) > 30

    sf = await client.get("/api/base-pricing/stage-factors", headers=headers)
    assert sf.status_code == 200
    assert len(sf.json()["stages"]) == 6

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Item Name", "Rate", "UOM", "Category"])
    ws.append(["Cement PPC", "₹410", "bag", "Material"])
    ws.append(["Mason Labour", "950", "day", "Labour"])
    buf = io.BytesIO()
    wb.save(buf)
    xlsx_bytes = buf.getvalue()

    parse_res = await client.post(
        "/api/base-pricing/parse",
        files={"file": ("rates.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=headers,
    )
    assert parse_res.status_code == 200
    assert parse_res.json()["suggestedMapping"]["item"] == "Item Name"
    assert parse_res.json()["suggestedMapping"]["rate"] == "Rate"

    up_res = await client.post(
        "/api/base-pricing/upload",
        data={"columnMapping": '{"item":"Item Name","rate":"Rate","uom":"UOM","category":"Category"}'},
        files={"file": ("rates.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=headers,
    )
    assert up_res.status_code == 200
    assert up_res.json()["count"] == 2

    lookup = await client.post(
        "/api/base-pricing/bulk-lookup",
        json={"items": [{"item": "Rcc Footing", "uom": "cft"}]},
        headers=headers,
    )
    assert lookup.status_code == 200
    assert lookup.json()[0]["rate"] == 196.0


@pytest.mark.asyncio
async def test_sor_rate_engine_estimation_export_and_quick_estimate(
    client: httpx.AsyncClient,
):
    from planohub.core.db import transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"Est Arch {uid}",),
            )
        ).fetchone()
        user = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role) VALUES (%s, 'architect', %s, 'head') RETURNING id",
                (f"est-{uid}@example.com", org["id"]),
            )
        ).fetchone()

    token = sign_auth_token(
        user_id=str(user["id"]),
        role="architect",
        organization_id=str(org["id"]),
        org_role="head",
    )
    headers = {"Authorization": f"Bearer {token}"}

    # Public SOR reference
    res_list = await client.get("/api/estimation/sor/resources?type=material")
    assert res_list.status_code == 200
    assert len(res_list.json()) >= 80

    zones = await client.get("/api/estimation/sor/location-zones")
    assert zones.status_code == 200
    hill_zone = next(z for z in zones.json() if "Nilgiris" in z["zone_name"])

    slabs = await client.get("/api/estimation/sor/conveyance-slabs?terrain=plains")
    assert slabs.status_code == 200
    assert len(slabs.json()) >= 9

    tmpls = await client.get("/api/estimation/sor/templates", headers=headers)
    assert tmpls.status_code == 200
    rcc_tmpl = next(t for t in tmpls.json() if t["code"] == "RA-CC-002")

    # Compute rate with conveyance + hill location extras + lift charges
    comp = await client.post(
        "/api/estimation/compute/rate",
        json={
            "template_id": rcc_tmpl["id"],
            "location_zone_id": hill_zone["id"],
            "conveyance_distance_km": 15,
            "terrain": "plains",
            "height_above_gl": 6,
        },
        headers=headers,
    )
    assert comp.status_code == 200
    comp_data = comp.json()
    assert comp_data["conveyance_total"] > 0
    assert comp_data["location_extras"]["total_extra"] > 0
    assert comp_data["lift_charges"] > 0
    assert comp_data["final_rate"] > comp_data["direct_cost"]

    # Create estimation project -> section -> item -> compute-all -> summary -> validate-plinth -> export
    proj_res = await client.post(
        "/api/estimation/projects",
        json={
            "name": f"SOR Villa {uid}",
            "client_name": "Client X",
            "project_location": "Nilgiris",
            "location_zone_id": hill_zone["id"],
            "default_conveyance_distance_km": 15,
            "terrain": "plains",
        },
        headers=headers,
    )
    assert proj_res.status_code == 201
    proj_id = proj_res.json()["id"]

    sec_res = await client.post(
        f"/api/estimation/projects/{proj_id}/sections",
        json={"name": "Superstructure", "sort_order": 1},
        headers=headers,
    )
    assert sec_res.status_code == 201
    sec_id = sec_res.json()["id"]

    item_res = await client.post(
        "/api/estimation/items",
        json={
            "section_id": sec_id,
            "project_id": proj_id,
            "item_number": "2.1",
            "description": "RCC M20 Columns",
            "template_id": rcc_tmpl["id"],
            "quantity": 12.5,
            "unit": "Cu.m",
            "height_above_gl": 6,
        },
        headers=headers,
    )
    assert item_res.status_code == 201

    comp_all = await client.post(
        f"/api/estimation/projects/{proj_id}/compute-all", headers=headers
    )
    assert comp_all.status_code == 200
    assert len(comp_all.json()) == 1
    assert comp_all.json()[0]["computed_rate"] == comp_data["final_rate"]

    summary = await client.get(
        f"/api/estimation/projects/{proj_id}/summary", headers=headers
    )
    assert summary.status_code == 200
    assert summary.json()["grand_total"] == comp_all.json()[0]["amount"]

    plinth = await client.post(
        f"/api/estimation/projects/{proj_id}/validate-plinth",
        json={"plinth_area_sqm": 100, "building_class": "I-A", "num_floors": 2},
        headers=headers,
    )
    assert plinth.status_code == 200
    assert plinth.json()["benchmark_total"] > 0

    export_res = await client.get(
        f"/api/estimation/projects/{proj_id}/export", headers=headers
    )
    assert export_res.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(export_res.content))
    assert wb.sheetnames == [
        "BOQ Summary",
        "Rate Analysis",
        "Cost Summary",
        "Resource Summary",
        "Abstract of Estimate",
    ]

    # Quick Finger-in-Air Estimator (public)
    quick = await client.post(
        "/api/estimation/quick/finger-in-air",
        json={"building_class": "A1", "roof_type": "rcc", "plinth_area_sqm": 120, "num_floors": 2},
    )
    assert quick.status_code == 200
    assert quick.json()["status"] == "ok"
    assert quick.json()["total_project_cost"] > 0
