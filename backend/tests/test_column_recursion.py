"""
Nested-INSERT column recursion (the grid-container fix). Synthetic tests prove
the recursive walk, hatch-less-leaf skipping, orphan exclusion and de-dup; the
file-based acceptance asserts the ground-truth RC/MS counts (skips if the sample
DXFs are absent) and prints RC=<n> MS=<n> + centroids per the task.
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import parse_dxf, ParsedDXF, DXFHatch, DXFInsert
from column_extractor import extract_columns, resolve_columns


def _hatch(pattern, angle, cx, cy, w, h):
    return DXFHatch(layer="0", pattern=pattern, angle=angle, verts=[], cx=cx, cy=cy,
                    width=w, height=h, thickness_native=min(w, h), length_native=max(w, h))


def _container_dxf():
    d = ParsedDXF(); d.unit_to_mm = 25.4
    d.blocks = {
        "colblk":    [_hatch("ANSI31", 90, 100.0, 50.0, 9, 18)],     # RC column block
        "container": [_hatch("ANSI31", 90, 200.0, 60.0, 15, 9)],     # 1 column drawn DIRECTLY
        "bubble":    [],                                              # hatch-less grid tag
    }
    d.block_base = {"colblk": (0.0, 0.0), "container": (0.0, 0.0), "bubble": (0.0, 0.0)}
    d.block_inserts = {"container": [
        DXFInsert(layer="0", block_name="colblk", x=10.0, y=0.0),
        DXFInsert(layer="0", block_name="colblk", x=300.0, y=0.0),
        DXFInsert(layer="0", block_name="bubble", x=0.0, y=500.0),   # skipped (no hatch)
    ]}
    d.inserts = [DXFInsert(layer="0", block_name="container", x=1000.0, y=2000.0)]
    return d


def test_recurses_into_nested_container():
    cols = extract_columns(_container_dxf())
    total = sum(c["count"] for c in cols)
    # 2 nested colblk + 1 direct container hatch; the hatch-less bubble is skipped
    assert total == 3
    assert all(c["type"] == "RC Column" for c in cols)


def test_hatchless_leaf_skipped():
    cols = extract_columns(_container_dxf())
    # no column should originate from the 'bubble' block
    assert not any(c["block_name"] == "bubble" for c in cols)


def test_orphan_block_definition_not_counted():
    d = ParsedDXF(); d.unit_to_mm = 25.4
    d.blocks = {"placed": [_hatch("ANSI31", 90, 100.0, 50.0, 9, 18)],
                "orphan": [_hatch("ANSI31", 90, 100.0, 50.0, 9, 18)]}
    d.block_base = {"placed": (0.0, 0.0), "orphan": (0.0, 0.0)}
    d.inserts = [DXFInsert(layer="0", block_name="placed", x=0.0, y=0.0)]   # orphan never placed
    cols = extract_columns(d)
    assert sum(c["count"] for c in cols) == 1
    assert not any(c["block_name"] == "orphan" for c in cols)


def test_dedup_same_world_centroid():
    d = ParsedDXF(); d.unit_to_mm = 25.4
    d.blocks = {"c": [_hatch("ANSI31", 90, 0.0, 0.0, 9, 18)]}
    d.block_base = {"c": (0.0, 0.0)}
    # two identical model-space placements -> one column after de-dup
    d.inserts = [DXFInsert(layer="0", block_name="c", x=5.0, y=5.0),
                 DXFInsert(layer="0", block_name="c", x=5.0, y=5.0)]
    assert len(resolve_columns(d)) == 1


def test_widened_96_5_is_rc_via_recursion():
    d = ParsedDXF(); d.unit_to_mm = 25.4
    d.blocks = {"c": [_hatch("ANSI31", 96.5, 0.0, 0.0, 9, 9)]}
    d.block_base = {"c": (0.0, 0.0)}
    d.inserts = [DXFInsert(layer="0", block_name="c", x=0.0, y=0.0)]
    cols = extract_columns(d)
    assert sum(c["count"] for c in cols if c["type"] == "RC Column") == 1


# ── file-based acceptance (skips if samples absent) ───────────────────────────

_DL = r"C:\Users\230246\Downloads"
_CASES = [
    ("04. Second Floor.dxf", 9, 0),
    ("01.Base Drawing (With Measurement).dxf", 10, 2),
    ("01. Base Drawing.dxf", 10, 2),
]


@pytest.mark.parametrize("fn,exp_rc,exp_ms", _CASES)
def test_sample_column_counts(fn, exp_rc, exp_ms):
    path = os.path.join(os.environ.get("DXF_SAMPLE_DIR", _DL), fn)
    if not os.path.exists(path):
        pytest.skip(f"{fn} not found")
    leaves = resolve_columns(parse_dxf(path))
    rc = sum(1 for L in leaves if L["type"] == "RC Column")
    ms = sum(1 for L in leaves if L["type"] == "MS Column")
    print(f"\n{fn}: RC={rc} MS={ms}")
    for L in leaves:
        print(f"  {L['type']:9} @({L['x_mm']/1000:.2f},{L['y_mm']/1000:.2f})m {L['block_name']}")
    assert (rc, ms) == (exp_rc, exp_ms)
