"""
Regression tests against the real sample DXFs (the prompt's acceptance set).

The drawings live outside the repo, so these tests read them from
$DXF_SAMPLE_DIR (default: the user's Downloads folder) and skip cleanly when
the files are absent — they validate locally without committing ~1.4 MB of
binaries or breaking CI.

Binding acceptance (from the task):
  * 01 Base Drawing -> 13 walls (11 double-line + 2 single-line), no composite.
  * ported extractor == reference implementation on every file (faithful port).
  * m³ -> ft³ uses 35.3147.
"""
import os, sys, importlib.util
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from dxf_parser import parse_dxf
from wall_extractor import extract_wall_primitives, build_wall_records
from material_profile import DEFAULT_PROFILE

SAMPLE_DIR = os.environ.get("DXF_SAMPLE_DIR", r"C:\Users\230246\Downloads")
BASE   = os.path.join(SAMPLE_DIR, "01. Base Drawing.dxf")
GROUND = os.path.join(SAMPLE_DIR, "02. Ground Floor.dxf")
FIRST  = os.path.join(SAMPLE_DIR, "03. First Floor.dxf")

# tests/ -> backend/ -> repo root, where reference/ lives
_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_REF_PATH = os.path.join(_REPO_ROOT, "reference", "corrected_wall_extractor.py")


def _reference():
    spec = importlib.util.spec_from_file_location("ref_wall", _REF_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _ported(path):
    d = parse_dxf(path)
    wl = [l for l in d.lines
          if "wall" in l.layer.lower() and "elev" not in l.layer.lower()]
    prims = extract_wall_primitives(wl, unit_to_mm=d.unit_to_mm)
    recs = build_wall_records(prims, DEFAULT_PROFILE, d.unit_to_mm)
    return d, prims, recs


requires_base = pytest.mark.skipif(not os.path.exists(BASE),
                                   reason=f"sample DXFs not found in {SAMPLE_DIR}")


@requires_base
def test_base_drawing_13_walls():
    _, prims, recs = _ported(BASE)
    doubles = [p for p in prims if p.kind == "double-line"]
    singles = [p for p in prims if p.kind == "single-line"]
    piers = [p for p in prims if p.kind == "short-pier"]

    # 11 double-line + 2 single-line (unchanged) + 1 recovered short pier (v10 Change 5)
    assert len(doubles) == 11
    assert len(singles) == 2
    assert len(piers) == 1
    assert len(prims) == 14

    # the two single-line walls: canted bay (~3558) and isolated left wall (~1944)
    s_mm = sorted(round(p.length_native * 25.4) for p in singles)
    assert any(abs(v - 1944) <= 30 for v in s_mm)
    assert any(abs(v - 3558) <= 30 for v in s_mm)

    # the old composite (10,134 mm) must be gone -> split into ~6629 + ~3505
    lens = [round(p.length_native * 25.4) for p in prims]
    assert max(lens) < 9000, "no composite 10,134 mm entry should remain"
    assert any(abs(v - 6629) <= 30 for v in lens)
    assert any(abs(v - 3505) <= 30 for v in lens)

    # every double-line wall is ~228.6 mm thick
    for p in doubles:
        assert abs(p.thickness_native * 25.4 - 228.6) <= 5


@requires_base
def test_first_floor_two_thickness_groups():
    if not os.path.exists(FIRST):
        pytest.skip("First Floor sample missing")
    _, prims, _ = _ported(FIRST)
    thicks = {round(p.thickness_native * 25.4) for p in prims}
    assert any(abs(t - 228) <= 5 for t in thicks)   # Brickwall
    assert any(abs(t - 114) <= 5 for t in thicks)   # ~114.3 unclassified
    # per-wall lengths reported individually (more than two records)
    assert len(prims) > 2


@requires_base
def test_first_floor_recovers_west_pier_between_g10_g11():
    if not os.path.exists(FIRST):
        pytest.skip("First Floor sample missing")

    d, prims, _ = _ported(FIRST)
    u = d.unit_to_mm

    # The missing pier's outer face in the handoff is line_id=9 (570.9 mm).
    # Regression guard: line 9 must be consumed by a double-line wall primitive
    # with a plausible short-pier length (~570.9 mm) and 9" thickness.
    carriers = [p for p in prims if 9 in (p.line_ids or [])]
    assert carriers, "line_id=9 should be consumed by some wall primitive"

    best = min(carriers, key=lambda p: abs(p.length_native * u - 570.9))
    assert best.kind == "double-line"
    assert abs(best.length_native * u - 570.9) <= 25.0
    assert abs(best.thickness_native * u - 228.6) <= 5.0


@requires_base
@pytest.mark.parametrize("path", [BASE, GROUND, FIRST])
def test_ported_matches_reference(path):
    if not os.path.exists(path):
        pytest.skip(f"{path} missing")
    ref = _reference()
    rs = ref.summary(path)
    _, prims, _ = _ported(path)
    dbl = sum(1 for p in prims if p.kind == "double-line")
    sgl = sum(1 for p in prims if p.kind == "single-line")
    pier = sum(1 for p in prims if p.kind == "short-pier")
    # The faithful-port guarantee holds for the original two paths; v10 Change 5
    # ADDS short piers (a strict superset), so total = reference + piers.
    assert dbl == rs["double_line"]
    assert sgl == rs["single_line"]
    assert len(prims) == rs["wall_count"] + pier
    # ft³ sanity: 1 m³ = 35.3147 ft³
    if rs["gross_volume_m3"] > 0:
        assert abs(rs["gross_volume_ft3"] / rs["gross_volume_m3"] - 35.3147) < 0.1
