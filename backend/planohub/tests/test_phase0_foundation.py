"""Phase 0 tests: config, CORS, JWT fail-closed, migrations, email/SMS, and /health."""
from __future__ import annotations

import os
import time

import httpx
import jwt
import pytest

from planohub.core.config import (
    get_jwt_secret,
    get_migrations_dir,
    is_origin_allowed,
)
from planohub.core.security import (
    hash_password,
    sign_auth_token,
    verify_auth_token,
    verify_password,
)
from planohub.services.email import get_email_delivery_health
from planohub.services.sms import send_sms_notification
from platform_app import create_platform_app


def test_migrations_directory_excludes_cleanup_and_counts_39():
    mig_dir = get_migrations_dir()
    files = [p.name for p in mig_dir.iterdir() if p.is_file()]
    assert "cleanup_data.sql" not in files
    sql_files = [f for f in files if f.endswith(".sql")]
    assert len(sql_files) == 39


def test_jwt_fails_closed_in_production_when_secret_missing(monkeypatch):
    monkeypatch.setenv("NODE_ENV", "production")
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("JWT_SECRET", raising=False)
    with pytest.raises(RuntimeError, match="JWT_SECRET environment variable is required"):
        get_jwt_secret()

    monkeypatch.setenv("JWT_SECRET", "unit-test-secret-value-at-least-32-chars")
    token = sign_auth_token(
        user_id="user-123",
        role="architect",
        organization_id="org-1",
        org_role="head",
    )
    decoded = verify_auth_token(token)
    assert decoded["userId"] == "user-123"
    assert decoded["role"] == "architect"
    assert decoded["organizationId"] == "org-1"
    assert decoded["orgRole"] == "head"


def test_bcrypt_roundtrip_and_node_2a_compatibility():
    hashed = hash_password("Secret@123", rounds=4)
    assert verify_password("Secret@123", hashed)
    assert not verify_password("WrongPass", hashed)
    # bcryptjs $2a$ hash compatibility check
    node_hash = hashed.replace("$2b$", "$2a$", 1)
    assert verify_password("Secret@123", node_hash)


def test_cors_allowlist_parity(monkeypatch):
    monkeypatch.setenv("CORS_ALLOW_VERCEL_PREVIEWS", "false")
    assert is_origin_allowed("https://planohub.in")
    assert is_origin_allowed("https://www.planohub.in")
    assert is_origin_allowed("https://api.planohub.in")
    assert is_origin_allowed("http://localhost:5173")
    assert is_origin_allowed("http://127.0.0.1:4000")
    assert not is_origin_allowed("https://untrusted-origin.example.com")
    assert not is_origin_allowed("https://preview.vercel.app")

    monkeypatch.setenv("CORS_ALLOW_VERCEL_PREVIEWS", "true")
    assert is_origin_allowed("https://preview.vercel.app")


@pytest.mark.asyncio
async def test_health_and_email_health_and_cors_headers(monkeypatch):
    monkeypatch.setenv("NODE_ENV", "test")
    monkeypatch.setenv("ALLOW_START_WITHOUT_DB", "true")
    monkeypatch.setenv("DATABASE_URL", "postgresql://localhost:59999/nonexistent")

    app = create_platform_app()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        res = await client.get("/health", headers={"Origin": "https://planohub.in"})
        assert res.status_code == 200
        assert res.headers.get("access-control-allow-origin") == "https://planohub.in"
        body = res.json()
        assert body["status"] == "ok"
        assert isinstance(body["timestamp"], int)

        blocked = await client.get(
            "/health", headers={"Origin": "https://untrusted-origin.example.com"}
        )
        assert blocked.headers.get("access-control-allow-origin") is None

        email_res = await client.get("/health/email")
        assert email_res.status_code == 200
        assert email_res.json()["email"]["strategy"] in {"brevo_api", "smtp", "unconfigured"}


def test_email_health_strategy(monkeypatch):
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("BREVO_API_V3_KEY", raising=False)
    monkeypatch.delenv("SMTP_USER", raising=False)
    monkeypatch.delenv("SMTP_PASS", raising=False)
    monkeypatch.delenv("BREVO_SMTP_LOGIN", raising=False)
    monkeypatch.delenv("BREVO_SMTP_KEY", raising=False)

    assert get_email_delivery_health()["strategy"] == "unconfigured"
    monkeypatch.setenv("BREVO_API_KEY", "dummy-key")
    assert get_email_delivery_health()["strategy"] == "brevo_api"


@pytest.mark.asyncio
async def test_sms_missing_phone_or_webhook(monkeypatch):
    monkeypatch.delenv("SMS_WEBHOOK_URL", raising=False)
    assert (await send_sms_notification(to="", message="hi"))["reason"] == "missing_recipient_phone"
    assert (await send_sms_notification(to="+919999999999", message="hi"))[
        "reason"
    ] == "sms_webhook_not_configured"


@pytest.mark.asyncio
async def test_migrate_creates_and_verifies_schema(db_pool):
    from planohub.core.db import log_critical_schema_health, query_one

    missing = await log_critical_schema_health()
    assert missing == []
    row = await query_one("SELECT COUNT(*)::int AS cnt FROM schema_migrations")
    assert row is not None and row["cnt"] == 39


def test_database_url_preserves_sslmode_require_and_honors_overrides(monkeypatch):
    from planohub.core.db import normalize_database_url, resolve_connect_kwargs

    voroa_url = "postgresql://u:p@db-123.db.getvoroa.com:20817/dxf_measure?sslmode=require"

    monkeypatch.delenv("DATABASE_SSL", raising=False)
    normalized = normalize_database_url(voroa_url)
    assert "sslmode=require" in normalized
    assert "verify-full" not in normalized
    assert resolve_connect_kwargs(normalized) == {}

    monkeypatch.setenv("DATABASE_SSL", "require-no-verify")
    assert (
        normalize_database_url(
            "postgresql://u:p@db.example.com:5432/app?sslmode=verify-full"
        )
        == "postgresql://u:p@db.example.com:5432/app?sslmode=require"
    )
    assert resolve_connect_kwargs(normalized) == {"sslmode": "require"}

    monkeypatch.setenv("DATABASE_SSL", "disable")
    assert (
        normalize_database_url(voroa_url)
        == "postgresql://u:p@db-123.db.getvoroa.com:20817/dxf_measure?sslmode=disable"
    )
    assert resolve_connect_kwargs(normalized) == {"sslmode": "disable"}
