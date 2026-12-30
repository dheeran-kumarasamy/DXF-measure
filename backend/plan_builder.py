"""
Build a lightweight PLAN for the frontend drawing viewer (additive — does not
touch any measurement logic). It returns, in mm world coordinates:

  * segments  — the drawing's line work (structural layers; annotation excluded)
  * walls     — measured wall runs with axis endpoints, numbered R1..Rn
  * columns   — resolved column footprints, numbered C1..Cn (reading order)
  * openings  — windows/doors/gates at their location, labelled by schedule name
                (e.g. W1, D1) or a generated "<Type> n"
  * bounds    — {minx,miny,maxx,maxy} so the viewer can fit-to-view

Coordinates match the rest of the report (mm). DXF Y is up; the frontend flips
it for screen display.
"""
from __future__ import annotations

_SKIP_LAYER = ("text", "dim", "elev", "defpoint", "annot", "hatch")
_SITE_LAYER_KEYS = (
    "compound", "boundary", "fence", "pool", "swim", "landscape",
    "garden", "lawn", "green", "drive", "park", "paving", "road",
    "planter", "plant", "gate",
)
_MAX_SEGMENTS = 6000


def _skip(layer: str) -> bool:
    l = (layer or "").lower()
    return any(k in l for k in _SKIP_LAYER)


def _is_site_layer(layer: str) -> bool:
    l = (layer or "").lower()
    return any(k in l for k in _SITE_LAYER_KEYS)


def build_plan(dxf, wall_groups, columns, openings) -> dict:
    u = getattr(dxf, "unit_to_mm", 25.4)

    # ── drawing line work (the plan itself) ──────────────────────────────────
    segments = []
    for l in getattr(dxf, "lines", []) or []:
        if _skip(l.layer):
            continue
        segments.append({
            "x1": round(l.x1 * u, 1), "y1": round(l.y1 * u, 1),
            "x2": round(l.x2 * u, 1), "y2": round(l.y2 * u, 1),
            "layer": l.layer,
        })
        if len(segments) >= _MAX_SEGMENTS:
            break

    # ── walls: measured runs with an axis (R1..Rn) ───────────────────────────
    walls, n = [], 1
    for g in wall_groups or []:
        for r in g.get("runs", []) or []:
            if "x1_mm" not in r:           # hatch-derived walls have no axis line
                continue
            walls.append({
                "id": f"R{n}",
                "x1": r["x1_mm"], "y1": r["y1_mm"], "x2": r["x2_mm"], "y2": r["y2_mm"],
                "thickness_mm": r.get("thickness_mm"),
                "material": g.get("material"), "kind": r.get("kind"),
                "layer": r.get("layer") or r.get("source_layer") or "",
                "net_length_mm": r.get("net_length_mm"),
            })
            n += 1

    # ── columns: number top→bottom, left→right (reading order) ───────────────
    flat = [(c, inst) for c in (columns or []) for inst in c.get("instances", [])]
    flat.sort(key=lambda ci: (-(ci[1].get("y_mm") or 0), ci[1].get("x_mm") or 0))
    cols = []
    for i, (c, inst) in enumerate(flat, 1):
        cols.append({
            "id": f"C{i}",
            "x": inst.get("x_mm"), "y": inst.get("y_mm"),
            "w": c.get("width_mm"), "h": c.get("height_mm"),
            "rot": inst.get("rot_deg", 0.0),
            "type": c.get("type"), "block": c.get("block_name"),
        })

    # ── bounds: full plot bounds + buildingBounds excluding compound/site ────
    xs, ys = [], []
    bxs, bys = [], []
    for s in segments:
        xs += [s["x1"], s["x2"]]; ys += [s["y1"], s["y2"]]
        if not _is_site_layer(s.get("layer") or ""):
            bxs += [s["x1"], s["x2"]]; bys += [s["y1"], s["y2"]]
    for w in walls:
        if not _is_site_layer(w.get("layer") or ""):
            bxs += [w["x1"], w["x2"]]; bys += [w["y1"], w["y2"]]
    for c in cols:
        if c["x"] is not None and c["y"] is not None:
            xs.append(c["x"]); ys.append(c["y"])
            bxs.append(c["x"]); bys.append(c["y"])
    bounds = None
    if xs and ys:
        bounds = {"minx": min(xs), "miny": min(ys), "maxx": max(xs), "maxy": max(ys)}
    building_bounds = (
        {"minx": min(bxs), "miny": min(bys), "maxx": max(bxs), "maxy": max(bys)}
        if bxs and bys
        else bounds
    )

    # ── openings (windows/doors/gates) within view; label by schedule name ───
    margin = 0.0
    if bounds:
        margin = 0.10 * max(bounds["maxx"] - bounds["minx"], bounds["maxy"] - bounds["miny"])
    ops, per_type = [], {}
    for i, o in enumerate(openings or [], 1):
        t = o.get("type", "opening")
        per_type[t] = per_type.get(t, 0) + 1
        name = o.get("name") or f"{t.capitalize()} {per_type[t]}"
        x, y = o.get("x_mm"), o.get("y_mm")
        in_view = (bounds is None or x is None or y is None or (
            bounds["minx"] - margin <= x <= bounds["maxx"] + margin and
            bounds["miny"] - margin <= y <= bounds["maxy"] + margin))
        ops.append({
            "id": f"O{i}", "name": name, "type": t,
            "x": x, "y": y,
            "width_mm": o.get("measured_width_mm") or o.get("width_mm"),
            "in_view": bool(in_view),
        })

    # ── closed polylines: additive site/room area metadata (m², mm bbox) ────
    closed_polylines = []
    for p in getattr(dxf, "polylines", []) or []:
        if not getattr(p, "is_closed", False):
            continue
        verts = getattr(p, "vertices", None) or []
        if len(verts) < 3:
            continue
        if _skip(getattr(p, "layer", "")):
            continue
        area_native = abs(sum(
            verts[i][0] * verts[(i + 1) % len(verts)][1]
            - verts[(i + 1) % len(verts)][0] * verts[i][1]
            for i in range(len(verts))
        )) * 0.5
        area_m2 = area_native * ((u / 1000.0) ** 2)
        if area_m2 < 0.2:
            continue
        pxs = [v[0] * u for v in verts]
        pys = [v[1] * u for v in verts]
        perim_m = sum(
            ((verts[(i + 1) % len(verts)][0] - verts[i][0]) ** 2
             + (verts[(i + 1) % len(verts)][1] - verts[i][1]) ** 2) ** 0.5
            for i in range(len(verts))
        ) * (u / 1000.0)
        closed_polylines.append({
            "layer": getattr(p, "layer", "") or "0",
            "area_m2": round(area_m2, 3),
            "perimeter_m": round(perim_m, 3),
            "minx": round(min(pxs), 1),
            "miny": round(min(pys), 1),
            "maxx": round(max(pxs), 1),
            "maxy": round(max(pys), 1),
        })
        if len(closed_polylines) >= 200:
            break

    return {
        "units": "mm",
        "bounds": bounds,
        "buildingBounds": building_bounds,
        "segments": segments,
        "walls": walls,
        "columns": cols,
        "openings": ops,
        "closed_polylines": closed_polylines,
    }
