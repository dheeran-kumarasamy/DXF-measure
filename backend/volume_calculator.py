"""
Net volume calculator.
net_volume = Σ(wall_length × wall_thickness × wall_height)
           − Σ(opening_width × wall_thickness × opening_height)
All inputs and outputs in millimetres / cubic millimetres unless noted.
"""
from __future__ import annotations
import math
from dataclasses import dataclass, field

MM3_TO_M3 = 1e-9
MM3_TO_FT3 = 3.531467e-8
M3_TO_FT3 = 35.3147       # 1 m³ = 35.3147 ft³ (used for every ft³ output)

@dataclass
class WallVolumeResult:
    material: str
    thickness_mm: float
    total_length_mm: float
    wall_height_mm: float
    gross_volume_m3: float
    opening_deduction_m3: float
    net_volume_m3: float
    segment_count: int
    classification_source: str

@dataclass
class TotalVolumeResult:
    wall_height_mm: float
    walls: list[WallVolumeResult]
    gross_total_m3: float
    gross_total_ft3: float
    opening_deduction_total_m3: float
    opening_deduction_total_ft3: float
    column_deduction_total_m3: float
    column_deduction_total_ft3: float
    net_total_m3: float
    net_total_ft3: float
    opening_count: int
    api_cost_usd: float
    reconciliation_warnings: list[str]
    deduction_thickness_source: str = "default_fallback"
    deduction_thickness_mm: float | None = None
    opening_deductions: list[dict] = field(default_factory=list)


def _positive_float(val) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num) or num <= 0.0:
        return None
    return num


def _dominant_wall_thickness(wall_groups: list) -> float | None:
    """Return thickness_mm of the longest valid wall group, or None if unavailable."""
    valid_groups = []
    for g in wall_groups or []:
        t = _positive_float(g.get("thickness_mm"))
        if t is None:
            continue
        length = g.get("total_length_mm")
        if length is None:
            length = g.get("gross_length_mm", 0)
        try:
            length_val = float(length or 0.0)
        except (TypeError, ValueError):
            length_val = 0.0
        if not math.isfinite(length_val):
            length_val = 0.0
        valid_groups.append((length_val, t))
    if not valid_groups:
        return None
    return max(valid_groups, key=lambda item: item[0])[1]


def _resolve_opening_deduction_thickness(
    op: dict,
    dom_thickness: float | None,
    profile_default_thickness_mm: float | None,
    default_thickness_mm: float | None,
) -> tuple[float, str]:
    """
    Resolve opening deduction thickness in precedence order:
      1. host wall thickness ('geometry')
      2. dominant wall thickness ('dominant_wall')
      3. configured profile default ('profile_fallback')
      4. final safety default ('default_fallback')
    """
    host_t = _positive_float(op.get("wall_thickness_mm"))
    if host_t is not None:
        return host_t, "geometry"
    if dom_thickness is not None:
        return dom_thickness, "dominant_wall"
    profile_t = _positive_float(profile_default_thickness_mm)
    if profile_t is not None:
        return profile_t, "profile_fallback"
    default_t = _positive_float(default_thickness_mm)
    if default_t is not None:
        return default_t, "default_fallback"
    return 0.0, "default_fallback"


def calculate_net_volume(
    wall_groups: list,       # geometry wall groups
    openings: list,          # geometry openings
    wall_height_mm: float,   # user-supplied, e.g. 3353 for 11 ft
    api_cost_usd: float = 0.0,
    warnings: list = None,
    column_area_mm2: float = 0.0,   # embedded RC-column footprint area (Change 6)
    profile_default_thickness_mm: float = 230.0,
    default_thickness_mm: float = 230.0,
) -> TotalVolumeResult:

    # Hybrid opening-deduction precedence:
    # 1) reliable host-wall thickness ('geometry'),
    # 2) dominant (longest) wall thickness ('dominant_wall'),
    # 3) configured profile default ('profile_fallback'),
    # 4) final default fallback ('default_fallback').
    dom_thickness = _dominant_wall_thickness(wall_groups)
    wall_fallback_thickness = (
        dom_thickness
        or _positive_float(profile_default_thickness_mm)
        or _positive_float(default_thickness_mm)
        or 229.0
    )

    opening_deduction_mm3 = 0.0
    used_sources: set[str] = set()
    used_thicknesses: set[float] = set()
    opening_deductions: list[dict] = []

    for op in openings or []:
        if op.get('type') in ('door', 'window'):
            w = _positive_float(op.get('width_mm')) or 0.0
            default_h = 2100.0 if op['type'] == 'door' else 1200.0
            h = _positive_float(op.get('assumed_height_mm')) or default_h
            t, src = _resolve_opening_deduction_thickness(
                op,
                dom_thickness,
                profile_default_thickness_mm,
                default_thickness_mm,
            )
            t_rounded = round(t, 1)
            ded_m3 = round((w * t * h) * MM3_TO_M3, 6)
            if isinstance(op, dict):
                op["deduction_thickness_mm"] = t_rounded
                op["deduction_thickness_source"] = src
            used_sources.add(src)
            used_thicknesses.add(t_rounded)
            opening_deductions.append({
                "type": op.get("type"),
                "width_mm": w,
                "height_mm": h,
                "deduction_thickness_mm": t_rounded,
                "deduction_thickness_source": src,
                "deduction_m3": ded_m3,
            })
            opening_deduction_mm3 += w * t * h
        elif isinstance(op, dict):
            op["deduction_thickness_mm"] = 0.0
            op["deduction_thickness_source"] = "not_deducted"

    if not used_sources:
        deduction_thickness_source = "default_fallback"
    elif len(used_sources) == 1:
        deduction_thickness_source = next(iter(used_sources))
    else:
        deduction_thickness_source = "mixed"

    deduction_thickness_mm = (
        next(iter(used_thicknesses)) if len(used_thicknesses) == 1 else None
    )

    opening_deduction_m3 = opening_deduction_mm3 * MM3_TO_M3

    wall_results = []
    gross_total = 0.0
    for g in wall_groups or []:
        # Gross volume uses GROSS length; embedded columns are deducted as a
        # footprint volume at the total level (Change 6), not by net length.
        L = g.get('gross_length_mm', g.get('total_length_mm', 0))
        t = _positive_float(g.get('thickness_mm')) or wall_fallback_thickness
        gross_mm3 = L * t * wall_height_mm
        gross_m3 = gross_mm3 * MM3_TO_M3
        gross_total += gross_m3
        wall_results.append(WallVolumeResult(
            material=g.get('material', 'Unknown'),
            thickness_mm=t,
            total_length_mm=L,
            wall_height_mm=wall_height_mm,
            gross_volume_m3=round(gross_m3, 3),
            opening_deduction_m3=0.0,   # deducted at total level
            net_volume_m3=round(gross_m3, 3),
            segment_count=g.get('segment_count', 0),
            classification_source=g.get('classification_source', 'unknown'),
        ))

    column_deduction_m3 = (column_area_mm2 * wall_height_mm) * MM3_TO_M3
    net_total = gross_total - opening_deduction_m3 - column_deduction_m3

    result = TotalVolumeResult(
        wall_height_mm=wall_height_mm,
        walls=wall_results,
        gross_total_m3=round(gross_total, 3),
        gross_total_ft3=round(gross_total * M3_TO_FT3, 1),
        opening_deduction_total_m3=round(opening_deduction_m3, 3),
        opening_deduction_total_ft3=round(opening_deduction_m3 * M3_TO_FT3, 1),
        column_deduction_total_m3=round(column_deduction_m3, 3),
        column_deduction_total_ft3=round(column_deduction_m3 * M3_TO_FT3, 1),
        net_total_m3=round(net_total, 3),
        net_total_ft3=round(net_total * M3_TO_FT3, 1),
        opening_count=len([o for o in (openings or []) if o.get('type') in ('door', 'window')]),
        api_cost_usd=round(api_cost_usd, 6),
        reconciliation_warnings=warnings or [],
        deduction_thickness_source=deduction_thickness_source,
        deduction_thickness_mm=deduction_thickness_mm,
        opening_deductions=opening_deductions,
    )
    return result
