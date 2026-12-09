"""
Legend reader (Fix 4).

Architectural drawings often embed a legend: a vertical column of small, uniform
HATCH swatches, each beside a TEXT label naming the material. Reading it lets the
app learn a material map from the drawing itself instead of relying solely on a
hard-coded profile.

The learned map keys on (PATTERN, angle_region) so that ANSI31's dual use is
disambiguated: 'steep' (45<angle<135) → RC Column, 'flat' → Compound Wall.

Returns None when no legend is found; the caller then falls back to the saved /
default profile (never an error).
"""
from __future__ import annotations


def _region(angle: float) -> str:
    a = angle % 180.0
    return "steep" if 45 < a < 135 else "flat"


def _stdev(xs):
    n = len(xs)
    if n < 2:
        return 0.0
    m = sum(xs) / n
    return (sum((x - m) ** 2 for x in xs) / n) ** 0.5


def _find_swatch_cluster(hatches, x_tol=30.0, min_count=4, uniformity=0.2):
    """
    Find the vertical column of uniform swatch hatches (the legend).

    Groups hatches by centroid X; among groups with >= min_count, picks the one
    whose swatch sizes are most uniform (low size variation) — this rejects plan
    hatches that happen to share an X but vary in length.
    """
    buckets: dict = {}
    for h in hatches or []:
        cx = getattr(h, "cx", 0.0)
        w = getattr(h, "width", 0.0) or 0.0
        ht = getattr(h, "height", 0.0) or 0.0
        if w <= 0 or ht <= 0:
            continue
        key = round(cx / x_tol)
        buckets.setdefault(key, []).append(h)

    best = None
    best_score = None
    for key, group in buckets.items():
        if len(group) < min_count:
            continue
        ws = [g.width for g in group]
        hs = [g.height for g in group]
        mw = sum(ws) / len(ws)
        mh = sum(hs) / len(hs)
        if mw <= 0 or mh <= 0:
            continue
        cv = _stdev(ws) / mw + _stdev(hs) / mh   # size variation
        if cv > uniformity:
            continue
        # prefer the most uniform, then the largest group
        score = (cv, -len(group))
        if best_score is None or score < best_score:
            best_score = score
            best = group
    return best


def _nearest_label(swatch, texts, y_tol=20.0):
    """The label for a swatch: a TEXT at ~the same Y, to the right, nearest in X."""
    cx, cy = getattr(swatch, "cx", 0.0), getattr(swatch, "cy", 0.0)
    best = None
    best_key = None
    for x, y, t in texts:
        if abs(y - cy) > y_tol:
            continue
        if x < cx:                      # label sits to the right of the swatch
            continue
        # The legend label is the text immediately beside the swatch: nearest in
        # X first (plan text elsewhere on the row is far right), then nearest row.
        key = (round(x - cx, 1), abs(y - cy))
        if best_key is None or key < best_key:
            best_key = key
            best = t
    return best


def extract_legend(hatches, texts, x_tol=30.0, y_tol=20.0):
    """
    Learn {(PATTERN, region): {label, pattern, angle, role}} from swatch hatches
    + text labels. Returns None when no legend swatch cluster is found.
    """
    cluster = _find_swatch_cluster(hatches, x_tol=x_tol)
    if not cluster:
        return None

    legend_map: dict = {}
    for sw in sorted(cluster, key=lambda h: -getattr(h, "cy", 0.0)):
        label = _nearest_label(sw, texts, y_tol=y_tol)
        if not label:
            continue
        pat = (getattr(sw, "pattern", "") or "").upper()
        if not pat:
            continue
        ang = float(getattr(sw, "angle", 0.0) or 0.0)
        role = "column" if "column" in label.lower() else "wall"
        legend_map[(pat, _region(ang))] = {
            "label": label, "pattern": pat, "angle": round(ang, 2), "role": role,
        }
    return legend_map or None


def classify_material(pattern: str, angle: float, legend_map) -> dict | None:
    """
    Return the legend entry for a hatch's (pattern, angle), or None.

    Exact (pattern, region) match first — this resolves ANSI31's dual use cleanly
    (steep→RC Column, flat→Compound Wall). Falls back to same-pattern when only
    one region exists for that pattern.
    """
    if not legend_map:
        return None
    p = (pattern or "").upper()
    region = _region(float(angle or 0.0))
    if (p, region) in legend_map:
        return legend_map[(p, region)]
    same = [v for (pp, _rr), v in legend_map.items() if pp == p]
    return same[0] if len(same) == 1 else None


def legend_to_list(legend_map) -> list:
    """Serialisable view of the learned legend for the API response."""
    if not legend_map:
        return []
    out = [
        {"pattern": v["pattern"], "angle": v["angle"], "region": region,
         "material": v["label"], "role": v["role"]}
        for (pat, region), v in legend_map.items()
    ]
    out.sort(key=lambda e: (e["role"], e["material"]))
    return out
