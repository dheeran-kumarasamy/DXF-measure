# DXF-Measure Post-Reconstruction Validation & Baseline Audit

**Date:** 2026-12-09  
**Repository:** `/Users/sindhujachandrasekar/Documents/DXF-Measure`  
**Baseline Commit:** `b369180ce4512a5735d71e11c41c8f982cf78f94` (`b369180`) on branch `main`  
**Audit Scope:** Non-destructive post-reconstruction verification across Git baseline, file integrity, builds, test suites, skipped external-fixture dependencies, pre-existing failures, UI inspection/browser automation attempt, live backend API endpoints, and Anthropic integration. No application source code, tests, dependencies, persistence formats, or `RECONSTRUCTION_REPORT.md` were modified.

---

## 1. Git Baseline Verification

- **Current branch:** `main` (`* main`)
- **HEAD commit:** `b369180ce4512a5735d71e11c41c8f982cf78f94` — `Reconstruction baseline from COMPLETE_PROJECT_HANDOFF` (99 files, 33,208 insertions)
- **Working tree status prior to audit report creation:** `On branch main / nothing to commit, working tree clean` (`git diff --stat` empty)
- **Baseline preservation:** Verified untouched; no reset, amend, checkout, or remote push was performed.

---

## 2. File Integrity Status

Per [RECONSTRUCTION_REPORT.md](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/RECONSTRUCTION_REPORT.md) and `git show --stat b369180`:
- **Manifest coverage:** 98 of 99 original manifest files reconstructed and verified via exact byte-size and SHA-256 (`0` checksum mismatches; `0` missing binary assets).
- **Binary assets verified:** `_diag_out.txt` (1,028 bytes) and `_diag_recon_out.txt` (1,024 bytes).
- **Intentionally excluded file:** `.env` (1 file, redacted in handoff because it held live secrets; `.env.example` restored verbatim).
- **Repository state:** No unexplained modifications or extra tracked files relative to `b369180`. (Environment artifacts `.venv/`, `frontend/node_modules/`, `frontend/dist/`, `.pytest_cache/`, and `profiles/*.json` are excluded by `.gitignore`.)

---

## 3. Build Status

| Target | Command | Result | Notes |
|---|---|---|---|
| **Backend bytecode compile** | `.venv/bin/python -m compileall -q backend` | **PASSED** (exit `0`) | All Python modules compile cleanly on Python 3.14.3. |
| **Frontend contract typecheck** | `cd frontend && npm run typecheck:contract` (`tsc -p tsconfig.contract.json --noEmit`) | **PASSED** (exit `0`) | 0 TypeScript errors against `src/api/openapi.json` and `src/api/generated.ts`. |
| **Frontend production bundle** | `cd frontend && npx vite build` | **PASSED** (exit `0`, 9.81s) | 1,571 modules transformed → `dist/index.html` (0.74 kB), `dist/assets/index-CMTXYsM5.css` (16.83 kB), `dist/assets/index-eGjeuEFA.js` (534.66 kB). |
| **Frontend full `npm run build`** | `cd frontend && npm run build` | **FAILED at `gen:api-types`** (exit `1`) | `frontend/scripts/generate-api-types.mjs` invokes `process.env.PYTHON \|\| 'python'`, and bare `python` is not on macOS `PATH` (`/bin/sh: python: command not found`). Requires `PYTHON=../.venv/bin/python` (per `RECONSTRUCTION_REPORT.md`, running `gen:api-types` on macOS also rewrites `openapi.json` with LF instead of CRLF, so it was not re-run to preserve `b369180` bytes). |

---

## 4. Backend Test Results

Command: `.venv/bin/python -m pytest backend/tests -v --tb=short -rs`

- **Collected:** 161 items across 19 test files
- **Passed:** **125**
- **Skipped:** **34** (missing external DXF drawing fixtures)
- **Failed:** **2** (pre-existing mismatch in `backend/tests/test_volume_calculator.py`)
- **Warnings:** **1** (`httpx` `DeprecationWarning` in `test_compare_invalid_json_body_has_named_error_code` on `data="not-json"`)
- **Duration:** 9.37s

---

## 5. Frontend Test Results

Command: `cd frontend && npm run smoke:frontend` (`node ./scripts/smoke-frontend.mjs`)

- **Result:** **PASSED** (exit `0`, output: `frontend smoke passed`)
- **Coverage:** Validates `frontend/tests/fixtures/analyze.smoke.json` against the required `/analyze` schema keys and executes `downloadMeasurementExcel()` in [excelExport.js](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/src/excelExport.js) for both flat and legacy `{ geometry }` response shapes, verifying non-empty `.xlsx` generation.
- **Note:** `frontend/package.json` defines no Jest/Vitest unit test suite; runtime verification relies on `smoke:frontend` and `typecheck:contract`.

---

## 6. Skipped Tests and Their Dependencies

All **34 skipped tests** across **9 test files** check for external DXF files (defaulting to Windows path `C:\Users\230246\Downloads`) and skip cleanly when absent.

### Missing External DXF Files (7 Exact Filenames)

| Exact Filename | Default Expected Path | Env Override(s) | Purpose | Dependent Tests (Count) |
|---|---|---|---|---|
| `01. Base Drawing.dxf` | `C:\Users\230246\Downloads\01. Base Drawing.dxf` | `CANONICAL_BASE_DXF`, `DXF_SAMPLE_DIR`, `BASE_DXF` | Imperial base plan with legend, Compound Wall hatch, 14 wall runs (11 double, 2 single, 1 short pier), 12 columns (10 RC + 2 MS), 8 openings, and schedule. | `test_column_recursion.py` (1), `test_day1_golden_regression.py` (1), `test_day4_perf_guard.py` (1), `test_metric_fixes.py` (1), `test_real_walls.py` (4*), `test_v2_features.py` (1*), `test_v34_geometry.py` (1*) |
| `01.Base Drawing (With Measurement).dxf` | `C:\Users\230246\Downloads\01.Base Drawing (With Measurement).dxf` | `DXF_SAMPLE_DIR` | Variant of base drawing with measurement annotations (note: no space after `01.`). | `test_column_recursion.py::test_sample_column_counts[01.Base Drawing (With Measurement).dxf-10-2]` (1); also primary fallback candidate in `test_v2_features.py` and `test_v34_geometry.py` |
| `02. Ground Floor.dxf` | `C:\Users\230246\Downloads\02. Ground Floor.dxf` | `CANONICAL_GROUND_DXF`, `DXF_SAMPLE_DIR` | Imperial ground floor plan (13 Brickwall runs ~32.5 m, 10 columns, 9 openings); Day 1 invariants, Day 4 perf ceiling (`<= 8.0s`), no phantom Compound Wall. | `test_day1_golden_regression.py` (1), `test_day4_perf_guard.py` (2), `test_metric_fixes.py` (1), `test_real_walls.py` (1), `test_v34_geometry.py` (1) |
| `03. First Floor.dxf` | `C:\Users\230246\Downloads\03. First Floor.dxf` | `FIRST_FLOOR_DXF`, `DXF_SAMPLE_DIR` | Imperial first floor plan: 2 thickness groups (228.6 mm / 114.3 mm), west pier `line_id=9`, 10 windows including 6 column-bounded windows, no phantom Compound Wall. | `test_real_walls.py` (3), `test_v34_geometry.py` (1), `test_window_column_boundaries.py` (9) |
| `04. Second Floor.dxf` | `C:\Users\230246\Downloads\04. Second Floor.dxf` | `CANONICAL_SECOND_DXF`, `DXF_SAMPLE_DIR` | Imperial second floor plan (9 RC + 0 MS columns, non-empty sanity & perf budget). | `test_column_recursion.py` (1), `test_day1_golden_regression.py` (1), `test_day4_perf_guard.py` (1) |
| `04__Second_Floor.dxf` | `C:\Users\230246\Downloads\04__Second_Floor.dxf` | `SECOND_FLOOR_DXF`, `DXF_SAMPLE_DIR` | Same second-floor drawing expected with underscores in `test_second_floor_regression.py` (shared-face wall dedup on lines 97/98/99, phantom window filtering, `Door 4'` count). | `test_second_floor_regression.py` (2) |
| `DXF GROUND FLOOR PLAN.dxf` | `C:\Users\230246\Downloads\DXF GROUND FLOOR PLAN.dxf` | `DXF_SAMPLE_DIR` | Metric (`INSUNITS=4`) ground floor plan: 7 bare-polyline/solid columns, closed/open polyline wall perimeter tracing, 4 doors + ≥3 windows, `/analyze` volume check. | `test_metric_fixes.py::test_metric_ground_floor_acceptance_matrix` (1) |

*\*Note: `test_real_walls.py` gates `test_first_floor_*` and `test_ported_matches_reference` on `01. Base Drawing.dxf` first via `@requires_base`; `test_v34_geometry.py::test_no_phantom_compound_wall_on_other_sheets` gates on `_base_path()` first before checking `02. Ground Floor.dxf` / `03. First Floor.dxf` in the same directory.*

### Skipped Test Breakdown by File (Total = 34)

1. `backend/tests/test_column_recursion.py` (**3**): `test_sample_column_counts` (3 parametrized cases)
2. `backend/tests/test_day1_golden_regression.py` (**3**): `test_canonical_base_invariants`, `test_canonical_ground_invariants`, `test_canonical_second_floor_nonzero_sanity`
3. `backend/tests/test_day4_perf_guard.py` (**4**): `test_analyze_runtime_within_relative_budget` (3 cases), `test_ground_runtime_respects_absolute_sanity_ceiling`
4. `backend/tests/test_metric_fixes.py` (**3**): `test_metric_ground_floor_acceptance_matrix`, `test_golden_imperial_base_snapshot_stable`, `test_golden_imperial_ground_snapshot_stable`
5. `backend/tests/test_real_walls.py` (**6**): `test_base_drawing_13_walls`, `test_first_floor_two_thickness_groups`, `test_first_floor_recovers_west_pier_between_g10_g11`, `test_ported_matches_reference` (3 cases)
6. `backend/tests/test_second_floor_regression.py` (**2**): `test_wall_run_dedup_on_shared_face_line`, `test_opening_filters_remove_phantom_windows_keep_real_clusters_and_doors`
7. `backend/tests/test_v2_features.py` (**1**): `test_integration_v2_base`
8. `backend/tests/test_v34_geometry.py` (**3**): `test_integration_base_drawing`, `test_no_phantom_compound_wall_on_other_sheets` (2 cases)
9. `backend/tests/test_window_column_boundaries.py` (**9**): `test_first_floor_all_ten_windows_emitted`, `test_first_floor_recovered_window` (6 cases), `test_first_floor_four_existing_windows_unchanged`, `test_first_floor_no_column_fusion_rejections`

### Instructions for Supplying the Missing DXF Files

1. Place the 7 original `.dxf` files listed above into a local folder outside Git (for example, `~/dxf-samples/`).
   - If you only have one copy of `04. Second Floor.dxf`, either duplicate/symlink it as `04__Second_Floor.dxf` in the same folder or set `SECOND_FLOOR_DXF`.
2. Run pytest with `DXF_SAMPLE_DIR` and the canonical/floor environment variables pointing to those files:
   ```bash
   export DXF_SAMPLE_DIR="$HOME/dxf-samples"
   export CANONICAL_BASE_DXF="$DXF_SAMPLE_DIR/01. Base Drawing.dxf"
   export CANONICAL_GROUND_DXF="$DXF_SAMPLE_DIR/02. Ground Floor.dxf"
   export CANONICAL_SECOND_DXF="$DXF_SAMPLE_DIR/04. Second Floor.dxf"
   export FIRST_FLOOR_DXF="$DXF_SAMPLE_DIR/03. First Floor.dxf"
   export SECOND_FLOOR_DXF="$DXF_SAMPLE_DIR/04__Second_Floor.dxf"
   export BASE_DXF="$CANONICAL_BASE_DXF"
   .venv/bin/python -m pytest backend/tests -v
   ```
   *(Do not commit binary DXF files to the repository unless explicitly intended.)*

---

## 7. Two Existing Test Failures and Root Cause

Inspected [backend/volume_calculator.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/volume_calculator.py) and [backend/tests/test_volume_calculator.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/tests/test_volume_calculator.py).

### Failing Tests
1. **`test_opening_deduction_applied`** ([test_volume_calculator.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/tests/test_volume_calculator.py#L22-L36))
   - **Expected behaviour:** Deducts 1 door (`900 × 2100`) and 1 window (`1200 × 1200`) using the Brickwall wall thickness `229 mm`: `((900 × 2100) + (1200 × 1200)) × 229 × 1e-9 = 0.76257 → 0.763 m³`.
   - **Actual behaviour:** Returns `opening_deduction_total_m3 = 0.766` (`(3,330,000 × 230) × 1e-9 = 0.7659 → 0.766 m³`), failing `abs(0.766 - 0.763) < 0.001`.
2. **`test_dominant_thickness_used_for_openings`** ([test_volume_calculator.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/tests/test_volume_calculator.py#L49-L60))
   - **Expected behaviour:** With a 2,000 mm Brickwall (`229 mm`) and a 20,000 mm RC Wall (`152 mm`), the longer dominant wall's thickness (`152 mm`) is used for the 1,000 × 2,100 door: `1000 × 152 × 2100 × 1e-9 = 0.3192 → 0.319 m³`.
   - **Actual behaviour:** Returns `opening_deduction_total_m3 = 0.483` (`1000 × 230 × 2100 × 1e-9 = 0.483 m³`), failing `abs(0.483 - 0.319) < 0.001`.

### Root Cause & Assessment
- In [volume_calculator.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/volume_calculator.py#L42-L81), `calculate_net_volume()` computes `dom_thickness` from the longest wall group at lines 58–61 (`229.0` and `152.0` respectively), and lines 55–57 still document *"we deduct from the dominant (thickest/longest) wall thickness"*.
- However, lines 49–50 introduce `profile_default_thickness_mm: float = 230.0` and `default_thickness_mm: float = 230.0`, and lines 69–81 use `op.get("wall_thickness_mm")` → `profile_default_thickness_mm` (`230.0`) → `default_thickness_mm` (`230.0`), **never falling back to `dom_thickness`** for opening deductions (`dom_thickness` is only used as a wall-group fallback on line 91).
- Furthermore, a repo-wide search confirmed `wall_thickness_mm` is never populated on opening objects anywhere in `backend/`, so `main.py` ([lines 397–401](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/main.py#L397-L401)) and `test_metric_fixes.py` ([lines 50–55](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/tests/test_metric_fixes.py#L50-L55)) both rely on `profile_default_thickness_mm=230.0` and `deduction_thickness_source`.
- **Classification:** **Pre-existing codebase inconsistency between implementation and older unit tests.** `volume_calculator.py` was updated for the `profile_default_thickness_mm` / `deduction_thickness_source` model while `test_volume_calculator.py` (and the comment at lines 55–57) remained on the older `dom_thickness` specification. Left unmodified per audit rules.

---

## 8. Browser Validation Results

### Live Browser Execution Status: **BLOCKED**
- **Attempted action:** Started FastAPI (`uvicorn main:app --host 127.0.0.1 --port 8000`) and Vite (`npm run dev -- --host 127.0.0.1 --port 5173`), and invoked the `browser` automation subagent against `http://127.0.0.1:5173/`.
- **Exact block error:** `chrome_devtools` (`list_pages`) failed with:
  `Could not find DevToolsActivePort for chrome at /Users/sindhujachandrasekar/Library/Application Support/Google/Chrome/DevToolsActivePort` (`ENOENT: no such file or directory`).
- **Distinction:** Interactive DOM rendering, file picker upload in Chrome, interactive `PlanView` pan/zoom/search, client-side Blob downloads, and live viewport CSS overflow could **not** be executed in a real browser.

### Frontend Source Inspection Findings
Inspected `frontend/src/App.jsx`, `frontend/vite.config.js`, `frontend/src/excelExport.js`, and all components under `frontend/src/components/`:
- **Application loading & main dashboard ([App.jsx](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/src/App.jsx), [UploadZone.jsx](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/src/components/UploadZone.jsx)):** Renders `DXF Wall Measurement` header, drag-and-drop / click-to-browse `.dxf` dropzone, wall height numeric input + presets (`3000 mm (10′)`, `3353 mm (11′)`, `3658 mm (12′)`), and material profile `<select>` populated via `GET /profiles`.
- **DXF upload & analysis workflow:** `App.jsx` posts `multipart/form-data` (`file`, `wall_height_mm`, `profile_name`) to `/analyze` (proxied to `:8000` by `vite.config.js`), showing optimistic `grouping` / `classifying` phases before rendering `ResultsPanel`.
- **Wall & quantity extraction:** `ResultsPanel` renders `ReconciliationCard`, `LegendCard`, `WallTable` (per-run gross/net/column-deduction & source badges), `ColumnsTable` (per-instance RC/MS rows with coordinates & embedded status), `OpeningsTable` (nominal/measured width, height, source), `VolumeCard` (gross, opening deduction, optional RC column deduction, net volume in primary & alternate units), and `PlanView` (interactive SVG with pan/zoom, layer toggles, search/highlight, and `Download SVG`).
- **Profile management:** UI supports **selecting** a profile from `GET /profiles` in `UploadZone.jsx`; there is no UI form to create/edit/delete profiles (creation is backend API only via `POST /profiles`).
- **Comparison functionality ([ComparisonTable.jsx](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/src/components/ComparisonTable.jsx)):** Sends `POST /compare` with `{ analyze_result }` via `fetch`; renders summary badges, status filters, comparison table, and an SVG `ComparisonDiagram`.
- **Export functionality:** `Download Excel` calls `downloadMeasurementExcel(result)` in `excelExport.js` (multi-sheet `.xlsx` verified by `smoke:frontend`); `Download JSON` downloads `<name>.measurement.json` via Blob URL; `PlanView` exports `.svg`.
- **Error states:** `UploadZone` silently ignores non-`.dxf` files in `pick()`; `/analyze` HTTP errors surface `err?.response?.data?.detail || err?.message` in red; `/compare` HTTP errors surface `body.detail || HTTP <status>` inside `ComparisonTable`.
- **Responsive layout:** `UploadZone` (`sm:grid-cols-2`), `VolumeCard` (`sm:flex-row`), and `ResultsPanel` (`lg:grid-cols-[minmax(0,1fr)_420px]`) adapt across breakpoints. By inspection, `ComparisonTable` wraps its `<table>` in `overflow-x-auto`, whereas `ResultsPanel`'s top header bar lacks `flex-wrap` and `WallTable` / `ColumnsTable` / `OpeningsTable` / `LegendCard` use `overflow-hidden` without `overflow-x-auto` (potential horizontal clipping on narrow mobile screens `< 640px`).

---

## 9. API Validation Results

Tested live FastAPI (`127.0.0.1:8000`) directly and via Vite proxy (`127.0.0.1:5173`) using synthetic ASCII DXFs in scratch space (not substituted for missing external test fixtures):

| Endpoint | Test Case | Status | Observed Response / Verification |
|---|---|---|---|
| `GET /profiles` | Direct & Vite proxy | `200` | `{"profiles": ["default"]}` when `profiles/` has no `.json` files. Note: once a `.json` profile exists (e.g. `audit_tmp.json`), `GET /profiles` returns `["audit_tmp"]` without `"default"`, because `default` is an in-memory fallback in `material_profile.py` rather than a file. |
| `POST /profiles` | Missing `profile` field | `422` | Pydantic validation error (`Field required` at `body.profile`). |
| `POST /profiles` | Valid `{name, profile}` | `200` | `{"saved": "audit_tmp"}`; persisted to `profiles/audit_tmp.json` and listed in subsequent `GET /profiles` (temporary file removed after test). |
| `POST /analyze` | Non-DXF upload (`not_a_dxf.txt`) | `415` | `{"error": {"code": "unsupported_media_type", "message": "Only .dxf files are supported", "details": {"allowed_suffixes": [".dxf"]}}, "detail": "..."}` |
| `POST /analyze` | DXF with no wall layer (`empty_wall.dxf`) | `422` | `{"error": {"code": "no_wall_geometry", ...}, "detail": "No wall-layer geometry found..."}` |
| `POST /analyze` | Valid synthetic DXF (`smoke_audit.dxf`, `wall_height_mm=3000`) via Vite proxy | `200` | `schema_version: "2026-10-27.day2"`, `walls: 1`, `volume: {gross_m3: 5.52, net_m3: 5.52, deduction_m3: 0.0, deduction_thickness_source: "default_fallback", ...}`; all 23 contract keys present. |
| `POST /analyze` | Synthetic DXF with `reconcile=true`, no `ANTHROPIC_API_KEY` | `200` | Geometry output preserved; `reconciliation_report` populated (`total_entities_in_file: 4, entities_processed: 4`); `reconciliation.status == "failed"`, `render_format: "pdf"`, `model_used: "claude-opus-4-8"`, Anthropic auth error captured in `reconciliation.error` without failing the request. |
| `POST /compare` | Invalid JSON body | `400` | `{"error": {"code": "invalid_json_body", "message": "Request body must be JSON."}, ...}` |
| `POST /compare` | Missing `analyze_result` (`{}`) | `400` | `{"error": {"code": "missing_analyze_result", ...}, ...}` |
| `POST /compare` | Valid `analyze_result` via Vite proxy, no `ANTHROPIC_API_KEY` | `502` | `{"error": {"code": "compare_upstream_failed", "message": "ANTHROPIC_API_KEY is missing or is a placeholder. Set a valid key in your environment or .env file."}, ...}` |

*Note: All endpoints defined in [backend/main.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/main.py) (`POST /analyze`, `POST /compare`, `GET /profiles`, `POST /profiles`) were inspected and exercised.*

---

## 10. Anthropic Integration Status

Inspected [backend/llm_engine.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/llm_engine.py), [backend/comparison.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/comparison.py), [backend/vision_reconciler.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/vision_reconciler.py), [backend/main.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/main.py), and [.env.example](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/.env.example).

| Integration Point | Credential & Env Vars | Request Structure | Timeout Handling | Error Handling & Graceful Degradation (No Key) |
|---|---|---|---|---|
| **1. Quarantined Schedule Text Fallback** (`llm_engine.parse_schedule_with_llm`, called from `/analyze` only if deterministic `parse_opening_schedule` returns `[]` AND `"schedule"` appears in `dxf.texts`) | Reads `os.environ.get("ANTHROPIC_API_KEY")`; treats empty or `"sk-ant-..."` as absent. Model: `LLM_MODEL` (default `claude-sonnet-4-6`). Max tokens: `LLM_MAX_TOKENS` (default `2048`). | Sends `temperature=0`, `SCHEDULE_SYSTEM` prompt, and JSON `{"text_fragments": lines[:400]}` (raw text only, no geometry) via `client.messages.create(...)` off-thread (`asyncio.to_thread`). | `LLM_TIMEOUT_S` (default `60`s) passed to `Anthropic(api_key=..., timeout=LLM_TIMEOUT)`. | **Fully graceful:** Returns `[]` on missing/placeholder key, missing SDK, API/timeout exception, or invalid JSON. Never raises; `/analyze` succeeds with `schedule.source = "none"`. |
| **2. Geometry vs Schedule Comparison** (`comparison.run_comparison`, called by `POST /compare`) | `_get_client()` reads `ANTHROPIC_API_KEY`; rejects empty, `"sk-ant-..."`, or `"sk-ant-api03-REPLACE..."`. Model: `CLAUDE_MODEL` (default `claude-sonnet-4-6`). | Sends `COMPARE_SYSTEM` + `COMPARE_USER_TEMPLATE` with distilled `geometry_data` and `schedule_data` (`max_tokens=4096`) via `client.messages.create(...)` off-thread. | **No explicit timeout configured** on `Anthropic(api_key=key)` or `messages.create(...)` (relies on SDK default). | **Controlled failure:** Raises `RuntimeError`, mapped by `/compare` to HTTP `502` (`compare_upstream_failed`) with `detail` message surfaced cleanly by `ComparisonTable.jsx`. Core `/analyze` workflow is unaffected. |
| **3. Advisory Vision Reconciliation** (`vision_reconciler.reconcile`, called by `/analyze` only when `reconcile=true`) | `anthropic.Anthropic(api_key=api_key)` (`None` delegates to `ANTHROPIC_API_KEY` env var). Model: `CLAUDE_MODEL` (default **`claude-opus-4-8`**). | Renders `ParsedDXF` to PDF (preferred, `document`/base64) or PNG fallback (`image`/base64) via `matplotlib`, plus compact JSON counts summary (`max_tokens=1024`). | `timeout_seconds=60` passed as `timeout=timeout` to `client.messages.create(...)`. | **Fully graceful:** Catches all exceptions and returns `ReconciliationReport(status="failed", error=...)` (or `"skipped"` if renderer unavailable) while preserving the authoritative geometry result in HTTP `200`. |

*(Note: `start-local.ps1` line 42 contains an outdated warning claiming `/analyze` will error without `ANTHROPIC_API_KEY`; in the actual code, `/analyze` is deterministic at `$0` and does not require an API key.)*

---

## 11. Remaining Manual Actions

1. **Supply the 7 external DXF sample files** (`01. Base Drawing.dxf`, `01.Base Drawing (With Measurement).dxf`, `02. Ground Floor.dxf`, `03. First Floor.dxf`, `04. Second Floor.dxf`, `04__Second_Floor.dxf`, `DXF GROUND FLOOR PLAN.dxf`) and re-run `pytest` with `DXF_SAMPLE_DIR` / canonical env vars to execute the 34 skipped regression and performance tests.
2. **Enable Chrome remote debugging** (`chrome://inspect/#remote-debugging`, generating `~/Library/Application Support/Google/Chrome/DevToolsActivePort`) and run live interactive UI/responsive/export checks in Chrome against `http://127.0.0.1:5173/`.
3. **Configure `.env` with a valid `ANTHROPIC_API_KEY`** (do not commit `.env`) if testing live `/compare`, `reconcile=true` vision cross-checks, or LLM schedule-text fallback. *(Also confirm `CLAUDE_MODEL` is set to an active model ID, since `vision_reconciler.py` defaults to `claude-opus-4-8` when unset.)*
4. **Decide (in a future change outside this baseline audit) how to resolve the `volume_calculator.py` vs `test_volume_calculator.py` mismatch** — i.e., whether opening deduction without per-opening `wall_thickness_mm` should fall back to `dom_thickness` or `profile_default_thickness_mm`.
5. **Optional environment ergonomics:** On macOS, pass `PYTHON=../.venv/bin/python` when invoking `npm run build` / `npm run gen:api-types` in `frontend/`.

---

## 12. Overall Reconstruction Confidence

**Confidence Level: HIGH (for source & deterministic core), with 3 explicit runtime/environment gaps.**

- **Verified solid:** Git baseline `b369180` is clean and intact; 98/98 exported files match SHA-256 and byte counts; Python compilation, TypeScript contract check, Vite production build, frontend smoke test, 125 backend unit/API tests, and live FastAPI + Vite proxy smoke tests all pass.
- **Known pre-existing baseline defect (preserved):** 2 deterministic failures in `test_volume_calculator.py` accurately reproduce the pre-existing `dom_thickness` vs `profile_default_thickness_mm` discrepancy in the original codebase.
- **Unverified runtime surfaces (external dependencies):** 34 fixture-dependent DXF tests, live Chrome DevTools browser rendering, and live Anthropic API responses could not be executed in this environment due to missing external DXF drawings, disabled Chrome remote debugging, and absent `ANTHROPIC_API_KEY`.
