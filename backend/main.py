"""
FastAPI application.

POST /analyze  — accepts a DXF upload and returns ONE authoritative measurement
                 report produced entirely by the geometry engine.

Governing rule (handoff §2.1): geometry is authoritative for everything
physically present in the file — counting and measuring entities (columns, wall
runs/lengths, opening entities, volume). The LLM is quarantined to parsing
Opening-Schedule MTEXT, and only as a FALLBACK when the deterministic positional
schedule parser returns nothing. The LLM never produces, overrides, or
supplements counts, dimensions, or entity lists. Disabling the LLM entirely
changes nothing except, possibly, schedule rows when MTEXT parsing was needed.

GET  /profiles — lists saved profiles.
POST /profiles — saves a new profile.
"""
from __future__ import annotations
import os, asyncio, tempfile, json, time, threading
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any
from fastapi import FastAPI, File, UploadFile, Form, Request, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from auth              import (create_session_token, extract_bearer_token,
                               get_google_client_id, get_jwt_secret,
                               is_auth_enabled, is_auth_required_flag,
                               verify_google_id_token,
                               verify_platform_jwt_token, verify_session_token)

from dxf_parser        import parse_dxf
from wall_extractor    import (extract_wall_primitives, build_wall_records,
                                group_walls_by_material, is_wall_layer,
                                derive_wall_gaps, select_wall_geometry,
                                collect_wall_gap_lines, MIN_FACE_MM)
from reconcile         import reconcile, reconcile_schedule, _has_parallel_wall_mate
from wall_adjust       import dedupe_runs_vs_openings, subtract_columns
from volume_calculator import calculate_net_volume
from material_profile  import load_profile, save_profile, extract_hatch_walls
from column_extractor  import extract_columns
from legend_extractor  import extract_legend, legend_to_list
from schedule_parser   import parse_opening_schedule
from opening_extractor import extract_openings
from llm_engine        import parse_schedule_with_llm
from ftin              import mm_to_ftin
from plan_builder      import build_plan
from comparison        import run_comparison, build_geometry_payload, build_schedule_payload
from vision_reconciler import reconcile as vision_reconcile

def _cors_origins() -> list[str]:
    raw = os.environ.get("CORS_ORIGINS", "").strip()
    if not raw:
        return ["*"]
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    return origins or ["*"]

class _CorsSafeUnhandledErrorMiddleware:
    """Ensure unhandled exceptions inside routes return JSON inside CORSMiddleware."""

    def __init__(self, inner_app):
        self.inner_app = inner_app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.inner_app(scope, receive, send)
            return

        response_started = False

        async def _send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.inner_app(scope, receive, _send)
        except Exception as exc:
            if response_started:
                raise
            resp = JSONResponse(
                status_code=500,
                content=_error_payload(
                    "internal_error",
                    str(exc) or "Internal server error",
                ),
            )
            await resp(scope, receive, send)


_DB_CONFIGURED: bool = False
_DB_READY: bool = False
_DB_ERROR: str | None = None


@asynccontextmanager
async def _main_lifespan(_app: FastAPI):
    global _DB_CONFIGURED, _DB_READY, _DB_ERROR
    has_db_url = bool(
        (os.environ.get("DATABASE_URL") or "").strip()
        or (os.environ.get("POSTGRES_URL") or "").strip()
        or (os.environ.get("POSTGRES_PRISMA_URL") or "").strip()
        or (os.environ.get("POSTGRES_URL_NON_POOLING") or "").strip()
    )
    _DB_CONFIGURED = has_db_url
    _DB_READY = False
    _DB_ERROR = None
    _app.state.db_configured = has_db_url
    if not has_db_url:
        _app.state.db_ready = False
        _DB_ERROR = "DATABASE_URL is not configured."
        yield
        return

    try:
        from planohub.core.config import get_jwt_secret, load_env_once, parse_bool
        from planohub.core.db import (
            close_db_pool,
            init_db_pool,
            log_critical_schema_health,
            test_db_connection,
        )
        from planohub.modules.boq.service import ensure_boq_validation_schema
        from planohub.modules.prices.service import ensure_price_tracker_catalog
        from planohub.scripts.migrate import run_migrations
    except ImportError as exc:
        _app.state.db_ready = False
        _DB_ERROR = str(exc)
        yield
        return

    load_env_once()
    print("[startup] env loaded", flush=True)
    if not (os.environ.get("JWT_SECRET") or "").strip() and (os.environ.get("AUTH_SECRET") or "").strip():
        os.environ["JWT_SECRET"] = os.environ["AUTH_SECRET"].strip()
    get_jwt_secret()
    print("[startup] jwt secret verified", flush=True)
    allow_start_without_db = parse_bool(
        os.environ.get("ALLOW_START_WITHOUT_DB"), False
    )
    db_ready = True
    seed_task: asyncio.Task[Any] | None = None
    try:
        try:
            print("[startup] starting DB migrations (timeout=20s)...", flush=True)
            loop = asyncio.get_running_loop()
            mig_future: asyncio.Future[Any] = loop.create_future()

            def _resolve_mig(fn, val) -> None:
                try:
                    if not loop.is_closed():
                        loop.call_soon_threadsafe(lambda: None if mig_future.done() else fn(val))
                except RuntimeError:
                    pass

            def _run_mig_worker() -> None:
                try:
                    res = run_migrations()
                    _resolve_mig(mig_future.set_result, res)
                except BaseException as worker_exc:
                    _resolve_mig(mig_future.set_exception, worker_exc)

            threading.Thread(target=_run_mig_worker, name="db-migrations", daemon=True).start()
            applied = await asyncio.wait_for(mig_future, timeout=20.0)
            print(f"[startup] DB migrations done (applied={len(applied or [])})", flush=True)
        except Exception as mig_exc:
            print(f"[DB Migrations] Non-fatal migration notice: {type(mig_exc).__name__}: {mig_exc}", flush=True)
        print("[startup] initializing DB pool...", flush=True)
        await init_db_pool()
        print("[startup] testing DB connection...", flush=True)
        await asyncio.wait_for(test_db_connection(), timeout=15.0)
        print("[startup] checking critical schema health...", flush=True)
        await asyncio.wait_for(log_critical_schema_health(), timeout=15.0)
        print("[startup] ensuring BOQ validation schema...", flush=True)
        await asyncio.wait_for(ensure_boq_validation_schema(), timeout=15.0)
        print("[startup] startup complete — ready to bind port", flush=True)
        if not os.environ.get("PYTEST_CURRENT_TEST"):
            async def _warm_price_catalog():
                try:
                    await ensure_price_tracker_catalog()
                except Exception as seed_exc:
                    print(f"[PriceTracker] Auto-seed notice: {seed_exc}")

            seed_task = asyncio.create_task(_warm_price_catalog())
    except Exception as exc:
        db_ready = False
        _DB_ERROR = str(exc)
        if not allow_start_without_db:
            raise
        print(
            f"⚠️ Database connection failed at startup ({exc}). Running unified API in degraded mode because ALLOW_START_WITHOUT_DB=true."
        )

    _DB_READY = db_ready
    _app.state.db_ready = db_ready
    try:
        yield
    finally:
        if seed_task is not None and not seed_task.done():
            seed_task.cancel()
            try:
                await seed_task
            except BaseException:
                pass
        await close_db_pool()
        _DB_READY = False


app = FastAPI(title="DXF Wall Measurement & PlanoHub Platform API", lifespan=_main_lifespan)

# Add inner unhandled-exception guard before CORSMiddleware so outer CORSMiddleware
# always attaches Access-Control-Allow-Origin even on unexpected 500s.
app.add_middleware(_CorsSafeUnhandledErrorMiddleware)
app.add_middleware(CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_origin_regex=r"^https://([a-z0-9-]+\.)*planohub\.in$",
    allow_methods=["*"],
    allow_headers=["*"])

PROFILES_DIR = os.environ.get("PROFILES_DIR", "./profiles")
MAX_MB = int(os.environ.get("MAX_FILE_SIZE_MB", 50))
SCHEMA_VERSION = "2026-10-27.day2"

# Canonical length definition, documented in the report schema (Task 5).
LENGTH_RULE = ("Wall run length = outer-face length of each detected run. "
               "L-shaped / perimeter walls are traced as a single continuous run "
               "(full-perimeter trace) and are never summed across distinct runs. "
               "Applied consistently across Path A and Path B.")


@dataclass
class UnaccountedEntity:
    handle: str
    dxftype: str
    layer: str
    bounding_box_mm: tuple[float, float, float, float] | None


@dataclass
class ReconciliationReport:
    total_entities_in_file: int
    entities_processed: int
    entities_unaccounted: list[UnaccountedEntity]


class LengthDefinitionBlock(BaseModel):
    rule: str
    l_shaped_policy: str
    applies_to: list[str]


class LegendStatusBlock(BaseModel):
    present: bool
    required: bool
    used: bool
    message: str | None = None


class ScheduleBlock(BaseModel):
    rows: list[dict[str, Any]]
    count: int
    opening_total_nos: int
    source: str


class VolumeBlock(BaseModel):
    gross_m3: float
    gross_ft3: float
    deduction_m3: float
    deduction_ft3: float
    deduction_thickness_source: str
    deduction_thickness_mm: float | None = None
    column_deduction_m3: float
    column_deduction_ft3: float
    net_m3: float
    net_ft3: float
    opening_count: int
    wall_height_mm: float


class ApiBlock(BaseModel):
    total_cost_usd: float
    llm_used_for: str | None


class ErrorBody(BaseModel):
    code: str
    message: str
    details: dict[str, Any] | None = None


class ErrorEnvelope(BaseModel):
    error: ErrorBody
    detail: str


class AnalyzeResponseContract(BaseModel):
    model_config = ConfigDict(extra="allow")

    schema_version: str
    file: str
    engine: str
    authoritative: bool
    source_units: str
    wall_height_mm: float
    wall_height_display: str
    length_rule: str
    length_definition: LengthDefinitionBlock
    legend_status: LegendStatusBlock
    legend: list[dict[str, Any]]
    walls: list[dict[str, Any]]
    columns: list[dict[str, Any]]
    openings: list[dict[str, Any]]
    opening_filter_debug: dict[str, Any] | list[dict[str, Any]] | None
    wall_gaps: list[dict[str, Any]]
    schedule: ScheduleBlock
    schedule_reconciliation: dict[str, Any]
    plan: dict[str, Any] | None
    volume: VolumeBlock
    api: ApiBlock
    reconciliation_warnings: list[str]
    notes: str


class ApiException(Exception):
    def __init__(self, status_code: int, code: str, message: str,
                 details: dict[str, Any] | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


def _error_payload(code: str, message: str,
                   details: dict[str, Any] | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "error": {
            "code": code,
            "message": message,
        },
        "detail": message,
    }
    if details is not None:
        payload["error"]["details"] = details
    return payload


@app.exception_handler(ApiException)
async def _handle_api_exception(_request: Request, exc: ApiException):
    return JSONResponse(
        status_code=exc.status_code,
        content=_error_payload(exc.code, exc.message, exc.details),
    )


async def _builder_has_dxf_access(user_id: str) -> bool:
    """Live DB check so admin enable/revoke takes effect immediately on existing JWTs."""
    if not user_id or not _PLATFORM_MOUNTED or not _DB_READY:
        return False
    try:
        import psycopg
        from planohub.core.db import query_one

        row = await query_one(
            "SELECT COALESCE(dxf_takeoff_enabled, false) AS dxf_takeoff_enabled FROM users WHERE id = %s LIMIT 1",
            (user_id,),
        )
        return bool((row or {}).get("dxf_takeoff_enabled"))
    except psycopg.Error as err:
        if err.sqlstate == "42703":
            return False
        raise
    except Exception:
        return False


async def require_authenticated_user(request: Request) -> dict[str, Any] | None:
    if not is_auth_enabled():
        return None
    if is_auth_required_flag() and not get_google_client_id() and not get_jwt_secret():
        raise ApiException(
            503,
            "auth_not_configured",
            "Google authentication is required on this server, but GOOGLE_CLIENT_ID is not configured.",
        )
    token = extract_bearer_token(request)
    if not token:
        raise ApiException(401, "unauthorized", "Authentication required. Please sign in.")
    try:
        if token.count(".") == 2 and get_jwt_secret():
            user = verify_platform_jwt_token(token, require_architect=False)
            role = str(user.get("role") or "").strip().lower()
            if role in ("architect", "admin"):
                return {**user, "dxfTakeoffEnabled": True}
            if role == "builder":
                if await _builder_has_dxf_access(str(user.get("sub") or "")):
                    return {**user, "dxfTakeoffEnabled": True}
                raise ApiException(
                    403,
                    "dxf_access_required",
                    "DXF takeoff is a paid add-on for builders. Please contact PlanOHub Admin to enable DXF Takeoff access for your account.",
                )
            raise PermissionError(
                "Only architect users and enabled builder accounts can access DXF takeoff tools."
            )
        return verify_session_token(token)
    except ApiException:
        raise
    except PermissionError as exc:
        raise ApiException(403, "email_not_allowed", str(exc)) from exc
    except ValueError as exc:
        raise ApiException(401, "unauthorized", str(exc)) from exc


# ── /health & /auth ──────────────────────────────────────────────────────────

class GoogleLoginBody(BaseModel):
    credential: str


@app.get("/health")
def health():
    payload: dict[str, Any] = {
        "status": "ok",
        "platform_mounted": _PLATFORM_MOUNTED,
        "db_configured": _DB_CONFIGURED,
        "db_ready": _DB_READY,
    }
    try:
        from planohub.modules.prices.service import get_price_catalog_status

        payload["price_catalog"] = get_price_catalog_status()
    except Exception:
        pass
    if _PLATFORM_MOUNT_ERROR:
        payload["platform_error"] = _PLATFORM_MOUNT_ERROR
    if _DB_ERROR and not _DB_READY:
        payload["db_error"] = _DB_ERROR
    return payload


@app.get("/auth/config")
def auth_config():
    return {
        "auth_enabled": is_auth_enabled(),
        "google_client_id": get_google_client_id() or None,
    }


@app.post("/auth/google")
async def auth_google(body: GoogleLoginBody):
    if not get_google_client_id():
        raise ApiException(
            503,
            "auth_not_configured",
            "GOOGLE_CLIENT_ID is not configured on the server.",
        )
    try:
        user = await asyncio.to_thread(verify_google_id_token, body.credential)
    except PermissionError as exc:
        raise ApiException(403, "email_not_allowed", str(exc)) from exc
    except ValueError as exc:
        raise ApiException(401, "invalid_google_token", str(exc)) from exc
    token, expires_at = create_session_token(user)
    return {
        "token": token,
        "expires_at": expires_at,
        "user": {
            "email": user["email"],
            "name": user["name"],
            "picture": user["picture"],
        },
    }


@app.get("/auth/me")
def auth_me(user: dict[str, Any] | None = Depends(require_authenticated_user)):
    return {
        "auth_enabled": is_auth_enabled(),
        "user": user,
    }


# ── schedule: deterministic first, LLM text-parse only as a fallback ──────────

async def _resolve_schedule(dxf):
    """
    Return (rows, source). Deterministic positional parser is primary. The LLM is
    used ONLY if that returns nothing AND schedule text is present, and is given
    ONLY raw text (never geometry). Rows from the LLM are tagged
    schedule_source="llm_text_parse".
    """
    rows = parse_opening_schedule(dxf.texts)
    if rows:
        return rows, "deterministic"

    text_lines = [t for (_x, _y, t) in getattr(dxf, "texts", [])]
    if not any("schedule" in (t or "").lower() for t in text_lines):
        return [], "none"

    # Off-thread so the blocking API call never stalls the event loop.
    llm_rows = await asyncio.to_thread(read_opening_schedule_text, text_lines)
    if llm_rows:
        return llm_rows, "llm_text_parse"
    return [], "none"


def read_opening_schedule_text(text_lines):
    """LLM schedule-text parser (kept unchanged in role and call surface)."""
    return parse_schedule_with_llm(text_lines)


def _entity_bbox_mm(entity, u2mm):
    if hasattr(entity, "x1") and hasattr(entity, "x2"):
        x1, y1, x2, y2 = entity.x1 * u2mm, entity.y1 * u2mm, entity.x2 * u2mm, entity.y2 * u2mm
        return (min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2))
    if hasattr(entity, "vertices") and getattr(entity, "vertices", None):
        xs = [v[0] * u2mm for v in entity.vertices]
        ys = [v[1] * u2mm for v in entity.vertices]
        return (min(xs), min(ys), max(xs), max(ys))
    if hasattr(entity, "cx") and hasattr(entity, "cy"):
        cx = float(getattr(entity, "cx", 0.0) or 0.0) * u2mm
        cy = float(getattr(entity, "cy", 0.0) or 0.0) * u2mm
        return (cx, cy, cx, cy)
    return None


def iter_all_entities(dxf):
    """Traverse model entities and descend into placed INSERT block content."""
    yielded = []
    for l in getattr(dxf, "lines", []) or []:
        yielded.append((f"line:{getattr(l, 'id', id(l))}", "LINE", getattr(l, "layer", ""), l))
    for p in getattr(dxf, "polylines", []) or []:
        yielded.append((f"polyline:{getattr(p, 'id', id(p))}", "LWPOLYLINE", getattr(p, "layer", ""), p))
    for h_idx, h in enumerate(getattr(dxf, "hatches", []) or []):
        yielded.append((f"hatch:model:{h_idx}", "HATCH", getattr(h, "layer", ""), h))
    for ins in getattr(dxf, "inserts", []) or []:
        iid = f"insert:{getattr(ins, 'id', id(ins))}"
        yielded.append((iid, "INSERT", getattr(ins, "layer", ""), ins))

    block_hatches = getattr(dxf, "blocks", {}) or {}
    block_inserts = getattr(dxf, "block_inserts", {}) or {}

    visited = set()

    def walk_block(name):
        if name in visited:
            return
        visited.add(name)
        for i, h in enumerate(block_hatches.get(name, []) or []):
            yielded.append((f"block:{name}:hatch:{i}", "HATCH", getattr(h, "layer", ""), h))
        for i, nested in enumerate(block_inserts.get(name, []) or []):
            nid = f"block:{name}:insert:{i}"
            yielded.append((nid, "INSERT", getattr(nested, "layer", ""), nested))
            nname = getattr(nested, "block_name", None)
            if nname:
                walk_block(nname)

    for ins in getattr(dxf, "inserts", []) or []:
        name = getattr(ins, "block_name", None)
        if name:
            walk_block(name)
    return yielded


# ── /analyze ─────────────────────────────────────────────────────────────────

@app.post("/analyze", response_model=AnalyzeResponseContract)
async def analyze(
    file: UploadFile = File(...),
    wall_height_mm: float = Form(3353.0),   # default 11 ft
    profile_name: str = Form("default"),
    unit_override: str = Form(""),          # reserved
    run_reconcile: bool = Form(False, alias="reconcile"),  # opt-in reconciliation modes
    _user: dict[str, Any] | None = Depends(require_authenticated_user),
):
    contents = await file.read()
    if len(contents) > MAX_MB * 1024 * 1024:
        raise ApiException(
            413,
            "file_too_large",
            f"File exceeds {MAX_MB} MB limit",
            {"max_mb": MAX_MB},
        )

    suffix = Path(file.filename).suffix.lower()
    if suffix not in ('.dxf',):
        raise ApiException(
            415,
            "unsupported_media_type",
            "Only .dxf files are supported",
            {"allowed_suffixes": [".dxf"]},
        )

    with tempfile.NamedTemporaryFile(suffix='.dxf', delete=False) as tmp:
        tmp.write(contents); tmp_path = tmp.name

    try:
        # 1. Parse DXF locally — $0.
        try:
            dxf = parse_dxf(tmp_path)
        except Exception as exc:
            raise ApiException(
                422,
                "dxf_parse_error",
                "Could not parse DXF file.",
                {"reason": str(exc)},
            ) from exc

        u2mm = dxf.unit_to_mm
        _unit_override_map = {
            "mm": (4, 1.0),
            "cm": (5, 10.0),
            "m": (6, 1000.0),
            "in": (1, 25.4),
            "ft": (2, 304.8),
        }
        _ovr_key = (unit_override or "").strip().lower()
        if _ovr_key in _unit_override_map:
            _ovr_code, _ovr_factor = _unit_override_map[_ovr_key]
            dxf.insunits = _ovr_code
            dxf.unit_to_mm = _ovr_factor
            u2mm = _ovr_factor

        wall_lines, wall_polylines, wall_conv = select_wall_geometry(dxf)
        if not wall_lines and not wall_polylines:
            raise ApiException(
                422,
                "no_wall_geometry",
                "No wall-layer geometry found. Ensure the drawing has a wall layer "
                "(e.g. 'Wall', 'IC_wall', 'W').",
                {"example_layers": ["Wall", "IC_wall", "W"]},
            )

        # 2. Learn the legend (material names/roles) from the drawing.
        profile = load_profile(PROFILES_DIR, profile_name)
        legend_map = extract_legend(dxf.hatches, dxf.texts)

        # 3. Opening schedule — deterministic, with quarantined LLM text fallback.
        schedule, schedule_source = await _resolve_schedule(dxf)

        # 4. Columns — hatch pattern + world-angle only (Change 1/2); resolved to
        #    true world positions via the INSERT transform.
        try:
            columns = extract_columns(dxf)
        except Exception:
            columns = []

        # 5. Walls (geometry authoritative):
        #    Path B double-line + single-line + short piers (Change 5).
        #    Fix 2: also extract closed polyline walls.
        primitives = extract_wall_primitives(
            wall_lines,
            unit_to_mm=u2mm,
            polylines=wall_polylines,
            dedup_same_side=wall_conv.get("zero_is_walls", False),
        )
        wall_gap_source_lines = collect_wall_gap_lines(
            wall_lines,
            wall_polylines=wall_polylines,
            unit_to_mm=u2mm,
        )
        wall_gaps = derive_wall_gaps(
            wall_gap_source_lines,
            unit_to_mm=u2mm,
            layer_pred=(lambda _lyr: True) if wall_conv.get("zero_is_walls") else None,
        )
        wall_records = build_wall_records(primitives, profile, u2mm)

        # 6. Openings — measured entities, merged with schedule, then filtered
        #    against real wall-face gaps from the merged-face pipeline.
        openings, opening_filter_debug = extract_openings(
            dxf,
            schedule,
            wall_gaps=wall_gaps,
            wall_lines=wall_lines,
            columns=columns,
            return_debug=True,
            wall_runs=wall_records,
            w_is_windows=wall_conv.get("w_is_windows", False),
            wall_polylines=wall_polylines,
        )

        #    Change 7 — drop runs that coincide with an opening (e.g. line 164).
        wall_records, dropped_runs = dedupe_runs_vs_openings(wall_records, openings)
        #    Change 6 — subtract embedded RC columns (net = gross − overlaps).
        column_area_mm2 = subtract_columns(wall_records, columns)
        #    Change 3 — Compound Wall (and any hatched wall) as its own runs.
        existing_materials = {r.get("material") for r in wall_records}
        wall_records.extend(extract_hatch_walls(
            dxf.hatches, profile, u2mm,
            exclude_materials=existing_materials, legend_map=legend_map))
        #    Change 4 — group by material (source-aware: ANSI31@0 hatch = Compound
        #    Wall, ANSI32 / double-line = Brickwall).
        wall_groups = group_walls_by_material(wall_records, legend_map)

        # Round-3: keep polyline runs in wall reporting, but preserve volume
        # gross baseline by computing volume from structural runs only.
        volume_wall_groups = []
        for g in wall_groups:
            runs = [r for r in (g.get("runs") or [])
                    if r.get("kind") not in ("closed-polyline", "open-polyline")]
            if not runs:
                continue
            gross_len = sum(float(r.get("gross_length_mm") or r.get("length_mm") or 0.0) for r in runs)
            net_len = sum(float(r.get("net_length_mm") or r.get("length_mm") or 0.0) for r in runs)
            ded_len = sum(float(r.get("column_deduction_mm") or 0.0) for r in runs)
            volume_wall_groups.append({
                **g,
                "run_count": len(runs),
                "runs": runs,
                "gross_length_mm": round(gross_len, 1),
                "net_length_mm": round(net_len, 1),
                "column_deduction_mm": round(ded_len, 1),
                "total_length_mm": round(net_len, 1),
                "total_length_m": round(net_len / 1000.0, 3),
                "segment_count": len(runs),
            })

        # 7. Net volume — gross walls minus openings minus embedded RC columns.
        raw_profile_default = profile.get("default_thickness_mm") if isinstance(profile, dict) else None
        profile_default_thk = raw_profile_default if raw_profile_default is not None else 230.0
        volume = calculate_net_volume(
            volume_wall_groups, openings, wall_height_mm, api_cost_usd=0.0,
            column_area_mm2=column_area_mm2,
            profile_default_thickness_mm=profile_default_thk,
            default_thickness_mm=230.0)

        # 8. Reconciliation: integrity warnings + informational schedule map.
        warnings = reconcile(dxf, legend_map, schedule, wall_groups, columns, openings)
        warnings += _unconsumed_wall_warnings(
            dxf, wall_records + dropped_runs, wall_gap_lines=wall_gap_source_lines
        )
        legend_present = bool(legend_map)
        legend_used = any((g.get("classification_source") == "legend") for g in wall_groups)
        legend_notice = (
            None
            if legend_present
            else "Legend not detected; proceeding with profile/default material classification while preserving geometry-authoritative measurement."
        )
        sched_recon = reconcile_schedule(openings, schedule)

        result = {
            "schema_version": SCHEMA_VERSION,
            "file": file.filename,
            "engine": "geometry",
            "authoritative": True,
            "source_units": _unit_label(dxf.insunits),
            "wall_height_mm": wall_height_mm,
            "wall_height_display": _fmt_height(wall_height_mm),
            "length_rule": LENGTH_RULE,
            "length_definition": {
                "rule": LENGTH_RULE,
                "l_shaped_policy": "perimeter-trace, single run per continuous L wall",
                "applies_to": ["Path A", "Path B"],
            },
            "legend_status": {
                "present": legend_present,
                "required": False,
                "used": legend_used,
                "message": legend_notice,
            },
            "legend": legend_to_list(legend_map),
            "walls": wall_groups,
            "columns": columns,
            "openings": openings,
            "opening_filter_debug": opening_filter_debug,
            "wall_gaps": wall_gaps,
            "schedule": {
                "rows": schedule,
                "count": len(schedule),
                "opening_total_nos": sum(r.get("nos", 0) for r in schedule),
                "source": schedule_source,
            },
            "schedule_reconciliation": sched_recon,
            "plan": build_plan(dxf, wall_groups, columns, openings),
            "volume": {
                "gross_m3":      volume.gross_total_m3,
                "gross_ft3":     volume.gross_total_ft3,
                "deduction_m3":  volume.opening_deduction_total_m3,
                "deduction_ft3": volume.opening_deduction_total_ft3,
                "deduction_thickness_source": getattr(volume, "deduction_thickness_source", "profile_fallback"),
                "deduction_thickness_mm": getattr(volume, "deduction_thickness_mm", None),
                "column_deduction_m3":  volume.column_deduction_total_m3,
                "column_deduction_ft3": volume.column_deduction_total_ft3,
                "net_m3":        volume.net_total_m3,
                "net_ft3":       volume.net_total_ft3,
                "opening_count": volume.opening_count,
                "wall_height_mm": wall_height_mm,
            },
            "api": {
                "total_cost_usd": 0.0,            # geometry: no LLM, no cost
                "llm_used_for": "schedule_text_parse" if schedule_source == "llm_text_parse" else None,
            },
            "reconciliation_warnings": warnings,
            "notes": "Geometry-authoritative extraction. Columns, walls, openings "
                     "and volume are measured from the DXF; the LLM is restricted "
                     "to opening-schedule text parsing (fallback only) and never "
                     "produces counts or dimensions. Windows are detected for "
                     "wall\u2194wall, wall\u2194column and column\u2194column "
                     "boundaries: a column footprint edge is treated as a valid "
                     "opening jamb throughout clustering, gap-matching and "
                     "single-line handling, so windows packed against or "
                     "sandwiched between embedded columns are recovered.",
        }

        # Additive raw DXF layer catalog for the frontend Layers manager tab
        _layer_counts: dict[str, int] = {}
        for _h, _t, _lyr, _e in iter_all_entities(dxf):
            _name = (_lyr or "0").strip() or "0"
            _layer_counts[_name] = _layer_counts.get(_name, 0) + 1
        result["layers"] = [
            {"name": k, "count": v} for k, v in sorted(_layer_counts.items())
        ]

        if run_reconcile:
            all_entities = iter_all_entities(dxf)
            all_handles = {h for (h, _t, _l, _e) in all_entities}
            seen_handles = set()

            for g in wall_groups or []:
                for r in g.get("runs", []) or []:
                    src = r.get("source_entity_id")
                    if isinstance(src, list):
                        seen_handles.update(src)
                    elif isinstance(src, str):
                        seen_handles.add(src)

            for c in columns or []:
                blk = c.get("block_name")
                if blk:
                    seen_handles.add(f"block:{blk}:hatch:0")
                for inst in c.get("instances", []) or []:
                    x = inst.get("x_mm")
                    y = inst.get("y_mm")
                    if x is not None and y is not None:
                        seen_handles.add(f"column_instance:{x}:{y}")

            for o in openings or []:
                sid = o.get("source_entity_id")
                if sid:
                    seen_handles.add(str(sid))

            unaccounted = []
            for h, dtype, layer, ent in all_entities:
                if h in seen_handles:
                    continue
                unaccounted.append(UnaccountedEntity(
                    handle=h,
                    dxftype=dtype,
                    layer=layer or "",
                    bounding_box_mm=_entity_bbox_mm(ent, u2mm),
                ))

            result["reconciliation_report"] = asdict(ReconciliationReport(
                total_entities_in_file=len(all_handles),
                entities_processed=len(seen_handles),
                entities_unaccounted=unaccounted,
            ))

        # ── Visual reconciliation (additive, advisory, opt-in) ────────────────
        # Read-only post-processing: renders the DXF and asks Claude Vision to
        # cross-check the authoritative geometry counts. The geometry result is
        # NEVER modified — `reconciliation` is the only key this can add, and it
        # is absent unless reconcile=true was requested.
        if run_reconcile:
            report = await asyncio.to_thread(vision_reconcile, dxf, result)
            result["reconciliation"] = asdict(report)

        return result
    except ApiException:
        raise
    except Exception as exc:
        raise ApiException(
            500,
            "analyze_failed",
            "Analyze pipeline failed unexpectedly.",
            {"reason": str(exc)},
        ) from exc
    finally:
        os.unlink(tmp_path)


# ── /compare ─────────────────────────────────────────────────────────────────

@app.post("/compare")
async def compare_endpoint(
    request: Request,
    _user: dict[str, Any] | None = Depends(require_authenticated_user),
):
    """
    POST /compare

    Body (JSON): { "analyze_result": <the full /analyze response> }

    Calls Claude to produce a geometry-vs-schedule comparison table.
    Returns { comparison_rows: [...], summary: {...} }.
    """
    try:
        body = await request.json()
    except Exception:
        raise ApiException(400, "invalid_json_body", "Request body must be JSON.")

    analyze_result = body.get("analyze_result")
    if not analyze_result:
        raise ApiException(
            400,
            "missing_analyze_result",
            "Field 'analyze_result' is required (pass the full /analyze response).",
        )

    try:
        geometry_data = build_geometry_payload(analyze_result)
        schedule_data = build_schedule_payload(analyze_result)
        compare_timeout_s = float(os.environ.get("COMPARE_ENDPOINT_TIMEOUT_SECONDS") or "85")
        result = await asyncio.wait_for(
            asyncio.to_thread(run_comparison, geometry_data, schedule_data),
            timeout=compare_timeout_s,
        )
    except asyncio.TimeoutError as e:
        raise ApiException(
            504,
            "compare_timeout",
            "AI comparison timed out before proxy deadline. Please try again.",
        ) from e
    except ValueError as e:
        raise ApiException(400, "compare_invalid_input", str(e))
    except RuntimeError as e:
        raise ApiException(502, "compare_upstream_failed", str(e))
    except json.JSONDecodeError as e:
        raise ApiException(502, "compare_invalid_upstream_json", f"LLM returned invalid JSON: {e}")
    except Exception as e:
        raise ApiException(500, "compare_failed", str(e))

    return JSONResponse(content=result)


# ── /profiles ─────────────────────────────────────────────────────────────────

@app.get("/profiles")
def list_profiles(_user: dict[str, Any] | None = Depends(require_authenticated_user)):
    d = Path(PROFILES_DIR)
    if not d.exists(): return {"profiles": ["default"]}
    names = [p.stem for p in d.glob("*.json")]
    return {"profiles": names or ["default"]}

class ProfileBody(BaseModel):
    name: str
    profile: dict

@app.post("/profiles")
def create_profile(
    body: ProfileBody,
    _user: dict[str, Any] | None = Depends(require_authenticated_user),
):
    save_profile(PROFILES_DIR, body.profile, body.name)
    return {"saved": body.name}

# ── helpers ───────────────────────────────────────────────────────────────────

def _unconsumed_wall_warnings(
    dxf,
    wall_records,
    min_len_mm: float = 200.0,
    wall_gap_lines: list | None = None,
) -> list:
    """Warn for any structural wall-layer LINE not consumed by a wall run.

    Isolated unpaired stubs shorter than MIN_FACE_MM (e.g., titleblock/keyplan
    ticks or end-caps) cannot form a single-line wall run and are excluded
    unless they pair with a parallel wall face mate (dropped short pier).
    """
    u = getattr(dxf, "unit_to_mm", 25.4)
    consumed: set[int] = set()
    for r in wall_records:
        srcs = r.get("source_entity_id")
        if isinstance(srcs, list):
            for s in srcs:
                if isinstance(s, str) and s.startswith("line:"):
                    try:
                        consumed.add(int(s.split(":", 1)[1]))
                    except ValueError:
                        pass
        elif r.get("kind") not in ("closed-polyline", "open-polyline"):
            consumed.update(r.get("line_ids", []))

    candidate_pool = list(
        wall_gap_lines if wall_gap_lines is not None else [
            l for l in getattr(dxf, "lines", []) if is_wall_layer(l.layer)
        ]
    )
    orphans = []
    for l in getattr(dxf, "lines", []):
        if not is_wall_layer(l.layer) or l.id in consumed:
            continue
        len_mm = l.length * u
        if len_mm >= MIN_FACE_MM or (len_mm >= min_len_mm and _has_parallel_wall_mate(l, candidate_pool, u)):
            orphans.append(l)

    if not orphans:
        return []
    ids = sorted(l.id for l in orphans)
    return [f"{len(orphans)} wall-layer line(s) ≥ {min_len_mm:.0f}mm not "
            f"consumed by any wall run (possible dropped wall): ids {ids[:8]}"]


def _unit_label(code):
    return {1: "inches", 2: "feet", 4: "mm", 5: "cm", 6: "metres"}.get(code, f"code {code}")

def _fmt_height(mm):
    ft = mm / 304.8; ft_int = int(ft)
    inch = round((ft - ft_int) * 12)
    return f"{ft_int}′-{inch}″  ({mm:.0f} mm)"


_PLATFORM_MOUNT_ERROR: str | None = None


def _mount_platform_routes(target_app: FastAPI) -> bool:
    """Attach migrated Python PlanoHub platform routers onto the FastAPI app when installed."""
    global _PLATFORM_MOUNT_ERROR
    try:
        from fastapi.staticfiles import StaticFiles
        from planohub.core.config import get_upload_root
        from planohub.core.db import DatabasePoolNotInitializedError
        from planohub.core.exceptions import PlatformError, handle_platform_error
        from planohub.modules.admin.router import router as admin_router
        from planohub.modules.auth.router import router as auth_router
        from planohub.modules.base_pricing.router import router as base_pricing_router
        from planohub.modules.boq.router import api_boq_router, projects_boq_router
        from planohub.modules.builder.router import router as builder_router
        from planohub.modules.comparison.router import router as comparison_router
        from planohub.modules.estimates.router import router as estimates_router
        from planohub.modules.estimation.router import router as estimation_router
        from planohub.modules.notifications.router import router as notifications_router
        from planohub.modules.prices.router import router as prices_router
        from planohub.modules.projects.router import api_projects_router, projects_router
        from planohub.services.email import get_email_delivery_health
    except ImportError as exc:
        _PLATFORM_MOUNT_ERROR = str(exc)
        print(f"[Platform] Platform routes not mounted: {exc}")
        return False

    target_app.add_exception_handler(PlatformError, handle_platform_error)

    async def _handle_db_pool_unavailable(_request: Request, exc: DatabasePoolNotInitializedError):
        return JSONResponse(
            status_code=503,
            content={
                "error": str(exc),
                "code": "database_unavailable",
                "detail": str(exc),
            },
        )

    target_app.add_exception_handler(DatabasePoolNotInitializedError, _handle_db_pool_unavailable)

    upload_root = get_upload_root()
    upload_root.mkdir(parents=True, exist_ok=True)
    target_app.mount("/uploads", StaticFiles(directory=str(upload_root)), name="uploads")

    @target_app.get("/health/email")
    async def platform_health_email():
        health_info = get_email_delivery_health()
        return {
            "status": "degraded" if health_info["strategy"] == "unconfigured" else "ok",
            "timestamp": int(time.time() * 1000),
            "email": health_info,
        }

    target_app.include_router(auth_router)
    target_app.include_router(projects_router)
    target_app.include_router(api_projects_router)
    target_app.include_router(projects_boq_router)
    target_app.include_router(api_boq_router)
    target_app.include_router(base_pricing_router)
    target_app.include_router(builder_router)
    target_app.include_router(prices_router)
    target_app.include_router(notifications_router)
    target_app.include_router(admin_router)
    target_app.include_router(estimates_router)
    target_app.include_router(comparison_router)
    target_app.include_router(estimation_router)
    return True


_PLATFORM_MOUNTED = _mount_platform_routes(app)

_BBS_MOUNT_ERROR: str | None = None


def _mount_bbs_routes(target_app: FastAPI) -> bool:
    """Attach the independent BBS module routes without altering existing endpoints."""
    global _BBS_MOUNT_ERROR
    try:
        from bbs.errors import BBSError, handle_bbs_error
        from bbs.router import build_bbs_router
    except ImportError as exc:
        _BBS_MOUNT_ERROR = str(exc)
        print(f"[BBS] BBS routes not mounted: {exc}")
        return False

    target_app.add_exception_handler(BBSError, handle_bbs_error)
    target_app.include_router(build_bbs_router(require_authenticated_user))
    return True


_BBS_MOUNTED = _mount_bbs_routes(app)

_STATIC_DIR = Path(os.environ.get("STATIC_FRONTEND_DIR", "frontend/dist"))
if os.environ.get("SERVE_STATIC_FRONTEND", "").strip() in ("1", "true", "yes") and _STATIC_DIR.is_dir():
    from fastapi.staticfiles import StaticFiles
    app.mount("/", StaticFiles(directory=str(_STATIC_DIR), html=True), name="static")
