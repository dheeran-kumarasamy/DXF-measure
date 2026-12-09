"""
Regression tests for windows bounded by columns (wall↔column / column↔column).

Bug: windows packed against, or sandwiched between, embedded RC columns were
dropped — clustering fused glazing lines + bridging face lines into oversized
zero-width blobs (rejected ``line_exceeds_max_window_width``), and the boundary
model only accepted wall↔wall gaps.

Fix: a column footprint edge is a valid opening jamb.  Windows are seeded from
detected wall gaps (which already break at wall↔column and column↔column
openings) and single glazing lines bounded by a column face are handled
explicitly rather than via the blanket ``single_line_no_gap_match`` reject.

The first group of tests is synthetic and always runs.  The final group runs
against the reference plan (``03. First Floor.dxf``) when it is available and
regression-protects the exact six windows from the acceptance criteria.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import DXFLine, ParsedDXF
from opening_extractor import extract_openings


def _line(lid, layer, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    return DXFLine(
        id=lid,
        layer=layer,
        x1=x1,
        y1=y1,
        x2=x2,
        y2=y2,
        length=math.hypot(dx, dy),
        angle_deg=math.degrees(math.atan2(dy, dx)) % 180.0,
        mid_x=(x1 + x2) / 2.0,
        mid_y=(y1 + y2) / 2.0,
    )


def _glazing_box(start_id, x_face_a, x_face_b, y0, y1, layer="IC_doors & windows"):
    """Four vertical glazing lines spanning a vertical-wall opening (native units)."""
    xs = [x_face_a, x_face_a + (x_face_b - x_face_a) * 0.38,
          x_face_a + (x_face_b - x_face_a) * 0.62, x_face_b]
    return [_line(start_id + i, layer, x, y0, x, y1) for i, x in enumerate(xs)]


def _column(cx_mm, cy_mm, w_mm, h_mm, ctype="RC Column"):
    return {
        "type": ctype,
        "block_name": "col",
        "width_mm": w_mm,
        "height_mm": h_mm,
        "count": 1,
        "instances": [{"x_mm": cx_mm, "y_mm": cy_mm, "rot_deg": 0.0}],
    }


# ── Synthetic: wall↔column opening ──────────────────────────────────────────

def test_window_recovered_wall_to_column_gap():
    """A 610 mm window whose lower jamb is an embedded column is recovered."""
    u = 25.4
    # Vertical wall faces at x=0 and x=9 (native) ≈ 228.6 mm apart.
    members = _glazing_box(10, 0.0, 9.0, -16469.0, -16445.0)  # 24 native ≈ 609.6 mm tall
    dxf = ParsedDXF()
    dxf.unit_to_mm = u
    dxf.lines = list(members)
    dxf.inserts = []
    dxf.block_arcs = {}

    # Wall gap (vertical) at the window location; one jamb is a column.
    gap = {
        "id": "G7",
        "axis_angle_deg": 90.0,
        "x1_mm": 0.0, "y1_mm": -16469.0 * u,
        "x2_mm": 0.0, "y2_mm": -16445.0 * u,
        "width_mm": 609.6,
    }
    cols = [_column(114.3, (-16469.0 * u) - 305.0, 228.6, 457.2)]  # column just below

    openings = extract_openings(dxf, schedule=[], wall_gaps=[gap], columns=cols)
    wins = [o for o in openings if o.get("type") == "window"]
    assert len(wins) == 1
    assert wins[0]["gap_id"] == "G7"
    assert abs(wins[0]["width_mm"] - 609.6) < 1.0
    assert wins[0]["confidence"] == "high"


# ── Synthetic: long bridging face line no longer fuses two windows ───────────

def test_two_stacked_windows_not_fused_by_bridge_line():
    """
    Two collinear windows on one wall, joined by a long bridging face line that
    exceeds MAX_WINDOW_MM, must both be emitted (not dropped as one oversized
    blob).  This is the column-stack collapse scenario.
    """
    u = 25.4
    a = _glazing_box(10, 0.0, 9.0, -16469.0, -16445.0)   # window A
    b = _glazing_box(20, 0.0, 9.0, -16157.0, -16133.0)   # window B (≈ 7900 mm away)
    bridge = _line(99, "IC_doors & windows", 0.0, -16469.0, 0.0, -16133.0)  # >8 m face line
    dxf = ParsedDXF()
    dxf.unit_to_mm = u
    dxf.lines = a + b + [bridge]
    dxf.inserts = []
    dxf.block_arcs = {}

    gaps = [
        {"id": "G7", "axis_angle_deg": 90.0,
         "x1_mm": 0.0, "y1_mm": -16469.0 * u, "x2_mm": 0.0, "y2_mm": -16445.0 * u,
         "width_mm": 609.6},
        {"id": "G10", "axis_angle_deg": 90.0,
         "x1_mm": 0.0, "y1_mm": -16157.0 * u, "x2_mm": 0.0, "y2_mm": -16133.0 * u,
         "width_mm": 609.6},
    ]
    cols = [_column(114.3, (-16300.0 * u), 228.6, 457.2)]  # column between the two

    openings = extract_openings(dxf, schedule=[], wall_gaps=gaps, columns=cols)
    wins = [o for o in openings if o.get("type") == "window"]
    gap_ids = sorted(w.get("gap_id") for w in wins)
    assert gap_ids == ["G10", "G7"], gap_ids
    assert all(abs(w["width_mm"] - 609.6) < 1.0 for w in wins)


# ── Synthetic: single line bounded by one column, other end open ────────────

def test_single_line_one_open_end_specific_reason():
    """
    A single glazing line abutting a column on one end but with the other end
    unbounded must be rejected with a *specific* reason, never the blanket
    ``single_line_no_gap_match``.
    """
    u = 25.4
    line = _line(1, "IC_doors & windows", 27680.0, -16438.0, 27741.3, -16438.0)
    wall = _line(2, "IC_wall", 27000.0, -16400.0, 27500.0, -16400.0)
    dxf = ParsedDXF()
    dxf.unit_to_mm = u
    dxf.lines = [line, wall]
    dxf.inserts = []
    dxf.block_arcs = {}

    # RC column whose right face is at the line's left end.
    cols = [_column(27665.0, -16438.0, 30.0, 18.0)]

    openings, dbg = extract_openings(
        dxf, schedule=[], wall_gaps=[], columns=cols, return_debug=True)
    wins = [o for o in openings if o.get("type") == "window"]
    assert len(wins) == 0
    reasons = {d["reason"] for d in dbg["window_candidates"] if d["status"] == "rejected"}
    assert "single_line_no_gap_match" not in reasons
    assert any(r == "single_line_open_end_unbounded" for r in reasons)


# ── Reference plan: the exact six recovered windows ─────────────────────────

import pytest  # noqa: E402

SAMPLE_DIR = os.environ.get("DXF_SAMPLE_DIR", r"C:\Users\230246\Downloads")
FIRST_FLOOR = os.environ.get(
    "FIRST_FLOOR_DXF", os.path.join(SAMPLE_DIR, "03. First Floor.dxf"))

requires_first_floor = pytest.mark.skipif(
    not os.path.exists(FIRST_FLOOR),
    reason=f"first-floor reference DXF not found: {FIRST_FLOOR}",
)

# (cx_mm, cy_mm, width_mm) — the six windows that were previously dropped.
SIX_RECOVERED = [
    (695288, -418077, 610),
    (695288, -410609, 610),
    (700495, -415295, 1829),
    (700495, -405542, 2821),
    (699161, -403789, 2438),
    (702203, -407066, 3189),
]


def _run_first_floor():
    from dxf_parser import parse_dxf
    from wall_extractor import is_wall_layer, derive_wall_gaps
    from column_extractor import extract_columns

    dxf = parse_dxf(FIRST_FLOOR)
    u = dxf.unit_to_mm
    wall_lines = [l for l in dxf.lines if is_wall_layer(l.layer)]
    cols = extract_columns(dxf)
    gaps = derive_wall_gaps(wall_lines, unit_to_mm=u)
    openings, dbg = extract_openings(
        dxf, schedule=[], wall_gaps=gaps, wall_lines=wall_lines,
        columns=cols, return_debug=True)
    return openings, dbg


@requires_first_floor
def test_first_floor_all_ten_windows_emitted():
    openings, _ = _run_first_floor()
    wins = [o for o in openings if o.get("type") == "window"]
    assert len(wins) == 10, f"expected 10 plan windows, got {len(wins)}"


@requires_first_floor
@pytest.mark.parametrize("cx,cy,width", SIX_RECOVERED)
def test_first_floor_recovered_window(cx, cy, width):
    openings, _ = _run_first_floor()
    wins = [o for o in openings if o.get("type") == "window"]
    match = [
        w for w in wins
        if math.hypot(w["x_mm"] - cx, w["y_mm"] - cy) <= 60.0
        and abs(w["width_mm"] - width) <= 25.0
    ]
    assert match, (
        f"missing recovered window near ({cx},{cy}) w≈{width}; "
        f"got {[(w['x_mm'], w['y_mm'], w['width_mm']) for w in wins]}"
    )


@requires_first_floor
def test_first_floor_four_existing_windows_unchanged():
    openings, _ = _run_first_floor()
    wins = [o for o in openings if o.get("type") == "window"]
    for gid, width in [("G9", 609.6), ("G11", 609.6), ("G12", 2476.5), ("G26", 609.6)]:
        match = [w for w in wins if w.get("gap_id") == gid]
        assert match, f"existing window {gid} missing"
        assert abs(match[0]["width_mm"] - width) <= 1.0


@requires_first_floor
def test_first_floor_no_column_fusion_rejections():
    """Acceptance criterion 4: zero ``line_exceeds_max_window_width`` rejections."""
    _, dbg = _run_first_floor()
    bad = [d for d in dbg["window_candidates"]
           if d["status"] == "rejected" and d["reason"] == "line_exceeds_max_window_width"]
    assert not bad, f"unexpected column-fusion rejections: {bad}"
    # Every remaining rejection must carry a meaningful (non-empty) reason.
    for d in dbg["window_candidates"]:
        if d["status"] == "rejected":
            assert d["reason"], "rejection without a reason"
