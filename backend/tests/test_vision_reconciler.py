"""
Tests for the visual reconciliation layer (dxf_renderer + vision_reconciler) and
its additive wiring into /analyze.

All Claude/network calls are mocked. Rendering tests are skipped automatically
when matplotlib is not installed (the feature degrades to status="skipped").
"""
import os
import sys
import copy

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import ParsedDXF, DXFLine, DXFArc
import dxf_renderer
import vision_reconciler
from vision_reconciler import (
    ReconciliationReport,
    ElementAssessment,
    _parse_llm_response,
    _build_geometry_summary,
    reconcile,
)


# ── fixtures ──────────────────────────────────────────────────────────────────

def _line(i, x1, y1, x2, y2, layer="Wall"):
    import math
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    angle = math.degrees(math.atan2(dy, dx)) % 180.0
    return DXFLine(id=i, layer=layer, x1=x1, y1=y1, x2=x2, y2=y2,
                   length=length, angle_deg=angle,
                   mid_x=(x1 + x2) / 2, mid_y=(y1 + y2) / 2)


def _sample_dxf():
    dxf = ParsedDXF(insunits=4, unit_to_mm=1.0)
    # A closed rectangular room outline on a wall layer (4 lines).
    dxf.lines = [
        _line(1, 0, 0, 5000, 0),
        _line(2, 5000, 0, 5000, 4000),
        _line(3, 5000, 4000, 0, 4000),
        _line(4, 0, 4000, 0, 0),
    ]
    dxf.arcs = [DXFArc(layer="Door", cx=1000, cy=0, radius=900)]
    return dxf


def _geometry_result(wall_runs=4, rc=10, ms=0, doors=3, windows=29, gates=1):
    openings = (
        [{"type": "door"} for _ in range(doors)] +
        [{"type": "window"} for _ in range(windows)] +
        [{"type": "gate"} for _ in range(gates)]
    )
    columns = []
    if rc:
        columns.append({"type": "RC Column", "count": rc})
    if ms:
        columns.append({"type": "MS Column", "count": ms})
    return {
        "file": "sample.dxf",
        "source_units": "mm",
        "walls": [{"material": "Brickwall", "thickness_mm": 230, "run_count": wall_runs}],
        "columns": columns,
        "openings": openings,
        "legend": [{"label": "Brickwall"}],
    }


def _llm_reply(walls=4, columns=10, doors=3, windows=29, gates=1, col_missed=None):
    def block(n, missed=None):
        return {"vision_estimate": n, "confidence": "high",
                "possibly_missed": missed or []}
    return {
        "walls": block(walls),
        "columns": block(columns, col_missed),
        "doors": block(doors),
        "windows": block(windows),
        "gates": block(gates),
        "overall_confidence": "high",
        "notes": "",
    }


# ── renderer ──────────────────────────────────────────────────────────────────

@pytest.mark.skipif(not dxf_renderer.RENDERER_AVAILABLE,
                    reason="matplotlib not installed")
def test_render_pdf_returns_bytes():
    out = dxf_renderer.render_dxf_to_pdf(_sample_dxf(), dpi=72)
    assert isinstance(out, bytes)
    assert out[:4] == b"%PDF"


@pytest.mark.skipif(not dxf_renderer.RENDERER_AVAILABLE,
                    reason="matplotlib not installed")
def test_render_png_returns_bytes():
    out = dxf_renderer.render_dxf_to_png(_sample_dxf(), dpi=72)
    assert isinstance(out, bytes)
    assert out[:8] == b"\x89PNG\r\n\x1a\n"


def test_render_falls_back_to_png(monkeypatch):
    """PDF render returning None must trigger the PNG path inside reconcile()."""
    monkeypatch.setattr(vision_reconciler, "RENDERER_AVAILABLE", True)
    monkeypatch.setattr(vision_reconciler, "render_dxf_to_pdf", lambda *a, **k: None)

    png_called = {"hit": False}

    def fake_png(*a, **k):
        png_called["hit"] = True
        return b"\x89PNG\r\n\x1a\nFAKE"

    monkeypatch.setattr(vision_reconciler, "render_dxf_to_png", fake_png)
    monkeypatch.setattr(vision_reconciler, "_call_claude_vision",
                        lambda *a, **k: _llm_reply())

    report = reconcile(_sample_dxf(), _geometry_result())
    assert png_called["hit"] is True
    assert report.render_format == "png"
    assert report.status == "completed"


def test_render_unavailable_returns_skipped(monkeypatch):
    monkeypatch.setattr(vision_reconciler, "RENDERER_AVAILABLE", False)
    report = reconcile(_sample_dxf(), _geometry_result())
    assert report.status == "skipped"
    assert report.error


def test_render_both_none_returns_skipped(monkeypatch):
    monkeypatch.setattr(vision_reconciler, "RENDERER_AVAILABLE", True)
    monkeypatch.setattr(vision_reconciler, "render_dxf_to_pdf", lambda *a, **k: None)
    monkeypatch.setattr(vision_reconciler, "render_dxf_to_png", lambda *a, **k: None)
    report = reconcile(_sample_dxf(), _geometry_result())
    assert report.status == "skipped"


# ── reconcile() fault tolerance + immutability ───────────────────────────────

def test_reconcile_api_error_returns_failed(monkeypatch):
    monkeypatch.setattr(vision_reconciler, "RENDERER_AVAILABLE", True)
    monkeypatch.setattr(vision_reconciler, "render_dxf_to_pdf",
                        lambda *a, **k: b"%PDF-FAKE")

    def boom(*a, **k):
        raise RuntimeError("529 overloaded")

    monkeypatch.setattr(vision_reconciler, "_call_claude_vision", boom)
    report = reconcile(_sample_dxf(), _geometry_result())
    assert report.status == "failed"
    assert report.error
    assert "advisory" in report.advisory_note.lower()


def test_reconcile_does_not_mutate_geometry(monkeypatch):
    monkeypatch.setattr(vision_reconciler, "RENDERER_AVAILABLE", True)
    monkeypatch.setattr(vision_reconciler, "render_dxf_to_pdf",
                        lambda *a, **k: b"%PDF-FAKE")
    monkeypatch.setattr(vision_reconciler, "_call_claude_vision",
                        lambda *a, **k: _llm_reply())

    geom = _geometry_result()
    before = copy.deepcopy(geom)
    reconcile(_sample_dxf(), geom)
    assert geom == before


# ── response mapping ──────────────────────────────────────────────────────────

def test_parse_llm_response_maps_counts():
    geom = _geometry_result(wall_runs=4, rc=10, doors=3, windows=29, gates=1)
    report = _parse_llm_response(_llm_reply(), geom)
    assert report.walls.geometry_count == 4
    assert report.walls.vision_estimate == 4
    assert report.columns.geometry_count == 10
    assert report.windows.geometry_count == 29
    assert report.gates.vision_estimate == 1


def test_discrepancy_flags_severity_high():
    geom = _geometry_result(rc=10)
    missed = [
        {"location": "upper corridor near grid C", "reason": "hatched square"},
        {"location": "lobby", "reason": "hatched square"},
    ]
    report = _parse_llm_response(_llm_reply(columns=12, col_missed=missed), geom)
    assert report.columns.vision_estimate == 12
    assert report.columns.geometry_count == 10
    assert any(f.severity == "high" for f in report.columns.possibly_missed)
    assert any(f.severity == "high" and f.element_type == "column"
               for f in report.discrepancy_flags)


def test_geometry_summary_is_compact_json():
    import json
    summary = _build_geometry_summary(_geometry_result())
    data = json.loads(summary)
    assert data["walls"]["count"] == 4
    assert data["doors"] == 3
    assert data["windows"] == 29
    assert data["columns"]["by_type"]["RC Column"] == 10


# ── /analyze wiring ───────────────────────────────────────────────────────────

_MINIMAL_DXF = """0
SECTION
2
HEADER
9
$INSUNITS
70
4
0
ENDSEC
0
SECTION
2
ENTITIES
0
LINE
8
Wall
10
0.0
20
0.0
11
5000.0
21
0.0
0
LINE
8
Wall
10
5000.0
20
0.0
11
5000.0
21
4000.0
0
ENDSEC
0
EOF
"""


def _client():
    from fastapi.testclient import TestClient
    import main
    return TestClient(main.app)


def test_measure_endpoint_no_reconcile_flag():
    client = _client()
    resp = client.post(
        "/analyze",
        files={"file": ("min.dxf", _MINIMAL_DXF, "application/dxf")},
    )
    assert resp.status_code == 200, resp.text
    assert "reconciliation" not in resp.json()


def test_measure_endpoint_reconcile_true(monkeypatch):
    import main

    fake = ReconciliationReport(
        status="completed", render_format="pdf",
        walls=ElementAssessment(geometry_count=1, vision_estimate=1, confidence="high"),
    )
    monkeypatch.setattr(main, "vision_reconcile", lambda dxf, result: fake)

    client = _client()
    resp = client.post(
        "/analyze",
        data={"reconcile": "true"},
        files={"file": ("min.dxf", _MINIMAL_DXF, "application/dxf")},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert "reconciliation" in body
    assert body["reconciliation"]["status"] == "completed"
    assert "advisory" in body["reconciliation"]["advisory_note"].lower()
    # Existing geometry keys remain present and unchanged.
    for key in ("walls", "columns", "openings", "volume", "reconciliation_warnings"):
        assert key in body
