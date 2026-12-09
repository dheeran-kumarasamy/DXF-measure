"""
Day 4 hardening guard: /analyze performance budgets.

Guard rules:
1) Relative budget: current median must be <= baseline_median * 1.25.
2) Absolute sanity ceiling: Ground floor median must be <= configured ceiling.

This test skips when canonical files or baseline are unavailable.
"""
from __future__ import annotations

import json
import os
import statistics
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import main


ROOT = Path(__file__).resolve().parents[2]
BASELINE_PATH = Path(os.environ.get("PERF_BASELINE_JSON", str(ROOT / ".baselines" / "perf_day4.json")))

BASE_DXF = os.environ.get("CANONICAL_BASE_DXF", r"C:\Users\230246\Downloads\01. Base Drawing.dxf")
GROUND_DXF = os.environ.get("CANONICAL_GROUND_DXF", r"C:\Users\230246\Downloads\02. Ground Floor.dxf")
SECOND_DXF = os.environ.get("CANONICAL_SECOND_DXF", r"C:\Users\230246\Downloads\04. Second Floor.dxf")

PERF_ITERATIONS = int(os.environ.get("PERF_GUARD_ITERATIONS", "3"))
PERF_WARMUP = int(os.environ.get("PERF_GUARD_WARMUP", "1"))
REL_BUDGET_MULT = float(os.environ.get("PERF_BUDGET_MULTIPLIER", "1.25"))
GROUND_CEILING_SEC = float(os.environ.get("PERF_GROUND_CEILING_SEC", "8.0"))


def _load_baseline() -> dict:
    if not BASELINE_PATH.exists():
        pytest.skip(f"performance baseline missing: {BASELINE_PATH}")
    return json.loads(BASELINE_PATH.read_text(encoding="utf-8"))


def _measure_analyze_median(path: str, iterations: int) -> float:
    if not os.path.exists(path):
        pytest.skip(f"canonical DXF not found: {path}")

    client = TestClient(main.app)

    for _ in range(max(0, PERF_WARMUP)):
        with open(path, "rb") as f:
            resp = client.post(
                "/analyze",
                files={"file": (Path(path).name, f, "application/dxf")},
            )
        assert resp.status_code == 200, resp.text

    samples = []
    for _ in range(max(1, iterations)):
        with open(path, "rb") as f:
            start = time.perf_counter()
            resp = client.post(
                "/analyze",
                files={"file": (Path(path).name, f, "application/dxf")},
            )
            elapsed = time.perf_counter() - start
        assert resp.status_code == 200, resp.text
        samples.append(elapsed)

    return statistics.median(samples)


@pytest.mark.parametrize(
    "label,path",
    [
        ("base", BASE_DXF),
        ("ground", GROUND_DXF),
        ("second", SECOND_DXF),
    ],
)
def test_analyze_runtime_within_relative_budget(label: str, path: str):
    baseline = _load_baseline()
    timings = baseline.get("timings") or {}
    if label not in timings:
        pytest.skip(f"no baseline timing for {label}")

    baseline_median = float(timings[label]["median_sec"])
    allowed = baseline_median * REL_BUDGET_MULT
    current = _measure_analyze_median(path, PERF_ITERATIONS)

    assert current <= allowed, (
        f"{label} analyze regression: current={current:.3f}s "
        f"> allowed={allowed:.3f}s (baseline={baseline_median:.3f}s, x{REL_BUDGET_MULT:.2f})"
    )


@pytest.mark.skipif(not os.path.exists(GROUND_DXF), reason=f"canonical ground DXF not found: {GROUND_DXF}")
def test_ground_runtime_respects_absolute_sanity_ceiling():
    current = _measure_analyze_median(GROUND_DXF, PERF_ITERATIONS)
    assert current <= GROUND_CEILING_SEC, (
        f"ground analyze exceeded absolute ceiling: {current:.3f}s > {GROUND_CEILING_SEC:.3f}s"
    )
