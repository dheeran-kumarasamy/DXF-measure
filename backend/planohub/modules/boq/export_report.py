"""Styled multi-sheet Excel (openpyxl) and paginated PDF (pymupdf) BOQ Studio reports."""
from __future__ import annotations

import io
import re
from typing import Any

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
import pymupdf

SLATE_FILL = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
ORANGE_FILL = PatternFill(start_color="F97316", end_color="F97316", fill_type="solid")
SUB_FILL = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
TOTAL_FILL = PatternFill(start_color="FFF7ED", end_color="FFF7ED", fill_type="solid")
HEADER_FONT = Font(bold=True, color="FFFFFF", size=10)
TITLE_FONT = Font(bold=True, color="1E293B", size=14)
SECTION_FONT = Font(bold=True, color="1E293B", size=10)
BOLD_FONT = Font(bold=True, color="1E293B", size=10)
THIN_SIDE = Side(style="thin", color="CBD5E1")
BORDER = Border(left=THIN_SIDE, right=THIN_SIDE, top=THIN_SIDE, bottom=THIN_SIDE)
INR_FMT = "₹#,##0.00"


def safe_filename(name: str, fallback: str = "planohub-boq") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", (name or "").strip()).strip("_")
    return cleaned or fallback


def _fmt_inr(value: Any) -> str:
    try:
        return f"INR {float(value or 0):,.2f}"
    except (TypeError, ValueError):
        return "INR 0.00"


def _gst_label(payload: dict[str, Any]) -> str:
    raw = payload.get("gstRate")
    rate = float(raw) if raw is not None else 0.18
    pct = rate * 100.0 if rate <= 1.0 else rate
    return f"GST ({pct:g}%)"


def _wrap_pt(text: str, max_w: float, fontname: str = "helv", fontsize: float = 6.8) -> list[str]:
    """Word-wrap text strictly to max_w points using PyMuPDF font metrics (never truncates)."""
    out: list[str] = []
    for para in str(text or "").split("\n"):
        if not para.strip():
            out.append("")
            continue
        cur = ""
        for word in para.split(" "):
            cand = word if not cur else f"{cur} {word}"
            if pymupdf.get_text_length(cand, fontname=fontname, fontsize=fontsize) <= max_w:
                cur = cand
            else:
                if cur:
                    out.append(cur)
                if pymupdf.get_text_length(word, fontname=fontname, fontsize=fontsize) > max_w:
                    chunk = ""
                    for ch in word:
                        if pymupdf.get_text_length(chunk + ch, fontname=fontname, fontsize=fontsize) <= max_w:
                            chunk += ch
                        else:
                            out.append(chunk)
                            chunk = ch
                    cur = chunk
                else:
                    cur = word
        if cur:
            out.append(cur)
    return out or [""]


def _autofit(ws: Any, widths: list[int]) -> None:
    for idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = w


def generate_boq_studio_excel(payload: dict[str, Any]) -> tuple[bytes, str]:
    """Build a multi-sheet styled Excel workbook covering KPIs, BOQ, Abstract, Schedules & Specs."""
    project_name = str(payload.get("projectName") or "PlanOHub BOQ")
    unit_system = "Metric (m-mm)" if payload.get("unitSystem") == "metric" else "Architectural (ft-in)"
    items = payload.get("items") or []
    bom = payload.get("bom") or []
    include_bom = bool(payload.get("includeBom", True))
    abstract = payload.get("abstract") or []
    openings = payload.get("openings") or []
    sub_total = float(payload.get("subTotal") or 0)
    gst_amount = float(payload.get("gstAmount") or 0)
    grand_total = float(payload.get("grandTotal") or 0)
    gst_lbl = _gst_label(payload)
    area_sqm = float(payload.get("builtUpAreaM2") or 0)
    area_sft = float(payload.get("builtUpAreaSft") or 0)

    wb = openpyxl.Workbook()

    # Sheet 1: Summary & KPIs
    ws_sum = wb.active
    ws_sum.title = "Summary"
    ws_sum.merge_cells("A1:D1")
    ws_sum["A1"] = f"PlanOHub.in — Bill of Quantities: {project_name}"
    ws_sum["A1"].font = TITLE_FONT
    ws_sum["A1"].alignment = Alignment(vertical="center")
    ws_sum.row_dimensions[1].height = 28

    summary_rows = [
        ("Unit Display System", unit_system),
        ("Active Floors", int(payload.get("floorCount") or 0)),
        ("Total Built-Up Area (sft)", round(area_sft, 2)),
        ("Total Built-Up Area (sqm)", round(area_sqm, 2)),
        ("Sub Total (Excl. GST)", round(sub_total, 2)),
        (gst_lbl, round(gst_amount, 2)),
        ("Grand Total (Incl. GST)", round(grand_total, 2)),
    ]
    ws_sum.append(["Metric", "Value"])
    for cell in ws_sum[2]:
        cell.fill = SLATE_FILL
        cell.font = HEADER_FONT
    for idx, (k, v) in enumerate(summary_rows, start=3):
        ws_sum.append([k, v])
        ws_sum.cell(idx, 1).font = BOLD_FONT
        ws_sum.cell(idx, 1).border = BORDER
        c_val = ws_sum.cell(idx, 2)
        c_val.border = BORDER
        if "Total" in k or "GST" in k:
            c_val.number_format = INR_FMT
        if "Grand Total" in k:
            ws_sum.cell(idx, 1).fill = TOTAL_FILL
            c_val.fill = TOTAL_FILL
            c_val.font = BOLD_FONT
    _autofit(ws_sum, [32, 28])

    # Sheet 2: Final BOQ
    ws_boq = wb.create_sheet("Final BOQ")
    boq_headers = ["Sl.No", "Section", "Floor", "Heading", "Description", "Unit", "Quantity", "Rate (INR)", "Amount (INR)"]
    ws_boq.append(boq_headers)
    for c in ws_boq[1]:
        c.fill = SLATE_FILL
        c.font = HEADER_FONT
        c.alignment = Alignment(horizontal="center", vertical="center")
    for row in items:
        ws_boq.append([
            row.get("slNo", ""),
            row.get("section", ""),
            row.get("floorLabel", ""),
            row.get("heading", ""),
            row.get("description", ""),
            row.get("unit", ""),
            float(row.get("qty") or 0),
            float(row.get("rate") or 0),
            float(row.get("amount") or 0),
        ])
        r = ws_boq.max_row
        ws_boq.cell(r, 7).number_format = "#,##0.00"
        ws_boq.cell(r, 8).number_format = INR_FMT
        ws_boq.cell(r, 9).number_format = INR_FMT
        for ci in range(1, 10):
            ws_boq.cell(r, ci).border = BORDER
    for label, amt in [("Sub Total (Excl. GST)", sub_total), (gst_lbl, gst_amount), ("Grand Total (Incl. GST)", grand_total)]:
        ws_boq.append(["", "", "", "", label, "", "", "", round(amt, 2)])
        r = ws_boq.max_row
        ws_boq.cell(r, 5).font = BOLD_FONT
        ws_boq.cell(r, 9).font = BOLD_FONT
        ws_boq.cell(r, 9).number_format = INR_FMT
        if "Grand Total" in label:
            for ci in range(1, 10):
                ws_boq.cell(r, ci).fill = TOTAL_FILL
    _autofit(ws_boq, [8, 22, 16, 20, 58, 8, 13, 14, 16])

    # Sheet 3: Consolidated BOM (omitted for Architect when includeBom=False)
    if include_bom and bom:
        ws_bom = wb.create_sheet("Bill of Materials")
        ws_bom.append(["#", "Category", "Material", "Preferred Brand / Spec", "Quantity", "Unit"])
        for c in ws_bom[1]:
            c.fill = SLATE_FILL
            c.font = HEADER_FONT
        for i, m in enumerate(bom, start=1):
            ws_bom.append([i, m.get("category", ""), m.get("material", ""), m.get("brand", ""), float(m.get("qty") or 0), m.get("unit", "")])
            r = ws_bom.max_row
            ws_bom.cell(r, 5).number_format = "#,##0.00"
            for ci in range(1, 7):
                ws_bom.cell(r, ci).border = BORDER
        _autofit(ws_bom, [6, 18, 42, 26, 15, 10])

    # Sheet 4: Floor-wise Abstract
    ws_abs = wb.create_sheet("Floor-wise Abstract")
    ws_abs.append(["Section / Floor", "Amount (INR)", "Share (%)"])
    for c in ws_abs[1]:
        c.fill = SLATE_FILL
        c.font = HEADER_FONT
    for a in abstract:
        ws_abs.append([a.get("section", ""), float(a.get("amount") or 0), float(a.get("sharePct") or 0)])
        r = ws_abs.max_row
        ws_abs.cell(r, 2).number_format = INR_FMT
        ws_abs.cell(r, 3).number_format = "0.0\"%\""
        for ci in range(1, 4):
            ws_abs.cell(r, ci).border = BORDER
    for lbl, amt in [("Sub Total (Excl. GST)", sub_total), (gst_lbl, gst_amount), ("Grand Total (Incl. GST)", grand_total)]:
        ws_abs.append([lbl, round(amt, 2), 100.0 if "Grand" in lbl else ""])
        r = ws_abs.max_row
        for ci in range(1, 4):
            ws_abs.cell(r, ci).font = BOLD_FONT
            if "Grand" in lbl:
                ws_abs.cell(r, ci).fill = TOTAL_FILL
        ws_abs.cell(r, 2).number_format = INR_FMT
    _autofit(ws_abs, [34, 18, 12])

    # Sheet 5: Specifications & Brands
    ws_spec = wb.create_sheet("Specs & Brands")
    ws_spec.append(["Type", "Specification / Brand Detail"])
    for c in ws_spec[1]:
        c.fill = SLATE_FILL
        c.font = HEADER_FONT
    for line in str(payload.get("materialSpecification") or "").splitlines():
        if line.strip():
            ws_spec.append(["Material Spec", line.strip()])
    for line in str(payload.get("brandGuidance") or "").splitlines():
        if line.strip():
            ws_spec.append(["Approved Brand", line.strip()])
    _autofit(ws_spec, [20, 78])

    # Sheet 6: Opening Schedule
    if openings:
        ws_op = wb.create_sheet("Opening Schedule")
        ws_op.append(["Opening", "Floor", "Type", "Width (m)", "Height (m)", "Sill (m)", "Lintel (m)", "Count"])
        for c in ws_op[1]:
            c.fill = SLATE_FILL
            c.font = HEADER_FONT
        for op in openings:
            ws_op.append([
                op.get("label", ""),
                op.get("floorLabel", ""),
                op.get("type", ""),
                float(op.get("widthM") or 0),
                float(op.get("heightM") or 0),
                float(op.get("sillM") or 0),
                float(op.get("lintelM") or 0),
                int(op.get("count") or 0),
            ])
        _autofit(ws_op, [22, 18, 14, 12, 12, 11, 11, 9])

    # Sheet 7: Detailed Estimate (Formula Trace)
    ws_det = wb.create_sheet("Detailed Estimate")
    ws_det.append(["Sl.No", "Section", "Description", "Formula / Calculation Basis", "Qty", "Unit", "Amount (INR)"])
    for c in ws_det[1]:
        c.fill = SLATE_FILL
        c.font = HEADER_FONT
    for row in items:
        ws_det.append([
            row.get("slNo", ""),
            row.get("section", ""),
            row.get("description", ""),
            row.get("formulaTrace", ""),
            float(row.get("qty") or 0),
            row.get("unit", ""),
            float(row.get("amount") or 0),
        ])
        r = ws_det.max_row
        ws_det.cell(r, 5).number_format = "#,##0.00"
        ws_det.cell(r, 7).number_format = INR_FMT
    _autofit(ws_det, [8, 22, 48, 36, 12, 8, 16])

    # Sheet 8: Levels & Structure Basis
    levels = payload.get("levels") or {}
    sd = payload.get("structuralDesign") or {}
    if levels or sd:
        ws_ls = wb.create_sheet("Levels & Structure")
        ws_ls.append(["Group", "Parameter", "Value"])
        for c in ws_ls[1]:
            c.fill = SLATE_FILL
            c.font = HEADER_FONT
        for k, v in levels.items():
            ws_ls.append(["Levels (m)", k, v])
        for k, v in sd.items():
            ws_ls.append(["Structure", k, str(v)])
        _autofit(ws_ls, [18, 28, 36])

    # Sheet 9: Structural Schedules
    sched = payload.get("structuralSchedules") or {}
    if sched and any(sched.get(k) for k in ("footings", "columns", "beams", "slabs")):
        ws_sc = wb.create_sheet("Structural Schedule")
        ws_sc.append(["Category", "Mark", "Size / Thickness", "Count / Length / Area", "Est. Concrete (m3)"])
        for c in ws_sc[1]:
            c.fill = SLATE_FILL
            c.font = HEADER_FONT
        for f in sched.get("footings") or []:
            ws_sc.append([f.get("type", "Footing"), f.get("mark", ""), f.get("size", ""), f"{f.get('count', 0)} nos", float(f.get("rccM3") or 0)])
        for c_row in sched.get("columns") or []:
            ws_sc.append(["Column", c_row.get("mark", ""), c_row.get("size", ""), f"{c_row.get('count', 0)} nos", float(c_row.get("rccM3") or 0)])
        for b in sched.get("beams") or []:
            ws_sc.append(["Beam", b.get("mark", ""), b.get("size", ""), f"{b.get('lengthM', 0)} m", float(b.get("rccM3") or 0)])
        for sl in sched.get("slabs") or []:
            ws_sc.append(["Slab", sl.get("mark", ""), f"{sl.get('thicknessMm', 0)} mm", f"{sl.get('areaM2', 0)} m2", float(sl.get("rccM3") or 0)])
        _autofit(ws_sc, [16, 18, 26, 22, 18])

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue(), f"{safe_filename(project_name)}.xlsx"


def generate_boq_studio_pdf(payload: dict[str, Any]) -> tuple[bytes, str]:
    """Build a landscape A4 paginated PDF BOQ report with full word-wrapping, totals & schedules."""
    project_name = str(payload.get("projectName") or "PlanOHub BOQ")
    items = payload.get("items") or []
    bom = payload.get("bom") or []
    include_bom = bool(payload.get("includeBom", True))
    abstract = payload.get("abstract") or []
    openings = payload.get("openings") or []
    levels = payload.get("levels") or {}
    sched = payload.get("structuralSchedules") or {}
    sub_total = float(payload.get("subTotal") or 0)
    gst_amount = float(payload.get("gstAmount") or 0)
    grand_total = float(payload.get("grandTotal") or 0)
    gst_lbl = _gst_label(payload)
    area_sft = float(payload.get("builtUpAreaSft") or 0)
    area_sqm = float(payload.get("builtUpAreaM2") or 0)

    page_w, page_h = 842, 595  # Landscape A4
    margin = 34
    content_w = page_w - 2 * margin
    bottom = page_h - 40
    doc = pymupdf.open()

    def new_page(subtitle: str) -> tuple[Any, float]:
        page = doc.new_page(width=page_w, height=page_h)
        page.draw_rect(pymupdf.Rect(0, 0, page_w, 42), fill=(0.118, 0.161, 0.231), color=None)
        x_hdr = margin
        for txt, col in [("Plan", (1, 1, 1)), ("O", (0.976, 0.451, 0.086)), (f"Hub.in — {project_name}", (1, 1, 1))]:
            page.insert_text((x_hdr, 21), txt, fontsize=12, fontname="hebo", color=col)
            x_hdr += pymupdf.get_text_length(txt, fontname="hebo", fontsize=12)
        page.insert_text((margin, 34), subtitle, fontsize=8, fontname="helv", color=(0.98, 0.65, 0.35))
        return page, 58.0

    # Page 1: KPIs + Final BOQ
    page, y = new_page("Final Bill of Quantities (Indicative Composite Estimate · Excl. BBS Actual Bar Bending)")
    kpis = [
        ("BUILT-UP AREA", f"{area_sft:,.2f} sft ({area_sqm:.2f} sqm)"),
        ("SUB TOTAL (EXCL. GST)", _fmt_inr(sub_total)),
        (gst_lbl.upper(), _fmt_inr(gst_amount)),
        ("GRAND TOTAL (INCL. GST)", _fmt_inr(grand_total)),
    ]
    box_w = (content_w - 24) / 4
    for i, (lbl, val) in enumerate(kpis):
        x0 = margin + i * (box_w + 8)
        fill = (1, 0.969, 0.929) if i == 3 else (0.973, 0.98, 0.988)
        border = (0.976, 0.451, 0.086) if i == 3 else (0.886, 0.91, 0.941)
        page.draw_rect(pymupdf.Rect(x0, y, x0 + box_w, y + 36), fill=fill, color=border, width=0.8)
        page.insert_text((x0 + 8, y + 13), lbl, fontsize=6.5, fontname="hebo", color=(0.39, 0.45, 0.55))
        page.insert_text((x0 + 8, y + 27), val, fontsize=9.2, fontname="hebo", color=(0.118, 0.161, 0.231))
    y += 48

    def draw_boq_header(p: Any, yy: float) -> float:
        p.draw_rect(pymupdf.Rect(margin, yy, page_w - margin, yy + 16), fill=(0.118, 0.161, 0.231), color=None)
        cols = [(margin + 4, "Sl"), (margin + 36, "Section"), (margin + 148, "Description"), (margin + 508, "Unit"), (margin + 548, "Qty"), (margin + 610, "Rate"), (margin + 686, "Amount")]
        for cx, txt in cols:
            p.insert_text((cx, yy + 11), txt, fontsize=7, fontname="hebo", color=(1, 1, 1))
        return yy + 19

    y = draw_boq_header(page, y)
    for row in items:
        sec_lines = _wrap_pt(str(row.get("section") or ""), 104, "helv", 6.8)
        desc_lines = _wrap_pt(str(row.get("description") or ""), 352, "helv", 6.8)
        max_lines = max(len(sec_lines), len(desc_lines))
        row_h = max(13.5, max_lines * 9.5 + 3.5)
        if y + row_h > bottom:
            page, y = new_page("Final Bill of Quantities (continued)")
            y = draw_boq_header(page, y)
        page.insert_text((margin + 4, y + 9), str(row.get("slNo") or ""), fontsize=6.8, fontname="helv", color=(0.28, 0.33, 0.41))
        for li, sline in enumerate(sec_lines):
            page.insert_text((margin + 36, y + 9 + li * 9.5), sline, fontsize=6.8, fontname="helv", color=(0.28, 0.33, 0.41))
        for li, dline in enumerate(desc_lines):
            page.insert_text((margin + 148, y + 9 + li * 9.5), dline, fontsize=6.8, fontname="helv", color=(0.12, 0.16, 0.23))
        page.insert_text((margin + 508, y + 9), str(row.get("unit") or ""), fontsize=6.8, fontname="helv", color=(0.28, 0.33, 0.41))
        page.insert_text((margin + 548, y + 9), f"{float(row.get('qty') or 0):,.2f}", fontsize=6.8, fontname="helv", color=(0.12, 0.16, 0.23))
        page.insert_text((margin + 610, y + 9), f"{float(row.get('rate') or 0):,.2f}", fontsize=6.8, fontname="helv", color=(0.12, 0.16, 0.23))
        page.insert_text((margin + 686, y + 9), _fmt_inr(row.get("amount")), fontsize=6.8, fontname="hebo", color=(0.12, 0.16, 0.23))
        y += row_h
        page.draw_line(pymupdf.Point(margin, y), pymupdf.Point(page_w - margin, y), color=(0.91, 0.93, 0.96), width=0.4)

    # Final BOQ totals footer rows
    if y + 54 > bottom:
        page, y = new_page("Final Bill of Quantities — Totals")
    for lbl, val, is_grand in [
        ("Sub Total (Excl. GST)", _fmt_inr(sub_total), False),
        (gst_lbl, _fmt_inr(gst_amount), False),
        ("Grand Total (Incl. GST)", _fmt_inr(grand_total), True),
    ]:
        bg = (0.118, 0.161, 0.231) if is_grand else (0.973, 0.98, 0.988)
        fg = (1, 1, 1) if is_grand else (0.12, 0.16, 0.23)
        amt_fg = (0.99, 0.73, 0.45) if is_grand else (0.12, 0.16, 0.23)
        page.draw_rect(pymupdf.Rect(margin, y + 1, page_w - margin, y + 17), fill=bg, color=(0.88, 0.91, 0.94), width=0.4)
        page.insert_text((margin + 470, y + 12), lbl, fontsize=7.5 if not is_grand else 8.2, fontname="hebo", color=fg)
        page.insert_text((margin + 686, y + 12), val, fontsize=7.5 if not is_grand else 8.2, fontname="hebo", color=amt_fg)
        y += 17

    # Floor-wise Abstract (+ optional BOM for Builder exports only)
    page, y = new_page("Floor-wise Abstract Summary" + (" & Bill of Materials" if (include_bom and bom) else ""))
    page.insert_text((margin, y + 8), "Floor-wise Abstract Summary", fontsize=10, fontname="hebo", color=(0.12, 0.16, 0.23))
    y += 16
    for a in abstract:
        if y + 15 > bottom:
            page, y = new_page("Floor-wise Abstract Summary (continued)")
        sec_ls = _wrap_pt(str(a.get("section") or ""), 200, "helv", 7.4)
        rh = max(13, len(sec_ls) * 9.5 + 3)
        for li, ln in enumerate(sec_ls):
            page.insert_text((margin + 4, y + 9 + li * 9.5), ln, fontsize=7.4, fontname="helv", color=(0.12, 0.16, 0.23))
        page.insert_text((margin + 218, y + 9), _fmt_inr(a.get("amount")), fontsize=7.4, fontname="hebo", color=(0.12, 0.16, 0.23))
        page.insert_text((margin + 322, y + 9), f"{float(a.get('sharePct') or 0):.1f}%", fontsize=7.4, fontname="helv", color=(0.39, 0.45, 0.55))
        y += rh
    page.draw_rect(pymupdf.Rect(margin, y + 2, margin + 370, y + 19), fill=(0.118, 0.161, 0.231), color=None)
    page.insert_text((margin + 6, y + 13), f"Grand Total (Incl. {gst_lbl})", fontsize=7.8, fontname="hebo", color=(1, 1, 1))
    page.insert_text((margin + 218, y + 13), _fmt_inr(grand_total), fontsize=7.8, fontname="hebo", color=(0.99, 0.73, 0.45))

    if include_bom and bom:
        ry = 58.0
        rx = 440.0
        page.insert_text((rx, ry + 8), "Consolidated Bill of Materials", fontsize=10, fontname="hebo", color=(0.12, 0.16, 0.23))
        ry += 16
        for m in bom:
            m_lines = _wrap_pt(f"{m.get('category', '')}: {m.get('material', '')}", 245, "helv", 7.0)
            rh = max(13, len(m_lines) * 9.2 + 3)
            if ry + rh > bottom:
                page, ry = new_page("Consolidated Bill of Materials (continued)")
                rx = margin
            for li, ln in enumerate(m_lines):
                page.insert_text((rx, ry + 9 + li * 9.2), ln, fontsize=7.0, fontname="helv", color=(0.12, 0.16, 0.23))
            page.insert_text((rx + 258, ry + 9), f"{float(m.get('qty') or 0):,.2f} {m.get('unit', '')}", fontsize=7.0, fontname="hebo", color=(0.12, 0.16, 0.23))
            ry += rh

    # Opening Schedule page
    if openings:
        page, y = new_page("Opening Schedule")
        page.draw_rect(pymupdf.Rect(margin, y, page_w - margin, y + 16), fill=(0.118, 0.161, 0.231), color=None)
        for cx, txt in [(margin + 4, "Opening"), (margin + 170, "Floor"), (margin + 300, "Type"), (margin + 390, "Width (m)"), (margin + 470, "Height (m)"), (margin + 550, "Sill (m)"), (margin + 625, "Lintel (m)"), (margin + 705, "Count")]:
            page.insert_text((cx, y + 11), txt, fontsize=7, fontname="hebo", color=(1, 1, 1))
        y += 19
        for op in openings:
            if y + 14 > bottom:
                page, y = new_page("Opening Schedule (continued)")
            page.insert_text((margin + 4, y + 9), str(op.get("label") or ""), fontsize=7.0, fontname="helv", color=(0.12, 0.16, 0.23))
            page.insert_text((margin + 170, y + 9), str(op.get("floorLabel") or ""), fontsize=7.0, fontname="helv", color=(0.28, 0.33, 0.41))
            page.insert_text((margin + 300, y + 9), str(op.get("type") or ""), fontsize=7.0, fontname="helv", color=(0.28, 0.33, 0.41))
            page.insert_text((margin + 390, y + 9), f"{float(op.get('widthM') or 0):.2f}", fontsize=7.0, fontname="helv", color=(0.12, 0.16, 0.23))
            page.insert_text((margin + 470, y + 9), f"{float(op.get('heightM') or 0):.2f}", fontsize=7.0, fontname="helv", color=(0.12, 0.16, 0.23))
            page.insert_text((margin + 550, y + 9), f"{float(op.get('sillM') or 0):.2f}", fontsize=7.0, fontname="helv", color=(0.12, 0.16, 0.23))
            page.insert_text((margin + 625, y + 9), f"{float(op.get('lintelM') or 0):.2f}", fontsize=7.0, fontname="helv", color=(0.12, 0.16, 0.23))
            page.insert_text((margin + 705, y + 9), str(int(op.get("count") or 0)), fontsize=7.0, fontname="hebo", color=(0.12, 0.16, 0.23))
            y += 14
            page.draw_line(pymupdf.Point(margin, y), pymupdf.Point(page_w - margin, y), color=(0.91, 0.93, 0.96), width=0.35)

    # Specs & Brands page (wrapped cleanly)
    specs_text = str(payload.get("materialSpecification") or "").strip()
    brand_text = str(payload.get("brandGuidance") or "").strip()
    if specs_text or brand_text:
        page, y = new_page("Approved Material Specifications & Brand Guidance")
        if specs_text:
            page.insert_text((margin, y + 8), "Material Specifications", fontsize=9.5, fontname="hebo", color=(0.12, 0.16, 0.23))
            y += 15
            for raw_line in specs_text.splitlines():
                for wln in _wrap_pt(raw_line, content_w, "helv", 7.4):
                    if y + 12 > bottom:
                        page, y = new_page("Material Specifications (continued)")
                    page.insert_text((margin, y + 8), wln, fontsize=7.4, fontname="helv", color=(0.12, 0.16, 0.23))
                    y += 11
            y += 8
        if brand_text:
            if y + 24 > bottom:
                page, y = new_page("Approved Brand Guidance")
            page.insert_text((margin, y + 8), "Approved Brands", fontsize=9.5, fontname="hebo", color=(0.12, 0.16, 0.23))
            y += 15
            for raw_line in brand_text.splitlines():
                for wln in _wrap_pt(raw_line, content_w, "helv", 7.4):
                    if y + 12 > bottom:
                        page, y = new_page("Brand Guidance (continued)")
                    page.insert_text((margin, y + 8), wln, fontsize=7.4, fontname="helv", color=(0.28, 0.33, 0.41))
                    y += 11

    # Levels & Structural Schedule page
    sd = payload.get("structuralDesign") or {}
    has_sched = sched and any(sched.get(k) for k in ("footings", "columns", "beams", "slabs"))
    if levels or has_sched:
        page, y = new_page("Levels & Preliminary Structural Schedule")
        if levels:
            page.insert_text((margin, y + 8), "Project Levels (m)", fontsize=9.5, fontname="hebo", color=(0.12, 0.16, 0.23))
            y += 16
            pairs = list(levels.items())
            for i in range(0, len(pairs), 3):
                if y + 14 > bottom:
                    page, y = new_page("Project Levels (continued)")
                for j, (k, v) in enumerate(pairs[i:i + 3]):
                    page.insert_text((margin + j * 255, y + 8), f"{k}: {v}", fontsize=7.0, fontname="helv", color=(0.28, 0.33, 0.41))
                y += 13
            y += 8
        if has_sched:
            page.insert_text((margin, y + 8), "Structural Member Schedule (Excl. BBS Bar Bending)", fontsize=9.5, fontname="hebo", color=(0.12, 0.16, 0.23))
            y += 16
            page.draw_rect(pymupdf.Rect(margin, y, page_w - margin, y + 15), fill=(0.118, 0.161, 0.231), color=None)
            for cx, txt in [(margin + 4, "Category"), (margin + 120, "Mark"), (margin + 270, "Size / Thickness"), (margin + 480, "Count / Len / Area"), (margin + 650, "Est. RCC (m3)")]:
                page.insert_text((cx, y + 10.5), txt, fontsize=7, fontname="hebo", color=(1, 1, 1))
            y += 18
            sched_rows = []
            for f in sched.get("footings") or []:
                sched_rows.append((f.get("type", "Footing"), f.get("mark", ""), f.get("size", ""), f"{f.get('count', 0)} nos", float(f.get("rccM3") or 0)))
            for c_row in sched.get("columns") or []:
                sched_rows.append(("Column", c_row.get("mark", ""), c_row.get("size", ""), f"{c_row.get('count', 0)} nos", float(c_row.get("rccM3") or 0)))
            for b in sched.get("beams") or []:
                sched_rows.append(("Beam", b.get("mark", ""), b.get("size", ""), f"{b.get('lengthM', 0)} m", float(b.get("rccM3") or 0)))
            for sl in sched.get("slabs") or []:
                sched_rows.append(("Slab", sl.get("mark", ""), f"{sl.get('thicknessMm', 0)} mm", f"{sl.get('areaM2', 0)} m2", float(sl.get("rccM3") or 0)))
            for cat, mark, size, qty_txt, rcc in sched_rows:
                if y + 14 > bottom:
                    page, y = new_page("Structural Member Schedule (continued)")
                page.insert_text((margin + 4, y + 9), str(cat), fontsize=6.9, fontname="hebo", color=(0.12, 0.16, 0.23))
                page.insert_text((margin + 120, y + 9), str(mark), fontsize=6.9, fontname="helv", color=(0.28, 0.33, 0.41))
                page.insert_text((margin + 270, y + 9), str(size), fontsize=6.9, fontname="helv", color=(0.12, 0.16, 0.23))
                page.insert_text((margin + 480, y + 9), str(qty_txt), fontsize=6.9, fontname="helv", color=(0.12, 0.16, 0.23))
                page.insert_text((margin + 650, y + 9), f"{rcc:.2f}", fontsize=6.9, fontname="hebo", color=(0.12, 0.16, 0.23))
                y += 13

    # Detailed Formula Trace page (wrapped cleanly)
    if sd or items:
        page, y = new_page("Structural Summary & Detailed Formula Trace")
        if sd:
            summary_line = (
                f"Usage: {sd.get('liveLoadKnM2', 2)} kN/m2 | Foundation: {sd.get('foundationType', 'Isolated Footing')} "
                f"({sd.get('foundationSummary', '')}) | Concrete: {sd.get('concreteGrade', 'M20')} | "
                f"Steel: {sd.get('steelGrade', 'Fe500D')} ({sd.get('steelKgPerM3', '')} kg/m3)"
            )
            for wln in _wrap_pt(summary_line, content_w, "hebo", 7.2):
                page.insert_text((margin, y + 8), wln, fontsize=7.2, fontname="hebo", color=(0.12, 0.16, 0.23))
                y += 11
            y += 6
        for row in items:
            d_ls = _wrap_pt(str(row.get("description") or ""), 330, "helv", 6.5)
            t_ls = _wrap_pt(str(row.get("formulaTrace") or "-"), 270, "helv", 6.5)
            rh = max(12.5, max(len(d_ls), len(t_ls)) * 8.8 + 3)
            if y + rh > bottom:
                page, y = new_page("Detailed Formula Trace (continued)")
            page.insert_text((margin + 4, y + 8), str(row.get("slNo") or ""), fontsize=6.5, fontname="hebo", color=(0.28, 0.33, 0.41))
            for li, ln in enumerate(d_ls):
                page.insert_text((margin + 36, y + 8 + li * 8.8), ln, fontsize=6.5, fontname="helv", color=(0.12, 0.16, 0.23))
            for li, ln in enumerate(t_ls):
                page.insert_text((margin + 378, y + 8 + li * 8.8), ln, fontsize=6.5, fontname="helv", color=(0.01, 0.42, 0.72))
            page.insert_text((margin + 668, y + 8), f"{float(row.get('qty') or 0):,.2f} {row.get('unit', '')}", fontsize=6.5, fontname="hebo", color=(0.12, 0.16, 0.23))
            y += rh

    total_pages = len(doc)
    for idx, p in enumerate(doc, start=1):
        p.insert_text((page_w - margin - 68, page_h - 14), f"Page {idx} of {total_pages}", fontsize=7, fontname="helv", color=(0.45, 0.5, 0.58))

    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes, f"{safe_filename(project_name)}.pdf"
