"""Multi-sheet Excel (openpyxl) and paginated PDF (PyMuPDF) BBS reporters (Phase 6).

Uses ONLY already-installed backend libraries (`openpyxl` and `pymupdf`) — zero
new dependencies. Stores full IEEE-754 numeric precision inside Excel cells and
applies display rounding purely via Excel `number_format` / PDF format strings.
"""
from __future__ import annotations

import io
import math
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
import pymupdf

from bbs.models import BBSScheduleReport, BarMarkRecord

# BuildOHub-aligned Industrial Charcoal / Off-White / Olive / Orange palette
_CHARCOAL_HEX = "1E293B"
_LIGHT_BAND_HEX = "F1F5F9"
_OLIVE_HEX = "A8AE8A"
_ORANGE_SOFT_HEX = "FFF7ED"
_ORANGE_HEX = "EA580C"
_BORDER_HEX = "CBD5E1"

_THIN_SIDE = Side(style="thin", color=_BORDER_HEX)
_CELL_BORDER = Border(left=_THIN_SIDE, right=_THIN_SIDE, top=_THIN_SIDE, bottom=_THIN_SIDE)
_HEADER_FILL = PatternFill("solid", fgColor=_CHARCOAL_HEX)
_ALT_FILL = PatternFill("solid", fgColor=_LIGHT_BAND_HEX)
_TOTAL_FILL = PatternFill("solid", fgColor="E2E8F0")
_PRELIM_FILL = PatternFill("solid", fgColor=_ORANGE_SOFT_HEX)
_HEADER_FONT = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
_TITLE_FONT = Font(name="Calibri", size=14, bold=True, color=_CHARCOAL_HEX)
_BOLD_FONT = Font(name="Calibri", size=10, bold=True, color=_CHARCOAL_HEX)
_BODY_FONT = Font(name="Calibri", size=10, color=_CHARCOAL_HEX)
_PRELIM_FONT = Font(name="Calibri", size=10, bold=True, color=_ORANGE_HEX)


def _fmt_dims(dims: dict[str, float]) -> str:
    if not dims:
        return ""
    return "; ".join(f"{k}={v:g}" for k, v in dims.items())


def _fmt_bends(rec: BarMarkRecord) -> str:
    if not rec.bend_geometry:
        return ""
    return "; ".join(f"{b.count}x{b.angle_deg:g}deg (-{b.deduction_mm:g}mm)" for b in rec.bend_geometry)


def _style_table_sheet(
    ws,
    headers: list[str],
    rows: list[list[Any]],
    *,
    num_formats: dict[int, str] | None = None,
    title: str | None = None,
    preliminary: bool = False,
    total_row: list[Any] | None = None,
) -> None:
    cur_row = 1
    if title:
        ws.cell(row=cur_row, column=1, value=title).font = _TITLE_FONT
        ws.merge_cells(start_row=cur_row, start_column=1, end_row=cur_row, end_column=max(1, len(headers)))
        cur_row += 1
    if preliminary:
        warn_cell = ws.cell(
            row=cur_row,
            column=1,
            value="PRELIMINARY — CALCULATED ON UNAPPROVED PROJECT. NOT FOR FINAL PROCUREMENT.",
        )
        warn_cell.font = _PRELIM_FONT
        warn_cell.fill = _PRELIM_FILL
        ws.merge_cells(start_row=cur_row, start_column=1, end_row=cur_row, end_column=max(1, len(headers)))
        cur_row += 1

    header_row = cur_row
    for ci, h in enumerate(headers, start=1):
        cell = ws.cell(row=header_row, column=ci, value=h)
        cell.font = _HEADER_FONT
        cell.fill = _HEADER_FILL
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = _CELL_BORDER
    ws.row_dimensions[header_row].height = 24
    cur_row += 1

    for ri, row in enumerate(rows):
        fill = _ALT_FILL if ri % 2 == 1 else None
        for ci, val in enumerate(row, start=1):
            cell = ws.cell(row=cur_row, column=ci, value=val)
            cell.font = _BODY_FONT
            cell.border = _CELL_BORDER
            if fill is not None:
                cell.fill = fill
            if num_formats and ci in num_formats and isinstance(val, (int, float)):
                cell.number_format = num_formats[ci]
                cell.alignment = Alignment(horizontal="right", vertical="center")
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        cur_row += 1

    if total_row is not None:
        for ci, val in enumerate(total_row, start=1):
            cell = ws.cell(row=cur_row, column=ci, value=val)
            cell.font = _BOLD_FONT
            cell.fill = _TOTAL_FILL
            cell.border = _CELL_BORDER
            if num_formats and ci in num_formats and isinstance(val, (int, float)):
                cell.number_format = num_formats[ci]
                cell.alignment = Alignment(horizontal="right", vertical="center")
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center")

    # Auto-fit columns cleanly
    for ci, h in enumerate(headers, start=1):
        max_len = len(str(h))
        for r in rows[:200]:
            if ci - 1 < len(r) and r[ci - 1] is not None:
                max_len = max(max_len, len(str(r[ci - 1])))
        if total_row and ci - 1 < len(total_row) and total_row[ci - 1] is not None:
            max_len = max(max_len, len(str(total_row[ci - 1])))
        ws.column_dimensions[get_column_letter(ci)].width = min(max(max_len + 3, 10), 46)

    ws.freeze_panes = ws.cell(row=header_row + 1, column=1)
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0


def generate_bbs_excel(
    schedule: BBSScheduleReport,
    optimization: Any | None = None,
) -> bytes:
    """Build multi-sheet Excel (.xlsx) workbook covering BBS reports A–F."""
    wb = Workbook()
    b = schedule.complete_building_bbs
    l_dp = schedule.rules_applied.display_length_dp
    w_dp = schedule.rules_applied.display_weight_dp
    len_fmt = f"#,##0.{'0' * l_dp}" if l_dp > 0 else "#,##0"
    wt_fmt = f"#,##0.{'0' * w_dp}" if w_dp > 0 else "#,##0"
    mt_fmt = "#,##0.0000"

    # Sheet 1: A. Complete Building BBS Summary
    ws_sum = wb.active
    ws_sum.title = "Summary"
    sum_rows = [
        ["Project Name", schedule.project_name],
        ["Source DXF", schedule.file_name],
        ["Project ID", schedule.project_id],
        ["Calculated At (UTC)", schedule.calculated_at],
        ["Calculation Status", "PRELIMINARY (Unapproved)" if schedule.is_preliminary else "FINAL (Approved)"],
        ["Code Standard", b.code_standard],
        ["Code Edition", b.code_edition],
        ["Rule Set Name", schedule.rules_applied.rule_set_name],
        ["Weight Formula", f"d² / {schedule.rules_applied.weight_divisor:g} (kg/m)"],
        ["Structural Elements Included", b.element_count],
        ["Bar Marks Calculated", b.bar_mark_count],
        ["Total Bar Quantity (nos)", b.total_quantity],
        ["Total Installed Length (m)", b.total_length_m],
        ["Total Installed Weight (kg)", b.total_weight_kg],
        ["Total Installed Weight (MT)", b.total_weight_mt],
        ["Skipped Incomplete Candidates", b.skipped_candidate_count],
    ]
    _style_table_sheet(
        ws_sum,
        ["Metric", "Value"],
        sum_rows,
        title=f"Bar Bending Schedule — {schedule.project_name}",
        preliminary=schedule.is_preliminary,
    )
    # Apply clean number formats to quantitative summary rows
    for row_idx in range(1, ws_sum.max_row + 1):
        label = ws_sum.cell(row=row_idx, column=1).value
        val_cell = ws_sum.cell(row=row_idx, column=2)
        if label == "Total Installed Length (m)":
            val_cell.number_format = len_fmt
        elif label == "Total Installed Weight (kg)":
            val_cell.number_format = wt_fmt
        elif label == "Total Installed Weight (MT)":
            val_cell.number_format = mt_fmt

    # Sheet 2: E. Diameter-wise Summary
    ws_dia = wb.create_sheet("Diameter Summary")
    dia_rows = [
        [
            r.diameter_mm,
            r.bar_mark_count,
            r.total_quantity,
            r.total_length_m,
            r.unit_weight_kg_per_m,
            r.total_weight_kg,
            r.total_weight_mt,
            r.weight_share_pct,
        ]
        for r in schedule.diameter_wise_summary
    ]
    _style_table_sheet(
        ws_dia,
        [
            "Diameter (mm)",
            "Bar Marks",
            "Total Qty (nos)",
            "Total Length (m)",
            "Unit Weight (kg/m)",
            "Total Weight (kg)",
            "Total Weight (MT)",
            "Share (%)",
        ],
        dia_rows,
        num_formats={1: "0.0", 2: "#,##0", 3: "#,##0", 4: len_fmt, 5: "0.0000", 6: wt_fmt, 7: mt_fmt, 8: "0.00"},
        title="Diameter-wise Steel Requirement Summary",
        preliminary=schedule.is_preliminary,
        total_row=[
            "TOTAL",
            b.bar_mark_count,
            b.total_quantity,
            b.total_length_m,
            "",
            b.total_weight_kg,
            b.total_weight_mt,
            sum(r.weight_share_pct for r in schedule.diameter_wise_summary),
        ],
    )

    # Sheet 3: B. Floor-wise BBS
    ws_fl = wb.create_sheet("Floor-wise BBS")
    fl_rows = [
        [
            r.floor,
            r.element_count,
            r.bar_mark_count,
            r.total_quantity,
            r.total_length_m,
            r.total_weight_kg,
            r.total_weight_mt,
            "; ".join(f"Ø{k}:{v:.2f}kg" for k, v in r.diameter_breakdown_kg.items()),
        ]
        for r in schedule.floor_wise_bbs
    ]
    _style_table_sheet(
        ws_fl,
        ["Floor", "Elements", "Bar Marks", "Total Qty (nos)", "Total Length (m)", "Weight (kg)", "Weight (MT)", "Diameter Breakdown"],
        fl_rows,
        num_formats={2: "#,##0", 3: "#,##0", 4: "#,##0", 5: len_fmt, 6: wt_fmt, 7: mt_fmt},
        title="Floor-wise Bar Bending Schedule",
        preliminary=schedule.is_preliminary,
        total_row=["TOTAL", b.element_count, b.bar_mark_count, b.total_quantity, b.total_length_m, b.total_weight_kg, b.total_weight_mt, ""],
    )

    # Sheet 4: C. Structural-element-wise BBS
    ws_el = wb.create_sheet("Element-wise BBS")
    el_rows = [
        [
            r.floor,
            r.structural_element,
            r.element_identification,
            r.instance_count,
            r.bar_mark_count,
            r.total_quantity,
            r.total_length_m,
            r.total_weight_kg,
            ", ".join(r.bar_marks),
        ]
        for r in schedule.element_wise_bbs
    ]
    _style_table_sheet(
        ws_el,
        ["Floor", "Element Type", "Element ID", "Element Nos", "Bar Marks", "Total Qty", "Total Length (m)", "Weight (kg)", "Marks List"],
        el_rows,
        num_formats={4: "#,##0", 5: "#,##0", 6: "#,##0", 7: len_fmt, 8: wt_fmt},
        title="Structural-element-wise BBS",
        preliminary=schedule.is_preliminary,
        total_row=["TOTAL", "", "", "", b.bar_mark_count, b.total_quantity, b.total_length_m, b.total_weight_kg, ""],
    )

    # Sheet 5: D. Individual Bar-Mark Schedule
    ws_bm = wb.create_sheet("Bar-Mark Schedule")
    bm_rows = [
        [
            r.bar_mark,
            r.floor,
            r.structural_element,
            r.element_identification,
            r.reinforcement_description,
            r.diameter_mm,
            r.bar_shape,
            _fmt_dims(r.shape_dimensions_mm),
            r.quantity_per_element,
            r.element_instance_count,
            r.quantity,
            r.individual_cutting_length_mm,
            r.individual_cutting_length_m,
            r.total_length_m,
            r.unit_weight_kg_per_m,
            r.total_weight_kg,
            _fmt_bends(r),
            r.hook_total_mm,
            r.lap_total_mm,
            r.development_length_mm,
            r.deductions_total_mm,
            r.formula_breakdown,
            "; ".join(s.uid for s in r.source_refs),
            r.verification_status,
        ]
        for r in schedule.bar_mark_schedule
    ]
    _style_table_sheet(
        ws_bm,
        [
            "Bar Mark",
            "Floor",
            "Element Type",
            "Element ID",
            "Description",
            "Dia (mm)",
            "Shape",
            "Shape Dimensions (mm)",
            "Qty / El",
            "El Nos",
            "Total Qty",
            "Cut Len (mm)",
            "Cut Len (m)",
            "Total Len (m)",
            "Unit Wt (kg/m)",
            "Total Wt (kg)",
            "Bends",
            "Hooks (mm)",
            "Laps (mm)",
            "Ld (mm)",
            "Deductions (mm)",
            "Formula Breakdown",
            "Source UIDs",
            "Status",
        ],
        bm_rows,
        num_formats={
            6: "0.0",
            9: "#,##0",
            10: "#,##0",
            11: "#,##0",
            12: "0.0",
            13: len_fmt,
            14: len_fmt,
            15: "0.0000",
            16: wt_fmt,
            18: "0.0",
            19: "0.0",
            20: "0.0",
            21: "0.0",
        },
        title="Individual Bar-Mark Schedule",
        preliminary=schedule.is_preliminary,
        total_row=[
            "TOTAL", "", "", "", "", "", "", "", "", "",
            b.total_quantity, "", "", b.total_length_m, "", b.total_weight_kg,
            "", "", "", "", "", "", "", "",
        ],
    )

    # Sheet 6: F. Procurement Summary (installed only — separate from Phase 7 cutting optimisation)
    ws_pr = wb.create_sheet("Procurement Summary")
    pr_rows = [
        [
            r.diameter_mm,
            r.installed_total_length_m,
            r.installed_total_weight_kg,
            r.installed_total_weight_mt,
            r.stock_length_m,
            r.theoretical_stock_bars_note,
        ]
        for r in schedule.procurement_summary
    ]
    _style_table_sheet(
        ws_pr,
        ["Diameter (mm)", "Installed Length (m)", "Installed Weight (kg)", "Installed Weight (MT)", "Stock Bar Len (m)", "Notes"],
        pr_rows,
        num_formats={1: "0.0", 2: len_fmt, 3: wt_fmt, 4: mt_fmt, 5: "0.0"},
        title="Procurement Summary (Installed Weight — Separate from Cutting Wastage)",
        preliminary=schedule.is_preliminary,
    )

    # Sheet 7: Optional Stock-Length Optimisation (hooked by Phase 7)
    if optimization is not None and getattr(optimization, "by_diameter", None):
        ws_opt = wb.create_sheet("Cutting Optimisation")
        opt_rows = [
            [
                d.diameter_mm,
                d.stock_length_m,
                d.stock_bars_required,
                d.total_purchased_length_m,
                d.total_installed_length_m,
                d.total_leftover_length_m,
                d.theoretical_wastage_pct,
                d.total_purchased_weight_kg,
                d.total_wastage_weight_kg,
                len(d.patterns),
            ]
            for d in optimization.by_diameter
        ]
        _style_table_sheet(
            ws_opt,
            [
                "Diameter (mm)",
                "Stock Len (m)",
                "Stock Bars Req.",
                "Purchased Len (m)",
                "Installed Len (m)",
                "Leftover Len (m)",
                "Wastage (%)",
                "Purchased Wt (kg)",
                "Wastage Wt (kg)",
                "Pattern Count",
            ],
            opt_rows,
            num_formats={1: "0.0", 2: "0.0", 3: "#,##0", 4: len_fmt, 5: len_fmt, 6: len_fmt, 7: "0.00", 8: wt_fmt, 9: wt_fmt, 10: "#,##0"},
            title="Optional Stock-Length Cutting Optimisation (Theoretical — NOT Installed Weight)",
            preliminary=schedule.is_preliminary,
        )

    # Sheet 8: Rules & Assumptions
    ws_ra = wb.create_sheet("Rules & Assumptions")
    ra_rows = [["Assumption", a] for a in schedule.assumptions] + [
        ["Warning", w] for w in schedule.warnings
    ]
    _style_table_sheet(
        ws_ra,
        ["Category", "Detail"],
        ra_rows,
        title="Detailing Rules, Assumptions & Warnings",
        preliminary=schedule.is_preliminary,
    )

    # Sheet 9: Skipped / Incomplete Items
    if schedule.skipped_candidates:
        ws_sk = wb.create_sheet("Skipped Items")
        sk_rows = [
            [s.candidate_id, s.bar_mark or "", s.element_identification or "", s.reason, ", ".join(s.missing_fields)]
            for s in schedule.skipped_candidates
        ]
        _style_table_sheet(
            ws_sk,
            ["Candidate ID", "Bar Mark", "Element ID", "Reason", "Missing Fields"],
            sk_rows,
            title="Skipped Incomplete Reinforcement Entries",
            preliminary=True,
        )

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _draw_bar_shape_sketch(page: pymupdf.Page, rect: pymupdf.Rect, shape: str) -> None:
    """Draw a crisp mini vector sketch of a bar shape inside `rect`."""
    pad = 4.0
    x0, y0, x1, y1 = rect.x0 + pad, rect.y0 + pad, rect.x1 - pad, rect.y1 - pad
    if x1 <= x0 or y1 <= y0:
        return
    ym = (y0 + y1) / 2.0
    color = (0.118, 0.161, 0.231)  # #1e293b
    w = 1.2
    draw = page.new_shape()

    if shape == "straight":
        draw.draw_line((x0, ym), (x1, ym))
    elif shape == "l_bar":
        draw.draw_polyline([(x0, y0 + 2), (x0, y1 - 2), (x1, y1 - 2)])
    elif shape == "u_bar":
        draw.draw_polyline([(x0, y0 + 2), (x0, y1 - 2), (x1, y1 - 2), (x1, y0 + 2)])
    elif shape == "rectangular_stirrup":
        r = pymupdf.Rect(x0 + 4, y0 + 1, x1 - 4, y1 - 1)
        draw.draw_rect(r)
        # tiny 135-deg hook ticks
        draw.draw_line((r.x0, r.y0), (r.x0 + 4, r.y0 + 4))
        draw.draw_line((r.x0 + 1, r.y0), (r.x0 + 5, r.y0 + 4))
    elif shape == "circular_stirrup":
        rad = min(x1 - x0, y1 - y0) / 2.0 - 1
        draw.draw_circle(((x0 + x1) / 2.0, ym), max(rad, 2))
    elif shape == "cranked":
        dx = (x1 - x0) / 5.0
        draw.draw_polyline([
            (x0, y1 - 2),
            (x0 + dx, y1 - 2),
            (x0 + 2 * dx, y0 + 2),
            (x0 + 3 * dx, y0 + 2),
            (x0 + 4 * dx, y1 - 2),
            (x1, y1 - 2),
        ])
    else:
        draw.draw_polyline([(x0, ym + 2), (x0 + (x1 - x0) * 0.35, ym - 3), (x0 + (x1 - x0) * 0.7, ym + 3), (x1, ym - 2)])

    draw.finish(color=color, width=w)
    draw.commit()


def generate_bbs_pdf(
    schedule: BBSScheduleReport,
    optimization: Any | None = None,
) -> bytes:
    """Build landscape A4 paginated PDF covering BBS reports A–F with vector bar sketches."""
    doc = pymupdf.open()
    page_w, page_h = 842.0, 595.0  # Landscape A4 (points)
    margin = 32.0
    usable_w = page_w - 2 * margin
    bottom_limit = page_h - 38.0

    charcoal = (30 / 255.0, 41 / 255.0, 59 / 255.0)
    muted = (100 / 255.0, 116 / 255.0, 139 / 255.0)
    olive = (168 / 255.0, 174 / 255.0, 138 / 255.0)
    orange_bg = (1.0, 247 / 255.0, 237 / 255.0)
    orange_fg = (234 / 255.0, 88 / 255.0, 12 / 255.0)
    light_bg = (241 / 255.0, 245 / 255.0, 249 / 255.0)
    border_col = (203 / 255.0, 213 / 255.0, 225 / 255.0)

    def _new_page(section_title: str) -> tuple[pymupdf.Page, float]:
        pg = doc.new_page(width=page_w, height=page_h)
        # Top Charcoal header bar
        pg.draw_rect(pymupdf.Rect(0, 0, page_w, 46), fill=charcoal, color=charcoal)
        pg.insert_text((margin, 21), f"DXF Measure · Bar Bending Schedule — {schedule.project_name}", fontsize=12, fontname="helv", color=(1, 1, 1))
        pg.insert_text((margin, 36), f"{section_title}   |   {schedule.rules_applied.code_standard}   |   File: {schedule.file_name}", fontsize=8, fontname="helv", color=(0.82, 0.86, 0.9))
        y = 58.0
        if schedule.is_preliminary:
            banner = pymupdf.Rect(margin, y, page_w - margin, y + 18)
            pg.draw_rect(banner, fill=orange_bg, color=orange_fg, width=0.6)
            pg.insert_text(
                (margin + 8, y + 12),
                "PRELIMINARY — PROJECT UNAPPROVED. DO NOT USE FOR FINAL PROCUREMENT OR BILLING.",
                fontsize=8, fontname="helv", color=orange_fg,
            )
            y += 26.0
        return pg, y

    def _draw_table(
        section_title: str,
        col_headers: list[str],
        col_widths: list[float],
        rows: list[list[str]],
        *,
        page: pymupdf.Page | None = None,
        start_y: float | None = None,
        sketch_col_idx: int | None = None,
        sketch_shapes: list[str] | None = None,
        row_h: float = 18.0,
    ) -> tuple[pymupdf.Page, float]:
        pg = page
        y = start_y if start_y is not None else 0.0
        if pg is None:
            pg, y = _new_page(section_title)

        def _header(p: pymupdf.Page, hy: float) -> float:
            x = margin
            for h, cw in zip(col_headers, col_widths):
                r = pymupdf.Rect(x, hy, x + cw, hy + 20)
                p.draw_rect(r, fill=charcoal, color=charcoal)
                p.insert_textbox(pymupdf.Rect(x + 2, hy + 4, x + cw - 2, hy + 18), h, fontsize=7, fontname="helv", color=(1, 1, 1), align=pymupdf.TEXT_ALIGN_CENTER)
                x += cw
            return hy + 20

        if y + 40 > bottom_limit:
            pg, y = _new_page(section_title)
        y = _header(pg, y)

        for idx, rdata in enumerate(rows):
            if y + row_h > bottom_limit:
                pg, y = _new_page(f"{section_title} (cont.)")
                y = _header(pg, y)
            bg = light_bg if idx % 2 == 1 else (1, 1, 1)
            x = margin
            for ci, (txt, cw) in enumerate(zip(rdata, col_widths)):
                cell = pymupdf.Rect(x, y, x + cw, y + row_h)
                pg.draw_rect(cell, fill=bg, color=border_col, width=0.4)
                if sketch_col_idx is not None and ci == sketch_col_idx and sketch_shapes:
                    _draw_bar_shape_sketch(pg, cell, sketch_shapes[idx])
                else:
                    pg.insert_textbox(
                        pymupdf.Rect(x + 2.5, y + 3, x + cw - 2.5, y + row_h - 1),
                        str(txt)[:85],
                        fontsize=6.5,
                        fontname="helv",
                        color=charcoal,
                        align=pymupdf.TEXT_ALIGN_LEFT,
                    )
                x += cw
            y += row_h
        return pg, y + 12

    # Page 1: A. Building Summary + E. Diameter Summary + B. Floor Summary + C. Element Summary
    b = schedule.complete_building_bbs
    w_dp = schedule.rules_applied.display_weight_dp
    l_dp = schedule.rules_applied.display_length_dp
    pg, y = _new_page("A. Building Summary & E. Diameter-wise Summary")

    kpis = [
        ("TOTAL WEIGHT", f"{b.total_weight_kg:,.{w_dp}f} kg", f"{b.total_weight_mt:.4f} MT"),
        ("TOTAL LENGTH", f"{b.total_length_m:,.{l_dp}f} m", f"{b.total_quantity:,} total bars"),
        ("ELEMENTS / MARKS", f"{b.element_count} / {b.bar_mark_count}", f"{b.skipped_candidate_count} skipped"),
        ("CODE EDITION", schedule.rules_applied.code_standard, f"Wt = d² / {schedule.rules_applied.weight_divisor:g}"),
    ]
    card_gap = 10.0
    card_w = (usable_w - 3 * card_gap) / 4.0
    for i, (lbl, val, sub) in enumerate(kpis):
        cx = margin + i * (card_w + card_gap)
        rect = pymupdf.Rect(cx, y, cx + card_w, y + 54)
        pg.draw_rect(rect, fill=(1, 1, 1), color=border_col, width=0.8)
        pg.draw_rect(pymupdf.Rect(cx, y, cx + card_w, y + 3), fill=olive if i < 2 else charcoal)
        pg.insert_text((cx + 8, y + 16), lbl, fontsize=6.5, fontname="helv", color=muted)
        pg.insert_text((cx + 8, y + 34), str(val)[:24], fontsize=12, fontname="helv", color=charcoal)
        pg.insert_text((cx + 8, y + 47), str(sub)[:32], fontsize=7, fontname="helv", color=muted)
    y += 68

    pg.insert_text((margin, y), "E. Diameter-wise Steel Summary", fontsize=9.5, fontname="helv", color=charcoal)
    y += 6
    dia_rows = [
        [
            f"{r.diameter_mm:g}",
            str(r.bar_mark_count),
            str(r.total_quantity),
            f"{r.total_length_m:,.{l_dp}f}",
            f"{r.unit_weight_kg_per_m:.4f}",
            f"{r.total_weight_kg:,.{w_dp}f}",
            f"{r.total_weight_mt:.4f}",
            f"{r.weight_share_pct:.2f}%",
        ]
        for r in schedule.diameter_wise_summary
    ]
    dia_rows.append([
        "TOTAL", str(b.bar_mark_count), str(b.total_quantity),
        f"{b.total_length_m:,.{l_dp}f}", "-", f"{b.total_weight_kg:,.{w_dp}f}",
        f"{b.total_weight_mt:.4f}", "100.00%",
    ])
    pg, y = _draw_table(
        "E. Diameter-wise Summary",
        ["Dia (mm)", "Marks", "Qty (nos)", "Total Len (m)", "Unit Wt (kg/m)", "Weight (kg)", "Weight (MT)", "Share"],
        [80, 70, 90, 120, 110, 120, 100, usable_w - 690],
        dia_rows,
        page=pg,
        start_y=y,
    )

    pg.insert_text((margin, y), "B. Floor-wise BBS Summary", fontsize=9.5, fontname="helv", color=charcoal)
    y += 6
    fl_rows = [
        [r.floor, str(r.element_count), str(r.bar_mark_count), str(r.total_quantity), f"{r.total_length_m:,.{l_dp}f}", f"{r.total_weight_kg:,.{w_dp}f}", f"{r.total_weight_mt:.4f}"]
        for r in schedule.floor_wise_bbs
    ]
    pg, y = _draw_table(
        "B. Floor-wise BBS",
        ["Floor", "Elements", "Marks", "Qty (nos)", "Total Len (m)", "Weight (kg)", "Weight (MT)"],
        [160, 80, 80, 100, 128, 128, usable_w - 676],
        fl_rows,
        page=pg,
        start_y=y,
    )

    if schedule.element_wise_bbs:
        if y + 60 > bottom_limit:
            pg, y = _new_page("C. Element-wise BBS")
        pg.insert_text((margin, y), "C. Structural-element-wise BBS", fontsize=9.5, fontname="helv", color=charcoal)
        y += 6
        el_rows = [
            [r.floor, r.structural_element, r.element_identification, str(r.instance_count), str(r.bar_mark_count), str(r.total_quantity), f"{r.total_length_m:,.{l_dp}f}", f"{r.total_weight_kg:,.{w_dp}f}"]
            for r in schedule.element_wise_bbs
        ]
        pg, y = _draw_table(
            "C. Structural-element-wise BBS",
            ["Floor", "Type", "Element ID", "El Nos", "Marks", "Total Qty", "Total Len (m)", "Weight (kg)"],
            [110, 110, 118, 60, 60, 80, 120, usable_w - 658],
            el_rows,
            page=pg,
            start_y=y,
        )

    # D. Individual Bar-Mark Schedule (with vector shape sketch!)
    bm_rows = [
        [
            r.bar_mark,
            r.floor,
            f"{r.element_identification} ({r.structural_element})",
            r.reinforcement_description,
            f"Ø{r.diameter_mm:g}",
            "",  # vector sketch column
            _fmt_dims(r.shape_dimensions_mm),
            str(r.quantity),
            f"{r.individual_cutting_length_m:,.{l_dp}f}",
            f"{r.total_length_m:,.{l_dp}f}",
            f"{r.total_weight_kg:,.{w_dp}f}",
            r.verification_status,
        ]
        for r in schedule.bar_mark_schedule
    ]
    bm_shapes = [r.bar_shape for r in schedule.bar_mark_schedule]
    pg, y = _draw_table(
        "D. Individual Bar-Mark Schedule",
        ["Mark", "Floor", "Element", "Description", "Dia", "Shape", "Dimensions (mm)", "Qty", "Cut L (m)", "Tot L (m)", "Wt (kg)", "Status"],
        [52, 58, 92, 128, 34, 58, 92, 36, 56, 58, 62, usable_w - 726],
        bm_rows,
        sketch_col_idx=5,
        sketch_shapes=bm_shapes,
        row_h=24.0,
    )

    # F. Procurement Summary & Assumptions (+ Optional Phase 7 Optimisation)
    pg, y = _new_page("F. Procurement Summary, Rules & Assumptions")
    pr_rows = [
        [
            f"Ø{r.diameter_mm:g}",
            f"{r.installed_total_length_m:,.{l_dp}f}",
            f"{r.installed_total_weight_kg:,.{w_dp}f}",
            f"{r.installed_total_weight_mt:.4f}",
            f"{r.stock_length_m:g} m",
            r.theoretical_stock_bars_note,
        ]
        for r in schedule.procurement_summary
    ]
    pg, y = _draw_table(
        "F. Procurement Summary (Installed Weight)",
        ["Dia", "Installed Len (m)", "Installed Wt (kg)", "Installed Wt (MT)", "Stock Len", "Note"],
        [52, 95, 95, 92, 62, usable_w - 396],
        pr_rows,
        page=pg,
        start_y=y,
    )

    if optimization is not None and getattr(optimization, "by_diameter", None):
        pg.insert_text((margin, y), "Optional Stock-Length Cutting Optimisation (Theoretical Procurement — NOT Installed Weight)", fontsize=9.5, fontname="helv", color=charcoal)
        y += 6
        opt_rows = [
            [
                f"Ø{d.diameter_mm:g}",
                f"{d.stock_length_m:g} m",
                str(d.stock_bars_required),
                f"{d.total_purchased_length_m:,.{l_dp}f}",
                f"{d.total_leftover_length_m:,.{l_dp}f}",
                f"{d.theoretical_wastage_pct:.2f}%",
                f"{d.total_purchased_weight_kg:,.{w_dp}f}",
                f"{d.total_wastage_weight_kg:,.{w_dp}f}",
            ]
            for d in optimization.by_diameter
        ]
        pg, y = _draw_table(
            "Stock-Length Cutting Optimisation",
            ["Dia", "Stock", "Bars Req.", "Purchased Len (m)", "Leftover (m)", "Wastage %", "Purchased Wt (kg)", "Wastage Wt (kg)"],
            [52, 56, 70, 120, 100, 80, 120, usable_w - 598],
            opt_rows,
            page=pg,
            start_y=y,
        )

    if y + 40 > bottom_limit:
        pg, y = _new_page("Rules & Assumptions")
    pg.insert_text((margin, y), "Code Edition, Detailing Rules & Assumptions", fontsize=9.5, fontname="helv", color=charcoal)
    y += 14
    for line in schedule.assumptions + [f"WARNING: {w}" for w in schedule.warnings]:
        if y + 14 > bottom_limit:
            pg, y = _new_page("Rules & Assumptions (cont.)")
        pg.insert_text((margin, y), f"• {line[:150]}", fontsize=7.5, fontname="helv", color=charcoal)
        y += 12

    if schedule.skipped_candidates:
        y += 10
        sk_rows = [[s.bar_mark or "-", s.element_identification or "-", s.reason, ", ".join(s.missing_fields)] for s in schedule.skipped_candidates]
        pg, y = _draw_table(
            "Skipped Incomplete Entries",
            ["Bar Mark", "Element", "Reason", "Missing Fields"],
            [80, 90, usable_w - 310, 140],
            sk_rows,
            page=pg,
            start_y=y,
        )

    # Stamp footers with Page X of Y
    total_pages = len(doc)
    for pi, p in enumerate(doc, start=1):
        p.draw_line((margin, page_h - 26), (page_w - margin, page_h - 26), color=border_col, width=0.5)
        p.insert_text(
            (margin, page_h - 14),
            f"Generated {schedule.calculated_at[:19].replace('T', ' ')} UTC  ·  {schedule.rules_applied.code_edition}",
            fontsize=6.5, fontname="helv", color=muted,
        )
        p.insert_text(
            (page_w - margin - 60, page_h - 14),
            f"Page {pi} of {total_pages}",
            fontsize=6.5, fontname="helv", color=muted,
        )

    pdf_bytes = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    return pdf_bytes
