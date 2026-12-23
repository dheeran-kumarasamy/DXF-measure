"""Builder profile CRUD, architect builder directory, and awarded-project ratings."""
from __future__ import annotations

import json
from typing import Any

import psycopg

from planohub.core.db import query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows

_RATINGS_SCHEMA_READY = False


async def ensure_builder_ratings_schema() -> bool:
    """Idempotently ensure builder_ratings table exists even if startup migrations were skipped."""
    global _RATINGS_SCHEMA_READY
    if _RATINGS_SCHEMA_READY:
        return True
    try:
        async with transaction() as conn:
            async with conn.cursor() as cur:
                try:
                    await cur.execute("SET LOCAL lock_timeout = '5s'")
                except psycopg.Error:
                    pass
                await cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS builder_ratings (
                      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
                      award_id UUID REFERENCES awards(id) ON DELETE SET NULL,
                      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                      builder_org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
                      rated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                      rated_by_org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
                      rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
                      quality_rating SMALLINT CHECK (quality_rating IS NULL OR quality_rating BETWEEN 1 AND 5),
                      timeliness_rating SMALLINT CHECK (timeliness_rating IS NULL OR timeliness_rating BETWEEN 1 AND 5),
                      budget_rating SMALLINT CHECK (budget_rating IS NULL OR budget_rating BETWEEN 1 AND 5),
                      communication_rating SMALLINT CHECK (communication_rating IS NULL OR communication_rating BETWEEN 1 AND 5),
                      review_comment TEXT,
                      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                      UNIQUE (project_id, builder_org_id, rated_by_org_id)
                    )
                    """
                )
                await cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_builder_ratings_builder_org ON builder_ratings(builder_org_id)"
                )
                await cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_builder_ratings_project ON builder_ratings(project_id)"
                )
                await cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_builder_ratings_award ON builder_ratings(award_id)"
                )
        _RATINGS_SCHEMA_READY = True
        return True
    except psycopg.Error as err:
        print(f"[Builder Ratings] Schema check failed (non-fatal): {err}")
        return False


def _parse_star_rating(value: Any, *, field: str, required: bool = False) -> int | None:
    if value is None or str(value).strip() == "":
        if required:
            raise PlatformError(400, f"{field} must be a whole number between 1 and 5")
        return None
    try:
        numeric = float(str(value).strip())
    except ValueError as exc:
        raise PlatformError(400, f"{field} must be a whole number between 1 and 5") from exc
    if not numeric.is_integer() or int(numeric) < 1 or int(numeric) > 5:
        raise PlatformError(400, f"{field} must be a whole number between 1 and 5")
    return int(numeric)


def _round_avg(total: int, count: int) -> float | None:
    if count <= 0:
        return None
    return round(total / count, 1)


def _format_rating_row(row: dict[str, Any] | None, *, viewer_org_id: str | None = None) -> dict[str, Any] | None:
    if not row:
        return None
    ser = serialize_row(row) or {}
    rated_by_org_id = str(ser.get("rated_by_org_id")) if ser.get("rated_by_org_id") else None
    is_own_org = bool(viewer_org_id and rated_by_org_id and rated_by_org_id == str(viewer_org_id))
    return {
        "id": ser.get("id"),
        "awardId": ser.get("award_id"),
        "projectId": ser.get("project_id"),
        "projectName": ser.get("project_name") if is_own_org else "Platform Awarded Project",
        "projectBlockName": ser.get("project_block_name") if is_own_org else None,
        "builderOrgId": ser.get("builder_org_id"),
        "isOwnOrg": is_own_org,
        "rating": int(ser["rating"]) if ser.get("rating") is not None else None,
        "qualityRating": int(ser["quality_rating"]) if ser.get("quality_rating") is not None else None,
        "timelinessRating": int(ser["timeliness_rating"]) if ser.get("timeliness_rating") is not None else None,
        "budgetRating": int(ser["budget_rating"]) if ser.get("budget_rating") is not None else None,
        "communicationRating": int(ser["communication_rating"]) if ser.get("communication_rating") is not None else None,
        "reviewComment": str(ser.get("review_comment") or "").strip() or None,
        "createdAt": ser.get("created_at"),
        "updatedAt": ser.get("updated_at"),
    }


def _empty_rating_summary() -> dict[str, Any]:
    return {
        "averageRating": None,
        "ratingCount": 0,
        "avgQuality": None,
        "avgTimeliness": None,
        "avgBudget": None,
        "avgCommunication": None,
        "breakdown": {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0},
    }


def _build_rating_summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        return _empty_rating_summary()

    breakdown = {"1": 0, "2": 0, "3": 0, "4": 0, "5": 0}
    overall_sum = 0
    overall_cnt = 0
    cat_sums = {"quality": 0, "timeliness": 0, "budget": 0, "communication": 0}
    cat_cnts = {"quality": 0, "timeliness": 0, "budget": 0, "communication": 0}

    for row in rows:
        score = row.get("rating")
        if score is not None:
            score_int = int(score)
            if 1 <= score_int <= 5:
                overall_sum += score_int
                overall_cnt += 1
                breakdown[str(score_int)] += 1
        for key, col in (
            ("quality", "quality_rating"),
            ("timeliness", "timeliness_rating"),
            ("budget", "budget_rating"),
            ("communication", "communication_rating"),
        ):
            val = row.get(col)
            if val is not None:
                cat_sums[key] += int(val)
                cat_cnts[key] += 1

    return {
        "averageRating": _round_avg(overall_sum, overall_cnt),
        "ratingCount": overall_cnt,
        "avgQuality": _round_avg(cat_sums["quality"], cat_cnts["quality"]),
        "avgTimeliness": _round_avg(cat_sums["timeliness"], cat_cnts["timeliness"]),
        "avgBudget": _round_avg(cat_sums["budget"], cat_cnts["budget"]),
        "avgCommunication": _round_avg(cat_sums["communication"], cat_cnts["communication"]),
        "breakdown": breakdown,
    }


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


async def _fetch_builder_rating_summary_for_org(builder_org_id: str) -> dict[str, Any]:
    try:
        rows = await query_all(
            """
            SELECT rating, quality_rating, timeliness_rating, budget_rating, communication_rating
            FROM builder_ratings
            WHERE builder_org_id = %s
            """,
            (builder_org_id,),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42P01":
            raise
        return _empty_rating_summary()
    return _build_rating_summary(rows)


async def list_builder_profiles_for_org(architect_org_id: str) -> list[dict[str, Any]]:
    await ensure_builder_ratings_schema()

    try:
        rows = await query_all(
            """
            SELECT
              u.id AS user_id,
              u.email,
              u.organization_id,
              o.name AS organization_name,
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
              COALESCE(bp.is_visible_to_architects, false) AS is_visible_to_architects,
              bp.created_at,
              bp.updated_at
            FROM users u
            LEFT JOIN organizations o ON o.id = u.organization_id
            LEFT JOIN builder_profiles bp ON bp.user_id = u.id
            WHERE u.role = 'builder'
              AND COALESCE(u.is_active, true) = true
              AND (
                EXISTS (
                  SELECT 1
                  FROM user_invites ui
                  WHERE ui.role = 'builder'
                    AND ui.organization_id = %s
                    AND ui.cancelled_at IS NULL
                    AND (
                      (ui.user_id = u.id AND ui.accepted_at IS NOT NULL)
                      OR (
                        LOWER(TRIM(ui.email)) = LOWER(TRIM(u.email))
                        AND ui.expires_at > NOW()
                      )
                    )
                )
                OR (
                  u.organization_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1
                    FROM builder_invitations bi
                    JOIN projects p ON p.id = bi.project_id
                    JOIN users arch_u ON arch_u.id = p.architect_id
                    WHERE bi.builder_org_id = u.organization_id
                      AND bi.status IN ('pending', 'accepted')
                      AND arch_u.organization_id = %s
                  )
                )
                OR (
                  u.organization_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1
                    FROM estimates e
                    JOIN projects p ON p.id = e.project_id
                    JOIN users arch_u ON arch_u.id = p.architect_id
                    WHERE e.builder_org_id = u.organization_id
                      AND arch_u.organization_id = %s
                  )
                )
              )
            ORDER BY COALESCE(bp.updated_at, u.created_at) DESC
            """,
            (architect_org_id, architect_org_id, architect_org_id),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42703":
            raise
        rows = await query_all(
            """
            SELECT
              u.id AS user_id,
              u.email,
              u.organization_id,
              o.name AS organization_name,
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
              COALESCE(bp.is_visible_to_architects, false) AS is_visible_to_architects,
              bp.created_at,
              bp.updated_at
            FROM users u
            LEFT JOIN organizations o ON o.id = u.organization_id
            LEFT JOIN builder_profiles bp ON bp.user_id = u.id
            WHERE u.role = 'builder'
              AND (
                EXISTS (
                  SELECT 1
                  FROM user_invites ui
                  WHERE ui.role = 'builder'
                    AND ui.organization_id = %s
                    AND (
                      (ui.user_id = u.id AND ui.accepted_at IS NOT NULL)
                      OR (
                        LOWER(TRIM(ui.email)) = LOWER(TRIM(u.email))
                        AND ui.expires_at > NOW()
                      )
                    )
                )
                OR (
                  u.organization_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1
                    FROM builder_invitations bi
                    JOIN projects p ON p.id = bi.project_id
                    JOIN users arch_u ON arch_u.id = p.architect_id
                    WHERE bi.builder_org_id = u.organization_id
                      AND bi.status IN ('pending', 'accepted')
                      AND arch_u.organization_id = %s
                  )
                )
                OR (
                  u.organization_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1
                    FROM estimates e
                    JOIN projects p ON p.id = e.project_id
                    JOIN users arch_u ON arch_u.id = p.architect_id
                    WHERE e.builder_org_id = u.organization_id
                      AND arch_u.organization_id = %s
                  )
                )
              )
            ORDER BY COALESCE(bp.updated_at, u.created_at) DESC
            """,
            (architect_org_id, architect_org_id, architect_org_id),
        )

    if not rows:
        return []

    serialized_builders = serialize_rows(rows)
    builder_org_ids = sorted(
        {str(r["organization_id"]) for r in serialized_builders if r.get("organization_id")}
    )
    builder_user_ids = [str(r["user_id"]) for r in serialized_builders if r.get("user_id")]

    # Invite counts per builder user inside this architect organization
    invite_counts_by_user: dict[str, int] = {}
    if builder_user_ids:
        try:
            inv_rows = await query_all(
                """
                SELECT u.id AS user_id, COUNT(DISTINCT ui.project_id)::int AS invited_count
                FROM users u
                JOIN user_invites ui
                  ON ui.role = 'builder'
                 AND ui.organization_id = %s
                 AND ui.project_id IS NOT NULL
                 AND ui.cancelled_at IS NULL
                 AND (
                   (ui.user_id = u.id AND ui.accepted_at IS NOT NULL)
                   OR (
                     LOWER(TRIM(ui.email)) = LOWER(TRIM(u.email))
                     AND ui.expires_at > NOW()
                   )
                 )
                WHERE u.id = ANY(%s::uuid[])
                GROUP BY u.id
                """,
                (architect_org_id, builder_user_ids),
            )
        except psycopg.Error as err:
            if err.sqlstate != "42703":
                raise
            inv_rows = await query_all(
                """
                SELECT u.id AS user_id, COUNT(DISTINCT ui.project_id)::int AS invited_count
                FROM users u
                JOIN user_invites ui
                  ON ui.role = 'builder'
                 AND ui.organization_id = %s
                 AND ui.project_id IS NOT NULL
                 AND (
                   (ui.user_id = u.id AND ui.accepted_at IS NOT NULL)
                   OR (
                     LOWER(TRIM(ui.email)) = LOWER(TRIM(u.email))
                     AND ui.expires_at > NOW()
                   )
                 )
                WHERE u.id = ANY(%s::uuid[])
                GROUP BY u.id
                """,
                (architect_org_id, builder_user_ids),
            )
        invite_counts_by_user = {
            str(r["user_id"]): int(r["invited_count"] or 0) for r in inv_rows
        }

    # Estimate counts, platform awarded counts, org awarded project details, and platform ratings
    estimates_by_org: dict[str, int] = {}
    platform_awards_by_org: dict[str, int] = {}
    org_awards_by_org: dict[str, list[dict[str, Any]]] = {}
    raw_ratings_by_org: dict[str, list[dict[str, Any]]] = {}

    if builder_org_ids:
        est_rows = await query_all(
            """
            SELECT e.builder_org_id, COUNT(DISTINCT e.id)::int AS estimate_count
            FROM estimates e
            JOIN projects p ON p.id = e.project_id
            JOIN users arch_u ON arch_u.id = p.architect_id
            WHERE arch_u.organization_id = %s
              AND e.builder_org_id = ANY(%s::uuid[])
              AND e.status IN ('submitted', 'awarded')
            GROUP BY e.builder_org_id
            """,
            (architect_org_id, builder_org_ids),
        )
        estimates_by_org = {
            str(r["builder_org_id"]): int(r["estimate_count"] or 0) for r in est_rows
        }

        plat_award_rows = await query_all(
            """
            SELECT e.builder_org_id, COUNT(DISTINCT a.project_id)::int AS awarded_count
            FROM awards a
            JOIN estimate_revisions er ON er.id = a.estimate_revision_id
            JOIN estimates e ON e.id = er.estimate_id
            WHERE e.builder_org_id = ANY(%s::uuid[])
            GROUP BY e.builder_org_id
            """,
            (builder_org_ids,),
        )
        platform_awards_by_org = {
            str(r["builder_org_id"]): int(r["awarded_count"] or 0) for r in plat_award_rows
        }

        org_award_rows = await query_all(
            """
            SELECT
              a.id AS award_id,
              a.project_id,
              a.approved_at AS awarded_at,
              p.name AS project_name,
              p.block_name AS project_block_name,
              e.id AS estimate_id,
              e.builder_org_id,
              er.id AS revision_id,
              er.revision_number,
              er.grand_total
            FROM awards a
            JOIN estimate_revisions er ON er.id = a.estimate_revision_id
            JOIN estimates e ON e.id = er.estimate_id
            JOIN projects p ON p.id = a.project_id
            JOIN users arch_u ON arch_u.id = p.architect_id
            WHERE arch_u.organization_id = %s
              AND e.builder_org_id = ANY(%s::uuid[])
            ORDER BY a.approved_at DESC
            """,
            (architect_org_id, builder_org_ids),
        )
        for aw in serialize_rows(org_award_rows):
            org_key = str(aw["builder_org_id"])
            org_awards_by_org.setdefault(org_key, []).append(aw)

        try:
            rating_rows = await query_all(
                """
                SELECT
                  br.id,
                  br.award_id,
                  br.project_id,
                  br.builder_org_id,
                  br.rated_by_org_id,
                  br.rating,
                  br.quality_rating,
                  br.timeliness_rating,
                  br.budget_rating,
                  br.communication_rating,
                  br.review_comment,
                  br.created_at,
                  br.updated_at,
                  p.name AS project_name,
                  p.block_name AS project_block_name
                FROM builder_ratings br
                LEFT JOIN projects p ON p.id = br.project_id
                WHERE br.builder_org_id = ANY(%s::uuid[])
                ORDER BY br.updated_at DESC
                """,
                (builder_org_ids,),
            )
            for rr in serialize_rows(rating_rows):
                org_key = str(rr["builder_org_id"])
                raw_ratings_by_org.setdefault(org_key, []).append(rr)
        except psycopg.Error as err:
            if err.sqlstate != "42P01":
                raise

    out: list[dict[str, Any]] = []
    for row in serialized_builders:
        user_id = str(row["user_id"])
        builder_org_id = str(row["organization_id"]) if row.get("organization_id") else None
        photos = row.get("portfolio_photos")
        has_profile = bool(row.get("id"))
        profile_complete = _is_profile_complete(row)
        raw_org_ratings = raw_ratings_by_org.get(builder_org_id, []) if builder_org_id else []
        own_ratings_by_project = {
            str(r["project_id"]): _format_rating_row(r, viewer_org_id=architect_org_id)
            for r in raw_org_ratings
            if r.get("rated_by_org_id") and str(r["rated_by_org_id"]) == str(architect_org_id)
        }
        awarded_projects_payload = [
            {
                "awardId": aw.get("award_id"),
                "projectId": aw.get("project_id"),
                "projectName": aw.get("project_name"),
                "blockName": aw.get("project_block_name"),
                "estimateId": aw.get("estimate_id"),
                "revisionId": aw.get("revision_id"),
                "revisionNumber": aw.get("revision_number"),
                "grandTotal": aw.get("grand_total"),
                "awardedAt": aw.get("awarded_at"),
                "rating": own_ratings_by_project.get(str(aw.get("project_id"))),
            }
            for aw in (org_awards_by_org.get(builder_org_id, []) if builder_org_id else [])
        ]

        invited_count = invite_counts_by_user.get(user_id, 0)
        submitted_count = estimates_by_org.get(builder_org_id, 0) if builder_org_id else 0
        org_awarded_count = len(awarded_projects_payload)
        platform_awarded_count = (
            platform_awards_by_org.get(builder_org_id, 0) if builder_org_id else 0
        )

        relationship_tags: list[str] = []
        if org_awarded_count > 0:
            relationship_tags.append("Awarded")
        if submitted_count > 0:
            relationship_tags.append("Submitted Bid")
        if invited_count > 0 or not relationship_tags:
            relationship_tags.append("Invited")

        out.append(
            {
                "id": row.get("id") or user_id,
                "userId": user_id,
                "organizationId": builder_org_id,
                "organizationName": row.get("organization_name"),
                "email": row.get("email"),
                "companyName": row.get("company_name") or row.get("organization_name") or row.get("email"),
                "contactPhone": row.get("contact_phone"),
                "serviceLocations": row.get("service_locations"),
                "specialties": row.get("specialties"),
                "pastProjects": row.get("past_projects"),
                "portfolioLinks": row.get("portfolio_links"),
                "portfolioPhotos": photos if isinstance(photos, list) else [],
                "teamSize": row.get("team_size"),
                "minProjectBudget": row.get("min_project_budget"),
                "isVisibleToArchitects": bool(row.get("is_visible_to_architects")),
                "hasProfile": has_profile,
                "profileComplete": profile_complete,
                "relationshipTags": relationship_tags,
                "invitedProjectsCount": invited_count,
                "submittedEstimatesCount": submitted_count,
                "orgAwardedProjectsCount": org_awarded_count,
                "platformAwardedProjectsCount": platform_awarded_count,
                "ratingSummary": _build_rating_summary(raw_org_ratings),
                "reviews": [
                    _format_rating_row(r, viewer_org_id=architect_org_id)
                    for r in raw_org_ratings
                ],
                "awardedProjects": awarded_projects_payload,
                "updatedAt": row.get("updated_at") or row.get("created_at"),
            }
        )

    out.sort(
        key=lambda item: (
            -(item["ratingSummary"]["averageRating"] or 0.0),
            -(item["platformAwardedProjectsCount"] or 0),
            -(item["submittedEstimatesCount"] or 0),
            str(item.get("companyName") or "").lower(),
        )
    )
    return out


async def _assert_architect_in_project_org(
    project_id: str, user_id: str, architect_org_id: str
) -> dict[str, Any]:
    row = await query_one(
        """
        SELECT p.id, p.name, p.block_name, arch_u.organization_id
        FROM projects p
        JOIN users arch_u ON arch_u.id = p.architect_id
        JOIN users actor ON actor.id = %s
        WHERE p.id = %s
          AND actor.role = 'architect'
          AND actor.organization_id = %s
          AND arch_u.organization_id = %s
        LIMIT 1
        """,
        (user_id, project_id, architect_org_id, architect_org_id),
    )
    if not row:
        raise PlatformError(
            403,
            "Only architects in this project's organization can view or rate the awarded builder",
        )
    return row


async def get_project_builder_rating(
    project_id: str, user_id: str, architect_org_id: str
) -> dict[str, Any]:
    await ensure_builder_ratings_schema()
    await _assert_architect_in_project_org(project_id, user_id, architect_org_id)

    award = await query_one(
        """
        SELECT a.id AS award_id, er.id AS revision_id, e.builder_org_id
        FROM awards a
        JOIN estimate_revisions er ON er.id = a.estimate_revision_id
        JOIN estimates e ON e.id = er.estimate_id
        WHERE a.project_id = %s
        ORDER BY a.approved_at DESC
        LIMIT 1
        """,
        (project_id,),
    )
    if not award:
        return {
            "awarded": False,
            "awardId": None,
            "builderOrgId": None,
            "rating": None,
            "ratingSummary": _empty_rating_summary(),
        }

    builder_org_id = str(award["builder_org_id"])
    existing = await query_one(
        """
        SELECT br.*, p.name AS project_name, p.block_name AS project_block_name
        FROM builder_ratings br
        LEFT JOIN projects p ON p.id = br.project_id
        WHERE br.project_id = %s
          AND br.builder_org_id = %s
          AND br.rated_by_org_id = %s
        LIMIT 1
        """,
        (project_id, builder_org_id, architect_org_id),
    )
    summary = await _fetch_builder_rating_summary_for_org(builder_org_id)
    return {
        "awarded": True,
        "awardId": str(award["award_id"]),
        "builderOrgId": builder_org_id,
        "rating": _format_rating_row(existing, viewer_org_id=architect_org_id),
        "ratingSummary": summary,
    }


async def upsert_project_builder_rating(
    project_id: str,
    user_id: str,
    architect_org_id: str,
    data: dict[str, Any],
) -> dict[str, Any]:
    await ensure_builder_ratings_schema()
    await _assert_architect_in_project_org(project_id, user_id, architect_org_id)

    award = await query_one(
        """
        SELECT a.id AS award_id, er.id AS revision_id, e.builder_org_id
        FROM awards a
        JOIN estimate_revisions er ON er.id = a.estimate_revision_id
        JOIN estimates e ON e.id = er.estimate_id
        WHERE a.project_id = %s
        ORDER BY a.approved_at DESC
        LIMIT 1
        """,
        (project_id,),
    )
    if not award:
        raise PlatformError(
            400, "Only awarded projects can be rated. Award a builder before submitting a rating."
        )

    builder_org_id = str(award["builder_org_id"])
    overall = _parse_star_rating(data.get("rating"), field="rating", required=True)
    quality = _parse_star_rating(data.get("qualityRating"), field="qualityRating")
    timeliness = _parse_star_rating(data.get("timelinessRating"), field="timelinessRating")
    budget = _parse_star_rating(data.get("budgetRating"), field="budgetRating")
    communication = _parse_star_rating(
        data.get("communicationRating"), field="communicationRating"
    )
    comment = str(data.get("reviewComment") or "").strip()[:2000] or None

    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                """
                INSERT INTO builder_ratings (
                  award_id, project_id, builder_org_id, rated_by_user_id, rated_by_org_id,
                  rating, quality_rating, timeliness_rating, budget_rating, communication_rating,
                  review_comment, created_at, updated_at
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW(), NOW())
                ON CONFLICT (project_id, builder_org_id, rated_by_org_id)
                DO UPDATE SET
                  award_id = EXCLUDED.award_id,
                  rated_by_user_id = EXCLUDED.rated_by_user_id,
                  rating = EXCLUDED.rating,
                  quality_rating = EXCLUDED.quality_rating,
                  timeliness_rating = EXCLUDED.timeliness_rating,
                  budget_rating = EXCLUDED.budget_rating,
                  communication_rating = EXCLUDED.communication_rating,
                  review_comment = EXCLUDED.review_comment,
                  updated_at = NOW()
                RETURNING *
                """,
                (
                    award["award_id"],
                    project_id,
                    builder_org_id,
                    user_id,
                    architect_org_id,
                    overall,
                    quality,
                    timeliness,
                    budget,
                    communication,
                    comment,
                ),
            )
            saved = await cur.fetchone()
            await cur.execute(
                """
                INSERT INTO audit_logs (project_id, user_id, action, metadata)
                VALUES (%s, %s, 'BUILDER_RATED', %s::jsonb)
                """,
                (
                    project_id,
                    user_id,
                    json.dumps(
                        {
                            "awardId": str(award["award_id"]),
                            "builderOrgId": builder_org_id,
                            "rating": overall,
                        }
                    ),
                ),
            )

    saved_with_proj = await query_one(
        """
        SELECT br.*, p.name AS project_name, p.block_name AS project_block_name
        FROM builder_ratings br
        LEFT JOIN projects p ON p.id = br.project_id
        WHERE br.id = %s
        LIMIT 1
        """,
        (saved["id"],),
    )
    summary = await _fetch_builder_rating_summary_for_org(builder_org_id)
    return {
        "rating": _format_rating_row(saved_with_proj, viewer_org_id=architect_org_id),
        "ratingSummary": summary,
    }
