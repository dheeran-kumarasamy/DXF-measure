"""FastAPI ASGI application entrypoint for the PlanoHub Domain Platform."""
from __future__ import annotations

import asyncio
import os
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from planohub.core.config import (
    get_cors_origin_regex,
    get_explicit_allowed_origins,
    get_jwt_secret,
    get_upload_root,
    load_env_once,
    parse_bool,
)
from planohub.core.db import (
    DatabasePoolNotInitializedError,
    close_db_pool,
    init_db_pool,
    log_critical_schema_health,
    test_db_connection,
)
from planohub.core.exceptions import (
    PlatformError,
    handle_platform_error,
    handle_validation_error,
)
from planohub.services.email import get_email_delivery_health


def create_platform_app() -> FastAPI:
    load_env_once()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # Fail fast in production if JWT_SECRET is missing
        get_jwt_secret()

        allow_start_without_db = parse_bool(
            os.environ.get("ALLOW_START_WITHOUT_DB"), False
        )
        db_ready = True
        try:
            await init_db_pool()
            await test_db_connection()
            await log_critical_schema_health()
            from planohub.modules.boq.service import ensure_boq_validation_schema
            from planohub.modules.prices.service import ensure_price_tracker_catalog

            await ensure_boq_validation_schema()
            if not os.environ.get("PYTEST_CURRENT_TEST"):
                async def _warm_price_catalog():
                    try:
                        await ensure_price_tracker_catalog()
                    except Exception as seed_exc:
                        print(f"[PriceTracker] Auto-seed notice: {seed_exc}")

                asyncio.create_task(_warm_price_catalog())
        except Exception as exc:
            db_ready = False
            if not allow_start_without_db:
                raise
            print(
                f"⚠️ Database connection failed at startup ({exc}). Running API in degraded mode because ALLOW_START_WITHOUT_DB=true."
            )

        _app.state.db_ready = db_ready

        scheduler = None
        if db_ready and parse_bool(os.environ.get("ENABLE_SCRAPER_CRON"), False):
            try:
                from planohub.services.scrapers.scheduler import start_scraper_scheduler

                scheduler = start_scraper_scheduler()
            except ImportError:
                pass

        try:
            yield
        finally:
            if scheduler is not None:
                scheduler.shutdown(wait=False)
            await close_db_pool()

    app = FastAPI(
        title="PlanoHub Domain Platform API",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_exception_handler(PlatformError, handle_platform_error)
    app.add_exception_handler(RequestValidationError, handle_validation_error)

    async def _handle_db_pool_unavailable(_request: Request, exc: DatabasePoolNotInitializedError):
        return JSONResponse(
            status_code=503,
            content={"error": str(exc), "code": "database_unavailable", "detail": str(exc)},
        )

    app.add_exception_handler(DatabasePoolNotInitializedError, _handle_db_pool_unavailable)

    class _CorsSafePlatformErrorMiddleware:
        def __init__(self, inner_app):
            self.inner_app = inner_app

        async def __call__(self, scope, receive, send):
            if scope["type"] != "http":
                await self.inner_app(scope, receive, send)
                return
            started = False

            async def _send(message):
                nonlocal started
                if message["type"] == "http.response.start":
                    started = True
                await send(message)

            try:
                await self.inner_app(scope, receive, _send)
            except Exception as exc:
                if started:
                    raise
                resp = JSONResponse(
                    status_code=500,
                    content={"error": str(exc) or "Internal server error"},
                )
                await resp(scope, receive, send)

    app.add_middleware(_CorsSafePlatformErrorMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=get_explicit_allowed_origins(),
        allow_origin_regex=get_cors_origin_regex(),
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
        allow_credentials=False,
    )

    upload_root = get_upload_root()
    upload_root.mkdir(parents=True, exist_ok=True)
    app.mount("/uploads", StaticFiles(directory=str(upload_root)), name="uploads")

    @app.get("/health")
    async def health():
        return {"status": "ok", "timestamp": int(time.time() * 1000)}

    @app.get("/health/email")
    async def health_email():
        health_info = get_email_delivery_health()
        return {
            "status": "degraded" if health_info["strategy"] == "unconfigured" else "ok",
            "timestamp": int(time.time() * 1000),
            "email": health_info,
        }

    @app.get("/favicon.ico")
    @app.get("/favicon.png")
    async def favicon():
        return Response(status_code=204)

    from planohub.modules.admin.router import router as admin_router
    from planohub.modules.auth.router import router as auth_router
    from planohub.modules.base_pricing.router import router as base_pricing_router
    from planohub.modules.boq.router import api_boq_router, projects_boq_router
    from planohub.modules.builder.router import router as builder_router
    from planohub.modules.comparison.router import router as comparison_router
    from planohub.modules.estimates.router import router as estimates_router
    from planohub.modules.estimation.router import router as estimation_router
    from planohub.modules.notifications.router import router as notifications_router
    from planohub.modules.prices.router import router as prices_router
    from planohub.modules.projects.router import api_projects_router, projects_router

    app.include_router(auth_router)
    app.include_router(projects_router)
    app.include_router(api_projects_router)
    app.include_router(projects_boq_router)
    app.include_router(api_boq_router)
    app.include_router(base_pricing_router)
    app.include_router(builder_router)
    app.include_router(prices_router)
    app.include_router(notifications_router)
    app.include_router(admin_router)
    app.include_router(estimates_router)
    app.include_router(comparison_router)
    app.include_router(estimation_router)

    return app


app = create_platform_app()
