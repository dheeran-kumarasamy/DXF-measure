"""Pytest fixtures and test database setup for PlanoHub Python platform tests."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg
import pytest
import pytest_asyncio

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def get_test_db_url() -> str:
    return os.environ.get(
        "PLANOHUB_TEST_DATABASE_URL", "postgresql://localhost/planohub_test"
    )


def ensure_test_database() -> str:
    """Create/migrate an isolated test database if local Postgres is available."""
    from planohub.scripts.migrate import run_migrations

    test_url = get_test_db_url()
    admin_url = os.environ.get(
        "PLANOHUB_ADMIN_DATABASE_URL", "postgresql://localhost/postgres"
    )
    db_name = test_url.rsplit("/", 1)[-1].split("?")[0]

    with psycopg.connect(admin_url, autocommit=True) as conn:
        row = conn.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (db_name,)
        ).fetchone()
        if not row:
            conn.execute(f'CREATE DATABASE "{db_name}"')

    run_migrations(conninfo=test_url)
    return test_url


@pytest_asyncio.fixture
async def db_pool():
    from planohub.core.db import close_db_pool, init_db_pool

    test_url = ensure_test_database()
    pool = await init_db_pool(test_url)
    try:
        yield pool
    finally:
        await close_db_pool()
