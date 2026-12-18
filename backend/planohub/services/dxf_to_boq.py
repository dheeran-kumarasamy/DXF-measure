"""Deterministic DXF /analyze -> BOQ line-item mapper (mirrors dxfToBoqMapper.js)."""
from __future__ import annotations

import math
import re
from typing import Any

M3_TO_FT3 = 35.3147
M2_TO_FT2 = 10.7639104167
MM_PER_INCH = 25.4
PARTITION_MAX_THICKNESS_MM = 190.0


def _pos(val: Any) -> float:
    try:
        n = float(val)
        return n if math.isfinite(n) and n > 0 else 0.0
    except (TypeError, ValueError):
        return 0.0


def _is_concrete(material: str) -> bool:
    return bool(re.search(r"\b(rc|rcc|concrete)\b", material or "", re.I))


def _allocate_proportional(weights: list[float], target: float) -> list[float]:
    if not weights or target <= 0:
        return [0.0 for _ in weights]
    pos_w = [max(0.0, w) for w in weights]
    total_w = sum(pos_w)
    if total_w <= 0:
        return [0.0 for _ in weights]
    return [(w / total_w) * target for w in pos_w]


def map_dxf_analysis_to_boq(
    analysis_result: dict[str, Any],
    *,
    target_system: str = "imperial_builder",
    stage_name: str = "Ground Floor",
    include_columns: bool = True,
    include_openings: bool = True,
) -> dict[str, Any]:
    inner = analysis_result.get("geometry") or analysis_result or {}
    file_name = analysis_result.get("file") or inner.get("file") or "drawing.dxf"
    system = "metric_sor" if target_system == "metric_sor" else "imperial_builder"
    stage = (stage_name or "Ground Floor").strip() or "Ground Floor"

    wall_height_mm = _pos(inner.get("wall_height_mm")) or 3000.0
    raw_walls = inner.get("walls") or []
    raw_openings = inner.get("openings") or []
    raw_columns = inner.get("columns") or []
    volume = inner.get("volume") or {}

    groups: list[dict[str, Any]] = []
    for g in raw_walls:
        runs = g.get("runs") or []
        thk = _pos(g.get("thickness_mm")) or _pos(volume.get("deduction_thickness_mm")) or 230.0
        if g.get("gross_length_mm") is not None:
            gross_len = _pos(g.get("gross_length_mm"))
        elif runs:
            gross_len = sum(
                _pos(r.get("gross_length_mm") or r.get("length_mm") or r.get("total_length_mm"))
                for r in runs
            )
        else:
            gross_len = _pos(g.get("total_length_mm"))

        if g.get("net_length_mm") is not None:
            net_len = _pos(g.get("net_length_mm"))
        elif runs:
            net_len = sum(
                _pos(r.get("net_length_mm") or r.get("gross_length_mm") or r.get("length_mm"))
                for r in runs
            )
        else:
            net_len = _pos(g.get("total_length_mm")) or gross_len

        gross_vol = (gross_len * thk * wall_height_mm) * 1e-9
        run_col_ded = (max(0.0, gross_len - net_len) * thk * wall_height_mm) * 1e-9
        if gross_vol > 0 or net_len > 0:
            groups.append(
                {
                    "material": str(g.get("material") or "Masonry Wall"),
                    "thicknessMm": thk,
                    "grossLenMm": gross_len,
                    "netLenMm": net_len,
                    "grossVolM3": gross_vol,
                    "runColDedVolM3": run_col_ded,
                    "openingDedM3": 0.0,
                    "colDedM3": 0.0,
                    "netVolM3": 0.0,
                }
            )

    if groups:
        backend_col_ded = (
            _pos(volume.get("column_deduction_m3"))
            if volume.get("column_deduction_m3") is not None
            else None
        )
        total_run_col = sum(g["runColDedVolM3"] for g in groups)
        col_weights = (
            [g["runColDedVolM3"] for g in groups]
            if total_run_col > 0
            else [g["grossVolM3"] for g in groups]
        )
        col_target = backend_col_ded if backend_col_ded is not None else total_run_col
        for g, alloc in zip(groups, _allocate_proportional(col_weights, col_target)):
            g["colDedM3"] = alloc

        fallback_thk = _pos(volume.get("deduction_thickness_mm")) or groups[0]["thicknessMm"]
        for op in raw_openings:
            otype = str(op.get("type") or "").lower()
            if otype not in {"door", "window"}:
                continue
            w_mm = _pos(op.get("width_mm") or op.get("measured_width_mm") or op.get("nominal_width_mm"))
            h_mm = _pos(op.get("assumed_height_mm") or op.get("height_mm")) or (2100.0 if otype == "door" else 1200.0)
            t_mm = _pos(op.get("deduction_thickness_mm") or op.get("wall_thickness_mm") or fallback_thk)
            ded_m3 = (w_mm * h_mm * t_mm) * 1e-9
            if ded_m3 <= 0:
                continue
            matching = [idx for idx, g in enumerate(groups) if abs(g["thicknessMm"] - t_mm) <= 1.5]
            targets = matching if matching else list(range(len(groups)))
            for idx, split in zip(
                targets, _allocate_proportional([groups[i]["grossVolM3"] for i in targets], ded_m3)
            ):
                groups[idx]["openingDedM3"] += split

        for g in groups:
            g["netVolM3"] = max(0.0, g["grossVolM3"] - g["colDedM3"] - g["openingDedM3"])

        if volume.get("net_m3") is not None:
            auth_net = max(0.0, float(volume["net_m3"]))
            raw_sum = sum(g["netVolM3"] for g in groups)
            if raw_sum > 0 and abs(raw_sum - auth_net) > 1e-6:
                scale = auth_net / raw_sum
                for g in groups:
                    g["netVolM3"] *= scale

        for g in groups:
            thk_m = g["thicknessMm"] / 1000.0
            area_sqm = g["netVolM3"] / thk_m if thk_m > 0 else 0.0
            g["thicknessInches"] = round(g["thicknessMm"] / MM_PER_INCH, 1)
            g["netVolFt3"] = g["netVolM3"] * M3_TO_FT3
            g["areaSqm"] = area_sqm
            g["areaSft"] = area_sqm * M2_TO_FT2

    doors_count = windows_count = gates_count = vents_count = 0
    doors_sqm = windows_sqm = 0.0
    for op in raw_openings:
        otype = str(op.get("type") or "").lower()
        w_mm = _pos(op.get("width_mm") or op.get("measured_width_mm") or op.get("nominal_width_mm"))
        h_mm = _pos(op.get("assumed_height_mm") or op.get("height_mm")) or (
            2100.0 if otype == "door" else (1200.0 if otype == "window" else 0.0)
        )
        area_sqm = (w_mm * h_mm) * 1e-6
        if otype == "door":
            doors_count += 1
            doors_sqm += area_sqm
        elif otype == "window":
            windows_count += 1
            windows_sqm += area_sqm
        elif otype == "gate":
            gates_count += 1
        elif otype == "vent":
            vents_count += 1

    col_count = 0
    col_vol_m3 = 0.0
    for col in raw_columns:
        cnt = _pos(col.get("count")) or 1.0
        col_count += int(cnt)
        col_vol_m3 += (_pos(col.get("width_mm")) * _pos(col.get("height_mm")) * wall_height_mm * cnt) * 1e-9

    preview_rows: list[dict[str, Any]] = []
    for g in groups:
        if g["netVolM3"] <= 0:
            continue
        concrete = _is_concrete(g["material"])
        is_part = not concrete and g["thicknessMm"] < PARTITION_MAX_THICKNESS_MM
        thk_label = f"{round(g['thicknessMm'])} mm ({g['thicknessInches']}\")"
        if system == "metric_sor":
            qty = round(g["netVolM3"], 3)
            if qty > 0:
                preview_rows.append(
                    {
                        "item": f"{g['material']} - {thk_label}",
                        "qty": qty,
                        "uom": "cum",
                        "source": "architect_standard",
                        "stageName": stage,
                        "heading1": "Concrete & Steel (RCC)" if concrete else "Masonry",
                        "heading2": "Partition Wall" if is_part else "Load Bearing / Core Wall",
                    }
                )
        elif is_part:
            qty = round(g["areaSft"], 2)
            if qty > 0:
                preview_rows.append(
                    {
                        "item": f"{g['material']} ({thk_label} partition wall)",
                        "qty": qty,
                        "uom": "sft",
                        "source": "architect_standard",
                        "stageName": stage,
                        "heading1": "Masonry",
                        "heading2": "4.5 inch / Partition Wall",
                    }
                )
        else:
            qty = round(g["netVolFt3"], 2)
            if qty > 0:
                preview_rows.append(
                    {
                        "item": f"{g['material']} ({thk_label})",
                        "qty": qty,
                        "uom": "cft",
                        "source": "architect_standard",
                        "stageName": stage,
                        "heading1": "Concrete & Steel (RCC)" if concrete else "Masonry",
                        "heading2": "RCC Wall" if concrete else "9 inch / Structural Masonry",
                    }
                )

    if include_columns and col_vol_m3 > 0:
        qty = round(col_vol_m3, 3) if system == "metric_sor" else round(col_vol_m3 * M3_TO_FT3, 2)
        if qty > 0:
            preview_rows.append(
                {
                    "item": f"RCC Columns ({col_count} nos)",
                    "qty": qty,
                    "uom": "cum" if system == "metric_sor" else "cft",
                    "source": "architect_standard",
                    "stageName": stage,
                    "heading1": "Concrete & Steel (RCC)",
                    "heading2": "Columns",
                }
            )

    if include_openings:
        if doors_count > 0:
            preview_rows.append(
                {
                    "item": "Doors (Supply & Fixing - from DXF Schedule/Openings)",
                    "qty": doors_count,
                    "uom": "nos",
                    "source": "architect_standard",
                    "stageName": stage,
                    "heading1": "Masonry & Openings",
                    "heading2": "Joinery - Doors",
                }
            )
        if windows_count > 0:
            qty = round(windows_sqm, 2) if system == "metric_sor" else round(windows_sqm * M2_TO_FT2, 2)
            if qty > 0:
                preview_rows.append(
                    {
                        "item": f"Windows ({windows_count} nos - UPVC/Aluminium Joinery)",
                        "qty": qty,
                        "uom": "sqm" if system == "metric_sor" else "sft",
                        "source": "architect_standard",
                        "stageName": stage,
                        "heading1": "Masonry & Openings",
                        "heading2": "Joinery - Windows",
                    }
                )

    return {
        "file": file_name,
        "targetSystem": system,
        "stageName": stage,
        "wallGroups": groups,
        "openingSummary": {
            "doorsCount": doors_count,
            "windowsCount": windows_count,
            "gatesCount": gates_count,
            "ventsCount": vents_count,
            "doorsAreaSqm": doors_sqm,
            "doorsAreaSft": doors_sqm * M2_TO_FT2,
            "windowsAreaSqm": windows_sqm,
            "windowsAreaSft": windows_sqm * M2_TO_FT2,
        },
        "columnSummary": {
            "totalCount": col_count,
            "totalVolumeM3": col_vol_m3,
            "totalVolumeFt3": col_vol_m3 * M3_TO_FT3,
        },
        "items": preview_rows,
    }
