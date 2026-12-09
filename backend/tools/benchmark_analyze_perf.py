from __future__ import annotations

import json
import os
import statistics
import sys
import time
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT / "backend"
sys.path.insert(0, str(BACKEND_DIR))

import main


BASE_DXF = os.environ.get("CANONICAL_BASE_DXF", r"C:\Users\230246\Downloads\01. Base Drawing.dxf")
GROUND_DXF = os.environ.get("CANONICAL_GROUND_DXF", r"C:\Users\230246\Downloads\02. Ground Floor.dxf")
SECOND_DXF = os.environ.get("CANONICAL_SECOND_DXF", r"C:\Users\230246\Downloads\04. Second Floor.dxf")

ITERATIONS = int(os.environ.get("PERF_ITERATIONS", "3"))
WARMUP = int(os.environ.get("PERF_WARMUP", "1"))
OUT_PATH = Path(os.environ.get("PERF_BASELINE_OUT", str(ROOT / ".baselines" / "perf_day4.json")))


def _analyze_once(client: TestClient, path: str) -> float:
    with open(path, "rb") as f:
        start = time.perf_counter()
        resp = client.post(
            "/analyze",
            files={"file": (Path(path).name, f, "application/dxf")},
        )
        elapsed = time.perf_counter() - start

    if resp.status_code != 200:
        raise RuntimeError(f"analyze failed for {path}: {resp.status_code} {resp.text}")
    return elapsed


def _bench_file(client: TestClient, name: str, path: str) -> dict | None:
    if not os.path.exists(path):
        print(f"[skip] {name}: not found at {path}")
        return None

    for _ in range(max(0, WARMUP)):
        _analyze_once(client, path)

    samples = [_analyze_once(client, path) for _ in range(max(1, ITERATIONS))]
    median_sec = statistics.median(samples)
    p95_sec = max(samples)
    return {
        "path": path,
        "iterations": len(samples),
        "samples_sec": [round(s, 6) for s in samples],
        "median_sec": round(median_sec, 6),
        "p95_sec": round(p95_sec, 6),
    }


def main_cli() -> int:
    client = TestClient(main.app)

    files = {
        "base": BASE_DXF,
        "ground": GROUND_DXF,
        "second": SECOND_DXF,
    }
    timings = {}
    for label, path in files.items():
        rec = _bench_file(client, label, path)
        if rec is not None:
            timings[label] = rec

    if not timings:
        print("No canonical files found; baseline not written.")
        return 1

    payload = {
        "schema_version": "2026-11-01.day4",
        "budget_policy": {
            "relative_budget_multiplier": 1.25,
            "ground_absolute_ceiling_sec": float(os.environ.get("GROUND_CEILING_SEC", "8.0")),
        },
        "timings": timings,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Wrote baseline: {OUT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main_cli())
