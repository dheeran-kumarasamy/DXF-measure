"""PostgreSQL async connection pool, SSL resolution, and schema health checks."""
from __future__ import annotations

import asyncio
import os
import re
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Sequence
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse

from psycopg import AsyncConnection
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from planohub.core.config import is_production

_pool: AsyncConnectionPool | None = None


class DatabasePoolNotInitializedError(RuntimeError):
    """Raised when a DB operation is attempted before the pool is initialized."""


def normalize_database_url(url: str) -> str:
    """Apply explicit DATABASE_SSL overrides while preserving standard libpq sslmode=require."""
    try:
        parsed = urlparse(url)
        query = parse_qs(parsed.query, keep_blank_values=True)
        explicit_ssl = (os.environ.get("DATABASE_SSL") or "").strip().lower()
        if explicit_ssl in {"disable", "false"}:
            query["sslmode"] = ["disable"]
            return urlunparse(parsed._replace(query=urlencode(query, doseq=True)))
        if explicit_ssl == "require-no-verify":
            query["sslmode"] = ["require"]
            return urlunparse(parsed._replace(query=urlencode(query, doseq=True)))

        ssl_values = query.get("sslmode", [])
        if (
            ssl_values
            and ssl_values[0].lower() in {"verify-ca", "verify-full"}
            and "sslrootcert" not in query
        ):
            query["sslrootcert"] = ["system"]
            return urlunparse(parsed._replace(query=urlencode(query, doseq=True)))

        return url
    except Exception:
        return url


def is_local_or_internal_host(url: str) -> bool:
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if not host:
            return True
        return host in {"localhost", "127.0.0.1", "::1"} or "." not in host
    except Exception:
        return bool(re.search(r"localhost|127\.0\.0\.1", url, re.I))


def resolve_database_url() -> str:
    env_url = (
        os.environ.get("DATABASE_URL")
        or os.environ.get("POSTGRES_URL")
        or os.environ.get("POSTGRES_PRISMA_URL")
        or os.environ.get("POSTGRES_URL_NON_POOLING")
        or ""
    ).strip()

    if env_url:
        return normalize_database_url(env_url)

    if is_production():
        raise RuntimeError(
            "Database connection URL is required in production/runtime environment. Set DATABASE_URL or POSTGRES_URL."
        )

    return "postgresql://localhost/construction_db"


def resolve_connect_kwargs(url: str) -> dict[str, Any]:
    explicit_ssl = (os.environ.get("DATABASE_SSL") or "").strip().lower()
    if explicit_ssl in {"disable", "false"}:
        return {"sslmode": "disable"}
    if explicit_ssl == "require-no-verify":
        return {"sslmode": "require"}

    try:
        parsed = urlparse(url)
        query = parse_qs(parsed.query)
        if "sslmode" in query and query["sslmode"]:
            return {}
    except Exception:
        pass

    if is_production() and not is_local_or_internal_host(url):
        return {"sslmode": "require"}
    return {}


def _redact_url(url: str) -> str:
    return re.sub(r":[^@]*@", ":***@", url)


async def init_db_pool(conninfo: str | None = None) -> AsyncConnectionPool:
    global _pool
    if _pool is not None:
        return _pool

    db_url = normalize_database_url(conninfo) if conninfo else resolve_database_url()
    if is_production() and re.search(r"localhost|127\.0\.0\.1", db_url, re.I):
        print(
            "[DB Config] Database URL points to localhost in production environment. Set DATABASE_URL."
        )
    print(f"[DB Config] Connecting to: {_redact_url(db_url)}")

    kwargs = resolve_connect_kwargs(db_url)
    kwargs["row_factory"] = dict_row
    _pool = AsyncConnectionPool(
        conninfo=db_url,
        min_size=1,
        max_size=int(os.environ.get("DB_POOL_MAX_SIZE") or "10"),
        timeout=15.0,
        open=False,
        kwargs=kwargs,
    )
    await _pool.open(wait=True, timeout=15.0)
    return _pool


async def close_db_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def get_pool() -> AsyncConnectionPool:
    if _pool is None:
        raise DatabasePoolNotInitializedError(
            "Platform database is not connected on this server (set DATABASE_URL on the API service)."
        )
    return _pool


@asynccontextmanager
async def get_connection() -> AsyncIterator[AsyncConnection[dict[str, Any]]]:
    pool = get_pool()
    async with pool.connection() as conn:
        yield conn


@asynccontextmanager
async def transaction() -> AsyncIterator[AsyncConnection[dict[str, Any]]]:
    pool = get_pool()
    async with pool.connection() as conn:
        async with conn.transaction():
            yield conn


async def query_all(
    sql: str, params: Sequence[Any] | dict[str, Any] | None = None
) -> list[dict[str, Any]]:
    async with get_connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, params or ())
            rows = await cur.fetchall()
            return list(rows)


async def query_one(
    sql: str, params: Sequence[Any] | dict[str, Any] | None = None
) -> dict[str, Any] | None:
    async with get_connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, params or ())
            return await cur.fetchone()


async def execute(
    sql: str, params: Sequence[Any] | dict[str, Any] | None = None
) -> int:
    async with get_connection() as conn:
        async with conn.cursor() as cur:
            await cur.execute(sql, params or ())
            return cur.rowcount or 0


async def test_db_connection() -> Any:
    row = await query_one("SELECT NOW() AS now")
    print(f"✅ DB connected at: {row['now'] if row else 'unknown'}")
    return row["now"] if row else None


async def log_critical_schema_health() -> list[str]:
    sql = """
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (
            (table_name = 'users' AND column_name = 'org_role')
            OR (table_name = 'user_invites' AND column_name = 'org_role')
          )
    """
    try:
        rows: list[dict[str, Any]] = []
        for attempt in range(1, 4):
            try:
                rows = await query_all(sql)
                break
            except Exception as err:
                msg = str(err)
                transient = bool(
                    re.search(r"secure TLS connection|socket disconnected", msg, re.I)
                )
                if not transient or attempt == 3:
                    raise
                await asyncio.sleep(attempt * 0.4)

        found = {f"{r['table_name']}.{r['column_name']}" for r in rows}
        required = ["users.org_role", "user_invites.org_role"]
        missing = [item for item in required if item not in found]
        if missing:
            print(
                f"[DB Schema] Missing required columns: {', '.join(missing)}. Apply migration 010_add_org_role_for_architects.sql to this database."
            )
        else:
            print("[DB Schema] Critical migration columns are present.")
        return missing
    except Exception as exc:
        print(f"[DB Schema] Unable to verify schema health: {exc}")
        return []
