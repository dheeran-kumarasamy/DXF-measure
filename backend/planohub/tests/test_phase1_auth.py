"""Phase 1 tests: Auth, OTP, registration, login, invites, OAuth, and profiles."""
from __future__ import annotations

import uuid
from unittest.mock import AsyncMock, patch

import httpx
import pytest
import pytest_asyncio

from planohub.modules.auth import oauth as auth_oauth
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
async def test_google_oauth_rejects_unverified_payload_and_missing_client_id(
    client: httpx.AsyncClient, monkeypatch
):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    # Missing credential (only unverified profile payload) -> 400
    res = await client.post(
        "/auth/oauth/google-callback",
        json={"profile": {"id": "fake", "emails": [{"value": "x@y.com"}]}, "role": "architect"},
    )
    assert res.status_code == 400
    assert "credential token is required" in res.json()["error"].lower()

    # Valid-looking token when GOOGLE_CLIENT_ID is unset -> fail closed 503
    res2 = await client.post(
        "/auth/oauth/google-callback",
        json={"credential": "fake.jwt.token", "role": "architect"},
    )
    assert res2.status_code == 503
    assert "GOOGLE_CLIENT_ID" in res2.json()["error"]


@pytest.mark.asyncio
async def test_google_oauth_provisions_and_validates_token(
    client: httpx.AsyncClient, monkeypatch
):
    uid = uuid.uuid4().hex[:8]
    email = f"oauth-arch-{uid}@example.com"

    async def fake_verify(_tok: str):
        return {
            "googleId": f"gid-{uid}",
            "email": email,
            "displayName": "Studio OAuth",
        }

    monkeypatch.setattr(auth_oauth, "verify_google_id_token", fake_verify)
    res = await client.post(
        "/auth/oauth/google-callback",
        json={"credential": "signed.google.token", "role": "architect"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["isNewUser"] is True
    assert data["role"] == "architect"
    assert data["orgRole"] == "head"
    assert data["token"]

    val = await client.post(
        "/auth/oauth/validate-token",
        headers={"Authorization": f"Bearer {data['token']}"},
    )
    assert val.status_code == 200
    assert val.json()["valid"] is True
    assert val.json()["decoded"]["email"] == email


@pytest.mark.asyncio
async def test_otp_register_login_profile_and_invite_lifecycle(
    client: httpx.AsyncClient,
):
    from planohub.core.db import query_one

    uid = uuid.uuid4().hex[:8]
    arch_email = f"arch-{uid}@example.com"
    builder_email = f"builder-{uid}@example.com"
    member_email = f"member-{uid}@example.com"

    with patch("planohub.modules.auth.service.send_otp_email", new=AsyncMock()):
        otp_res = await client.post("/auth/otp/send", json={"email": arch_email})
        assert otp_res.status_code == 200
        assert otp_res.json()["sent"] is True

        # 60s cooldown rate limit -> 429
        rate_res = await client.post("/auth/otp/send", json={"email": arch_email})
        assert rate_res.status_code == 429

        otp_row = await query_one(
            "SELECT otp_code FROM email_otps WHERE email = %s ORDER BY created_at DESC LIMIT 1",
            (arch_email,),
        )
        assert otp_row is not None
        otp_code = otp_row["otp_code"]

        # Admin self-registration blocked -> 403
        admin_res = await client.post(
            "/auth/register",
            json={
                "email": f"adm-{uid}@example.com",
                "password": "Password@123",
                "role": "admin",
                "otp": otp_code,
            },
        )
        assert admin_res.status_code == 403

        # Wrong OTP decrements attempts -> 400
        bad_otp = await client.post(
            "/auth/register",
            json={
                "email": arch_email,
                "password": "Password@123",
                "role": "architect",
                "organizationName": f"Arch Org {uid}",
                "otp": "000000" if otp_code != "000000" else "111111",
            },
        )
        assert bad_otp.status_code == 400

        # Valid architect registration -> 201
        reg_res = await client.post(
            "/auth/register",
            json={
                "email": arch_email,
                "password": "Password@123",
                "role": "architect",
                "organizationName": f"Arch Org {uid}",
                "phoneNumber": "+919876543210",
                "otp": otp_code,
            },
        )
        assert reg_res.status_code == 201
        arch_data = reg_res.json()
        assert arch_data["role"] == "architect"
        assert arch_data["orgRole"] == "head"
        arch_headers = {"Authorization": f"Bearer {arch_data['token']}"}

    # Login + /auth/me + /auth/me/phone
    login_res = await client.post(
        "/auth/login", json={"email": arch_email, "password": "Password@123"}
    )
    assert login_res.status_code == 200
    assert login_res.json()["role"] == "architect"

    bad_login = await client.post(
        "/auth/login", json={"email": arch_email, "password": "wrong"}
    )
    assert bad_login.status_code == 401

    me_res = await client.get("/auth/me", headers=arch_headers)
    assert me_res.status_code == 200
    assert me_res.json()["email"] == arch_email
    assert me_res.json()["organizationName"] == f"Arch Org {uid}"

    phone_res = await client.patch(
        "/auth/me/phone", json={"phoneNumber": "+919876500000"}, headers=arch_headers
    )
    assert phone_res.status_code == 200
    assert phone_res.json()["phoneNumber"] == "+919876500000"

    # Architect head invites team member -> accept (with OTP) -> verify member cannot invite another architect
    captured_links: list[str] = []
    captured_otps: dict[str, str] = {}

    async def _fake_invite_email(**kwargs):
        captured_links.append(kwargs["invite_link"])
        return True

    async def _fake_otp_email(*, to: str, otp: str):
        captured_otps[to] = otp

    with patch("planohub.modules.auth.service.send_invite_email", side_effect=_fake_invite_email):
        inv_res = await client.post(
            "/auth/invite",
            json={"email": member_email, "role": "architect"},
            headers=arch_headers,
        )
        assert inv_res.status_code == 200
        inv_data = inv_res.json()
        assert inv_data["emailSent"] is True
        # Security: sender must NEVER receive the secret invite link
        assert "inviteLink" not in inv_data
        assert len(captured_links) == 1
        inv_token = captured_links[0].split("token=")[-1]

        # Token must be hashed at rest in user_invites
        from planohub.core.db import query_one
        from planohub.modules.auth.service import hash_invite_token

        stored = await query_one(
            "SELECT token FROM user_invites WHERE id = %s",
            (inv_data["inviteId"],),
        )
        assert stored is not None
        assert stored["token"] != inv_token
        assert stored["token"] == hash_invite_token(inv_token)

        # Resend rotates token hash and never exposes inviteLink
        resend_res = await client.post(
            f"/auth/invites/{inv_data['inviteId']}/resend",
            headers=arch_headers,
        )
        assert resend_res.status_code == 200
        assert "inviteLink" not in resend_res.json()
        assert resend_res.json()["emailSent"] is True
        assert len(captured_links) == 2
        rotated_token = captured_links[1].split("token=")[-1]
        assert rotated_token != inv_token
        old_info = await client.get(f"/auth/invite-info?token={inv_token}")
        assert old_info.json()["valid"] is False
        inv_token = rotated_token

        # Also create an invite to cancel
        inv2 = await client.post(
            "/auth/invite",
            json={"email": builder_email, "role": "architect"},
            headers=arch_headers,
        )
        assert inv2.status_code == 200
        assert "inviteLink" not in inv2.json()
        cancel_res = await client.delete(
            f"/auth/invites/{inv2.json()['inviteId']}", headers=arch_headers
        )
        assert cancel_res.status_code == 200
        assert cancel_res.json()["status"] == "canceled"

    list_res = await client.get("/auth/invites?status=open", headers=arch_headers)
    assert list_res.status_code == 200
    assert any(i["email"] == member_email for i in list_res.json())
    assert all("inviteLink" not in i for i in list_res.json())

    # Accepting a new-user invite without OTP MUST fail (400)
    no_otp_accept = await client.post(
        "/auth/accept-invite",
        json={"token": inv_token, "password": "MemberPass@123"},
    )
    assert no_otp_accept.status_code == 400

    with patch("planohub.modules.auth.service.send_otp_email", side_effect=_fake_otp_email):
        otp_res = await client.post("/auth/invite-otp/send", json={"token": inv_token})
        assert otp_res.status_code == 200
        assert member_email in captured_otps

        accept_res = await client.post(
            "/auth/accept-invite",
            json={
                "token": inv_token,
                "password": "MemberPass@123",
                "otp": captured_otps[member_email],
            },
        )
        assert accept_res.status_code == 200
        assert accept_res.json()["orgRole"] == "member"
        member_headers = {"Authorization": f"Bearer {accept_res.json()['token']}"}

    # Member cannot invite architect -> 403
    forbidden_inv = await client.post(
        "/auth/invite",
        json={"email": f"another-{uid}@example.com", "role": "architect"},
        headers=member_headers,
    )
    assert forbidden_inv.status_code == 403

    # Password reset without OTP MUST fail (400)
    unauth_reset = await client.post(
        "/auth/reset-password",
        json={"email": member_email, "newPassword": "NewMemberPass@123"},
    )
    assert unauth_reset.status_code == 400

    # Password reset with valid OTP succeeds
    captured_otps.clear()
    with patch("planohub.modules.auth.service.send_otp_email", side_effect=_fake_otp_email):
        reset_otp_res = await client.post(
            "/auth/password-reset/otp/send",
            json={"email": member_email},
        )
        assert reset_otp_res.status_code == 200
        assert member_email in captured_otps

        reset_res = await client.post(
            "/auth/reset-password",
            json={
                "email": member_email,
                "newPassword": "NewMemberPass@123",
                "otp": captured_otps[member_email],
            },
        )
        assert reset_res.status_code == 200

    relogin = await client.post(
        "/auth/login",
        json={"email": member_email, "password": "NewMemberPass@123"},
    )
    assert relogin.status_code == 200
