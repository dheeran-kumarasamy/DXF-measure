"""CLI helpers to seed admin or client accounts (equivalent to seedAdmin.ts / seedClient.ts)."""
from __future__ import annotations

import os
import sys

import psycopg

from planohub.core.config import load_env_once
from planohub.core.db import resolve_connect_kwargs, resolve_database_url
from planohub.core.security import hash_password


def _parse_arg(flag: str, argv: list[str]) -> str | None:
    if flag in argv:
        idx = argv.index(flag)
        if idx + 1 < len(argv):
            return argv[idx + 1]
    return None


def seed_privileged_user(
    *, role: str, email: str, password: str, admin_role: str | None = None
) -> None:
    load_env_once()
    norm_email = email.strip().lower()
    if not norm_email or not password:
        raise ValueError(f"{role.upper()} email and password are required")
    min_len = 8 if role == "admin" else 6
    if len(password) < min_len:
        raise ValueError(f"{role.capitalize()} password must be at least {min_len} characters")

    resolved_admin_role = (admin_role or "super_admin") if role == "admin" else None
    pw_hash = hash_password(password)
    db_url = resolve_database_url()
    with psycopg.connect(db_url, **resolve_connect_kwargs(db_url)) as conn:
        with conn.transaction():
            existing = conn.execute(
                "SELECT id FROM users WHERE LOWER(TRIM(email)) = %s LIMIT 1",
                (norm_email,),
            ).fetchone()
            has_admin_role_col = bool(
                conn.execute(
                    """
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'users' AND column_name = 'admin_role'
                    LIMIT 1
                    """
                ).fetchone()
            )
            set_admin_role = resolved_admin_role is not None and has_admin_role_col
            if existing:
                if set_admin_role:
                    conn.execute(
                        """
                        UPDATE users
                        SET password_hash = %s, role = %s, admin_role = %s,
                            organization_id = NULL, org_role = NULL, is_active = true
                        WHERE id = %s
                        """,
                        (pw_hash, role, resolved_admin_role, existing[0]),
                    )
                else:
                    conn.execute(
                        """
                        UPDATE users
                        SET password_hash = %s, role = %s, organization_id = NULL,
                            org_role = NULL, is_active = true
                        WHERE id = %s
                        """,
                        (pw_hash, role, existing[0]),
                    )
            else:
                if set_admin_role:
                    conn.execute(
                        """
                        INSERT INTO users (email, password_hash, role, admin_role, organization_id, org_role, is_active)
                        VALUES (%s, %s, %s, %s, NULL, NULL, true)
                        """,
                        (norm_email, pw_hash, role, resolved_admin_role),
                    )
                else:
                    conn.execute(
                        """
                        INSERT INTO users (email, password_hash, role, organization_id, org_role, is_active)
                        VALUES (%s, %s, %s, NULL, NULL, true)
                        """,
                        (norm_email, pw_hash, role),
                    )


if __name__ == "__main__":
    argv = sys.argv[1:]
    email = (os.environ.get("ADMIN_EMAIL") or _parse_arg("--email", argv) or "").strip()
    password = (os.environ.get("ADMIN_PASSWORD") or _parse_arg("--password", argv) or "").strip()
    if not email or not password:
        print(
            "Error: ADMIN_EMAIL (--email) and ADMIN_PASSWORD (--password) are required.",
            file=sys.stderr,
        )
        sys.exit(1)
    seed_privileged_user(
        role="admin", email=email, password=password, admin_role="super_admin"
    )
    print(f"Seeded super_admin user: {email.lower()}")
