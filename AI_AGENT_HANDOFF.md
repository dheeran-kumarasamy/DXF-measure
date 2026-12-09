# AI Agent Handoff

## 1) Scope and constraints used for this handoff

- This handoff is based on read-only analysis of the current codebase.
- Application source code was not modified while preparing this document.
- Findings are grounded in repository files under `dxf-measure/` and command outputs captured during analysis.

## 2) System overview

### Product purpose

This system analyzes DXF drawings to extract walls, openings, columns, and quantities, then computes material-wise net volume and exposes results through a FastAPI backend and React frontend.

### Architecture

- **Backend:** Python + FastAPI (`backend/main.py`) orchestrating DXF parsing, extraction, classification, reconciliation, and volume calculation.
- **Frontend:** React + Vite + Tailwind (`frontend/src/*`) with upload, result visualization, reconciliation display, plan rendering, and Excel export.
- **Deployment:** Docker multi-stage build (`Dockerfile`) and local compose scripts (`docker-compose.yml`, `start-local.ps1`, `stop-local.ps1`, `smoke-local.ps1`).
- **Data persistence:** File-based material profiles in `profiles/` via `/profiles` API.

## 3) Backend architecture details

### Public API surface (verified)

From route decorators in `backend/main.py`:

- `POST /analyze`
- `POST /compare`
- `GET /profiles`
- `POST /profiles`

### Core analyze pipeline (verified)

`POST /analyze` performs, in broad order:

1. Validate uploaded file and request parameters.
2. Parse DXF into entities/blocks/metadata (`backend/dxf_parser.py`).
3. Extract geometry:
   - Walls (`backend/wall_extractor.py`)
   - Openings (`backend/opening_extractor.py`)
   - Columns (`backend/column_extractor.py`)
4. Parse or infer schedule data (`backend/schedule_parser.py`, optional LLM fallback in `backend/llm_engine.py`).
5. Apply reconciliation and warning generation (`backend/reconcile.py`, optional visual advisory via `backend/vision_reconciler.py` + `backend/dxf_renderer.py`).
6. Compute net volume (`backend/volume_calculator.py`) and material summaries.
7. Build response contract payload.

### Geometry-authoritative rule (verified)

Repository behavior and tests indicate geometry is the authority for measurable quantities; LLM outputs are advisory/fallback for schedule interpretation and comparative narratives.

### Key backend modules (verified)

- `backend/dxf_parser.py`: ASCII DXF parser with dataclasses for supported entities.
- `backend/wall_extractor.py`: multi-path wall detection and dedup/grouping logic.
- `backend/opening_extractor.py`: opening detection with schedule merge and confidence handling.
- `backend/column_extractor.py`: recursive INSERT transform handling for nested column blocks.
- `backend/classification_engine.py`: profile-based material classification logic.
- `backend/legend_extractor.py`: hatch-swatch legend interpretation.
- `backend/reconcile.py`: consistency checks and warning taxonomy.
- `backend/comparison.py`: geometry vs schedule comparison narrative path.
- `backend/vision_reconciler.py`: optional rendered-image advisory reconciliation.

## 4) Frontend architecture details

### Runtime and build

- `frontend/package.json` confirms React 18 + Vite stack.
- `frontend/scripts/generate-api-types.mjs` and `frontend/src/api/*` support OpenAPI contract typing.
- `frontend/scripts/smoke-frontend.mjs` validates fixture shape and export path.

### Main UI flow (verified)

- Upload and analyze orchestration in `frontend/src/App.jsx` + `frontend/src/components/UploadZone.jsx`.
- Result grouping and tabs/cards in `frontend/src/components/ResultsPanel.jsx`.
- Interactive plan visualization in `frontend/src/components/PlanView.jsx`.
- XLSX export in `frontend/src/excelExport.js`.

### Frontend components (verified)

Key display components:

- Walls: `WallTable.jsx`
- Columns: `ColumnsTable.jsx`
- Openings: `OpeningsTable.jsx`
- Volume summary: `VolumeCard.jsx`
- Reconciliation: `ReconciliationCard.jsx`
- Legends: `LegendCard.jsx`
- Compare output: `ComparisonTable.jsx`
- Unit toggle: `UnitToggle.jsx`

## 5) Data and persistence model

- No relational database, ORM, migration framework, or SQL config was identified in the active code paths.
- Profile persistence is file-based (`PROFILES_DIR`, default `./profiles`) and surfaced through `/profiles` APIs.
- API contracts are represented by backend response models and frontend generated types (`frontend/src/api/generated.ts`).

## 6) Environment and configuration

From `.env.example` and backend usage patterns:

- `ANTHROPIC_API_KEY`
- `CLAUDE_MODEL`
- `PROFILES_DIR`
- `MAX_FILE_SIZE_MB`

LLM-related timeout/token controls also appear in backend LLM engine/config paths.

## 7) Testing and quality signals

### Backend tests

Pytest coverage includes:

- Golden/regression behaviors
- Geometry-authoritative expectations
- Wall/opening/column edge cases
- Reconciliation and error taxonomy
- Performance guard rails (`backend/tests/test_day4_perf_guard.py`)

### Frontend validation

- Smoke fixture validation and export checks in `frontend/scripts/smoke-frontend.mjs`.

## 8) Known risks and follow-up checks

### High-risk code artifact

- `backend/column_extractor.py` contains a suspicious corrupted preamble region at the top (embedded assertion/test-like blob inside module docstring area) before normal code resumes.
- This should be treated as a high-priority integrity check for runtime import behavior and parser safety.

### Operational uncertainties (not fully runtime-verified in this pass)

- End-to-end behavior of optional Anthropic-dependent paths without secrets.
- Runtime behavior under all DXF variants beyond covered test fixtures.
- Containerized startup and smoke scripts were read but not executed during this documentation pass.

## 9) Suggested first actions for the next AI agent

1. Verify and sanitize `backend/column_extractor.py` preamble corruption without changing intended extraction logic.
2. Run focused backend tests for columns/openings/walls, then broader suite.
3. Confirm OpenAPI and frontend generated contract are in sync.
4. Execute local smoke workflow (`start-local.ps1`, `smoke-local.ps1`) in a controlled environment.
