# PlanoHub / DXF-Measure Unified Repository Architecture

This repository uses the **Pragmatic Hybrid** layout: keeping the existing FastAPI DXF geometry engine and Vite frontend intact (preserving live Vercel deploys and Voroa Docker builds) while hosting the Express + PostgreSQL platform domain backend alongside them.

## Directory Map

| Path | Role | Runtime / Hosting | Default Port |
|---|---|---|---|
| `backend/` | **DXF Measurement Engine** (FastAPI, ezdxf, hybrid volume deduction, Claude Vision reconcile) | Python 3.12 (`Dockerfile` → Voroa) | `8000` |
| `platform-backend/` | **Platform Domain Backend** (Auth/RBAC, Projects, BOQ Versioning, TN PWD SOR Rate Analysis, Builder Pricing, Scrapers, Dealers, Admin) | Node 20 + Express 5 + PostgreSQL (`platform-backend/Dockerfile` → Voroa) | `4000` |
| `frontend/` | **Unified React + Vite Frontend** (existing DXF UI + `src/platform/` multi-role pages & DXF→BOQ bridge) | Static SPA (`frontend/vercel.json` → Vercel, movable to Voroa later) | `5173` |
| `infra/nginx/` | Reverse-proxy template for `planohub.in` routing both APIs cleanly without `/auth` path collisions | Nginx on Voroa | `80` / `443` |
| `profiles/` | Material thickness & classification profiles (`PROFILES_DIR`) | Mounted volume on Voroa | — |

## Service Boundaries & Non-Collision Rules

1. **Vercel Continuity:** Root `frontend/` keeps `frontend/vercel.json`, `frontend/package.json`, and `npm run typecheck:contract` unchanged so Vercel Root Directory `frontend` continues deploying automatically.
2. **Auth Namespace Isolation:** Both backends expose `/auth/*` endpoints:
   - DXF Engine: `/auth/config`, `/auth/google`, `/auth/me`
   - Platform API: `/auth/login`, `/auth/register`, `/auth/otp/send`, `/auth/invite`, `/auth/oauth/google-callback`
   Route them under distinct API base URLs (`VITE_API_BASE` vs `VITE_PLATFORM_API_URL`) or behind `infra/nginx/planohub.conf` (`/dxf-api/` vs `/api/`).
3. **Migration Hygiene:** `platform-backend/migrations/` must contain **only** schema migration `.sql` files. Destructive maintenance scripts (such as `cleanup_data.sql`) belong in `platform-backend/scripts/sql/`.
4. **Metric vs Imperial Bridge (`DXF -> BOQ`):**
   - `DXF-Measure` `/analyze` reports wall volumes in `m³` / `ft³` and openings in `mm` / `m²` / counts.
   - `platform-backend` TN PWD SOR (`/api/estimation`) uses metric `Cu.m` and `Sq.m` directly.
   - `platform-backend` Builder Base Pricing (`/api/base-pricing`) expects `Cft` for 9" walls, `Sft` for 4.5" partition walls and windows, and `Nos` for doors (`1 m³ = 35.3147 Cft`, `1 m² = 10.7639 Sft`). Any automated DXF → BOQ bridge in `frontend/src/platform/bridge/` must enforce explicit UOM conversion.

## Root Coordinator Scripts (`package.json`)

- `npm run dev:dxf` — run Python FastAPI DXF backend (`:8000`)
- `npm run dev:platform` — run Node/Express platform backend (`:4000`)
- `npm run dev:frontend` — run React + Vite frontend (`:5173`)
- `npm run test:dxf` — run Python pytest suite
- `npm run typecheck:frontend` — run `openapi-typescript` contract check
- `npm run smoke:frontend` — run frontend smoke & Excel reconciliation tests
- `npm run build:frontend` / `npm run build:platform` — build production bundles
