# Next Agent Instructions

## Mission

Continue from a read-only architecture audit and move into safe validation/remediation while preserving existing API contracts, geometry-authoritative behavior, and frontend UX flow.

## Non-negotiable constraints

1. Do not change public endpoint shapes without synchronized frontend contract updates.
2. Keep geometry as authoritative source for measured quantities.
3. Treat LLM outputs as advisory/fallback (schedule parse/compare/vision), not primary measurement source.
4. Make minimal, targeted edits only.

## Start here (priority order)

1. **Integrity check: `backend/column_extractor.py`**
   - Inspect and sanitize the suspicious corrupted preamble region.
   - Ensure imports, module docstring, and executable code boundaries are clean.
   - Preserve all intended extraction logic and existing behavior.

2. **Targeted tests before broad run**
   - Run column/opening/wall focused tests first.
   - Then run regression and perf guard tests.
   - Only after focused confidence, run broader backend suite.

3. **Contract alignment**
   - Re-export/regenerate OpenAPI/types if backend contract changed.
   - Run frontend contract check and smoke script.

4. **Runtime smoke**
   - Validate local startup and smoke flow (`start-local.ps1`, `smoke-local.ps1`, `stop-local.ps1`).
   - Confirm optional Anthropic-dependent code paths fail gracefully when missing keys.

## High-value file map

### Backend control plane

- `backend/main.py`: API orchestration, response contract, warning taxonomy.
- `backend/reconcile.py`: consistency checks and user-facing warning structure.

### Backend extraction plane

- `backend/dxf_parser.py`
- `backend/wall_extractor.py`
- `backend/opening_extractor.py`
- `backend/column_extractor.py` (first-priority risk)
- `backend/volume_calculator.py`

### LLM/advisory plane

- `backend/llm_engine.py`
- `backend/comparison.py`
- `backend/vision_reconciler.py`
- `backend/dxf_renderer.py`

### Frontend contract & rendering

- `frontend/src/App.jsx`
- `frontend/src/components/ResultsPanel.jsx`
- `frontend/src/components/PlanView.jsx`
- `frontend/src/excelExport.js`
- `frontend/src/api/generated.ts`
- `frontend/src/api/openapi.json`

## Validation checklist for completion

1. No source-level regressions in targeted backend tests.
2. No contract drift between backend schema and frontend generated types.
3. Local smoke path runs successfully.
4. Final report includes:
   - what changed
   - why
   - test evidence
   - any residual risks
