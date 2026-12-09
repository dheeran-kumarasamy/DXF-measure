#!/usr/bin/env python3
"""
Corrected wall measurement for the DWG/DXF tool (v3 dual-path, Path B).

Validated against 01__Base_Drawing.dxf, which the original tool measured as
7 walls / 33.0 m. Manual CAD count was 13 walls (excl. compound wall).

Root causes of the mismatch, all fixed here:

  1. GROUPING INFLATED LENGTHS / CUT THE COUNT.
     Collinear segments were summed into composite "walls" (e.g. 6,629 + 3,505
     reported as one 10,134 mm wall), so individual walls read too long and the
     count dropped. -> Each detected run is now reported separately.

  2. max(face) OVER-MEASURED AT CORNERS.
     Length was taken as the longer (outer) face. Since manual measurement is
     along one face, both faces (and the centreline) are now reported so the
     number matches whichever face is measured.

  3. ONLY DOUBLE-LINE, SAME-LAYER WALLS WERE DETECTED  <-- the missing walls.
     The original rule "a wall is two parallel lines on the Wall layer" missed:
       * single-line walls  (one face only, e.g. the 1,944 mm left wall)
       * single-line bay/feature outlines (a canted bay drawn as 6 single
         segments, open at the window).
     -> Added single-line detection: unpaired wall-layer segments are chained
        by shared/near endpoints into wall features; fragments below
        MIN_WALL_MM (door jambs, jogs) are dropped.

  4. Broken m3->ft3 conversion fixed (1 m3 = 35.3147 ft3).

Dependency-free group-code reader; runs without ezdxf.
"""
import math, json, sys
from collections import defaultdict

# ---- tunables ----
IN_TO_MM       = 25.4
M3_TO_FT3      = 35.3147
ANGLE_TOL_DEG  = 2.0      # parallelism tolerance
THICK_MIN_IN   = 3.0      # wall thickness band (inches)  ~75 mm
THICK_MAX_IN   = 14.0     #                                ~360 mm
OVERLAP_FACTOR = 1.2      # double-line overlap must exceed 1.2 x thickness
MIN_FACE_IN    = 18.0     # ignore lines shorter than this as wall faces
MIN_WALL_MM    = 600.0    # drop single-line features shorter than this (jambs)
CHAIN_GAP_MM   = 1200.0   # join single-line segments within this gap into one feature
DEFAULT_THK_MM = 228.6    # profile thickness applied to single-line walls


# ---------- DXF parsing ----------
def _tokens(path):
    raw = open(path, "r", errors="replace").read().split("\n")
    out, i = [], 0
    while i + 1 < len(raw):
        try:
            out.append((int(raw[i].strip()), raw[i + 1].rstrip("\r")))
        except ValueError:
            pass
        i += 2
    return out

def _entities_section(toks):
    cur, buf = None, []
    i = 0
    while i < len(toks):
        c, v = toks[i]
        if c == 0 and v == "SECTION":
            cur = toks[i + 1][1].strip(); buf = []; i += 2; continue
        if c == 0 and v == "ENDSEC":
            if cur == "ENTITIES": return buf
            cur = None
        elif cur == "ENTITIES":
            buf.append((c, v))
        i += 1
    return buf

def _lines(path):
    out, cur = [], None
    for c, v in _entities_section(_tokens(path)):
        if c == 0:
            if cur and cur["t"] == "LINE": out.append(cur)
            cur = {"t": v}
        elif cur is not None:
            cur.setdefault(c, v)
    if cur and cur["t"] == "LINE": out.append(cur)
    geo = []
    for e in out:
        x1, y1 = float(e.get(10, 0)), float(e.get(20, 0))
        x2, y2 = float(e.get(11, 0)), float(e.get(21, 0))
        geo.append(dict(layer=e.get(8, "").strip(), x1=x1, y1=y1, x2=x2, y2=y2,
                        L=math.hypot(x2 - x1, y2 - y1),
                        ang=math.degrees(math.atan2(y2 - y1, x2 - x1)) % 180,
                        mx=(x1 + x2) / 2, my=(y1 + y2) / 2))
    return geo


# ---------- geometry helpers ----------
def _is_wall(l):
    lay = l["layer"].lower()
    return "wall" in lay and "elev" not in lay         # substring match, exclude elevation

def _parallel(a, b):
    d = abs(a["ang"] - b["ang"]) % 180
    return min(d, 180 - d) <= ANGLE_TOL_DEG

def _perp(a, b):
    dx, dy = a["x2"] - a["x1"], a["y2"] - a["y1"]
    n = math.hypot(dx, dy)
    return 1e9 if n == 0 else abs((b["mx"] - a["x1"]) * (-dy / n) + (b["my"] - a["y1"]) * (dx / n))

def _overlap(a, b):
    dx, dy = a["x2"] - a["x1"], a["y2"] - a["y1"]
    n = math.hypot(dx, dy)
    if n == 0: return 0.0
    ux, uy = dx / n, dy / n
    pr = lambda x, y: (x - a["x1"]) * ux + (y - a["y1"]) * uy
    a0, a1 = sorted([pr(a["x1"], a["y1"]), pr(a["x2"], a["y2"])])
    b0, b1 = sorted([pr(b["x1"], b["y1"]), pr(b["x2"], b["y2"])])
    return max(0.0, min(a1, b1) - max(a0, b0))

def _seg_gap(a, b):
    pa = [(a["x1"], a["y1"]), (a["x2"], a["y2"])]
    pb = [(b["x1"], b["y1"]), (b["x2"], b["y2"])]
    return min(math.hypot(p[0] - q[0], p[1] - q[1]) for p in pa for q in pb)


# ---------- extraction ----------
def extract_walls(path):
    L = _lines(path)
    faces = [i for i in range(len(L)) if _is_wall(L[i]) and L[i]["L"] >= MIN_FACE_IN]
    walls, used = [], set()

    # PATH B-1: double-line walls (parallel face pairs)
    pairs = []
    for x in range(len(faces)):
        for y in range(x + 1, len(faces)):
            i, j = faces[x], faces[y]
            a, b = L[i], L[j]
            if not _parallel(a, b): continue
            t = _perp(a, b)
            if not (THICK_MIN_IN <= t <= THICK_MAX_IN): continue
            o = _overlap(a, b)
            if o < OVERLAP_FACTOR * t: continue
            pairs.append((max(a["L"], b["L"]), i, j, t, o, a, b))
    # dedup direction-doubles / multi-segment faces; keep longest per cell
    best = {}
    for face, i, j, t, o, a, b in sorted(pairs, key=lambda p: -p[0]):
        key = (round(t), round(((a["ang"] + b["ang"]) / 2) / 5),
               round(((a["mx"] + b["mx"]) / 2) / 6), round(((a["my"] + b["my"]) / 2) / 6))
        if key in best: continue
        best[key] = True
        used.add(i); used.add(j)
        walls.append(dict(
            kind="double-line",
            thickness_mm=round(t * IN_TO_MM, 1),
            outer_face_mm=round(max(a["L"], b["L"]) * IN_TO_MM, 1),
            inner_face_mm=round(min(a["L"], b["L"]) * IN_TO_MM, 1),
            centreline_mm=round(o * IN_TO_MM, 1),
            length_mm=round(max(a["L"], b["L"]) * IN_TO_MM, 1),   # one-face convention
        ))

    # PATH B-2: single-line walls (unpaired wall faces, chained into features)
    singles = [i for i in faces if i not in used]
    parent = {i: i for i in singles}
    def find(a):
        while parent[a] != a: parent[a] = parent[parent[a]]; a = parent[a]
        return a
    for x in range(len(singles)):
        for y in range(x + 1, len(singles)):
            if _seg_gap(L[singles[x]], L[singles[y]]) * IN_TO_MM <= CHAIN_GAP_MM:
                parent[find(singles[x])] = find(singles[y])
    comp = defaultdict(list)
    for i in singles: comp[find(i)].append(i)
    for mem in comp.values():
        total = sum(L[i]["L"] for i in mem) * IN_TO_MM
        if total < MIN_WALL_MM:        # drop jambs / jogs
            continue
        walls.append(dict(
            kind="single-line",
            thickness_mm=DEFAULT_THK_MM,
            segments=len(mem),
            outer_face_mm=round(total, 1),
            inner_face_mm=round(total, 1),
            centreline_mm=round(total, 1),
            length_mm=round(total, 1),
        ))

    return sorted(walls, key=lambda w: -w["length_mm"])


def summary(path, height_mm=3353.0):
    walls = extract_walls(path)
    h = height_mm / 1000.0
    vol = sum((w["length_mm"] / 1000.0) * h * (w["thickness_mm"] / 1000.0) for w in walls)
    return {
        "wall_count": len(walls),
        "double_line": sum(1 for w in walls if w["kind"] == "double-line"),
        "single_line": sum(1 for w in walls if w["kind"] == "single-line"),
        "length_total_mm": round(sum(w["length_mm"] for w in walls), 1),
        "centreline_total_mm": round(sum(w["centreline_mm"] for w in walls), 1),
        "gross_volume_m3": round(vol, 3),
        "gross_volume_ft3": round(vol * M3_TO_FT3, 1),
        "walls": walls,
    }


if __name__ == "__main__":
    p = sys.argv[1] if len(sys.argv) > 1 else \
        "/mnt/user-data/uploads/01_Base_Drawing__With_Measurement_.dxf"
    print(json.dumps(summary(p), indent=2))
