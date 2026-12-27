"""
Google Sign-In verification and stateless HMAC session tokens.

Activation:
- When GOOGLE_CLIENT_ID is set (or AUTH_REQUIRED=true), protected API routes
  require a valid Bearer session token issued by POST /auth/google.
- When GOOGLE_CLIENT_ID is unset and AUTH_REQUIRED is false, auth is disabled
  for local unconfigured development and offline unit tests.

Optional access restriction:
- ALLOWED_EMAILS: comma-separated list of exact lowercase emails.
- ALLOWED_DOMAINS: comma-separated list of allowed Google Workspace / email domains.
If either list is non-empty, the verified Google email must match at least one.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any

from fastapi import Request

# Process-local fallback secret when AUTH_SECRET is not set in env.
_EPHEMERAL_SECRET = secrets.token_hex(32)


def get_google_client_id() -> str:
    return os.environ.get("GOOGLE_CLIENT_ID", "").strip()


def get_jwt_secret() -> str:
    return (os.environ.get("JWT_SECRET") or os.environ.get("AUTH_SECRET") or "").strip()


def is_auth_required_flag() -> bool:
    return os.environ.get("AUTH_REQUIRED", "").strip().lower() in ("1", "true", "yes")


def is_auth_enabled() -> bool:
    return bool(get_google_client_id()) or is_auth_required_flag()


def _session_secret() -> bytes:
    secret = os.environ.get("AUTH_SECRET", "").strip() or _EPHEMERAL_SECRET
    return secret.encode("utf-8")


def _session_ttl_sec() -> int:
    raw = os.environ.get("AUTH_SESSION_TTL_SEC", "43200").strip()
    try:
        ttl = int(raw)
        return max(300, ttl)
    except ValueError:
        return 43200


def _parse_csv_set(env_name: str) -> set[str]:
    raw = os.environ.get(env_name, "")
    return {item.strip().lower().lstrip("@") for item in raw.split(",") if item.strip()}


def is_email_allowed(email: str) -> bool:
    norm = (email or "").strip().lower()
    if not norm or "@" not in norm:
        return False
    allowed_emails = _parse_csv_set("ALLOWED_EMAILS")
    allowed_domains = _parse_csv_set("ALLOWED_DOMAINS")
    if not allowed_emails and not allowed_domains:
        return True
    if norm in allowed_emails:
        return True
    domain = norm.rsplit("@", 1)[-1]
    return domain in allowed_domains


def verify_google_id_token(credential: str) -> dict[str, Any]:
    """
    Verify a Google Identity Services ID token against GOOGLE_CLIENT_ID.
    Returns normalized user info dict; raises ValueError/PermissionError on failure.
    """
    client_id = get_google_client_id()
    if not client_id:
        raise RuntimeError("GOOGLE_CLIENT_ID is not configured on the server.")

    token = (credential or "").strip()
    if not token:
        raise ValueError("Missing Google credential token.")

    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token

    try:
        claims = id_token.verify_oauth2_token(
            token,
            google_requests.Request(),
            client_id,
        )
    except Exception as exc:
        raise ValueError(f"Invalid Google ID token: {exc}") from exc

    if not claims.get("email_verified"):
        raise PermissionError("Google account email is not verified.")

    email = str(claims.get("email") or "").strip().lower()
    if not is_email_allowed(email):
        raise PermissionError("This Google account is not authorized to access this application.")

    return {
        "sub": str(claims.get("sub") or ""),
        "email": email,
        "name": str(claims.get("name") or email),
        "picture": str(claims.get("picture") or ""),
    }


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    pad = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode((text + pad).encode("ascii"))


def create_session_token(user: dict[str, Any], now: int | None = None) -> tuple[str, int]:
    """Create a signed stateless session token; returns (token, expires_at_epoch)."""
    issued_at = int(time.time()) if now is None else int(now)
    expires_at = issued_at + _session_ttl_sec()
    payload = {
        "sub": user.get("sub", ""),
        "email": user.get("email", ""),
        "name": user.get("name", ""),
        "picture": user.get("picture", ""),
        "iat": issued_at,
        "exp": expires_at,
    }
    body = _b64url_encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8"))
    sig = _b64url_encode(hmac.new(_session_secret(), body.encode("ascii"), hashlib.sha256).digest())
    return f"{body}.{sig}", expires_at


def verify_session_token(token: str, now: int | None = None) -> dict[str, Any]:
    """Verify HMAC signature and expiration of a session token."""
    raw = (token or "").strip()
    if "." not in raw:
        raise ValueError("Malformed session token.")
    body, sig = raw.split(".", 1)
    expected_sig = _b64url_encode(
        hmac.new(_session_secret(), body.encode("ascii"), hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig, expected_sig):
        raise ValueError("Invalid session signature.")

    try:
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
    except Exception as exc:
        raise ValueError("Corrupt session payload.") from exc

    current = int(time.time()) if now is None else int(now)
    if int(payload.get("exp", 0) or 0) <= current:
        raise ValueError("Session has expired. Please sign in again.")

    email = str(payload.get("email") or "").strip().lower()
    if not is_email_allowed(email):
        raise PermissionError("Account is no longer authorized.")
    return payload


def verify_platform_jwt_token(
    token: str,
    *,
    require_architect: bool = True,
    now: int | None = None,
) -> dict[str, Any]:
    """Verify an HS256 PlanoHub Platform JWT issued by `/auth/login` or `/auth/oauth/google-callback`."""
    secret = get_jwt_secret()
    if not secret:
        raise ValueError("Platform JWT secret is not configured on the DXF engine.")

    parts = (token or "").strip().split(".")
    if len(parts) != 3:
        raise ValueError("Malformed JWT token.")

    header_b64, payload_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception as exc:
        raise ValueError("Corrupt JWT payload.") from exc

    if str(header.get("alg") or "") != "HS256":
        raise ValueError("Unsupported JWT signing algorithm.")

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = _b64url_encode(
        hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(sig_b64, expected_sig):
        raise ValueError("Invalid platform session signature.")

    current = int(time.time()) if now is None else int(now)
    exp = payload.get("exp")
    if exp is not None:
        try:
            if int(exp) <= current:
                raise ValueError("Session has expired. Please sign in again.")
        except (TypeError, ValueError) as exc:
            if "expired" in str(exc).lower():
                raise
            raise ValueError("Invalid token expiration.") from exc

    email = str(payload.get("email") or "").strip().lower()
    if email:
        if not is_email_allowed(email):
            raise PermissionError("Account is not authorized to access DXF takeoff.")
    elif _parse_csv_set("ALLOWED_EMAILS") or _parse_csv_set("ALLOWED_DOMAINS"):
        raise PermissionError("Account email claim is missing for allowlist verification.")

    role = str(payload.get("role") or "").strip().lower()
    if require_architect and role != "architect":
        raise PermissionError(
            "DXF takeoff is included for architects and available to builders as a paid add-on. Contact PlanOHub Admin to enable access."
        )

    return {
        "sub": str(payload.get("userId") or payload.get("sub") or ""),
        "email": email,
        "name": email or "Architect",
        "role": role,
        "organizationId": payload.get("organizationId"),
        "orgRole": payload.get("orgRole"),
        "picture": "",
    }


def extract_bearer_token(request: Request) -> str | None:
    auth_header = request.headers.get("authorization", "")
    if not auth_header:
        return None
    parts = auth_header.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    return parts[1].strip() or None
