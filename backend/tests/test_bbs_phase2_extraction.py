"""Independent Phase 2 tests for BBS text/graphical reinforcement extraction & reconciliation.

Uses synthetic ASCII DXF drawings with arbitrary consultant layer names,
multiple annotation formats, geometry-only patterns, duplicates, and conflicts.
"""
from __future__ import annotations

import math
import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import main
from bbs.adapters import AdapterCandidate, create_default_adapter_registry
from bbs.dxf_inventory import build_dxf_inventory
from bbs.extraction import extract_reinforcement
from bbs.models import DXFInventory


def _dxf(entities: str, *, insunits: int | None = 4, blocks: str = "") -> bytes:
    header_parts = ["9", "$ACADVER", "1", "AC1027"]
    if insunits is not None:
        header_parts += ["9", "$INSUNITS", "70", str(insunits)]
    header_sec = "\n".join(["0", "SECTION", "2", "HEADER", *header_parts, "0", "ENDSEC"])
    blocks_sec = f"0\nSECTION\n2\nBLOCKS\n{blocks}\n0\nENDSEC\n" if blocks else ""
    ent_sec = f"0\nSECTION\n2\nENTITIES\n{entities}\n0\nENDSEC\n0\nEOF\n"
    return f"{header_sec}\n{blocks_sec}{ent_sec}".encode("utf-8")


def _rect_lwpoly(handle: str, layer: str, x0: float, y0: float, x1: float, y1: float, const_w: float = 0.0) -> str:
    extra = f"\n43\n{const_w}" if const_w > 0 else ""
    return (
        f"0\nLWPOLYLINE\n5\n{handle}\n8\n{layer}\n90\n4\n70\n1{extra}\n"
        f"10\n{x0}\n20\n{y0}\n10\n{x1}\n20\n{y0}\n10\n{x1}\n20\n{y1}\n10\n{x0}\n20\n{y1}"
    )


def _open_lwpoly(handle: str, layer: str, pts: list[tuple[float, float]], const_w: float = 0.0) -> str:
    extra = f"\n43\n{const_w}" if const_w > 0 else ""
    coords = "\n".join(f"10\n{x}\n20\n{y}" for x, y in pts)
    return f"0\nLWPOLYLINE\n5\n{handle}\n8\n{layer}\n90\n{len(pts)}\n70\n0{extra}\n{coords}"


def test_text_parser_multi_convention_notations_notes_and_ambiguous():
    blocks = "\n".join([
        "0\nBLOCK\n2\nTAG_BLK\n70\n0\n10\n0\n20\n0\n30\n0",
        "0\nATTDEF\n5\nAT1\n8\n0\n2\nREBAR\n3\nRebar\n1\n2-T12\n70\n0\n10\n0\n20\n0",
        "0\nENDBLK",
    ])
    ents = "\n".join([
        # Split multi-bar callout
        "0\nTEXT\n5\nT1\n8\nCONSULT_A\n10\n0\n20\n5000\n40\n150\n1\n4-T16 + 2-T12 BOT PB1",
        # Multi-line MTEXT with stirrups, legs, zones, and extra top
        "0\nMTEXT\n5\nT2\n8\nANY_LAYER_7\n10\n2000\n20\n5000\n40\n150\n41\n1200\n"
        "1\n{\\fArial;EXTRA TOP: 2+2-Y20\\P2L-%%C8 @ 100/150 c/c\\PBAR MARK BM-04 C2}",
        # Imperial spacing + both ways + unicode diameter escape
        "0\nTEXT\n5\nT3\n8\nSLAB_CUSTOM\n10\n4000\n20\n5000\n40\n150\n1\nDIST 10\\U+2205 @ 6\" c/c B/W",
        # Explicit length, hook, lap, steel grade
        "0\nTEXT\n5\nT4\n8\nNOTES_X\n10\n0\n20\n4000\n40\n150\n1\n4-Fe500D-16 L=3.6m 135%%d HOOK LAP 50d",
        # Layer count multiplier
        "0\nTEXT\n5\nT5\n8\nNOTES_X\n10\n0\n20\n3500\n40\n150\n1\n2 LAYERS 4-T20 TOP",
        # Non-standard diameter (13 mm -> inferred with warning)
        "0\nTEXT\n5\nT6\n8\nNOTES_X\n10\n0\n20\n3000\n40\n150\n1\n4-T13 BOT",
        # Missing quantity/spacing (diameter only -> status='missing')
        "0\nTEXT\n5\nT7\n8\nNOTES_X\n10\n0\n20\n2500\n40\n150\n1\nT16 TOP MAIN",
        # Spiral circular stirrup
        "0\nTEXT\n5\nT8\n8\nNOTES_X\n10\n0\n20\n2000\n40\n150\n1\nSPIRAL T8@100 c/c",
        # Metric cm spacing
        "0\nTEXT\n5\nT9\n8\nNOTES_X\n10\n0\n20\n1500\n40\n150\n1\nT12@15cm c/c",
        # INSERT ATTRIB
        "0\nINSERT\n5\nI1\n8\nBLK_LYR\n66\n1\n2\nTAG_BLK\n10\n8000\n20\n5000",
        "0\nATTRIB\n5\nI1A\n8\nBLK_LYR\n2\nREBAR\n1\n6 NOS 16MM\n10\n8000\n20\n5100\n40\n120\n50\n0\n70\n0",
        "0\nSEQEND\n5\nI1B\n8\nBLK_LYR",
        # DIMENSION override text
        "0\nDIMENSION\n5\nD1\n8\nDIM_CUSTOM\n3\nSTD\n1\n10-T8@150 (350x550)\n42\n350\n70\n0\n"
        "10\n6000\n20\n4000\n11\n6200\n21\n4000\n13\n6000\n23\n4100\n14\n6350\n24\n4100",
        # Ambiguous rebar note (must be quarantined, never fabricated)
        "0\nTEXT\n5\nAMB1\n8\nNOTES_X\n10\n0\n20\n1000\n40\n150\n1\nCHECK STIRRUPS AS PER SITE ENGINEER",
        # General structural notes
        "0\nTEXT\n5\nGN1\n8\nGEN_NOTE\n10\n0\n20\n500\n40\n150\n1\nCLEAR COVER = 40mm, LAP = 50d, Ld = 45d, CONCRETE M30",
    ])
    inv = build_dxf_inventory(_dxf(ents, insunits=4, blocks=blocks), "text_multi.dxf")
    report = extract_reinforcement(inv)

    cands = report.candidates
    # Split callout T1 produced 2 candidates (4-T16 and 2-T12) both referencing PB1
    t1_cands = [c for c in cands if any(r.uid == "ent:model:TEXT:T1" for r in c.source_refs)]
    assert len(t1_cands) == 2
    assert {(c.quantity, c.diameter_mm, c.element_ref, c.placement_zone) for c in t1_cands} == {
        (4, 16.0, "PB1", "bottom"),
        (2, 12.0, "PB1", "bottom"),
    }

    # MTEXT line 1: 2+2-Y20 extra top
    y20 = next(c for c in cands if c.diameter_mm == 20.0 and c.quantity_expression == "2+2")
    assert y20.quantity == 4
    assert y20.placement_zone == "extra_top"
    assert y20.role == "extra"

    # MTEXT line 2: 2L-Ø8@100/150 c/c
    st = next(c for c in cands if c.stirrup_legs == 2)
    assert st.diameter_mm == 8.0
    assert st.spacing_mm == 100.0
    assert st.spacing_zones_mm == [100.0, 150.0]
    assert st.role == "stirrup"
    assert st.shape_hint == "rectangular_stirrup"

    # Imperial spacing 6" -> 152.4 mm
    imp = next(c for c in cands if c.placement_zone == "both_ways")
    assert imp.diameter_mm == 10.0
    assert math.isclose(imp.spacing_mm, 152.4, abs_tol=0.1)
    assert imp.role == "distribution"

    # Explicit length, hook, lap
    t4 = next(c for c in cands if any(r.uid == "ent:model:TEXT:T4" for r in c.source_refs))
    assert t4.diameter_grade == "Fe500D"
    assert t4.dimensions_mm["total_length_mm"] == 3600.0
    assert t4.hook_bend is not None and t4.hook_bend.hook_angle_deg == 135.0
    assert t4.lap_anchorage is not None and t4.lap_anchorage.lap_diameter_mult == 50.0

    # Layer count multiplier
    t5 = next(c for c in cands if any(r.uid == "ent:model:TEXT:T5" for r in c.source_refs))
    assert t5.layer_count == 2
    assert t5.quantity == 8
    assert t5.quantity_expression == "2x4"

    # Non-standard 13 mm diameter -> inferred + warning
    t6 = next(c for c in cands if any(r.uid == "ent:model:TEXT:T6" for r in c.source_refs))
    assert t6.status == "inferred"
    assert any("Non-standard" in w for w in t6.warnings)

    # Missing qty/spacing -> status='missing'
    t7 = next(c for c in cands if any(r.uid == "ent:model:TEXT:T7" for r in c.source_refs))
    assert t7.status == "missing"
    assert "quantity_or_spacing" in t7.missing_mandatory_fields

    # Spiral -> circular_stirrup
    t8 = next(c for c in cands if any(r.uid == "ent:model:TEXT:T8" for r in c.source_refs))
    assert t8.shape_hint == "circular_stirrup"

    # Metric 15 cm spacing -> 150 mm
    t9 = next(c for c in cands if any(r.uid == "ent:model:TEXT:T9" for r in c.source_refs))
    assert t9.spacing_mm == 150.0

    # INSERT ATTRIB
    att = next(c for c in cands if any(r.entity_type == "ATTRIB" for r in c.source_refs))
    assert (att.quantity, att.diameter_mm) == (6, 16.0)

    # DIMENSION override
    dim_c = next(c for c in cands if any(r.entity_type == "DIMENSION" for r in c.source_refs))
    assert dim_c.quantity == 10
    assert dim_c.diameter_mm == 8.0
    assert dim_c.dimensions_mm["width_mm"] == 350.0
    assert dim_c.dimensions_mm["depth_mm"] == 550.0
    assert dim_c.dimensions_mm["dimension_measurement_mm"] == 350.0

    # Ambiguous annotation quarantined
    assert any(a.uid == "ent:model:TEXT:AMB1" for a in report.ambiguous_annotations)

    # General notes captured
    gn_map = {n.key: n.value for n in report.drawing_notes}
    assert gn_map["cover_mm"] == 40.0
    assert gn_map["lap_diameter_mult"] == 50.0
    assert gn_map["ld_diameter_mult"] == 45.0
    assert gn_map["concrete_grade"] == "M30"
    assert gn_map["steel_grade"] == "Fe500D"


def test_geometry_recognizer_layer_independent_shapes_dots_and_arrays():
    ents = "\n".join([
        # Outer column outline 300x450 on arbitrary layer ZZ_99
        _rect_lwpoly("O1", "ZZ_99", 0, 0, 300, 450),
        # Inner concentric stirrup inset 40 mm -> 220x370
        _rect_lwpoly("S1", "MISC_X", 40, 40, 260, 410),
        # 4 corner rebar cross-section dots (diameter 16 mm -> radius 8) inside stirrup
        "0\nCIRCLE\n5\nC1\n8\nMISC_X\n10\n60\n20\n60\n40\n8",
        "0\nCIRCLE\n5\nC2\n8\nMISC_X\n10\n240\n20\n60\n40\n8",
        "0\nCIRCLE\n5\nC3\n8\nMISC_X\n10\n240\n20\n390\n40\n8",
        "0\nCIRCLE\n5\nC4\n8\nMISC_X\n10\n60\n20\n390\n40\n8",
        # Circular column + concentric circular tie (40 mm radial cover)
        "0\nCIRCLE\n5\nCC_OUT\n8\nANY_1\n10\n2000\n20\n200\n40\n250",
        "0\nCIRCLE\n5\nCC_TIE\n8\nANY_2\n10\n2000\n20\n200\n40\n210",
        # Open L-bar polyline
        _open_lwpoly("LB1", "CUSTOM_BAR", [(4000, 0), (4000, 500), (5500, 500)]),
        # Open U-bar polyline
        _open_lwpoly("UB1", "CUSTOM_BAR", [(4000, 1500), (4000, 2000), (4800, 2000), (4800, 1500)]),
        # Cranked bar (45-deg bends)
        _open_lwpoly("CB1", "CUSTOM_BAR", [(6000, 0), (6500, 0), (6700, 200), (7500, 200), (7700, 0), (8200, 0)]),
        # Rebar-width straight bar (const width 12 mm)
        _open_lwpoly("SB1", "CUSTOM_BAR", [(6000, 1000), (9000, 1000)], const_w=12.0),
        # Parallel uniform-spacing array (5 horizontal bars, length 3000, pitch 150 mm)
        *[
            f"0\nLINE\n5\nAR{i}\n8\nSLAB_LINES\n10\n0\n20\n{3000 + i * 150}\n11\n3000\n21\n{3000 + i * 150}"
            for i in range(5)
        ],
    ])
    inv = build_dxf_inventory(_dxf(ents, insunits=4), "geo_only.dxf")
    report = extract_reinforcement(inv)

    rect_st = next(c for c in report.candidates if c.shape_hint == "rectangular_stirrup")
    assert rect_st.status == "inferred"
    assert math.isclose(rect_st.dimensions_mm["width_mm"], 220.0, abs_tol=0.1)
    assert math.isclose(rect_st.dimensions_mm["depth_mm"], 370.0, abs_tol=0.1)
    assert math.isclose(rect_st.dimensions_mm["detected_cover_inset_mm"], 40.0, abs_tol=0.1)

    circ_st = next(c for c in report.candidates if c.shape_hint == "circular_stirrup")
    assert math.isclose(circ_st.dimensions_mm["diameter_mm"], 420.0, abs_tol=0.1)
    assert math.isclose(circ_st.dimensions_mm["detected_cover_inset_mm"], 40.0, abs_tol=0.1)

    dots = next(c for c in report.candidates if c.shape_hint == "dot_section")
    assert dots.quantity == 4
    assert dots.diameter_mm == 16.0
    assert dots.status == "inferred"

    l_bar = next(c for c in report.candidates if c.shape_hint == "l_bar")
    assert l_bar.segments_mm == [500.0, 1500.0]

    u_bar = next(c for c in report.candidates if c.shape_hint == "u_bar")
    assert u_bar.segments_mm == [500.0, 800.0, 500.0]

    cranked = next(c for c in report.candidates if c.shape_hint == "cranked")
    assert len(cranked.segments_mm) == 5

    arr = next(c for c in report.candidates if c.shape_hint == "straight" and c.quantity == 5)
    assert math.isclose(arr.spacing_mm, 150.0, abs_tol=0.1)
    assert math.isclose(arr.dimensions_mm["length_mm"], 3000.0, abs_tol=0.1)
    assert arr.status == "missing"  # no diameter info in bare lines

    straight_w = next(c for c in report.candidates if c.shape_hint == "straight" and c.quantity is None)
    assert straight_w.diameter_mm == 12.0


def test_duplicates_mixed_reconciliation_and_conflicts():
    ents = "\n".join([
        # Group A (matching stirrup + leader-linked text -> mixed confirmed)
        _rect_lwpoly("GA_OUT", "STR_1", 0, 0, 300, 450),
        _rect_lwpoly("GA_ST", "STR_1", 40, 40, 260, 410),
        # Duplicate exact stirrup right on top of GA_ST
        _rect_lwpoly("GA_ST_DUP", "STR_1", 40, 40, 260, 410),
        "0\nLEADER\n5\nLDR1\n8\nSTR_1\n10\n150\n20\n225\n10\n800\n20\n600",
        "0\nTEXT\n5\nTX_ST\n8\nSTR_1\n10\n800\n20\n600\n40\n100\n1\n2L-T8@150 c/c",
        # Duplicate exact text right on top of TX_ST
        "0\nTEXT\n5\nTX_ST_DUP\n8\nSTR_1\n10\n802\n20\n600\n40\n100\n1\n2L-T8@150 c/c",

        # Group B (mismatched dot count: 4 drawn dots vs text saying "6-T16")
        _rect_lwpoly("GB_OUT", "COL_X", 5000, 0, 5300, 450),
        _rect_lwpoly("GB_ST", "COL_X", 5040, 40, 5260, 410),
        "0\nCIRCLE\n5\nBD1\n8\nCOL_X\n10\n5060\n20\n60\n40\n8",
        "0\nCIRCLE\n5\nBD2\n8\nCOL_X\n10\n5240\n20\n60\n40\n8",
        "0\nCIRCLE\n5\nBD3\n8\nCOL_X\n10\n5240\n20\n390\n40\n8",
        "0\nCIRCLE\n5\nBD4\n8\nCOL_X\n10\n5060\n20\n390\n40\n8",
        "0\nTEXT\n5\nTX_DOT\n8\nCOL_X\n10\n5150\n20\n650\n40\n100\n1\n6-T16 MAIN",

        # Group C (mismatched explicit length vs drawn open bar)
        _open_lwpoly("GC_BAR", "BAR_Z", [(10000, 0), (13200, 0)], const_w=16.0),
        "0\nTEXT\n5\nTX_LEN\n8\nBAR_Z\n10\n11600\n20\n200\n40\n100\n1\n4-T16 L=4000mm",

        # Group D (conflicting annotations for same element_ref & bar_mark)
        "0\nTEXT\n5\nGD1\n8\nBM_LYR\n10\n18000\n20\n0\n40\n100\n1\nB1 BM-01 4-T16 BOT",
        "0\nTEXT\n5\nGD2\n8\nBM_LYR\n10\n20000\n20\n0\n40\n100\n1\nB1 BM-01 4-T20 BOT",
    ])
    inv = build_dxf_inventory(_dxf(ents, insunits=4), "recon.dxf")
    report = extract_reinforcement(inv)

    assert report.duplicates_merged_count == 2
    assert report.mixed_reconciled_count >= 3

    # Stirrup reconciled into mixed confirmed combining text + geometry dims
    mixed_st = next(
        c for c in report.candidates if c.representation == "mixed" and c.stirrup_legs == 2
    )
    assert mixed_st.status == "confirmed"
    assert math.isclose(mixed_st.dimensions_mm["width_mm"], 220.0, abs_tol=0.1)
    assert math.isclose(mixed_st.dimensions_mm["depth_mm"], 370.0, abs_tol=0.1)
    assert mixed_st.spacing_mm == 150.0
    assert len(mixed_st.source_refs) >= 4  # original + dup text + original + dup stirrup

    # Quantity mismatch conflict raised (6 vs 4 dots), NOT silently overwritten
    qty_conf = [c for c in report.conflicts if c.conflict_type == "text_geometry_mismatch" and "text_quantity" in c.details]
    assert len(qty_conf) == 1
    assert qty_conf[0].details["text_quantity"] == 6
    assert qty_conf[0].details["geometry_quantity"] == 4

    # Length mismatch conflict raised (4000 vs 3200)
    len_conf = [c for c in report.conflicts if c.conflict_type == "text_geometry_mismatch" and "text_length_mm" in c.details]
    assert len(len_conf) == 1
    assert len_conf[0].details["text_length_mm"] == 4000.0
    assert math.isclose(len_conf[0].details["geometry_length_mm"], 3200.0, abs_tol=1.0)

    # Same element_ref + bar_mark conflicting diameter -> error conflict & downgraded to inferred
    mark_conf = [c for c in report.conflicts if c.conflict_type == "diameter_conflict" and c.severity == "error"]
    assert len(mark_conf) == 1
    gd_cands = [c for c in report.candidates if c.element_ref == "B1" and c.bar_mark == "BM-01"]
    assert all(c.status == "inferred" for c in gd_cands)


def test_unitless_skips_geometry_extraction_with_warning():
    raw = _dxf("0\nLINE\n5\n1\n8\nL1\n10\n0\n20\n0\n11\n0.5\n21\n0", insunits=0)
    inv = build_dxf_inventory(raw, "unknown_unit.dxf")
    assert inv.units.effective_unit_to_mm is None
    report = extract_reinforcement(inv)
    assert any("unresolved" in w.lower() for w in report.warnings)
    assert report.representation_counts.get("geometry", 0) == 0


def test_custom_consultant_adapter_registration():
    class _ConsultantAdapter:
        name = "consultant_custom_demo"
        priority = 5

        def can_handle(self, _inv: DXFInventory) -> bool:
            return True

        def extract(self, _inv: DXFInventory) -> list[AdapterCandidate]:
            return [
                AdapterCandidate(
                    adapter_name=self.name,
                    kind="reinforcement_candidate",
                    payload={
                        "candidate": {
                            "id": "rebar:custom:demo1",
                            "representation": "text",
                            "adapter_name": self.name,
                            "diameter_mm": 12.0,
                            "quantity": 3,
                            "layer": "CUST",
                            "status": "inferred",
                            "confidence": 0.7,
                        }
                    },
                )
            ]

    reg = create_default_adapter_registry()
    reg.register(_ConsultantAdapter())
    inv = build_dxf_inventory(_dxf("0\nTEXT\n5\n1\n8\nL\n10\n0\n20\n0\n1\n4-T16", insunits=4), "a.dxf")
    report = extract_reinforcement(inv, registry=reg)
    assert report.adapters_run[0] == "consultant_custom_demo"
    assert any(c.id == "rebar:custom:demo1" for c in report.candidates)


def test_phase2_api_persists_extraction_and_reruns_on_unit_override(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("BBS_STORAGE_DIR", str(tmp_path / "bbs_p2"))
    client = TestClient(main.app)

    # Drawn in metres (0.3 x 0.45 outer, 0.04 cover -> 0.22 x 0.37 inner stirrup) with $INSUNITS=0
    ents = "\n".join([
        _rect_lwpoly("O1", "ST", 0, 0, 0.30, 0.45),
        _rect_lwpoly("S1", "ST", 0.04, 0.04, 0.26, 0.41),
        "0\nTEXT\n5\nT1\n8\nST\n10\n0.5\n20\n0.2\n40\n0.1\n1\n2L-T8@150 c/c",
    ])
    raw = _dxf(ents, insunits=0)

    r_up = client.post(
        "/bbs/analyze",
        files={"file": ("col_m.dxf", raw, "application/dxf")},
        data={"project_name": "Column Test"},
    )
    assert r_up.status_code == 200
    body = r_up.json()
    pid = body["project"]["id"]
    assert body["project"]["phase"] == 2
    assert body["project"]["status"] == "review_required"
    assert (tmp_path / "bbs_p2" / pid / "extraction.json").is_file()
    # Unit was missing (span=0.5 < 3), so geometry extraction was skipped initially
    assert body["extraction_summary"]["representation_counts"].get("mixed", 0) == 0

    # Confirm unit_override='m' -> re-normalizes AND re-runs Phase 2 extraction!
    r_put = client.put(
        f"/bbs/projects/{pid}",
        json={"unit_override": "m"},
    )
    assert r_put.status_code == 200
    pbody = r_put.json()
    assert pbody["extraction_summary"]["mixed_reconciled_count"] == 1
    mixed = next(c for c in pbody["extraction"]["candidates"] if c["representation"] == "mixed")
    assert math.isclose(mixed["dimensions_mm"]["width_mm"], 220.0, abs_tol=0.5)
    assert math.isclose(mixed["dimensions_mm"]["depth_mm"], 370.0, abs_tol=0.5)
    assert mixed["status"] == "confirmed"
