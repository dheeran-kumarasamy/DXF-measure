"""End-to-end tests for DXF draft BOQ -> Architect validation gate -> Builder estimation -> Architect review."""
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
    app = create_platform_app()

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as ac:
            yield ac


@pytest.mark.asyncio
async def test_dxf_boq_validation_gates_builder_until_architect_validates(
    client: httpx.AsyncClient,
):
    from planohub.core.db import query_all, transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        arch_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"Val Arch {uid}",),
            )
        ).fetchone()
        b_org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'builder') RETURNING id",
                (f"Val Builder {uid}",),
            )
        ).fetchone()
        arch = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role) VALUES (%s, 'architect', %s, 'head') RETURNING id, email",
                (f"arch-{uid}@example.com", arch_org["id"]),
            )
        ).fetchone()
        builder = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id) VALUES (%s, 'builder', %s) RETURNING id, email",
                (f"bldr-{uid}@example.com", b_org["id"]),
            )
        ).fetchone()

    arch_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(arch['id']), role='architect', email=arch['email'], organization_id=str(arch_org['id']), org_role='head')}"
    }
    builder_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(builder['id']), role='builder', email=builder['email'], organization_id=str(b_org['id']))}"
    }

    # 1. Architect creates project
    p_res = await client.post(
        "/projects",
        json={
            "name": f"DXF Gate Tower {uid}",
            "blockName": "Block 1",
            "siteAddress": "Adyar, Chennai",
            "latitude": 13.0012,
            "longitude": 80.2565,
            "startDate": "2027-02-01",
            "durationMonths": 10,
            "buildingType": "Residential",
            "floorsAboveGround": 2,
            "floorsBelowGround": 0,
            "currencyCode": "INR",
        },
        headers=arch_headers,
    )
    assert p_res.status_code == 200
    project_id = p_res.json()["projectId"]

    # Inviting a builder before any BOQ exists is blocked (400)
    pre_inv = await client.post(
        "/auth/invite",
        json={"email": f"newbldr-{uid}@example.com", "role": "builder", "projectId": project_id},
        headers=arch_headers,
    )
    assert pre_inv.status_code == 400
    assert "validate a boq" in pre_inv.json()["error"].lower()

    # 2. Save DXF Takeoff output as pending_validation draft BOQ
    draft_res = await client.post(
        f"/api/boq/{project_id}/items",
        json={
            "validationStatus": "pending_validation",
            "sourceType": "dxf_takeoff",
            "fileName": "ground-plan.dxf (DXF Takeoff)",
            "items": [
                {
                    "item": "Brickwork (229 mm)",
                    "qty": 540.5,
                    "uom": "cft",
                    "source": "architect_standard",
                    "stageName": "Ground Floor",
                    "heading1": "Masonry",
                    "heading2": "9 inch / Structural Masonry",
                }
            ],
            "materialSpecification": "First-class wire-cut bricks CM 1:6",
            "brandGuidance": "Local kiln Class A",
        },
        headers=arch_headers,
    )
    assert draft_res.status_code == 200
    boq = draft_res.json()["boq"]
    assert boq["validation_status"] == "pending_validation"
    assert boq["source_type"] == "dxf_takeoff"
    assert boq["version_number"] == 1

    proj_detail = await client.get(f"/api/projects/{project_id}", headers=arch_headers)
    assert proj_detail.status_code == 200
    assert proj_detail.json()["boq_validation_status"] == "pending_validation"

    # Inviting builder while BOQ is pending_validation MUST fail (400)
    unval_inv = await client.post(
        "/auth/invite",
        json={
            "email": builder["email"],
            "role": "builder",
            "projectId": project_id,
            "boqVersionNumber": 1,
        },
        headers=arch_headers,
    )
    assert unval_inv.status_code == 400
    assert "must be validated" in unval_inv.json()["error"].lower()

    # Even if a builder has a project invite row, unvalidated BOQ stays invisible
    async with transaction() as conn:
        await conn.execute(
            """
            INSERT INTO user_invites (email, role, organization_id, project_id, user_id, token, expires_at, accepted_at)
            VALUES (%s, 'builder', %s, %s, %s, %s, NOW() + interval '7 days', NOW())
            """,
            (builder["email"], arch_org["id"], project_id, builder["id"], f"gate-tok-{uid}"),
        )

    avail_before = await client.get("/api/builder/available-projects", headers=builder_headers)
    assert avail_before.status_code == 200
    assert not any(str(p["id"]) == project_id for p in avail_before.json())

    items_before = await client.get(
        f"/api/builder/projects/{project_id}/boq-items", headers=builder_headers
    )
    assert items_before.status_code == 200
    assert items_before.json() == []

    # 3. Architect edits/validates the BOQ -> unlocks builder invite & visibility
    val_res = await client.post(
        f"/api/boq/{project_id}/validate",
        json={
            "boqVersionNumber": 1,
            "items": [
                {
                    "item": "Brickwork (229 mm) Verified",
                    "qty": 550.0,
                    "uom": "cft",
                    "source": "architect_standard",
                    "stageName": "Ground Floor",
                    "heading1": "Masonry",
                    "heading2": "9 inch / Structural Masonry",
                }
            ],
            "materialSpecification": "AAC Blocks / Brick CM 1:6",
            "brandGuidance": "Renacon / UltraTech",
            "validationNotes": "Checked against Ground Floor CAD schedule",
        },
        headers=arch_headers,
    )
    assert val_res.status_code == 200
    assert val_res.json()["boq"]["validation_status"] == "validated"
    assert val_res.json()["items"][0]["qty"] == 550.0

    audits = await query_all(
        "SELECT action FROM audit_logs WHERE project_id = %s", (project_id,)
    )
    assert any(a["action"] == "BOQ_VALIDATED" for a in audits)

    # Now builder invite succeeds (200)
    with patch("planohub.modules.auth.service.send_invite_email", new=AsyncMock(return_value=True)):
        ok_inv = await client.post(
            "/auth/invite",
            json={
                "email": f"b2-{uid}@example.com",
                "role": "builder",
                "projectId": project_id,
                "boqVersionNumber": 1,
            },
            headers=arch_headers,
        )
    assert ok_inv.status_code == 200

    # Builder now sees the validated project and its BOQ items
    avail_after = await client.get("/api/builder/available-projects", headers=builder_headers)
    assert avail_after.status_code == 200
    assert any(str(p["id"]) == project_id and p["boq_validation_status"] == "validated" for p in avail_after.json())

    items_after = await client.get(
        f"/api/builder/projects/{project_id}/boq-items", headers=builder_headers
    )
    assert items_after.status_code == 200
    assert len(items_after.json()) == 1
    assert items_after.json()[0]["item"] == "Brickwork (229 mm) Verified"
    assert items_after.json()[0]["qty"] == 550

    # 4. Builder confirms spec -> submits estimate -> Architect reviews
    conf = await client.post(
        f"/api/builder/projects/{project_id}/boq-specification/confirm",
        json={"confirmationMessage": "Confirmed AAC specification"},
        headers=builder_headers,
    )
    assert conf.status_code == 200

    est = await client.post(
        f"/api/builder/projects/{project_id}/estimate",
        json={
            "pricedItems": [
                {
                    "id": 1,
                    "item": "Brickwork (229 mm) Verified",
                    "qty": 550,
                    "uom": "cft",
                    "rate": 240,
                    "total": 132000,
                    "category": "Material",
                }
            ],
            "marginConfig": {"overallMargin": 10, "laborUplift": 0, "machineryUplift": 0},
        },
        headers=builder_headers,
    )
    assert est.status_code == 200
    estimate_id = est.json()["estimateId"]

    arch_list = await client.get(f"/projects/{project_id}/estimates", headers=arch_headers)
    assert arch_list.status_code == 200
    assert len(arch_list.json()) == 1

    review = await client.post(
        f"/projects/{project_id}/estimates/{estimate_id}/review",
        json={"status": "approved", "comment": "Rates verified against takeoff BOQ"},
        headers=arch_headers,
    )
    assert review.status_code == 200

    # 5. Editing BOQ items resets validation_status back to pending_validation until re-validated
    patch_res = await client.patch(
        f"/api/boq/{project_id}/items",
        json={
            "boqVersionNumber": 1,
            "items": [{"item": "Brickwork Edited", "qty": 600, "uom": "cft"}],
        },
        headers=arch_headers,
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["boq"]["validation_status"] == "pending_validation"
