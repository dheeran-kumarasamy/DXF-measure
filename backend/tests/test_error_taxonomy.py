import os
import sys

from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main
from dxf_parser import ParsedDXF


def _dummy_dxf_bytes() -> bytes:
    return b"0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n"


def test_analyze_rejects_non_dxf_with_named_error_code():
    client = TestClient(main.app)
    resp = client.post(
        "/analyze",
        files={"file": ("plan.txt", b"not a dxf", "text/plain")},
    )

    assert resp.status_code == 415
    body = resp.json()
    assert body["error"]["code"] == "unsupported_media_type"
    assert body["detail"] == "Only .dxf files are supported"


def test_analyze_no_wall_geometry_has_named_error_code(monkeypatch):
    def fake_parse(_path):
        dxf = ParsedDXF(insunits=4, unit_to_mm=1.0)
        dxf.lines = []
        dxf.polylines = []
        dxf.hatches = []
        dxf.texts = []
        dxf.inserts = []
        dxf.arcs = []
        dxf.circles = []
        return dxf

    monkeypatch.setattr(main, "parse_dxf", fake_parse)

    client = TestClient(main.app)
    resp = client.post(
        "/analyze",
        files={"file": ("empty.dxf", _dummy_dxf_bytes(), "application/dxf")},
    )

    assert resp.status_code == 422
    body = resp.json()
    assert body["error"]["code"] == "no_wall_geometry"
    assert "wall layer" in body["detail"].lower()


def test_compare_missing_analyze_result_has_named_error_code():
    client = TestClient(main.app)
    resp = client.post("/compare", json={})

    assert resp.status_code == 400
    body = resp.json()
    assert body["error"]["code"] == "missing_analyze_result"


def test_compare_invalid_json_body_has_named_error_code():
    client = TestClient(main.app)
    resp = client.post(
        "/compare",
        data="not-json",
        headers={"content-type": "application/json"},
    )

    assert resp.status_code == 400
    body = resp.json()
    assert body["error"]["code"] == "invalid_json_body"


def test_compare_unexpected_error_preserves_cors_headers_for_www_planohub(monkeypatch):
    def boom(_analyze_result):
        raise AttributeError("'list' object has no attribute 'get'")

    monkeypatch.setattr(main, "build_geometry_payload", boom)
    client = TestClient(main.app)
    resp = client.post(
        "/compare",
        json={"analyze_result": {"walls": []}},
        headers={"Origin": "https://www.planohub.in"},
    )

    assert resp.status_code == 500
    assert resp.json()["error"]["code"] == "compare_failed"
    assert resp.headers.get("access-control-allow-origin") in (
        "https://www.planohub.in",
        "*",
    )


def test_compare_timeout_returns_504_with_cors_headers(monkeypatch):
    import asyncio

    async def slow_to_thread(*_args, **_kwargs):
        raise asyncio.TimeoutError()

    monkeypatch.setattr(main.asyncio, "to_thread", slow_to_thread)
    client = TestClient(main.app)
    resp = client.post(
        "/compare",
        json={"analyze_result": {"walls": []}},
        headers={"Origin": "https://www.planohub.in"},
    )

    assert resp.status_code == 504
    assert resp.json()["error"]["code"] == "compare_timeout"
    assert resp.headers.get("access-control-allow-origin") in (
        "https://www.planohub.in",
        "*",
    )
