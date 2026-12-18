"""Combined FastAPI router for /api/admin/* endpoints."""
from __future__ import annotations

from fastapi import APIRouter

from planohub.modules.admin.audit_scrapers import router as audit_scrapers_router
from planohub.modules.admin.estimation_rates import router as estimation_rates_router
from planohub.modules.admin.prices_dealers import router as prices_dealers_router
from planohub.modules.admin.projects_boqs import router as projects_boqs_router
from planohub.modules.admin.team import router as team_router
from planohub.modules.admin.users_orgs import router as users_orgs_router

router = APIRouter(prefix="/api/admin", tags=["admin"])
router.include_router(team_router)
router.include_router(audit_scrapers_router)
router.include_router(users_orgs_router)
router.include_router(projects_boqs_router)
router.include_router(estimation_rates_router)
router.include_router(prices_dealers_router)
