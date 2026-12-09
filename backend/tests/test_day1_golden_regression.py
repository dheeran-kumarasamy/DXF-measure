"""
Day 1 hardening guard: canonical-output invariants.

These tests intentionally lock aggregate extraction outputs for canonical files.
They do not alter measurement logic; they detect drift.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import main


ROOT = Path(__file__).resolve().parents[2]
BASELINES_PRE = ROOT / ".baselines" / "prechange"
BASELINES_POST = ROOT / ".baselines" / "postchange"

BASE_DXF = os.environ.get("CANONICAL_BASE_DXF", r"C:\Users\230246\Downloads\01. Base Drawing.dxf")
GROUND_DXF = os.environ.get("CANONICAL_GROUND_DXF", r"C:\Users\230246\Downloads\02. Ground Floor.dxf")
SECOND_DXF = os.environ.get("CANONICAL_SECOND_DXF", r"C:\Users\230246\Downloads\04. Second Floor.dxf")


def _load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def _summarise_payload(payload: dict) -> dict:
    walls = payload.get("walls") or []
    columns = payload.get("columns") or []
    openings = payload.get("openings") or []

    rc = sum(int(c.get("count", 0) or 0) for c in columns if c.get("type") == "RC Column")
    ms = sum(int(c.get("count", 0) or 0) for c in columns if c.get("type") == "MS Column")
    windows = sum(1 for o in openings if o.get("type") == "window")
    doors = sum(1 for o in openings if o.get("type") == "door")
    gates = sum(1 for o in openings if o.get("type") == "gate")

    wall_groups = [
        {
            "material": g.get("material"),
            "thickness_mm": g.get("thickness_mm"),
            "run_count": g.get("run_count"),
            "total_length_m": g.get("total_length_m"),
        }
        for g in walls
    ]

    return {
        "wall_groups": wall_groups,
        "columns_total": sum(int(c.get("count", 0) or 0) for c in columns),
        "columns_rc": rc,
        "columns_ms": ms,
        "openings_total": len(openings),
        "openings_windows": windows,
        "openings_doors": doors,
        "openings_gates": gates,
    }


def _analyze_file(path: str) -> dict:
    client = TestClient(main.app)
    with open(path, "rb") as f:
        resp = client.post(
            "/analyze",
            files={"file": (Path(path).name, f, "application/dxf")},
        )
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_checked_in_baselines_pre_post_are_aggregate_equal():
    """Regression lock for checked-in golden JSON snapshots."""
    for name in ("01__Base_Drawing.json", "02__Ground_Floor.json", "04__Second_Floor.json"):
        pre = _summarise_payload(_load_json(BASELINES_PRE / name))
        post = _summarise_payload(_load_json(BASELINES_POST / name))
        assert pre == post, f"baseline drift for {name}:\npre={pre}\npost={post}"


@pytest.mark.skipif(not os.path.exists(BASE_DXF), reason=f"canonical base DXF not found: {BASE_DXF}")
def test_canonical_base_invariants():
    """
    Canonical base lock requested in hardening plan:
      - 14 wall runs @ 228.6 mm
      - 12 columns = 10 RC + 2 MS
            - openings stay at the current clustered canonical output
    """
    out = _analyze_file(BASE_DXF)
    s = _summarise_payload(out)

    brick = next((g for g in s["wall_groups"] if g["material"] == "Brickwall"), None)
    assert brick is not None, f"Brickwall group missing: {s['wall_groups']}"
    assert int(brick["run_count"] or 0) == 14
    assert abs(float(brick["thickness_mm"] or 0.0) - 228.6) <= 0.2

    assert s["columns_total"] == 12
    assert s["columns_rc"] == 10
    assert s["columns_ms"] == 2

    # Current repo canon (also locked by existing golden tests):
    # 6 windows + 1 door + 1 other opening; no gate in this file.
    assert s["openings_total"] == 8
    assert s["openings_windows"] == 6
    assert s["openings_doors"] == 1
    assert s["openings_gates"] == 0


@pytest.mark.skipif(not os.path.exists(GROUND_DXF), reason=f"canonical ground DXF not found: {GROUND_DXF}")
def test_canonical_ground_invariants():
    """
    Canonical ground-floor lock requested in hardening plan:
            - Brickwall 13 runs (11 double-line + 1 single-line + 1 short-pier)
            - Thickness ~229 mm
            - Total length around 32.5 m
    """
    out = _analyze_file(GROUND_DXF)
    s = _summarise_payload(out)
    brick = next((g for g in s["wall_groups"] if g["material"] == "Brickwall"), None)

    assert brick is not None, f"Brickwall group missing: {s['wall_groups']}"
    assert int(brick["run_count"] or 0) == 13
    assert abs(float(brick["thickness_mm"] or 0.0) - 229.0) <= 1.0
    assert abs(float(brick["total_length_m"] or 0.0) - 32.486) <= 0.2


@pytest.mark.skipif(not os.path.exists(SECOND_DXF), reason=f"canonical second DXF not found: {SECOND_DXF}")
def test_canonical_second_floor_nonzero_sanity():
    """Third canonical file must stay extractable and non-empty."""
    out = _analyze_file(SECOND_DXF)
    s = _summarise_payload(out)

    assert len(s["wall_groups"]) >= 1
    assert s["columns_total"] >= 1
    assert s["openings_total"] >= 1