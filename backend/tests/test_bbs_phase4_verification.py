"""Independent Phase 4 tests for BBS verification workflow, audit history, and approval gate."""
from __future__ import annotations

import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import main


def _dxf(entities: str, *, insunits: int = 4) -> bytes:
    return (
        f"0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1027\n9\n$INSUNITS\n70\n{insunits}\n0\nENDSEC\n"
        f"0\nSECTION\n2\nENTITIES\n{entities}\n0\nENDSEC\n0\nEOF\n"
    ).encode("utf-8")


def _rect(handle: str, layer: str, x0: float, y0: float, x1: float, y1: float) -> str:
    return (
        f"0\nLWPOLYLINE\n5\n{handle}\n8\n{layer}\n90\n4\n70\n1\n"
        f"10\n{x0}\n20\n{y0}\n10\n{x1}\n20\n{y0}\n10\n{x1}\n20\n{y1}\n10\n{x0}\n20\n{y1}"
    )


def test_verification_edits_manual_add_conflict_resolution_and_approval_gate(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("BBS_STORAGE_DIR", str(tmp_path / "bbs_p4"))
    client = TestClient(main.app)

    # Synthetic drawing with:
    # - Unitless ($INSUNITS=0) -> blocker: units_unconfirmed
    # - Beam B1 (no floor header -> blocker: incomplete_elements)
    # - Bar text missing cutting dimensions ("4-T16 BOT B1" -> blocker: missing_reinforcement_details)
    # - Unassociated bar ("2-T12 TOP" far away -> blocker: unassociated_reinforcement)
    # - Ambiguous note ("CHECK STIRRUPS AS PER SITE" -> blocker: unresolved_ambiguous_annotations)
    # - Conflicting bar annotations for B1 BM-01 -> blocker: unresolved_conflicts
    ents = "\n".join([
        _rect("B1_OUT", "STR", 0, 0, 3000, 300),
        "0\nTEXT\n5\nB1_LBL\n8\nSTR\n10\n200\n20\n400\n40\n100\n1\nBEAM B1 300x450",
        "0\nTEXT\n5\nC_MISS\n8\nSTR\n10\n200\n20\n150\n40\n100\n1\nB1 4-T16 BOT",
        "0\nTEXT\n5\nORPH\n8\nSTR\n10\n15000\n20\n15000\n40\n100\n1\n2-T12 TOP L=2400mm",
        "0\nTEXT\n5\nAMB\n8\nSTR\n10\n500\n20\n900\n40\n100\n1\nCHECK STIRRUPS AS PER SITE",
        "0\nTEXT\n5\nCF1\n8\nSTR\n10\n1000\n20\n150\n40\n100\n1\nB1 BM-01 3-T16 L=3200mm",
        "0\nTEXT\n5\nCF2\n8\nSTR\n10\n1400\n20\n150\n40\n100\n1\nB1 BM-01 3-T20 L=3200mm",
    ])

    r_up = client.post(
        "/bbs/analyze",
        files={"file": ("verify_test.dxf", _dxf(ents, insunits=0), "application/dxf")},
        data={"project_name": "Verify Tower"},
    )
    assert r_up.status_code == 200
    body = r_up.json()
    pid = body["project"]["id"]
    assert body["approval_readiness"]["can_approve"] is False
    blocker_codes = {b["code"] for b in body["approval_readiness"]["blockers"]}
    assert "units_unconfirmed" in blocker_codes
    assert "unresolved_conflicts" in blocker_codes
    assert "unresolved_ambiguous_annotations" in blocker_codes

    # Attempt premature approval -> 422 bbs_approval_blocked
    r_block = client.put(f"/bbs/projects/{pid}", json={"status": "approved"})
    assert r_block.status_code == 422
    assert r_block.json()["error"]["code"] == "bbs_approval_blocked"

    # Step 1: confirm unit_override = 'mm'
    r1 = client.put(f"/bbs/projects/{pid}", json={"unit_override": "mm"})
    assert r1.status_code == 200
    d1 = r1.json()
    b1_el = next(e for e in d1["classification"]["elements"] if e["mark"] == "B1")
    cands = d1["extraction"]["candidates"]
    miss_cand = next(c for c in cands if (c["raw_text"] or "") == "B1 4-T16 BOT")
    orph_cand = next(c for c in cands if (c["raw_text"] or "") == "2-T12 TOP L=2400mm")
    cf_cands = [c for c in cands if c.get("bar_mark") == "BM-01"]
    conflict_ids = [cf["id"] for cf in d1["extraction"]["conflicts"] if not cf["resolved"]]
    amb_uids = [a["uid"] for a in d1["extraction"]["ambiguous_annotations"] if not a["resolved"]]

    # Cannot approve a candidate that still lacks mandatory cutting dimensions
    r_cant = client.put(
        f"/bbs/projects/{pid}",
        json={"candidate_actions": [{"id": miss_cand["id"], "action": "approve"}]},
    )
    assert r_cant.status_code == 422
    assert r_cant.json()["error"]["code"] == "bbs_missing_mandatory_fields"

    # Step 2: Resolve all blockers cleanly in one atomic patch
    r2 = client.put(
        f"/bbs/projects/{pid}",
        json={
            "element_updates": [
                {"id": b1_el["id"], "floor_level": "GF", "status": "confirmed", "note": "Confirmed on framing plan"}
            ],
            "candidate_updates": [
                {
                    "id": miss_cand["id"],
                    "dimensions_mm": {"total_length_mm": 3500.0},
                    "status": "confirmed",
                    "note": "Span + anchorage checked",
                },
                {
                    "id": orph_cand["id"],
                    "element_id": b1_el["id"],
                    "status": "confirmed",
                    "note": "Assigned manually to B1",
                },
            ],
            "candidate_actions": [
                {"id": cf_cands[0]["id"], "action": "approve", "note": "Confirmed per revised R1"},
                {"id": cf_cands[1]["id"], "action": "reject", "note": "Superseded callout"},
            ],
            "conflict_resolutions": [
                {"id": cid, "resolved": True, "resolution_note": "Checked R1 sheet"} for cid in conflict_ids
            ],
            "ambiguous_resolutions": [
                {"uid": uid, "resolved": True, "resolution_note": "Informational site note"} for uid in amb_uids
            ],
            "manual_candidates": [
                {
                    "element_id": b1_el["id"],
                    "bar_mark": "ST-M1",
                    "diameter_mm": 8.0,
                    "quantity": 20,
                    "spacing_mm": 150.0,
                    "stirrup_legs": 2,
                    "role": "stirrup",
                    "shape_hint": "rectangular_stirrup",
                    "dimensions_mm": {"width_mm": 220.0, "depth_mm": 370.0},
                    "note": "Added missing stirrups",
                }
            ],
        },
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["approval_readiness"]["can_approve"] is True
    assert d2["approval_readiness"]["rejected_candidate_count"] == 1
    assert any(c["representation"] == "manual" for c in d2["extraction"]["candidates"])

    # Step 3: Final approval now succeeds!
    r_app = client.put(f"/bbs/projects/{pid}", json={"status": "approved"})
    assert r_app.status_code == 200
    assert r_app.json()["project"]["status"] == "approved"

    # Audit trail preserves edits, manual add, resolution, and approval
    actions = {a["action"] for a in r_app.json()["project"]["audit_history"]}
    assert "candidate_edited" in actions
    assert "manual_candidate_added" in actions
    assert "candidate_reject" in actions
    assert "conflict_resolved" in actions
    assert "ambiguous_resolved" in actions
    assert "bbs_approved" in actions

    # Step 4: Editing after approval automatically revokes approval back to review_required!
    r_rev = client.put(
        f"/bbs/projects/{pid}",
        json={
            "candidate_updates": [
                {"id": miss_cand["id"], "quantity": 5, "note": "Late revision"}
            ]
        },
    )
    assert r_rev.status_code == 200
    assert r_rev.json()["project"]["status"] == "review_required"
    assert any(a["action"] == "approval_revoked_on_edit" for a in r_rev.json()["project"]["audit_history"])

    # Source reference traceability retained after manual edit
    updated_miss = next(c for c in r_rev.json()["extraction"]["candidates"] if c["id"] == miss_cand["id"])
    assert any(r["uid"] == "ent:model:TEXT:C_MISS" for r in updated_miss["source_refs"])
    assert len(updated_miss["verification_history"]) >= 2
