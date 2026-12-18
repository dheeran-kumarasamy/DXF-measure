"""Phase 3 tests: Projects, team invites, BOQ parsing (Excel/CSV/PDF + LLM fallback), versioning, and guidance."""
from __future__ import annotations

import io
import uuid
from unittest.mock import AsyncMock, patch

import fitz
import httpx
import openpyxl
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
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    app = create_platform_app()

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as ac:
            yield ac


@pytest.mark.asyncio
async def test_projects_crud_team_and_boq_versioning(client: httpx.AsyncClient):
    from planohub.core.db import query_all, transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        org = await (
            await conn.execute(
                "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                (f"Proj Arch {uid}",),
            )
        ).fetchone()
        head = await (
            await conn.execute(
                "INSERT INTO users (email, role, organization_id, org_role) VALUES (%s, 'architect', %s, 'head') RETURNING id, email",
                (f"head-{uid}@example.com", org["id"]),
            )
        ).fetchone()
        builder_user = await (
            await conn.execute(
                "INSERT INTO users (email, role) VALUES (%s, 'builder') RETURNING id, email",
                (f"bldr-{uid}@example.com",),
            )
        ).fetchone()

    head_headers = {
        "Authorization": f"Bearer {sign_auth_token(user_id=str(head['id']), role='architect', organization_id=str(org['id']), org_role='head')}"
    }

    # Create project
    p_payload = {
        "name": f"Skyline {uid}",
        "blockName": "Block A",
        "description": "Test tower",
        "siteAddress": "Anna Nagar, Chennai",
        "latitude": 13.08,
        "longitude": 80.21,
        "startDate": "2027-01-01",
        "durationMonths": 12,
        "buildingType": "Residential",
        "floorsAboveGround": 3,
        "floorsBelowGround": 1,
        "currencyCode": "INR",
    }
    p_res = await client.post("/projects", json=p_payload, headers=head_headers)
    assert p_res.status_code == 200
    project_id = p_res.json()["projectId"]

    # Duplicate project + block fails
    dup_res = await client.post("/api/projects", json=p_payload, headers=head_headers)
    assert dup_res.status_code == 400
    assert "already exists" in dup_res.json()["error"].lower()

    # Get project list + detail + team members + invite team member
    list_res = await client.get("/api/projects", headers=head_headers)
    assert any(p["id"] == project_id for p in list_res.json())

    detail = await client.get(f"/projects/{project_id}", headers=head_headers)
    assert detail.status_code == 200
    assert detail.json()["building_type"] == "Residential"

    inv_team = await client.post(
        f"/projects/{project_id}/invite-team-member",
        json={"email": f"newmember-{uid}@example.com"},
        headers=head_headers,
    )
    assert inv_team.status_code == 200
    assert inv_team.json()["isNewUser"] is True

    members = await client.get(
        f"/projects/{project_id}/team-members", headers=head_headers
    )
    assert members.status_code == 200
    assert any(m["email"] == head["email"] for m in members.json())

    # Insert an accepted builder invite so BOQ v2 triggers notification
    async with transaction() as conn:
        await conn.execute(
            """
            INSERT INTO user_invites (email, user_id, organization_id, role, project_id, token, expires_at, accepted_at)
            VALUES (%s, %s, %s, 'builder', %s, %s, NOW() + interval '7 days', NOW())
            """,
            (builder_user["email"], builder_user["id"], org["id"], project_id, f"tok-{uid}"),
        )

    # Parse Excel BOQ preview
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Item Description", "Qty", "UOM"])
    ws.append(["RCC M25 Columns", "120", "cum"])
    ws.append(["Brick Masonry 9 inch", "450", "cft"])
    buf = io.BytesIO()
    wb.save(buf)
    xlsx_bytes = buf.getvalue()

    parse_res = await client.post(
        "/api/boq/parse",
        files={"boq": ("boq.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=head_headers,
    )
    assert parse_res.status_code == 200
    assert len(parse_res.json()["items"]) == 2
    assert parse_res.json()["items"][0]["uom"] == "cum"

    # Upload BOQ v1 -> v2 (v2 notifies accepted builder)
    up1 = await client.post(
        f"/api/boq/{project_id}/upload",
        files={"boq": ("boq_v1.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=head_headers,
    )
    assert up1.status_code == 200
    assert up1.json()["boq"]["version_number"] == 1

    up2 = await client.post(
        f"/projects/{project_id}/upload",
        files={"boq": ("boq_v2.xlsx", xlsx_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=head_headers,
    )
    assert up2.status_code == 200
    assert up2.json()["boq"]["version_number"] == 2

    notifs = await query_all(
        "SELECT message FROM notifications WHERE user_id = %s",
        (builder_user["id"],),
    )
    assert any("BOQ has been revised" in n["message"] for n in notifs)

    # Submit JSON BOQ v3 with guidance, then PATCH v3 in place
    sub_res = await client.post(
        f"/api/boq/{project_id}/items",
        json={
            "items": [{"item": "Cement Plaster", "qty": 1000, "uom": "sft"}],
            "materialSpecification": "OPC 53 Grade",
            "brandGuidance": "UltraTech / Ramco",
        },
        headers=head_headers,
    )
    assert sub_res.status_code == 200
    assert sub_res.json()["boq"]["version_number"] == 3

    patch_res = await client.patch(
        f"/api/boq/{project_id}/items",
        json={
            "boqVersionNumber": 3,
            "items": [{"item": "Cement Plaster Updated", "qty": 1200, "uom": "sft"}],
            "brandGuidance": "Dalmia",
        },
        headers=head_headers,
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["boq"]["brand_guidance"] == "Dalmia"

    vers = await client.get(f"/api/boq/{project_id}/versions", headers=head_headers)
    assert vers.status_code == 200
    assert len(vers.json()["versions"]) == 3

    get_v2 = await client.get(f"/api/boq/{project_id}?version=2", headers=head_headers)
    assert get_v2.status_code == 200
    assert get_v2.json()["version_number"] == 2

    dl_v2 = await client.get(f"/api/boq/{project_id}/download", headers=head_headers)
    # Latest version 3 is manual JSON with empty file_path -> 404; check PDF parsing separately below
    assert dl_v2.status_code in {200, 404}


@pytest.mark.asyncio
async def test_boq_pdf_and_llm_fallback_parse(client: httpx.AsyncClient):
    from planohub.core.db import transaction

    uid = uuid.uuid4().hex[:8]
    async with transaction() as conn:
        user = await (
            await conn.execute(
                "INSERT INTO users (email, role) VALUES (%s, 'architect') RETURNING id",
                (f"pdf-{uid}@example.com",),
            )
        ).fetchone()
    headers = {"Authorization": f"Bearer {sign_auth_token(user_id=str(user['id']), role='architect')}"}

    # Generate PDF with regex-extractable lines
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 72), "1. Excavation in soil 250 cum\n2. Brick masonry 1200 sft")
    pdf_bytes = doc.tobytes()
    doc.close()

    res = await client.post(
        "/api/boq/parse",
        files={"boq": ("sample.pdf", pdf_bytes, "application/pdf")},
        headers=headers,
    )
    assert res.status_code == 200
    assert len(res.json()["items"]) == 2
    assert res.json()["items"][0]["qty"] == 250

    # Generate unstructured PDF that triggers Gemini fallback
    doc2 = fitz.open()
    p2 = doc2.new_page()
    p2.insert_text((72, 72), "Unstructured line requiring LLM extraction")
    pdf2 = doc2.tobytes()
    doc2.close()

    with patch(
        "planohub.modules.boq.parser.call_gemini_json",
        new=AsyncMock(
            return_value={
                "configured": True,
                "attempted": True,
                "data": {"mapping": {}, "items": [{"item": "TMT Steel", "qty": 5.5, "uom": "mt"}]},
            }
        ),
    ):
        res2 = await client.post(
            "/api/boq/parse",
            files={"boq": ("unstructured.pdf", pdf2, "application/pdf")},
            headers=headers,
        )
    assert res2.status_code == 200
    assert res2.json()["llmUsed"] is True
    assert res2.json()["items"][0]["item"] == "TMT Steel"
