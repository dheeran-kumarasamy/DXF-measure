"""Cached database lookups for SOR resources, rate templates, zones, and conveyance slabs."""
from __future__ import annotations

import time
from typing import Any

from planohub.core.db import query_all, query_one


class PriceLookupService:
    CACHE_TTL_SEC = 300.0  # 5 minutes

    def __init__(self) -> None:
        self._resource_cache: dict[str, dict[str, Any]] = {}
        self._template_cache: dict[str, dict[str, Any]] = {}
        self._zone_cache: dict[str, dict[str, Any]] = {}
        self._slab_cache: dict[str, list[dict[str, Any]]] = {}
        self._cache_ts: float = 0.0

    def _is_cache_valid(self) -> bool:
        return (time.monotonic() - self._cache_ts) < self.CACHE_TTL_SEC

    def invalidate_cache(self) -> None:
        self._resource_cache.clear()
        self._template_cache.clear()
        self._zone_cache.clear()
        self._slab_cache.clear()
        self._cache_ts = 0.0

    @staticmethod
    def _map_resource(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": str(row["id"]),
            "unique_code": row["unique_code"],
            "annexure": row["annexure"],
            "type": row["type"],
            "category": row["category"],
            "name": row["name"],
            "unit": row["unit"],
            "basic_rate": float(row["basic_rate"]),
            "is_at_site": bool(row["is_at_site"]),
            "wastage_percent": float(row.get("wastage_percent") or 0.0),
            "hsn_sac_code": row.get("hsn_sac_code"),
        }

    async def get_resource(self, resource_id: str) -> dict[str, Any] | None:
        if resource_id in self._resource_cache and self._is_cache_valid():
            return self._resource_cache[resource_id]
        row = await query_one(
            "SELECT * FROM resources WHERE id = %s AND is_active = true",
            (resource_id,),
        )
        if not row:
            return None
        mapped = self._map_resource(row)
        self._resource_cache[resource_id] = mapped
        return mapped

    async def get_template(self, template_id: str) -> dict[str, Any] | None:
        if template_id in self._template_cache and self._is_cache_valid():
            return self._template_cache[template_id]

        row = await query_one(
            "SELECT * FROM rate_templates WHERE id = %s AND is_active = true",
            (template_id,),
        )
        if not row:
            return None

        items = await query_all(
            """
            SELECT li.*, r.unique_code, r.annexure, r.type AS resource_type,
                   r.category AS resource_category, r.name AS resource_name,
                   r.unit AS resource_unit, r.basic_rate, r.is_at_site,
                   r.wastage_percent AS resource_wastage_percent, r.hsn_sac_code
            FROM template_line_items li
            LEFT JOIN resources r ON li.resource_id = r.id
            WHERE li.template_id = %s
            ORDER BY li.sort_order
            """,
            (template_id,),
        )

        line_items: list[dict[str, Any]] = []
        for i in items:
            raw_wastage = i.get("wastage_override")
            if raw_wastage is None:
                raw_wastage = i.get("wastage_percent")
            line_items.append(
                {
                    "id": str(i["id"]),
                    "template_id": str(i["template_id"]),
                    "resource_id": str(i["resource_id"]) if i.get("resource_id") else None,
                    "sub_template_id": str(i["sub_template_id"]) if i.get("sub_template_id") else None,
                    "description": i.get("description") or i.get("remarks") or i.get("notes"),
                    "coefficient": float(i["coefficient"]),
                    "wastage_override": float(raw_wastage) if raw_wastage is not None else None,
                    "conveyance_distance_km": (
                        float(i["conveyance_distance_km"])
                        if i.get("conveyance_distance_km") is not None
                        else None
                    ),
                    "conveyance_slab_id": (
                        str(i["conveyance_slab_id"]) if i.get("conveyance_slab_id") else None
                    ),
                    "sort_order": int(i["sort_order"] or 0),
                    "resource": (
                        {
                            "id": str(i["resource_id"]),
                            "unique_code": i["unique_code"],
                            "annexure": i["annexure"],
                            "type": i["resource_type"],
                            "category": i["resource_category"],
                            "name": i["resource_name"],
                            "unit": i["resource_unit"],
                            "basic_rate": float(i["basic_rate"]),
                            "is_at_site": bool(i["is_at_site"]),
                            "wastage_percent": float(i.get("resource_wastage_percent") or 0.0),
                            "hsn_sac_code": i.get("hsn_sac_code"),
                        }
                        if i.get("resource_id")
                        else None
                    ),
                }
            )

        tmpl = {
            "id": str(row["id"]),
            "code": row["code"],
            "name": row["name"],
            "category": row["category"],
            "sub_category": row.get("sub_category"),
            "unit": row["unit"],
            "overhead_percent": float(row["overhead_percent"]),
            "profit_percent": float(row["profit_percent"]),
            "gst_percent": float(row["gst_percent"]),
            "is_system": bool(row["is_system"]),
            "line_items": line_items,
        }
        self._template_cache[template_id] = tmpl
        self._cache_ts = time.monotonic()
        return tmpl

    async def get_location_zone(self, zone_id: str) -> dict[str, Any] | None:
        if zone_id in self._zone_cache and self._is_cache_valid():
            return self._zone_cache[zone_id]

        row = await query_one(
            "SELECT * FROM location_zones WHERE id = %s AND is_active = true",
            (zone_id,),
        )
        if not row:
            return None

        zone = {
            "id": str(row["id"]),
            "zone_name": row["zone_name"],
            "zone_type": row["zone_type"],
            "labour_extra_percent": float(row["labour_extra_percent"]),
            "material_extra_percent": float(row["material_extra_percent"]),
            "works_extra_percent": float(row["works_extra_percent"]),
            "conveyance_extra_percent": float(row["conveyance_extra_percent"]),
            "head_load_extra_percent": float(row["head_load_extra_percent"]),
            "applicable_districts": list(row.get("applicable_districts") or []),
        }
        self._zone_cache[zone_id] = zone
        return zone

    async def get_conveyance_slabs(
        self, terrain: str, sor_version_id: str | None = None
    ) -> list[dict[str, Any]]:
        key = f"{terrain}-{sor_version_id or 'default'}"
        if key in self._slab_cache and self._is_cache_valid():
            return self._slab_cache[key]

        sql = "SELECT * FROM conveyance_rate_slabs WHERE terrain = %s"
        params: list[Any] = [terrain]
        if sor_version_id:
            sql += " AND sor_version_id = %s"
            params.append(sor_version_id)

        rows = await query_all(sql, params)
        slabs = [
            {
                "id": str(r["id"]),
                "terrain": r["terrain"],
                "material_group": r["material_group"],
                "coefficient": float(r["coefficient"]),
                "unit": r["unit"],
                "rate_0_10km": float(r["rate_0_10km"]),
                "rate_10_20km": float(r["rate_10_20km"]),
                "rate_20_40km": float(r["rate_20_40km"]),
                "rate_40_80km": float(r["rate_40_80km"]),
                "rate_above_80km": float(r["rate_above_80km"]),
                "loading_charges": float(r["loading_charges"]),
                "unloading_charges": float(r["unloading_charges"]),
            }
            for r in rows
        ]
        self._slab_cache[key] = slabs
        return slabs


price_lookup = PriceLookupService()
