"""
Fix Prompt v2 — legend reading (Fix 4), wall-material grouping (Fix 5),
positional opening-schedule parsing (Fix 6), geometry-based openings (Fix 2),
block-ARC capture, and hardened reconciliation.

Synthetic-geometry unit tests + a skippable integration test on the real base
drawing asserting the v2 acceptance bar.
"""
import os, sys, tempfile
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import parse_dxf, DXFHatch, DXFLine, DXFInsert, ParsedDXF
from legend_extractor import extract_legend, classify_material, legend_to_list
from schedule_parser import parse_opening_schedule, feet_inches_to_mm
from wall_extractor import group_walls_by_material
from opening_extractor import extract_openings
from reconcile import reconcile


def _swatch(cx, cy, pattern, angle):
    return DXFHatch(layer="0", pattern=pattern, angle=angle, verts=[],
                    cx=cx, cy=cy, width=42.0, height=22.0,
                    thickness_native=22.0, length_native=42.0)


def _line(lid, x1, y1, x2, y2, layer="Window"):
    import math
    return DXFLine(id=lid, layer=layer, x1=x1, y1=y1, x2=x2, y2=y2,
                   length=math.hypot(x2 - x1, y2 - y1),
                   angle_deg=math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180,
                   mid_x=(x1 + x2) / 2, mid_y=(y1 + y2) / 2)


# ── Fix 4: legend reading ────────────────────────────────────────────────────

def test_legend_extraction_and_roles():
    # 6 swatches stacked at x=1000, labels just to the right at the same rows.
    pats = [("ANSI32", 0, "Brickwall"), ("AR-CONC", 120, "Concrete Wall"),
            ("ANSI33", 0, "Stone Wall"), ("ANSI31", 90, "RC Column"),
            ("ANSI31", 0, "Compound Wall"), ("ANSI37", 0, "MS Column")]
    hatches, texts = [], []
    for i, (pat, ang, label) in enumerate(pats):
        cy = -100.0 - i * 36
        hatches.append(_swatch(1000.0, cy, pat, ang))
        texts.append((1050.0, cy + 4, label))      # label to the right, same row
        texts.append((3000.0, cy + 2, "Plan note"))  # far plan text (distractor)
    lm = extract_legend(hatches, texts)
    assert lm is not None and len(lm) == 6
    assert lm[("ANSI32", "flat")]["label"] == "Brickwall"
    assert lm[("ANSI31", "steep")]["label"] == "RC Column"
    assert lm[("ANSI31", "steep")]["role"] == "column"
    assert lm[("ANSI31", "flat")]["label"] == "Compound Wall"
    assert lm[("ANSI31", "flat")]["role"] == "wall"
    assert lm[("AR-CONC", "steep")]["label"] == "Concrete Wall"


def test_classify_material_region_dual_use():
    lm = {("ANSI31", "steep"): {"label": "RC Column", "role": "column"},
          ("ANSI31", "flat"): {"label": "Compound Wall", "role": "wall"}}
    assert classify_material("ANSI31", 96.5, lm)["label"] == "RC Column"   # steep
    assert classify_material("ANSI31", 0, lm)["label"] == "Compound Wall"  # flat
    assert classify_material("ANSI99", 0, lm) is None


def test_no_legend_returns_none():
    assert extract_legend([], []) is None


# ── Fix 6: schedule grid + imperial parsing ──────────────────────────────────

def test_feet_inches_separator_not_negative():
    # the hyphen in 0'-6" is a separator, not a minus sign
    assert abs(feet_inches_to_mm("0'-6\"") - 152.4) < 0.1
    assert abs(feet_inches_to_mm("4'-4\"") - 1320.8) < 0.1
    assert abs(feet_inches_to_mm("8'-0\"") - 2438.4) < 0.1
    assert feet_inches_to_mm("") == 0.0


def test_parse_opening_schedule_grid():
    # title, header row, two data rows as positioned cells
    cols = {"Name": 0, "Description": 80, "Sill": 160, "Lintel": 220, "Width": 280, "Nos": 340}
    texts = [(0, 0, "Opening Schedule")]
    for name, x in cols.items():
        texts.append((x, -30, name))
    row1 = {"Name": "W1", "Description": "UPVC Window", "Sill": "0'-6\"",
            "Lintel": "8'-0\"", "Width": "4'-4\"", "Nos": "02"}
    row2 = {"Name": "D1", "Description": "Flush Door", "Sill": "0'-0\"",
            "Lintel": "8'-0\"", "Width": "4'-0\"", "Nos": "01"}
    for col, val in row1.items():
        texts.append((cols[col], -60, val))
    for col, val in row2.items():
        texts.append((cols[col], -90, val))
    # a plan tag far to the right on a row's Y must NOT pollute the grid
    texts.append((5000, -60, "W1"))

    rows = parse_opening_schedule(texts)
    assert len(rows) == 2
    w1 = next(r for r in rows if r["name"] == "W1")
    assert w1["description"] == "UPVC Window"
    assert abs(w1["sill_mm"] - 152.4) < 0.1
    assert abs(w1["height_mm"] - 2286.0) < 0.1     # 8'0" - 0'6"
    assert abs(w1["width_mm"] - 1320.8) < 0.1
    assert w1["nos"] == 2


# ── Fix 5: wall grouping ─────────────────────────────────────────────────────

def test_group_walls_by_material():
    records = [
        {"material": "Brickwall", "thickness_mm": 228.6, "total_length_mm": 1000,
         "classification_source": "profile"},
        {"material": "Brickwall", "thickness_mm": 228.6, "total_length_mm": 2000,
         "classification_source": "profile"},
        {"material": "114mm wall (material not classified)", "thickness_mm": 114.3,
         "total_length_mm": 500, "classification_source": "thickness_only"},
    ]
    legend = {("ANSI32", "flat"): {"label": "Brickwall", "role": "wall"}}
    groups = group_walls_by_material(records, legend)
    by_mat = {g["material"]: g for g in groups}
    assert by_mat["Brickwall"]["run_count"] == 2
    assert by_mat["Brickwall"]["total_length_mm"] == 3000
    assert by_mat["Brickwall"]["classification_source"] == "legend"   # legend-confirmed
    assert by_mat["114mm wall (material not classified)"]["classification_source"] == "thickness_only"
    # deterministic order: longest first
    assert groups[0]["material"] == "Brickwall"


# ── Fix 2: geometry openings ─────────────────────────────────────────────────

def test_block_arc_capture():
    def p(c, v): return f"{c}\n{v}\n"
    dxf = (p(0, "SECTION") + p(2, "HEADER") + p(9, "$INSUNITS") + p(70, "1") + p(0, "ENDSEC")
           + p(0, "SECTION") + p(2, "BLOCKS")
           + p(0, "BLOCK") + p(2, "Door 4'") + p(0, "ARC") + p(40, "42.0") + p(0, "ENDBLK")
           + p(0, "BLOCK") + p(2, "gate") + p(0, "ARC") + p(40, "50.0")
           + p(0, "ARC") + p(40, "49.0") + p(0, "ENDBLK")
           + p(0, "ENDSEC")
           + p(0, "SECTION") + p(2, "ENTITIES") + p(0, "INSERT") + p(2, "Door 4'")
           + p(10, "5") + p(20, "5") + p(0, "ENDSEC") + p(0, "EOF"))
    with tempfile.NamedTemporaryFile("w", suffix=".dxf", delete=False) as f:
        f.write(dxf); path = f.name
    d = parse_dxf(path); os.unlink(path)
    assert d.block_arcs.get("Door 4'") == [42.0]
    assert sorted(d.block_arcs.get("gate")) == [49.0, 50.0]


def test_openings_window_cluster_and_door():
    dxf = ParsedDXF(); dxf.unit_to_mm = 25.4
    # one window symbol = 3 nearby lines spanning ~48" (1219 mm)
    dxf.lines = [_line(0, 0, 0, 48, 0), _line(1, 0, 2, 48, 2), _line(2, 0, 4, 10, 4)]
    # a door block placed via INSERT, leaf radius 42" -> 1066.8 mm
    dxf.block_arcs = {"Door 4'": [42.0]}
    dxf.inserts = [DXFInsert(layer="A-Door", block_name="Door 4'", x=100, y=100, scale_x=-1.0)]
    schedule = [{"name": "D1", "description": "Flush Door", "sill_mm": 0.0,
                 "lintel_mm": 2438.4, "width_mm": 1219.2, "height_mm": 2438.4, "nos": 1}]
    ops = extract_openings(dxf, schedule)
    wins = [o for o in ops if o["type"] == "window"]
    doors = [o for o in ops if o["type"] == "door"]
    assert len(wins) == 1                       # clustered, not 3 lines
    assert len(doors) == 1
    assert doors[0]["mirrored"] is True         # xscale < 0
    assert doors[0]["height_mm"] == 2438.4      # from schedule (lintel - sill)
    assert doors[0]["name"] == "D1"


def test_window_cluster_not_typed_as_door():
    # a window-layer symbol whose width is near a Door row must stay a window
    dxf = ParsedDXF(); dxf.unit_to_mm = 25.4
    dxf.lines = [_line(0, 0, 0, 48, 0), _line(1, 0, 2, 48, 2)]  # ~1219 mm
    schedule = [{"name": "D1", "description": "Flush Door", "sill_mm": 0.0,
                 "lintel_mm": 2438.4, "width_mm": 1219.2, "height_mm": 2438.4, "nos": 1}]
    ops = extract_openings(dxf, schedule)
    assert all(o["type"] != "door" for o in ops)
    assert ops[0]["type"] == "window"


# ── reconciliation ───────────────────────────────────────────────────────────

def test_reconcile_clean_and_mismatch():
    # Entity-level reconcile: integrity warnings only (no totals-based opening
    # check). Schedule-vs-geometry shortfalls now live in reconcile_schedule.
    from reconcile import reconcile_schedule
    dxf = ParsedDXF(); dxf.unit_to_mm = 25.4
    schedule = [{"name": "W1", "description": "Window", "sill_mm": 0, "lintel_mm": 2000,
                 "width_mm": 1000, "height_mm": 2000, "nos": 2}]
    # No DXF entities here, so nothing can be "dropped" -> integrity is clean.
    assert reconcile(dxf, None, schedule, [], [], [{"type": "window", "name": "W1"}]) == []
    # The shortfall (1 drawn of Nos 2) surfaces in the informational schedule map.
    sr = reconcile_schedule([{"type": "window", "name": "W1"}], schedule)
    assert any(r["name"] == "W1" for r in sr["scheduled_not_drawn"])
    assert sr["clean"] is False


# ── Integration on the real base drawing (skips if absent) ───────────────────

_BASE = [r"C:\Users\230246\Downloads\01.Base Drawing (With Measurement).dxf",
         r"C:\Users\230246\Downloads\01. Base Drawing.dxf",
         os.environ.get("BASE_DXF", "")]


def _base():
    for p in _BASE:
        if p and os.path.exists(p):
            return p
    return None


@pytest.mark.skipif(_base() is None, reason="base drawing DXF not found")
def test_integration_v2_base():
    from wall_extractor import extract_wall_primitives, build_wall_records, is_wall_layer
    from material_profile import DEFAULT_PROFILE, extract_hatch_walls
    from column_extractor import extract_columns
    from volume_calculator import calculate_net_volume

    def run():
        d = parse_dxf(_base()); u = d.unit_to_mm
        lm = extract_legend(d.hatches, d.texts)
        wl = [l for l in d.lines if is_wall_layer(l.layer)]
        recs = build_wall_records(extract_wall_primitives(wl, unit_to_mm=u), DEFAULT_PROFILE, u)
        recs += extract_hatch_walls(d.hatches, DEFAULT_PROFILE, u,
                                    exclude_materials={r["material"] for r in recs}, legend_map=lm)
        walls = group_walls_by_material(recs, lm)
        cols = extract_columns(d)
        sched = parse_opening_schedule(d.texts)
        ops = extract_openings(d, sched)
        vol = calculate_net_volume(walls, ops, 3353.0)
        return lm, walls, cols, sched, ops, vol

    lm, walls, cols, sched, ops, vol = run()
    rc = sum(c["count"] for c in cols if c["type"] == "RC Column")
    ms = sum(c["count"] for c in cols if c["type"] == "MS Column")

    # legend learned (6 entries incl. the dual-use ANSI31 pair)
    assert lm and len(lm) == 6
    # walls grouped; v10 Change 3 — Compound Wall IS now recovered as its own group
    assert any(g["material"] == "Brickwall" for g in walls)
    assert any(g["material"] == "Compound Wall" for g in walls)
    # columns recovered (Fix 1 maintained)
    assert rc == 10 and ms == 2
    # schedule (Fix 6)
    assert len(sched) == 7
    assert all(r["height_mm"] > 0 for r in sched)
    # openings deterministic + clustered (not 29 per-line) + heights from schedule
    assert 0 < len(ops) <= 12
    assert any(o.get("height_source") == "schedule" for o in ops)
    assert vol.gross_total_m3 > 0

    # determinism: identical output across runs
    lm2, walls2, cols2, sched2, ops2, vol2 = run()
    assert vol2.gross_total_m3 == vol.gross_total_m3
    assert len(ops2) == len(ops) and len(walls2) == len(walls)
