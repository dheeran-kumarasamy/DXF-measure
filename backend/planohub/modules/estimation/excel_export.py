"""Multi-sheet formatted Excel workbook export for TN PWD BOQ projects."""
from __future__ import annotations

import io
import re
from typing import Any

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

from planohub.core.db import query_all, query_one
from planohub.core.exceptions import PlatformError
from planohub.core.json_utils import serialize_row, serialize_rows
from planohub.services.rate_engine import compute_rate
from planohub.services.rate_engine.schemas import ComputeRateInput

HEADER_FILL = PatternFill(start_color="0F766E", end_color="0F766E", fill_type="solid")
HEADER_FONT = Font(bold=True, color="FFFFFF", size=11)
TOTAL_FILL = PatternFill(start_color="CCFBF1", end_color="CCFBF1", fill_type="solid")
SECTION_FILL = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
CURRENCY_FMT = "₹#,##0.00"


def _style_header(ws: Any) -> None:
    ws.row_dimensions[1].height = 28
    for cell in ws[1]:
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(vertical="center", horizontal="center")


async def export_project_excel_bytes(project_id: str, user_id: str) -> tuple[bytes, str]:
    project = serialize_row(
        await query_one(
            "SELECT * FROM boq_projects WHERE id = %s AND user_id = %s",
            (project_id, user_id),
        )
    )
    if not project:
        raise PlatformError(404, "Project not found")

    sections = serialize_rows(
        await query_all(
            "SELECT * FROM boq_sections WHERE project_id = %s ORDER BY sort_order",
            (project_id,),
        )
    )
    items = serialize_rows(
        await query_all(
            """
            SELECT bi.*, rt.code AS template_code, rt.name AS template_name
            FROM boq_items bi
            LEFT JOIN rate_templates rt ON bi.template_id = rt.id
            WHERE bi.project_id = %s
            ORDER BY bi.sort_order
            """,
            (project_id,),
        )
    )

    computations: dict[str, dict[str, Any]] = {}
    for item in items:
        if not item.get("template_id"):
            continue
        try:
            comp = await compute_rate(
                ComputeRateInput(
                    template_id=item["template_id"],
                    location_zone_id=project.get("location_zone_id"),
                    conveyance_distance_km=project.get("default_conveyance_distance_km"),
                    terrain=project.get("terrain") or "plains",
                    floor_level=item.get("floor_level"),
                    height_above_gl=item.get("height_above_gl"),
                    depth_below_gl=item.get("depth_below_gl"),
                    override_overhead=project.get("global_overhead_percent"),
                    override_profit=project.get("global_profit_percent"),
                    override_gst=project.get("global_gst_percent"),
                )
            )
            computations[item["id"]] = comp
        except Exception:
            pass

    wb = openpyxl.Workbook()

    # ── Sheet 1: BOQ Summary ─────────────────────
    ws1 = wb.active
    ws1.title = "BOQ Summary"
    ws1.append(["S.No", "Item No", "Description", "Template", "Qty", "Unit", "Rate (₹)", "Amount (₹)"])
    for col, w in zip("ABCDEFGH", [8, 10, 45, 14, 10, 10, 14, 16]):
        ws1.column_dimensions[col].width = w
    _style_header(ws1)

    sno = 1
    grand_total = 0.0
    for sec in sections:
        ws1.append([sec["name"], None, None, None, None, None, None, None])
        r_idx = ws1.max_row
        ws1.merge_cells(start_row=r_idx, start_column=1, end_row=r_idx, end_column=8)
        for col_i in range(1, 9):
            c = ws1.cell(row=r_idx, column=col_i)
            c.font = Font(bold=True, size=12)
            c.fill = SECTION_FILL

        sec_items = [i for i in items if i["section_id"] == sec["id"]]
        sec_total = 0.0
        for item in sec_items:
            rate = float(
                item["rate_override"]
                if item.get("rate_override") is not None
                else (item.get("computed_rate") or 0)
            )
            qty = float(item["quantity"])
            amt = rate * qty
            sec_total += amt
            ws1.append(
                [
                    sno,
                    item.get("item_number") or "",
                    item["description"],
                    item.get("template_code") or "",
                    qty,
                    item["unit"],
                    rate,
                    amt,
                ]
            )
            sno += 1
            ws1.cell(row=ws1.max_row, column=7).number_format = CURRENCY_FMT
            ws1.cell(row=ws1.max_row, column=8).number_format = CURRENCY_FMT

        ws1.append([None, None, f"Total – {sec['name']}", None, None, None, None, sec_total])
        for col_i in range(1, 9):
            c = ws1.cell(row=ws1.max_row, column=col_i)
            c.font = Font(bold=True)
            c.fill = TOTAL_FILL
        ws1.cell(row=ws1.max_row, column=8).number_format = CURRENCY_FMT
        grand_total += sec_total

    ws1.append([None, None, "GRAND TOTAL", None, None, None, None, grand_total])
    for col_i in range(1, 9):
        c = ws1.cell(row=ws1.max_row, column=col_i)
        c.font = Font(bold=True, size=13, color="FFFFFF")
        c.fill = HEADER_FILL
    ws1.cell(row=ws1.max_row, column=8).number_format = CURRENCY_FMT

    # ── Sheet 2: Rate Analysis ───────────────────
    ws2 = wb.create_sheet("Rate Analysis")
    ws2.append(["Item", "Resource Code", "Resource Name", "Type", "Coefficient", "Basic Rate", "Eff. Rate", "Amount (₹)"])
    for col, w in zip("ABCDEFGH", [14, 14, 40, 12, 12, 14, 14, 14]):
        ws2.column_dimensions[col].width = w
    _style_header(ws2)

    for item in items:
        comp = computations.get(item["id"])
        if not comp:
            continue
        ws2.append([f"{item.get('item_number') or ''}: {item['description']}", None, None, None, None, None, None, None])
        ws2.merge_cells(start_row=ws2.max_row, start_column=1, end_row=ws2.max_row, end_column=8)
        ws2.cell(row=ws2.max_row, column=1).font = Font(bold=True)

        for line in comp["breakdown"]:
            ws2.append(
                [
                    "",
                    line["resource_code"],
                    line["resource_name"],
                    line["resource_type"],
                    line["coefficient"],
                    line["basic_rate"],
                    line["effective_rate"],
                    line["amount"],
                ]
            )
            for col_i in (6, 7, 8):
                ws2.cell(row=ws2.max_row, column=col_i).number_format = CURRENCY_FMT

        for label, val in [
            ("Material Total", comp["material_total"]),
            ("Labour Total", comp["labour_total"]),
            ("Direct Cost", comp["direct_cost"]),
            (f"Overhead ({comp['overhead_percent']}%)", comp["overhead_amount"]),
            (f"Profit ({comp['profit_percent']}%)", comp["profit_amount"]),
            (f"GST ({comp['gst_percent']}%)", comp["gst_amount"]),
            (f"FINAL RATE per {comp['unit']}", comp["final_rate"]),
        ]:
            ws2.append([None, None, None, None, None, None, label, val])
            ws2.cell(row=ws2.max_row, column=8).number_format = CURRENCY_FMT
            if label.startswith("FINAL"):
                for col_i in range(1, 9):
                    c = ws2.cell(row=ws2.max_row, column=col_i)
                    c.font = Font(bold=True)
                    c.fill = TOTAL_FILL
        ws2.append([])

    # ── Sheet 3: Cost Summary ────────────────────
    ws3 = wb.create_sheet("Cost Summary")
    ws3.append(["Category", "Amount (₹)", "% of Total"])
    for col, w in zip("ABC", [30, 20, 15]):
        ws3.column_dimensions[col].width = w
    _style_header(ws3)

    t_mat = sum(c["material_total"] for c in computations.values())
    t_lab = sum(c["labour_total"] for c in computations.values())
    t_eqp = sum(c["equipment_total"] for c in computations.values())
    t_cnv = sum(c["conveyance_total"] for c in computations.values())
    t_ovh = sum(c["overhead_amount"] for c in computations.values())
    t_prf = sum(c["profit_amount"] for c in computations.values())
    t_gst = sum(c["gst_amount"] for c in computations.values())
    tot_all = t_mat + t_lab + t_eqp + t_cnv + t_ovh + t_prf + t_gst

    for cat, amt in [
        ("Material Cost", t_mat),
        ("Labour Cost", t_lab),
        ("Equipment Cost", t_eqp),
        ("Conveyance Cost", t_cnv),
        ("Overhead", t_ovh),
        ("Profit", t_prf),
        ("GST", t_gst),
    ]:
        pct = f"{(amt / tot_all) * 100:.1f}%" if tot_all > 0 else "0%"
        ws3.append([cat, amt, pct])
        ws3.cell(row=ws3.max_row, column=2).number_format = CURRENCY_FMT

    ws3.append(["TOTAL", tot_all, "100%"])
    for col_i in range(1, 4):
        c = ws3.cell(row=ws3.max_row, column=col_i)
        c.font = Font(bold=True)
        c.fill = TOTAL_FILL
    ws3.cell(row=ws3.max_row, column=2).number_format = CURRENCY_FMT

    # ── Sheet 4: Resource Summary ────────────────
    ws4 = wb.create_sheet("Resource Summary")
    ws4.append(["Resource Code", "Resource Name", "Type", "Unit", "Total Qty Used", "Basic Rate (₹)", "Total Cost (₹)"])
    for col, w in zip("ABCDEFG", [14, 40, 12, 10, 14, 14, 16]):
        ws4.column_dimensions[col].width = w
    _style_header(ws4)

    usage: dict[str, dict[str, Any]] = {}
    items_by_id = {i["id"]: i for i in items}
    for item_id, comp in computations.items():
        it = items_by_id.get(item_id)
        item_qty = float(it["quantity"]) if it else 1.0
        for line in comp["breakdown"]:
            code = line["resource_code"]
            if code in usage:
                usage[code]["qty"] += line["coefficient"] * item_qty
                usage[code]["cost"] += line["amount"] * item_qty
            else:
                usage[code] = {
                    "code": code,
                    "name": line["resource_name"],
                    "type": line["resource_type"],
                    "unit": line["unit"],
                    "qty": line["coefficient"] * item_qty,
                    "rate": line["basic_rate"],
                    "cost": line["amount"] * item_qty,
                }
    for r in sorted(usage.values(), key=lambda x: x["code"]):
        ws4.append([r["code"], r["name"], r["type"], r["unit"], round(r["qty"], 2), r["rate"], round(r["cost"], 2)])
        ws4.cell(row=ws4.max_row, column=6).number_format = CURRENCY_FMT
        ws4.cell(row=ws4.max_row, column=7).number_format = CURRENCY_FMT

    # ── Sheet 5: Abstract of Estimate ────────────
    ws5 = wb.create_sheet("Abstract of Estimate")
    ws5.append([f"Abstract of Estimate – {project['name']}"])
    ws5.append([f"Client: {project.get('client_name') or 'N/A'} | Location: {project.get('project_location') or 'N/A'}"])
    ws5.append(["Based on TN PWD Schedule of Rates 2025-2026"])
    ws5.append([])
    ws5.append(["S.No", "Head of Account", "Amount (₹)"])
    ws5.cell(row=1, column=1).font = Font(bold=True, size=14)
    ws5.cell(row=3, column=1).font = Font(italic=True, size=10, color="6B7280")
    for col, w in zip("ABC", [8, 45, 20]):
        ws5.column_dimensions[col].width = w
    for c in ws5[5]:
        c.fill = HEADER_FILL
        c.font = HEADER_FONT
        c.alignment = Alignment(vertical="center", horizontal="center")

    for idx, sec in enumerate(sections, start=1):
        sec_items = [i for i in items if i["section_id"] == sec["id"]]
        sec_total = sum(
            float(i["rate_override"] if i.get("rate_override") is not None else (i.get("computed_rate") or 0))
            * float(i["quantity"])
            for i in sec_items
        )
        ws5.append([idx, sec["name"], sec_total])
        ws5.cell(row=ws5.max_row, column=3).number_format = CURRENCY_FMT

    ws5.append([None, "TOTAL ESTIMATED COST", grand_total])
    for col_i in range(1, 4):
        c = ws5.cell(row=ws5.max_row, column=col_i)
        c.font = Font(bold=True, size=13, color="FFFFFF")
        c.fill = HEADER_FILL
    ws5.cell(row=ws5.max_row, column=3).number_format = CURRENCY_FMT

    buf = io.BytesIO()
    wb.save(buf)
    sanitized = re.sub(r"[^a-zA-Z0-9_-]", "_", project["name"])[:50]
    return buf.getvalue(), f"BOQ_{sanitized}.xlsx"
