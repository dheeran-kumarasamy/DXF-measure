import asyncio
import base64
import hashlib
import hmac
import json
import time
from types import SimpleNamespace

import pytest

import main
from auth import verify_platform_jwt_token


def _make_hs256_jwt(payload: dict, secret: str) -> str:
    def b64(obj: dict) -> str:
        raw = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")

    head = b64({"alg": "HS256", "typ": "JWT"})
    body = b64(payload)
    sig = base64.urlsafe_b64encode(
        hmac.new(secret.encode("utf-8"), f"{head}.{body}".encode("ascii"), hashlib.sha256).digest()
    ).rstrip(b"=").decode("ascii")
    return f"{head}.{body}.{sig}"


def _req(token: str):
    return SimpleNamespace(headers={"authorization": f"Bearer {token}"})


def test_verify_platform_jwt_strict_architect_message(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "test-secret-123")
    tok = _make_hs256_jwt(
        {"userId": "u-b1", "email": "builder@example.com", "role": "builder", "exp": int(time.time()) + 3600},
        "test-secret-123",
    )
    with pytest.raises(PermissionError, match="paid add-on"):
        verify_platform_jwt_token(tok, require_architect=True)


def test_require_authenticated_user_builder_entitlement(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "test-secret-123")
    monkeypatch.setenv("AUTH_REQUIRED", "true")
    monkeypatch.delenv("ALLOWED_EMAILS", raising=False)
    monkeypatch.delenv("ALLOWED_DOMAINS", raising=False)

    arch_tok = _make_hs256_jwt(
        {"userId": "u-a1", "email": "arch@example.com", "role": "architect", "exp": int(time.time()) + 3600},
        "test-secret-123",
    )
    builder_tok = _make_hs256_jwt(
        {"userId": "u-b1", "email": "builder@example.com", "role": "builder", "exp": int(time.time()) + 3600},
        "test-secret-123",
    )
    client_tok = _make_hs256_jwt(
        {"userId": "u-c1", "email": "client@example.com", "role": "client", "exp": int(time.time()) + 3600},
        "test-secret-123",
    )

    arch_user = asyncio.run(main.require_authenticated_user(_req(arch_tok)))
    assert arch_user["role"] == "architect"
    assert arch_user["dxfTakeoffEnabled"] is True

    async def _denied(_uid: str) -> bool:
        return False

    async def _allowed(_uid: str) -> bool:
        return True

    monkeypatch.setattr(main, "_builder_has_dxf_access", _denied)
    with pytest.raises(main.ApiException) as exc_info:
        asyncio.run(main.require_authenticated_user(_req(builder_tok)))
    assert exc_info.value.status_code == 403
    assert exc_info.value.code == "dxf_access_required"

    monkeypatch.setattr(main, "_builder_has_dxf_access", _allowed)
    b_user = asyncio.run(main.require_authenticated_user(_req(builder_tok)))
    assert b_user["role"] == "builder"
    assert b_user["dxfTakeoffEnabled"] is True

    with pytest.raises(main.ApiException) as client_exc:
        asyncio.run(main.require_authenticated_user(_req(client_tok)))
    assert client_exc.value.status_code == 403
