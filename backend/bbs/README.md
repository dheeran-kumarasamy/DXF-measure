# DXF Measure — Bar Bending Schedule (BBS) Module

Separate backend package under `backend/bbs/` keeping DXF extraction, verification state, deterministic engineering calculations, and reporting strictly independent.

## Repository Inspection Summary (Phase 1)

- **Reusable code**:
  - `dxf_parser._clean_text` and `dxf_parser.hatch_boundary_dimensions` (reused read-only without modifying `backend/dxf_parser.py`).
  - `main.require_authenticated_user` (injected into `/bbs` router).
  - Error envelope convention (`{"error": {"code", "message", "details"?}, "detail": message}`).
  - Existing dependencies already in `requirements*.txt`: `openpyxl>=3.1.2`, `pymupdf>=1.24.0`, `matplotlib>=3.5.0`, `pydantic>=2.7.0`, `fastapi>=0.111.0`.
  - Frontend viewer pattern in `frontend/src/components/PlanView.jsx` (reusable in Phase 4).
- **Important dependency note**:
  - `ezdxf==1.4.4` is present in the local `.venv` but **not** declared in `backend/requirements.txt` or `backend/requirements-platform.txt` (so Docker production builds do not include it).
  - Therefore Phase 1 uses a **dependency-free pure-Python ASCII DXF parser** (`bbs/dxf_inventory.py`), with an optional `ezdxf` fallback solely for AutoCAD Binary DXF files.
- **No conflicts / zero modifications to baseline**:
  - Existing `/analyze`, `/compare`, `/profiles`, wall/column/opening extractors, and PlanoHub platform routes remain untouched.
  - `/bbs` is mounted before the optional static frontend catch-all mount in `backend/main.py`.

## Phase 1 — Completed Functionality

- **DXF Inventory & Entity Extraction** (`bbs/dxf_inventory.py`):
  - Parses `HEADER`, `TABLES` (`LAYER`, `DIMSTYLE`), `BLOCKS`, and `ENTITIES` (separating model space vs paper space).
  - Supports `LINE`, `LWPOLYLINE` (per-vertex bulge arc lengths & bounds), legacy R12 `POLYLINE`/`VERTEX`/`SEQEND` (with bulge), `ARC` (angles, sweep, arc length, chord, exact bbox), `CIRCLE`, `INSERT` (recursive nested expansion with composed 2D affine transforms, cycle/depth guards, layer `"0"` & BYBLOCK/BYLAYER inheritance, `ATTRIB` extraction), `ATTDEF`, `TEXT`, `MTEXT` (multi-chunk continuation, raw + cleaned text + line split), `DIMENSION` (type, measurement, override text, dimstyle, anonymous `*D...` blocks separated), `HATCH`, `LEADER`, `POINT`, `ELLIPSE`, `SPLINE`, `SOLID`, `3DFACE`.
  - Full ACI + 24-bit TrueColor hex resolution (`bbs/colors.py`).
  - Zero fixed layer names; catalogs every layer neutrally.
  - Repeated-pattern indexing (`block_insert`, `closed_polyline_shape`, `circle_radius` with spacing hints).
- **Unit & Coordinate Normalisation** (`bbs/units.py`):
  - Full DXF `$INSUNITS` table (codes 0–24) + explicit `unit_override` & `scale_override`.
  - Never silently confirms missing/unitless `$INSUNITS=0` — marks units as `inferred` (with explicit warning) or `missing` until verified.
  - Records `$DIMSCALE` and `$DIMLFAC` separately without mutating model coordinates.
  - Computes raw & origin-normalized bounds (far-origin offset detection >= 1,000,000 mm) and robust IQR centroid outlier flagging without deleting entities.
- **Adapter Extension Seam** (`bbs/adapters/base.py`):
  - Priority-ordered `BBSRecognitionAdapter` protocol and `AdapterRegistry` for Phase 2/3 consultant-independent adapters.
- **File-Based Persistence** (`bbs/storage.py`):
  - Stored under `BBS_STORAGE_DIR` (defaults to `./uploads/bbs`, gitignored), one UUID directory per project with `source.dxf`, `inventory.json`, and `project.json`.
  - Atomic writes (`tempfile` + `os.replace`) and strict UUID validation.
  - Updating `unit_override` or `scale_override` via `PUT /bbs/projects/{id}` automatically re-normalizes `inventory.json` from the immutable `source.dxf` and logs an `AuditEntry`.
- **Phase 1 API Routes** (`bbs/router.py`):
  - `POST /bbs/analyze`
  - `GET /bbs/projects`
  - `GET /bbs/projects/{project_id}` (supports `include_entities`, `space`, `layer`, `entity_type`, `limit`, `offset`)
  - `PUT /bbs/projects/{project_id}`

## Phase 2 — Completed Functionality

- **Consultant-Independent Text Parser** (`bbs/text_rebar_parser.py`):
  - Scans `TEXT`, `MTEXT` (multi-line), `INSERT` `ATTRIB`s, and `DIMENSION` override text with zero hardcoded layer names.
  - Normalises AutoCAD control escapes & Unicode symbols (`%%c`, `%%d`, `%%p`, `\U+2205`, `\U+00D8`, `Φ`, `Ø`, `⌀`, `∅`).
  - Parses count+diameter (`4-T16`, `2+2-Y20`, `2 layers 4-T16`, `6 nos 16mm`), multi-group splits (`4-T16 + 2-T12`), spacing (`@150`, `@100/150/100 c/c`, `@6" c/c`, `@0.15m`, `@15cm`), stirrup legs (`2L-T8@150`, `4-LEGGED`), roles (`main`, `distribution`, `stirrup`, `tie`, `crosstie`, `chair`, `temperature`, `extra`), placement zones (`top`, `bottom`, `extra_top`, `extra_bottom`, `both_faces`, `both_ways`, `side_face`, `mid_span`, `support`, `corners`), explicit dimensions (`L=3.6m`, `350x550`), bar marks, element references (`F1`, `C2`, `B12`, `PB1`, `S1`, `ST1`, `RW1`), hook/bend specs, lap/Ld/anchorage/cover specs, and drawing-level general notes.
  - Flags non-standard bar diameters as `inferred` with warnings and quarantines unparseable rebar-like annotations into `ambiguous_annotations` (never invents missing values).
- **Layer-Independent Graphical Recognizer** (`bbs/geometry_rebar_recognizer.py`):
  - Identifies rectangular stirrups (concentric cover inset, curved corner bulges, rebar-scale stroke width), circular stirrups/ties (concentric radial inset), rebar cross-section dot clusters inside section boundaries, parallel equal-length bar arrays (`>=3` uniformly spaced lines), and open bar shapes (`l_bar`, `u_bar`, `cranked`, rebar-width `straight`).
  - Skips graphical extraction safely when drawing units are unresolved (`unit_to_mm is None`).
  - Tags all geometry-only detections as `inferred` pending annotation pairing or human review.
- **Built-In Adapters** (`bbs/adapters/builtin.py`):
  - `GenericTextRebarAdapter` (priority 10) and `GenericGeometryRebarAdapter` (priority 20) run through `AdapterRegistry`, keeping custom consultant adapters drop-in.
- **Duplicate Detection & Reconciliation** (`bbs/reconciliation.py`):
  - Merges exact duplicate text/geometry entities while preserving all `SourceReference` entries.
  - Pairs compatible text and geometry candidates via `LEADER` links or spatial proximity into `representation="mixed"` records.
  - Emits explicit `ReconciliationConflict` records (`duplicate_exact`, `text_geometry_mismatch`, `diameter_conflict`, `spacing_conflict`, `shape_conflict`) without silently overwriting conflicting values; downgrades conflicted candidates to `inferred`.
- **Orchestrator & Persistence** (`bbs/extraction.py`, `bbs/storage.py`, `bbs/router.py`):
  - Persists `extraction.json` alongside `source.dxf`, `inventory.json`, and `project.json`.
  - Returns `extraction_summary` and optional `extraction` (`include_extraction=true`) on `POST /bbs/analyze`, `GET /bbs/projects/{id}`, and `PUT /bbs/projects/{id}`.
  - Automatically re-runs extraction from re-normalized inventory whenever `unit_override` or `scale_override` changes.

## Phase 3 — Completed Functionality

- **Layer-Independent Structural Classifier** (`bbs/element_classifier.py`):
  - Classifies `footing`, `column`, `beam`, `plinth_beam`, `slab`, `staircase`, `retaining_wall`, and `other` using explicit labels (`TEXT`, `MTEXT`, `ATTRIB`), geometric signatures (nested column-in-footing, compact rectangle/circle with stirrups/dots, elongated beams, planar slabs with bar arrays, parallel staircase tread groups), and reinforcement-ref placeholders (`status="missing"`).
  - Uses layer keywords only as weak secondary tie-breakers (never as mandatory assumptions).
  - Excludes drawing sheet borders enclosing `>=90%` of model bounds from slab misclassification.
  - Detects floor/level tags (`FOUNDATION`, `PLINTH`, `BASEMENT`, `GF`, `FF`, `SF`, `TF`, `TERRACE`, `TYPICAL`, `LVL_*`) and keeps `"UNASSIGNED"` (`floor_status="missing"`) when absent.
- **Reinforcement-to-Element Association** (`bbs/element_classifier.py`):
  - Deterministic priority order: `explicit_ref` -> `leader_link` -> `spatial_containment` (with role-aware column-in-footing tie-breaking) -> bounded `spatial_proximity`.
  - Retains unassociated candidates explicitly in `unassociated_candidate_ids` (never dropped or randomly forced).
- **Persistence & API** (`bbs/storage.py`, `bbs/router.py`):
  - Persists `classification.json`, returns `classification_summary` and optional `classification` (`include_classification=true`), and re-runs classification automatically whenever `unit_override` or `scale_override` changes.

## Phase 4 — Completed Functionality

- **Verification Mutation Engine & Approval Gate** (`bbs/verification.py`):
  - Supports candidate field edits (`candidate_updates`), element reassignment (`element_id`), manual reinforcement additions (`manual_candidates`), approve/reject/restore/mark_missing actions (`candidate_actions`), structural element edits (`element_updates`), conflict resolution (`conflict_resolutions`), and ambiguous-note acknowledgement (`ambiguous_resolutions`) via `PUT /bbs/projects/{project_id}`.
  - Retains immutable `source_refs` and appends field-level `AuditEntry` records in both per-item `verification_history` and `project.audit_history`.
  - Computes `approval_readiness` (`can_approve`, `blockers`) and blocks `status="approved"` with `422 bbs_approval_blocked` whenever unconfirmed units, open warning/error conflicts, unreviewed ambiguous notes, missing mandatory fields, unapproved inferred entries, unassociated candidates, or incomplete elements remain.
  - Automatically revokes `approved` back to `review_required` if any subsequent edit is made.
- **Interactive Verification UI** (`frontend/src/platform/pages/bbs/`):
  - Routed at `/architect/bbs` and `/architect/bbs/:projectId` inside the Architect `PortalShell`.
  - `BbsDrawingViewer.jsx`: pan/zoom/SVG-export viewer over source DXF entities (origin-normalized) with status-coded structural element overlays and `#f97316` source-geometry highlighting.
  - `BbsVerificationPage.jsx`: DXF upload, unit confirmation, KPI strip, live approval blocker checklist, filterable element list, floor confirmation, inline candidate edit/approve/reject/restore, manual missing-bar entry, conflict/unassociated/ambiguous/general-notes/audit tabs, and source-ref/history drawer.

## Phase 5 — Completed Functionality

- **Deterministic IS 2502 / IS 456 Calculation Engine** (`bbs/engineering.py`):
  - Zero AI involvement; full IEEE-754 float precision internally (`round_for_display()` reserved for presentation).
  - Supports `straight`, `l_bar`, `u_bar`, `rectangular_stirrup` (`stirrup_outer` / `stirrup_centerline` / `element_outer`), `circular_stirrup`, `cranked` (segmented or exact parametric trigonometric `1/sin θ - 1/tan θ`), and `custom` segmented shapes.
  - Exact weight formula: `(diameter_mm ** 2 / 162.0) * total_length_m`.
  - Records code edition (`IS 2502:1961 (Reaffirmed 1999); IS 456:2000 (4th Rev, Reaffirmed 2021)`), bend geometry, hooks, laps, Ld, deductions, allowances, formula breakdowns, source references, and assumptions per bar mark.
  - Refuses unapproved rules (`422 bbs_rules_not_approved`), missing rule selection (`422 bbs_rules_required`), unapproved projects without `allow_preliminary=true` (`422 bbs_project_not_approved`), and skips stirrups lacking explicit `cover_mm` (when `element_outer`) or hook specs instead of guessing.
  - Generates all 6 report views (A–F): `complete_building_bbs`, `floor_wise_bbs`, `element_wise_bbs`, `bar_mark_schedule`, `diameter_wise_summary`, and `procurement_summary`.
- **API & Persistence** (`bbs/storage.py`, `bbs/router.py`):
  - Added `POST /bbs/projects/{project_id}/calculate` and `GET /bbs/projects/{project_id}/schedule`.
  - Persists `schedule.json` and updates `project.schedule_summary` + audit history.

## Phase 6 — Completed Functionality

- **Excel & PDF Reporters** (`bbs/reporting.py`):
  - Zero new dependencies (reuses `openpyxl` and `pymupdf`).
  - `generate_bbs_excel()`: Multi-sheet `.xlsx` (`Summary`, `Diameter Summary`, `Floor-wise BBS`, `Element-wise BBS`, `Bar-Mark Schedule`, `Procurement Summary`, `Rules & Assumptions`, optional `Skipped Items`, and Phase 7 hook `Cutting Optimisation`). Stores full-precision numeric values with Excel display formatting and preliminary watermark banners.
  - `generate_bbs_pdf()`: Landscape A4 paginated `.pdf` covering all report views (A–F) with KPI cards, mini vector bar-shape sketches, preliminary banners, rules/assumptions, and `Page X of Y` footers.
- **Export Endpoints** (`bbs/router.py`):
  - `GET /bbs/projects/{project_id}/export/excel`
  - `GET /bbs/projects/{project_id}/export/pdf`
  - Both return `404 bbs_schedule_not_calculated` before calculation and stream attachments with sanitized filenames once calculated.

## Phase 7 — Completed Functionality

- **Optional 1D Stock-Length Cutting Optimisation** (`bbs/procurement.py`):
  - Deterministic Best-Fit Decreasing (BFD) packing grouped by bar diameter with configurable `stock_length_m` (default `12.0 m`), optional `per_diameter_stock_length_m`, and optional `kerf_mm`.
  - Reports stock bars required, grouped cutting patterns (`repeat_count`, cut lengths, efficiency %), leftover pieces, theoretical wastage % and wastage weight (`d²/162`).
  - Strictly separated from installed reinforcement weight (`optimization.json`, never mutates `schedule.json`!).
  - Flags bars longer than `stock_length_m` in `oversized_bars` without truncating or silently dropping them.
- **API & Export Integration** (`bbs/storage.py`, `bbs/router.py`, `bbs/reporting.py`):
  - Added `POST /bbs/projects/{project_id}/optimize` and `GET /bbs/projects/{project_id}/optimization`.
  - Excel (`/export/excel`) and PDF (`/export/pdf`) include the separate `Cutting Optimisation` sheet/section when optimization exists (`include_optimization=true`, default).
  - Added optional **Stock-Length Cutting Optimisation** controls inside `/architect/bbs`.

## Remaining Notes & Future Extensions (All 7 Phases Complete)

- Optional AI-assisted fallback for `ambiguous_annotations` remains unwired (quarantine queue only; deterministic parsing and IS 2502 / IS 456 calculations run exclusively).
- Non-trivial 3D OCS normals (tilted planes other than `(0, 0, ±1)`) and `SPLINE` arc-length integration are inventoried without full 3D curve tessellation.
- Non-trivial 3D OCS normals (tilted planes other than `(0, 0, ±1)`) and `SPLINE` arc-length integration are captured as inventory records without full 3D curve tessellation.
- Expanded block entities are capped at `50,000` (depth `16`) with an explicit warning if hit.
