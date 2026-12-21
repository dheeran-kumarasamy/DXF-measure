"""Independent Phase 5 tests for the deterministic IS 2502 / IS 456 BBS engine.

Every cutting length and weight assertion is checked against manually derived
closed-form engineering calculations at full double precision.
"""
from __future__ import annotations

import math
import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import main
from bbs.engineering import calculate_bbs, is_2502_456_preset, steel_weight_kg, unit_weight_kg_per_m
from bbs.errors import BBSError
from bbs.models import (
    ClassificationReport,
    DetailingRuleSet,
    LapAnchorageSpec,
    RebarAssociation,
    ReinforcementCandidate,
    ReinforcementExtractionReport,
    StructuralElement,
)


def _make_setup(
    elements: list[StructuralElement],
    candidates: list[ReinforcementCandidate],
    associations: list[RebarAssociation],
):
    ext = ReinforcementExtractionReport(
        schema_version="test",
        candidates=candidates,
    )
    cls = ClassificationReport(
        schema_version="test",
        elements=elements,
        associations=associations,
    )
    return ext, cls


def test_all_bar_shapes_match_hand_verified_is2502_math():
    rules = is_2502_456_preset()

    # Elements: F1 (2 nos, FOUNDATION), C1 (1 no, GF), B1 (1 no, FF)
    f1 = StructuralElement(
        id="el:f1", mark="F1", element_type="footing", floor_level="FOUNDATION",
        floor_status="confirmed", classification_method="explicit_label",
        classification_reason="test", instance_count=2, status="confirmed",
    )
    c1 = StructuralElement(
        id="el:c1", mark="C1", element_type="column", floor_level="GF",
        floor_status="confirmed", classification_method="explicit_label",
        classification_reason="test", instance_count=1, status="confirmed",
    )
    b1 = StructuralElement(
        id="el:b1", mark="B1", element_type="beam", floor_level="FF",
        floor_status="confirmed", classification_method="explicit_label",
        classification_reason="test", instance_count=1, status="confirmed",
    )

    cands = [
        # 1. Straight bar: 4 × Ø16, L = 3500 mm, element F1 (×2 nos = 8 bars)
        #    CL = 3.5 m, total_len = 8 * 3.5 = 28.0 m, wt = (16^2/162) * 28 = 44.24691358024691 kg
        ReinforcementCandidate(
            id="c:straight", representation="manual", adapter_name="test",
            bar_mark="BM-ST", diameter_mm=16.0, quantity=4, shape_hint="straight",
            dimensions_mm={"total_length_mm": 3500.0}, status="confirmed",
        ),
        # 2. L-bar: 2 × Ø12, legs 400 + 2600 mm, 1×90° bend deduction = 2*12 = 24 mm
        #    CL = 3000 - 24 = 2976 mm = 2.976 m
        ReinforcementCandidate(
            id="c:lbar", representation="manual", adapter_name="test",
            bar_mark="BM-L", diameter_mm=12.0, quantity=2, shape_hint="l_bar",
            segments_mm=[400.0, 2600.0], segment_angles_deg=[90.0], status="confirmed",
        ),
        # 3. U-bar: 3 × Ø10, legs 300 + 1200 + 300 mm, 2×90° bend deduction = 4*10 = 40 mm
        #    CL = 1800 - 40 = 1760 mm = 1.760 m
        ReinforcementCandidate(
            id="c:ubar", representation="manual", adapter_name="test",
            bar_mark="BM-U", diameter_mm=10.0, quantity=3, shape_hint="u_bar",
            segments_mm=[300.0, 1200.0, 300.0], segment_angles_deg=[90.0, 90.0], status="confirmed",
        ),
        # 4. Rectangular stirrup: 20 × Ø8, 220×370 outer loop
        #    CL = 2*(220+370) + 2*(10*8) - (3*2*8 + 2*3*8) = 1180 + 160 - 96 = 1244 mm = 1.244 m
        ReinforcementCandidate(
            id="c:rstir", representation="manual", adapter_name="test",
            bar_mark="BM-RS", diameter_mm=8.0, quantity=20, role="stirrup",
            shape_hint="rectangular_stirrup", dimensions_mm={"width_mm": 220.0, "depth_mm": 370.0},
            status="confirmed",
        ),
        # 5. Circular stirrup: 15 × Ø8, D = 420 mm
        #    CL = π*420 + 2*(10*8) - 2*(3*8) = 1319.4689145077132 + 160 - 48 = 1431.4689145077132 mm
        ReinforcementCandidate(
            id="c:cstir", representation="manual", adapter_name="test",
            bar_mark="BM-CS", diameter_mm=8.0, quantity=15, role="stirrup",
            shape_hint="circular_stirrup", dimensions_mm={"diameter_mm": 420.0},
            status="confirmed",
        ),
        # 6. Cranked bar (parametric 45°): 5 × Ø12, L=4000, crank_depth=200, 1 crank
        #    CL = 4000 + 200*(sqrt(2)-1) - 2*(1*12) = 4058.842712474619 mm
        ReinforcementCandidate(
            id="c:crank", representation="manual", adapter_name="test",
            bar_mark="BM-CR", diameter_mm=12.0, quantity=5, shape_hint="cranked",
            dimensions_mm={"total_length_mm": 4000.0, "crank_depth_mm": 200.0, "crank_angle_deg": 45.0, "crank_count": 1.0},
            status="confirmed",
        ),
        # 7. Custom segmented shape: 2 × Ø20, segs [500, 1000, 700, 400], angles [90, 45, 90]
        #    ded = (2 + 1 + 2)*20 = 100 mm; CL = 2600 - 100 = 2500 mm = 2.5 m
        ReinforcementCandidate(
            id="c:custom", representation="manual", adapter_name="test",
            bar_mark="BM-CU", diameter_mm=20.0, quantity=2, shape_hint="custom",
            segments_mm=[500.0, 1000.0, 700.0, 400.0], segment_angles_deg=[90.0, 45.0, 90.0],
            status="confirmed",
        ),
    ]
    assocs = [
        RebarAssociation(candidate_id="c:straight", element_id="el:f1", element_type="footing", method="manual", confidence=1.0, status="confirmed", reason="t"),
        RebarAssociation(candidate_id="c:lbar", element_id="el:f1", element_type="footing", method="manual", confidence=1.0, status="confirmed", reason="t"),
        RebarAssociation(candidate_id="c:ubar", element_id="el:f1", element_type="footing", method="manual", confidence=1.0, status="confirmed", reason="t"),
        RebarAssociation(candidate_id="c:rstir", element_id="el:c1", element_type="column", method="manual", confidence=1.0, status="confirmed", reason="t"),
        RebarAssociation(candidate_id="c:cstir", element_id="el:c1", element_type="column", method="manual", confidence=1.0, status="confirmed", reason="t"),
        RebarAssociation(candidate_id="c:crank", element_id="el:b1", element_type="beam", method="manual", confidence=1.0, status="confirmed", reason="t"),
        RebarAssociation(candidate_id="c:custom", element_id="el:b1", element_type="beam", method="manual", confidence=1.0, status="confirmed", reason="t"),
    ]

    ext, cls = _make_setup([f1, c1, b1], cands, assocs)
    report = calculate_bbs(
        project_id="p1", project_name="Test", file_name="test.dxf",
        extraction=ext, classification=cls, rules=rules,
    )
    by_mark = {r.bar_mark: r for r in report.bar_mark_schedule}

    # Verify exact full-precision cutting lengths & weights
    exp_straight_wt = (16.0**2 / 162.0) * (8 * 3.5)
    assert by_mark["BM-ST"].quantity == 8
    assert math.isclose(by_mark["BM-ST"].individual_cutting_length_mm, 3500.0, abs_tol=1e-9)
    assert math.isclose(by_mark["BM-ST"].total_weight_kg, exp_straight_wt, abs_tol=1e-9)

    assert math.isclose(by_mark["BM-L"].individual_cutting_length_mm, 2976.0, abs_tol=1e-9)
    assert math.isclose(by_mark["BM-U"].individual_cutting_length_mm, 1760.0, abs_tol=1e-9)
    assert math.isclose(by_mark["BM-RS"].individual_cutting_length_mm, 1244.0, abs_tol=1e-9)
    assert math.isclose(by_mark["BM-CS"].individual_cutting_length_mm, math.pi * 420.0 + 112.0, abs_tol=1e-9)
    assert math.isclose(by_mark["BM-CR"].individual_cutting_length_mm, 4000.0 + 200.0 * (math.sqrt(2.0) - 1.0) - 24.0, abs_tol=1e-9)
    assert math.isclose(by_mark["BM-CU"].individual_cutting_length_mm, 2500.0, abs_tol=1e-9)

    # All 6 report views (A-F) must reconcile identically
    tot_wt = report.complete_building_bbs.total_weight_kg
    assert math.isclose(sum(r.total_weight_kg for r in report.floor_wise_bbs), tot_wt, abs_tol=1e-9)
    assert math.isclose(sum(r.total_weight_kg for r in report.element_wise_bbs), tot_wt, abs_tol=1e-9)
    assert math.isclose(sum(r.total_weight_kg for r in report.diameter_wise_summary), tot_wt, abs_tol=1e-9)
    assert math.isclose(sum(r.installed_total_weight_kg for r in report.procurement_summary), tot_wt, abs_tol=1e-9)
    assert math.isclose(sum(r.weight_share_pct for r in report.diameter_wise_summary), 100.0, abs_tol=1e-9)
    assert math.isclose(unit_weight_kg_per_m(16.0), 256.0 / 162.0, abs_tol=1e-12)
    assert math.isclose(steel_weight_kg(20.0, 12.0), (400.0 / 162.0) * 12.0, abs_tol=1e-12)


def test_never_assumes_missing_cover_hooks_or_laps():
    # Unapproved rules rejected
    ext, cls = _make_setup([], [], [])
    with pytest.raises(BBSError) as exc:
        calculate_bbs(
            project_id="p1", project_name="T", file_name="t.dxf",
            extraction=ext, classification=cls, rules=DetailingRuleSet(approved_by_user=False),
        )
    assert exc.value.code == "bbs_rules_not_approved"

    # element_outer stirrup WITHOUT cover_mm must be skipped, NOT guessed!
    c_no_cov = ReinforcementCandidate(
        id="c:nocov", representation="manual", adapter_name="test",
        bar_mark="S-NOCOV", diameter_mm=8.0, quantity=10, role="stirrup",
        shape_hint="rectangular_stirrup", dimensions_mm={"width_mm": 300.0, "depth_mm": 450.0},
        status="confirmed",
    )
    rules_outer_no_cov = is_2502_456_preset().model_copy(update={"stirrup_dim_basis": "element_outer", "cover_mm": None})
    r1 = calculate_bbs(
        project_id="p1", project_name="T", file_name="t.dxf",
        extraction=ReinforcementExtractionReport(schema_version="t", candidates=[c_no_cov]),
        classification=ClassificationReport(schema_version="t"),
        rules=rules_outer_no_cov,
    )
    assert len(r1.bar_mark_schedule) == 0
    assert len(r1.skipped_candidates) == 1
    assert "cover_mm" in r1.skipped_candidates[0].reason

    # With explicit cover_mm=40 -> 300-80=220, 450-80=370 -> CL = 1244 mm!
    rules_outer_cov = is_2502_456_preset().model_copy(update={"stirrup_dim_basis": "element_outer", "cover_mm": 40.0})
    r2 = calculate_bbs(
        project_id="p1", project_name="T", file_name="t.dxf",
        extraction=ReinforcementExtractionReport(schema_version="t", candidates=[c_no_cov]),
        classification=ClassificationReport(schema_version="t"),
        rules=rules_outer_cov,
    )
    assert math.isclose(r2.bar_mark_schedule[0].individual_cutting_length_mm, 1244.0, abs_tol=1e-9)

    # Stirrup without hook rule or candidate hook is skipped
    rules_no_hook = is_2502_456_preset().model_copy(update={"stirrup_hook_length_d_mult": None})
    r3 = calculate_bbs(
        project_id="p1", project_name="T", file_name="t.dxf",
        extraction=ReinforcementExtractionReport(schema_version="t", candidates=[c_no_cov]),
        classification=ClassificationReport(schema_version="t"),
        rules=rules_no_hook,
    )
    assert len(r3.skipped_candidates) == 1
    assert "hook" in r3.skipped_candidates[0].reason.lower()

    # Bar > 12 m without auto-lap warns and does NOT silently add lap
    c_long = ReinforcementCandidate(
        id="c:long", representation="manual", adapter_name="test",
        bar_mark="L-14", diameter_mm=16.0, quantity=2, shape_hint="straight",
        dimensions_mm={"total_length_mm": 14000.0}, status="confirmed",
    )
    r4 = calculate_bbs(
        project_id="p1", project_name="T", file_name="t.dxf",
        extraction=ReinforcementExtractionReport(schema_version="t", candidates=[c_long]),
        classification=ClassificationReport(schema_version="t"),
        rules=is_2502_456_preset(),
    )
    assert r4.bar_mark_schedule[0].lap_count == 0
    assert any("exceeds stock length" in w for w in r4.bar_mark_schedule[0].warnings)

    # Explicit auto-lap above 12 m with lap_diameter_mult=50 adds 1×50×16 = 800 mm
    rules_lap = is_2502_456_preset().model_copy(
        update={"auto_lap_above_stock_length": True, "lap_diameter_mult": 50.0}
    )
    r5 = calculate_bbs(
        project_id="p1", project_name="T", file_name="t.dxf",
        extraction=ReinforcementExtractionReport(schema_version="t", candidates=[c_long]),
        classification=ClassificationReport(schema_version="t"),
        rules=rules_lap,
    )
    assert r5.bar_mark_schedule[0].lap_count == 1
    assert math.isclose(r5.bar_mark_schedule[0].individual_cutting_length_mm, 14800.0, abs_tol=1e-9)

    # Explicit candidate lap & Ld added cleanly
    c_ld = ReinforcementCandidate(
        id="c:ld", representation="manual", adapter_name="test",
        bar_mark="LD-1", diameter_mm=16.0, quantity=1, shape_hint="straight",
        dimensions_mm={"total_length_mm": 3000.0},
        lap_anchorage=LapAnchorageSpec(ld_diameter_mult=45.0),
        status="confirmed",
    )
    r6 = calculate_bbs(
        project_id="p1", project_name="T", file_name="t.dxf",
        extraction=ReinforcementExtractionReport(schema_version="t", candidates=[c_ld]),
        classification=ClassificationReport(schema_version="t"),
        rules=is_2502_456_preset(),
    )
    assert math.isclose(r6.bar_mark_schedule[0].development_length_mm, 720.0, abs_tol=1e-9)
    assert math.isclose(r6.bar_mark_schedule[0].individual_cutting_length_mm, 3720.0, abs_tol=1e-9)


def test_phase5_calculate_and_schedule_api_lifecycle(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("BBS_STORAGE_DIR", str(tmp_path / "bbs_p5"))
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

    r_up = client.post("/bbs/analyze", files={"file": ("beam_p5.dxf", raw, "application/dxf")})
    assert r_up.status_code == 200
    pid = r_up.json()["project"]["id"]

    # Schedule before calculate -> 404
    assert client.get(f"/bbs/projects/{pid}/schedule").status_code == 404

    # Final calculate before approval -> 422 bbs_project_not_approved
    r_unapp = client.post(f"/bbs/projects/{pid}/calculate", json={"use_is_code_preset": True})
    assert r_unapp.status_code == 422
    assert r_unapp.json()["error"]["code"] == "bbs_project_not_approved"

    # Preliminary calculate without rules -> 422 bbs_rules_required
    r_norule = client.post(f"/bbs/projects/{pid}/calculate", json={"allow_preliminary": True})
    assert r_norule.status_code == 422
    assert r_norule.json()["error"]["code"] == "bbs_rules_required"

    # Preliminary calculate with IS preset -> 200 & marked preliminary
    r_pre = client.post(
        f"/bbs/projects/{pid}/calculate",
        json={"allow_preliminary": True, "use_is_code_preset": True},
    )
    assert r_pre.status_code == 200
    pre_body = r_pre.json()
    assert pre_body["is_preliminary"] is True
    exp_wt = (16.0**2 / 162.0) * (4 * 4.0)
    assert math.isclose(pre_body["complete_building_bbs"]["total_weight_kg"], exp_wt, abs_tol=1e-9)

    # Approve project, then calculate final
    b1_el = r_up.json()["classification"]["elements"][0]
    r_app = client.put(
        f"/bbs/projects/{pid}",
        json={
            "element_updates": [{"id": b1_el["id"], "floor_level": "GF", "status": "confirmed"}],
            "status": "approved",
        },
    )
    assert r_app.status_code == 200
    assert r_app.json()["project"]["status"] == "approved"

    r_fin = client.post(
        f"/bbs/projects/{pid}/calculate",
        json={"use_is_code_preset": True},
    )
    assert r_fin.status_code == 200
    fin_body = r_fin.json()
    assert fin_body["is_preliminary"] is False
    assert (tmp_path / "bbs_p5" / pid / "schedule.json").is_file()

    # GET /schedule matches persisted result
    r_sch = client.get(f"/bbs/projects/{pid}/schedule")
    assert r_sch.status_code == 200
    assert math.isclose(
        r_sch.json()["complete_building_bbs"]["total_weight_kg"], exp_wt, abs_tol=1e-9
    )
