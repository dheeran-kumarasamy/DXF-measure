# Voroa & Custom Domain Deployment Guide (`planohub.in`)

This repository deploys the **Pragmatic Hybrid** stack with **all backend services on Voroa**, **PostgreSQL on Voroa**, and the **React frontend** either on Vercel (initial trial) or Voroa (`frontend/Dockerfile`).

---

## 1. Architecture on `planohub.in`

| Component | Source | Port | Storage / Volume | Recommended Hostname |
|---|---|---|---|---|
| **DXF Engine API** (FastAPI) | Root [Dockerfile](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/Dockerfile) | `8000` | `/app/profiles` | `dxf-api.planohub.in` |
| **Platform API** (Express + PG) | [platform-backend/Dockerfile](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/platform-backend/Dockerfile) | `4000` | `/app/uploads`, `/app/data` | `api.planohub.in` |
| **PostgreSQL (>= 13)** | Voroa Managed Postgres | `5432` | Managed DB disk | Internal / private URL |
| **Frontend SPA** (React + Vite) | [frontend/vercel.json](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/vercel.json) or [frontend/Dockerfile](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/Dockerfile) | `80` / CDN | Static | `planohub.in` |

---

## 2. Google OAuth 2.0 Setup (Shared SSO)

1. In [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services → Credentials → OAuth 2.0 Web Client**:
   - Add **Authorized JavaScript origins**:
     - `http://localhost:5173`
     - `http://127.0.0.1:5173`
     - `https://planohub.in`
     - `https://www.planohub.in`
     - `https://<your-vercel-domain>.vercel.app` (during Vercel trial)
   - Copy the **Client ID** (`GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_ID`).

---

## 3. Provision Voroa PostgreSQL & Seed Reference Data

1. Create a PostgreSQL >= 13 database on Voroa (e.g. `construction_db`) and copy `DATABASE_URL`.
2. Verify `platform-backend` starts and applies migrations `001`–`036` (`npm run migrate` runs automatically in `platform-backend/Dockerfile`).
3. Run one-time reference & admin seeds against `DATABASE_URL` in this exact order:
   ```bash
   cd platform-backend
   npx ts-node-dev --transpile-only src/scripts/seed.ts
   npx ts-node-dev --transpile-only src/scripts/seedSOR.ts
   ADMIN_EMAIL=admin@planohub.in ADMIN_PASSWORD='<strong-password>' npx ts-node-dev --transpile-only src/scripts/seedAdmin.ts
   ```
   *(If compiled in production container without devDeps, run migrations + seeds from a build shell or CI job with `DATABASE_URL` exported.)*

---

## 4. Deploy Backends on Voroa

### A. DXF Measurement Service (`Dockerfile`)
- Mount persistent disk at `/app/profiles`.
- Set environment variables:
  - `PROFILES_DIR=/app/profiles`
  - `MAX_FILE_SIZE_MB=50`
  - `GOOGLE_CLIENT_ID=<shared-google-client-id>`
  - `AUTH_REQUIRED=true`
  - `AUTH_SECRET=<openssl-rand-hex-32>`
  - `CORS_ORIGINS=https://planohub.in,https://www.planohub.in`
  - `ANTHROPIC_API_KEY=<optional-key>`
- Verify `GET https://dxf-api.planohub.in/health` returns `{"status":"ok"}`.

### B. Platform Domain Service (`platform-backend/Dockerfile`)
- Mount persistent disk at `/app/uploads` (and `/app/data` if enabling scrapers).
- Set environment variables (see [platform-backend/.env.example](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/platform-backend/.env.example)):
  - `NODE_ENV=production`
  - `PORT=4000`
  - `DATABASE_URL=<voroa-postgres-url>` *(append `?sslmode=disable` if internal private network uses plaintext, or `?sslmode=require` if TLS)*
  - `JWT_SECRET=<openssl-rand-hex-32>` *(required in production — server fails fast if unset)*
  - `GOOGLE_CLIENT_ID=<same-shared-google-client-id>`
  - `CORS_ORIGINS=https://planohub.in,https://www.planohub.in`
  - `CORS_ALLOW_VERCEL_PREVIEWS=true` *(set `false` once moved off Vercel)*
  - `FRONTEND_URL=https://planohub.in`
  - `UPLOAD_ROOT=/app/uploads`
  - `ENABLE_SCRAPER_CRON=false` *(enable only when persistent `/app/data` disk & memory are sized)*
  - `GEMINI_API_KEY=<rotated-new-gemini-key>` *(never reuse keys from external `.env.example`)*
  - `BREVO_API_KEY=<your-brevo-v3-api-key>`
- Verify `GET https://api.planohub.in/health` and `GET https://api.planohub.in/health/email`.

---

## 5. Frontend Configuration & Cutover

### Option A: During Vercel Trial
- Vercel **Root Directory**: `frontend`
- Vercel Environment Variables:
  - `VITE_API_BASE=https://dxf-api.planohub.in`
  - `VITE_PLATFORM_API_URL=https://api.planohub.in`
  - `VITE_GOOGLE_CLIENT_ID=<shared-google-client-id>`

### Option B: Move Frontend to Voroa
1. Build [frontend/Dockerfile](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/Dockerfile) with `VITE_API_BASE`, `VITE_PLATFORM_API_URL`, and `VITE_GOOGLE_CLIENT_ID` (or route everything behind [infra/nginx/planohub.conf](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/infra/nginx/planohub.conf) using `VITE_API_BASE=/dxf-api` and blank `VITE_PLATFORM_API_URL`).
2. Update GoDaddy DNS (`A`/`CNAME` records) to point `planohub.in`, `dxf-api.planohub.in`, and `api.planohub.in` at Voroa.
