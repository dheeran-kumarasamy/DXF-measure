# Deployment Guide — Vercel Frontend + Docker Backend + Google Login

This guide walks through deploying **DXF-Measure** with:
- **Frontend:** Vercel (`frontend/`, React + Vite)
- **Backend:** Railway, Render, or Fly.io (`Dockerfile`, FastAPI on Docker — supports 50 MB DXF uploads and persistent `/app/profiles` storage)
- **Authentication:** Google Sign-In (`GOOGLE_CLIENT_ID` verified server-side by `backend/auth.py` with optional `ALLOWED_EMAILS` / `ALLOWED_DOMAINS`)
- **Custom Domain:** `https://measure.yourdomain.com` (frontend) + `https://api.yourdomain.com` (backend)

---

## 1. Create a Google OAuth 2.0 Web Client ID

1. Open [Google Cloud Console](https://console.cloud.google.com/) → select/create a project.
2. Go to **Google Auth Platform** (or **APIs & Services → OAuth consent screen**):
   - User Type: **External** (or **Internal** if restricting to one Google Workspace org).
   - App name: `DXF Wall Measurement`, User support email & Developer contact email.
3. Go to **Clients → Create Client → Web application**:
   - **Authorized JavaScript origins** (add every URL where the frontend runs, no trailing slashes):
     - `http://127.0.0.1:5173` (local dev)
     - `http://localhost:5173` (local dev)
     - `https://<your-project>.vercel.app` (Vercel preview/production URL)
     - `https://measure.yourdomain.com` (your custom domain)
   - Leave **Authorized redirect URIs** empty (Google Identity Services credential flow posts directly to your page JS callback).
4. Copy the generated **Client ID** (`xxxxxxxx.apps.googleusercontent.com`). *(No Client Secret is needed for Google ID token verification.)*

---

## 2. Deploy the FastAPI Backend (Render / Railway / Fly.io)

### Option A: Render (using included `render.yaml`)
1. Push your repo to GitHub (`main` branch).
2. In Render, choose **New → Blueprint** and connect `dheeran-kumarasamy/DXF-measure`.
3. Render detects [render.yaml](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/render.yaml), builds [Dockerfile](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/Dockerfile), mounts a 1 GB persistent disk at `/app/profiles`, and checks `/health`.
4. Fill in the prompted environment variables (`GOOGLE_CLIENT_ID`, `CORS_ORIGINS`, optional `ALLOWED_EMAILS` / `ALLOWED_DOMAINS`, optional `ANTHROPIC_API_KEY`).

### Option B: Railway or Fly.io
1. Create a new service from `dheeran-kumarasamy/DXF-measure` using [Dockerfile](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/Dockerfile).
2. Attach a persistent volume mounted at `/app/profiles`.
3. Set environment variables:
   - `PROFILES_DIR=/app/profiles`
   - `MAX_FILE_SIZE_MB=50`
   - `GOOGLE_CLIENT_ID=<your-google-client-id>`
   - `AUTH_REQUIRED=true`
   - `AUTH_SECRET=<random-64-char-hex>` *(generate with `openssl rand -hex 32`)*
   - `CORS_ORIGINS=https://<your-project>.vercel.app,https://measure.yourdomain.com`
   - Optional access restrictions:
     - `ALLOWED_EMAILS=you@gmail.com,teammate@gmail.com`
     - `ALLOWED_DOMAINS=yourcompany.com`
   - Optional AI comparison/reconciliation:
     - `ANTHROPIC_API_KEY=<your-key>`
     - `CLAUDE_MODEL=claude-sonnet-4-6`
     - `LLM_MODEL=claude-sonnet-4-6`
4. Verify `https://<your-backend-host>/health` returns `{"status":"ok"}` and `GET /auth/config` returns `{"auth_enabled":true,"google_client_id":"..."}`.

---

## 3. Deploy the Frontend on Vercel

1. In [Vercel](https://vercel.com/), click **Add New → Project** and import `dheeran-kumarasamy/DXF-measure`.
2. Set **Root Directory** to `frontend`.
   - [frontend/vercel.json](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/vercel.json) automatically sets:
     - Build Command: `npm run typecheck:contract && npx vite build`
     - Output Directory: `dist`
     - SPA Rewrite: `/(.*) → /index.html`
3. Add Environment Variable in Vercel Project Settings:
   - `VITE_API_BASE` = `https://api.yourdomain.com` *(or your Render/Railway backend URL, without a trailing slash)*.
4. Deploy. Open the `.vercel.app` URL and verify the Google Sign-In screen appears.

---

## 4. Connect Your Custom Domain & HTTPS

1. **Frontend domain (`measure.yourdomain.com` or `yourdomain.com`) on Vercel:**
   - Vercel Project → **Settings → Domains** → add `measure.yourdomain.com`.
   - Add the `CNAME` record (e.g. `measure → cname.vercel-dns.com`) or `A` record at your DNS provider.
2. **Backend subdomain (`api.yourdomain.com`) on Render / Railway / Fly.io:**
   - Backend service → **Custom Domains** → add `api.yourdomain.com` and add its `CNAME` record in DNS.
3. **Update Env Vars After Adding Domains:**
   - In Vercel: update `VITE_API_BASE=https://api.yourdomain.com` and redeploy (`Vite` bakes `VITE_*` vars at build time!).
   - In Backend host: update `CORS_ORIGINS=https://measure.yourdomain.com,https://<your-project>.vercel.app`.
   - In Google Cloud Console: confirm `https://measure.yourdomain.com` is listed in **Authorized JavaScript origins** (changes can take ~5 minutes to propagate).

---

## 5. Testing Google Login Locally

```bash
export GOOGLE_CLIENT_ID="<your-client-id>"
export AUTH_SECRET="$(openssl rand -hex 32)"
export CORS_ORIGINS="http://127.0.0.1:5173,http://localhost:5173"
PYTHONPATH=backend .venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
```
In a second terminal:
```bash
cd frontend && npm run dev -- --host 127.0.0.1 --port 5173
```
Open `http://127.0.0.1:5173/` and sign in with Google.
