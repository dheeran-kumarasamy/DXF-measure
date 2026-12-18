"""Environment configuration, fail-closed production guards, and CORS settings."""
from __future__ import annotations

import os
import re
import secrets
from pathlib import Path
from typing import Iterable

from dotenv import load_dotenv

_ENV_LOADED = False
_WARNED_FALLBACK_JWT = False
_EPHEMERAL_DEV_SECRET = secrets.token_hex(32)

# Resolve paths relative to repo root: backend/planohub/core/config.py -> repo root
PACKAGE_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = PACKAGE_DIR.parent
REPO_ROOT = BACKEND_DIR.parent


def load_env_once(force: bool = False) -> Path | None:
    """Load the first existing .env file without overriding already-set env vars."""
    global _ENV_LOADED
    if _ENV_LOADED and not force:
        return None
    _ENV_LOADED = True

    candidates = [
        Path.cwd() / ".env",
        BACKEND_DIR / ".env",
        REPO_ROOT / "platform-backend" / ".env",
        REPO_ROOT / ".env",
    ]
    for candidate in candidates:
        if candidate.is_file():
            load_dotenv(candidate, override=False)
            return candidate
    return None


def is_production() -> bool:
    env = (os.environ.get("APP_ENV") or os.environ.get("NODE_ENV") or "").strip().lower()
    return env == "production"


def parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    raw = str(value).strip().lower()
    if not raw:
        return default
    return raw in {"1", "true", "yes", "on"}


def get_jwt_secret() -> str:
    """Resolve JWT signing secret, failing closed in production when unset."""
    global _WARNED_FALLBACK_JWT
    configured = str(os.environ.get("JWT_SECRET") or "").strip()
    if configured:
        return configured

    if is_production():
        raise RuntimeError(
            "JWT_SECRET environment variable is required when NODE_ENV=production."
        )

    if not _WARNED_FALLBACK_JWT:
        _WARNED_FALLBACK_JWT = True
        print(
            "[Auth] JWT_SECRET is not set; using an ephemeral process-local secret for non-production mode."
        )
    return _EPHEMERAL_DEV_SECRET


def get_port() -> int:
    return int(os.environ.get("PLATFORM_PORT") or os.environ.get("PORT") or "4000")


def get_upload_root() -> Path:
    raw = os.environ.get("UPLOAD_ROOT") or str(REPO_ROOT / "platform-backend" / "uploads")
    return Path(raw).resolve()


def get_scraper_data_dir() -> Path:
    raw = os.environ.get("SCRAPER_DATA_DIR") or str(REPO_ROOT / "data" / "raw")
    return Path(raw).resolve()


def get_migrations_dir() -> Path:
    raw = os.environ.get("PLATFORM_MIGRATIONS_DIR") or os.environ.get("MIGRATIONS_DIR")
    if raw:
        return Path(raw).resolve()
    return REPO_ROOT / "platform-backend" / "migrations"


def get_boq_upload_max_bytes() -> int:
    return int(os.environ.get("BOQ_UPLOAD_MAX_BYTES") or str(3 * 1024 * 1024))


def get_frontend_base_url(referer: str | None = None) -> str:
    if referer:
        try:
            from urllib.parse import urlparse

            parsed = urlparse(referer)
            if parsed.scheme and parsed.netloc:
                return f"{parsed.scheme}://{parsed.netloc}"
        except Exception:
            pass
    env_url = (
        os.environ.get("FRONTEND_URL") or os.environ.get("VITE_FRONTEND_URL") or ""
    ).strip()
    if env_url:
        return env_url.rstrip("/")
    return "http://localhost:5173"


def normalize_origin(origin: str | None) -> str:
    return str(origin or "").strip().rstrip("/")


def _iter_nonempty(values: Iterable[str | None]) -> list[str]:
    return [normalize_origin(v) for v in values if normalize_origin(v)]


def get_explicit_allowed_origins() -> list[str]:
    configured = [
        normalize_origin(o)
        for o in (os.environ.get("CORS_ORIGINS") or "").split(",")
        if normalize_origin(o)
    ]
    defaults = _iter_nonempty(
        [
            "https://planohub.in",
            "https://www.planohub.in",
            os.environ.get("FRONTEND_URL"),
            os.environ.get("VITE_FRONTEND_URL"),
        ]
    )
    seen: set[str] = set()
    ordered: list[str] = []
    for item in [*defaults, *configured]:
        if item not in seen:
            seen.add(item)
            ordered.append(item)
    return ordered


def is_origin_allowed(origin: str | None) -> bool:
    if not origin:
        return True
    normalized = normalize_origin(origin)
    if re.match(r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$", normalized, re.I):
        return True
    if re.match(r"^https://([a-z0-9-]+\.)*planohub\.in$", normalized, re.I):
        return True
    allow_vercel = parse_bool(os.environ.get("CORS_ALLOW_VERCEL_PREVIEWS"), False)
    if allow_vercel and re.match(r"^https://.*\.vercel\.app$", normalized, re.I):
        return True
    return normalized in get_explicit_allowed_origins()


def get_cors_origin_regex() -> str:
    allow_vercel = parse_bool(os.environ.get("CORS_ALLOW_VERCEL_PREVIEWS"), False)
    patterns = [
        r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
        r"^https://([a-z0-9-]+\.)*planohub\.in$",
    ]
    if allow_vercel:
        patterns.append(r"^https://.*\.vercel\.app$")
    return "|".join(f"(?:{p})" for p in patterns)
