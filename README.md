# DXF Wall Measurement Tool

Upload any DXF floor plan → get grouped wall measurements and net volume.

## Quick start

Windows (no Docker):

    copy .env.example .env
    # Add your ANTHROPIC_API_KEY to .env
    .\start-local.ps1

Docker (optional):

    cp .env.example .env
    # Add your ANTHROPIC_API_KEY to .env
    docker compose up --build

Open http://localhost:8000. Upload a .dxf file, set wall height, click Measure.

## How it works

1. **Local DXF parser** reads the file — zero API cost.
2. **Path B algorithm** pairs parallel wall-layer lines into face-pair primitives.
3. **Claude API** groups primitives into named wall runs (2 calls per file, ~$0.02).
4. **Python calculator** computes net volume (gross – openings) deterministically.

## Cost

~$0.018–$0.024 per DXF file on Sonnet 4.6. Volume math is free (local Python).

## Supported files

ASCII DXF (AC1015–AC1032, AutoCAD 2000–2018). Binary DWG not yet supported.
Layer conventions: any layer whose name contains "wall" (case-insensitive) is
treated as a wall layer. Layers containing "elevation" are excluded.

## Local development

Backend (run from the `backend/` directory so the flat imports resolve):

    cd backend
    pip install -r requirements.txt
    python -m pytest tests/ -v

PowerShell backend startup:

    $env:ANTHROPIC_API_KEY="<your_key>"
    python -m uvicorn main:app --reload --port 8000

Or use the launcher from repo root (starts backend + frontend in separate windows):

    .\start-local.ps1

Frontend (Vite dev server, proxies /analyze and /profiles to :8000):

    cd frontend
    npm install
    npm run dev    # http://localhost:5173

## Local sanity smoke (one command)

From repo root, run:

```powershell
./smoke-local.ps1
```

This runs: perf baseline refresh, backend hardening tests, frontend smoke fixture, and frontend build.

Useful options:

```powershell
# Skip perf baseline/guard (run only functional checks + frontend checks)
./smoke-local.ps1 -SkipPerf

# Keep perf checks but relax local multiplier (example)
./smoke-local.ps1 -PerfBudgetMultiplier 1.35
```
