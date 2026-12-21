"""Phase 5 tests: Price tracker, dealer portal, category guards, alerts, and notifications."""
from __future__ import annotations

import uuid

import httpx
import pytest
import pytest_asyncio

from planohub.core.security import sign_auth_token
from planohub.tests.conftest import ensure_test_database
from platform_app import create_platform_app


@pytest_asyncio.fixture
async def client(monkeypatch):
    test_url = ensure_test_database()
    monkeypatch.setenv("DATABASE_URL", test_url)
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-32-chars-minimum")

    app = create_platform_app()
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as ac:
            yield ac


@pytest.mark.asyncio
async def test_prices_tracker_hierarchy_bookmarks_alerts_and_dealers(
    client: httpx.AsyncClient,
):
    from planohub.core.db import query_one, transaction
    from planohub.scripts.seed import seed_price_tracker
    from planohub.services.alerts.price_alerts import process_price_alerts

    uid = uuid.uuid4().hex[:8]
    summary = await seed_price_tracker(days=35)
    assert summary["districts"] == 31
    assert summary["categories"] == 6
    assert summary["materials"] >= 30

    async with transaction() as conn:
        user_row = await (
            await conn.execute(
                "INSERT INTO users (email, role) VALUES (%s, 'architect') RETURNING id, email",
                (f"pt-user-{uid}@example.com",),
            )
        ).fetchone()
        dealer_user = await (
            await conn.execute(
                "INSERT INTO users (email, role) VALUES (%s, 'dealer') RETURNING id, email",
                (f"pt-dealer-{uid}@example.com",),
            )
        ).fetchone()
        other_dealer_user = await (
            await conn.execute(
                "INSERT INTO users (email, role) VALUES (%s, 'dealer') RETURNING id, email",
                (f"pt-dealer2-{uid}@example.com",),
            )
        ).fetchone()
        admin_row = await (
            await conn.execute(
                "INSERT INTO users (email, role) VALUES (%s, 'admin') RETURNING id",
                (f"pt-admin-{uid}@example.com",),
            )
        ).fetchone()

    user_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(user_row['id']), role='architect')}"
    }
    dealer_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(dealer_user['id']), role='dealer')}"
    }
    other_dealer_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(other_dealer_user['id']), role='dealer')}"
    }
    admin_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(admin_row['id']), role='admin')}"
    }

    # Public districts, categories, district prices, comparison, history
    dists = await client.get("/api/prices/districts")
    assert dists.status_code == 200
    assert len(dists.json()) >= 31
    chennai = next(d for d in dists.json() if d["name"] == "Chennai")
    coimbatore = next(d for d in dists.json() if d["name"] == "Coimbatore")

    cats = await client.get("/api/prices/categories")
    assert cats.status_code == 200
    cement_cat = next(c for c in cats.json() if c["name"] == "Cement")
    steel_cat = next(c for c in cats.json() if c["name"] == "Steel / TMT")
    opc_mat = next(m for m in cement_cat["materials"] if m["name"] == "OPC 53 Grade")
    tmt_mat = next(m for m in steel_cat["materials"] if m["name"] == "TMT 8mm Fe500D")

    dp_res = await client.get(
        f"/api/prices/district/{chennai['id']}", params={"category": "Cement"}
    )
    assert dp_res.status_code == 200
    assert any(p["materialName"] == "OPC 53 Grade" and p["price"] > 0 for p in dp_res.json()["prices"])

    cmp_res = await client.get(
        "/api/prices/compare",
        params={"districts": f"{chennai['name']},{coimbatore['name']}", "category": "Cement"},
    )
    assert cmp_res.status_code == 200
    assert "chennai" in cmp_res.json()["districts"]
    assert "coimbatore" in cmp_res.json()["districts"]

    hist_res = await client.get(
        f"/api/prices/history/{opc_mat['id']}/{chennai['id']}", params={"range": "30d"}
    )
    assert hist_res.status_code == 200
    assert len(hist_res.json()) > 0

    # Bookmarks CRUD
    bm_create = await client.post(
        "/api/prices/bookmarks",
        json={"district_id": chennai["id"]},
        headers=user_headers,
    )
    assert bm_create.status_code == 201
    bm_id = bm_create.json()["id"]

    bm_list = await client.get("/api/prices/bookmarks", headers=user_headers)
    assert any(b["id"] == bm_id for b in bm_list.json())

    bm_del = await client.delete(f"/api/prices/bookmarks/{bm_id}", headers=user_headers)
    assert bm_del.status_code == 204

    # Alerts CRUD + process_price_alerts notification trigger + /api/notifications
    al_create = await client.post(
        "/api/prices/alerts",
        json={
            "material_id": opc_mat["id"],
            "district_id": chennai["id"],
            "condition": "above",
            "threshold": 400,
        },
        headers=user_headers,
    )
    assert al_create.status_code == 201
    al_id = al_create.json()["id"]

    triggered = await process_price_alerts(opc_mat["id"], chennai["id"], 465.0)
    assert triggered >= 1

    notif_res = await client.get("/api/notifications", params={"unread": "true"}, headers=user_headers)
    assert notif_res.status_code == 200
    assert any("OPC 53 Grade" in n["message"] for n in notif_res.json())

    notif_alias = await client.get("/api/prices/notifications", headers=user_headers)
    assert notif_alias.status_code == 200
    assert len(notif_alias.json()) >= 1

    al_upd = await client.put(
        f"/api/prices/alerts/{al_id}",
        json={"is_active": False},
        headers=user_headers,
    )
    assert al_upd.status_code == 200
    assert al_upd.json()["is_active"] is False

    al_del = await client.delete(f"/api/prices/alerts/{al_id}", headers=user_headers)
    assert al_del.status_code == 204

    # Product inquiries validation + creation
    bad_inq = await client.post(
        "/api/prices/inquiries",
        json={
            "material_id": opc_mat["id"],
            "district_id": chennai["id"],
            "requested_quantity": 0,
            "specification": "53 Grade",
            "requested_location": "Chennai",
            "requested_phone_number": "9876543210",
        },
        headers=user_headers,
    )
    assert bad_inq.status_code == 400

    ok_inq = await client.post(
        "/api/prices/inquiries",
        json={
            "material_id": opc_mat["id"],
            "district_id": chennai["id"],
            "requested_quantity": 50,
            "specification": "OPC 53 Grade bulk",
            "requested_location": "Chennai",
            "requested_phone_number": "9876543210",
            "quoted_price": 420,
        },
        headers=user_headers,
    )
    assert ok_inq.status_code == 201

    # Dealer lifecycle: create -> update categories -> approve -> category guard -> pricing + history + hierarchy
    d_create = await client.post(
        "/api/prices/dealers/profile",
        json={
            "shopName": f"Madras Cement House {uid}",
            "email": f"shop-{uid}@example.com",
            "city": "Chennai",
            "state": "Tamil Nadu",
            "productCategoryId": cement_cat["id"],
        },
        headers=dealer_headers,
    )
    assert d_create.status_code == 201
    dealer_id = d_create.json()["id"]

    d_upd = await client.put(
        "/api/prices/dealers/profile",
        json={"productCategoryIds": [cement_cat["id"]]},
        headers=dealer_headers,
    )
    assert d_upd.status_code == 200
    assert d_upd.json()["productCategoryIds"] == [cement_cat["id"]]

    # Admin approves dealer
    d_app = await client.post(
        "/api/prices/dealers/admin/approve",
        json={"dealerId": dealer_id},
        headers=admin_headers,
    )
    assert d_app.status_code == 200
    assert d_app.json()["isApproved"] is True

    # Category guard blocks steel material for Cement-only dealer
    wrong_cat = await client.post(
        "/api/prices/dealers/prices/set",
        json={"materialId": tmt_mat["id"], "price": 72, "unitOfSale": "per kg"},
        headers=dealer_headers,
    )
    assert wrong_cat.status_code == 400
    assert "selected categories" in wrong_cat.json()["error"].lower()

    # Set cement price twice -> creates version 2 & dealer_price_history entry
    p1 = await client.post(
        "/api/prices/dealers/prices/set",
        json={"materialId": opc_mat["id"], "price": 410, "unitOfSale": "per bag"},
        headers=dealer_headers,
    )
    assert p1.status_code == 201
    dp_id = p1.json()["id"]

    p2 = await client.post(
        "/api/prices/dealers/prices/set",
        json={"materialId": opc_mat["id"], "price": 405, "unitOfSale": "per bag"},
        headers=dealer_headers,
    )
    assert p2.status_code == 201
    assert p2.json()["version"] == 2

    # Non-owner cannot view dealer price history
    forbid_hist = await client.get(
        f"/api/prices/dealers/prices/{dp_id}/history", headers=other_dealer_headers
    )
    assert forbid_hist.status_code == 403

    own_hist = await client.get(
        f"/api/prices/dealers/prices/{dp_id}/history", headers=dealer_headers
    )
    assert own_hist.status_code == 200
    assert len(own_hist.json()) == 1
    assert float(own_hist.json()[0]["previous_price"]) == 410.0

    # Hierarchy resolves dealer average over scraped price when no admin price exists
    hier = await client.get(
        f"/api/prices/district/{chennai['id']}",
        params={"category": "Cement", "hierarchy": "true"},
    )
    assert hier.status_code == 200
    opc_hier = next(p for p in hier.json()["prices"] if p["materialId"] == opc_mat["id"])
    assert opc_hier["source"] in {"dealer_avg", "admin"}

    # Combined material comparison includes approved dealer
    mat_cmp = await client.get(f"/api/prices/material/{opc_mat['id']}/comparison")
    assert mat_cmp.status_code == 200
    assert len(mat_cmp.json()["dealerPrices"]) >= 1

    # Public dealer lookup by id & city + deactivate price
    by_id = await client.get(f"/api/prices/dealers/{dealer_id}")
    assert by_id.status_code == 200
    assert by_id.json()["shopName"] == f"Madras Cement House {uid}"

    by_city = await client.get("/api/prices/dealers/list/city/Chennai")
    assert by_city.status_code == 200
    assert any(d["id"] == dealer_id for d in by_city.json())

    deact = await client.delete(
        f"/api/prices/dealers/prices/{dp_id}", headers=dealer_headers
    )
    assert deact.status_code == 200
    row = await query_one(
        "SELECT is_active FROM dealer_prices WHERE id = %s", (dp_id,)
    )
    assert row["is_active"] is False


def test_district_metadata_catalog_covers_all_districts():
    from planohub.modules.prices.service import DISTRICT_DETAILS, REGION_LABELS
    from planohub.scripts.seed import DISTRICTS

    assert len(DISTRICTS) == 31
    assert {"north", "south", "west", "central"}.issubset(REGION_LABELS.keys())
    for dist in DISTRICTS:
        meta = DISTRICT_DETAILS.get(dist["name"])
        assert meta is not None, f"Missing DISTRICT_DETAILS for {dist['name']}"
        assert meta["headquarters"]
        assert meta["pinPrefix"]
        assert meta["zoneType"]
        assert meta["summary"]

