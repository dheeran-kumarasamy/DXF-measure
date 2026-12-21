"""Deterministic Bar Bending Schedule engineering calculation engine (BBS Phase 5).

Standards reference:
  - IS 2502:1961 (Reaffirmed 1999) — Code of Practice for Bending and Fixing of
    Bars for Concrete Reinforcement.
  - IS 456:2000 (4th Revision, Reaffirmed 2021) — Plain and Reinforced Concrete.

Core invariants:
  - Zero AI involvement anywhere in engineering calculations.
  - Full IEEE-754 float precision throughout all intermediate calculations;
    rounding helpers are strictly for presentation/reporting layers.
  - Weight formula: weight_kg = (diameter_mm ** 2 / 162.0) * total_length_m
    (divisor configurable via DetailingRuleSet.weight_divisor).
  - Never assumes missing cover, lap, anchorage, hook, or bend deductions
    without an explicit approved DetailingRuleSet or candidate-level input.
"""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

from bbs import BBS_SCHEMA_VERSION
from bbs.errors import BBSError
from bbs.models import (
    BBSScheduleReport,
    BarMarkRecord,
    BendDetail,
    BuildingBBSSummary,
    CalculatedBarShape,
    ClassificationReport,
    DetailingRuleSet,
    DiameterSummaryRow,
    ElementScheduleRow,
    FloorSummaryRow,
    ProcurementSummaryRow,
    ReinforcementCandidate,
    ReinforcementExtractionReport,
    SkippedCandidate,
    StructuralElement,
)


def is_2502_456_preset() -> DetailingRuleSet:
    """Explicit opt-in preset aligned with IS 2502:1961 & IS 456:2000 detailing practice."""
    return DetailingRuleSet(
        rule_set_name="IS_2502_1961_IS_456_2000_PRESET",
        code_standard="IS 2502:1961 / IS 456:2000",
        code_edition="IS 2502:1961 (Reaffirmed 1999); IS 456:2000 (4th Rev, Reaffirmed 2021)",
        approved_by_user=True,
        weight_divisor=162.0,
        apply_bend_deductions=True,
        bend_deduction_d_mult={"45": 1.0, "90": 2.0, "135": 3.0, "180": 4.0},
        stirrup_hook_angle_deg=135.0,
        stirrup_hook_length_d_mult=10.0,
        stirrup_dim_basis="stirrup_outer",
        cover_mm=None,              # Never fabricated! Must be explicit per element/rule
        lap_diameter_mult=None,     # Never fabricated! Must be explicit
        ld_diameter_mult=None,      # Never fabricated! Must be explicit
        anchorage_diameter_mult=None,
        include_development_length=False,
        auto_lap_above_stock_length=False,
        stock_bar_length_mm=12000.0,
        display_length_dp=3,
        display_weight_dp=3,
    )


def round_for_display(value: float, decimals: int = 3) -> float:
    """Presentation-only rounding helper; never called inside core formulas."""
    return round(float(value), decimals)


def unit_weight_kg_per_m(diameter_mm: float, divisor: float = 162.0) -> float:
    """Exact theoretical unit weight: d^2 / 162 (kg/m)."""
    d = float(diameter_mm)
    return (d * d) / float(divisor)


def steel_weight_kg(diameter_mm: float, total_length_m: float, divisor: float = 162.0) -> float:
    """Exact theoretical steel weight: (d^2 / 162) * total_length_m (kg)."""
    return unit_weight_kg_per_m(diameter_mm, divisor=divisor) * float(total_length_m)


def _bend_deduction_d_mult(angle_deg: float, rules: DetailingRuleSet) -> float:
    """Resolve IS 2502 bend deduction multiplier (in terms of bar diameter d)."""
    ang = abs(float(angle_deg))
    if ang <= 1e-6:
        return 0.0
    table = {float(k): float(v) for k, v in rules.bend_deduction_d_mult.items()}
    for known_ang, mult in table.items():
        if abs(ang - known_ang) <= 1.0:
            return mult
    # Linear interpolation across configured IS 2502 reference angles (45->1d, 90->2d, 135->3d, 180->4d)
    sorted_pts = sorted(table.items(), key=lambda p: p[0])
    if not sorted_pts:
        return 0.0
    if ang <= sorted_pts[0][0]:
        return sorted_pts[0][1] * (ang / sorted_pts[0][0]) if sorted_pts[0][0] > 0 else 0.0
    for i in range(len(sorted_pts) - 1):
        a0, m0 = sorted_pts[i]
        a1, m1 = sorted_pts[i + 1]
        if a0 <= ang <= a1 and a1 > a0:
            frac = (ang - a0) / (a1 - a0)
            return m0 + frac * (m1 - m0)
    return sorted_pts[-1][1] * (ang / sorted_pts[-1][0]) if sorted_pts[-1][0] > 0 else 0.0


def _resolve_shape(cand: ReinforcementCandidate) -> CalculatedBarShape | None:
    sh = cand.shape_hint
    if sh in ("straight", "l_bar", "u_bar", "rectangular_stirrup", "circular_stirrup", "cranked", "custom"):
        return sh
    if cand.role in ("stirrup", "tie", "crosstie"):
        if "diameter_mm" in cand.dimensions_mm and "width_mm" not in cand.dimensions_mm:
            return "circular_stirrup"
        if "width_mm" in cand.dimensions_mm or "depth_mm" in cand.dimensions_mm:
            return "rectangular_stirrup"
    if cand.segments_mm:
        if len(cand.segments_mm) == 1:
            return "straight"
        if len(cand.segments_mm) == 2:
            return "l_bar"
        if len(cand.segments_mm) == 3:
            return "u_bar"
        return "custom"
    if "total_length_mm" in cand.dimensions_mm or "length_mm" in cand.dimensions_mm:
        return "straight"
    return None


def _resolve_quantity_per_element(
    cand: ReinforcementCandidate,
    element: StructuralElement | None,
) -> tuple[int | None, str | None, str | None]:
    """Return (qty_per_element, assumption_note, missing_reason)."""
    if cand.quantity is not None and cand.quantity > 0:
        return int(cand.quantity), None, None

    # Derive count from spacing ONLY when explicit span length exists on candidate or element
    if cand.spacing_mm is not None and cand.spacing_mm > 0:
        span_mm = cand.dimensions_mm.get("distribution_length_mm") or cand.dimensions_mm.get("span_mm")
        if span_mm is None and element is not None:
            # For stirrups/ties along a beam/column, use explicit element length_mm / height_mm
            if cand.role in ("stirrup", "tie", "crosstie"):
                span_mm = element.dimensions_mm.get("length_mm") or element.dimensions_mm.get("height_mm")
        if span_mm is not None and span_mm > 0:
            qty = int(math.floor(span_mm / cand.spacing_mm)) + 1
            return (
                qty,
                f"Quantity derived from explicit span {span_mm:g} mm / spacing {cand.spacing_mm:g} mm + 1 = {qty}.",
                None,
            )
        return (
            None,
            None,
            "Spacing is defined, but distribution span length is missing; provide explicit quantity or distribution_length_mm.",
        )

    return None, None, "Neither quantity nor spacing + distribution length is available."


def _compute_hooks(
    cand: ReinforcementCandidate,
    dia: float,
    shape: CalculatedBarShape,
    rules: DetailingRuleSet,
) -> tuple[int, float | None, float, float, list[BendDetail], list[str], str | None]:
    """Return (hook_count, hook_angle, hook_len_mm, hook_total_mm, hook_bends, assumptions, error_msg)."""
    assumptions: list[str] = []
    hook_bends: list[BendDetail] = []
    hb = cand.hook_bend

    if shape in ("rectangular_stirrup", "circular_stirrup"):
        hook_angle = (
            hb.hook_angle_deg
            if (hb is not None and hb.hook_angle_deg is not None)
            else rules.stirrup_hook_angle_deg
        )
        if hb is not None and hb.hook_length_mm is not None:
            hook_len = float(hb.hook_length_mm)
            assumptions.append(f"Explicit candidate hook length used: {hook_len:g} mm each (2 hooks).")
        elif rules.stirrup_hook_length_d_mult is not None:
            hook_len = float(rules.stirrup_hook_length_d_mult) * dia
            assumptions.append(
                f"Rule hook length used: {rules.stirrup_hook_length_d_mult:g}d = {hook_len:g} mm each (2 hooks)."
            )
        else:
            return (
                0,
                hook_angle,
                0.0,
                0.0,
                [],
                assumptions,
                "Missing stirrup hook specification (provide explicit hook_length_mm or approved rules.stirrup_hook_length_d_mult).",
            )

        if hook_angle is None:
            return (
                0,
                None,
                0.0,
                0.0,
                [],
                assumptions,
                "Missing stirrup hook angle (provide hook_angle_deg or approved rules.stirrup_hook_angle_deg).",
            )

        if rules.apply_bend_deductions:
            mult = _bend_deduction_d_mult(hook_angle, rules)
            if mult > 0:
                hook_bends.append(
                    BendDetail(
                        angle_deg=hook_angle,
                        count=2,
                        deduction_d_mult=mult,
                        deduction_mm=2.0 * mult * dia,
                    )
                )
        return 2, hook_angle, hook_len, 2.0 * hook_len, hook_bends, assumptions, None

    # Non-stirrup bars: only add hooks when explicitly specified on candidate!
    if hb is not None and hb.hook_length_mm is not None and hb.hook_length_mm > 0:
        hook_angle = hb.hook_angle_deg or 90.0
        hook_len = float(hb.hook_length_mm)
        hook_count = 2
        assumptions.append(
            f"Explicit bar hook length applied: 2 × {hook_len:g} mm ({hook_angle:g}°)."
        )
        if rules.apply_bend_deductions:
            mult = _bend_deduction_d_mult(hook_angle, rules)
            if mult > 0:
                hook_bends.append(
                    BendDetail(
                        angle_deg=hook_angle,
                        count=hook_count,
                        deduction_d_mult=mult,
                        deduction_mm=hook_count * mult * dia,
                    )
                )
        return hook_count, hook_angle, hook_len, hook_count * hook_len, hook_bends, assumptions, None

    return 0, None, 0.0, 0.0, [], assumptions, None


def _compute_lap_and_ld(
    cand: ReinforcementCandidate,
    dia: float,
    base_cut_mm: float,
    rules: DetailingRuleSet,
) -> tuple[int, float, float, float, list[str], list[str]]:
    """Return (lap_count, lap_len_mm, lap_total_mm, dev_len_mm, assumptions, warnings)."""
    assumptions: list[str] = []
    warnings: list[str] = []
    la = cand.lap_anchorage

    lap_len_mm = 0.0
    lap_count = 0
    explicit_lap = False

    if la is not None and la.lap_length_mm is not None:
        lap_len_mm = float(la.lap_length_mm)
        explicit_lap = True
        assumptions.append(f"Explicit candidate lap length: {lap_len_mm:g} mm.")
    elif la is not None and la.lap_diameter_mult is not None:
        lap_len_mm = float(la.lap_diameter_mult) * dia
        explicit_lap = True
        assumptions.append(f"Explicit candidate lap rule: {la.lap_diameter_mult:g}d = {lap_len_mm:g} mm.")
    elif rules.lap_diameter_mult is not None:
        lap_len_mm = float(rules.lap_diameter_mult) * dia
        assumptions.append(f"Approved rule lap length: {rules.lap_diameter_mult:g}d = {lap_len_mm:g} mm.")

    if explicit_lap:
        lap_count = max(1, int(math.ceil(base_cut_mm / rules.stock_bar_length_mm)) - 1)
    elif base_cut_mm > rules.stock_bar_length_mm:
        if rules.auto_lap_above_stock_length and lap_len_mm > 0:
            lap_count = int(math.ceil(base_cut_mm / rules.stock_bar_length_mm)) - 1
            assumptions.append(
                f"Auto-applied {lap_count} lap(s) because length {base_cut_mm:.1f} mm exceeds stock length {rules.stock_bar_length_mm:g} mm."
            )
        else:
            warnings.append(
                f"Cutting length ({base_cut_mm / 1000.0:.3f} m) exceeds stock length "
                f"({rules.stock_bar_length_mm / 1000.0:g} m); no lap added without explicit rule/input."
            )

    dev_len_mm = 0.0
    if la is not None and la.development_length_mm is not None:
        dev_len_mm = float(la.development_length_mm)
        assumptions.append(f"Explicit development length Ld added: {dev_len_mm:g} mm.")
    elif la is not None and la.ld_diameter_mult is not None:
        dev_len_mm = float(la.ld_diameter_mult) * dia
        assumptions.append(f"Explicit development length Ld rule: {la.ld_diameter_mult:g}d = {dev_len_mm:g} mm.")
    elif rules.include_development_length and rules.ld_diameter_mult is not None:
        dev_len_mm = float(rules.ld_diameter_mult) * dia
        assumptions.append(f"Approved rule development length Ld: {rules.ld_diameter_mult:g}d = {dev_len_mm:g} mm.")

    return lap_count, lap_len_mm, lap_count * lap_len_mm, dev_len_mm, assumptions, warnings


def _calculate_shape_cutting_length(
    cand: ReinforcementCandidate,
    shape: CalculatedBarShape,
    dia: float,
    rules: DetailingRuleSet,
) -> tuple[float | None, dict[str, float], list[BendDetail], float, float, int, float | None, float, float, str, list[str], list[str], str | None]:
    """Compute exact full-precision cutting length for one bar shape.

    Returns:
      (cut_len_mm, used_dims, bends, deductions_mm, allowances_mm,
       hook_count, hook_angle, hook_len_mm, hook_total_mm,
       breakdown, assumptions, warnings, error_reason)
    """
    dims = dict(cand.dimensions_mm or {})
    segs = list(cand.segments_mm or [])
    angles = list(cand.segment_angles_deg or [])
    bends: list[BendDetail] = []
    assumptions: list[str] = []
    warnings: list[str] = []
    used_dims: dict[str, float] = {}

    hook_count, hook_angle, hook_len, hook_total, hook_bends, h_assump, h_err = _compute_hooks(
        cand, dia, shape, rules
    )
    if h_err:
        return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, h_err
    assumptions.extend(h_assump)

    base_mm = 0.0
    formula_parts: list[str] = []

    if shape == "straight":
        raw_len = dims.get("total_length_mm") or dims.get("length_mm")
        if raw_len is None and len(segs) == 1:
            raw_len = segs[0]
        if raw_len is None or raw_len <= 0:
            return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "Missing straight bar length (total_length_mm / length_mm)."
        base_mm = float(raw_len)
        used_dims = {"L_mm": base_mm}
        formula_parts.append(f"L={base_mm:g}")

    elif shape == "l_bar":
        if len(segs) >= 2:
            a, b = float(segs[0]), float(segs[1])
        elif "a_mm" in dims and "b_mm" in dims:
            a, b = float(dims["a_mm"]), float(dims["b_mm"])
        elif "width_mm" in dims and "length_mm" in dims:
            a, b = float(dims["width_mm"]), float(dims["length_mm"])
        else:
            return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "L-bar requires 2 leg dimensions (segments_mm or a_mm/b_mm)."
        base_mm = a + b
        used_dims = {"A_mm": a, "B_mm": b}
        formula_parts.append(f"A({a:g}) + B({b:g})")
        bend_ang = angles[0] if angles else 90.0
        if rules.apply_bend_deductions:
            mult = _bend_deduction_d_mult(bend_ang, rules)
            bends.append(BendDetail(angle_deg=bend_ang, count=1, deduction_d_mult=mult, deduction_mm=mult * dia))

    elif shape == "u_bar":
        if len(segs) >= 3:
            a, b, c = float(segs[0]), float(segs[1]), float(segs[2])
        elif all(k in dims for k in ("a_mm", "b_mm", "c_mm")):
            a, b, c = float(dims["a_mm"]), float(dims["b_mm"]), float(dims["c_mm"])
        else:
            return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "U-bar requires 3 leg dimensions (segments_mm or a_mm/b_mm/c_mm)."
        base_mm = a + b + c
        used_dims = {"A_mm": a, "B_mm": b, "C_mm": c}
        formula_parts.append(f"A({a:g}) + B({b:g}) + C({c:g})")
        ang1 = angles[0] if len(angles) >= 1 else 90.0
        ang2 = angles[1] if len(angles) >= 2 else 90.0
        if rules.apply_bend_deductions:
            for ang in (ang1, ang2):
                mult = _bend_deduction_d_mult(ang, rules)
                bends.append(BendDetail(angle_deg=ang, count=1, deduction_d_mult=mult, deduction_mm=mult * dia))

    elif shape == "rectangular_stirrup":
        raw_a = dims.get("width_mm") or dims.get("a_mm")
        raw_b = dims.get("depth_mm") or dims.get("b_mm") or dims.get("length_mm")
        if raw_a is None or raw_b is None or raw_a <= 0 or raw_b <= 0:
            return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "Rectangular stirrup requires width_mm and depth_mm."
        a, b = float(raw_a), float(raw_b)
        if rules.stirrup_dim_basis == "element_outer":
            cov = (cand.lap_anchorage.cover_mm if cand.lap_anchorage else None)
            if cov is None:
                cov = rules.cover_mm
            if cov is None:
                return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "stirrup_dim_basis='element_outer' requires explicit cover_mm (never assumed)."
            a_eff = a - 2.0 * cov
            b_eff = b - 2.0 * cov
            if a_eff <= 0 or b_eff <= 0:
                return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "Cover deduction exceeds stirrup outer dimensions."
            assumptions.append(f"Deducted explicit clear cover 2×{cov:g} mm per side from outer section {a:g}×{b:g} mm.")
        else:
            a_eff, b_eff = a, b
            assumptions.append(f"Stirrup loop dimensions treated as '{rules.stirrup_dim_basis}' ({a_eff:g}×{b_eff:g} mm).")

        base_mm = 2.0 * (a_eff + b_eff)
        used_dims = {"A_mm": a_eff, "B_mm": b_eff}
        formula_parts.append(f"2×({a_eff:g} + {b_eff:g})")
        if rules.apply_bend_deductions:
            mult_90 = _bend_deduction_d_mult(90.0, rules)
            if mult_90 > 0:
                bends.append(BendDetail(angle_deg=90.0, count=3, deduction_d_mult=mult_90, deduction_mm=3.0 * mult_90 * dia))

    elif shape == "circular_stirrup":
        raw_d = dims.get("diameter_mm") or dims.get("D_mm")
        if raw_d is None or raw_d <= 0:
            return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "Circular stirrup requires diameter_mm."
        d_ring = float(raw_d)
        if rules.stirrup_dim_basis == "element_outer":
            cov = (cand.lap_anchorage.cover_mm if cand.lap_anchorage else None)
            if cov is None:
                cov = rules.cover_mm
            if cov is None:
                return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "stirrup_dim_basis='element_outer' requires explicit cover_mm (never assumed)."
            d_eff = d_ring - 2.0 * cov
            if d_eff <= 0:
                return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "Cover deduction exceeds circular diameter."
            assumptions.append(f"Deducted explicit clear cover 2×{cov:g} mm from outer diameter {d_ring:g} mm.")
        else:
            d_eff = d_ring
            assumptions.append(f"Circular tie diameter treated as '{rules.stirrup_dim_basis}' ({d_eff:g} mm).")
        base_mm = math.pi * d_eff
        used_dims = {"D_mm": d_eff}
        formula_parts.append(f"π×{d_eff:g}")

    elif shape == "cranked":
        if len(segs) >= 3:
            base_mm = sum(float(s) for s in segs)
            used_dims = {f"seg_{i + 1}_mm": float(s) for i, s in enumerate(segs)}
            formula_parts.append(" + ".join(f"{float(s):g}" for s in segs))
            if rules.apply_bend_deductions:
                for ang in angles:
                    mult = _bend_deduction_d_mult(ang, rules)
                    if mult > 0:
                        bends.append(BendDetail(angle_deg=ang, count=1, deduction_d_mult=mult, deduction_mm=mult * dia))
        else:
            base_l = dims.get("total_length_mm") or dims.get("length_mm")
            crank_d = dims.get("crank_depth_mm")
            crank_ang = dims.get("crank_angle_deg", 45.0)
            crank_cnt = int(dims.get("crank_count", 1))
            if base_l is None or crank_d is None or base_l <= 0 or crank_d <= 0:
                return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "Cranked bar requires segments_mm or (total_length_mm + crank_depth_mm)."
            rad = math.radians(float(crank_ang))
            extra_per_crank = float(crank_d) * ((1.0 / math.sin(rad)) - (1.0 / math.tan(rad)))
            extra_total = crank_cnt * extra_per_crank
            base_mm = float(base_l) + extra_total
            used_dims = {
                "L_mm": float(base_l),
                "crank_depth_mm": float(crank_d),
                "crank_angle_deg": float(crank_ang),
                "crank_count": float(crank_cnt),
                "inclined_extra_mm": extra_total,
            }
            formula_parts.append(f"L({float(base_l):g}) + {crank_cnt}×crank_extra({extra_per_crank:.4f})")
            if rules.apply_bend_deductions:
                mult = _bend_deduction_d_mult(float(crank_ang), rules)
                if mult > 0:
                    bends.append(BendDetail(angle_deg=float(crank_ang), count=2 * crank_cnt, deduction_d_mult=mult, deduction_mm=2 * crank_cnt * mult * dia))

    elif shape == "custom":
        if not segs:
            raw_len = dims.get("total_length_mm") or dims.get("length_mm")
            if raw_len is None or raw_len <= 0:
                return None, used_dims, [], 0.0, 0.0, 0, None, 0.0, 0.0, "", assumptions, warnings, "Custom shape requires segments_mm or total_length_mm."
            base_mm = float(raw_len)
            used_dims = {"L_mm": base_mm}
            formula_parts.append(f"L={base_mm:g}")
        else:
            base_mm = sum(float(s) for s in segs)
            used_dims = {f"seg_{i + 1}_mm": float(s) for i, s in enumerate(segs)}
            formula_parts.append(" + ".join(f"{float(s):g}" for s in segs))
            if rules.apply_bend_deductions:
                for ang in angles:
                    mult = _bend_deduction_d_mult(ang, rules)
                    if mult > 0:
                        bends.append(BendDetail(angle_deg=ang, count=1, deduction_d_mult=mult, deduction_mm=mult * dia))

    all_bends = bends + hook_bends
    deductions_mm = sum(bd.deduction_mm for bd in all_bends)
    if hook_total > 0:
        formula_parts.append(f"+ {hook_count}×hook({hook_len:g})")
    if deductions_mm > 0:
        formula_parts.append(f"- bends({deductions_mm:g})")

    cut_len_mm = base_mm + hook_total - deductions_mm
    if cut_len_mm <= 0:
        return None, used_dims, all_bends, deductions_mm, hook_total, hook_count, hook_angle, hook_len, hook_total, "", assumptions, warnings, "Calculated cutting length is non-positive; check dimensions and deductions."

    return (
        cut_len_mm,
        used_dims,
        all_bends,
        deductions_mm,
        hook_total,
        hook_count,
        hook_angle,
        hook_len,
        hook_total,
        " ".join(formula_parts),
        assumptions,
        warnings,
        None,
    )


def calculate_bbs(
    *,
    project_id: str,
    project_name: str,
    file_name: str,
    extraction: ReinforcementExtractionReport,
    classification: ClassificationReport,
    rules: DetailingRuleSet,
    is_preliminary: bool = False,
    calculated_at: str | None = None,
) -> BBSScheduleReport:
    """Compute full deterministic BBS schedule across all 6 report views (A–F)."""
    now = calculated_at or datetime.now(timezone.utc).isoformat()
    if not rules.approved_by_user:
        raise BBSError(
            422,
            "bbs_rules_not_approved",
            "Detailing rules must be explicitly approved (rules.approved_by_user=true or use_is_code_preset=true).",
        )

    el_by_id: dict[str, StructuralElement] = {e.id: e for e in classification.elements}
    assoc_by_cand: dict[str, str] = {a.candidate_id: a.element_id for a in classification.associations}

    bar_marks: list[BarMarkRecord] = []
    skipped: list[SkippedCandidate] = []
    global_warnings: list[str] = []
    global_assumptions: list[str] = [
        f"Code standard: {rules.code_standard} ({rules.code_edition}).",
        f"Unit weight formula: d² / {rules.weight_divisor:g} kg/m (full float precision internally).",
        f"Bend deductions enabled: {rules.apply_bend_deductions} ({rules.bend_deduction_d_mult}).",
        f"Stirrup dimension basis: {rules.stirrup_dim_basis}.",
    ]
    if is_preliminary:
        global_warnings.append(
            "PRELIMINARY calculation on unapproved project — do not use for final procurement or construction billing."
        )

    mark_seq = 1
    for cand in extraction.candidates:
        if cand.rejected:
            continue

        element_id = assoc_by_cand.get(cand.id)
        element = el_by_id.get(element_id) if element_id else None
        el_ident = (element.mark or element.id) if element else (cand.element_ref or "UNASSIGNED")

        if cand.diameter_mm is None or cand.diameter_mm <= 0:
            skipped.append(
                SkippedCandidate(
                    candidate_id=cand.id,
                    bar_mark=cand.bar_mark,
                    element_identification=el_ident,
                    reason="Missing bar diameter.",
                    missing_fields=["diameter_mm"],
                )
            )
            continue

        shape = _resolve_shape(cand)
        if shape is None:
            skipped.append(
                SkippedCandidate(
                    candidate_id=cand.id,
                    bar_mark=cand.bar_mark,
                    element_identification=el_ident,
                    reason="Missing bar shape or cutting dimensions.",
                    missing_fields=["shape_hint", "dimensions_mm"],
                )
            )
            continue

        qty_per_el, qty_assump, qty_err = _resolve_quantity_per_element(cand, element)
        if qty_per_el is None:
            skipped.append(
                SkippedCandidate(
                    candidate_id=cand.id,
                    bar_mark=cand.bar_mark,
                    element_identification=el_ident,
                    reason=qty_err or "Missing bar quantity.",
                    missing_fields=["quantity_or_spacing"],
                )
            )
            continue

        dia = float(cand.diameter_mm)
        (
            base_cut_mm,
            used_dims,
            bends,
            deductions_mm,
            allowances_mm,
            hook_count,
            hook_angle,
            hook_len,
            hook_total,
            breakdown,
            s_assump,
            s_warn,
            s_err,
        ) = _calculate_shape_cutting_length(cand, shape, dia, rules)

        if s_err or base_cut_mm is None:
            skipped.append(
                SkippedCandidate(
                    candidate_id=cand.id,
                    bar_mark=cand.bar_mark,
                    element_identification=el_ident,
                    reason=s_err or "Unable to compute cutting length.",
                    missing_fields=["cutting_dimensions"],
                )
            )
            continue

        lap_count, lap_len_mm, lap_total_mm, dev_len_mm, l_assump, l_warn = _compute_lap_and_ld(
            cand, dia, base_cut_mm, rules
        )
        final_cut_mm = base_cut_mm + lap_total_mm + dev_len_mm
        if lap_total_mm > 0:
            breakdown += f" + {lap_count}×lap({lap_len_mm:g})"
        if dev_len_mm > 0:
            breakdown += f" + Ld({dev_len_mm:g})"

        final_cut_m = final_cut_mm / 1000.0
        inst_count = int(element.instance_count) if (element and element.instance_count >= 1) else 1
        total_qty = qty_per_el * inst_count
        total_len_m = total_qty * final_cut_m
        unit_wt = unit_weight_kg_per_m(dia, divisor=rules.weight_divisor)
        total_wt = steel_weight_kg(dia, total_len_m, divisor=rules.weight_divisor)

        bar_mark = cand.bar_mark or f"BM-{mark_seq:03d}"
        mark_seq += 1

        desc_parts = [f"{qty_per_el}"]
        if cand.stirrup_legs:
            desc_parts.append(f"{cand.stirrup_legs}L")
        desc_parts.append(f"Ø{dia:g}")
        if cand.spacing_mm:
            desc_parts.append(f"@{cand.spacing_mm:g} c/c")
        if cand.role != "unknown":
            desc_parts.append(cand.role)
        if cand.placement_zone != "unknown":
            desc_parts.append(cand.placement_zone.replace("_", " "))
        if inst_count > 1:
            desc_parts.append(f"(×{inst_count} nos)")

        item_assumps = list(s_assump) + list(l_assump)
        if qty_assump:
            item_assumps.append(qty_assump)

        bar_marks.append(
            BarMarkRecord(
                bar_mark=bar_mark,
                candidate_id=cand.id,
                floor=element.floor_level if element else "UNASSIGNED",
                structural_element=element.element_type if element else "other",
                element_identification=el_ident,
                element_id=element.id if element else "unassigned",
                element_instance_count=inst_count,
                reinforcement_description=" ".join(desc_parts),
                diameter_mm=dia,
                diameter_grade=cand.diameter_grade,
                bar_shape=shape,
                shape_dimensions_mm=used_dims,
                quantity_per_element=qty_per_el,
                quantity=total_qty,
                individual_cutting_length_mm=final_cut_mm,
                individual_cutting_length_m=final_cut_m,
                total_length_m=total_len_m,
                unit_weight_kg_per_m=unit_wt,
                total_weight_kg=total_wt,
                bend_geometry=bends,
                hook_count=hook_count,
                hook_angle_deg=hook_angle,
                hook_length_mm=hook_len,
                hook_total_mm=hook_total,
                lap_count=lap_count,
                lap_length_mm=lap_len_mm,
                lap_total_mm=lap_total_mm,
                development_length_mm=dev_len_mm,
                deductions_total_mm=deductions_mm,
                allowances_total_mm=allowances_mm + lap_total_mm + dev_len_mm,
                formula_breakdown=breakdown,
                source_refs=list(cand.source_refs),
                verification_status=cand.status,
                assumptions=item_assumps,
                warnings=list(cand.warnings) + list(s_warn) + list(l_warn),
            )
        )

    bar_marks.sort(key=lambda r: (r.floor, r.structural_element, r.element_identification, r.diameter_mm, r.bar_mark))

    total_qty_all = sum(r.quantity for r in bar_marks)
    total_len_all = sum(r.total_length_m for r in bar_marks)
    total_wt_all = sum(r.total_weight_kg for r in bar_marks)
    distinct_els = {r.element_id for r in bar_marks}

    # Report A: Complete building BBS summary
    building_summary = BuildingBBSSummary(
        element_count=len(distinct_els),
        bar_mark_count=len(bar_marks),
        total_quantity=total_qty_all,
        total_length_m=total_len_all,
        total_weight_kg=total_wt_all,
        total_weight_mt=total_wt_all / 1000.0,
        skipped_candidate_count=len(skipped),
        is_preliminary=is_preliminary,
        code_standard=rules.code_standard,
        code_edition=rules.code_edition,
    )

    # Report B: Floor-wise BBS
    by_floor: dict[str, list[BarMarkRecord]] = defaultdict(list)
    for r in bar_marks:
        by_floor[r.floor].append(r)
    floor_rows: list[FloorSummaryRow] = []
    for fl in sorted(by_floor.keys()):
        items = by_floor[fl]
        dia_bk: dict[str, float] = defaultdict(float)
        for it in items:
            dia_bk[f"{it.diameter_mm:g}"] += it.total_weight_kg
        fl_wt = sum(it.total_weight_kg for it in items)
        floor_rows.append(
            FloorSummaryRow(
                floor=fl,
                element_count=len({it.element_id for it in items}),
                bar_mark_count=len(items),
                total_quantity=sum(it.quantity for it in items),
                total_length_m=sum(it.total_length_m for it in items),
                total_weight_kg=fl_wt,
                total_weight_mt=fl_wt / 1000.0,
                diameter_breakdown_kg={k: dia_bk[k] for k in sorted(dia_bk.keys(), key=float)},
            )
        )

    # Report C: Structural-element-wise BBS
    by_el: dict[str, list[BarMarkRecord]] = defaultdict(list)
    for r in bar_marks:
        by_el[r.element_id].append(r)
    el_rows: list[ElementScheduleRow] = []
    for eid in sorted(by_el.keys()):
        items = by_el[eid]
        sample = items[0]
        dia_bk = defaultdict(float)
        for it in items:
            dia_bk[f"{it.diameter_mm:g}"] += it.total_weight_kg
        el_rows.append(
            ElementScheduleRow(
                element_id=eid,
                element_identification=sample.element_identification,
                structural_element=sample.structural_element,
                floor=sample.floor,
                instance_count=sample.element_instance_count,
                bar_mark_count=len(items),
                total_quantity=sum(it.quantity for it in items),
                total_length_m=sum(it.total_length_m for it in items),
                total_weight_kg=sum(it.total_weight_kg for it in items),
                diameter_breakdown_kg={k: dia_bk[k] for k in sorted(dia_bk.keys(), key=float)},
                bar_marks=[it.bar_mark for it in items],
            )
        )
    el_rows.sort(key=lambda r: (r.floor, r.structural_element, r.element_identification))

    # Report E: Diameter-wise summary
    by_dia: dict[float, list[BarMarkRecord]] = defaultdict(list)
    for r in bar_marks:
        by_dia[r.diameter_mm].append(r)
    dia_rows: list[DiameterSummaryRow] = []
    proc_rows: list[ProcurementSummaryRow] = []
    stock_m = rules.stock_bar_length_mm / 1000.0
    for d in sorted(by_dia.keys()):
        items = by_dia[d]
        d_len = sum(it.total_length_m for it in items)
        d_wt = sum(it.total_weight_kg for it in items)
        share = (d_wt / total_wt_all * 100.0) if total_wt_all > 0 else 0.0
        dia_rows.append(
            DiameterSummaryRow(
                diameter_mm=d,
                bar_mark_count=len(items),
                total_quantity=sum(it.quantity for it in items),
                total_length_m=d_len,
                unit_weight_kg_per_m=unit_weight_kg_per_m(d, divisor=rules.weight_divisor),
                total_weight_kg=d_wt,
                total_weight_mt=d_wt / 1000.0,
                weight_share_pct=share,
            )
        )
        # Report F: Procurement summary (strictly installed weight; cutting optimisation is Phase 7!)
        proc_rows.append(
            ProcurementSummaryRow(
                diameter_mm=d,
                installed_total_length_m=d_len,
                installed_total_weight_kg=d_wt,
                installed_total_weight_mt=d_wt / 1000.0,
                stock_length_m=stock_m,
                theoretical_stock_bars_note=(
                    f"Run Phase 7 stock-length optimisation ({stock_m:g} m bars) to compute cut patterns and wastage separately from installed weight."
                ),
            )
        )

    if skipped:
        global_warnings.append(
            f"{len(skipped)} reinforcement candidate(s) were skipped due to missing mandatory engineering inputs."
        )

    return BBSScheduleReport(
        schema_version=BBS_SCHEMA_VERSION,
        phase=5,
        project_id=project_id,
        project_name=project_name,
        file_name=file_name,
        calculated_at=now,
        is_preliminary=is_preliminary,
        rules_applied=rules,
        assumptions=global_assumptions,
        warnings=global_warnings,
        complete_building_bbs=building_summary,
        floor_wise_bbs=floor_rows,
        element_wise_bbs=el_rows,
        bar_mark_schedule=bar_marks,
        diameter_wise_summary=dia_rows,
        procurement_summary=proc_rows,
        skipped_candidates=skipped,
    )
