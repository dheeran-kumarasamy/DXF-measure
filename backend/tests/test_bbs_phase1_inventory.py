"""Independent Phase 1 tests for the BBS module (DXF inventory & normalisation).

Uses synthetic ASCII DXF drawings generated in-memory — zero external sample
dependencies and zero coupling to architectural wall-measurement pipelines.
"""
from __future__ import annotations

import math
import os
import sys
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import main
from bbs.adapters import AdapterCandidate, AdapterRegistry
from bbs.dxf_inventory import build_dxf_inventory
from bbs.errors import BBSError
from bbs.models import DXFInventory


def _dxf(
    entities: str,
    *,
    insunits: int | None = 4,
    measurement: int | None = 1,
    dimscale: float | None = None,
    dimlfac: float | None = None,
    layers_table: str = "",
    blocks: str = "",
    acadver: str = "AC1027",
) -> bytes:
    header_parts = [
        "9", "$ACADVER", "1", acadver,
    ]
    if insunits is not None:
        header_parts += ["9", "$INSUNITS", "70", str(insunits)]
    if measurement is not None:
        header_parts += ["9", "$MEASUREMENT", "70", str(measurement)]
    if dimscale is not None:
        header_parts += ["9", "$DIMSCALE", "40", str(dimscale)]
    if dimlfac is not None:
        header_parts += ["9", "$DIMLFAC", "40", str(dimlfac)]

    header_sec = "\n".join(["0", "SECTION", "2", "HEADER", *header_parts, "0", "ENDSEC"])
    tables_sec = ""
    if layers_table:
        tables_sec = (
            "0\nSECTION\n2\nTABLES\n"
            "0\nTABLE\n2\nLAYER\n"
            f"{layers_table}\n"
            "0\nENDTAB\n0\nENDSEC\n"
        )
    blocks_sec = f"0\nSECTION\n2\nBLOCKS\n{blocks}\n0\nENDSEC\n" if blocks else ""
    ent_sec = f"0\nSECTION\n2\nENTITIES\n{entities}\n0\nENDSEC\n0\nEOF\n"
    return f"{header_sec}\n{tables_sec}{blocks_sec}{ent_sec}".encode("utf-8")


def _combined_structural_dxf_bytes() -> bytes:
    """Synthetic multi-entity drawing with non-standard consultant layer names."""
    layers = "\n".join([
        # OFF layer (negative ACI)
        "0\nLAYER\n2\nZ_OFF_NOTES\n70\n0\n62\n-1\n6\nDASHED\n370\n18",
        # Frozen + locked layer with TrueColor (red 0xFF3300 = 16724736)
        "0\nLAYER\n2\nCON_FTG_ALPHA\n70\n5\n62\n5\n420\n16724736\n6\nContinuous\n370\n35",
        # Arbitrary rebar layer
        "0\nLAYER\n2\nXYZ_CUSTOM_REBAR\n70\n0\n62\n3\n6\nContinuous",
    ])

    blocks = "\n".join([
        # Leaf block: column stirrup rectangle on layer "0" with BYBLOCK color (0)
        "0\nBLOCK\n2\nBLK_STIRRUP\n70\n0\n10\n0\n20\n0\n30\n0",
        "0\nLWPOLYLINE\n5\nB1\n8\n0\n62\n0\n90\n4\n70\n1\n"
        "10\n0\n20\n0\n10\n230\n20\n0\n10\n230\n20\n380\n10\n0\n20\n380",
        "0\nCIRCLE\n5\nB2\n8\n0\n62\n1\n10\n40\n20\n40\n40\n8",
        "0\nATTDEF\n5\nB3\n8\n0\n2\nMARK\n3\nBar Mark\n1\nC1\n70\n0\n10\n0\n20\n0",
        "0\nENDBLK",
        # Nested container block referencing BLK_STIRRUP
        "0\nBLOCK\n2\nBLK_COL_GRP\n70\n0\n10\n100\n20\n100\n30\n0",
        "0\nINSERT\n5\nBG1\n8\n0\n62\n0\n2\nBLK_STIRRUP\n10\n100\n20\n100\n41\n1\n42\n1\n50\n90",
        "0\nENDBLK",
        # Anonymous dimension block (must be flagged is_dimension_block=True, not expanded)
        "0\nBLOCK\n2\n*D1\n70\n1\n10\n0\n20\n0",
        "0\nLINE\n5\nDL1\n8\n0\n10\n0\n20\n0\n11\n3000\n21\n0",
        "0\nENDBLK",
        # Cyclic block pair to confirm recursion terminates safely
        "0\nBLOCK\n2\nCYC_A\n70\n0\n10\n0\n20\n0",
        "0\nINSERT\n5\nCA1\n8\n0\n2\nCYC_B\n10\n0\n20\n0",
        "0\nENDBLK",
        "0\nBLOCK\n2\nCYC_B\n70\n0\n10\n0\n20\n0",
        "0\nINSERT\n5\nCB1\n8\n0\n2\nCYC_A\n10\n0\n20\n0",
        "0\nENDBLK",
    ])

    entities = "\n".join([
        # LINE
        "0\nLINE\n5\n10\n8\nXYZ_CUSTOM_REBAR\n10\n0\n20\n0\n11\n4000\n21\n0",
        # LWPOLYLINE with semicircle bulge=1.0 (chord=1000 => R=500 => arc_len = 500*pi)
        "0\nLWPOLYLINE\n5\n11\n8\nXYZ_CUSTOM_REBAR\n90\n2\n70\n0\n43\n12\n"
        "10\n0\n20\n1000\n42\n1.0\n10\n1000\n20\n1000",
        # Legacy R12 POLYLINE -> VERTEX -> SEQEND
        "0\nPOLYLINE\n5\n12\n8\nCON_FTG_ALPHA\n66\n1\n70\n1",
        "0\nVERTEX\n5\n12A\n8\nCON_FTG_ALPHA\n10\n0\n20\n2000\n70\n0",
        "0\nVERTEX\n5\n12B\n8\nCON_FTG_ALPHA\n10\n1500\n20\n2000\n70\n0",
        "0\nVERTEX\n5\n12C\n8\nCON_FTG_ALPHA\n10\n1500\n20\n3500\n70\n0",
        "0\nVERTEX\n5\n12D\n8\nCON_FTG_ALPHA\n10\n0\n20\n3500\n70\n0",
        "0\nSEQEND\n5\n12E\n8\nCON_FTG_ALPHA",
        # Duplicate closed polyline footprint for repeated-pattern detection
        "0\nLWPOLYLINE\n5\n13\n8\nCON_FTG_ALPHA\n90\n4\n70\n1\n"
        "10\n3000\n20\n2000\n10\n4500\n20\n2000\n10\n4500\n20\n3500\n10\n3000\n20\n3500",
        # ARC (0..90 deg, R=200 => length = 100*pi)
        "0\nARC\n5\n14\n8\nXYZ_CUSTOM_REBAR\n10\n500\n20\n500\n40\n200\n50\n0\n51\n90",
        # Two CIRCLEs of same diameter (repeated pattern)
        "0\nCIRCLE\n5\n15\n8\nXYZ_CUSTOM_REBAR\n10\n100\n20\n100\n40\n10",
        "0\nCIRCLE\n5\n16\n8\nXYZ_CUSTOM_REBAR\n10\n250\n20\n100\n40\n10",
        # Nested INSERT with ATTRIBs + SEQEND (layer CON_FTG_ALPHA, ACI=2 yellow)
        "0\nINSERT\n5\n17\n8\nCON_FTG_ALPHA\n62\n2\n66\n1\n2\nBLK_COL_GRP\n10\n2000\n20\n500\n41\n1\n42\n1\n50\n0",
        "0\nATTRIB\n5\n17A\n8\nCON_FTG_ALPHA\n2\nMARK\n1\nC12\n10\n2000\n20\n520\n40\n120\n50\n0\n70\n0",
        "0\nSEQEND\n5\n17B\n8\nCON_FTG_ALPHA",
        # Second direct INSERT of BLK_STIRRUP (repeated block pattern)
        "0\nINSERT\n5\n18\n8\nCON_FTG_ALPHA\n2\nBLK_STIRRUP\n10\n3500\n20\n500",
        "0\nINSERT\n5\n19\n8\nCON_FTG_ALPHA\n2\nBLK_STIRRUP\n10\n5500\n20\n500",
        # Cyclic INSERT (must not infinite-loop)
        "0\nINSERT\n5\n1A\n8\nZ_OFF_NOTES\n2\nCYC_A\n10\n0\n20\n0",
        # TEXT & multi-chunk MTEXT
        "0\nTEXT\n5\n1B\n8\nZ_OFF_NOTES\n10\n100\n20\n4000\n40\n150\n1\n4-T16 BOT",
        "0\nMTEXT\n5\n1C\n8\nZ_OFF_NOTES\n10\n500\n20\n4200\n40\n150\n41\n1000\n3\n{\\fArial;T10@150 c/c\\P\n1\nSTIRRUPS}",
        # DIMENSION referencing *D1 with override text
        "0\nDIMENSION\n5\n1D\n8\nZ_OFF_NOTES\n2\n*D1\n3\nISO-25\n1\n3000 (VERIFY)\n42\n3000\n70\n0\n"
        "10\n0\n20\n-300\n11\n1500\n21\n-300\n13\n0\n23\n0\n14\n3000\n24\n0",
        # Paper space entity (must be separated from model space)
        "0\nTEXT\n5\n1E\n67\n1\n8\nZ_OFF_NOTES\n10\n10\n20\n10\n40\n5\n1\nSHEET TITLE",
        # HATCH
        "0\nHATCH\n5\n1F\n8\nCON_FTG_ALPHA\n2\nAR-CONC\n52\n0\n91\n1\n92\n1\n"
        "10\n0\n20\n0\n10\n300\n20\n0\n10\n300\n20\n300\n10\n0\n20\n300\n75\n0",
        # Unsupported auxiliary entity (counted & warned, not dropped silently)
        "0\nVIEWPORT\n5\n20\n8\nZ_OFF_NOTES",
    ])
    return _dxf(
        entities,
        insunits=4,
        measurement=1,
        dimscale=50.0,
        dimlfac=1.0,
        layers_table=layers,
        blocks=blocks,
    )


def test_inventory_extracts_all_entity_types_layers_blocks_and_patterns():
    inv = build_dxf_inventory(_combined_structural_dxf_bytes(), "combined_test.dxf")

    assert inv.units.status == "confirmed"
    assert inv.units.unit_name == "mm"
    assert inv.units.effective_unit_to_mm == 1.0
    assert any("$DIMSCALE=50" in w for w in inv.warnings)

    # Layers discovered neutrally without hardcoded names
    layer_map = {l.name: l for l in inv.layers}
    assert set(layer_map.keys()) == {"Z_OFF_NOTES", "CON_FTG_ALPHA", "XYZ_CUSTOM_REBAR"}
    assert layer_map["Z_OFF_NOTES"].is_off is True
    assert layer_map["Z_OFF_NOTES"].aci_color == 1
    assert layer_map["CON_FTG_ALPHA"].is_frozen is True
    assert layer_map["CON_FTG_ALPHA"].is_locked is True
    assert layer_map["CON_FTG_ALPHA"].hex_color == "#ff3300"

    # Paper space separated from model space
    assert inv.paper_entity_count == 1
    assert inv.model_entity_count == 15
    assert inv.expanded_entity_count > 0

    # Unsupported entity counted & warned
    assert inv.unsupported_entity_counts == {"VIEWPORT": 1}
    assert any("VIEWPORT=1" in w for w in inv.warnings)

    # Cyclic block warning emitted without hanging
    assert any("Cyclic block reference" in w for w in inv.warnings)

    # Bulge semicircle exact length check (R=500 -> pi * 500 = 1570.796)
    bulge_poly = next(e for e in inv.entities if e.handle == "11")
    assert bulge_poly.geometry["has_bulge"] is True
    assert math.isclose(bulge_poly.geometry["total_length_mm"], math.pi * 500.0, rel_tol=1e-4)
    assert math.isclose(bulge_poly.bbox_mm[1], 500.0, abs_tol=1.0) or math.isclose(
        bulge_poly.bbox_mm[3], 1500.0, abs_tol=1.0
    )

    # Legacy R12 POLYLINE parsed as closed 1500x1500 square
    r12_poly = next(e for e in inv.entities if e.handle == "12")
    assert r12_poly.is_closed is True
    assert r12_poly.geometry["vertex_count"] == 4
    assert math.isclose(r12_poly.geometry["total_length_mm"], 6000.0, abs_tol=0.1)

    # ARC length check (R=200, 90 deg -> 100*pi)
    arc_ent = next(e for e in inv.entities if e.handle == "14")
    assert math.isclose(arc_ent.geometry["sweep_angle_deg"], 90.0, abs_tol=0.01)
    assert math.isclose(arc_ent.geometry["arc_length_mm"], 100.0 * math.pi, rel_tol=1e-4)

    # Nested INSERT ATTRIB + transform + layer/color inheritance
    ins_ent = next(e for e in inv.entities if e.handle == "17")
    assert len(ins_ent.attributes) == 1
    assert ins_ent.attributes[0].tag == "MARK"
    assert ins_ent.attributes[0].value == "C12"

    nested_stirrups = [
        e for e in inv.entities
        if e.space == "block_instance" and e.handle == "B1" and "BLK_COL_GRP@17" in e.block_path
    ]
    assert len(nested_stirrups) == 1
    assert nested_stirrups[0].layer == "CON_FTG_ALPHA"  # inherited from INSERT
    assert nested_stirrups[0].color_source == "byblock"
    assert nested_stirrups[0].effective_hex_color == "#ffff00"  # ACI 2 from INSERT 17
    # BLK_COL_GRP base=(100,100), nested INSERT at (100,100) rot 90°, outer INSERT at (2000,500)
    # => BLK_STIRRUP origin maps to (2000,500); (230, 380) rotated 90° -> (-380, 230) => (1620, 730)
    assert nested_stirrups[0].bbox_mm == [1620.0, 500.0, 2000.0, 730.0]

    # Block metadata flags *D1 as dimension block
    blocks_map = {b.name: b for b in inv.blocks}
    assert blocks_map["*D1"].is_dimension_block is True
    assert blocks_map["*D1"].is_anonymous is True
    assert len(blocks_map["BLK_STIRRUP"].attdefs) == 1

    # MTEXT formatting stripped, lines preserved
    mtext_ent = next(e for e in inv.entities if e.handle == "1C")
    assert mtext_ent.geometry["lines"] == ["T10@150 c/c", "STIRRUPS"]

    # DIMENSION override recorded
    assert inv.dimension_summary.total_count == 1
    assert inv.dimension_summary.with_override_text_count == 1
    dim_ent = next(e for e in inv.entities if e.handle == "1D")
    assert dim_ent.geometry["measurement_mm"] == 3000.0
    assert dim_ent.geometry["override_text"] == "3000 (VERIFY)"

    # Repeated patterns detected
    pat_kinds = {(p.pattern_kind, p.signature): p.count for p in inv.repeated_patterns}
    assert pat_kinds[("block_insert", "block:BLK_STIRRUP")] == 2
    assert pat_kinds[("closed_polyline_shape", "poly:4v:1500x1500mm")] == 2
    assert pat_kinds[("circle_radius", "circle:d20mm")] == 2


@pytest.mark.parametrize(
    ("insunits", "expected_name", "expected_factor"),
    [
        (1, "inches", 25.4),
        (2, "feet", 304.8),
        (4, "mm", 1.0),
        (6, "m", 1000.0),
    ],
)
def test_unit_normalization_confirmed_from_header(insunits, expected_name, expected_factor):
    raw = _dxf("0\nLINE\n5\n1\n8\nL1\n10\n0\n20\n0\n11\n10\n21\n0", insunits=insunits)
    inv = build_dxf_inventory(raw, "units.dxf")
    assert inv.units.status == "confirmed"
    assert inv.units.source == "header_insunits"
    assert inv.units.unit_name == expected_name
    assert math.isclose(inv.units.effective_unit_to_mm, expected_factor, rel_tol=1e-6)
    line = inv.entities[0]
    assert math.isclose(line.geometry["length_mm"], 10.0 * expected_factor, rel_tol=1e-4)


def test_unitless_dxf_never_silently_confirmed():
    # Compact extent (12 units) with $INSUNITS=0 => inferred metres, NOT confirmed
    raw_m = _dxf("0\nLINE\n5\n1\n8\nL1\n10\n0\n20\n0\n11\n12\n21\n0", insunits=0, measurement=1)
    inv_m = build_dxf_inventory(raw_m, "unitless_m.dxf")
    assert inv_m.units.status == "inferred"
    assert inv_m.units.unit_name == "m"
    assert inv_m.units.warnings

    # Ambiguous extent (0.5 units) with $INSUNITS=0 => missing, unit_to_mm is None
    raw_amb = _dxf("0\nLINE\n5\n1\n8\nL1\n10\n0\n20\n0\n11\n0.5\n21\n0", insunits=0, measurement=None)
    inv_amb = build_dxf_inventory(raw_amb, "unitless_missing.dxf")
    assert inv_amb.units.status == "missing"
    assert inv_amb.units.unit_to_mm is None
    assert inv_amb.entities[0].raw_metadata.get("units_unscaled") is True


def test_unit_override_and_scale_override():
    raw = _dxf("0\nLINE\n5\n1\n8\nL1\n10\n0\n20\n0\n11\n5\n21\n0", insunits=4)
    inv = build_dxf_inventory(raw, "override.dxf", unit_override="m", scale_override=2.0)
    assert inv.units.status == "confirmed"
    assert inv.units.source == "user_override"
    assert inv.units.effective_unit_to_mm == 2000.0
    assert inv.entities[0].geometry["length_mm"] == 10000.0
    assert any("overrides DXF header" in w for w in inv.warnings)


def test_far_origin_and_outlier_detection():
    lines = []
    # 12 clustered lines near (5,000,000, 3,000,000)
    for i in range(12):
        y = 3_000_000 + i * 500
        lines.append(f"0\nLINE\n5\nA{i}\n8\nSTR\n10\n5000000\n20\n{y}\n11\n5004000\n21\n{y}")
    # 1 extreme stray outlier near (0, 0)
    lines.append("0\nLINE\n5\nOUT1\n8\nSTR\n10\n0\n20\n0\n11\n100\n21\n0")
    inv = build_dxf_inventory(_dxf("\n".join(lines), insunits=4), "far.dxf")
    cn = inv.coordinate_normalization
    assert cn.far_origin_detected is True
    assert cn.origin_offset_mm == [5_000_000.0, 3_000_000.0]  # derived from inlier cluster
    assert "ent:model:LINE:OUT1" in cn.outlier_entity_uids

    # Without outlier -> far origin offset matches cluster minimum
    inv2 = build_dxf_inventory(_dxf("\n".join(lines[:-1]), insunits=4), "far2.dxf")
    assert inv2.coordinate_normalization.far_origin_detected is True
    assert inv2.coordinate_normalization.origin_offset_mm == [5_000_000.0, 3_000_000.0]
    assert inv2.coordinate_normalization.normalized_bounds_mm == [0.0, 0.0, 4000.0, 5500.0]


def test_adapter_registry_priority_ordering():
    class _DummyAdapter:
        def __init__(self, name: str, priority: int) -> None:
            self.name = name
            self.priority = priority

        def can_handle(self, _inv: DXFInventory) -> bool:
            return True

        def extract(self, _inv: DXFInventory) -> list[AdapterCandidate]:
            return [AdapterCandidate(adapter_name=self.name, kind="demo")]

    reg = AdapterRegistry()
    reg.register(_DummyAdapter("second", priority=20))
    reg.register(_DummyAdapter("first", priority=10))
    inv = build_dxf_inventory(_dxf("0\nLINE\n5\n1\n8\nL\n10\n0\n20\n0\n11\n10\n21\n0"), "a.dxf")
    out = reg.run_all(inv)
    assert [c.adapter_name for c in out] == ["first", "second"]


def test_binary_dxf_rejected_cleanly_when_ezdxf_unavailable(monkeypatch):
    import builtins

    real_import = builtins.__import__

    def _block_ezdxf(name, *args, **kwargs):
        if name == "ezdxf":
            raise ImportError("no ezdxf")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _block_ezdxf)
    with pytest.raises(BBSError) as exc_info:
        build_dxf_inventory(b"AutoCAD Binary DXF\r\n\x1a\x00dummy", "bin.dxf")
    assert exc_info.value.status_code == 422
    assert exc_info.value.code == "bbs_binary_dxf_unsupported"


def test_bbs_phase1_api_lifecycle_and_errors(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("BBS_STORAGE_DIR", str(tmp_path / "bbs_store"))
    client = TestClient(main.app)

    # 415 on non-DXF
    r415 = client.post("/bbs/analyze", files={"file": ("plan.pdf", b"%PDF", "application/pdf")})
    assert r415.status_code == 415
    assert r415.json()["error"]["code"] == "unsupported_media_type"

    # 422 on invalid scale
    r422 = client.post(
        "/bbs/analyze",
        files={"file": ("bad.dxf", _combined_structural_dxf_bytes(), "application/dxf")},
        data={"scale_override": "0"},
    )
    assert r422.status_code == 422
    assert r422.json()["error"]["code"] == "bbs_invalid_scale_override"

    # 400 on malformed UUID, 404 on unknown UUID
    assert client.get("/bbs/projects/not-a-uuid").status_code == 400
    assert client.get("/bbs/projects/00000000-0000-0000-0000-000000000000").status_code == 404

    # Upload unitless drawing -> status = review_required
    unitless_raw = _dxf("0\nLINE\n5\n1\n8\nSTR_BEAM\n10\n0\n20\n0\n11\n6\n21\n0", insunits=0)
    r_up = client.post(
        "/bbs/analyze",
        files={"file": ("beam_unitless.dxf", unitless_raw, "application/dxf")},
        data={"project_name": "Tower A", "notes": "Initial upload"},
    )
    assert r_up.status_code == 200
    body = r_up.json()
    pid = body["project"]["id"]
    assert body["project"]["status"] == "review_required"
    assert body["inventory_summary"]["units"]["status"] == "inferred"
    assert body["entities"] is None

    # Confirm immutable files persisted on disk
    assert (tmp_path / "bbs_store" / pid / "source.dxf").is_file()
    assert (tmp_path / "bbs_store" / pid / "inventory.json").is_file()
    assert (tmp_path / "bbs_store" / pid / "project.json").is_file()

    # List projects
    r_list = client.get("/bbs/projects")
    assert r_list.status_code == 200
    assert any(p["id"] == pid for p in r_list.json()["projects"])

    # Fetch with entity filtering
    r_get = client.get(f"/bbs/projects/{pid}?include_entities=true&layer=STR_BEAM&entity_type=LINE")
    assert r_get.status_code == 200
    gbody = r_get.json()
    assert gbody["entities_filtered"] == 1
    assert gbody["entities"][0]["geometry"]["length_mm"] == 6000.0

    # PUT update confirms unit override + scale override and re-normalizes from source.dxf
    r_put = client.put(
        f"/bbs/projects/{pid}?include_entities=true",
        json={"name": "Tower A Rev1", "unit_override": "m", "scale_override": 1.5, "notes": "Confirmed"},
    )
    assert r_put.status_code == 200
    pbody = r_put.json()
    assert pbody["project"]["name"] == "Tower A Rev1"
    assert pbody["project"]["status"] == "inventory_ready"
    assert pbody["inventory_summary"]["units"]["status"] == "confirmed"
    assert pbody["inventory_summary"]["units"]["source"] == "user_override"
    assert pbody["entities"][0]["geometry"]["length_mm"] == 9000.0
    assert any(a["action"] == "inventory_renormalized" for a in pbody["project"]["audit_history"])
