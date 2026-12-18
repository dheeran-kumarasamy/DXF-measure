"""Dealer profile, category scoping, and versioned dealer price service."""
from __future__ import annotations

from typing import Any

import psycopg

from planohub.core.db import execute, query_all, query_one, transaction
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows


def _format_dealer_profile(row: dict[str, Any]) -> dict[str, Any]:
    ser = serialize_row(row) or {}
    cat_ids = ser.get("product_category_ids") or []
    cat_names = ser.get("product_category_names") or []
    return {
        "id": ser.get("id"),
        "userId": ser.get("user_id"),
        "organizationId": ser.get("organization_id"),
        "productCategoryId": ser.get("product_category_id"),
        "productCategoryIds": [str(x) for x in cat_ids if x]
        if isinstance(cat_ids, list)
        else [],
        "shopName": ser.get("shop_name"),
        "location": ser.get("location"),
        "contactNumber": ser.get("contact_number"),
        "email": ser.get("email"),
        "city": ser.get("city"),
        "state": ser.get("state"),
        "productCategoryName": ser.get("product_category_name"),
        "productCategoryNames": [str(x) for x in cat_names if x]
        if isinstance(cat_names, list)
        else [],
        "isApproved": bool(ser.get("is_approved")),
        "approvalDate": ser.get("approval_date"),
        "approvedBy": ser.get("approved_by"),
        "createdAt": ser.get("created_at"),
        "updatedAt": ser.get("updated_at"),
    }


def _format_dealer_price(row: dict[str, Any], *, include_material: bool = False) -> dict[str, Any]:
    ser = serialize_row(row) or {}
    out: dict[str, Any] = {
        "id": ser.get("id"),
        "dealerId": ser.get("dealer_id"),
        "materialId": ser.get("material_id"),
        "price": float(ser.get("price") or 0),
        "minimumQuantity": ser.get("minimum_quantity") or 1,
        "unitOfSale": ser.get("unit_of_sale"),
        "notes": ser.get("notes"),
        "isActive": bool(ser.get("is_active")),
        "version": ser.get("version"),
        "createdAt": ser.get("created_at"),
        "updatedAt": ser.get("updated_at"),
    }
    if include_material:
        out["materialName"] = ser.get("material_name")
        out["categoryName"] = ser.get("category_name")
        out["unit"] = ser.get("unit")
    return out


async def create_dealer_profile(
    user_id: str,
    shop_name: str,
    email: str,
    location: str | None = None,
    contact_number: str | None = None,
    city: str | None = None,
    state: str | None = None,
    organization_id: str | None = None,
    product_category_id: str | None = None,
) -> dict[str, Any]:
    row = await query_one(
        """
        INSERT INTO dealers (
          user_id, shop_name, email, location, contact_number, city, state, organization_id, product_category_id
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING
          id, user_id, organization_id, product_category_id, shop_name, location, contact_number, email,
          city, state, is_approved, approval_date, approved_by, created_at, updated_at
        """,
        (
            user_id,
            shop_name,
            email,
            location or None,
            contact_number or None,
            city or None,
            state or None,
            organization_id or None,
            product_category_id or None,
        ),
    )
    return _format_dealer_profile(row or {})


async def _get_dealer_by_column(col: str, value: str) -> dict[str, Any] | None:
    try:
        row = await query_one(
            f"""
            SELECT
              d.id, d.user_id, d.organization_id, d.product_category_id, d.shop_name, d.location, d.contact_number, d.email,
              d.city, d.state, d.is_approved, d.approval_date, d.approved_by, d.created_at, d.updated_at,
              COALESCE(
                ARRAY_AGG(DISTINCT dpc.category_id) FILTER (WHERE dpc.category_id IS NOT NULL),
                ARRAY[]::uuid[]
              ) AS product_category_ids,
              COALESCE(
                ARRAY_AGG(DISTINCT mcs.name) FILTER (WHERE mcs.name IS NOT NULL),
                ARRAY[]::text[]
              ) AS product_category_names
            FROM dealers d
            LEFT JOIN dealer_product_categories dpc ON dpc.dealer_id = d.id
            LEFT JOIN material_categories mcs ON mcs.id = dpc.category_id
            WHERE d.{col} = %s
            GROUP BY d.id, d.user_id, d.organization_id, d.product_category_id, d.shop_name, d.location, d.contact_number, d.email,
              d.city, d.state, d.is_approved, d.approval_date, d.approved_by, d.created_at, d.updated_at
            """,
            (value,),
        )
    except psycopg.Error as err:
        if err.sqlstate != "42P01":
            raise
        row = await query_one(
            f"""
            SELECT
              d.id, d.user_id, d.organization_id, d.product_category_id, d.shop_name, d.location, d.contact_number, d.email,
              d.city, d.state, d.is_approved, d.approval_date, d.approved_by, d.created_at, d.updated_at
            FROM dealers d
            WHERE d.{col} = %s
            """,
            (value,),
        )
    return _format_dealer_profile(row) if row else None


async def get_dealer_by_id(dealer_id: str) -> dict[str, Any] | None:
    return await _get_dealer_by_column("id", dealer_id)


async def get_dealer_by_user_id(user_id: str) -> dict[str, Any] | None:
    return await _get_dealer_by_column("user_id", user_id)


async def get_all_approved_dealers() -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT
          d.id, d.user_id, d.organization_id, d.product_category_id, d.shop_name, d.location, d.contact_number, d.email,
          d.city, d.state, d.is_approved, d.approval_date, d.approved_by, d.created_at, d.updated_at,
          mc.name AS product_category_name
        FROM dealers d
        LEFT JOIN material_categories mc ON mc.id = d.product_category_id
        WHERE d.is_approved = true
        ORDER BY d.shop_name ASC
        """
    )
    return [_format_dealer_profile(r) for r in rows]


async def get_dealers_by_city(city: str) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT
          d.id, d.user_id, d.organization_id, d.product_category_id, d.shop_name, d.location, d.contact_number, d.email,
          d.city, d.state, d.is_approved, d.approval_date, d.approved_by, d.created_at, d.updated_at,
          mc.name AS product_category_name
        FROM dealers d
        LEFT JOIN material_categories mc ON mc.id = d.product_category_id
        WHERE d.city = %s AND d.is_approved = true
        ORDER BY d.shop_name ASC
        """,
        (city,),
    )
    return [_format_dealer_profile(r) for r in rows]


async def update_dealer_profile(
    dealer_id: str, updates: dict[str, Any]
) -> dict[str, Any]:
    fields: list[str] = []
    values: list[Any] = []

    raw_cat_ids = updates.get("productCategoryIds")
    normalized_cat_ids: list[str] | None = None
    if isinstance(raw_cat_ids, list):
        seen: set[str] = set()
        normalized_cat_ids = []
        for cid in raw_cat_ids:
            s = str(cid or "").strip()
            if s and s not in seen:
                seen.add(s)
                normalized_cat_ids.append(s)

    if normalized_cat_ids is not None:
        if normalized_cat_ids:
            valid = await query_all(
                "SELECT id FROM material_categories WHERE id = ANY(%s::uuid[])",
                (normalized_cat_ids,),
            )
            if len(valid) != len(normalized_cat_ids):
                raise PlatformError(400, "One or more productCategoryIds are invalid")
        fields.append("product_category_id = %s")
        values.append(normalized_cat_ids[0] if normalized_cat_ids else None)

    for key, col in (
        ("shopName", "shop_name"),
        ("location", "location"),
        ("contactNumber", "contact_number"),
        ("email", "email"),
        ("city", "city"),
        ("state", "state"),
    ):
        if key in updates:
            fields.append(f"{col} = %s")
            values.append(updates[key])

    if normalized_cat_ids is None and "productCategoryId" in updates:
        fields.append("product_category_id = %s")
        values.append(updates.get("productCategoryId") or None)

    fields.append("updated_at = now()")
    values.append(dealer_id)

    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                f"""
                UPDATE dealers
                SET {', '.join(fields)}
                WHERE id = %s
                RETURNING id
                """,
                values,
            )
            if not await cur.fetchone():
                raise PlatformError(404, "Dealer not found")

            if normalized_cat_ids is not None:
                await cur.execute(
                    "DELETE FROM dealer_product_categories WHERE dealer_id = %s",
                    (dealer_id,),
                )
                if normalized_cat_ids:
                    await cur.execute(
                        """
                        INSERT INTO dealer_product_categories (dealer_id, category_id)
                        SELECT %s, category_id
                        FROM UNNEST(%s::uuid[]) AS category_id
                        ON CONFLICT (dealer_id, category_id) DO NOTHING
                        """,
                        (dealer_id, normalized_cat_ids),
                    )

    refreshed = await get_dealer_by_id(dealer_id)
    if not refreshed:
        raise PlatformError(404, "Dealer not found")
    return refreshed


async def approve_dealer_profile(
    dealer_id: str, approved_by_user_id: str
) -> dict[str, Any]:
    row = await query_one(
        """
        UPDATE dealers
        SET is_approved = true, approval_date = now(), approved_by = %s, updated_at = now()
        WHERE id = %s
        RETURNING
          id, user_id, organization_id, product_category_id, shop_name, location, contact_number, email,
          city, state, is_approved, approval_date, approved_by, created_at, updated_at
        """,
        (approved_by_user_id, dealer_id),
    )
    if not row:
        raise PlatformError(404, "Dealer not found")
    return _format_dealer_profile(row)


async def set_dealer_price(
    dealer_id: str,
    material_id: str,
    price: float,
    minimum_quantity: int | None = None,
    unit_of_sale: str | None = None,
    notes: str | None = None,
) -> dict[str, Any]:
    allowed = await query_one(
        """
        SELECT
          d.user_id AS dealer_user_id,
          d.product_category_id,
          mc.name AS category_name,
          COALESCE(
            ARRAY_AGG(DISTINCT dpc.category_id) FILTER (WHERE dpc.category_id IS NOT NULL),
            ARRAY[]::uuid[]
          ) AS selected_category_ids,
          COALESCE(
            ARRAY_AGG(DISTINCT mcs.name) FILTER (WHERE mcs.name IS NOT NULL),
            ARRAY[]::text[]
          ) AS selected_category_names
        FROM dealers d
        LEFT JOIN material_categories mc ON mc.id = d.product_category_id
        LEFT JOIN dealer_product_categories dpc ON dpc.dealer_id = d.id
        LEFT JOIN material_categories mcs ON mcs.id = dpc.category_id
        WHERE d.id = %s
        GROUP BY d.user_id, d.product_category_id, mc.name
        LIMIT 1
        """,
        (dealer_id,),
    )
    if not allowed:
        raise PlatformError(404, "Dealer profile not found")

    dealer_user_id = allowed["dealer_user_id"]

    selected_ids = list(allowed.get("selected_category_ids") or [])
    fallback_id = allowed.get("product_category_id")
    cat_ids = selected_ids if selected_ids else ([fallback_id] if fallback_id else [])
    if not cat_ids:
        raise PlatformError(400, "Dealer product category is not set")

    mat_ok = await query_one(
        "SELECT 1 FROM materials WHERE id = %s AND category_id = ANY(%s::uuid[]) LIMIT 1",
        (material_id, cat_ids),
    )
    if not mat_ok:
        names = [n for n in (allowed.get("selected_category_names") or []) if n]
        fallback_name = str(allowed.get("category_name") or "").strip()
        label = ", ".join(names) if names else (fallback_name or "selected categories")
        raise PlatformError(
            400,
            f"You can only set prices for materials in your selected categories: {label}",
        )

    async with transaction() as conn:
        async with conn.cursor() as cur:
            await cur.execute(
                "SELECT id, price, version FROM dealer_prices WHERE dealer_id = %s AND material_id = %s AND is_active = true",
                (dealer_id, material_id),
            )
            existing = await cur.fetchone()
            if existing:
                new_version = int(existing["version"]) + 1
                await cur.execute(
                    """
                    INSERT INTO dealer_price_history (dealer_price_id, previous_price, new_price, changed_by, change_reason)
                    VALUES (%s, %s, %s, %s, 'Price update by dealer')
                    """,
                    (existing["id"], existing["price"], price, dealer_user_id),
                )
                await cur.execute(
                    """
                    UPDATE dealer_prices
                    SET price = %s, minimum_quantity = %s, unit_of_sale = %s, notes = %s, version = %s, updated_at = now()
                    WHERE id = %s
                    RETURNING id, dealer_id, material_id, price, minimum_quantity, unit_of_sale, notes,
                              is_active, version, created_at, updated_at
                    """,
                    (
                        price,
                        minimum_quantity or 1,
                        unit_of_sale or None,
                        notes or None,
                        new_version,
                        existing["id"],
                    ),
                )
                price_row = await cur.fetchone()
            else:
                await cur.execute(
                    """
                    INSERT INTO dealer_prices (dealer_id, material_id, price, minimum_quantity, unit_of_sale, notes)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    RETURNING id, dealer_id, material_id, price, minimum_quantity, unit_of_sale, notes,
                              is_active, version, created_at, updated_at
                    """,
                    (
                        dealer_id,
                        material_id,
                        price,
                        minimum_quantity or 1,
                        unit_of_sale or None,
                        notes or None,
                    ),
                )
                price_row = await cur.fetchone()

    return _format_dealer_price(price_row or {})


async def get_dealer_price(dealer_price_id: str) -> dict[str, Any] | None:
    row = await query_one(
        """
        SELECT
          dp.id, dp.dealer_id, dp.material_id, m.name AS material_name,
          mc.name AS category_name, m.unit,
          dp.price, dp.minimum_quantity, dp.unit_of_sale, dp.notes,
          dp.is_active, dp.version, dp.created_at, dp.updated_at
        FROM dealer_prices dp
        JOIN materials m ON m.id = dp.material_id
        JOIN material_categories mc ON mc.id = m.category_id
        WHERE dp.id = %s
        """,
        (dealer_price_id,),
    )
    return _format_dealer_price(row, include_material=True) if row else None


async def get_dealer_prices(
    dealer_id: str, only_active: bool = True
) -> list[dict[str, Any]]:
    active_sql = "AND dp.is_active = true" if only_active else ""
    rows = await query_all(
        f"""
        SELECT
          dp.id, dp.dealer_id, dp.material_id, m.name AS material_name,
          mc.name AS category_name, m.unit,
          dp.price, dp.minimum_quantity, dp.unit_of_sale, dp.notes,
          dp.is_active, dp.version, dp.created_at, dp.updated_at
        FROM dealer_prices dp
        JOIN materials m ON m.id = dp.material_id
        JOIN material_categories mc ON mc.id = m.category_id
        WHERE dp.dealer_id = %s {active_sql}
        ORDER BY mc.name ASC, m.name ASC
        """,
        (dealer_id,),
    )
    return [_format_dealer_price(r, include_material=True) for r in rows]


async def get_dealer_prices_by_material(
    material_id: str, district_filter: str | None = None
) -> list[dict[str, Any]]:
    sql = """
      SELECT
        dp.id, dp.dealer_id, dp.material_id, m.name AS material_name,
        mc.name AS category_name, m.unit,
        dp.price, dp.minimum_quantity, dp.unit_of_sale, dp.notes,
        dp.is_active, dp.version, dp.created_at, dp.updated_at
      FROM dealer_prices dp
      JOIN materials m ON m.id = dp.material_id
      JOIN material_categories mc ON mc.id = m.category_id
      JOIN dealers d ON d.id = dp.dealer_id
      WHERE dp.material_id = %s AND dp.is_active = true AND d.is_approved = true
    """
    params: list[Any] = [material_id]
    if district_filter:
        sql += " AND (d.city = %s OR d.state = %s)"
        params.extend([district_filter, district_filter])
    sql += " ORDER BY dp.price ASC"
    rows = await query_all(sql, params)
    return [_format_dealer_price(r, include_material=True) for r in rows]


async def deactivate_dealer_price(dealer_price_id: str) -> None:
    await execute(
        "UPDATE dealer_prices SET is_active = false, updated_at = now() WHERE id = %s",
        (dealer_price_id,),
    )


async def get_dealer_price_history(dealer_price_id: str) -> list[dict[str, Any]]:
    rows = await query_all(
        """
        SELECT id, dealer_price_id, previous_price, new_price, changed_by, change_reason, created_at
        FROM dealer_price_history
        WHERE dealer_price_id = %s
        ORDER BY created_at DESC
        """,
        (dealer_price_id,),
    )
    return serialize_rows(rows)
