"""Independent Phase 3 tests for structural element classification & rebar association.

Uses synthetic combined structural DXF drawings with arbitrary layer names
covering all 8 element types, floor levels, association priorities, nested
column-in-footing disambiguation, unassociated retention, and API persistence.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import main
from bbs.dxf_inventory import build_dxf_inventory
from bbs.element_classifier import classify_and_associate
from bbs.extraction import extract_reinforcement


def _dxf(entities: str, *, insunits: int | None = 4) -> bytes:
    header_parts = ["9", "$ACADVER", "1", "AC1027"]
    if insunits is not None:
        header_parts += ["9", "$INSUNITS", "70", str(insunits)]
    header_sec = "\n".join(["0", "SECTION", "2", "HEADER", *header_parts, "0", "ENDSEC"])
    ent_sec = f"0\nSECTION\n2\nENTITIES\n{entities}\n0\nENDSEC\n0\nEOF\n"
    return f"{header_sec}\n{ent_sec}".encode("utf-8")


def _rect(handle: str, layer: str, x0: float, y0: float, x1: float, y1: float) -> str:
    return (
        f"0\nLWPOLYLINE\n5\n{handle}\n8\n{layer}\n90\n4\n70\n1\n"
        f"10\n{x0}\n20\n{y0}\n10\n{x1}\n20\n{y0}\n10\n{x1}\n20\n{y1}\n10\n{x0}\n20\n{y1}"
    )


def test_combined_structural_dxf_all_element_types_and_associations():
    ents = "\n".join([
        # Giant drawing sheet border (must NOT be classified as a slab!)
        _rect("BORDER", "SHEET_FRAME", -2000, -2000, 25000, 20000),

        # Floor header: FOUNDATION zone (top of lower band y=6000)
        "0\nTEXT\n5\nFL1\n8\nA_TXT\n10\n0\n20\n5500\n40\n300\n1\nFOUNDATION PLAN",

        # 1. Footing F1 (1800x1800, nested column C1 inside!) on arbitrary layer X_01
        _rect("F1_OUT", "X_01", 0, 0, 1800, 1800),
        "0\nTEXT\n5\nF1_LBL\n8\nX_TXT\n10\n200\n20\n200\n40\n120\n1\nFOOTING F1 1800x1800x450 (4 NOS)",
        # Footing mesh bar (both ways -> should associate to F1, NOT C1!)
        "0\nTEXT\n5\nF1_RB\n8\nX_TXT\n10\n900\n20\n900\n40\n100\n1\nT12@150 c/c B/W",

        # 2. Column C1 (300x450) nested inside F1 with concentric stirrup + 4 bar dots
        _rect("C1_OUT", "X_02", 750, 675, 1050, 1125),
        _rect("C1_ST", "X_02", 790, 715, 1010, 1085),
        "0\nCIRCLE\n5\nC1D1\n8\nX_02\n10\n810\n20\n735\n40\n8",
        "0\nCIRCLE\n5\nC1D2\n8\nX_02\n10\n990\n20\n735\n40\n8",
        "0\nCIRCLE\n5\nC1D3\n8\nX_02\n10\n990\n20\n1065\n40\n8",
        "0\nCIRCLE\n5\nC1D4\n8\nX_02\n10\n810\n20\n1065\n40\n8",
        "0\nTEXT\n5\nC1_LBL\n8\nX_TXT\n10\n1100\n20\n1150\n40\n100\n1\nCOLUMN C1 300x450",

        # 2b. Unlabeled circular column with concentric circular tie -> geometry_signature
        "0\nCIRCLE\n5\nCC_OUT\n8\nMISC_C\n10\n3500\n20\n900\n40\n250",
        "0\nCIRCLE\n5\nCC_TIE\n8\nMISC_C\n10\n3500\n20\n900\n40\n210",

        # 3. Plinth Beam PB1 (300x4000) with explicit_ref rebar placed far away!
        _rect("PB1_OUT", "MISC_PB", 5000, 500, 9000, 800),
        "0\nTEXT\n5\nPB1_LBL\n8\nMISC_PB\n10\n5200\n20\n950\n40\n100\n1\nPLINTH BEAM PB1 230x450",
        "0\nTEXT\n5\nPB1_RB\n8\nFAR_SCHED\n10\n20000\n20\n15000\n40\n100\n1\nPB1 4-T16 BOT",

        # Floor header: FIRST FLOOR zone (top of upper band y=14000)
        "0\nTEXT\n5\nFL2\n8\nA_TXT\n10\n0\n20\n14000\n40\n300\n1\nFIRST FLOOR PLAN",

        # 4. Beam B1 (300x3600) with leader-linked reinforcement
        _rect("B1_OUT", "ANY_B", 0, 10000, 3600, 10300),
        "0\nTEXT\n5\nB1_LBL\n8\nANY_B\n10\n200\n20\n10400\n40\n100\n1\nBEAM B1 300x500",
        "0\nLEADER\n5\nB1_LDR\n8\nANY_B\n10\n1800\n20\n10150\n10\n1800\n20\n11800",
        "0\nTEXT\n5\nB1_RB\n8\nANY_B\n10\n1800\n20\n11800\n40\n100\n1\n2L-T8@150 c/c",

        # 5. Slab S1 (4000x3000) with parallel bar array + thickness
        _rect("S1_OUT", "ANY_S", 5000, 9000, 9000, 12000),
        "0\nTEXT\n5\nS1_LBL\n8\nANY_S\n10\n5200\n20\n12100\n40\n100\n1\nSLAB S1 150 THK",
        *[
            f"0\nLINE\n5\nSA{i}\n8\nANY_S\n10\n5200\n20\n{9500 + i * 150}\n11\n8800\n21\n{9500 + i * 150}"
            for i in range(5)
        ],

        # 6. Staircase ST1 (6 parallel tread lines, 250 mm pitch, 1200 mm width)
        *[
            f"0\nLINE\n5\nTR{i}\n8\nANY_ST\n10\n11000\n20\n{9000 + i * 250}\n11\n12200\n21\n{9000 + i * 250}"
            for i in range(6)
        ],
        "0\nTEXT\n5\nST_LBL\n8\nANY_ST\n10\n11000\n20\n10700\n40\n100\n1\nSTAIRCASE ST1",

        # 7. Retaining wall RW1 (label-only, no closed boundary)
        "0\nTEXT\n5\nRW_LBL\n8\nMISC_RW\n10\n15000\n20\n10000\n40\n100\n1\nRETAINING WALL RW1 250 THK",

        # 8. Other element SW1 (shear wall)
        "0\nTEXT\n5\nSW_LBL\n8\nMISC_O\n10\n15000\n20\n11000\n40\n100\n1\nSHEAR WALL SW1 200 THK",

        # Placeholder from orphan element_ref F9 (no label or geometry)
        "0\nTEXT\n5\nF9_RB\n8\nORPHAN_REF\n10\n22000\n20\n1000\n40\n100\n1\nF9 6-T12 BOT",

        # Completely unassociated rebar (no ref, no nearby element)
        "0\nTEXT\n5\nUNASSOC\n8\nORPHAN\n10\n22000\n20\n17000\n40\n100\n1\n3-T16 TOP",
    ])
    inv = build_dxf_inventory(_dxf(ents, insunits=4), "combined_all.dxf")
    ext = extract_reinforcement(inv)
    cls = classify_and_associate(inv, ext)

    # All 8 element types present
    assert set(cls.element_type_counts.keys()) == {
        "footing",
        "column",
        "beam",
        "plinth_beam",
        "slab",
        "staircase",
        "retaining_wall",
        "other",
    }

    # Sheet border was NOT misclassified as a slab
    assert cls.element_type_counts["slab"] == 1

    by_mark = {e.mark: e for e in cls.elements if e.mark}
    assert by_mark["F1"].element_type == "footing"
    assert by_mark["F1"].instance_count == 4
    assert by_mark["F1"].instance_count_status == "confirmed"
    assert by_mark["F1"].floor_level == "FOUNDATION"

    assert by_mark["C1"].element_type == "column"
    assert by_mark["C1"].floor_level == "FOUNDATION"

    assert by_mark["PB1"].element_type == "plinth_beam"
    assert by_mark["PB1"].dimensions_mm["depth_mm"] == 450.0

    assert by_mark["B1"].element_type == "beam"
    assert by_mark["B1"].floor_level == "FF"

    assert by_mark["S1"].element_type == "slab"
    assert by_mark["S1"].dimensions_mm["thickness_mm"] == 150.0
    assert by_mark["S1"].floor_level == "FF"

    assert by_mark["ST1"].element_type == "staircase"
    assert by_mark["ST1"].dimensions_mm["tread_count"] == 6.0

    assert by_mark["RW1"].element_type == "retaining_wall"
    assert by_mark["RW1"].dimensions_mm["thickness_mm"] == 250.0

    assert by_mark["SW1"].element_type == "other"

    # Placeholder created for orphan ref F9 with status='missing'
    assert by_mark["F9"].classification_method == "reinforcement_ref_only"
    assert by_mark["F9"].status == "missing"

    # Verify unlabeled circular column classified by geometry_signature
    assert any(
        e.element_type == "column" and e.classification_method == "geometry_signature"
        for e in cls.elements
    )

    # Verify association methods: explicit_ref (PB1 & F9), leader_link (B1), spatial_containment (C1 & F1)
    assoc_by_cand = {a.candidate_id: a for a in cls.associations}
    pb1_cand = next(c for c in ext.candidates if c.element_ref == "PB1")
    assert assoc_by_cand[pb1_cand.id].element_id == by_mark["PB1"].id
    assert assoc_by_cand[pb1_cand.id].method == "explicit_ref"

    b1_cand = next(c for c in ext.candidates if c.stirrup_legs == 2)
    assert assoc_by_cand[b1_cand.id].element_id == by_mark["B1"].id
    assert assoc_by_cand[b1_cand.id].method == "leader_link"

    # Column-in-footing disambiguation: both_ways mesh -> F1; dots/stirrup -> C1!
    bw_cand = next(c for c in ext.candidates if c.placement_zone == "both_ways")
    assert assoc_by_cand[bw_cand.id].element_id == by_mark["F1"].id
    dot_cand = next(c for c in ext.candidates if c.shape_hint == "dot_section")
    assert assoc_by_cand[dot_cand.id].element_id == by_mark["C1"].id

    # Orphan rebar without ref/proximity retained explicitly as unassociated
    orphan_cand = next(c for c in ext.candidates if (c.raw_text or "") == "3-T16 TOP")
    assert orphan_cand.id in cls.unassociated_candidate_ids


def test_unassigned_floor_when_no_floor_label_present():
    ents = "\n".join([
        _rect("B1", "L", 0, 0, 3000, 300),
        "0\nTEXT\n5\nT1\n8\nL\n10\n200\n20\n400\n40\n100\n1\nBEAM B1 300x450",
    ])
    inv = build_dxf_inventory(_dxf(ents, insunits=4), "no_floor.dxf")
    ext = extract_reinforcement(inv)
    cls = classify_and_associate(inv, ext)
    el = cls.elements[0]
    assert el.floor_level == "UNASSIGNED"
    assert el.floor_status == "missing"
    assert "floor_level" in el.missing_details


def test_unitless_skips_geometry_classification_with_warning():
    inv = build_dxf_inventory(_dxf(_rect("R1", "L", 0, 0, 0.3, 0.45), insunits=0), "u0.dxf")
    ext = extract_reinforcement(inv)
    cls = classify_and_associate(inv, ext)
    assert any("unresolved" in w.lower() for w in cls.warnings)
    assert cls.elements == []


def test_phase3_api_persists_classification_and_reruns_on_unit_override(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("BBS_STORAGE_DIR", str(tmp_path / "bbs_p3"))
    client = TestClient(main.app)

    # Drawn in metres (0.3 x 0.45 column + inner stirrup) with $INSUNITS=0
    ents = "\n".join([
        _rect("O1", "ANY", 0, 0, 0.30, 0.45),
        _rect("S1", "ANY", 0.04, 0.04, 0.26, 0.41),
        "0\nTEXT\n5\nT1\n8\nANY\n10\n0.5\n20\n0.2\n40\n0.1\n1\n2L-T8@150 c/c",
    ])
    r_up = client.post(
        "/bbs/analyze",
        files={"file": ("col_p3.dxf", _dxf(ents, insunits=0), "application/dxf")},
        data={"project_name": "P3 Col"},
    )
    assert r_up.status_code == 200
    body = r_up.json()
    pid = body["project"]["id"]
    assert body["project"]["phase"] == 3
    assert (tmp_path / "bbs_p3" / pid / "classification.json").is_file()
    assert body["classification_summary"]["element_count"] == 0

    r_put = client.put(f"/bbs/projects/{pid}", json={"unit_override": "m"})
    assert r_put.status_code == 200
    pbody = r_put.json()
    assert pbody["classification_summary"]["element_type_counts"] == {"column": 1}
    assert pbody["classification_summary"]["associated_candidate_count"] == 1
