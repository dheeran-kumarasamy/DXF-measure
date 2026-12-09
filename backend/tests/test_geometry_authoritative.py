"""
Geometry-authoritative build — quarantine the LLM.

Covers: widened RC column angle (steep region, incl. 96.5°), the schedule-text
LLM FALLBACK (offline / fault-isolated / source-tagged), entity-level
reconciliation (dropped column/opening integrity warnings + informational
schedule map that surfaces the unscheduled gate and the equal-totals-unequal-sets
case), and the advisory Brick/Compound positional split. All offline.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import ParsedDXF, DXFHatch, DXFInsert, DXFLine
from column_extractor import classify_column
from llm_engine import parse_schedule_with_llm, _normalise_rows, _extract_json
from reconcile import reconcile, reconcile_schedule
from wall_extractor import split_compound_wall_advisory


# ── widened RC column angle (Task 1) ──────────────────────────────────────────

def test_classify_column_steep_region():
    assert classify_column("ANSI31", 90.0) == "RC Column"
    assert classify_column("ANSI31", 96.5) == "RC Column"     # widened: > 45°
    assert classify_column("ANSI31", 46.0) == "RC Column"
    assert classify_column("ANSI31", 134.0) == "RC Column"
    assert classify_column("ANSI31", 0.0) is None             # flat = Compound Wall
    assert classify_column("ANSI31", 180.0) is None
    assert classify_column("ANSI37", 0.0) == "MS Column"
    assert classify_column("ANSI37", 90.0) == "MS Column"
    assert classify_column("ANSI99", 90.0) is None


# ── LLM restricted to schedule-text fallback (Task 2) ─────────────────────────

def test_schedule_llm_no_key_returns_empty(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert parse_schedule_with_llm(["W1 UPVC Window 0'-6\" 8'-0\" 4'-4\" 02"]) == []


def test_schedule_llm_placeholder_key_returns_empty(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-...")
    assert parse_schedule_with_llm(["anything"]) == []


def test_schedule_llm_empty_input_never_calls():
    assert parse_schedule_with_llm([]) == []
    assert parse_schedule_with_llm(None) == []


def test_normalise_rows_tags_source_and_derives_height():
    rows = _normalise_rows([
        {"name": "W1", "description": "UPVC Window", "sill_mm": 152.4,
         "lintel_mm": 2438.4, "width_mm": 1320.8, "nos": 2},          # height omitted
        {"name": "", "description": "blank dropped"},                  # no name -> dropped
    ])
    assert len(rows) == 1
    assert rows[0]["schedule_source"] == "llm_text_parse"
    assert rows[0]["height_mm"] == 2286.0                              # lintel - sill
    assert rows[0]["nos"] == 2


def test_extract_json_strips_fences():
    assert _extract_json('```json\n{"rows": []}\n```') == {"rows": []}
    assert _extract_json('{"rows": [1]}') == {"rows": [1]}
    assert _extract_json("not json") is None


# ── entity-level reconciliation: integrity warnings (Task 4) ──────────────────

def _dxf_two_rc_columns():
    d = ParsedDXF(); d.unit_to_mm = 25.4
    d.blocks = {"col": [DXFHatch(layer="0", pattern="ANSI31", angle=90.0, verts=[],
                                 thickness_native=9.0, length_native=18.0)]}
    d.inserts = [DXFInsert(layer="0", block_name="col", x=0, y=0, rotation=0.0),
                 DXFInsert(layer="0", block_name="col", x=10, y=0, rotation=0.0)]
    return d


def test_reconcile_clean_when_all_columns_reported():
    d = _dxf_two_rc_columns()
    cols = [{"type": "RC Column", "block_name": "col", "count": 2}]
    assert reconcile(d, None, [], [], cols, []) == []


def test_reconcile_flags_dropped_column():
    d = _dxf_two_rc_columns()
    cols = [{"type": "RC Column", "block_name": "col", "count": 1}]   # one dropped
    warns = reconcile(d, None, [], [], cols, [])
    assert any("Columns" in w for w in warns)


def test_reconcile_flags_dropped_opening():
    d = ParsedDXF(); d.unit_to_mm = 25.4
    d.block_arcs = {"gate": [50.0, 49.0]}
    d.inserts = [DXFInsert(layer="0", block_name="gate", x=0, y=0)]   # 1 physical opening
    warns = reconcile(d, None, [], [], [], [])                        # output has none
    assert any("Openings" in w for w in warns)
    # output includes the gate -> clean
    assert reconcile(d, None, [], [], [], [{"type": "gate"}]) == []


# ── entity-level reconciliation: informational schedule map (Task 4) ──────────

def test_reconcile_schedule_surfaces_gate_and_masking():
    schedule = [{"name": "W1", "description": "Window", "width_mm": 1320.8, "nos": 2}]
    openings = [{"type": "window", "name": "W1"},
                {"type": "gate", "measured_width_mm": 6442.7, "block": "g"}]  # unscheduled
    sr = reconcile_schedule(openings, schedule)
    assert any(r["name"] == "W1" for r in sr["scheduled_not_drawn"])   # 1 of 2 drawn
    assert any(o["type"] == "gate" for o in sr["drawn_not_scheduled"]) # the gate
    assert sr["totals_equal_sets_differ"] is True                      # 2 == 2 but sets differ
    assert sr["clean"] is False


def test_reconcile_schedule_clean():
    schedule = [{"name": "W1", "description": "Window", "width_mm": 1000, "nos": 1}]
    openings = [{"type": "window", "name": "W1"}]
    sr = reconcile_schedule(openings, schedule)
    assert sr["clean"] is True
    assert sr["scheduled_not_drawn"] == [] and sr["drawn_not_scheduled"] == []


# ── advisory Brick/Compound split (Task 3) ────────────────────────────────────

def _brick_group():
    return [{
        "material": "Brickwall", "thickness_mm": 228.6, "classification_source": "legend",
        "run_count": 3, "total_length_mm": 6000.0, "total_length_m": 6.0, "segment_count": 3,
        "runs": [
            {"material": "Brickwall", "thickness_mm": 228.6, "total_length_mm": 1000.0,
             "mid_x_mm": 0.0, "mid_y_mm": 0.0},
            {"material": "Brickwall", "thickness_mm": 228.6, "total_length_mm": 2000.0,
             "mid_x_mm": 10.0, "mid_y_mm": 0.0},
            {"material": "Brickwall", "thickness_mm": 228.6, "total_length_mm": 3000.0,
             "mid_x_mm": 5000.0, "mid_y_mm": 5000.0},                 # peripheral
        ],
    }]


def test_advisory_split_fires_with_legend_evidence():
    legend = {("ANSI31", "flat"): {"label": "Compound Wall", "role": "wall"},
              ("ANSI32", "flat"): {"label": "Brickwall", "role": "wall"}}
    out = split_compound_wall_advisory(_brick_group(), legend)
    mats = {g["material"]: g for g in out}
    assert "Compound Wall" in mats
    assert mats["Compound Wall"]["classification_source"] == "thickness+position(advisory)"
    assert mats["Compound Wall"]["advisory"] is True
    assert mats["Compound Wall"]["run_count"] == 1
    # the most-peripheral run (3000) became Compound; totals preserved
    assert abs(mats["Compound Wall"]["total_length_mm"] - 3000.0) < 0.1
    assert abs(mats["Brickwall"]["total_length_mm"] - 3000.0) < 0.1   # 1000 + 2000
    assert abs(sum(g["total_length_mm"] for g in out) - 6000.0) < 0.1


def test_advisory_split_noop_without_legend_compound():
    legend = {("ANSI32", "flat"): {"label": "Brickwall", "role": "wall"}}   # no compound
    out = split_compound_wall_advisory(_brick_group(), legend)
    assert not any(g["material"] == "Compound Wall" for g in out)


def test_advisory_split_noop_without_legend():
    assert not any(g["material"] == "Compound Wall"
                   for g in split_compound_wall_advisory(_brick_group(), None))
