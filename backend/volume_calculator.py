"""
Net volume calculator.
net_volume = Σ(wall_length × wall_thickness × wall_height)
           − Σ(opening_width × wall_thickness × opening_height)
All inputs and outputs in millimetres / cubic millimetres unless noted.
"""
from __future__ import annotations
from dataclasses import dataclass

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

    # Build opening volume lookup keyed by wall thickness
    # (each opening deducts width × that_wall_thickness × opening_height)
    # We don't know which wall each opening is in, so we deduct
    # from the dominant (thickest/longest) wall thickness as a conservative
    # approach, and surface this assumption in the result.
    dom_thickness = 229.0  # default assumption (9-inch brick)
    if wall_groups:
        dom_thickness = max(wall_groups, key=lambda g: g.get('total_length_mm', 0)
                            ).get('thickness_mm', 229.0)

    opening_deduction_mm3 = 0.0
    deduction_thickness_source = "default_fallback"
    for op in openings:
        if op.get('type') in ('door', 'window'):
            w = op.get('width_mm', 0)
            h = op.get('assumed_height_mm', 2100 if op['type'] == 'door' else 1200)
            wall_t = op.get("wall_thickness_mm")
            if wall_t and wall_t > 0:
                t = wall_t
                deduction_thickness_source = "geometry"
            elif profile_default_thickness_mm:
                t = profile_default_thickness_mm
                if deduction_thickness_source != "geometry":
                    deduction_thickness_source = "profile_fallback"
            else:
                t = default_thickness_mm
                if deduction_thickness_source not in ("geometry", "profile_fallback"):
                    deduction_thickness_source = "default_fallback"
            opening_deduction_mm3 += w * t * h

    opening_deduction_m3 = opening_deduction_mm3 * MM3_TO_M3

    wall_results = []
    gross_total = 0.0
    for g in wall_groups:
        # Gross volume uses GROSS length; embedded columns are deducted as a
        # footprint volume at the total level (Change 6), not by net length.
        L = g.get('gross_length_mm', g.get('total_length_mm', 0))
        t = g.get('thickness_mm', dom_thickness)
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
        opening_count=len([o for o in openings if o.get('type') in ('door','window')]),
        api_cost_usd=round(api_cost_usd, 6),
        reconciliation_warnings=warnings or [],
    )
    setattr(result, "deduction_thickness_source", deduction_thickness_source)
    return result
