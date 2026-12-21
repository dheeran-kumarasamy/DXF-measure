"""Drawing unit detection, affine transforms, and coordinate normalisation for BBS.

Safety rule (Section 6 & 11):
  Unlike architectural heuristics that silently assume inches when $INSUNITS=0,
  BBS never silently fabricates a unit confirmation. Missing or ambiguous units
  are explicitly tagged 'inferred' or 'missing' with warnings until the user
  supplies an override or the drawing provides $INSUNITS.
"""
from __future__ import annotations

import math
from typing import Any

from bbs.models import (
    CoordinateNormalization,
    DrawingHeaderInfo,
    EntityRecord,
    UnitNormalization,
)

# DXF $INSUNITS code -> (canonical_name, mm_per_unit)
INSUNITS_SPEC: dict[int, tuple[str, float]] = {
    0: ("unitless", 0.0),
    1: ("inches", 25.4),
    2: ("feet", 304.8),
    3: ("miles", 1_609_344.0),
    4: ("mm", 1.0),
    5: ("cm", 10.0),
    6: ("m", 1000.0),
    7: ("km", 1_000_000.0),
    8: ("microinches", 0.0000254),
    9: ("mils", 0.0254),
    10: ("yards", 914.4),
    11: ("angstroms", 1e-7),
    12: ("nanometers", 1e-6),
    13: ("microns", 0.001),
    14: ("decimeters", 100.0),
    15: ("decameters", 10_000.0),
    16: ("hectometers", 100_000.0),
    17: ("gigameters", 1e12),
    18: ("au", 1.495978707e14),
    19: ("light_years", 9.4607304725808e18),
    20: ("parsecs", 3.085677581491367e19),
    21: ("us_survey_feet", 1200.0 / 3937.0 * 1000.0),
    22: ("us_survey_inches", 100.0 / 3937.0 * 1000.0),
    23: ("us_survey_yards", 3600.0 / 3937.0 * 1000.0),
    24: ("us_survey_miles", 6_336_000.0 / 3937.0 * 1000.0),
}

UNIT_ALIASES: dict[str, tuple[str, float, int | None]] = {
    "mm": ("mm", 1.0, 4),
    "millimeter": ("mm", 1.0, 4),
    "millimeters": ("mm", 1.0, 4),
    "millimetre": ("mm", 1.0, 4),
    "millimetres": ("mm", 1.0, 4),
    "cm": ("cm", 10.0, 5),
    "centimeter": ("cm", 10.0, 5),
    "centimeters": ("cm", 10.0, 5),
    "centimetre": ("cm", 10.0, 5),
    "centimetres": ("cm", 10.0, 5),
    "m": ("m", 1000.0, 6),
    "meter": ("m", 1000.0, 6),
    "meters": ("m", 1000.0, 6),
    "metre": ("m", 1000.0, 6),
    "metres": ("m", 1000.0, 6),
    "in": ("inches", 25.4, 1),
    "inch": ("inches", 25.4, 1),
    "inches": ("inches", 25.4, 1),
    "ft": ("feet", 304.8, 2),
    "foot": ("feet", 304.8, 2),
    "feet": ("feet", 304.8, 2),
    "yd": ("yards", 914.4, 10),
    "yard": ("yards", 914.4, 10),
    "yards": ("yards", 914.4, 10),
}

# Far-origin threshold (1,000 m = 1,000,000 mm)
FAR_ORIGIN_THRESHOLD_MM = 1_000_000.0

# 2D affine matrix stored as (a, b, tx, c, d, ty):
#   x' = a*x + b*y + tx
#   y' = c*x + d*y + ty
Affine2D = tuple[float, float, float, float, float, float]
IDENTITY_2D: Affine2D = (1.0, 0.0, 0.0, 0.0, 1.0, 0.0)


def insunits_name(code: int | None) -> str:
    if code is None:
        return "unitless"
    entry = INSUNITS_SPEC.get(code)
    return entry[0] if entry else f"unknown_{code}"


def parse_unit_override(unit_override: str | None) -> tuple[str, float, int | None] | None:
    if unit_override is None:
        return None
    cleaned = str(unit_override).strip().lower()
    if not cleaned:
        return None
    if cleaned in UNIT_ALIASES:
        return UNIT_ALIASES[cleaned]
    raise ValueError(
        f"Unsupported unit_override '{unit_override}'. Allowed values: mm, cm, m, in, ft, yd."
    )


def _infer_unit_from_span(raw_span: float | None, header: DrawingHeaderInfo) -> tuple[str, float, str] | None:
    """Return a low-confidence heuristic suggestion only when $INSUNITS is unset/0."""
    if raw_span is None or raw_span <= 0:
        return None
    # Structural building plans in typical consulting practice:
    # - metres: ~3 .. 250 units
    # - feet: ~10 .. 800 units (when $MEASUREMENT == 0 or $LUNITS in {3, 4})
    # - inches: ~120 .. 10,000 units (when $LUNITS in {3, 4})
    # - mm: ~1,000 .. 500,000 units (when $MEASUREMENT == 1 or metric)
    is_imperial = header.measurement == 0 or header.lunits in (3, 4)
    if is_imperial:
        if raw_span >= 120.0:
            return (
                "inches",
                25.4,
                "Inferred inches from imperial header flags ($MEASUREMENT=0 / $LUNITS) and drawing extent.",
            )
        return (
            "feet",
            304.8,
            "Inferred feet from imperial header flags ($MEASUREMENT=0 / $LUNITS) and compact drawing extent.",
        )

    if 3.0 <= raw_span <= 150.0:
        return (
            "m",
            1000.0,
            "Inferred metres from compact drawing extent with missing/unitless $INSUNITS; confirm unit before calculation.",
        )
    if 1000.0 <= raw_span <= 500_000.0:
        return (
            "mm",
            1.0,
            "Inferred millimetres from drawing extent with missing/unitless $INSUNITS; confirm unit before calculation.",
        )
    return None


def resolve_unit_normalization(
    header: DrawingHeaderInfo,
    *,
    unit_override: str | None = None,
    scale_override: float = 1.0,
    native_span: float | None = None,
) -> UnitNormalization:
    """Resolve drawing unit-to-mm factor without silently confirming missing units."""
    scale = float(scale_override or 1.0)
    if scale <= 0 or not math.isfinite(scale):
        raise ValueError("scale_override must be a positive finite number.")

    warnings: list[str] = []
    if header.dimscale not in (None, 0.0, 1.0):
        warnings.append(
            f"Drawing defines $DIMSCALE={header.dimscale:g}; recorded for annotation reference only and not applied to geometry."
        )
    if header.dimlfac not in (None, 0.0, 1.0):
        warnings.append(
            f"Drawing defines $DIMLFAC={header.dimlfac:g}; linear dimension scale factor recorded separately and not applied to model coordinates."
        )
    if scale != 1.0:
        warnings.append(f"Explicit user scale_override={scale:g} applied to normalised mm dimensions.")

    override = parse_unit_override(unit_override)
    if override is not None:
        name, unit_to_mm, code = override
        if header.insunits in INSUNITS_SPEC and header.insunits != 0 and header.insunits != code:
            warnings.append(
                f"User unit_override '{name}' overrides DXF header $INSUNITS={header.insunits} ({insunits_name(header.insunits)})."
            )
        return UnitNormalization(
            unit_name=name,
            unit_code=code,
            unit_to_mm=unit_to_mm,
            scale_override=scale,
            effective_unit_to_mm=unit_to_mm * scale,
            dim_scale_factor=header.dimscale,
            dim_linear_factor=header.dimlfac,
            status="confirmed",
            source="user_override",
            warnings=warnings,
        )

    if header.insunits is not None and header.insunits in INSUNITS_SPEC and header.insunits != 0:
        name, unit_to_mm = INSUNITS_SPEC[header.insunits]
        return UnitNormalization(
            unit_name=name,
            unit_code=header.insunits,
            unit_to_mm=unit_to_mm,
            scale_override=scale,
            effective_unit_to_mm=unit_to_mm * scale,
            dim_scale_factor=header.dimscale,
            dim_linear_factor=header.dimlfac,
            status="confirmed",
            source="header_insunits",
            warnings=warnings,
        )

    # $INSUNITS is unset, 0 (unitless), or unknown -> never claim confirmed.
    if header.insunits is None:
        warnings.append("DXF header omits $INSUNITS; drawing units require verification.")
    elif header.insunits == 0:
        warnings.append("DXF header sets $INSUNITS=0 (unitless); drawing units require verification.")
    else:
        warnings.append(f"DXF header sets unsupported $INSUNITS={header.insunits}; drawing units require verification.")

    inferred = _infer_unit_from_span(native_span, header)
    if inferred is not None:
        name, unit_to_mm, reason = inferred
        warnings.append(reason)
        src = "header_measurement" if (header.measurement == 0 or header.lunits in (3, 4)) else "extent_heuristic"
        return UnitNormalization(
            unit_name=name,
            unit_code=header.insunits,
            unit_to_mm=unit_to_mm,
            scale_override=scale,
            effective_unit_to_mm=unit_to_mm * scale,
            dim_scale_factor=header.dimscale,
            dim_linear_factor=header.dimlfac,
            status="inferred",
            source=src,
            warnings=warnings,
        )

    warnings.append(
        "Unable to infer drawing units safely. Supply unit_override ('mm', 'cm', 'm', 'in', or 'ft') before structural calculations."
    )
    return UnitNormalization(
        unit_name="unitless",
        unit_code=header.insunits,
        unit_to_mm=None,
        scale_override=scale,
        effective_unit_to_mm=None,
        dim_scale_factor=header.dimscale,
        dim_linear_factor=header.dimlfac,
        status="missing",
        source="unknown",
        warnings=warnings,
    )


def mat_mul(m1: Affine2D, m2: Affine2D) -> Affine2D:
    """Compose two 2D affine transforms (apply m2 first, then m1)."""
    a1, b1, tx1, c1, d1, ty1 = m1
    a2, b2, tx2, c2, d2, ty2 = m2
    return (
        a1 * a2 + b1 * c2,
        a1 * b2 + b1 * d2,
        a1 * tx2 + b1 * ty2 + tx1,
        c1 * a2 + d1 * c2,
        c1 * b2 + d1 * d2,
        c1 * tx2 + d1 * ty2 + ty1,
    )


def make_insert_transform(
    ins_x: float,
    ins_y: float,
    scale_x: float = 1.0,
    scale_y: float = 1.0,
    rotation_deg: float = 0.0,
    base_x: float = 0.0,
    base_y: float = 0.0,
    extrusion_z: float = 1.0,
) -> Affine2D:
    """Build world transform: T(ins) * R(rot) * S(sx, sy) * T(-base), handling OCS z=-1 mirror."""
    # For DXF entities with extrusion normal (0, 0, -1), OCS X is flipped relative to WCS X.
    ocs_x_sign = -1.0 if extrusion_z < 0 else 1.0
    rad = math.radians(rotation_deg)
    cos_r = math.cos(rad)
    sin_r = math.sin(rad)

    sx = scale_x * ocs_x_sign
    sy = scale_y
    a = cos_r * sx
    b = -sin_r * sy
    c = sin_r * sx
    d = cos_r * sy

    eff_ins_x = ins_x * ocs_x_sign
    tx = eff_ins_x - (a * base_x + b * base_y)
    ty = ins_y - (c * base_x + d * base_y)
    return (a, b, tx, c, d, ty)


def apply_transform(m: Affine2D, x: float, y: float) -> tuple[float, float]:
    a, b, tx, c, d, ty = m
    return (a * x + b * y + tx, c * x + d * y + ty)


def transform_scale_factor(m: Affine2D) -> tuple[float, float]:
    """Return (sx_abs, sy_abs) magnitudes encoded by the linear part of m."""
    a, b, _tx, c, d, _ty = m
    return (math.hypot(a, c), math.hypot(b, d))


def transform_angle_deg(m: Affine2D, angle_deg: float) -> float:
    """Rotate/mirror an angle (degrees) through affine matrix m."""
    a, b, _tx, c, d, _ty = m
    rad = math.radians(angle_deg)
    vx = math.cos(rad)
    vy = math.sin(rad)
    wx = a * vx + b * vy
    wy = c * vx + d * vy
    return math.degrees(math.atan2(wy, wx)) % 360.0


def _det(m: Affine2D) -> float:
    return m[0] * m[4] - m[1] * m[3]


def is_mirrored(m: Affine2D) -> bool:
    return _det(m) < 0


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    pos = (len(sorted_vals) - 1) * pct
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return sorted_vals[lo]
    frac = pos - lo
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * frac


def compute_coordinate_normalization(
    entities: list[EntityRecord],
) -> CoordinateNormalization:
    """Compute overall mm bounds, far-origin offset, and robust outlier detection."""
    bboxes: list[tuple[str, list[float]]] = []
    for ent in entities:
        if ent.space not in ("model", "block_instance"):
            continue
        if ent.bbox_mm and len(ent.bbox_mm) == 4:
            if all(math.isfinite(v) for v in ent.bbox_mm):
                bboxes.append((ent.uid, ent.bbox_mm))

    if not bboxes:
        return CoordinateNormalization(
            warnings=["No model-space geometry with finite bounding boxes was found."]
        )

    minx = min(b[0] for _, b in bboxes)
    miny = min(b[1] for _, b in bboxes)
    maxx = max(b[2] for _, b in bboxes)
    maxy = max(b[3] for _, b in bboxes)

    warnings: list[str] = []
    outlier_uids: list[str] = []

    # Robust IQR outlier detection on entity centroids (only when sample >= 12)
    if len(bboxes) >= 12:
        cxs = sorted((b[0] + b[2]) / 2.0 for _, b in bboxes)
        cys = sorted((b[1] + b[3]) / 2.0 for _, b in bboxes)
        q1x, q3x = _percentile(cxs, 0.25), _percentile(cxs, 0.75)
        q1y, q3y = _percentile(cys, 0.25), _percentile(cys, 0.75)
        iqrx = max(q3x - q1x, 1000.0)
        iqry = max(q3y - q1y, 1000.0)
        fence = 10.0  # generous so wide combined sheets are never falsely flagged
        lo_x, hi_x = q1x - fence * iqrx, q3x + fence * iqrx
        lo_y, hi_y = q1y - fence * iqry, q3y + fence * iqry
        for uid, b in bboxes:
            cx = (b[0] + b[2]) / 2.0
            cy = (b[1] + b[3]) / 2.0
            if cx < lo_x or cx > hi_x or cy < lo_y or cy > hi_y:
                outlier_uids.append(uid)
        if outlier_uids:
            warnings.append(
                f"Detected {len(outlier_uids)} coordinate outlier entity(ies) far from the primary drawing cluster."
            )

    outlier_set = set(outlier_uids)
    inlier_boxes = [b for uid, b in bboxes if uid not in outlier_set] or [b for _, b in bboxes]
    in_minx = min(b[0] for b in inlier_boxes)
    in_miny = min(b[1] for b in inlier_boxes)

    far_origin = (abs(in_minx) >= FAR_ORIGIN_THRESHOLD_MM) or (abs(in_miny) >= FAR_ORIGIN_THRESHOLD_MM)
    offset = [round(in_minx, 3), round(in_miny, 3)] if far_origin else [0.0, 0.0]
    if far_origin:
        warnings.append(
            f"Drawing coordinates are offset far from origin ({in_minx:,.1f}, {in_miny:,.1f} mm). "
            "origin_offset_mm recorded for viewer normalisation; original world coordinates preserved."
        )

    raw_bounds = [round(minx, 3), round(miny, 3), round(maxx, 3), round(maxy, 3)]
    norm_bounds = [
        round(minx - offset[0], 3),
        round(miny - offset[1], 3),
        round(maxx - offset[0], 3),
        round(maxy - offset[1], 3),
    ]
    span = [round(maxx - minx, 3), round(maxy - miny, 3)]

    return CoordinateNormalization(
        raw_bounds_mm=raw_bounds,
        normalized_bounds_mm=norm_bounds,
        origin_offset_mm=offset,
        drawing_span_mm=span,
        far_origin_detected=far_origin,
        outlier_entity_uids=outlier_uids[:100],
        warnings=warnings,
    )
