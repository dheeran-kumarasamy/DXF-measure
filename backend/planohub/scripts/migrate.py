"""Idempotent SQL migration runner compatible with platform-backend/migrations/*.sql."""
from __future__ import annotations

from pathlib import Path

import psycopg

from planohub.core.config import get_migrations_dir, load_env_once
from planohub.core.db import resolve_connect_kwargs, resolve_database_url

MIGRATION_TABLE = "schema_migrations"
DUPLICATE_OBJECT_SQLSTATES = {
    "42P07",  # duplicate_table
    "42710",  # duplicate_object
    "42701",  # duplicate_column
    "42P16",  # invalid_table_definition
}


def run_migrations(
    conninfo: str | None = None, migrations_dir: Path | None = None
) -> list[str]:
    """Apply all pending SQL migration files in lexicographical order."""
    load_env_once()
    db_url = conninfo or resolve_database_url()
    mig_dir = migrations_dir or get_migrations_dir()
    kwargs = resolve_connect_kwargs(db_url)
    kwargs.setdefault("connect_timeout", 10)
    applied_now: list[str] = []

    print("[migrate] connecting to database...", flush=True)
    with psycopg.connect(db_url, autocommit=True, **kwargs) as conn:
        print("[migrate] connected", flush=True)
        with conn.cursor() as cur:
            for stmt in ("SET lock_timeout = '5s'", "SET statement_timeout = '15s'"):
                try:
                    cur.execute(stmt)
                except psycopg.Error:
                    pass
            cur.execute(
                f"""
                CREATE TABLE IF NOT EXISTS {MIGRATION_TABLE} (
                    id SERIAL PRIMARY KEY,
                    name TEXT NOT NULL UNIQUE,
                    executed_at TIMESTAMP NOT NULL DEFAULT now()
                )
                """
            )
            cur.execute(f"SELECT name FROM {MIGRATION_TABLE}")
            applied = {row[0] for row in cur.fetchall()}

        sql_files = sorted(p for p in mig_dir.iterdir() if p.is_file() and p.suffix == ".sql")
        print(f"[migrate] {len(applied)} already applied, {len(sql_files)} total files", flush=True)
        for path in sql_files:
            if path.name in applied:
                continue
            print(f"[migrate] applying {path.name}...", flush=True)
            sql = path.read_text(encoding="utf-8")
            try:
                with conn.transaction():
                    conn.execute(sql)
                    conn.execute(
                        f"INSERT INTO {MIGRATION_TABLE} (name) VALUES (%s) ON CONFLICT (name) DO NOTHING",
                        (path.name,),
                    )
                applied_now.append(path.name)
            except psycopg.Error as err:
                if err.sqlstate in DUPLICATE_OBJECT_SQLSTATES:
                    conn.execute(
                        f"INSERT INTO {MIGRATION_TABLE} (name) VALUES (%s) ON CONFLICT (name) DO NOTHING",
                        (path.name,),
                    )
                    applied_now.append(path.name)
                    continue
                raise

    return applied_now


if __name__ == "__main__":
    applied = run_migrations()
    print(f"Migrations applied: {len(applied)}")
