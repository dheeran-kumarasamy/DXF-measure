"""Phase 4 tests: Builder portal, spec confirmation, deviations, AI target optimizer, reviews, comparison, and award."""
from __future__ import annotations

import uuid
from unittest.mock import AsyncMock, patch

import httpx
import pytest
import pytest_asyncio

from planohub.core.security import sign_auth_token
from planohub.tests.conftest import ensure_test_database
from platform_app import create_platform_app


@pytest_asyncio.fixture
async def client(monkeypatch, tmp_path):
    test_url = ensure_test_database()
    monkeypatch.setenv("DATABASE_URL", test_url)
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-key-32-chars-minimum")
    monkeypatch.setenv("UPLOAD_ROOT", str(tmp_path / "uploads"))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_AI_API_KEY", raising=False)
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("LLM_HARD_FAIL", raising=False)

    app = create_platform_app()
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as ac:
            yield ac


@pytest.mark.asyncio
async def test_builder_profile_photos_and_architect_directory(
    client: httpx.AsyncClient,
):
    from planohub.core.db import transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        arch_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"Arch Firm {uid}",),
            )
        ).fetchone()
        b_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'builder') RETURNING id",
                (f"Builder Org {uid}",),
            )
        ).fetchone()
        arch_head = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role) VALUES (%s, 'architect', %s, 'head') RETURNING id",
                (f"arch-{uid}@example.com", arch_org["id"]),
            )
        ).fetchone()
        builder = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id) VALUES (%s, 'builder', %s) RETURNING id",
                (f"builder-{uid}@example.com", b_org["id"]),
            )
        ).fetchone()
        proj = await (
            await conn.execute(
                "INSERT INTO projects (name, architect_id) VALUES (%s, %s) RETURNING id",
                (f"Dir Project {uid}", arch_head["id"]),
            )
        ).fetchone()
        await conn.execute(
            """
            INSERT INTO user_invites (email, role, organization_id, project_id, user_id, token, expires_at, accepted_at)
            VALUES (%s, 'builder', %s, %s, %s, %s, NOW() + interval '7 days', NOW())
            """,
            (f"builder-{uid}@example.com", arch_org["id"], proj["id"], builder["id"], f"tok-{uid}"),
        )

    builder_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(builder['id']), role='builder', organization_id=str(b_org['id']))}"
    }
    arch_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(arch_head['id']), role='architect', organization_id=str(arch_org['id']), org_role='head')}"
    }

    # Initial profile incomplete
    res_empty = await client.get("/api/builder/profile", headers=builder_headers)
    assert res_empty.status_code == 200
    assert res_empty.json() == {"profileComplete": False}

    # Invalid phone fails 400
    bad_phone = await client.put(
        "/api/builder/profile",
        json={"companyName": f"BuildCo {uid}", "contactPhone": "12345"},
        headers=builder_headers,
    )
    assert bad_phone.status_code == 400

    # Valid profile update completes profile and makes it visible to architects
    upd = await client.put(
        "/api/builder/profile",
        json={
            "companyName": f"BuildCo {uid}",
            "contactPhone": "9876543210",
            "serviceLocations": "Chennai, Coimbatore",
            "specialties": "Residential Villas",
            "teamSize": 25,
            "minProjectBudget": 5000000,
            "isVisibleToArchitects": True,
        },
        headers=builder_headers,
    )
    assert upd.status_code == 200
    prof = upd.json()
    assert prof["profileComplete"] is True
    assert prof["contactPhone"] == "+91 9876543210"

    # Non-image file rejected
    bad_img = await client.post(
        "/api/builder/profile/photos",
        files=[("photos", ("doc.txt", b"hello", "text/plain"))],
        headers=builder_headers,
    )
    assert bad_img.status_code == 400

    # Upload 2 valid images
    upload_res = await client.post(
        "/api/builder/profile/photos",
        files=[
            ("photos", ("site1.png", b"\x89PNG\r\n\x1a\n...", "image/png")),
            ("photos", ("site2.jpg", b"\xff\xd8\xff\xe0...", "image/jpeg")),
        ],
        headers=builder_headers,
    )
    assert upload_res.status_code == 200
    photos = upload_res.json()["portfolioPhotos"]
    assert len(photos) == 2
    assert all(p.startswith("builder-portfolio/portfolio-") for p in photos)

    # Partial profile update preserves uploaded portfolioPhotos
    partial_upd = await client.put(
        "/api/builder/profile",
        json={"teamSize": 30},
        headers=builder_headers,
    )
    assert partial_upd.status_code == 200
    assert partial_upd.json()["portfolioPhotos"] == photos
    assert partial_upd.json()["teamSize"] == 30

    # Directory shows visible invited builder
    dir_res = await client.get("/api/builder/directory", headers=arch_headers)
    assert dir_res.status_code == 200
    match = [b for b in dir_res.json() if b["userId"] == str(builder["id"])]
    assert len(match) == 1
    assert match[0]["companyName"] == f"BuildCo {uid}"
    assert len(match[0]["portfolioPhotos"]) == 2


@pytest.mark.asyncio
async def test_builder_bidding_deviations_optimizer_reviews_and_award(
    client: httpx.AsyncClient,
):
    from planohub.core.db import query_all, transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        arch_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"Award Arch {uid}",),
            )
        ).fetchone()
        b1_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'builder') RETURNING id",
                (f"Low Bid Builders {uid}",),
            )
        ).fetchone()
        b2_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'builder') RETURNING id",
                (f"High Bid Builders {uid}",),
            )
        ).fetchone()

        arch_head = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role, phone_number) VALUES (%s, 'architect', %s, 'head', %s) RETURNING id, email",
                (f"head-{uid}@example.com", arch_org["id"], "+919999900001"),
            )
        ).fetchone()
        arch_member = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role) VALUES (%s, 'architect', %s, 'member') RETURNING id, email",
                (f"mem-{uid}@example.com", arch_org["id"]),
            )
        ).fetchone()
        b1_user = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id) VALUES (%s, 'builder', %s) RETURNING id, email",
                (f"b1-{uid}@example.com", b1_org["id"]),
            )
        ).fetchone()
        b2_user = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id) VALUES (%s, 'builder', %s) RETURNING id, email",
                (f"b2-{uid}@example.com", b2_org["id"]),
            )
        ).fetchone()
        admin_user = await (
            await conn.execute(
                "INSERT INTO users (email, role, is_active) VALUES (%s, 'admin', true) RETURNING id",
                (f"adm-{uid}@example.com",),
            )
        ).fetchone()

        # Market benchmark material for deviation detection
        cat = await (
            await conn.execute(
                """
                INSERT INTO material_categories (name, icon, sort_order)
                VALUES (%s, 'package', 1)
                RETURNING id
                """,
                (f"SteelCat {uid}",),
            )
        ).fetchone()
        mat = await (
            await conn.execute(
                """
                INSERT INTO materials (category_id, name, unit)
                VALUES (%s, %s, 'kg')
                RETURNING id
                """,
                (cat["id"], f"UniqueTMTBar {uid}"),
            )
        ).fetchone()
        dist = await (
            await conn.execute(
                """
                INSERT INTO districts (name, region, lat, lng)
                VALUES (%s, 'north', 13.0827, 80.2707)
                RETURNING id
                """,
                (f"Dist {uid}",),
            )
        ).fetchone()
        await conn.execute(
            """
            INSERT INTO price_records (material_id, district_id, price, source, scraped_at)
            VALUES (%s, %s, 60.00, 'indiamart', NOW())
            """,
            (mat["id"], dist["id"]),
        )

        # Previous project submitted by b1_org with UniqueTMTBar @ 60
        prev_proj = await (
            await conn.execute(
                "INSERT INTO projects (name, architect_id) VALUES (%s, %s) RETURNING id",
                (f"Prior Tower {uid}", arch_head["id"]),
            )
        ).fetchone()
        prev_est = await (
            await conn.execute(
                "INSERT INTO estimates (project_id, builder_org_id, status) VALUES (%s, %s, 'submitted') RETURNING id",
                (prev_proj["id"], b1_org["id"]),
            )
        ).fetchone()
        await conn.execute(
            """
            INSERT INTO estimate_revisions (estimate_id, revision_number, source, pricing_snapshot, margin_config, grand_total, submitted_at)
            VALUES (%s, 1, 'builder', %s::jsonb, '{"overallMargin":10}'::jsonb, 60000, NOW() - interval '5 days')
            """,
            (
                prev_est["id"],
                f'[{{"id":1,"item":"UniqueTMTBar {uid}","qty":100,"uom":"kg","rate":60,"total":6000,"category":"Material"}}]',
            ),
        )

        # Active project with BOQ and material guidance
        proj = await (
            await conn.execute(
                "INSERT INTO projects (name, architect_id) VALUES (%s, %s) RETURNING id",
                (f"Main Villa {uid}", arch_head["id"]),
            )
        ).fetchone()
        await conn.execute(
            """
            INSERT INTO boqs (project_id, uploaded_by, file_name, file_path, version_number, parsed_data, material_specification, brand_guidance)
            VALUES (%s, %s, %s, %s, 1, %s::jsonb, 'Use ISI Grade 550D only', 'Tata / JSW / SAIL')
            """,
            (
                proj["id"],
                arch_head["id"],
                "boq-dummy.xlsx",
                "uploads/boq-dummy.xlsx",
                f'[{{"item":"UniqueTMTBar {uid}","qty":1000,"uom":"kg","source":"architect_standard"}},{{"item":"Interior Paint As Per Architect","qty":500,"uom":"sqft","source":"architect_standard"}},{{"item":"Zero Rate Plastering","qty":200,"uom":"sqft","source":"architect_standard"}}]',
            ),
        )
        await conn.execute(
            """
            INSERT INTO user_invites (email, role, organization_id, project_id, user_id, token, expires_at, accepted_at)
            VALUES (%s, 'builder', %s, %s, %s, %s, NOW() + interval '7 days', NOW()),
                   (%s, 'builder', %s, %s, %s, %s, NOW() + interval '7 days', NOW())
            """,
            (
                b1_user["email"],
                b1_org["id"],
                proj["id"],
                b1_user["id"],
                f"tok1-{uid}",
                b2_user["email"],
                b2_org["id"],
                proj["id"],
                b2_user["id"],
                f"tok2-{uid}",
            ),
        )

    head_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(arch_head['id']), role='architect', email=arch_head['email'], organization_id=str(arch_org['id']), org_role='head')}"
    }
    member_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(arch_member['id']), role='architect', email=arch_member['email'], organization_id=str(arch_org['id']), org_role='member')}"
    }
    b1_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(b1_user['id']), role='builder', email=b1_user['email'], organization_id=str(b1_org['id']))}"
    }
    b2_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(b2_user['id']), role='builder', email=b2_user['email'], organization_id=str(b2_org['id']))}"
    }

    # Available projects + BOQ items + mark in progress
    avail = await client.get("/api/builder/available-projects", headers=b1_headers)
    assert avail.status_code == 200
    assert any(str(p["id"]) == str(proj["id"]) for p in avail.json())

    boq_items_res = await client.get(
        f"/api/builder/projects/{proj['id']}/boq-items", headers=b1_headers
    )
    assert boq_items_res.status_code == 200
    boq_items = boq_items_res.json()
    assert len(boq_items) == 3

    in_prog = await client.post(
        f"/api/builder/projects/{proj['id']}/in-progress", headers=b1_headers
    )
    assert in_prog.status_code == 200
    assert in_prog.json()["status"] == "draft"

    # Estimate submission blocked until spec confirmation is saved
    priced_payload = {
        "pricedItems": [
            {
                "id": 1,
                "item": f"UniqueTMTBar {uid}",
                "qty": 1000,
                "uom": "kg",
                "rate": 90,  # +50% above market (60) and previous project (60)
                "total": 90000,
                "category": "Material",
            },
            {
                "id": 2,
                "item": "Interior Paint As Per Architect",
                "qty": 500,
                "uom": "sqft",
                "rate": 40,
                "total": 20000,
                "category": "Material",
            },
            {
                "id": 3,
                "item": "Custom Site Shed",
                "qty": 1,
                "uom": "ls",
                "rate": 5000,
                "total": 5000,
                "category": "Material",
                "lineItemOrigin": "builder_added",
            },
        ],
        "marginConfig": {"overallMargin": 10, "laborUplift": 5, "machineryUplift": 5},
    }
    blocked_est = await client.post(
        f"/api/builder/projects/{proj['id']}/estimate",
        json=priced_payload,
        headers=b1_headers,
    )
    assert blocked_est.status_code == 400
    assert "confirm the architect material specification" in blocked_est.json()["error"].lower()

    # Spec guidance fetch + confirmation
    spec_ctx = await client.get(
        f"/api/builder/projects/{proj['id']}/boq-specification", headers=b1_headers
    )
    assert spec_ctx.status_code == 200
    assert spec_ctx.json()["materialSpecification"] == "Use ISI Grade 550D only"
    assert spec_ctx.json()["confirmation"] is None

    conf_res = await client.post(
        f"/api/builder/projects/{proj['id']}/boq-specification/confirm",
        json={
            "confirmationMessage": "Confirmed as per 550D spec",
            "hasSubstitutes": False,
        },
        headers=b1_headers,
    )
    assert conf_res.status_code == 200
    assert conf_res.json()["context"]["confirmation"]["confirmationMessage"] == "Confirmed as per 550D spec"

    # Submit b1 estimate -> triggers market deviation + prior project increase alerts + persists builder_added to base_pricing
    est1_res = await client.post(
        f"/api/builder/projects/{proj['id']}/estimate",
        json=priced_payload,
        headers=b1_headers,
    )
    assert est1_res.status_code == 200
    est1_body = est1_res.json()
    est1_id = est1_body["estimateId"]
    assert est1_body["revisionNumber"] == 1
    assert len(est1_body["informationalAlerts"]) == 1
    assert est1_body["informationalAlerts"][0]["type"] == "previous_project_unit_price_increase"

    # Verify base_pricing persisted builder_added item and admin notification created
    base_res = await client.get("/api/builder/base-pricing", headers=b1_headers)
    assert base_res.status_code == 200
    assert any(row["item"] == "Custom Site Shed" for row in base_res.json())

    admin_notes = await query_all(
        "SELECT message, metadata FROM notifications WHERE user_id = %s",
        (admin_user["id"],),
    )
    assert any("Market deviation alert" in n["message"] for n in admin_notes)

    # Target Optimizer: hardFail without API key -> 422
    opt_items = [
        {"id": 1, "item": f"UniqueTMTBar {uid}", "qty": 1000, "uom": "kg", "rate": 90, "total": 90000, "category": "Material"},
        {"id": 2, "item": "Interior Paint As Per Architect", "qty": 500, "uom": "sqft", "rate": 40, "total": 20000, "category": "Material"},
        {"id": 3, "item": "Zero Rate Plastering", "qty": 200, "uom": "sqft", "rate": 0, "total": 0, "category": "Labor"},
    ]
    hard_fail_res = await client.post(
        f"/api/builder/projects/{proj['id']}/optimize-target",
        json={"targetTotal": 95000, "pricedItems": opt_items, "hardFail": True},
        headers=b1_headers,
    )
    assert hard_fail_res.status_code == 422
    assert hard_fail_res.json()["code"] == "LLM_OPTIMIZATION_UNAVAILABLE"

    # Target Optimizer: heuristic fallback (hardFail=False)
    heur_res = await client.post(
        f"/api/builder/projects/{proj['id']}/optimize-target",
        json={"targetTotal": 95000, "pricedItems": opt_items, "hardFail": False},
        headers=b1_headers,
    )
    assert heur_res.status_code == 200
    heur_body = heur_res.json()
    assert heur_body["suggestionEngine"] == "heuristic"
    assert any(not s["blocked"] and s["boqItemId"] == 1 and s["totalDelta"] < 0 for s in heur_body["suggestions"])
    assert any(s["blocked"] and s["boqItemId"] == 2 for s in heur_body["suggestions"])

    # Target Optimizer: mocked Gemini LLM response
    with patch("planohub.services.llm.get_configured_llm_api_key", return_value="fake-key"), patch(
        "planohub.services.llm.call_gemini_json",
        new=AsyncMock(
            side_effect=[
                {
                    "configured": True,
                    "attempted": True,
                    "model": "gemini-3.1-pro-preview",
                    "failureReason": None,
                    "data": {
                        "suggestions": [
                            {
                                "boqItemId": 1,
                                "type": "brand_swap",
                                "priority": "target_alignment",
                                "suggestedRate": 86,
                                "reason": "Switch to JSW equivalent Fe550D",
                                "confidence": 0.9,
                                "qualityValidation": "Same IS 1786 grade",
                                "alternatives": ["JSW Neosteel"],
                            },
                            {
                                "boqItemId": 3,
                                "type": "vendor_switch",
                                "priority": "zero_rate_fill",
                                "suggestedRate": 32,
                                "reason": "Local Chennai market plaster rate",
                                "confidence": 0.85,
                                "qualityValidation": "Standard CM 1:4 spec",
                                "alternatives": ["Local mason crew"],
                            },
                        ]
                    },
                },
                {
                    "configured": True,
                    "attempted": True,
                    "model": "gemini-3.1-pro-preview",
                    "failureReason": None,
                    "data": {
                        "recommendations": [
                            {"head": "labor", "suggestedAmount": 12000, "reason": "Balanced gang", "confidence": 0.8},
                            {"head": "machinery", "suggestedAmount": 4000, "reason": "Hoist rental", "confidence": 0.78},
                        ]
                    },
                },
            ]
        ),
    ):
        llm_res = await client.post(
            f"/api/builder/projects/{proj['id']}/optimize-target",
            json={"targetTotal": 95000, "pricedItems": opt_items, "hardFail": True},
            headers=b1_headers,
        )
        assert llm_res.status_code == 200
        llm_body = llm_res.json()
        assert llm_body["llmUsed"] is True
        assert llm_body["suggestionEngine"] == "llm"
        assert any(s["boqItemId"] == 3 and s["newRate"] == 32 for s in llm_body["suggestions"])

    # Builder 2 confirms spec & submits a higher bid
    await client.post(
        f"/api/builder/projects/{proj['id']}/boq-specification/confirm",
        json={"confirmationMessage": "Agreed"},
        headers=b2_headers,
    )
    est2_res = await client.post(
        f"/api/builder/projects/{proj['id']}/estimate",
        json={
            "pricedItems": [
                {"id": 1, "item": "Steel", "qty": 1000, "uom": "kg", "rate": 150, "total": 150000, "category": "Material"}
            ],
            "marginConfig": {"overallMargin": 12, "laborUplift": 5, "machineryUplift": 5},
        },
        headers=b2_headers,
    )
    assert est2_res.status_code == 200
    est2_id = est2_res.json()["estimateId"]

    # Architect views project estimates + comparison ranking
    list_est = await client.get(f"/projects/{proj['id']}/estimates", headers=head_headers)
    assert list_est.status_code == 200
    assert len(list_est.json()) == 2

    comp_res = await client.get(f"/projects/{proj['id']}/comparison", headers=head_headers)
    assert comp_res.status_code == 200
    ranked = comp_res.json()
    assert len(ranked) == 2
    assert ranked[0]["rank"] == 1
    assert ranked[0]["estimate_id"] == est1_id
    assert ranked[1]["rank"] == 2
    assert ranked[1]["estimate_id"] == est2_id

    # Architect member reviews est2 as changes_requested, then approves est2 (mocked SMS to head)
    rev_req = await client.post(
        f"/projects/{proj['id']}/estimates/{est2_id}/review",
        json={"status": "changes_requested", "comment": "Please lower steel margin"},
        headers=member_headers,
    )
    assert rev_req.status_code == 200
    assert rev_req.json()["status"] == "changes_requested"

    sms_mock = AsyncMock(return_value={"sent": True, "provider": "webhook"})
    with patch("planohub.services.sms.send_sms_notification", new=sms_mock):
        rev_app = await client.post(
            f"/projects/{proj['id']}/estimates/{est2_id}/review",
            json={"status": "approved", "comment": "Approved by associate"},
            headers=member_headers,
        )
        assert rev_app.status_code == 200
        sms_mock.assert_awaited_once()

    # Head views team approval log
    team_logs = await client.get("/architect/team-approvals", headers=head_headers)
    assert team_logs.status_code == 200
    assert any(
        row["estimate_id"] == est2_id and row["head_sms_sent"] is True
        for row in team_logs.json()
    )

    # Estimate history visible to architect and builder
    arch_hist = await client.get(
        f"/projects/{proj['id']}/estimates/{est2_id}/history", headers=head_headers
    )
    assert arch_hist.status_code == 200
    assert len(arch_hist.json()["reviews"]) == 2

    b1_hist = await client.get(
        f"/api/builder/submitted-estimates/{est1_id}/history", headers=b1_headers
    )
    assert b1_hist.status_code == 200
    assert b1_hist.json()["revisionCount"] == 1

    # Member cannot award project (403); head awards est1 revision, replacing est2 award state
    est1_rev_id = ranked[0]["revision_id"]
    est2_rev_id = ranked[1]["revision_id"]

    forbid_award = await client.post(
        f"/projects/{proj['id']}/award",
        json={"estimateRevisionId": est1_rev_id},
        headers=member_headers,
    )
    assert forbid_award.status_code == 403

    award1 = await client.post(
        f"/projects/{proj['id']}/award",
        json={"estimateRevisionId": est2_rev_id},
        headers=head_headers,
    )
    assert award1.status_code == 200
    assert award1.json()["replaced"] is False

    award2 = await client.post(
        f"/projects/{proj['id']}/award",
        json={"estimateRevisionId": est1_rev_id},
        headers=head_headers,
    )
    assert award2.status_code == 200
    assert award2.json()["replaced"] is True


@pytest.mark.asyncio
async def test_builder_directory_includes_invited_builders_and_platform_ratings(
    client: httpx.AsyncClient,
):
    from planohub.core.db import transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        arch1_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"Rating Arch One {uid}",),
            )
        ).fetchone()
        arch2_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"Rating Arch Two {uid}",),
            )
        ).fetchone()
        b_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'builder') RETURNING id",
                (f"Rated Builders {uid}",),
            )
        ).fetchone()
        arch1 = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role) VALUES (%s, 'architect', %s, 'head') RETURNING id, email",
                (f"r-arch1-{uid}@example.com", arch1_org["id"]),
            )
        ).fetchone()
        arch2 = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role) VALUES (%s, 'architect', %s, 'head') RETURNING id, email",
                (f"r-arch2-{uid}@example.com", arch2_org["id"]),
            )
        ).fetchone()
        builder = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id) VALUES (%s, 'builder', %s) RETURNING id, email",
                (f"r-builder-{uid}@example.com", b_org["id"]),
            )
        ).fetchone()
        # Note: builder has NO builder_profiles row initially, and open unaccepted invite in arch1_org
        proj1 = await (
            await conn.execute(
                "INSERT INTO projects (name, block_name, architect_id) VALUES (%s, 'Tower A', %s) RETURNING id",
                (f"Villa Alpha {uid}", arch1["id"]),
            )
        ).fetchone()
        proj_unawarded = await (
            await conn.execute(
                "INSERT INTO projects (name, architect_id) VALUES (%s, %s) RETURNING id",
                (f"Unawarded Plot {uid}", arch1["id"]),
            )
        ).fetchone()
        proj2 = await (
            await conn.execute(
                "INSERT INTO projects (name, block_name, architect_id) VALUES (%s, 'Block B', %s) RETURNING id",
                (f"Secret Other Firm {uid}", arch2["id"]),
            )
        ).fetchone()
        await conn.execute(
            """
            INSERT INTO user_invites (email, role, organization_id, project_id, token, expires_at)
            VALUES (%s, 'builder', %s, %s, %s, NOW() + interval '7 days'),
                   (%s, 'builder', %s, %s, %s, NOW() + interval '7 days')
            """,
            (
                builder["email"],
                arch1_org["id"],
                proj1["id"],
                f"rt1-{uid}",
                builder["email"],
                arch2_org["id"],
                proj2["id"],
                f"rt2-{uid}",
            ),
        )
        # Awarded estimate on proj1 (arch1_org) and proj2 (arch2_org)
        e1 = await (
            await conn.execute(
                "INSERT INTO estimates (project_id, builder_org_id, status) VALUES (%s, %s, 'awarded') RETURNING id",
                (proj1["id"], b_org["id"]),
            )
        ).fetchone()
        r1 = await (
            await conn.execute(
                "INSERT INTO estimate_revisions (estimate_id, revision_number, source, pricing_snapshot, grand_total) VALUES (%s, 1, 'builder', '[]'::jsonb, 1200000) RETURNING id",
                (e1["id"],),
            )
        ).fetchone()
        await conn.execute(
            "INSERT INTO awards (project_id, estimate_revision_id, approved_by) VALUES (%s, %s, %s)",
            (proj1["id"], r1["id"], arch1["id"]),
        )
        e2 = await (
            await conn.execute(
                "INSERT INTO estimates (project_id, builder_org_id, status) VALUES (%s, %s, 'awarded') RETURNING id",
                (proj2["id"], b_org["id"]),
            )
        ).fetchone()
        r2 = await (
            await conn.execute(
                "INSERT INTO estimate_revisions (estimate_id, revision_number, source, pricing_snapshot, grand_total) VALUES (%s, 1, 'builder', '[]'::jsonb, 2500000) RETURNING id",
                (e2["id"],),
            )
        ).fetchone()
        await conn.execute(
            "INSERT INTO awards (project_id, estimate_revision_id, approved_by) VALUES (%s, %s, %s)",
            (proj2["id"], r2["id"], arch2["id"]),
        )

    arch1_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(arch1['id']), role='architect', organization_id=str(arch1_org['id']), org_role='head')}"
    }
    arch2_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(arch2['id']), role='architect', organization_id=str(arch2_org['id']), org_role='head')}"
    }

    # Builder appears in directory even without builder_profiles row or is_visible_to_architects=true
    dir_before = await client.get("/api/builder/directory", headers=arch1_headers)
    assert dir_before.status_code == 200
    matches = [b for b in dir_before.json() if b["userId"] == str(builder["id"])]
    assert len(matches) == 1
    b_entry = matches[0]
    assert b_entry["email"] == builder["email"]
    assert b_entry["companyName"] == f"Rated Builders {uid}"
    assert b_entry["profileComplete"] is False
    assert b_entry["orgAwardedProjectsCount"] == 1
    assert b_entry["platformAwardedProjectsCount"] == 2
    assert "Awarded" in b_entry["relationshipTags"]
    assert b_entry["awardedProjects"][0]["projectId"] == str(proj1["id"])

    # Unawarded project cannot be rated -> 400
    unawarded_res = await client.post(
        f"/api/builder/projects/{proj_unawarded['id']}/rating",
        json={"rating": 5},
        headers=arch1_headers,
    )
    assert unawarded_res.status_code == 400

    # Invalid star rating -> 400
    bad_star = await client.post(
        f"/api/builder/projects/{proj1['id']}/rating",
        json={"rating": 6},
        headers=arch1_headers,
    )
    assert bad_star.status_code == 400

    # Cross-org architect cannot rate proj1 -> 403
    forbid_res = await client.post(
        f"/api/builder/projects/{proj1['id']}/rating",
        json={"rating": 4},
        headers=arch2_headers,
    )
    assert forbid_res.status_code == 403

    # arch1 rates proj1 as 5, arch2 rates proj2 as 3 -> platform avg is 4.0 across 2 ratings
    r1_res = await client.post(
        f"/api/builder/projects/{proj1['id']}/rating",
        json={
            "rating": 5,
            "qualityRating": 5,
            "timelinessRating": 4,
            "budgetRating": 5,
            "communicationRating": 5,
            "reviewComment": "Excellent finish and BOQ discipline",
        },
        headers=arch1_headers,
    )
    assert r1_res.status_code == 200
    assert r1_res.json()["ratingSummary"]["averageRating"] == 5.0

    r2_res = await client.post(
        f"/api/builder/projects/{proj2['id']}/rating",
        json={
            "rating": 3,
            "qualityRating": 3,
            "timelinessRating": 2,
            "reviewComment": "Good structure, minor schedule delay",
        },
        headers=arch2_headers,
    )
    assert r2_res.status_code == 200

    # arch1 fetches directory: sees 4.0 platform average, 2 reviews, and masks arch2's project name
    dir_after = await client.get("/api/builder/directory", headers=arch1_headers)
    assert dir_after.status_code == 200
    updated_entry = [b for b in dir_after.json() if b["userId"] == str(builder["id"])][0]
    summary = updated_entry["ratingSummary"]
    assert summary["averageRating"] == 4.0
    assert summary["ratingCount"] == 2
    assert summary["avgQuality"] == 4.0
    assert summary["avgTimeliness"] == 3.0
    assert summary["avgBudget"] == 5.0

    own_reviews = [r for r in updated_entry["reviews"] if r["isOwnOrg"]]
    other_reviews = [r for r in updated_entry["reviews"] if not r["isOwnOrg"]]
    assert len(own_reviews) == 1
    assert own_reviews[0]["projectName"] == f"Villa Alpha {uid}"
    assert len(other_reviews) == 1
    assert other_reviews[0]["projectName"] == "Platform Awarded Project"
    assert other_reviews[0]["projectBlockName"] is None

    # GET project rating returns own rating and platform summary
    proj_rating_res = await client.get(
        f"/api/builder/projects/{proj1['id']}/rating", headers=arch1_headers
    )
    assert proj_rating_res.status_code == 200
    assert proj_rating_res.json()["awarded"] is True
    assert proj_rating_res.json()["rating"]["rating"] == 5
    assert proj_rating_res.json()["ratingSummary"]["averageRating"] == 4.0


@pytest.mark.asyncio
async def test_received_estimates_and_comparison_include_unversioned_and_awarded_bids(
    client: httpx.AsyncClient,
):
    from planohub.core.db import query_one, transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        arch_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"Rec Arch {uid}",),
            )
        ).fetchone()
        b_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'builder') RETURNING id",
                (f"Rec Builder {uid}",),
            )
        ).fetchone()
        arch = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role) VALUES (%s, 'architect', %s, 'head') RETURNING id",
                (f"rec-arch-{uid}@example.com", arch_org["id"]),
            )
        ).fetchone()
        b1 = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id) VALUES (%s, 'builder', %s) RETURNING id",
                (f"rec-b1-{uid}@example.com", b_org["id"]),
            )
        ).fetchone()
        # Second user in same builder org ensures no duplicate rows in received/comparison queries
        await conn.execute(
            "INSERT INTO users (email, role, organization_id) VALUES (%s, 'builder', %s)",
            (f"rec-b2-{uid}@example.com", b_org["id"]),
        )
        await conn.execute(
            "INSERT INTO builder_profiles (user_id, company_name) VALUES (%s, %s)",
            (b1["id"], f"Mithran Co {uid}"),
        )
        proj_submit = await (
            await conn.execute(
                "INSERT INTO projects (name, architect_id) VALUES (%s, %s) RETURNING id",
                (f"Submit Test {uid}", arch["id"]),
            )
        ).fetchone()
        proj_legacy = await (
            await conn.execute(
                "INSERT INTO projects (name, architect_id) VALUES (%s, %s) RETURNING id",
                (f"Legacy Null Ver {uid}", arch["id"]),
            )
        ).fetchone()
        for proj in (proj_submit, proj_legacy):
            await conn.execute(
                """
                INSERT INTO boqs (project_id, uploaded_by, file_name, file_path, version_number, parsed_data, validation_status)
                VALUES (%s, %s, 'boq.xlsx', 'uploads/boq.xlsx', 1, '[]'::jsonb, 'validated')
                """,
                (proj["id"], arch["id"]),
            )
        await conn.execute(
            """
            INSERT INTO user_invites (email, role, organization_id, project_id, user_id, token, expires_at, accepted_at)
            VALUES (%s, 'builder', %s, %s, %s, %s, NOW() + interval '7 days', NOW())
            """,
            (f"rec-b1-{uid}@example.com", arch_org["id"], proj_submit["id"], b1["id"], f"rec-tok-{uid}"),
        )
        # Legacy awarded estimate with boq_version_number = NULL
        leg_est = await (
            await conn.execute(
                "INSERT INTO estimates (project_id, builder_org_id, status, boq_version_number) VALUES (%s, %s, 'awarded', NULL) RETURNING id",
                (proj_legacy["id"], b_org["id"]),
            )
        ).fetchone()
        leg_rev = await (
            await conn.execute(
                "INSERT INTO estimate_revisions (estimate_id, revision_number, source, pricing_snapshot, grand_total) VALUES (%s, 1, 'builder', '[]'::jsonb, 500000) RETURNING id",
                (leg_est["id"],),
            )
        ).fetchone()
        await conn.execute(
            "INSERT INTO awards (project_id, estimate_revision_id, approved_by) VALUES (%s, %s, %s)",
            (proj_legacy["id"], leg_rev["id"], arch["id"]),
        )

    arch_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(arch['id']), role='architect', organization_id=str(arch_org['id']), org_role='head')}"
    }
    b_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(b1['id']), role='builder', organization_id=str(b_org['id']))}"
    }

    # Builder submits WITHOUT boqVersionNumber -> backend resolves and saves version 1
    sub = await client.post(
        f"/api/builder/projects/{proj_submit['id']}/estimate",
        json={"pricedItems": [{"id": 1, "item": "Brick", "qty": 10, "uom": "nos", "rate": 100, "total": 1000, "category": "Material"}]},
        headers=b_headers,
    )
    assert sub.status_code == 200
    est_row = await query_one("SELECT boq_version_number FROM estimates WHERE id = %s", (sub.json()["estimateId"],))
    assert est_row is not None
    assert est_row["boq_version_number"] == 1

    # Received estimates returns single row (no duplicate from 2 builder users)
    rec_sub = await client.get(f"/projects/{proj_submit['id']}/estimates?boqVersion=1", headers=arch_headers)
    assert rec_sub.status_code == 200
    assert len(rec_sub.json()) == 1
    assert rec_sub.json()[0]["boq_version_number"] == 1

    # Legacy NULL-version awarded estimate appears in received (unfiltered AND latest version) & comparison
    rec_leg_all = await client.get(f"/projects/{proj_legacy['id']}/estimates", headers=arch_headers)
    assert rec_leg_all.status_code == 200
    assert len(rec_leg_all.json()) == 1
    assert rec_leg_all.json()[0]["status"] == "awarded"

    rec_leg_v1 = await client.get(f"/projects/{proj_legacy['id']}/estimates?boqVersion=1", headers=arch_headers)
    assert rec_leg_v1.status_code == 200
    assert len(rec_leg_v1.json()) == 1

    comp_leg = await client.get(f"/projects/{proj_legacy['id']}/comparison", headers=arch_headers)
    assert comp_leg.status_code == 200
    assert len(comp_leg.json()) == 1
    assert comp_leg.json()[0]["builder_name"] == f"Mithran Co {uid}"
