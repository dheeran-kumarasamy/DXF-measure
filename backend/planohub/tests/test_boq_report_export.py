"""Unit tests for BOQ Studio Excel (openpyxl) and PDF (pymupdf) exports."""
from __future__ import annotations

import io

import openpyxl
import pymupdf

from planohub.modules.boq.export_report import (
    generate_boq_studio_excel,
    generate_boq_studio_pdf,
)


SAMPLE_PAYLOAD = {
    "projectName": "Test Residence",
    "unitSystem": "metric",
    "builtUpAreaM2": 120.5,
    "builtUpAreaSft": 1297.05,
    "floorCount": 2,
    "subTotal": 1500000.0,
    "gstRate": 0.18,
    "gstAmount": 270000.0,
    "grandTotal": 1770000.0,
    "items": [
        {
            "slNo": "1a",
            "section": "Ground Floor Civil Works",
            "floorLabel": "Ground Floor",
            "heading": "Earthwork",
            "description": "Earthwork excavation up to 1.52 m depth",
            "unit": "cum",
            "qty": 45.0,
            "rate": 320.0,
            "amount": 14400.0,
        },
        {
            "slNo": "3",
            "section": "Ground Floor Civil Works",
            "floorLabel": "Ground Floor",
            "heading": "RCC M20",
            "description": "RCC M20 columns, beams & slab",
            "unit": "cum",
            "qty": 22.5,
            "rate": 6900.0,
            "amount": 155250.0,
        },
    ],
    "bom": [
        {"category": "Cement", "material": "OPC / PPC Cement", "brand": "UltraTech", "qty": 210, "unit": "Bags"},
        {"category": "Steel", "material": "Fe500D TMT (Estimated)", "brand": "Tata Tiscon", "qty": 2137.5, "unit": "kg"},
    ],
    "abstract": [
        {"section": "Ground Floor Civil Works", "amount": 1500000.0, "sharePct": 100.0},
    ],
    "openings": [
        {"label": "Main Door", "floorLabel": "Ground Floor", "type": "door", "widthM": 1.07, "heightM": 2.13, "sillM": 0, "lintelM": 2.13, "count": 1},
    ],
    "materialSpecification": "Wall Masonry: Flyash Brick in CM 1:6\nDoors: Teak Wood frame",
    "brandGuidance": "Cement: UltraTech\nSteel: Tata Tiscon",
    "levels": {"clearHeightM": 3.05, "plinthHeightM": 0.76, "excavationDepthM": 1.52},
    "structuralDesign": {
        "autoEnabled": True,
        "foundationType": "Pile Foundation",
        "foundationSummary": "2x O400mm piles (9.0m)",
        "concreteGrade": "M25",
        "steelGrade": "Fe500D",
        "steelKgPerM3": 115,
        "liveLoadKnM2": 2.0,
    },
    "structuralSchedules": {
        "footings": [{"type": "Pile + Cap", "mark": "P-1", "size": "2x O400mm", "count": 12, "rccM3": 18.4}],
        "columns": [{"mark": "C1-Ground Floor", "size": "230x350 mm", "count": 6, "rccM3": 1.47}],
        "beams": [{"mark": "B1-Ground Floor", "size": "230x380 mm", "lengthM": 28.0, "rccM3": 2.45}],
        "slabs": [{"mark": "S1-Ground Floor", "thicknessMm": 125, "areaM2": 60.0, "rccM3": 7.5}],
    },
    "isCodes": [{"cat": "C. RCC Superstructure", "code": "IS 456:2000", "title": "Plain and Reinforced Concrete"}],
    "calculationBasis": [{"topic": "Canonical Unit Storage", "rule": "All values stored in Metric."}],
}


def test_generate_boq_studio_excel():
    data, filename = generate_boq_studio_excel(SAMPLE_PAYLOAD)
    assert filename == "Test_Residence.xlsx"
    assert len(data) > 1000
    wb = openpyxl.load_workbook(io.BytesIO(data))
    assert set([
        "Summary", "Final BOQ", "Bill of Materials", "Floor-wise Abstract",
        "Specs & Brands", "Opening Schedule", "Detailed Estimate",
        "Levels & Structure", "Structural Schedule",
    ]).issubset(set(wb.sheetnames))
    assert "IS Codes & Basis" not in wb.sheetnames

    # Architect export hides BOM sheet when includeBom=False
    arch_data, _ = generate_boq_studio_excel({**SAMPLE_PAYLOAD, "includeBom": False, "gstRate": 0.12})
    arch_wb = openpyxl.load_workbook(io.BytesIO(arch_data))
    assert "Bill of Materials" not in arch_wb.sheetnames
    assert arch_wb["Summary"]["A8"].value == "GST (12%)"


def test_generate_boq_studio_pdf():
    long_desc = "Very long BOQ item specification " * 5 + "TAIL_END_MARKER"
    payload = {
        **SAMPLE_PAYLOAD,
        "gstRate": 0.12,
        "items": [
            {**SAMPLE_PAYLOAD["items"][0], "description": long_desc, "formulaTrace": "L x B x H formula " * 4 + "TRACE_END"},
            SAMPLE_PAYLOAD["items"][1],
        ],
    }
    data, filename = generate_boq_studio_pdf(payload)
    assert filename == "Test_Residence.pdf"
    assert data.startswith(b"%PDF")
    doc = pymupdf.open(stream=data, filetype="pdf")
    assert len(doc) >= 4
    full_text = "\n".join(p.get_text() for p in doc)
    assert "Test Residence" in full_text
    assert "Grand Total" in full_text
    assert "GST (12%)" in full_text
    assert "Opening Schedule" in full_text
    assert "Project Levels" in full_text
    assert "Structural Member Schedule" in full_text
    assert "TAIL_END_MARKER" in full_text
    assert "TRACE_END" in full_text
    assert "IS Codes & Calculation Basis" not in full_text
    doc.close()
