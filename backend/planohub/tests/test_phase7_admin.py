"""Phase 7 tests: Admin portal RBAC, team management, CRUD across all domains, alerts, and scrapers."""
from __future__ import annotations

import uuid
from unittest.mock import AsyncMock, patch

import httpx
import pytest
import pytest_asyncio

from planohub.core.security import sign_auth_token, verify_password
from planohub.tests.conftest import ensure_test_database
from platform_app import create_platform_app


@pytest_asyncio.fixture
async def client(monkeypatch, tmp_path):
    test_url = ensure_test_database()
    monkeypatch.setenv("DATABASE_URL", test_url)
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-32-chars-minimum")
    monkeypatch.setenv("UPLOAD_ROOT", str(tmp_path / "uploads"))

    app = create_platform_app()
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as ac:
            yield ac


@pytest.mark.asyncio
async def test_admin_rbac_team_users_orgs_and_projects(client: httpx.AsyncClient):
    from planohub.core.db import query_one, transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        super_admin = await (
            await conn.execute(
                "INSERT INTO users (email, role, admin_role, is_active) VALUES (%s, 'admin', 'super_admin', true) RETURNING id, email",
                (f"super-{uid}@example.com",),
            )
        ).fetchone()
        arch_user = await (
            await conn.execute(
                "INSERT INTO users (email, role, is_active) VALUES (%s, 'architect', true) RETURNING id, email",
                (f"arch-{uid}@example.com",),
            )
        ).fetchone()
        org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"AdminOrg {uid}",),
            )
        ).fetchone()
        target_user = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, is_active) VALUES (%s, 'architect', %s, true) RETURNING id, email",
                (f"usr-{uid}@example.com", org["id"]),
            )
        ).fetchone()
        proj = await (
            await conn.execute(
                "INSERT INTO projects (name, architect_id) VALUES (%s, %s) RETURNING id",
                (f"AdminProj {uid}", target_user["id"]),
            )
        ).fetchone()
        inv = await (
            await conn.execute(
                "INSERT INTO user_invites (email, role, organization_id, project_id, token, expires_at) VALUES (%s, 'builder', %s, %s, %s, NOW() + interval '3 days') RETURNING id",
                (f"inv-{uid}@example.com", org["id"], proj["id"], f"invtok-{uid}"),
            )
        ).fetchone()

    super_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(super_admin['id']), role='admin', admin_role='super_admin')}"
    }
    arch_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(arch_user['id']), role='architect')}"
    }

    # Non-admin denied
    assert (await client.get("/api/admin/dashboard", headers=arch_headers)).status_code == 403

    # Super admin permissions + create admin_team member
    my_perm = await client.get("/api/admin/my-permissions", headers=super_headers)
    assert my_perm.status_code == 200
    assert my_perm.json()["adminRole"] == "super_admin"
    assert "overview" in my_perm.json()["modules"]

    team_create = await client.post(
        "/api/admin/team",
        json={
            "email": f"team-{uid}@example.com",
            "password": "secret123",
            "modules": ["users"],
        },
        headers=super_headers,
    )
    assert team_create.status_code == 201
    team_id = team_create.json()["id"]

    team_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=team_id, role='admin', admin_role='admin_team')}"
    }

    # admin_team cannot list team (403) or view dashboard (403) without overview permission, but can list users (200)
    assert (await client.get("/api/admin/team", headers=team_headers)).status_code == 403
    assert (await client.get("/api/admin/dashboard", headers=team_headers)).status_code == 403
    assert (await client.get("/api/admin/audit", headers=team_headers)).status_code == 403
    assert (await client.get("/api/admin/users", headers=team_headers)).status_code == 200

    # Super admin grants audit permission -> now admin_team can read /audit
    perm_upd = await client.put(
        f"/api/admin/team/{team_id}/permissions",
        json={"modules": ["users", "audit"]},
        headers=super_headers,
    )
    assert perm_upd.status_code == 200
    assert (await client.get("/api/admin/audit", headers=team_headers)).status_code == 200

    team_list = await client.get("/api/admin/team", headers=super_headers)
    assert any(m["id"] == team_id for m in team_list.json()["items"])

    # Users CRUD + reset password + soft/hard delete
    u_detail = await client.get(f"/api/admin/users/{target_user['id']}", headers=super_headers)
    assert u_detail.status_code == 200
    assert len(u_detail.json()["projects"]) == 1

    u_patch = await client.patch(
        f"/api/admin/users/{target_user['id']}",
        json={"orgRole": "head"},
        headers=super_headers,
    )
    assert u_patch.status_code == 200
    assert u_patch.json()["org_role"] == "head"

    pw_res = await client.post(
        f"/api/admin/users/{target_user['id']}/reset-password", headers=super_headers
    )
    assert pw_res.status_code == 200
    temp_pw = pw_res.json()["tempPassword"]
    u_row = await query_one(
        "SELECT password_hash FROM users WHERE id = %s", (target_user["id"],)
    )
    assert verify_password(temp_pw, u_row["password_hash"])

    # Hard delete fails with 409 because project references target_user
    hard_del = await client.delete(
        f"/api/admin/users/{target_user['id']}?mode=hard", headers=super_headers
    )
    assert hard_del.status_code == 409

    soft_del = await client.delete(
        f"/api/admin/users/{target_user['id']}?mode=soft", headers=super_headers
    )
    assert soft_del.status_code == 200

    # Invites resend + delete; Projects patch + delete; Organizations patch + delete
    with patch("planohub.services.email.send_invite_email", new=AsyncMock(return_value=True)):
        res_inv = await client.post(
            f"/api/admin/invites/{inv['id']}/resend", headers=super_headers
        )
        assert res_inv.status_code == 200
        assert res_inv.json()["emailSent"] is True

    assert (
        await client.delete(f"/api/admin/invites/{inv['id']}", headers=super_headers)
    ).status_code == 200

    p_upd = await client.patch(
        f"/api/admin/projects/{proj['id']}",
        json={"name": f"RenamedProj {uid}"},
        headers=super_headers,
    )
    assert p_upd.status_code == 200
    assert p_upd.json()["name"] == f"RenamedProj {uid}"

    p_del = await client.delete(
        f"/api/admin/projects/{proj['id']}", headers=super_headers
    )
    assert p_del.status_code == 200
    assert p_del.json()["success"] is True

    o_upd = await client.patch(
        f"/api/admin/organizations/{org['id']}",
        json={"name": f"RenamedOrg {uid}"},
        headers=super_headers,
    )
    assert o_upd.status_code == 200
    o_del = await client.delete(
        f"/api/admin/organizations/{org['id']}", headers=super_headers
    )
    assert o_del.status_code == 200
    assert o_del.json()["impact"]["user_count"] == 1

    # Remove team member
    assert (
        await client.delete(f"/api/admin/team/{team_id}", headers=super_headers)
    ).status_code == 200


@pytest.mark.asyncio
async def test_admin_dashboard_deviations_rates_prices_and_scrapers(
    client: httpx.AsyncClient,
):
    from planohub.core.db import transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        admin = await (
            await conn.execute(
                "INSERT INTO users (email, role, admin_role, is_active) VALUES (%s, 'admin', 'super_admin', true) RETURNING id",
                (f"adm2-{uid}@example.com",),
            )
        ).fetchone()
        org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"RateOrg {uid}",),
            )
        ).fetchone()
        arch = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, is_active) VALUES (%s, 'architect', %s, true) RETURNING id",
                (f"arch2-{uid}@example.com", org["id"]),
            )
        ).fetchone()
        dealer_user = await (
            await conn.execute(
                "INSERT INTO users (email, role, is_active) VALUES (%s, 'dealer', true) RETURNING id",
                (f"dlr-{uid}@example.com",),
            )
        ).fetchone()
        dealer = await (
            await conn.execute(
                "INSERT INTO dealers (user_id, shop_name, email, is_approved) VALUES (%s, %s, %s, false) RETURNING id",
                (dealer_user["id"], f"AdminShop {uid}", f"shop-{uid}@example.com"),
            )
        ).fetchone()
        cat = await (
            await conn.execute(
                "INSERT INTO material_categories (name, icon, sort_order) VALUES (%s, 'box', 1) RETURNING id",
                (f"AdmCat {uid}",),
            )
        ).fetchone()
        mat = await (
            await conn.execute(
                "INSERT INTO materials (category_id, name, unit) VALUES (%s, %s, 'bag') RETURNING id",
                (cat["id"], f"AdmMat {uid}"),
            )
        ).fetchone()
        dist = await (
            await conn.execute(
                "INSERT INTO districts (name, region, lat, lng) VALUES (%s, 'north', 13.0, 80.0) RETURNING id",
                (f"AdmDist {uid}",),
            )
        ).fetchone()
        inq = await (
            await conn.execute(
                """
                INSERT INTO product_inquiries (user_id, material_id, district_id, requested_quantity, specification, requested_location, requested_phone_number)
                VALUES (%s, %s, %s, 10, 'OPC 53', 'Chennai', '9876543210')
                RETURNING id
                """,
                (arch["id"], mat["id"], dist["id"]),
            )
        ).fetchone()
        boq_proj = await (
            await conn.execute(
                "INSERT INTO boq_projects (user_id, name, status) VALUES (%s, %s, 'draft') RETURNING id",
                (arch["id"], f"EstProj {uid}"),
            )
        ).fetchone()
        tpl = await (
            await conn.execute(
                """
                INSERT INTO rate_templates (code, name, category, unit, owner_organization_id, created_by, submitted_for_global, approval_status, is_active)
                VALUES (%s, %s, 'Concrete', 'cum', %s, %s, true, 'pending', true)
                RETURNING id
                """,
                (f"TPL-{uid}", f"Custom Mix {uid}", org["id"], arch["id"]),
            )
        ).fetchone()
        alert_log = await (
            await conn.execute(
                """
                INSERT INTO audit_logs (user_id, action, metadata)
                VALUES (%s, 'ESTIMATE_MARKET_DEVIATION_ALERT', %s::jsonb)
                RETURNING id
                """,
                (
                    arch["id"],
                    '{"maxDeviationPercent": 35, "deviationDirection": "above_market", "aboveMarketCount": 1, "belowMarketCount": 0}',
                ),
            )
        ).fetchone()

    headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(admin['id']), role='admin', admin_role='super_admin')}"
    }

    # Dashboard
    dash = await client.get("/api/admin/dashboard", headers=headers)
    assert dash.status_code == 200
    assert dash.json()["systemHealth"]["database"] == "connected"

    # Deviation alerts + resolution + 409 duplicate
    dev_res = await client.get(
        "/api/admin/deviation-alerts?status=open&direction=above_market", headers=headers
    )
    assert dev_res.status_code == 200
    assert any(item["id"] == str(alert_log["id"]) for item in dev_res.json()["items"])

    res_ok = await client.post(
        f"/api/admin/deviation-alerts/{alert_log['id']}/resolve",
        json={"note": "Verified supplier quote"},
        headers=headers,
    )
    assert res_ok.status_code == 200
    res_dup = await client.post(
        f"/api/admin/deviation-alerts/{alert_log['id']}/resolve",
        json={"note": "Duplicate"},
        headers=headers,
    )
    assert res_dup.status_code == 409

    # Rate templates & global approval workflow
    rt_list = await client.get("/api/admin/rate-templates", headers=headers)
    assert rt_list.status_code == 200
    assert (
        await client.patch(
            f"/api/admin/rate-templates/{tpl['id']}",
            json={"overhead_percent": 12.5},
            headers=headers,
        )
    ).status_code == 200

    pend_list = await client.get("/api/admin/template-approval-requests", headers=headers)
    assert pend_list.status_code == 200
    assert any(r["id"] == str(tpl["id"]) for r in pend_list.json())

    assert (
        await client.patch(
            f"/api/admin/template-approval-requests/{tpl['id']}",
            json={"name": f"Approved Mix {uid}"},
            headers=headers,
        )
    ).status_code == 200
    app_tpl = await client.post(
        f"/api/admin/template-approval-requests/{tpl['id']}/approve", headers=headers
    )
    assert app_tpl.status_code == 200
    assert app_tpl.json()["template"]["name"] == f"Approved Mix {uid}"

    # Estimation projects WIP -> in_progress & delete
    ep_patch = await client.patch(
        f"/api/admin/estimation-projects/{boq_proj['id']}",
        json={"status": "WIP"},
        headers=headers,
    )
    assert ep_patch.status_code == 200
    assert ep_patch.json()["status"] == "in_progress"
    assert (
        await client.delete(
            f"/api/admin/estimation-projects/{boq_proj['id']}", headers=headers
        )
    ).status_code == 200

    # Dealers approval, price records CRUD, inquiries status update
    dlr_app = await client.patch(
        f"/api/admin/dealers/{dealer['id']}/approval",
        json={"isApproved": True},
        headers=headers,
    )
    assert dlr_app.status_code == 200
    assert dlr_app.json()["is_approved"] is True

    pr_create = await client.post(
        "/api/admin/prices/records",
        json={
            "materialId": str(mat["id"]),
            "districtId": str(dist["id"]),
            "price": 425,
            "source": "admin_override",
        },
        headers=headers,
    )
    assert pr_create.status_code == 201
    pr_id = pr_create.json()["id"]

    assert (
        await client.patch(
            f"/api/admin/prices/records/{pr_id}",
            json={"price": 430},
            headers=headers,
        )
    ).status_code == 200
    assert (
        await client.delete(f"/api/admin/prices/records/{pr_id}", headers=headers)
    ).status_code == 200

    inq_list = await client.get("/api/admin/prices/inquiries", headers=headers)
    assert inq_list.status_code == 200
    assert any(i["id"] == str(inq["id"]) for i in inq_list.json()["items"])

    inq_upd = await client.patch(
        f"/api/admin/prices/inquiries/{inq['id']}/status",
        json={"status": "resolved", "adminNotes": "Handled"},
        headers=headers,
    )
    assert inq_upd.status_code == 200
    assert inq_upd.json()["status"] == "resolved"

    # Scrapers triggers & audit log
    with patch(
        "planohub.services.scrapers.run_scrapers",
        new=AsyncMock(return_value={"source": "indiamart", "inserted": 3}),
    ), patch(
        "planohub.services.scrapers.run_labour_scraper",
        new=AsyncMock(return_value={"inserted": 2}),
    ), patch(
        "planohub.services.scrapers.run_all_materials_scraper",
        new=AsyncMock(return_value={"inserted": 5}),
    ):
        s1 = await client.post("/api/admin/scrapers/run?source=indiamart", headers=headers)
        assert s1.status_code == 200
        assert s1.json()["inserted"] == 3

        s2 = await client.post("/api/admin/scrapers/run-labour", headers=headers)
        assert s2.status_code == 200
        assert s2.json()["inserted"] == 2

        s3 = await client.post("/api/admin/scrapers/run-all-materials", headers=headers)
        assert s3.status_code == 200
        assert s3.json()["inserted"] == 5

    audit_res = await client.get("/api/admin/audit", headers=headers)
    assert audit_res.status_code == 200
    assert any(a["action"] == "admin.scrapers.run" for a in audit_res.json()["items"])
