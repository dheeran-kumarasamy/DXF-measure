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


def seed_privileged_user(*, role: str, email: str, password: str) -> None:
    load_env_once()
    norm_email = email.strip().lower()
    if not norm_email or not password:
        raise ValueError(f"{role.upper()} email and password are required")
    if len(password) < 6:
        raise ValueError(f"{role.capitalize()} password must be at least 6 characters")

    pw_hash = hash_password(password)
    db_url = resolve_database_url()
    with psycopg.connect(db_url, **resolve_connect_kwargs(db_url)) as conn:
        with conn.transaction():
            existing = conn.execute(
                "SELECT id FROM users WHERE LOWER(TRIM(email)) = %s LIMIT 1",
                (norm_email,),
            ).fetchone()
            if existing:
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
                conn.execute(
                    """
                    INSERT INTO users (email, password_hash, role, organization_id, org_role, is_active)
                    VALUES (%s, %s, %s, NULL, NULL, true)
                    """,
                    (norm_email, pw_hash, role),
                )


if __name__ == "__main__":
    argv = sys.argv[1:]
    email = (
        os.environ.get("ADMIN_EMAIL")
        or _parse_arg("--email", argv)
        or "admin@constructionabc.local"
    )
    password = (
        os.environ.get("ADMIN_PASSWORD")
        or _parse_arg("--password", argv)
        or "Admin@12345"
    )
    seed_privileged_user(role="admin", email=email, password=password)
    print(f"Seeded admin user: {email.strip().lower()}")
