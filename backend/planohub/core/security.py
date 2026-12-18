"""JWT signing/verification, bcrypt hashing, and FastAPI auth/RBAC dependencies."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt
from fastapi import Depends, Request

from planohub.core.config import get_jwt_secret
from planohub.core.exceptions import PlatformError


def hash_password(plain_password: str, rounds: int = 10) -> str:
    salt = bcrypt.gensalt(rounds=rounds)
    return bcrypt.hashpw(plain_password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"), password_hash.encode("utf-8")
        )
    except Exception:
        return False


def sign_auth_token(
    *,
    user_id: str,
    role: str,
    email: str | None = None,
    organization_id: str | None = None,
    org_role: str | None = None,
    admin_role: str | None = None,
    expires_days: int = 7,
) -> str:
    now = datetime.now(timezone.utc)
    payload: dict[str, Any] = {
        "userId": str(user_id),
        "role": role,
        "organizationId": str(organization_id) if organization_id else None,
        "orgRole": org_role,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=expires_days)).timestamp()),
    }
    if email is not None:
        payload["email"] = email
    if admin_role is not None:
        payload["adminRole"] = admin_role

    return jwt.encode(payload, get_jwt_secret(), algorithm="HS256")


def verify_auth_token(token: str) -> dict[str, Any]:
    return jwt.decode(token, get_jwt_secret(), algorithms=["HS256"])


def extract_bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization") or ""
    if not header.startswith("Bearer "):
        return None
    token = header[len("Bearer ") :].strip()
    return token or None


def get_current_user(request: Request) -> dict[str, Any]:
    token = extract_bearer_token(request)
    if not token:
        raise PlatformError(401, "Missing or invalid Authorization header")
    try:
        return verify_auth_token(token)
    except Exception as exc:
        raise PlatformError(401, "Invalid token") from exc


def require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if str(user.get("role") or "").lower() != "admin":
        raise PlatformError(403, "Admin access required")
    return user


def require_super_admin(
    user: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    admin_role = str(user.get("adminRole") or "super_admin")
    if admin_role != "super_admin":
        raise PlatformError(403, "Super admin access required")
    return user
