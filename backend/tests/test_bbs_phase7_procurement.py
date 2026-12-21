"""Independent Phase 7 tests for optional 1D stock-length cutting optimisation."""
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
from bbs.procurement import optimize_stock_lengths


def _build_schedule(specs: list[tuple[str, float, int, float]]):
    el = StructuralElement(
        id="el:b1", mark="B1", element_type="beam", floor_level="GF",
        floor_status="confirmed", classification_method="explicit_label",
        classification_reason="test", instance_count=1, status="confirmed",
    )
    cands = []
    assocs = []
    for idx, (mark, dia, qty, length_mm) in enumerate(specs):
        cid = f"c:{idx}"
        cands.append(
            ReinforcementCandidate(
                id=cid, representation="manual", adapter_name="t",
                bar_mark=mark, diameter_mm=dia, quantity=qty, shape_hint="straight",
                dimensions_mm={"total_length_mm": length_mm}, status="confirmed",
            )
        )
        assocs.append(
            RebarAssociation(
                candidate_id=cid, element_id="el:b1", element_type="beam",
                method="manual", confidence=1.0, status="confirmed", reason="t",
            )
        )
    return calculate_bbs(
        project_id="opt-proj",
        project_name="Opt Test",
        file_name="opt.dxf",
        extraction=ReinforcementExtractionReport(schema_version="t", candidates=cands),
        classification=ClassificationReport(schema_version="t", elements=[el], associations=assocs),
        rules=is_2502_456_preset(),
    )


def test_exact_cutting_stock_zero_waste_and_partial_waste():
    # Ø16: 4×5.0m + 4×4.0m + 4×3.0m => packs cleanly into 4 bars of 12.0m (0% wastage!)
    # Ø12: 3×5.0m => packs [5,5] (2m left) + [5] (7m left) => 2 bars = 24m, 9m leftover (37.5% wastage!)
    sched = _build_schedule([
        ("M16-A", 16.0, 4, 5000.0),
        ("M16-B", 16.0, 4, 4000.0),
        ("M16-C", 16.0, 4, 3000.0),
        ("M12-A", 12.0, 3, 5000.0),
    ])
    orig_installed_wt = sched.complete_building_bbs.total_weight_kg

    opt = optimize_stock_lengths(sched, stock_length_m=12.0, kerf_mm=0.0)
    by_dia = {d.diameter_mm: d for d in opt.by_diameter}

    d16 = by_dia[16.0]
    assert d16.stock_bars_required == 4
    assert math.isclose(d16.total_installed_length_m, 48.0, abs_tol=1e-9)
    assert math.isclose(d16.total_purchased_length_m, 48.0, abs_tol=1e-9)
    assert math.isclose(d16.total_leftover_length_m, 0.0, abs_tol=1e-9)
    assert math.isclose(d16.theoretical_wastage_pct, 0.0, abs_tol=1e-9)
    assert len(d16.patterns) == 1
    assert d16.patterns[0].repeat_count == 4

    d12 = by_dia[12.0]
    assert d12.stock_bars_required == 2
    assert math.isclose(d12.total_installed_length_m, 15.0, abs_tol=1e-9)
    assert math.isclose(d12.total_purchased_length_m, 24.0, abs_tol=1e-9)
    assert math.isclose(d12.total_leftover_length_m, 9.0, abs_tol=1e-9)
    assert math.isclose(d12.theoretical_wastage_pct, 37.5, abs_tol=1e-9)
    assert math.isclose(d12.total_wastage_weight_kg, (12.0**2 / 162.0) * 9.0, abs_tol=1e-9)

    # Installed weight in schedule must remain strictly untouched!
    assert math.isclose(sched.complete_building_bbs.total_weight_kg, orig_installed_wt, abs_tol=1e-12)
    assert math.isclose(opt.total_installed_weight_kg, orig_installed_wt, abs_tol=1e-9)
    assert opt.total_purchased_weight_kg > opt.total_installed_weight_kg


def test_custom_stock_length_kerf_and_oversized_bar_handling():
    # With 9.0 m stock and 10 mm kerf:
    # 2×4.5m cannot fit into one 9.0m bar because 4.5 + 0.01 + 4.5 = 9.01 > 9.0!
    # Also include 14.0m bar which exceeds 12m/9m -> must be reported in oversized_bars!
    sched = _build_schedule([
        ("K1", 16.0, 2, 4500.0),
        ("OV1", 20.0, 1, 14000.0),
    ])
    opt = optimize_stock_lengths(sched, stock_length_m=9.0, kerf_mm=10.0)
    assert opt.by_diameter[0].stock_bars_required == 2
    assert len(opt.oversized_bars) == 1
    assert opt.oversized_bars[0].bar_mark == "OV1"
    assert any("exceed configured stock length" in w for w in opt.warnings)


def test_phase7_api_and_exports_include_separate_optimization_sheet(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("BBS_STORAGE_DIR", str(tmp_path / "bbs_p7"))
    client = TestClient(main.app)

    ents = "\n".join([
        "0\nTEXT\n5\nFL\n8\nSTR\n10\n0\n20\n1000\n40\n100\n1\nGROUND FLOOR PLAN",
        "0\nLWPOLYLINE\n5\nB1\n8\nSTR\n90\n4\n70\n1\n10\n0\n20\n0\n10\n4000\n20\n0\n10\n4000\n20\n300\n10\n0\n20\n300",
        "0\nTEXT\n5\nBL\n8\nSTR\n10\n200\n20\n400\n40\n100\n1\nBEAM B1 300x450",
        "0\nTEXT\n5\nR1\n8\nSTR\n10\n300\n20\n150\n40\n100\n1\nB1 3-T16 L=5000mm",
    ])
    raw = (
        f"0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1027\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n"
        f"0\nSECTION\n2\nENTITIES\n{ents}\n0\nENDSEC\n0\nEOF\n"
    ).encode("utf-8")

    pid = client.post(
        "/bbs/analyze",
        files={"file": ("p7_beam.dxf", raw, "application/dxf")},
        data={"project_name": "P7 Beam"},
    ).json()["project"]["id"]

    # Optimize before calculate -> 404
    assert client.post(f"/bbs/projects/{pid}/optimize", json={"stock_length_m": 12.0}).status_code == 404
    assert client.get(f"/bbs/projects/{pid}/optimization").status_code == 404

    r_calc = client.post(
        f"/bbs/projects/{pid}/calculate",
        json={"allow_preliminary": True, "use_is_code_preset": True},
    )
    assert r_calc.status_code == 200
    installed_wt = r_calc.json()["complete_building_bbs"]["total_weight_kg"]

    r_opt = client.post(
        f"/bbs/projects/{pid}/optimize",
        json={"stock_length_m": 12.0, "kerf_mm": 0.0},
    )
    assert r_opt.status_code == 200
    obody = r_opt.json()
    assert obody["total_stock_bars_required"] == 2
    assert math.isclose(obody["overall_wastage_pct"], 37.5, abs_tol=1e-9)
    assert (tmp_path / "bbs_p7" / pid / "optimization.json").is_file()

    # Installed weight in schedule stays strictly equal to original installed weight
    r_sch = client.get(f"/bbs/projects/{pid}/schedule")
    assert math.isclose(r_sch.json()["complete_building_bbs"]["total_weight_kg"], installed_wt, abs_tol=1e-9)

    # Excel includes separate "Cutting Optimisation" sheet
    r_xl = client.get(f"/bbs/projects/{pid}/export/excel")
    assert r_xl.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(r_xl.content), data_only=True)
    assert "Cutting Optimisation" in wb.sheetnames

    # PDF includes separate optimisation section
    r_pdf = client.get(f"/bbs/projects/{pid}/export/pdf")
    assert r_pdf.status_code == 200
    doc = pymupdf.open(stream=r_pdf.content, filetype="pdf")
    text = "\n".join(p.get_text() for p in doc)
    doc.close()
    assert "Optional Stock-Length Cutting Optimisation" in text
