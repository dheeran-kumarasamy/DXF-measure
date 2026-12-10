# DXF-Measure Developer Setup Guide (macOS)

**Baseline Commit:** `b369180` (`main`)  
**Verified Environment:** macOS (Darwin), Python 3.14.3 (`.venv`), Node.js v24.13.0 / npm

---

## 1. Python Virtual Environment (`.venv`)

### What Was Fixed for Local macOS Usage
- `.venv` was originally created when the repository lived at `/Users/sindhujachandrasekar/Downloads/RECONSTRUCTED_PROJECT/.venv` and was later moved to `/Users/sindhujachandrasekar/Documents/DXF-Measure/.venv`.
- Hardcoded `VIRTUAL_ENV` and wrapper script shebang paths inside `.venv/bin/activate*`, `.venv/bin/pip*`, `.venv/bin/httpx*`, `.venv/bin/idna`, and `.venv/pyvenv.cfg` still pointed to the old location, causing `source .venv/bin/activate` to prepend a non-existent directory to `PATH`.
- Those untracked `.venv` files were updated to `/Users/sindhujachandrasekar/Documents/DXF-Measure/.venv` without touching any application source code.

### Activating the Environment
```bash
source .venv/bin/activate
python --version   # Python 3.14.3 (.venv/bin/python)
```

---

## 2. Frontend Build & Checks (Task 1)

### Root Cause of the Earlier `npm run build` Failure
`frontend/package.json` defines:
```json
"build": "npm run gen:api-types && npm run typecheck:contract && vite build"
```
`frontend/scripts/generate-api-types.mjs` executes `process.env.PYTHON || 'python'`. On macOS without an active `.venv`, `python` is not on `PATH` (only `python3` exists globally), causing `/bin/sh: python: command not found`.

### Verified Working Build Commands
Run **either** with `.venv` activated:
```bash
source .venv/bin/activate
cd frontend
npm run build
```
**Or** explicitly without activating `.venv`:
```bash
cd frontend
PYTHON=../.venv/bin/python npm run build
```

> **macOS Line-Ending Note for `openapi.json`:** Running `npm run gen:api-types` rewrites `frontend/src/api/openapi.json` with LF (`\n`) line endings instead of the CRLF (`\r\n`) baseline committed in `b369180` (JSON content and `generated.ts` remain identical). If you only want to verify types and build `frontend/dist/` without dirtying `openapi.json`, run:
> ```bash
> cd frontend
> npm run typecheck:contract && npx vite build
> ```
> Or restore `openapi.json` after `npm run build`:
> ```bash
> git checkout -- frontend/src/api/openapi.json
> ```

### Frontend Smoke Check
```bash
cd frontend
npm run smoke:frontend
```

---

## 3. Running Backend and Frontend Locally

Start the FastAPI backend from the **repository root** (so `PROFILES_DIR=./profiles` resolves to `./profiles` and `PYTHONPATH=backend` resolves flat backend imports):

```bash
# Terminal 1 — FastAPI backend (:8000)
PYTHONPATH=backend .venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

```bash
# Terminal 2 — Vite dev server (:5173, proxies /analyze, /compare, /profiles -> :8000)
cd frontend
npm run dev -- --host 127.0.0.1 --port 5173
```

Open `http://127.0.0.1:5173/` in your browser.

---

## 4. Running Backend Tests & Supplying External DXF Fixtures (Task 2)

### Default Test Run (Without External DXFs)
```bash
.venv/bin/python -m pytest backend/tests -v
```
Expected baseline without external DXFs: `125 passed, 34 skipped, 2 failed` (the 2 failures in `test_volume_calculator.py` are documented in [VOLUME_CALCULATOR_DECISION.md](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/VOLUME_CALCULATOR_DECISION.md)).

### Using an External DXF Fixture Directory
[backend/tests/conftest.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/tests/conftest.py) configures pytest before test module collection so you can point all 9 fixture-gated test files at a single local directory **without modifying any existing test files**:

```bash
# Option A: pytest CLI flag
.venv/bin/python -m pytest backend/tests -v --dxf-sample-dir=/path/to/dxf-fixtures

# Option B: environment variable
DXF_SAMPLE_DIR=/path/to/dxf-fixtures .venv/bin/python -m pytest backend/tests -v
```

`conftest.py` uses `os.environ.setdefault(...)` to populate `CANONICAL_BASE_DXF`, `CANONICAL_GROUND_DXF`, `CANONICAL_SECOND_DXF`, `FIRST_FLOOR_DXF`, `SECOND_FLOOR_DXF`, and `BASE_DXF` from the supplied directory, while preserving any explicit per-file overrides you set manually.

---

## 5. Environment Variables & Anthropic Configuration (Task 4)

Inspecting [.env.example](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/.env.example) and all `os.environ` lookups in `backend/`:

### Variable Reference

| Variable | Required? | Default in Code | Used By | Purpose |
|---|---|---|---|---|
| `ANTHROPIC_API_KEY` | **Optional** (required only for AI features) | `""` (empty) | `comparison.py`, `llm_engine.py`, `vision_reconciler.py` | Anthropic API authentication key. Core `/analyze` runs deterministically at `$0` without it. |
| `CLAUDE_MODEL` | Optional | `claude-sonnet-4-6` (`comparison.py`); `claude-opus-4-8` (`vision_reconciler.py`) | `comparison.py`, `vision_reconciler.py` | Active Claude model ID for `/compare` and `reconcile=true` vision cross-check. |
| `LLM_MODEL` | Optional | `claude-sonnet-4-6` | `llm_engine.py` | Active Claude model ID for quarantined MTEXT opening-schedule fallback. |
| `LLM_TIMEOUT_S` | Optional | `60` | `llm_engine.py` | Timeout (seconds) for schedule-text LLM fallback calls. |
| `LLM_MAX_TOKENS` | Optional | `2048` | `llm_engine.py` | Max output tokens for schedule-text LLM fallback. |
| `PROFILES_DIR` | Optional | `./profiles` | `main.py` | Directory where saved material profile JSON files are stored. |
| `MAX_FILE_SIZE_MB` | Optional | `50` | `main.py` | Maximum DXF upload size in MiB for `POST /analyze`. |
| `DXF_SAMPLE_DIR` | Optional (tests) | `C:\Users\230246\Downloads` | `conftest.py` & sample-gated tests | External directory holding the 7 original `.dxf` test fixtures. |
| `CANONICAL_BASE_DXF`, `CANONICAL_GROUND_DXF`, `CANONICAL_SECOND_DXF`, `BASE_DXF`, `FIRST_FLOOR_DXF`, `SECOND_FLOOR_DXF` | Optional (tests/perf) | Derived from `DXF_SAMPLE_DIR` via `conftest.py` | `test_day1_golden_regression.py`, `test_day4_perf_guard.py`, `test_v2_features.py`, `test_v34_geometry.py`, `test_window_column_boundaries.py`, `test_second_floor_regression.py`, `benchmark_analyze_perf.py` | Per-file DXF path overrides. |
| `PERF_BASELINE_JSON`, `PERF_BASELINE_OUT`, `PERF_GUARD_ITERATIONS`, `PERF_GUARD_WARMUP`, `PERF_BUDGET_MULTIPLIER`, `PERF_GROUND_CEILING_SEC`, `GROUND_CEILING_SEC`, `PERF_ITERATIONS`, `PERF_WARMUP` | Optional (perf) | `.baselines/perf_day4.json`, `3`, `1`, `1.25`, `8.0` | `test_day4_perf_guard.py`, `benchmark_analyze_perf.py` | Controls Day-4 performance guard thresholds and benchmarking iterations. |

### Safe Local `.env` Template
Create a local `.env` file in the repository root (already listed in `.gitignore` — **never commit `.env`**):

```dotenv
# Required ONLY for /compare, reconcile=true vision cross-check, and LLM schedule fallback.
# Leave unset or placeholder if using deterministic geometry measurement only.
ANTHROPIC_API_KEY=sk-ant-api03-REPLACE_WITH_YOUR_KEY

# Set an active Claude model ID for both /compare + vision_reconciler (CLAUDE_MODEL)
# and llm_engine schedule fallback (LLM_MODEL).
# Note: vision_reconciler.py defaults to claude-opus-4-8 if CLAUDE_MODEL is unset.
CLAUDE_MODEL=claude-sonnet-4-6
LLM_MODEL=claude-sonnet-4-6
LLM_TIMEOUT_S=60
LLM_MAX_TOKENS=2048

# Local storage & upload limits
PROFILES_DIR=./profiles
MAX_FILE_SIZE_MB=50

# Optional external DXF test fixture directory
# DXF_SAMPLE_DIR=/Users/<you>/dxf-samples
```

### Loading `.env` on macOS
`backend/main.py` reads `os.environ` directly and does **not** invoke `python-dotenv`. Before launching `uvicorn` on macOS/zsh, export your `.env` into the shell session:
```bash
set -a
source .env
set +a
PYTHONPATH=backend .venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

> **Note:** Check active model IDs in your Anthropic Console / API docs (`https://docs.anthropic.com/en/docs/about-claude/models`) and set `CLAUDE_MODEL` explicitly so `vision_reconciler.py` does not fall back to `claude-opus-4-8`.

---

## 6. Chrome Remote Debugging Setup for Browser Validation (Task 3)

Live browser automation requires Google Chrome's remote debugging port (`DevToolsActivePort` at `~/Library/Application Support/Google/Chrome/DevToolsActivePort`). To enable it on macOS:

1. **In your running Chrome browser (recommended):**
   - Navigate to `chrome://inspect/#remote-debugging`
   - Enable remote debugging / port forwarding so Chrome writes `DevToolsActivePort`.
2. **Or launch a separate Chrome instance with remote debugging enabled:**
   ```bash
   /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
     --remote-debugging-port=9222 \
     --user-data-dir="$HOME/.chrome-devtools-profile"
   ```
3. Confirm `http://127.0.0.1:5173/` opens while FastAPI (`:8000`) and Vite (`:5173`) are running, then re-run browser validation.
