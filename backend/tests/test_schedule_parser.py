"""
Tests for schedule-based opening heights (height = lintel − sill) and for the
parser picking up TEXT / MTEXT schedule cells.
"""
import os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from schedule_parser import parse_opening_heights
from dxf_parser import parse_dxf


# ── schedule_parser heuristics ───────────────────────────────────────────────

def test_same_line_sill_and_lintel():
    lines = ["WINDOW SCHEDULE", "SILL LEVEL 900", "LINTEL LEVEL 2100"]
    r = parse_opening_heights(lines)
    assert r["sill_level_mm"] == 900
    assert r["lintel_level_mm"] == 2100
    assert r["height_mm"] == 1200
    assert r["source"] == "schedule"


def test_label_then_value_in_adjacent_cells():
    # label and number split across cells (table reading order)
    lines = ["SILL LEVEL", "900", "LINTEL LEVEL", "2100"]
    r = parse_opening_heights(lines)
    assert r["height_mm"] == 1200


def test_no_schedule_returns_none():
    r = parse_opening_heights(["GROUND FLOOR PLAN", "SCALE 1:100"])
    assert r["source"] == "none"
    assert r["height_mm"] is None


def test_implausible_numbers_ignored():
    # a tag like "W1" or a year must not be taken as a level
    lines = ["SILL LEVEL W1", "SILL LEVEL 750", "LINTEL LEVEL 2250"]
    r = parse_opening_heights(lines)
    assert r["sill_level_mm"] == 750
    assert r["height_mm"] == 1500


def test_lintel_not_above_sill_yields_no_height():
    lines = ["SILL LEVEL 2100", "LINTEL LEVEL 900"]
    r = parse_opening_heights(lines)
    assert r["height_mm"] is None


# ── parser picks up TEXT + MTEXT and orders them ─────────────────────────────

def _pair(c, v):
    return f"{c}\n{v}\n"

def _text(kind, x, y, s):
    return _pair(0, kind) + _pair(8, "Schedule") + _pair(10, x) + _pair(20, y) + _pair(1, s)


def test_parser_collects_text_and_mtext_in_reading_order():
    dxf = _pair(0, "SECTION") + _pair(2, "HEADER") + _pair(9, "$INSUNITS") + _pair(70, 4) + _pair(0, "ENDSEC")
    dxf += _pair(0, "SECTION") + _pair(2, "ENTITIES")
    # deliberately out of order; parser must sort top→bottom, left→right
    dxf += _text("TEXT", 10, 100, "LINTEL LEVEL 2100")
    dxf += _text("MTEXT", 10, 200, "SILL LEVEL 900")
    dxf += _text("TEXT", 0, 300, "WINDOW SCHEDULE")
    dxf += _pair(0, "ENDSEC") + _pair(0, "EOF")

    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(dxf); path = f.name
    d = parse_dxf(path); os.unlink(path)

    assert d.mtext[0] == "WINDOW SCHEDULE"        # highest y first
    assert d.mtext[1] == "SILL LEVEL 900"
    assert d.mtext[2] == "LINTEL LEVEL 2100"

    r = parse_opening_heights(d.mtext)
    assert r["height_mm"] == 1200
