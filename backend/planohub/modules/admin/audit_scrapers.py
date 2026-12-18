"""Admin dashboard, deviation alert resolution, audit log, and manual scraper triggers."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, Query

from planohub.core.db import query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_rows
from planohub.modules.admin.rbac import (
    get_admin_user_id,
    log_admin_action,
    module_access_guard,
    parse_pagination,
)
from planohub.modules.builder.schemas import BuilderFlexibleBody
from planohub.services import scrapers as scrapers_service

router = APIRouter()


@router.get("/dashboard")
async def get_admin_dashboard(
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    counts_row = await query_one(
        """
        SELECT
          (SELECT COUNT(*)::int FROM users) AS users,
          (SELECT COUNT(*)::int FROM organizations) AS organizations,
          (SELECT COUNT(*)::int FROM projects) AS projects,
          (SELECT COUNT(*)::int FROM estimates) AS estimates,
          (SELECT COUNT(*)::int FROM boqs) AS boqs,
          (SELECT COUNT(*)::int FROM dealers) AS dealers,
          (SELECT COUNT(*)::int FROM price_alerts WHERE is_active = true) AS active_alerts,
          (SELECT COUNT(*)::int FROM audit_logs WHERE action = 'ESTIMATE_MARKET_DEVIATION_ALERT') AS deviation_alerts,
          (SELECT created_at FROM audit_logs WHERE action = 'admin.scrapers.run' ORDER BY created_at DESC LIMIT 1) AS last_scraper_run_at
        """
    )
    recent_rows = await query_all(
        """
        SELECT al.id, al.action, al.metadata, al.created_at, u.email AS user_email
        FROM audit_logs al
        LEFT JOIN users u ON u.id = al.user_id
        ORDER BY al.created_at DESC
        LIMIT 20
        """
    )
    c = counts_row or {}
    last_run = c.get("last_scraper_run_at")
    return {
        "summary": {
            "users": int(c.get("users") or 0),
            "organizations": int(c.get("organizations") or 0),
            "projects": int(c.get("projects") or 0),
            "estimates": int(c.get("estimates") or 0),
            "boqUploads": int(c.get("boqs") or 0),
            "dealers": int(c.get("dealers") or 0),
            "activePriceAlerts": int(c.get("active_alerts") or 0),
            "marketDeviationAlerts": int(c.get("deviation_alerts") or 0),
        },
        "recentActivity": serialize_rows(recent_rows),
        "systemHealth": {
            "database": "connected",
            "lastScraperRunAt": last_run.isoformat() if last_run else None,
        },
    }


@router.get("/deviation-alerts")
async def list_deviation_alerts(
    minDeviationPercent: float = Query(default=0.0),
    status: str = Query(default="open"),
    direction: str = Query(default="all"),
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    min_pct = max(0.0, float(minDeviationPercent or 0.0))
    status_norm = status.lower() if status.lower() in {"open", "resolved", "all"} else "open"
    dir_norm = (
        direction.lower()
        if direction.lower() in {"all", "above_market", "below_market", "mixed"}
        else "all"
    )

    if status_norm == "all":
        status_count_where = ""
        resolved_row_where = ""
    elif status_norm == "resolved":
        status_count_where = """
          AND EXISTS (
            SELECT 1 FROM audit_logs rs
            WHERE rs.action = 'ESTIMATE_MARKET_DEVIATION_RESOLVED'
              AND (rs.metadata->>'alertId') = al.id::text
          )
        """
        resolved_row_where = "AND resolved.resolved_at IS NOT NULL"
    else:
        status_count_where = """
          AND NOT EXISTS (
            SELECT 1 FROM audit_logs rs
            WHERE rs.action = 'ESTIMATE_MARKET_DEVIATION_RESOLVED'
              AND (rs.metadata->>'alertId') = al.id::text
          )
        """
        resolved_row_where = "AND resolved.resolved_at IS NULL"

    resolved_direction_sql = """
      COALESCE(
        NULLIF(al.metadata->>'deviationDirection', ''),
        CASE
          WHEN COALESCE((al.metadata->>'belowMarketCount')::int, 0) > 0
               AND COALESCE((al.metadata->>'aboveMarketCount')::int, 0) > 0
            THEN 'mixed'
          WHEN COALESCE((al.metadata->>'belowMarketCount')::int, 0) > 0
            THEN 'below_market'
          ELSE 'above_market'
        END
      )
    """

    dir_where = "" if dir_norm == "all" else f"AND {resolved_direction_sql} = %s"
    total_params: list[Any] = [min_pct] if dir_norm == "all" else [min_pct, dir_norm]

    total_row = await query_one(
        f"""
        SELECT COUNT(*)::int AS count
        FROM audit_logs al
        WHERE al.action = 'ESTIMATE_MARKET_DEVIATION_ALERT'
          AND COALESCE((al.metadata->>'maxDeviationPercent')::numeric, 0) >= %s
          {dir_where}
          {status_count_where}
        """,
        total_params,
    )

    dir_counts_rows = await query_all(
        f"""
        SELECT {resolved_direction_sql} AS direction, COUNT(*)::int AS count
        FROM audit_logs al
        WHERE al.action = 'ESTIMATE_MARKET_DEVIATION_ALERT'
          AND COALESCE((al.metadata->>'maxDeviationPercent')::numeric, 0) >= %s
          {status_count_where}
        GROUP BY 1
        """,
        (min_pct,),
    )
    direction_counts = {"all": 0, "above_market": 0, "below_market": 0, "mixed": 0}
    for row in dir_counts_rows:
        k = str(row.get("direction") or "above_market")
        cnt = int(row.get("count") or 0)
        if k in direction_counts:
            direction_counts[k] = cnt
        direction_counts["all"] += cnt

    row_params = [*total_params, page_size, offset]
    rows = await query_all(
        f"""
        SELECT al.id, al.project_id, al.user_id, u.email AS user_email,
               al.action, al.metadata, al.created_at,
               resolved.resolved_at,
               resolved.resolved_by_user_id,
               resolved.resolved_by_email,
               resolved.resolved_note
        FROM audit_logs al
        LEFT JOIN users u ON u.id = al.user_id
        LEFT JOIN LATERAL (
          SELECT
            rs.created_at AS resolved_at,
            rs.user_id AS resolved_by_user_id,
            ru.email AS resolved_by_email,
            (rs.metadata->>'note') AS resolved_note
          FROM audit_logs rs
          LEFT JOIN users ru ON ru.id = rs.user_id
          WHERE rs.action = 'ESTIMATE_MARKET_DEVIATION_RESOLVED'
            AND (rs.metadata->>'alertId') = al.id::text
          ORDER BY rs.created_at DESC
          LIMIT 1
        ) resolved ON true
        WHERE al.action = 'ESTIMATE_MARKET_DEVIATION_ALERT'
          AND COALESCE((al.metadata->>'maxDeviationPercent')::numeric, 0) >= %s
          {dir_where}
          {resolved_row_where}
        ORDER BY al.created_at DESC
        LIMIT %s OFFSET %s
        """,
        row_params,
    )
    return {
        "items": serialize_rows(rows),
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "total": int((total_row or {}).get("count") or 0),
        },
        "directionCounts": direction_counts,
    }


@router.post("/deviation-alerts/{alert_id}/resolve")
async def resolve_deviation_alert(
    alert_id: str,
    body: BuilderFlexibleBody | None = None,
    admin: dict[str, Any] = Depends(module_access_guard),
):
    resolver_uid = get_admin_user_id(admin)
    if not resolver_uid:
        raise PlatformError(401, "Unauthorized")
    note = str((body.model_dump() if body else {}).get("note") or "").strip()

    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                SELECT id, project_id
                FROM audit_logs
                WHERE id = %s AND action = 'ESTIMATE_MARKET_DEVIATION_ALERT'
                LIMIT 1
                """,
                (alert_id,),
            )
            alert_row = await cur.fetchone()
            if not alert_row:
                raise PlatformError(404, "Deviation alert not found")

            await cur.execute(
                """
                SELECT id
                FROM audit_logs
                WHERE action = 'ESTIMATE_MARKET_DEVIATION_RESOLVED'
                  AND (metadata->>'alertId') = %s
                LIMIT 1
                """,
                (alert_id,),
            )
            if await cur.fetchone():
                raise PlatformError(409, "Deviation alert already resolved")

            await cur.execute(
                """
                INSERT INTO audit_logs (project_id, user_id, action, metadata)
                VALUES (%s, %s, 'ESTIMATE_MARKET_DEVIATION_RESOLVED', %s::jsonb)
                """,
                (
                    alert_row.get("project_id"),
                    resolver_uid,
                    json.dumps({"alertId": alert_id, "note": note or None}),
                ),
            )

    return {"success": True, "alertId": alert_id, "resolved": True}


@router.get("/audit")
async def list_audit_logs(
    pag: tuple[int, int, int] = Depends(parse_pagination),
    _admin: dict[str, Any] = Depends(module_access_guard),
):
    page, page_size, offset = pag
    total_row = await query_one("SELECT COUNT(*)::int AS count FROM audit_logs")
    rows = await query_all(
        """
        SELECT al.id, al.project_id, al.user_id, u.email AS user_email,
               al.action, al.metadata, al.created_at
        FROM audit_logs al
        LEFT JOIN users u ON u.id = al.user_id
        ORDER BY al.created_at DESC
        LIMIT %s OFFSET %s
        """,
        (page_size, offset),
    )
    return {
        "items": serialize_rows(rows),
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "total": int((total_row or {}).get("count") or 0),
        },
    }


@router.post("/scrapers/run")
async def trigger_scrapers(
    source: str = Query(default="all"),
    admin: dict[str, Any] = Depends(module_access_guard),
):
    norm_source = source.lower()
    selected = (
        norm_source if norm_source in {"indiamart", "pwd", "aggregator"} else None
    )
    result = await scrapers_service.run_scrapers(selected)
    await log_admin_action(
        admin,
        "admin.scrapers.run",
        {"source": selected or "all", "result": result},
    )
    return result


@router.post("/scrapers/run-labour")
async def trigger_labour_scraper(
    admin: dict[str, Any] = Depends(module_access_guard),
):
    result = await scrapers_service.run_labour_scraper()
    await log_admin_action(admin, "admin.scrapers.run-labour", {"result": result})
    return result


@router.post("/scrapers/run-all-materials")
async def trigger_all_materials_scraper(
    admin: dict[str, Any] = Depends(module_access_guard),
):
    result = await scrapers_service.run_all_materials_scraper()
    await log_admin_action(
        admin, "admin.scrapers.run-all-materials", {"result": result}
    )
    return result
