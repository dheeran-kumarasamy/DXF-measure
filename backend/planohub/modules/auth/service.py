"""Authentication, registration OTP, invitations, and user profile domain logic."""
from __future__ import annotations

import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import psycopg

from planohub.core.config import get_frontend_base_url
from planohub.core.db import execute, query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.security import hash_password, sign_auth_token, verify_password
from planohub.modules.auth.schemas import RegisterRequest
from planohub.services.email import send_invite_email, send_otp_email

PHONE_REGEX = re.compile(r"^\+?[0-9]{8,15}$")


def hash_invite_token(raw_token: str) -> str:
    """Return SHA-256 hex digest of an invite bearer token for safe storage at rest."""
    return hashlib.sha256(str(raw_token or "").strip().encode("utf-8")).hexdigest()


def build_invite_link(token: str, referer: str | None = None) -> str:
    return f"{get_frontend_base_url(referer)}/accept-invite?token={token}"


def _normalize_org_role(role: str | None) -> str | None:
    raw = str(role or "").strip().lower()
    if raw in {"head", "member"}:
        return raw
    return None


async def _create_builder_organization(
    conn: Any,
    email: str,
    preferred_name: str | None = None,
    user_id: str | None = None,
) -> str:
    org_name = str(preferred_name or "").strip()

    if not org_name and user_id:
        profile = await (
            await conn.execute(
                "SELECT company_name FROM builder_profiles WHERE user_id = %s LIMIT 1",
                (user_id,),
            )
        ).fetchone()
        org_name = str((profile or {}).get("company_name") or "").strip()

    if not org_name:
        prefix = str(email or "").strip().lower().split("@")[0] or "builder"
        cleaned = re.sub(r"[^a-z0-9]+", " ", prefix).strip() or "Builder"
        org_name = f"{cleaned} Builder"

    row = await (
        await conn.execute(
            "INSERT INTO organizations (name, type) VALUES (%s, 'builder') RETURNING id",
            (org_name,),
        )
    ).fetchone()
    return str(row["id"])


async def _send_otp_for_purpose(email: str, purpose: str) -> dict[str, bool]:
    normalized = str(email or "").strip().lower()
    if not normalized:
        raise PlatformError(400, "Email is required")

    recent = await query_one(
        """
        SELECT created_at FROM email_otps
        WHERE email = %s AND purpose = %s AND used_at IS NULL AND expires_at > NOW()
        ORDER BY created_at DESC LIMIT 1
        """,
        (normalized, purpose),
    )
    if recent and recent.get("created_at"):
        created_at = recent["created_at"]
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        seconds_ago = (datetime.now(timezone.utc) - created_at).total_seconds()
        if seconds_ago < 60:
            raise PlatformError(429, "Please wait before requesting another code")

    await execute(
        """
        UPDATE email_otps SET used_at = NOW()
        WHERE email = %s AND purpose = %s AND used_at IS NULL
        """,
        (normalized, purpose),
    )

    otp = str(100000 + secrets.randbelow(900000))
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)

    row = await query_one(
        """
        INSERT INTO email_otps (email, otp_code, purpose, expires_at)
        VALUES (%s, %s, %s, %s)
        RETURNING id
        """,
        (normalized, otp, purpose, expires_at),
    )
    otp_id = row["id"] if row else None

    try:
        await send_otp_email(to=normalized, otp=otp)
    except Exception as exc:
        if otp_id is not None:
            await execute("DELETE FROM email_otps WHERE id = %s", (otp_id,))
        msg = str(exc) or "Failed to send verification code"
        detail = msg if msg.startswith("Email delivery failed") else f"Email delivery failed: {msg}"
        raise PlatformError(503, detail) from exc

    return {"sent": True}


async def _validate_otp_for_purpose(
    email: str,
    otp: str,
    purpose: str,
    *,
    conn: Any = None,
) -> None:
    cleaned_otp = str(otp or "").strip()
    if not cleaned_otp:
        raise PlatformError(400, "Email verification code (OTP) is required.")

    sql_select = """
        SELECT id, otp_code, attempts FROM email_otps
        WHERE email = %s AND purpose = %s AND used_at IS NULL AND expires_at > NOW()
        ORDER BY created_at DESC LIMIT 1
    """
    if conn is not None:
        record = await (await conn.execute(sql_select, (email, purpose))).fetchone()
    else:
        record = await query_one(sql_select, (email, purpose))

    if not record:
        raise PlatformError(400, "OTP expired or not found. Please request a new code.")

    attempts = int(record["attempts"] or 0)
    if attempts >= 5:
        raise PlatformError(400, "Too many incorrect attempts. Please request a new code.")

    if not secrets.compare_digest(str(record["otp_code"]), cleaned_otp):
        sql_inc = "UPDATE email_otps SET attempts = attempts + 1 WHERE id = %s"
        if conn is not None:
            await conn.execute(sql_inc, (record["id"],))
        else:
            await execute(sql_inc, (record["id"],))
        remaining = 4 - attempts
        suffix = "" if remaining == 1 else "s"
        raise PlatformError(
            400, f"Incorrect verification code. {remaining} attempt{suffix} remaining."
        )

    sql_use = "UPDATE email_otps SET used_at = NOW() WHERE id = %s"
    if conn is not None:
        await conn.execute(sql_use, (record["id"],))
    else:
        await execute(sql_use, (record["id"],))


async def send_registration_otp(email: str) -> dict[str, bool]:
    return await _send_otp_for_purpose(email, "registration")


async def _validate_registration_otp(email: str, otp: str) -> None:
    await _validate_otp_for_purpose(email, otp, "registration")


async def send_password_reset_otp(email: str) -> dict[str, bool]:
    normalized = str(email or "").strip().lower()
    if not normalized:
        raise PlatformError(400, "Email is required")

    # Avoid account enumeration: return success even if email is not registered.
    user = await query_one(
        "SELECT id FROM users WHERE LOWER(TRIM(email)) = %s LIMIT 1",
        (normalized,),
    )
    if not user:
        return {"sent": True}

    return await _send_otp_for_purpose(normalized, "password_reset")


async def send_invite_otp(token: str) -> dict[str, bool]:
    cleaned_token = str(token or "").strip()
    if not cleaned_token:
        raise PlatformError(400, "Invitation token is required")

    token_digest = hash_invite_token(cleaned_token)
    try:
        invite = await query_one(
            """
            SELECT id, email, expires_at, accepted_at, cancelled_at
            FROM user_invites
            WHERE token = %s
            LIMIT 1
            """,
            (token_digest,),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        invite = await query_one(
            """
            SELECT id, email, expires_at, accepted_at, NULL::timestamp AS cancelled_at
            FROM user_invites
            WHERE token = %s
            LIMIT 1
            """,
            (token_digest,),
        )

    if not invite or invite.get("cancelled_at") is not None:
        raise PlatformError(400, "Invalid or canceled invitation link.")
    if invite.get("accepted_at") is not None:
        raise PlatformError(400, "This invitation has already been accepted.")

    expires_at = invite.get("expires_at")
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at and expires_at <= datetime.now(timezone.utc):
        raise PlatformError(400, "This invitation has expired. Please ask the sender to resend it.")

    normalized_email = str(invite.get("email") or "").strip().lower()
    existing = await query_one(
        "SELECT id FROM users WHERE LOWER(TRIM(email)) = %s LIMIT 1",
        (normalized_email,),
    )
    if existing:
        raise PlatformError(
            400,
            "An account already exists for this email. Please sign in with your existing password or Google.",
        )

    return await _send_otp_for_purpose(normalized_email, "invite_accept")


async def register_user(payload: RegisterRequest) -> dict[str, Any]:
    email = str(payload.email or "").strip().lower()
    password = str(payload.password or "")
    requested_role = str(payload.role or "").strip().lower()
    organization_name = str(payload.organizationName or "").strip()
    phone_number = str(payload.phoneNumber or "").strip() or None
    dealer_data = payload.dealerData
    builder_data = payload.builderData
    has_dealer_profile = bool(dealer_data and str(dealer_data.shopName or "").strip())

    role = requested_role
    if requested_role == "builder" and has_dealer_profile:
        role = "dealer"
    if requested_role == "builder" and organization_name:
        role = "architect"

    if not email or not password or not role:
        raise PlatformError(400, "email, password and role are required")

    if requested_role == "admin" or role == "admin":
        raise PlatformError(
            403,
            "Admin self-registration is disabled. Admin accounts must be provisioned by CLI or seed script",
        )

    if len(password) < 6:
        raise PlatformError(400, "Password must be at least 6 characters")

    if not payload.otp:
        raise PlatformError(
            400, "Verification code is required. Please request a code and try again."
        )
    await _validate_registration_otp(email, payload.otp)

    if role == "builder" and not str((builder_data.companyName if builder_data else None) or "").strip():
        raise PlatformError(400, "companyName is required for builder registration")

    if role == "architect" and not organization_name:
        raise PlatformError(400, "organizationName is required for architect registration")

    if role == "architect" and phone_number and not PHONE_REGEX.match(phone_number):
        raise PlatformError(400, "phoneNumber must be 8-15 digits and may start with +")

    if role == "dealer" and (not dealer_data or not str(dealer_data.shopName or "").strip()):
        raise PlatformError(400, "shopName is required for dealer registration")

    dealer_category_ids: list[str] = []
    if dealer_data:
        seen_cats: set[str] = set()
        raw_cats = [*dealer_data.productCategoryIds, dealer_data.productCategoryId]
        for cid in raw_cats:
            val = str(cid or "").strip()
            if val and val not in seen_cats:
                seen_cats.add(val)
                dealer_category_ids.append(val)

    if role == "dealer" and not dealer_category_ids:
        raise PlatformError(
            400, "At least one product category is required for dealer registration"
        )

    if role not in {"architect", "builder", "dealer"}:
        raise PlatformError(
            400, "Invalid role. Supported roles are: architect, builder, dealer"
        )

    existing = await query_one(
        "SELECT id, role FROM users WHERE LOWER(TRIM(email)) = %s LIMIT 1",
        (email,),
    )
    password_hash = hash_password(password)

    async with transaction() as conn:
        organization_id: str | None = None
        org_role: str | None = None
        user_row: dict[str, Any] | None = None

        if role == "architect":
            org_res = await (
                await conn.execute(
                    "INSERT INTO organizations (name, type) VALUES (%s, 'architect') RETURNING id",
                    (organization_name,),
                )
            ).fetchone()
            organization_id = str(org_res["id"])
            org_role = "head"

            if existing:
                if str(existing.get("role") or "").lower() != "builder":
                    raise PlatformError(409, "User already exists with this email")
                user_row = await (
                    await conn.execute(
                        """
                        UPDATE users
                        SET password_hash = %s, role = 'architect', organization_id = %s,
                            org_role = %s, phone_number = %s
                        WHERE id = %s
                        RETURNING id, role, organization_id, org_role
                        """,
                        (password_hash, organization_id, org_role, phone_number, existing["id"]),
                    )
                ).fetchone()
            else:
                user_row = await (
                    await conn.execute(
                        """
                        INSERT INTO users (email, password_hash, role, organization_id, org_role, phone_number)
                        VALUES (%s, %s, 'architect', %s, %s, %s)
                        RETURNING id, role, organization_id, org_role
                        """,
                        (email, password_hash, organization_id, org_role, phone_number),
                    )
                ).fetchone()

        elif role == "builder":
            if existing:
                raise PlatformError(409, "User already exists with this email")

            company_name = str((builder_data.companyName if builder_data else None) or "").strip() or None
            organization_id = await _create_builder_organization(conn, email, company_name)
            user_row = await (
                await conn.execute(
                    """
                    INSERT INTO users (email, password_hash, role, organization_id)
                    VALUES (%s, %s, 'builder', %s)
                    RETURNING id, role, organization_id, org_role
                    """,
                    (email, password_hash, organization_id),
                )
            ).fetchone()

            await conn.execute(
                """
                INSERT INTO builder_profiles
                    (user_id, company_name, contact_phone, service_locations, specialties)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (user_id) DO NOTHING
                """,
                (
                    user_row["id"],
                    company_name,
                    str((builder_data.contactPhone if builder_data else None) or "").strip() or None,
                    str((builder_data.serviceLocations if builder_data else None) or "").strip() or None,
                    str((builder_data.specialties if builder_data else None) or "").strip() or None,
                ),
            )

        elif role == "dealer":
            if existing:
                raise PlatformError(409, "User already exists with this email")

            primary_cat = dealer_category_ids[0]
            cat_rows = await (
                await conn.execute(
                    "SELECT id FROM material_categories WHERE id = ANY(%s::uuid[])",
                    (dealer_category_ids,),
                )
            ).fetchall()
            if len(cat_rows) != len(dealer_category_ids):
                raise PlatformError(
                    400, "One or more productCategoryIds are invalid for dealer registration"
                )

            user_row = await (
                await conn.execute(
                    """
                    INSERT INTO users (email, password_hash, role)
                    VALUES (%s, %s, 'dealer')
                    RETURNING id, role
                    """,
                    (email, password_hash),
                )
            ).fetchone()

            assert dealer_data is not None
            await conn.execute(
                """
                INSERT INTO dealers (user_id, shop_name, email, location, contact_number, city, state, product_category_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    user_row["id"],
                    dealer_data.shopName,
                    email,
                    dealer_data.location or None,
                    dealer_data.contactNumber or None,
                    dealer_data.city or None,
                    dealer_data.state or None,
                    primary_cat,
                ),
            )

            await conn.execute(
                """
                INSERT INTO dealer_product_categories (dealer_id, category_id)
                SELECT d.id, cat_id
                FROM dealers d
                CROSS JOIN UNNEST(%s::uuid[]) AS cat_id
                WHERE d.user_id = %s
                ON CONFLICT (dealer_id, category_id) DO NOTHING
                """,
                (dealer_category_ids, user_row["id"]),
            )

    assert user_row is not None
    token = sign_auth_token(
        user_id=str(user_row["id"]),
        role=user_row["role"],
        organization_id=str(user_row["organization_id"]) if user_row.get("organization_id") else None,
        org_role=user_row.get("org_role"),
    )
    return {
        "token": token,
        "role": user_row["role"],
        "organizationId": str(user_row["organization_id"]) if user_row.get("organization_id") else None,
        "orgRole": user_row.get("org_role"),
    }


async def _is_builder_profile_complete(user_id: Any) -> bool:
    try:
        bp = await query_one(
            """
            SELECT company_name, contact_phone, service_locations, specialties
            FROM builder_profiles WHERE user_id = %s LIMIT 1
            """,
            (user_id,),
        )
        return bool(
            bp
            and str(bp.get("company_name") or "").strip()
            and str(bp.get("contact_phone") or "").strip()
            and str(bp.get("service_locations") or "").strip()
            and str(bp.get("specialties") or "").strip()
        )
    except Exception:
        return False


async def link_open_builder_invites_for_user(user_id: Any, email: str | None) -> int:
    """Auto-accept valid open builder invites matching an already-registered builder email."""
    normalized_email = str(email or "").strip().lower()
    if not user_id or not normalized_email:
        return 0

    try:
        rows = await query_all(
            """
            UPDATE user_invites
            SET accepted_at = NOW(), user_id = %s
            WHERE role = 'builder'
              AND accepted_at IS NULL
              AND cancelled_at IS NULL
              AND expires_at > NOW()
              AND LOWER(TRIM(email)) = %s
            RETURNING id
            """,
            (user_id, normalized_email),
        )
        return len(rows)
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        rows = await query_all(
            """
            UPDATE user_invites
            SET accepted_at = NOW(), user_id = %s
            WHERE role = 'builder'
              AND accepted_at IS NULL
              AND expires_at > NOW()
              AND LOWER(TRIM(email)) = %s
            RETURNING id
            """,
            (user_id, normalized_email),
        )
        return len(rows)


async def login_user(email: str, password: str) -> dict[str, Any]:
    normalized = str(email or "").strip().lower()
    if not normalized or not password:
        raise PlatformError(400, "Email and password are required")

    try:
        try:
            user = await query_one(
                """
                SELECT u.id, u.password_hash, u.role, u.organization_id, u.org_role, u.admin_role,
                       COALESCE(u.dxf_takeoff_enabled, false) AS dxf_takeoff_enabled
                FROM users u
                WHERE LOWER(TRIM(u.email)) = %s
                """,
                (normalized,),
            )
        except psycopg.Error as err:
            if err.sqlstate != "42703":
                raise
            user = await query_one(
                """
                SELECT u.id, u.password_hash, u.role, u.organization_id, u.org_role
                FROM users u
                WHERE LOWER(TRIM(u.email)) = %s
                """,
                (normalized,),
            )
    except PlatformError:
        raise
    except Exception as exc:
        print(f"[Auth Service] Database error during login: {exc}")
        raise PlatformError(503, "Authentication service unavailable") from exc

    if not user:
        raise PlatformError(401, "Invalid credentials")
    if not user.get("password_hash"):
        raise PlatformError(401, "User not activated")
    if not verify_password(password, user["password_hash"]):
        raise PlatformError(401, "Invalid credentials")

    try:
        await execute("UPDATE users SET last_login_at = now() WHERE id = %s", (user["id"],))
    except Exception:
        pass

    admin_role = (
        (user.get("admin_role") or "super_admin") if user["role"] == "admin" else None
    )
    token = sign_auth_token(
        user_id=str(user["id"]),
        role=user["role"],
        organization_id=str(user["organization_id"]) if user.get("organization_id") else None,
        org_role=user.get("org_role"),
        admin_role=admin_role,
    )

    profile_complete: bool | None = None
    if user["role"] == "builder":
        try:
            await link_open_builder_invites_for_user(user["id"], normalized)
        except Exception as exc:
            print(f"[Auth Service] Non-fatal invite auto-link error during login: {exc}")
        profile_complete = await _is_builder_profile_complete(user["id"])

    resp: dict[str, Any] = {
        "token": token,
        "email": normalized,
        "role": user["role"],
        "organizationId": str(user["organization_id"]) if user.get("organization_id") else None,
        "orgRole": user.get("org_role"),
        "dxfTakeoffEnabled": (
            True
            if str(user["role"]).lower() in ("architect", "admin")
            else bool(user.get("dxf_takeoff_enabled"))
        ),
    }
    if admin_role is not None:
        resp["adminRole"] = admin_role
    if profile_complete is not None:
        resp["profileComplete"] = profile_complete
    return resp


async def reset_password(email: str, new_password: str, otp: str | None = None) -> dict[str, bool]:
    normalized = str(email or "").strip().lower()
    password = str(new_password or "")
    cleaned_otp = str(otp or "").strip()
    if not normalized or not password:
        raise PlatformError(400, "Email and new password are required")
    if not cleaned_otp:
        raise PlatformError(400, "Verification code (OTP) is required to reset password")
    if len(password) < 8:
        raise PlatformError(400, "Password must be at least 8 characters")

    await _validate_otp_for_purpose(normalized, cleaned_otp, "password_reset")

    user = await query_one(
        "SELECT id FROM users WHERE LOWER(TRIM(email)) = %s LIMIT 1",
        (normalized,),
    )
    if not user:
        raise PlatformError(404, "User not found")

    pw_hash = hash_password(password)
    await execute("UPDATE users SET password_hash = %s WHERE id = %s", (pw_hash, user["id"]))
    return {"ok": True}


async def get_invite_info(token: str) -> dict[str, Any]:
    cleaned_token = str(token or "").strip()
    if not cleaned_token:
        return {
            "valid": False,
            "status": "not_found",
            "error": "Invitation token is missing.",
        }

    token_digest = hash_invite_token(cleaned_token)
    try:
        invite = await query_one(
            """
            SELECT ui.id, ui.email, ui.role, ui.project_id, ui.boq_version_number,
                   ui.expires_at, ui.accepted_at, ui.cancelled_at,
                   p.name AS project_name, p.block_name AS project_block_name
            FROM user_invites ui
            LEFT JOIN projects p ON p.id = ui.project_id
            WHERE ui.token = %s
            LIMIT 1
            """,
            (token_digest,),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        invite = await query_one(
            """
            SELECT ui.id, ui.email, ui.role, ui.project_id,
                   NULL::int AS boq_version_number,
                   ui.expires_at, ui.accepted_at,
                   NULL::timestamp AS cancelled_at,
                   p.name AS project_name, p.block_name AS project_block_name
            FROM user_invites ui
            LEFT JOIN projects p ON p.id = ui.project_id
            WHERE ui.token = %s
            LIMIT 1
            """,
            (token_digest,),
        )

    if not invite:
        return {
            "valid": False,
            "status": "not_found",
            "error": "Invalid invitation link.",
        }

    if invite.get("cancelled_at") is not None:
        return {
            "valid": False,
            "status": "canceled",
            "error": "This invitation has been canceled by the architect.",
        }

    expires_at = invite.get("expires_at")
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    is_expired = bool(expires_at and expires_at <= datetime.now(timezone.utc))

    normalized_email = str(invite.get("email") or "").strip().lower()
    invite_role = str(invite.get("role") or "").strip().lower()
    existing = await query_one(
        """
        SELECT id, role, (password_hash IS NOT NULL AND password_hash <> '') AS has_password
        FROM users
        WHERE LOWER(TRIM(email)) = %s
        LIMIT 1
        """,
        (normalized_email,),
    )

    already_accepted = invite.get("accepted_at") is not None
    if already_accepted and not existing:
        return {
            "valid": False,
            "status": "accepted",
            "error": "This invitation has already been used.",
        }

    if not already_accepted and is_expired:
        return {
            "valid": False,
            "status": "expired",
            "error": "This invitation has expired. Please ask the architect to send a new invite.",
        }

    return {
        "valid": True,
        "status": "accepted" if already_accepted else "open",
        "alreadyAccepted": already_accepted,
        "email": invite["email"],
        "role": invite_role,
        "existingUser": bool(existing),
        "hasPassword": bool(existing.get("has_password")) if existing else False,
        "projectId": str(invite["project_id"]) if invite.get("project_id") else None,
        "projectName": invite.get("project_name"),
        "projectBlockName": invite.get("project_block_name"),
        "boqVersionNumber": invite.get("boq_version_number"),
    }


async def accept_invite(token: str, password: str, otp: str | None = None) -> dict[str, Any]:
    cleaned_token = str(token or "").strip()
    if not cleaned_token or not password:
        raise PlatformError(400, "token and password are required")

    token_digest = hash_invite_token(cleaned_token)
    existing_user_accepted = False
    invite_project_id: str | None = None
    invite_boq_version: int | None = None
    resolved_email = ""
    admin_role: str | None = None

    async with transaction() as conn:
        try:
            invite = await (
                await conn.execute(
                    """
                    SELECT * FROM user_invites
                    WHERE token = %s AND cancelled_at IS NULL
                    LIMIT 1
                    """,
                    (token_digest,),
                )
            ).fetchone()
        except psycopg.Error as err:
            if err.sqlstate != "42703":
                raise
            invite = await (
                await conn.execute(
                    "SELECT * FROM user_invites WHERE token = %s LIMIT 1",
                    (token_digest,),
                )
            ).fetchone()

        if not invite:
            raise PlatformError(400, "Invalid or expired invite")

        expires_at = invite.get("expires_at")
        if expires_at is not None and expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        is_expired = bool(expires_at and expires_at <= datetime.now(timezone.utc))
        already_accepted = invite.get("accepted_at") is not None

        resolved_email = str(invite.get("email") or "").strip().lower()
        invite_org_role = _normalize_org_role(invite.get("org_role"))
        invite_role = str(invite.get("role") or "").strip().lower()
        invite_project_id = str(invite["project_id"]) if invite.get("project_id") else None
        raw_boq_ver = invite.get("boq_version_number")
        invite_boq_version = int(raw_boq_ver) if raw_boq_ver not in (None, "") else None

        try:
            existing = await (
                await conn.execute(
                    """
                    SELECT id, email, password_hash, role, organization_id, org_role, admin_role
                    FROM users
                    WHERE LOWER(TRIM(email)) = %s
                    LIMIT 1
                    """,
                    (resolved_email,),
                )
            ).fetchone()
        except psycopg.Error as err:
            if err.sqlstate != "42703":
                raise
            existing = await (
                await conn.execute(
                    """
                    SELECT id, email, password_hash, role, organization_id, org_role
                    FROM users
                    WHERE LOWER(TRIM(email)) = %s
                    LIMIT 1
                    """,
                    (resolved_email,),
                )
            ).fetchone()

        if not already_accepted and is_expired:
            raise PlatformError(400, "Invalid or expired invite")

        if already_accepted and not existing:
            raise PlatformError(400, "Invalid or expired invite")

        if existing:
            existing_user_accepted = True
            existing_pw_hash = existing.get("password_hash")
            if not existing_pw_hash:
                raise PlatformError(
                    400,
                    "An account already exists for this email using Google Sign-In. Please continue with Google to access this project.",
                )
            if not verify_password(password, existing_pw_hash):
                raise PlatformError(
                    401,
                    "Incorrect password for your existing account.",
                )

            user_id = existing["id"]
            existing_role = str(existing.get("role") or "").strip().lower()
            next_org_id = existing.get("organization_id")
            if not next_org_id:
                if existing_role == "builder" or invite_role == "builder":
                    next_org_id = await _create_builder_organization(
                        conn, invite["email"], None, str(user_id)
                    )
                else:
                    next_org_id = invite.get("organization_id")

            next_role = existing.get("role") or invite.get("role")
            next_org_role = existing.get("org_role")
            if str(next_role or "").lower() == "architect" and not next_org_role and invite_role == "architect":
                next_org_role = invite_org_role or "member"

            user_row = await (
                await conn.execute(
                    """
                    UPDATE users
                    SET organization_id = COALESCE(%s, organization_id),
                        org_role = %s
                    WHERE id = %s
                    RETURNING id, email, role, organization_id, org_role
                    """,
                    (next_org_id, next_org_role, user_id),
                )
            ).fetchone()
            admin_role = (
                (existing.get("admin_role") or "super_admin")
                if user_row["role"] == "admin"
                else None
            )
            try:
                await conn.execute("UPDATE users SET last_login_at = now() WHERE id = %s", (user_id,))
            except Exception:
                pass
        else:
            if already_accepted:
                raise PlatformError(400, "This invitation has already been used.")
            if len(password) < 8:
                raise PlatformError(400, "Password must be at least 8 characters.")
            await _validate_otp_for_purpose(
                resolved_email, otp or "", "invite_accept", conn=conn
            )
            pw_hash = hash_password(password)
            org_id = (
                await _create_builder_organization(conn, invite["email"])
                if invite_role == "builder"
                else invite.get("organization_id")
            )
            user_row = await (
                await conn.execute(
                    """
                    INSERT INTO users (email, password_hash, role, organization_id, org_role)
                    VALUES (%s, %s, %s, %s, %s)
                    RETURNING id, email, role, organization_id, org_role
                    """,
                    (
                        invite["email"],
                        pw_hash,
                        invite["role"],
                        org_id,
                        (invite_org_role or "member") if invite_role == "architect" else None,
                    ),
                )
            ).fetchone()
            user_id = user_row["id"]

        if not already_accepted:
            await conn.execute(
                "UPDATE user_invites SET accepted_at = NOW(), user_id = %s WHERE id = %s",
                (user_id, invite["id"]),
            )

        if user_row["role"] == "builder":
            try:
                await conn.execute(
                    "INSERT INTO builder_profiles (user_id) VALUES (%s) ON CONFLICT (user_id) DO NOTHING",
                    (user_id,),
                )
            except Exception:
                pass

    profile_complete = False
    if user_row["role"] == "builder":
        if existing_user_accepted:
            try:
                await link_open_builder_invites_for_user(user_row["id"], resolved_email)
            except Exception as exc:
                print(f"[Auth Service] Non-fatal invite auto-link error on accept: {exc}")
            profile_complete = await _is_builder_profile_complete(user_row["id"])

    jwt_token = sign_auth_token(
        user_id=str(user_row["id"]),
        role=user_row["role"],
        organization_id=str(user_row["organization_id"]) if user_row.get("organization_id") else None,
        org_role=user_row.get("org_role"),
        admin_role=admin_role,
    )
    resp: dict[str, Any] = {
        "token": jwt_token,
        "email": user_row.get("email") or resolved_email,
        "role": user_row["role"],
        "organizationId": str(user_row["organization_id"]) if user_row.get("organization_id") else None,
        "orgRole": user_row.get("org_role"),
        "profileComplete": profile_complete,
        "existingUser": existing_user_accepted,
        "projectId": invite_project_id,
        "boqVersionNumber": invite_boq_version,
    }
    if admin_role is not None:
        resp["adminRole"] = admin_role
    return resp


async def create_invite(
    *,
    email: str,
    role: str,
    organization_id: str,
    project_id: str | None = None,
    org_role: str | None = None,
    referer: str | None = None,
    invited_by_email: str | None = None,
    boq_version_number: int | None = None,
) -> dict[str, Any]:
    raw_token = secrets.token_hex(32)
    token_digest = hash_invite_token(raw_token)
    expires_at = datetime.now(timezone.utc) + timedelta(days=7)
    normalized_email = str(email or "").strip().lower()

    existing_builder_id: Any = None
    if role == "builder" and normalized_email:
        try:
            existing_user = await query_one(
                """
                SELECT id, role, organization_id
                FROM users
                WHERE LOWER(TRIM(email)) = %s
                  AND COALESCE(is_active, true) = true
                LIMIT 1
                """,
                (normalized_email,),
            )
        except psycopg.Error as err:
            if err.sqlstate != "42703":
                raise
            existing_user = await query_one(
                """
                SELECT id, role, organization_id
                FROM users
                WHERE LOWER(TRIM(email)) = %s
                LIMIT 1
                """,
                (normalized_email,),
            )
        if existing_user and str(existing_user.get("role") or "").strip().lower() == "builder":
            existing_builder_id = existing_user["id"]
            if not existing_user.get("organization_id"):
                async with transaction() as conn:
                    new_org_id = await _create_builder_organization(
                        conn, normalized_email, None, str(existing_builder_id)
                    )
                    await conn.execute(
                        "UPDATE users SET organization_id = %s WHERE id = %s AND organization_id IS NULL",
                        (new_org_id, existing_builder_id),
                    )

    auto_accepted = existing_builder_id is not None
    accepted_at_expr = "NOW()" if auto_accepted else "NULL"

    try:
        row = await query_one(
            f"""
            INSERT INTO user_invites
                (email, role, organization_id, project_id, org_role, token, expires_at, boq_version_number, user_id, accepted_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, {accepted_at_expr})
            RETURNING id
            """,
            (
                normalized_email or email,
                role,
                organization_id or None,
                project_id or None,
                org_role or None,
                token_digest,
                expires_at,
                boq_version_number,
                existing_builder_id,
            ),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        row = await query_one(
            f"""
            INSERT INTO user_invites
                (email, role, organization_id, project_id, org_role, token, expires_at, user_id, accepted_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, {accepted_at_expr})
            RETURNING id
            """,
            (
                normalized_email or email,
                role,
                organization_id or None,
                project_id or None,
                org_role or None,
                token_digest,
                expires_at,
                existing_builder_id,
            ),
        )

    invite_id = str(row["id"]) if row else None
    invite_link = build_invite_link(raw_token, referer)

    email_sent = False
    try:
        if role in {"builder", "architect"}:
            email_sent = await send_invite_email(
                to=normalized_email or email,
                invite_link=invite_link,
                invitee_role=role,
                invited_by_email=invited_by_email,
                is_existing_user=auto_accepted,
            )
    except Exception as exc:
        print(f"Failed to send invite email ({email}, {role}): {exc}")

    return {
        "inviteId": invite_id,
        "emailSent": email_sent,
        "existingUser": auto_accepted,
        "autoAccepted": auto_accepted,
        "status": "accepted" if auto_accepted else "open",
    }


async def list_invites(
    organization_id: str,
    *,
    role: str | None = None,
    project_id: str | None = None,
    status: str | None = None,
    referer: str | None = None,
) -> list[dict[str, Any]]:
    try:
        rows = await query_all(
            """
            SELECT
                ui.id, ui.email, ui.role, ui.project_id,
                ui.boq_version_number AS boq_version_number,
                ui.expires_at, ui.accepted_at, ui.cancelled_at, ui.created_at,
                p.name AS project_name, p.block_name AS project_block_name,
                CASE
                    WHEN ui.cancelled_at IS NOT NULL THEN 'canceled'
                    WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
                    WHEN ui.expires_at <= NOW() THEN 'expired'
                    ELSE 'open'
                END AS status
            FROM user_invites ui
            LEFT JOIN projects p ON p.id = ui.project_id
            WHERE ui.organization_id = %s
              AND (%s::text IS NULL OR ui.role = %s)
              AND (%s::uuid IS NULL OR ui.project_id = %s)
              AND (
                %s::text IS NULL
                OR (
                    CASE
                        WHEN ui.cancelled_at IS NOT NULL THEN 'canceled'
                        WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
                        WHEN ui.expires_at <= NOW() THEN 'expired'
                        ELSE 'open'
                    END
                ) = %s
              )
            ORDER BY ui.created_at DESC
            """,
            (
                organization_id,
                role or None,
                role or None,
                project_id or None,
                project_id or None,
                status or None,
                status or None,
            ),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        fallback_status = "__none__" if status == "canceled" else (status or None)
        rows = await query_all(
            """
            SELECT
                ui.id, ui.email, ui.role, ui.project_id,
                NULL::int AS boq_version_number,
                ui.expires_at, ui.accepted_at,
                NULL::timestamp AS cancelled_at, ui.created_at,
                p.name AS project_name, p.block_name AS project_block_name,
                CASE
                    WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
                    WHEN ui.expires_at <= NOW() THEN 'expired'
                    ELSE 'open'
                END AS status
            FROM user_invites ui
            LEFT JOIN projects p ON p.id = ui.project_id
            WHERE ui.organization_id = %s
              AND (%s::text IS NULL OR ui.role = %s)
              AND (%s::uuid IS NULL OR ui.project_id = %s)
              AND (
                %s::text IS NULL
                OR (
                    CASE
                        WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
                        WHEN ui.expires_at <= NOW() THEN 'expired'
                        ELSE 'open'
                    END
                ) = %s
              )
            ORDER BY ui.created_at DESC
            """,
            (
                organization_id,
                role or None,
                role or None,
                project_id or None,
                project_id or None,
                fallback_status,
                fallback_status,
            ),
        )

    return [
        {
            "id": str(row["id"]),
            "email": row["email"],
            "role": row["role"],
            "projectId": str(row["project_id"]) if row.get("project_id") else None,
            "projectName": row.get("project_name"),
            "projectBlockName": row.get("project_block_name"),
            "boqVersionNumber": row.get("boq_version_number"),
            "status": row["status"],
            "createdAt": row["created_at"].isoformat() if row.get("created_at") else None,
            "expiresAt": row["expires_at"].isoformat() if row.get("expires_at") else None,
            "acceptedAt": row["accepted_at"].isoformat() if row.get("accepted_at") else None,
            "canceledAt": row["cancelled_at"].isoformat() if row.get("cancelled_at") else None,
        }
        for row in rows
    ]


async def resend_invite(
    invite_id: str,
    organization_id: str,
    *,
    referer: str | None = None,
    invited_by_email: str | None = None,
) -> dict[str, Any]:
    raw_token = secrets.token_hex(32)
    token_digest = hash_invite_token(raw_token)
    expires_at = datetime.now(timezone.utc) + timedelta(days=7)

    try:
        row = await query_one(
            """
            UPDATE user_invites
            SET token = %s, expires_at = %s
            WHERE id = %s
              AND organization_id = %s
              AND accepted_at IS NULL
              AND cancelled_at IS NULL
            RETURNING id, email, role, expires_at
            """,
            (token_digest, expires_at, invite_id, organization_id),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        row = await query_one(
            """
            UPDATE user_invites
            SET token = %s, expires_at = %s
            WHERE id = %s
              AND organization_id = %s
              AND accepted_at IS NULL
            RETURNING id, email, role, expires_at
            """,
            (token_digest, expires_at, invite_id, organization_id),
        )

    if not row:
        raise PlatformError(404, "Open invite not found or already accepted/canceled")

    invite_link = build_invite_link(raw_token, referer)
    email_sent = False
    try:
        email_sent = await send_invite_email(
            to=row["email"],
            invite_link=invite_link,
            invitee_role=row["role"],
            invited_by_email=invited_by_email,
            is_existing_user=False,
        )
    except Exception as exc:
        print(f"Failed to resend invite email ({row['email']}, {row['role']}): {exc}")

    return {
        "inviteId": str(row["id"]),
        "emailSent": email_sent,
        "status": "open",
        "expiresAt": row["expires_at"].isoformat() if row.get("expires_at") else None,
    }


async def cancel_invite(invite_id: str, organization_id: str) -> dict[str, Any]:
    used_legacy = False
    try:
        row = await query_one(
            """
            UPDATE user_invites
            SET cancelled_at = NOW()
            WHERE id = %s
              AND organization_id = %s
              AND accepted_at IS NULL
              AND cancelled_at IS NULL
              AND expires_at > NOW()
            RETURNING id, email, role, project_id, cancelled_at
            """,
            (invite_id, organization_id),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        used_legacy = True
        row = await query_one(
            """
            UPDATE user_invites
            SET expires_at = NOW() - INTERVAL '1 second'
            WHERE id = %s
              AND organization_id = %s
              AND accepted_at IS NULL
              AND expires_at > NOW()
            RETURNING id, email, role, project_id
            """,
            (invite_id, organization_id),
        )

    if not row:
        try:
            existing = await query_one(
                """
                SELECT id, accepted_at, cancelled_at, expires_at
                FROM user_invites
                WHERE id = %s AND organization_id = %s LIMIT 1
                """,
                (invite_id, organization_id),
            )
        except psycopg.Error as err:
            if err.sqlstate != "42703":
                raise
            existing = await query_one(
                """
                SELECT id, accepted_at, expires_at
                FROM user_invites
                WHERE id = %s AND organization_id = %s LIMIT 1
                """,
                (invite_id, organization_id),
            )

        if not existing:
            raise PlatformError(404, "Invite not found")
        raise PlatformError(409, "Only open invites can be canceled")

    return {
        "id": str(row["id"]),
        "email": row["email"],
        "role": row["role"],
        "projectId": str(row["project_id"]) if row.get("project_id") else None,
        "status": "expired" if used_legacy else "canceled",
        "canceledAt": None if used_legacy else (row["cancelled_at"].isoformat() if row.get("cancelled_at") else None),
    }


async def get_my_profile(user_id: str) -> dict[str, Any]:
    try:
        row = await query_one(
            """
            SELECT u.id, u.email, u.role, u.organization_id, u.org_role, u.phone_number,
                   COALESCE(u.dxf_takeoff_enabled, false) AS dxf_takeoff_enabled,
                   o.name AS organization_name,
                   (SELECT bp.company_name FROM builder_profiles bp WHERE bp.user_id = u.id LIMIT 1) AS company_name
            FROM users u
            LEFT JOIN organizations o ON o.id = u.organization_id
            WHERE u.id = %s LIMIT 1
            """,
            (user_id,),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        row = await query_one(
            """
            SELECT u.id, u.email, u.role, u.organization_id, u.org_role, u.phone_number,
                   o.name AS organization_name,
                   (SELECT bp.company_name FROM builder_profiles bp WHERE bp.user_id = u.id LIMIT 1) AS company_name
            FROM users u
            LEFT JOIN organizations o ON o.id = u.organization_id
            WHERE u.id = %s LIMIT 1
            """,
            (user_id,),
        )
    if not row:
        raise PlatformError(404, "User not found")
    role_val = str(row["role"] or "").lower()
    return {
        "id": str(row["id"]),
        "email": row["email"],
        "role": row["role"],
        "organizationId": str(row["organization_id"]) if row.get("organization_id") else None,
        "organizationName": row.get("organization_name") or None,
        "companyName": (row.get("company_name") or "").strip() or None,
        "orgRole": row.get("org_role"),
        "phoneNumber": row.get("phone_number") or None,
        "dxfTakeoffEnabled": (
            True
            if role_val in ("architect", "admin")
            else bool(row.get("dxf_takeoff_enabled"))
        ),
    }


async def update_my_phone_number(user_id: str, phone_number: str) -> dict[str, Any]:
    normalized = str(phone_number or "").strip()
    if not normalized:
        raise PlatformError(400, "phoneNumber is required")
    if not PHONE_REGEX.match(normalized):
        raise PlatformError(400, "phoneNumber must be 8-15 digits and may start with +")

    row = await query_one(
        """
        UPDATE users SET phone_number = %s
        WHERE id = %s
        RETURNING id, email, role, organization_id, org_role, phone_number
        """,
        (normalized, user_id),
    )
    if not row:
        raise PlatformError(404, "User not found")
    return {
        "id": str(row["id"]),
        "email": row["email"],
        "role": row["role"],
        "organizationId": str(row["organization_id"]) if row.get("organization_id") else None,
        "orgRole": row.get("org_role"),
        "phoneNumber": row.get("phone_number") or None,
    }
