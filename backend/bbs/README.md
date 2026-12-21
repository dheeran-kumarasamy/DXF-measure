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

## Known Limitations (Phase 1)

- No reinforcement text/graphical extraction yet (Phase 2).
- No structural element classification or reinforcement-to-element association yet (Phase 3).
- No interactive verification UI yet (Phase 4).
- No cutting length / weight calculation engine or `/calculate` / `/schedule` routes yet (Phase 5).
- No Excel/PDF BBS export routes yet (Phase 6).
- No stock-length procurement optimisation yet (Phase 7).
- Non-trivial 3D OCS normals (tilted planes other than `(0, 0, ±1)`) and `SPLINE` arc-length integration are captured as inventory records without full 3D curve tessellation.
- Expanded block entities are capped at `50,000` (depth `16`) with an explicit warning if hit.
