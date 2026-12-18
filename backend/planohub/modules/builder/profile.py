"""Builder profile CRUD and architect builder directory."""
from __future__ import annotations

from typing import Any

import psycopg

from planohub.core.db import query_all, query_one, transaction
from planohub.core.json_utils import serialize_row, serialize_rows


def _is_profile_complete(row: dict[str, Any] | None) -> bool:
    if not row:
        return False
    return all(
        bool(str(row.get(col) or "").strip())
        for col in ("company_name", "contact_phone", "service_locations", "specialties")
    )


def _format_profile(row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not row:
        return None
    ser = serialize_row(row) or {}
    photos = ser.get("portfolio_photos")
    return {
        "id": ser.get("id"),
        "userId": ser.get("user_id"),
        "companyName": ser.get("company_name"),
        "contactPhone": ser.get("contact_phone"),
        "serviceLocations": ser.get("service_locations"),
        "specialties": ser.get("specialties"),
        "pastProjects": ser.get("past_projects"),
        "portfolioLinks": ser.get("portfolio_links"),
        "portfolioPhotos": photos if isinstance(photos, list) else [],
        "teamSize": ser.get("team_size"),
        "minProjectBudget": ser.get("min_project_budget"),
        "isVisibleToArchitects": ser.get("is_visible_to_architects"),
        "profileComplete": _is_profile_complete(row),
        "createdAt": ser.get("created_at"),
        "updatedAt": ser.get("updated_at"),
    }


async def get_builder_profile(user_id: str) -> dict[str, Any] | None:
    row = await query_one(
        "SELECT * FROM builder_profiles WHERE user_id = %s LIMIT 1", (user_id,)
    )
    return _format_profile(row)


async def upsert_builder_profile(
    user_id: str, data: dict[str, Any]
) -> dict[str, Any] | None:
    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id FROM builder_profiles WHERE user_id = %s LIMIT 1", (user_id,)
            )
            existing = await cur.fetchone()

            if not existing:
                try:
                    async with conn.transaction():
                        await cur.execute(
                            """
                            INSERT INTO builder_profiles
                              (user_id, company_name, contact_phone, service_locations, specialties,
                               past_projects, portfolio_links, portfolio_photos, team_size,
                               min_project_budget, is_visible_to_architects)
                            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                            RETURNING *
                            """,
                            (
                                user_id,
                                data.get("companyName"),
                                data.get("contactPhone"),
                                data.get("serviceLocations"),
                                data.get("specialties"),
                                data.get("pastProjects"),
                                data.get("portfolioLinks"),
                                data.get("portfolioPhotos")
                                if data.get("portfolioPhotos") is not None
                                else [],
                                data.get("teamSize"),
                                data.get("minProjectBudget"),
                                bool(data.get("isVisibleToArchitects", False)),
                            ),
                        )
                        row = await cur.fetchone()
                except psycopg.Error as err:
                    if err.sqlstate != "42703":
                        raise
                    await cur.execute(
                        """
                        INSERT INTO builder_profiles
                          (user_id, company_name, contact_phone, service_locations, specialties,
                           past_projects, portfolio_links, team_size,
                           min_project_budget, is_visible_to_architects)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                        RETURNING *
                        """,
                        (
                            user_id,
                            data.get("companyName"),
                            data.get("contactPhone"),
                            data.get("serviceLocations"),
                            data.get("specialties"),
                            data.get("pastProjects"),
                            data.get("portfolioLinks"),
                            data.get("teamSize"),
                            data.get("minProjectBudget"),
                            bool(data.get("isVisibleToArchitects", False)),
                        ),
                    )
                    row = await cur.fetchone()
                return _format_profile(row)

            mapping = [
                ("companyName", "company_name"),
                ("contactPhone", "contact_phone"),
                ("serviceLocations", "service_locations"),
                ("specialties", "specialties"),
                ("pastProjects", "past_projects"),
                ("portfolioLinks", "portfolio_links"),
                ("portfolioPhotos", "portfolio_photos"),
                ("teamSize", "team_size"),
                ("minProjectBudget", "min_project_budget"),
                ("isVisibleToArchitects", "is_visible_to_architects"),
            ]
            set_clauses = [f"{col} = %s" for key, col in mapping if key in data]
            params = [data[key] for key, _ in mapping if key in data]

            if not set_clauses:
                await cur.execute(
                    "SELECT * FROM builder_profiles WHERE user_id = %s LIMIT 1",
                    (user_id,),
                )
                row = await cur.fetchone()
                return _format_profile(row)

            set_clauses.append("updated_at = NOW()")
            params.append(user_id)
            try:
                async with conn.transaction():
                    await cur.execute(
                        f"UPDATE builder_profiles SET {', '.join(set_clauses)} WHERE user_id = %s RETURNING *",
                        params,
                    )
                    row = await cur.fetchone()
            except psycopg.Error as err:
                if err.sqlstate != "42703":
                    raise
                filtered_clauses = [
                    f"{col} = %s"
                    for key, col in mapping
                    if key in data and col != "portfolio_photos"
                ]
                filtered_params = [
                    data[key]
                    for key, col in mapping
                    if key in data and col != "portfolio_photos"
                ]
                filtered_clauses.append("updated_at = NOW()")
                filtered_params.append(user_id)
                await cur.execute(
                    f"UPDATE builder_profiles SET {', '.join(filtered_clauses)} WHERE user_id = %s RETURNING *",
                    filtered_params,
                )
                row = await cur.fetchone()
            return _format_profile(row)


async def list_builder_profiles_for_org(architect_org_id: str) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT
          u.id AS user_id,
          u.email,
          bp.id,
          bp.company_name,
          bp.contact_phone,
          bp.service_locations,
          bp.specialties,
          bp.past_projects,
          bp.portfolio_links,
          bp.portfolio_photos,
          bp.team_size,
          bp.min_project_budget,
          bp.updated_at
        FROM builder_profiles bp
        JOIN users u ON u.id = bp.user_id
        WHERE bp.is_visible_to_architects = true
          AND (
            u.id IN (
              SELECT ui.user_id
              FROM user_invites ui
              WHERE ui.organization_id = %s
                AND ui.role = 'builder'
                AND ui.accepted_at IS NOT NULL
                AND ui.user_id IS NOT NULL
            )
            OR u.organization_id IN (
              SELECT bi.builder_org_id
              FROM builder_invitations bi
              WHERE bi.status = 'accepted'
                AND bi.project_id IN (
                  SELECT id FROM projects WHERE architect_id IN (
                    SELECT id FROM users WHERE organization_id = %s AND role = 'architect'
                  )
                )
            )
          )
        ORDER BY bp.updated_at DESC
        """,
        (architect_org_id, architect_org_id),
    )
    out: list[dict[str, Any]] = []
    for row in serialize_rows(rows):
        photos = row.get("portfolio_photos")
        out.append(
            {
                "id": row.get("id"),
                "userId": row.get("user_id"),
                "email": row.get("email"),
                "companyName": row.get("company_name"),
                "contactPhone": row.get("contact_phone"),
                "serviceLocations": row.get("service_locations"),
                "specialties": row.get("specialties"),
                "pastProjects": row.get("past_projects"),
                "portfolioLinks": row.get("portfolio_links"),
                "portfolioPhotos": photos if isinstance(photos, list) else [],
                "teamSize": row.get("team_size"),
                "minProjectBudget": row.get("min_project_budget"),
                "updatedAt": row.get("updated_at"),
            }
        )
    return out
