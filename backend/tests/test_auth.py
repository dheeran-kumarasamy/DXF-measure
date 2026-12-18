"""Focused tests for Google Sign-In auth, allowlists, session tokens, and CORS."""
import os
import sys
import time

from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import auth
import main


def _clear_auth_env(monkeypatch):
    for key in (
        "GOOGLE_CLIENT_ID",
        "AUTH_REQUIRED",
        "AUTH_SECRET",
        "JWT_SECRET",
        "ALLOWED_EMAILS",
        "ALLOWED_DOMAINS",
        "CORS_ORIGINS",
    ):
        monkeypatch.delenv(key, raising=False)


def test_auth_disabled_by_default_allows_requests(monkeypatch):
    _clear_auth_env(monkeypatch)
    client = TestClient(main.app)

    cfg = client.get("/auth/config")
    assert cfg.status_code == 200
    assert cfg.json() == {"auth_enabled": False, "google_client_id": None}

    prof = client.get("/profiles")
    assert prof.status_code == 200


def test_auth_enabled_blocks_unauthenticated_routes(monkeypatch):
    _clear_auth_env(monkeypatch)
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    client = TestClient(main.app)

    assert client.get("/health").status_code == 200
    cfg = client.get("/auth/config")
    assert cfg.status_code == 200
    assert cfg.json() == {
        "auth_enabled": True,
        "google_client_id": "test-client-id.apps.googleusercontent.com",
    }

    for method, path in (
        ("GET", "/auth/me"),
        ("GET", "/profiles"),
        ("POST", "/profiles"),
        ("POST", "/analyze"),
        ("POST", "/compare"),
    ):
        resp = client.request(method, path)
        assert resp.status_code == 401, f"{method} {path} returned {resp.status_code}"
        assert resp.json()["error"]["code"] == "unauthorized"


def test_auth_required_without_client_id_fails_closed(monkeypatch):
    _clear_auth_env(monkeypatch)
    monkeypatch.setenv("AUTH_REQUIRED", "true")
    client = TestClient(main.app)

    resp = client.get("/profiles")
    assert resp.status_code == 503
    assert resp.json()["error"]["code"] == "auth_not_configured"


def test_google_login_issues_session_and_authorizes_protected_routes(monkeypatch):
    _clear_auth_env(monkeypatch)
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client.apps.googleusercontent.com")
    monkeypatch.setenv("AUTH_SECRET", "unit-test-secret-key")

    from google.oauth2 import id_token

    def fake_verify(token, _request, audience):
        assert token == "fake-google-jwt"
        assert audience == "test-client.apps.googleusercontent.com"
        return {
            "sub": "12345",
            "email": "Engineer@Example.com",
            "email_verified": True,
            "name": "Test Engineer",
            "picture": "https://example.com/avatar.png",
        }

    monkeypatch.setattr(id_token, "verify_oauth2_token", fake_verify)

    client = TestClient(main.app)
    login = client.post("/auth/google", json={"credential": "fake-google-jwt"})
    assert login.status_code == 200, login.text
    body = login.json()
    assert body["user"]["email"] == "engineer@example.com"
    assert body["user"]["name"] == "Test Engineer"
    token = body["token"]

    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "engineer@example.com"

    prof = client.get("/profiles", headers=headers)
    assert prof.status_code == 200


def test_allowlist_emails_and_domains_enforced(monkeypatch):
    _clear_auth_env(monkeypatch)
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client.apps.googleusercontent.com")
    monkeypatch.setenv("AUTH_SECRET", "unit-test-secret-key")
    monkeypatch.setenv("ALLOWED_EMAILS", "alice@personal.org")
    monkeypatch.setenv("ALLOWED_DOMAINS", "acme.com")

    from google.oauth2 import id_token

    def fake_verify(token, _request, _audience):
        return {
            "sub": "1",
            "email": token,
            "email_verified": True,
            "name": token,
        }

    monkeypatch.setattr(id_token, "verify_oauth2_token", fake_verify)
    client = TestClient(main.app)

    assert client.post("/auth/google", json={"credential": "alice@personal.org"}).status_code == 200
    assert client.post("/auth/google", json={"credential": "bob@acme.com"}).status_code == 200

    denied = client.post("/auth/google", json={"credential": "stranger@gmail.com"})
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "email_not_allowed"


def test_unverified_google_email_rejected(monkeypatch):
    _clear_auth_env(monkeypatch)
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client.apps.googleusercontent.com")

    from google.oauth2 import id_token

    monkeypatch.setattr(
        id_token,
        "verify_oauth2_token",
        lambda *_args, **_kwargs: {
            "sub": "1",
            "email": "user@example.com",
            "email_verified": False,
        },
    )
    client = TestClient(main.app)
    resp = client.post("/auth/google", json={"credential": "unverified"})
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "email_not_allowed"


def test_tampered_and_expired_session_tokens_rejected(monkeypatch):
    _clear_auth_env(monkeypatch)
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client.apps.googleusercontent.com")
    monkeypatch.setenv("AUTH_SECRET", "unit-test-secret-key")

    token, _ = auth.create_session_token({"sub": "1", "email": "u@example.com"}, now=1000)
    assert auth.verify_session_token(token, now=1005)["email"] == "u@example.com"

    # Tampered signature
    bad_token = token[:-4] + "AAAA"
    client = TestClient(main.app)
    assert client.get("/profiles", headers={"Authorization": f"Bearer {bad_token}"}).status_code == 401

    # Expired token (TTL defaults to 43200; test expired past exp)
    expired_token, exp = auth.create_session_token({"sub": "1", "email": "u@example.com"}, now=1000)
    assert exp >= 1300
    assert client.get("/profiles", headers={"Authorization": f"Bearer {expired_token}"}).status_code == 401


def test_cors_origins_parsing(monkeypatch):
    _clear_auth_env(monkeypatch)
    assert main._cors_origins() == ["*"]
    monkeypatch.setenv("CORS_ORIGINS", " https://measure.example.com/ , https://app.vercel.app ")
    assert main._cors_origins() == ["https://measure.example.com", "https://app.vercel.app"]


def _sign_test_jwt(payload: dict, secret: str) -> str:
    import base64
    import hashlib
    import hmac
    import json

    def _b64(data: bytes) -> str:
        return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")

    h = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    p = _b64(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = _b64(hmac.new(secret.encode("utf-8"), f"{h}.{p}".encode("ascii"), hashlib.sha256).digest())
    return f"{h}.{p}.{sig}"


def test_platform_architect_jwt_authorizes_dxf_and_blocks_non_architect(monkeypatch):
    _clear_auth_env(monkeypatch)
    monkeypatch.setenv("AUTH_REQUIRED", "true")
    monkeypatch.setenv("JWT_SECRET", "shared-platform-jwt-secret-key-32-chars")

    client = TestClient(main.app)
    exp = int(time.time()) + 3600

    arch_jwt = _sign_test_jwt(
        {"userId": "u-arch-1", "email": "arch@planohub.in", "role": "architect", "exp": exp},
        "shared-platform-jwt-secret-key-32-chars",
    )
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {arch_jwt}"})
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "arch@planohub.in"
    assert me.json()["user"]["role"] == "architect"
    assert client.get("/profiles", headers={"Authorization": f"Bearer {arch_jwt}"}).status_code == 200

    builder_jwt = _sign_test_jwt(
        {"userId": "u-bldr-1", "email": "builder@planohub.in", "role": "builder", "exp": exp},
        "shared-platform-jwt-secret-key-32-chars",
    )
    denied = client.get("/profiles", headers={"Authorization": f"Bearer {builder_jwt}"})
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "email_not_allowed"

    expired_jwt = _sign_test_jwt(
        {"userId": "u-arch-1", "email": "arch@planohub.in", "role": "architect", "exp": int(time.time()) - 10},
        "shared-platform-jwt-secret-key-32-chars",
    )
    assert client.get("/profiles", headers={"Authorization": f"Bearer {expired_jwt}"}).status_code == 401


def test_unified_main_app_mounts_platform_routes():
    paths = {route.path for route in main.app.routes}
    for expected in (
        "/auth/login",
        "/auth/otp/send",
        "/auth/platform-me",
        "/auth/oauth/google-callback",
        "/projects",
        "/api/projects",
        "/api/boq/{project_id}/validate",
        "/api/builder/available-projects",
        "/health/email",
    ):
        assert expected in paths, f"Expected platform route {expected} to be mounted on main.app"


def test_otp_send_reports_503_database_unavailable_when_unconfigured(monkeypatch):
    for var in (
        "DATABASE_URL",
        "POSTGRES_URL",
        "POSTGRES_PRISMA_URL",
        "POSTGRES_URL_NON_POOLING",
    ):
        monkeypatch.delenv(var, raising=False)

    with TestClient(main.app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        body = health.json()
        assert body["platform_mounted"] is True
        assert body["db_configured"] is False
        assert body["db_ready"] is False

        otp = client.post("/auth/otp/send", json={"email": "arch@example.com"})
        assert otp.status_code == 503
        err_body = otp.json()
        assert err_body["code"] == "database_unavailable"
        assert isinstance(err_body["error"], str)
        assert "DATABASE_URL" in err_body["error"]
