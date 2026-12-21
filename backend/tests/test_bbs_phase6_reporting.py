"""Independent Phase 6 tests for multi-sheet Excel and PDF BBS export reports."""
from __future__ import annotations

import io
import math
import os
import sys
from pathlib import Path

import openpyxl
import pymupdf
from fastapi.testclient import TestClient

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import main
from bbs.engineering import calculate_bbs, is_2502_456_preset
from bbs.models import (
    ClassificationReport,
    RebarAssociation,
    ReinforcementCandidate,
    ReinforcementExtractionReport,
    StructuralElement,
)
from bbs.reporting import generate_bbs_excel, generate_bbs_pdf


def _sample_schedule(*, is_preliminary: bool = False):
    el = StructuralElement(
        id="el:b1", mark="B1", element_type="beam", floor_level="GF",
        floor_status="confirmed", classification_method="explicit_label",
        classification_reason="test", instance_count=2, status="confirmed",
    )
    cands = [
        ReinforcementCandidate(
            id="c1", representation="manual", adapter_name="t",
            bar_mark="BM-01", diameter_mm=16.0, quantity=4, shape_hint="straight",
            dimensions_mm={"total_length_mm": 4000.0}, status="confirmed",
        ),
        ReinforcementCandidate(
            id="c2", representation="manual", adapter_name="t",
            bar_mark="BM-02", diameter_mm=8.0, quantity=20, role="stirrup",
            shape_hint="rectangular_stirrup", dimensions_mm={"width_mm": 220.0, "depth_mm": 370.0},
            status="confirmed",
        ),
        ReinforcementCandidate(
            id="c3", representation="manual", adapter_name="t",
            bar_mark="BM-03", diameter_mm=12.0, quantity=2, shape_hint="l_bar",
            segments_mm=[400.0, 2000.0], segment_angles_deg=[90.0], status="confirmed",
        ),
        ReinforcementCandidate(
            id="c4", representation="manual", adapter_name="t",
            bar_mark="BM-04", diameter_mm=10.0, quantity=None, shape_hint="straight",
            dimensions_mm={"total_length_mm": 1000.0}, status="missing",
        ),
    ]
    assocs = [
        RebarAssociation(candidate_id=c.id, element_id="el:b1", element_type="beam", method="manual", confidence=1.0, status="confirmed", reason="t")
        for c in cands
    ]
    return calculate_bbs(
        project_id="proj-123",
        project_name="Phase 6 Tower",
        file_name="tower_p6.dxf",
        extraction=ReinforcementExtractionReport(schema_version="t", candidates=cands),
        classification=ClassificationReport(schema_version="t", elements=[el], associations=assocs),
        rules=is_2502_456_preset(),
        is_preliminary=is_preliminary,
    )


def test_excel_export_contains_all_sheets_full_precision_and_prelim_banner():
    sched = _sample_schedule(is_preliminary=True)
    xlsx_bytes = generate_bbs_excel(sched)
    wb = openpyxl.load_workbook(io.BytesIO(xlsx_bytes), data_only=True)

    assert set(wb.sheetnames) == {
        "Summary",
        "Diameter Summary",
        "Floor-wise BBS",
        "Element-wise BBS",
        "Bar-Mark Schedule",
        "Procurement Summary",
        "Rules & Assumptions",
        "Skipped Items",
    }

    ws_sum = wb["Summary"]
    assert "PRELIMINARY" in str(ws_sum.cell(row=2, column=1).value)

    # Full-precision total weight stored inside Summary sheet cell matches engine output
    vals = {ws_sum.cell(row=r, column=1).value: ws_sum.cell(row=r, column=2).value for r in range(1, ws_sum.max_row + 1)}
    assert math.isclose(
        float(vals["Total Installed Weight (kg)"]),
        sched.complete_building_bbs.total_weight_kg,
        abs_tol=1e-9,
    )

    ws_dia = wb["Diameter Summary"]
    # Last row is TOTAL
    total_wt_cell = ws_dia.cell(row=ws_dia.max_row, column=6).value
    assert math.isclose(float(total_wt_cell), sched.complete_building_bbs.total_weight_kg, abs_tol=1e-9)

    ws_bm = wb["Bar-Mark Schedule"]
    headers = [ws_bm.cell(row=3, column=c).value for c in range(1, ws_bm.max_column + 1)]
    for expected in ("Bar Mark", "Floor", "Element Type", "Element ID", "Dia (mm)", "Shape", "Total Qty", "Cut Len (m)", "Total Wt (kg)", "Status"):
        assert expected in headers


def test_pdf_export_valid_multipage_with_sketches_and_preliminary_banner():
    sched = _sample_schedule(is_preliminary=True)
    pdf_bytes = generate_bbs_pdf(sched)
    assert pdf_bytes.startswith(b"%PDF-")

    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    assert len(doc) >= 3
    full_text = "\n".join(page.get_text() for page in doc)
    doc.close()

    assert "Phase 6 Tower" in full_text
    assert "PRELIMINARY" in full_text
    assert "IS 2502:1961" in full_text
    assert "BM-01" in full_text
    assert "BM-02" in full_text
    assert "Diameter-wise Steel Summary" in full_text
    assert "Procurement Summary" in full_text


def test_export_excel_and_pdf_api_endpoints(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("BBS_STORAGE_DIR", str(tmp_path / "bbs_p6"))
    client = TestClient(main.app)

    ents = "\n".join([
        "0\nTEXT\n5\nFL\n8\nSTR\n10\n0\n20\n1000\n40\n100\n1\nGROUND FLOOR PLAN",
        "0\nLWPOLYLINE\n5\nB1\n8\nSTR\n90\n4\n70\n1\n10\n0\n20\n0\n10\n4000\n20\n0\n10\n4000\n20\n300\n10\n0\n20\n300",
        "0\nTEXT\n5\nBL\n8\nSTR\n10\n200\n20\n400\n40\n100\n1\nBEAM B1 300x450",
        "0\nTEXT\n5\nR1\n8\nSTR\n10\n300\n20\n150\n40\n100\n1\nB1 4-T16 L=4000mm",
    ])
    raw = (
        f"0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1027\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n"
        f"0\nSECTION\n2\nENTITIES\n{ents}\n0\nENDSEC\n0\nEOF\n"
    ).encode("utf-8")

    pid = client.post(
        "/bbs/analyze",
        files={"file": ("p6_beam.dxf", raw, "application/dxf")},
        data={"project_name": "P6 API Beam"},
    ).json()["project"]["id"]

    # Before calculate -> 404
    assert client.get(f"/bbs/projects/{pid}/export/excel").status_code == 404
    assert client.get(f"/bbs/projects/{pid}/export/pdf").status_code == 404

    r_calc = client.post(
        f"/bbs/projects/{pid}/calculate",
        json={"allow_preliminary": True, "use_is_code_preset": True},
    )
    assert r_calc.status_code == 200

    r_xl = client.get(f"/bbs/projects/{pid}/export/excel")
    assert r_xl.status_code == 200
    assert "spreadsheetml.sheet" in r_xl.headers["content-type"]
    assert "P6_API_Beam.bbs.xlsx" in r_xl.headers["content-disposition"]
    assert openpyxl.load_workbook(io.BytesIO(r_xl.content)).sheetnames

    r_pdf = client.get(f"/bbs/projects/{pid}/export/pdf")
    assert r_pdf.status_code == 200
    assert r_pdf.headers["content-type"] == "application/pdf"
    assert "P6_API_Beam.bbs.pdf" in r_pdf.headers["content-disposition"]
    assert r_pdf.content.startswith(b"%PDF-")
