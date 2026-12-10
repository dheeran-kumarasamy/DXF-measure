# Remaining Validation Checklist

**Baseline Commit:** `b369180` (`main`)  
**Last Updated:** 2026-12-10

This checklist tracks validation items that could **not** be executed in the current local environment due to missing external fixtures, disabled Chrome remote debugging, or absent API credentials. Items inspected only in source code are explicitly kept separate from runtime-verified items.

---

## 1. Original DXF Test Fixtures (34 Skipped Backend Tests)

### Workspace Search Result
- Searched the entire `/Users/sindhujachandrasekar/Documents/DXF-Measure` workspace (`find . -maxdepth 4 -iname "*.dxf" ...`): **0 `.dxf` files found**. None of the seven original sample DXF files exist anywhere in the repository.

### Precise File Transfer Checklist
Transfer the following **7 files** into a local directory outside the repo (for example, `~/dxf-samples/`):

- [ ] `01. Base Drawing.dxf` *(used by `test_column_recursion.py`, `test_day1_golden_regression.py`, `test_day4_perf_guard.py`, `test_metric_fixes.py`, `test_real_walls.py`, `test_v2_features.py`, `test_v34_geometry.py`)*
- [ ] `01.Base Drawing (With Measurement).dxf` *(note: no space after `01.`; used by `test_column_recursion.py`, `test_v2_features.py`, `test_v34_geometry.py`)*
- [ ] `02. Ground Floor.dxf` *(used by `test_day1_golden_regression.py`, `test_day4_perf_guard.py`, `test_metric_fixes.py`, `test_real_walls.py`, `test_v34_geometry.py`)*
- [ ] `03. First Floor.dxf` *(used by `test_real_walls.py`, `test_v34_geometry.py`, `test_window_column_boundaries.py` — 9 tests)*
- [ ] `04. Second Floor.dxf` *(used by `test_column_recursion.py`, `test_day1_golden_regression.py`, `test_day4_perf_guard.py`)*
- [ ] `04__Second_Floor.dxf` *(underscore variant expected by `test_second_floor_regression.py`; if identical to `04. Second Floor.dxf`, duplicate/symlink it as `04__Second_Floor.dxf` — `conftest.py` also falls back to `04. Second Floor.dxf` if `04__Second_Floor.dxf` is absent)*
- [ ] `DXF GROUND FLOOR PLAN.dxf` *(metric drawing `INSUNITS=4` used by `test_metric_fixes.py::test_metric_ground_floor_acceptance_matrix`)*

### Verification Command Once Transferred
[backend/tests/conftest.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/tests/conftest.py) is configured so a single `--dxf-sample-dir` option (or `DXF_SAMPLE_DIR` env var) routes all 9 fixture-gated test files to your local folder without editing existing tests:

```bash
.venv/bin/python -m pytest backend/tests -v --dxf-sample-dir="$HOME/dxf-samples"
```

- [ ] Confirm the 34 previously skipped tests execute and pass.

---

## 2. Live Browser UI Validation (Currently Blocked)

### Current Status
- Backend (`127.0.0.1:8000`) and frontend (`127.0.0.1:5173`) started cleanly, and browser automation was attempted twice.
- **Blocked:** `chrome_devtools` could not connect because `/Users/sindhujachandrasekar/Library/Application Support/Google/Chrome/DevToolsActivePort` does not exist (`ENOENT: no such file or directory`).
- **UI functionality has NOT been runtime-verified in a live browser** (only frontend build, `smoke:frontend`, API proxy calls, and source inspection were completed).

### Setup Required Before Re-Running
- [ ] Start Google Chrome on macOS and enable remote debugging via `chrome://inspect/#remote-debugging` (confirm `~/Library/Application Support/Google/Chrome/DevToolsActivePort` exists).
- [ ] Start backend (`PYTHONPATH=backend .venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000`) and frontend (`cd frontend && npm run dev -- --host 127.0.0.1 --port 5173`).

### Browser Verification Steps
- [ ] Load `http://127.0.0.1:5173/` and confirm zero console/page errors.
- [ ] Verify non-`.dxf` rejection and `422 no_wall_geometry` error banner rendering in `UploadZone`.
- [ ] Upload a valid `.dxf` (ideally `01. Base Drawing.dxf` once transferred), test height presets (`3000`/`3353`/`3658 mm`) and profile dropdown (`GET /profiles`), and run `Measure`.
- [ ] Verify rendered `ReconciliationCard`, `LegendCard`, `WallTable`, `ColumnsTable`, `OpeningsTable`, `VolumeCard`, and `ComparisonTable`.
- [ ] Verify interactive `PlanView` SVG (pan, zoom, layer toggles, search/row-click highlight, `Download SVG`).
- [ ] Verify `UnitToggle` (`ft·in` ↔ `metric`) updates dimensions, lengths, and volumes.
- [ ] Verify `Download Excel` (`.xlsx`) and `Download JSON` (`.measurement.json`) browser downloads.
- [ ] Verify desktop (`~1280×800`) and mobile (`~375×812`) responsive layout (specifically check `WallTable`, `ColumnsTable`, `OpeningsTable`, `LegendCard`, and `ResultsPanel` header wrapping for horizontal overflow).

---

## 3. Live Anthropic API Validation (Requires Valid `ANTHROPIC_API_KEY`)

Currently verified only with missing/absent API key (confirming graceful error/fallback behavior). Once `.env` has a valid `ANTHROPIC_API_KEY` and active `CLAUDE_MODEL` / `LLM_MODEL` (see [DEVELOPER_SETUP_GUIDE.md](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/DEVELOPER_SETUP_GUIDE.md)):

- [ ] Test `POST /compare` via UI (`Run Comparison` button) and verify structured comparison table + `ComparisonDiagram` SVG render (`200 OK`).
- [ ] Test `POST /analyze` with form field `reconcile=true` and verify `reconciliation.status == "completed"`, `render_format`, and `discrepancy_flags` advisory output.
- [ ] Test `llm_engine.parse_schedule_with_llm` fallback on a DXF containing `"schedule"` MTEXT that the deterministic positional parser cannot parse (`schedule.source == "llm_text_parse"`).

---

## 4. Volume Calculator Discrepancy Decision

- [ ] Review [VOLUME_CALCULATOR_DECISION.md](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/VOLUME_CALCULATOR_DECISION.md) and decide whether opening deductions without per-opening `wall_thickness_mm` should use **Option 1 (dominant wall thickness)** or **Option 2 (profile default thickness)** so the 2 failing tests in `backend/tests/test_volume_calculator.py` can be resolved cleanly.

---

## 5. Non-macOS / Container Execution (Optional)

- [ ] Build and smoke-test `docker compose up --build` (verified by inspection only; not run on macOS).
- [ ] On Windows hosts, validate `start-local.ps1`, `stop-local.ps1`, and `smoke-local.ps1` (note: `start-local.ps1` line 42 still prints a legacy warning about `/analyze` requiring `ANTHROPIC_API_KEY`).
