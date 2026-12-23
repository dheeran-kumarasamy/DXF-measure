"""Google OAuth ID token verification and callback provisioning."""
from __future__ import annotations

import asyncio
import os
from typing import Any, Awaitable, Callable

from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token

from planohub.core.db import query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.security import sign_auth_token, verify_auth_token

VerifiedIdentity = dict[str, str]


def _verify_google_id_token_sync(token: str) -> VerifiedIdentity:
    client_id = (os.environ.get("GOOGLE_CLIENT_ID") or "").strip()
    if not client_id:
        raise PlatformError(503, "GOOGLE_CLIENT_ID is not configured on the server")

    trimmed = str(token or "").strip()
    if not trimmed:
        raise PlatformError(401, "Google ID token is required")

    try:
        claims = google_id_token.verify_oauth2_token(
            trimmed, google_requests.Request(), client_id
        )
    except Exception as exc:
        raise PlatformError(401, f"Invalid Google ID token: {exc}") from exc

    if not claims or not claims.get("sub") or not claims.get("email"):
        raise PlatformError(401, "Invalid Google ID token payload")

    if not claims.get("email_verified"):
        raise PlatformError(401, "Google account email is not verified")

    email = str(claims["email"]).lower().strip()
    display_name = str(claims.get("name") or email.split("@")[0] or "User").strip()
    return {
        "googleId": str(claims["sub"]),
        "email": email,
        "displayName": display_name,
    }


async def verify_google_id_token(token: str) -> VerifiedIdentity:
    client_id = (os.environ.get("GOOGLE_CLIENT_ID") or "").strip()
    if not client_id:
        raise PlatformError(503, "GOOGLE_CLIENT_ID is not configured on the server")
    return await asyncio.to_thread(_verify_google_id_token_sync, token)


async def _build_oauth_login_response(
    user: dict[str, Any],
    *,
    is_new_user: bool,
    needs_profile_setup: bool | None = None,
) -> dict[str, Any]:
    token = sign_auth_token(
        user_id=str(user["id"]),
        email=user["email"],
        role=user["role"],
        organization_id=str(user["organization_id"]) if user.get("organization_id") else None,
        org_role=user.get("org_role"),
        admin_role=user.get("admin_role"),
    )

    profile_complete = not is_new_user
    if user["role"] == "builder":
        bp = await query_one(
            "SELECT id FROM builder_profiles WHERE user_id = %s LIMIT 1",
            (user["id"],),
        )
        profile_complete = bp is not None

    resp: dict[str, Any] = {
        "token": token,
        "role": user["role"],
        "orgRole": user.get("org_role"),
        "adminRole": user.get("admin_role"),
        "profileComplete": profile_complete,
        "email": user["email"],
        "isNewUser": is_new_user,
    }
    if needs_profile_setup is not None:
        resp["needsProfileSetup"] = needs_profile_setup
    return resp


async def handle_google_oauth_callback(
    id_token_str: str,
    user_role: str,
    verifier: Callable[[str], Awaitable[VerifiedIdentity]] | None = None,
) -> dict[str, Any]:
    verify_fn = verifier or verify_google_id_token
    identity = await verify_fn(id_token_str)
    google_id = identity["googleId"]
    email = identity["email"]
    display_name = identity["displayName"]

    # 1. Existing user matched by verified google_id
    existing_by_gid = await query_one(
        """
        SELECT id, email, role, organization_id, org_role, admin_role,
               COALESCE(is_active, true) AS is_active
        FROM users
        WHERE google_id = %s
        """,
        (google_id,),
    )
    if existing_by_gid:
        if existing_by_gid["is_active"] is False:
            raise PlatformError(401, "User account is deactivated")
        async with transaction() as conn:
            await conn.execute(
                "UPDATE users SET last_login_at = now() WHERE id = %s",
                (existing_by_gid["id"],),
            )
        if str(existing_by_gid.get("role") or "").lower() == "builder":
            try:
                from planohub.modules.auth.service import link_open_builder_invites_for_user

                await link_open_builder_invites_for_user(
                    existing_by_gid["id"], existing_by_gid.get("email")
                )
            except Exception as exc:
                print(f"[OAuth] Non-fatal invite auto-link error: {exc}")
        return await _build_oauth_login_response(existing_by_gid, is_new_user=False)

    # 2. Existing user matched by verified email — bind google_id securely
    existing_by_email = await query_one(
        """
        SELECT id, email, role, google_id, organization_id, org_role, admin_role,
               COALESCE(is_active, true) AS is_active
        FROM users
        WHERE LOWER(TRIM(email)) = %s
        """,
        (email,),
    )
    if existing_by_email:
        if existing_by_email["is_active"] is False:
            raise PlatformError(401, "User account is deactivated")
        async with transaction() as conn:
            if not existing_by_email.get("google_id"):
                await conn.execute(
                    "UPDATE users SET google_id = %s, last_login_at = now() WHERE id = %s",
                    (google_id, existing_by_email["id"]),
                )
            else:
                await conn.execute(
                    "UPDATE users SET last_login_at = now() WHERE id = %s",
                    (existing_by_email["id"],),
                )
        if str(existing_by_email.get("role") or "").lower() == "builder":
            try:
                from planohub.modules.auth.service import link_open_builder_invites_for_user

                await link_open_builder_invites_for_user(
                    existing_by_email["id"], existing_by_email.get("email") or email
                )
            except Exception as exc:
                print(f"[OAuth] Non-fatal invite auto-link error: {exc}")
        return await _build_oauth_login_response(existing_by_email, is_new_user=False)

    # 3. New user — provision organization cleanly for architect/builder roles
    async with transaction() as conn:
        new_org_id: str | None = None
        if user_role in {"architect", "builder"}:
            fallback_org_name = (
                f"{display_name} Builder" if user_role == "builder" else display_name
            )
            org_row = await (
                await conn.execute(
                    "INSERT INTO organizations (name, type) VALUES (%s, %s) RETURNING id",
                    (fallback_org_name, user_role),
                )
            ).fetchone()
            new_org_id = str(org_row["id"]) if org_row else None

        inserted = await (
            await conn.execute(
                """
                INSERT INTO users (email, role, google_id, organization_id, org_role, password_hash)
                VALUES (%s, %s, %s, %s, %s, %s)
                RETURNING id, email, role, organization_id, org_role, admin_role
                """,
                (
                    email,
                    user_role,
                    google_id,
                    new_org_id,
                    "head" if user_role == "architect" else None,
                    None,
                ),
            )
        ).fetchone()

    assert inserted is not None
    return await _build_oauth_login_response(
        inserted,
        is_new_user=True,
        needs_profile_setup=(user_role == "builder"),
    )


def validate_bearer_jwt(token: str) -> dict[str, Any]:
    try:
        return verify_auth_token(token)
    except Exception as exc:
        raise PlatformError(401, "Invalid or expired token") from exc
