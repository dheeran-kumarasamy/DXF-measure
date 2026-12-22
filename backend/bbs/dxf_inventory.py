"""Dependency-free DXF inventory extractor and normaliser (BBS Phase 1).

Inspects every relevant DXF section (HEADER, TABLES, BLOCKS, ENTITIES) and
produces a complete, unit-normalised, source-traceable DXFInventory without
assuming fixed layer names or a single consultant annotation format.

Supported entities:
  - LINE
  - LWPOLYLINE (with per-vertex bulge arc lengths & bounds)
  - POLYLINE / VERTEX / SEQEND (R12 legacy, with bulge)
  - ARC (full angles, sweep, arc length, chord, exact bbox)
  - CIRCLE
  - INSERT (recursive nested expansion, block transforms, ATTRIBs)
  - ATTDEF (recorded inside block definitions)
  - TEXT
  - MTEXT (multi-chunk continuation, formatting cleanup + raw preservation)
  - DIMENSION (linear/aligned/angular/diameter/radius/ordinate, overrides)
  - HATCH (multi-loop boundary vertices + pattern/angle)
  - LEADER, POINT, ELLIPSE, SPLINE, SOLID, 3DFACE (captured for full inventory)

Binary DXF files optionally convert through `ezdxf` when installed; otherwise
a clear 422 `bbs_binary_dxf_unsupported` error is raised.
"""
from __future__ import annotations

import hashlib
import io
import math
import re
import tempfile
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from bbs import BBS_SCHEMA_VERSION
from bbs.colors import aci_to_hex, resolve_entity_color, true_color_to_hex
from bbs.errors import BBSError
from bbs.models import (
    BlockAttributeDef,
    BlockAttributeValue,
    BlockDefinitionInfo,
    DXFInventory,
    DimensionSummary,
    DrawingHeaderInfo,
    EntityRecord,
    EntitySpace,
    LayerInfo,
    RepeatedPatternInfo,
)
from bbs.units import (
    IDENTITY_2D,
    Affine2D,
    apply_transform,
    compute_coordinate_normalization,
    insunits_name,
    is_mirrored,
    make_insert_transform,
    mat_mul,
    resolve_unit_normalization,
    transform_angle_deg,
    transform_scale_factor,
)
from dxf_parser import _clean_text as _raw_clean_text, hatch_boundary_dimensions

_DXF_UNICODE_RE = re.compile(r"\\U\+([0-9A-Fa-f]{4})")


def _clean_text(raw_text: str) -> str:
    """Decode AutoCAD \\U+XXXX escapes before MTEXT formatting strip."""
    def _decode_escape(match: re.Match[str]) -> str:
        code = int(match.group(1), 16)
        if code in (0x2205, 0x00D8, 0x2300, 0x00F8, 0x03A6, 0x03C6):
            return "Ø"
        if code == 0x00B0:
            return "°"
        if code == 0x00B1:
            return "±"
        try:
            return chr(code)
        except ValueError:
            return match.group(0)

    return _raw_clean_text(_DXF_UNICODE_RE.sub(_decode_escape, str(raw_text or "")))

_MAX_BLOCK_DEPTH = 16
_MAX_EXPANDED_ENTITIES = 50_000
_SUPPORTED_ENTITY_TYPES = {
    "LINE",
    "LWPOLYLINE",
    "POLYLINE",
    "ARC",
    "CIRCLE",
    "INSERT",
    "ATTRIB",
    "ATTDEF",
    "TEXT",
    "MTEXT",
    "DIMENSION",
    "HATCH",
    "LEADER",
    "POINT",
    "ELLIPSE",
    "SPLINE",
    "SOLID",
    "3DFACE",
}
_SKIP_STANDALONE_TYPES = {"VERTEX", "SEQEND", "ENDBLK"}

_DIM_TYPE_NAMES = {
    0: "linear",
    1: "aligned",
    2: "angular",
    3: "diameter",
    4: "radius",
    5: "angular_3pt",
    6: "ordinate",
}

_BINARY_DXF_MAGIC = b"AutoCAD Binary DXF"


def _safe_float(val: Any, default: float | None = None) -> float | None:
    if val is None:
        return default
    try:
        num = float(str(val).strip())
        return num if math.isfinite(num) else default
    except (ValueError, TypeError):
        return default


def _safe_int(val: Any, default: int | None = None) -> int | None:
    if val is None:
        return default
    try:
        return int(str(val).strip())
    except (ValueError, TypeError):
        return default


def _decode_dxf_bytes(raw_bytes: bytes) -> tuple[str, str]:
    """Decode ASCII DXF bytes trying UTF-8 (with BOM) then CP1252/Latin-1."""
    if raw_bytes.startswith(b"\xef\xbb\xbf"):
        return raw_bytes.decode("utf-8-sig", errors="replace"), "utf-8-sig"
    try:
        return raw_bytes.decode("utf-8"), "utf-8"
    except UnicodeDecodeError:
        return raw_bytes.decode("cp1252", errors="replace"), "cp1252"


def _convert_binary_dxf_to_ascii_bytes(raw_bytes: bytes) -> bytes:
    """Optional ezdxf adapter solely for AutoCAD Binary DXF files."""
    try:
        import ezdxf  # type: ignore[import-untyped]
    except ImportError as exc:
        raise BBSError(
            422,
            "bbs_binary_dxf_unsupported",
            "Binary DXF files require optional dependency 'ezdxf'. Please export as ASCII DXF.",
        ) from exc

    with tempfile.NamedTemporaryFile(suffix=".dxf", delete=False) as src_tmp:
        src_tmp.write(raw_bytes)
        src_path = Path(src_tmp.name)
    out_path = src_path.with_suffix(".ascii.dxf")
    try:
        doc = ezdxf.readfile(str(src_path))
        doc.saveas(str(out_path))
        return out_path.read_bytes()
    except Exception as exc:
        raise BBSError(
            422,
            "bbs_dxf_parse_error",
            f"Could not read binary DXF file: {exc}",
        ) from exc
    finally:
        src_path.unlink(missing_ok=True)
        out_path.unlink(missing_ok=True)


def _tokenize_pairs(text: str) -> list[tuple[int, str]]:
    lines = [line.rstrip("\r") for line in text.split("\n")]
    pairs: list[tuple[int, str]] = []
    i = 0
    total = len(lines)
    while i + 1 < total:
        code_raw = lines[i].strip()
        val_raw = lines[i + 1]
        i += 2
        if not code_raw:
            continue
        try:
            code = int(code_raw)
        except ValueError:
            continue
        pairs.append((code, val_raw))
    return pairs


def _extract_sections(pairs: list[tuple[int, str]]) -> dict[str, list[tuple[int, str]]]:
    sections: dict[str, list[tuple[int, str]]] = {}
    i = 0
    n = len(pairs)
    while i < n:
        c, v = pairs[i]
        if c == 0 and v.strip().upper() == "SECTION" and i + 1 < n and pairs[i + 1][0] == 2:
            sec_name = pairs[i + 1][1].strip().upper()
            j = i + 2
            while j < n and not (pairs[j][0] == 0 and pairs[j][1].strip().upper() == "ENDSEC"):
                j += 1
            sections[sec_name] = pairs[i + 2 : j]
            i = j + 1
            continue
        i += 1
    return sections


def _split_records(sec_pairs: list[tuple[int, str]]) -> list[list[tuple[int, str]]]:
    records: list[list[tuple[int, str]]] = []
    cur: list[tuple[int, str]] | None = None
    for c, v in sec_pairs:
        if c == 0:
            if cur is not None:
                records.append(cur)
            cur = [(c, v)]
        elif cur is not None:
            cur.append((c, v))
    if cur is not None:
        records.append(cur)
    return records


def _parse_header(sec_pairs: list[tuple[int, str]], is_binary: bool, encoding: str) -> DrawingHeaderInfo:
    vars_map: dict[str, dict[int, str]] = {}
    cur_var: str | None = None
    for c, v in sec_pairs:
        if c == 9:
            cur_var = v.strip().upper()
            vars_map.setdefault(cur_var, {})
        elif cur_var is not None:
            vars_map[cur_var].setdefault(c, v.strip())

    def _pt(name: str) -> list[float] | None:
        d = vars_map.get(name)
        if not d:
            return None
        x = _safe_float(d.get(10))
        y = _safe_float(d.get(20))
        if x is None or y is None:
            return None
        z = _safe_float(d.get(30), 0.0) or 0.0
        return [x, y, z]

    insunits = _safe_int(vars_map.get("$INSUNITS", {}).get(70))
    return DrawingHeaderInfo(
        acadver=vars_map.get("$ACADVER", {}).get(1, ""),
        dwgcodepage=vars_map.get("$DWGCODEPAGE", {}).get(3, ""),
        insunits=insunits,
        insunits_name=insunits_name(insunits),
        measurement=_safe_int(vars_map.get("$MEASUREMENT", {}).get(70)),
        lunits=_safe_int(vars_map.get("$LUNITS", {}).get(70)),
        ltscale=_safe_float(vars_map.get("$LTSCALE", {}).get(40)),
        dimscale=_safe_float(vars_map.get("$DIMSCALE", {}).get(40)),
        dimlfac=_safe_float(vars_map.get("$DIMLFAC", {}).get(40)),
        extmin=_pt("$EXTMIN"),
        extmax=_pt("$EXTMAX"),
        limmin=_pt("$LIMMIN"),
        limmax=_pt("$LIMMAX"),
        is_binary=is_binary,
        encoding=encoding,
    )


def _parse_tables(
    sec_pairs: list[tuple[int, str]],
) -> tuple[dict[str, LayerInfo], dict[str, dict[str, Any]]]:
    layers: dict[str, LayerInfo] = {}
    dimstyles: dict[str, dict[str, Any]] = {}

    cur_table: str | None = None
    records = _split_records(sec_pairs)
    for rec in records:
        rtype = rec[0][1].strip().upper()
        if rtype == "TABLE":
            cur_table = None
            for c, v in rec[1:]:
                if c == 2:
                    cur_table = v.strip().upper()
                    break
            continue
        if rtype == "ENDTAB":
            cur_table = None
            continue

        if cur_table == "LAYER" and rtype == "LAYER":
            name = ""
            raw_aci: int | None = None
            true_color: int | None = None
            linetype = "Continuous"
            lineweight: int | None = None
            flags = 0
            plottable = True
            for c, v in rec[1:]:
                sv = v.strip()
                if c == 2:
                    name = sv
                elif c == 62:
                    raw_aci = _safe_int(sv)
                elif c == 420:
                    true_color = _safe_int(sv)
                elif c == 6:
                    linetype = sv or "Continuous"
                elif c == 370:
                    lineweight = _safe_int(sv)
                elif c == 70:
                    flags = _safe_int(sv, 0) or 0
                elif c == 290:
                    plottable = (_safe_int(sv, 1) or 0) != 0
            if not name:
                continue
            is_off = raw_aci is not None and raw_aci < 0
            aci = abs(raw_aci) if raw_aci is not None else 7
            hex_color = true_color_to_hex(true_color) or aci_to_hex(aci)
            layers[name] = LayerInfo(
                name=name,
                aci_color=aci,
                true_color=true_color,
                hex_color=hex_color,
                linetype=linetype,
                lineweight=lineweight,
                is_off=is_off,
                is_frozen=bool(flags & 1),
                is_locked=bool(flags & 4),
                is_plottable=plottable,
                declared_in_table=True,
            )

        elif cur_table == "DIMSTYLE" and rtype == "DIMSTYLE":
            ds_name = ""
            ds_scale: float | None = None
            ds_lfac: float | None = None
            ds_post = ""
            for c, v in rec[1:]:
                sv = v.strip()
                if c == 2:
                    ds_name = sv
                elif c == 40:
                    ds_scale = _safe_float(sv)
                elif c == 144:
                    ds_lfac = _safe_float(sv)
                elif c == 3:
                    ds_post = sv
            if ds_name:
                dimstyles[ds_name] = {
                    "dimscale": ds_scale,
                    "dimlfac": ds_lfac,
                    "dimpost": ds_post,
                }

    return layers, dimstyles


def _common_props(rec: list[tuple[int, str]]) -> dict[str, Any]:
    props: dict[str, Any] = {
        "handle": None,
        "owner_handle": None,
        "layer": "0",
        "color_aci": None,
        "true_color": None,
        "linetype": None,
        "lineweight": None,
        "elevation": 0.0,
        "paper_space": False,
        "extrusion_z": 1.0,
    }
    for c, v in rec[1:]:
        sv = v.strip()
        if c == 5 and props["handle"] is None:
            props["handle"] = sv or None
        elif c == 330 and props["owner_handle"] is None:
            props["owner_handle"] = sv or None
        elif c == 8:
            props["layer"] = sv or "0"
        elif c == 62:
            aci = _safe_int(sv)
            if aci is not None:
                props["color_aci"] = abs(aci) if aci != 0 else 0
        elif c == 420:
            props["true_color"] = _safe_int(sv)
        elif c == 6:
            props["linetype"] = sv or None
        elif c == 370:
            props["lineweight"] = _safe_int(sv)
        elif c == 38:
            elev = _safe_float(sv)
            if elev is not None:
                props["elevation"] = elev
        elif c == 67:
            props["paper_space"] = (_safe_int(sv, 0) or 0) == 1
        elif c == 230:
            ez = _safe_float(sv, 1.0)
            if ez is not None:
                props["extrusion_z"] = ez
    return props


def _bulge_arc_info(
    p1: tuple[float, float],
    p2: tuple[float, float],
    bulge: float,
) -> tuple[float, list[float]]:
    """Return (arc_length, [minx, miny, maxx, maxy]) for a bulged polyline segment."""
    x1, y1 = p1
    x2, y2 = p2
    dx, dy = x2 - x1, y2 - y1
    chord = math.hypot(dx, dy)
    if chord <= 1e-12 or abs(bulge) <= 1e-9:
        return chord, [min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)]

    theta = 4.0 * math.atan(bulge)  # signed sweep radians
    abs_theta = abs(theta)
    sin_half = math.sin(abs_theta / 2.0)
    if abs(sin_half) <= 1e-12:
        return chord, [min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)]

    radius = chord / (2.0 * sin_half)
    arc_len = radius * abs_theta

    # Distance from midpoint of chord to arc center along left normal.
    # For positive bulge (CCW), center is to the left when |theta| < pi, right when > pi.
    d_signed = (chord / 2.0) * ((1.0 - bulge * bulge) / (2.0 * bulge))
    mx, my = (x1 + x2) / 2.0, (y1 + y2) / 2.0
    nx, ny = -dy / chord, dx / chord
    cx = mx + nx * d_signed
    cy = my + ny * d_signed

    a1 = math.degrees(math.atan2(y1 - cy, x1 - cx)) % 360.0
    a2 = math.degrees(math.atan2(y2 - cy, x2 - cx)) % 360.0
    if bulge >= 0:
        bbox = _arc_bbox(cx, cy, radius, a1, a2)
    else:
        bbox = _arc_bbox(cx, cy, radius, a2, a1)
    return arc_len, bbox


def _angle_in_ccw_sweep(target: float, start: float, end: float) -> bool:
    t = target % 360.0
    s = start % 360.0
    e = end % 360.0
    sweep = (e - s) % 360.0
    if sweep == 0.0:
        return True
    rel = (t - s) % 360.0
    return rel <= sweep + 1e-9


def _arc_bbox(cx: float, cy: float, radius: float, start_deg: float, end_deg: float) -> list[float]:
    r = abs(radius)
    s = start_deg % 360.0
    e = end_deg % 360.0
    xs = [cx + r * math.cos(math.radians(s)), cx + r * math.cos(math.radians(e))]
    ys = [cy + r * math.sin(math.radians(s)), cy + r * math.sin(math.radians(e))]
    for card, dx, dy in ((0.0, r, 0.0), (90.0, 0.0, r), (180.0, -r, 0.0), (270.0, 0.0, -r)):
        if _angle_in_ccw_sweep(card, s, e):
            xs.append(cx + dx)
            ys.append(cy + dy)
    return [min(xs), min(ys), max(xs), max(ys)]


def _bbox_from_points(pts: list[tuple[float, float]]) -> list[float] | None:
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return [min(xs), min(ys), max(xs), max(ys)]


def _merge_bbox(a: list[float] | None, b: list[float] | None) -> list[float] | None:
    if a is None:
        return list(b) if b is not None else None
    if b is None:
        return list(a)
    return [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]


def _round_bbox(bbox: list[float] | None) -> list[float] | None:
    if bbox is None:
        return None
    return [round(v, 3) for v in bbox]


def _parse_raw_entity(
    records: list[list[tuple[int, str]]],
    idx: int,
) -> tuple[dict[str, Any] | None, int]:
    """Parse one entity (consuming VERTEX/ATTRIB..SEQEND when present)."""
    rec = records[idx]
    etype = rec[0][1].strip().upper()
    if etype in _SKIP_STANDALONE_TYPES:
        return None, idx + 1

    props = _common_props(rec)
    base: dict[str, Any] = {
        "entity_type": etype,
        "props": props,
        "raw": {},
        "attributes": [],
        "is_closed": False,
    }
    next_idx = idx + 1

    if etype == "LINE":
        d: dict[str, float] = {}
        for c, v in rec[1:]:
            if c == 10: d["x1"] = _safe_float(v, 0.0) or 0.0
            elif c == 20: d["y1"] = _safe_float(v, 0.0) or 0.0
            elif c == 11: d["x2"] = _safe_float(v, 0.0) or 0.0
            elif c == 21: d["y2"] = _safe_float(v, 0.0) or 0.0
        if not {"x1", "y1", "x2", "y2"}.issubset(d):
            return None, next_idx
        base["raw"] = d
        return base, next_idx

    if etype == "LWPOLYLINE":
        verts: list[list[float]] = []  # [x, y, bulge]
        flags = 0
        const_width = 0.0
        cur_x: float | None = None
        for c, v in rec[1:]:
            if c == 70:
                flags = _safe_int(v, 0) or 0
            elif c == 43:
                const_width = _safe_float(v, 0.0) or 0.0
            elif c == 10:
                cur_x = _safe_float(v)
            elif c == 20 and cur_x is not None:
                cur_y = _safe_float(v)
                if cur_y is not None:
                    verts.append([cur_x, cur_y, 0.0])
                cur_x = None
            elif c == 42 and verts:
                verts[-1][2] = _safe_float(v, 0.0) or 0.0
        is_closed = bool(flags & 1) and len(verts) >= 2
        if len(verts) < 2:
            return None, next_idx
        base["is_closed"] = is_closed
        base["raw"] = {
            "vertices": verts,
            "flags": flags,
            "constant_width": const_width,
            "is_lwpolyline": True,
        }
        return base, next_idx

    if etype == "POLYLINE":
        flags = 0
        for c, v in rec[1:]:
            if c == 70:
                flags = _safe_int(v, 0) or 0
        verts = []
        while next_idx < len(records):
            nxt = records[next_idx]
            nt = nxt[0][1].strip().upper()
            if nt == "VERTEX":
                vx = vy = None
                bulge = 0.0
                vflags = 0
                for c, v in nxt[1:]:
                    if c == 70:
                        vflags = _safe_int(v, 0) or 0
                    elif c == 10:
                        vx = _safe_float(v)
                    elif c == 20:
                        vy = _safe_float(v)
                    elif c == 42:
                        bulge = _safe_float(v, 0.0) or 0.0
                if vx is not None and vy is not None and not (vflags & 16):
                    verts.append([vx, vy, bulge])
                next_idx += 1
            elif nt == "SEQEND":
                next_idx += 1
                break
            else:
                break
        if len(verts) < 2:
            return None, next_idx
        base["is_closed"] = bool(flags & 1) and len(verts) >= 2
        base["raw"] = {
            "vertices": verts,
            "flags": flags,
            "constant_width": 0.0,
            "is_lwpolyline": False,
        }
        return base, next_idx

    if etype == "CIRCLE":
        cx = cy = 0.0
        radius: float | None = None
        for c, v in rec[1:]:
            if c == 10: cx = _safe_float(v, 0.0) or 0.0
            elif c == 20: cy = _safe_float(v, 0.0) or 0.0
            elif c == 40: radius = _safe_float(v)
        if radius is None or radius <= 0:
            return None, next_idx
        base["is_closed"] = True
        base["raw"] = {"cx": cx, "cy": cy, "radius": radius}
        return base, next_idx

    if etype == "ARC":
        cx = cy = 0.0
        radius = None
        start_deg = 0.0
        end_deg = 360.0
        for c, v in rec[1:]:
            if c == 10: cx = _safe_float(v, 0.0) or 0.0
            elif c == 20: cy = _safe_float(v, 0.0) or 0.0
            elif c == 40: radius = _safe_float(v)
            elif c == 50: start_deg = _safe_float(v, 0.0) or 0.0
            elif c == 51: end_deg = _safe_float(v, 360.0) or 360.0
        if radius is None or radius <= 0:
            return None, next_idx
        base["raw"] = {
            "cx": cx,
            "cy": cy,
            "radius": radius,
            "start_angle_deg": start_deg,
            "end_angle_deg": end_deg,
        }
        return base, next_idx

    if etype == "INSERT":
        bname = ""
        ix = iy = 0.0
        sx = sy = 1.0
        rot = 0.0
        has_attribs = False
        for c, v in rec[1:]:
            if c == 2: bname = v.strip()
            elif c == 10: ix = _safe_float(v, 0.0) or 0.0
            elif c == 20: iy = _safe_float(v, 0.0) or 0.0
            elif c == 41: sx = _safe_float(v, 1.0) or 1.0
            elif c == 42: sy = _safe_float(v, 1.0) or 1.0
            elif c == 50: rot = _safe_float(v, 0.0) or 0.0
            elif c == 66: has_attribs = (_safe_int(v, 0) or 0) == 1
        attribs: list[dict[str, Any]] = []
        if has_attribs or (
            next_idx < len(records) and records[next_idx][0][1].strip().upper() == "ATTRIB"
        ):
            while next_idx < len(records):
                nxt = records[next_idx]
                nt = nxt[0][1].strip().upper()
                if nt == "ATTRIB":
                    ap = _common_props(nxt)
                    tag = ""
                    val = ""
                    ax = ay = 0.0
                    ah = 0.0
                    arot = 0.0
                    aflags = 0
                    for c, v in nxt[1:]:
                        if c == 2: tag = v.strip()
                        elif c == 1: val = v
                        elif c == 10: ax = _safe_float(v, 0.0) or 0.0
                        elif c == 20: ay = _safe_float(v, 0.0) or 0.0
                        elif c == 40: ah = _safe_float(v, 0.0) or 0.0
                        elif c == 50: arot = _safe_float(v, 0.0) or 0.0
                        elif c == 70: aflags = _safe_int(v, 0) or 0
                    attribs.append({
                        "tag": tag,
                        "value": _clean_text(val),
                        "raw_value": val,
                        "layer": ap["layer"],
                        "handle": ap["handle"],
                        "x": ax,
                        "y": ay,
                        "height": ah,
                        "rotation_deg": arot,
                        "is_invisible": bool(aflags & 1),
                    })
                    next_idx += 1
                elif nt == "SEQEND":
                    next_idx += 1
                    break
                else:
                    break
        if not bname:
            return None, next_idx
        base["raw"] = {
            "block_name": bname,
            "x": ix,
            "y": iy,
            "scale_x": sx,
            "scale_y": sy,
            "rotation_deg": rot,
        }
        base["attributes"] = attribs
        return base, next_idx

    if etype == "ATTDEF":
        tag = prompt = default_val = ""
        flags = 0
        ax = ay = 0.0
        for c, v in rec[1:]:
            if c == 2: tag = v.strip()
            elif c == 3: prompt = v.strip()
            elif c == 1: default_val = v
            elif c == 70: flags = _safe_int(v, 0) or 0
            elif c == 10: ax = _safe_float(v, 0.0) or 0.0
            elif c == 20: ay = _safe_float(v, 0.0) or 0.0
        base["raw"] = {
            "tag": tag,
            "prompt": prompt,
            "default_value": _clean_text(default_val),
            "flags": flags,
            "is_invisible": bool(flags & 1),
            "is_constant": bool(flags & 2),
            "x": ax,
            "y": ay,
        }
        return base, next_idx

    if etype in ("TEXT", "MTEXT"):
        chunks: list[str] = []
        tx = ty = 0.0
        ax = ay = None
        height = 0.0
        width = 0.0
        rot = 0.0
        dir_x: float | None = None
        dir_y: float | None = None
        style = ""
        halign = 0
        valign = 0
        attachment = 1
        for c, v in rec[1:]:
            if c in (3, 1):
                chunks.append(v)
            elif c == 10:
                tx = _safe_float(v, 0.0) or 0.0
            elif c == 20:
                ty = _safe_float(v, 0.0) or 0.0
            elif c == 11:
                if etype == "MTEXT":
                    dir_x = _safe_float(v)
                else:
                    ax = _safe_float(v)
            elif c == 21:
                if etype == "MTEXT":
                    dir_y = _safe_float(v)
                else:
                    ay = _safe_float(v)
            elif c == 40:
                height = _safe_float(v, 0.0) or 0.0
            elif c == 41:
                width = _safe_float(v, 0.0) or 0.0
            elif c == 50:
                rot = _safe_float(v, 0.0) or 0.0
            elif c == 7:
                style = v.strip()
            elif c == 71:
                attachment = _safe_int(v, 1) or 1
            elif c == 72:
                halign = _safe_int(v, 0) or 0
            elif c == 73:
                valign = _safe_int(v, 0) or 0
        raw_text = "".join(chunks)
        if etype == "MTEXT" and dir_x is not None and dir_y is not None and (dir_x or dir_y):
            rot = math.degrees(math.atan2(dir_y, dir_x)) % 360.0
        split_lines = [
            _clean_text(part) for part in re.split(r"\\P|\r?\n", raw_text) if _clean_text(part)
        ]
        cleaned = _clean_text(raw_text)
        # Prefer alignment point for non-left-baseline TEXT
        if etype == "TEXT" and (halign != 0 or valign != 0) and ax is not None and ay is not None:
            px, py = ax, ay
        else:
            px, py = tx, ty
        base["raw"] = {
            "text": cleaned,
            "raw_text": raw_text,
            "lines": split_lines,
            "x": px,
            "y": py,
            "height": height,
            "width": width,
            "rotation_deg": rot,
            "style": style,
            "attachment": attachment,
        }
        return base, next_idx

    if etype == "DIMENSION":
        dim_block = ""
        dimstyle = ""
        override_text = ""
        measurement: float | None = None
        dim_flags = 0
        rot = 0.0
        pts: dict[str, list[float]] = {}
        coord_buf: dict[int, float] = {}
        for c, v in rec[1:]:
            if c == 2: dim_block = v.strip()
            elif c == 3: dimstyle = v.strip()
            elif c == 1: override_text = v
            elif c == 42: measurement = _safe_float(v)
            elif c == 70: dim_flags = _safe_int(v, 0) or 0
            elif c == 50: rot = _safe_float(v, 0.0) or 0.0
            elif c in (10, 20, 11, 21, 13, 23, 14, 24, 15, 25):
                val = _safe_float(v)
                if val is not None:
                    coord_buf[c] = val
        for label, xc, yc in (
            ("defpoint", 10, 20),
            ("text_midpoint", 11, 21),
            ("defpoint2", 13, 23),
            ("defpoint3", 14, 24),
            ("defpoint4", 15, 25),
        ):
            if xc in coord_buf and yc in coord_buf:
                pts[label] = [coord_buf[xc], coord_buf[yc]]
        if measurement is None and "defpoint2" in pts and "defpoint3" in pts:
            p2, p3 = pts["defpoint2"], pts["defpoint3"]
            measurement = math.hypot(p3[0] - p2[0], p3[1] - p2[1])
        dim_type_code = dim_flags & 0x07
        base["raw"] = {
            "dim_type": _DIM_TYPE_NAMES.get(dim_type_code, f"type_{dim_type_code}"),
            "dim_type_code": dim_type_code,
            "dim_block_name": dim_block,
            "dimstyle": dimstyle,
            "override_text": override_text.strip(),
            "measurement": measurement,
            "rotation_deg": rot,
            "points": pts,
        }
        return base, next_idx

    if etype == "HATCH":
        pat = ""
        ang = 0.0
        verts: list[list[float]] = []
        collecting = False
        px: float | None = None
        for c, v in rec[1:]:
            if c == 2 and not pat:
                pat = v.strip()
            elif c == 52:
                ang = _safe_float(v, 0.0) or 0.0
            if c == 91:
                collecting = True
                continue
            if c == 75:
                collecting = False
            if collecting and c == 10:
                px = _safe_float(v)
            elif collecting and c == 20 and px is not None:
                py = _safe_float(v)
                if py is not None:
                    verts.append([px, py])
                px = None
        tn, ln = hatch_boundary_dimensions(rec[1:])
        base["is_closed"] = len(verts) >= 3
        base["raw"] = {
            "pattern": pat,
            "angle_deg": ang,
            "vertices": verts,
            "thickness_native": tn,
            "length_native": ln,
        }
        return base, next_idx

    if etype in ("LEADER", "SPLINE"):
        pts_list: list[list[float]] = []
        cur_x = None
        for c, v in rec[1:]:
            if c == 10:
                cur_x = _safe_float(v)
            elif c == 20 and cur_x is not None:
                cur_y = _safe_float(v)
                if cur_y is not None:
                    pts_list.append([cur_x, cur_y])
                cur_x = None
        base["raw"] = {"points": pts_list}
        return base, next_idx

    if etype == "POINT":
        x = y = 0.0
        for c, v in rec[1:]:
            if c == 10: x = _safe_float(v, 0.0) or 0.0
            elif c == 20: y = _safe_float(v, 0.0) or 0.0
        base["raw"] = {"x": x, "y": y}
        return base, next_idx

    if etype == "ELLIPSE":
        cx = cy = 0.0
        mx = my = 0.0
        ratio = 1.0
        for c, v in rec[1:]:
            if c == 10: cx = _safe_float(v, 0.0) or 0.0
            elif c == 20: cy = _safe_float(v, 0.0) or 0.0
            elif c == 11: mx = _safe_float(v, 0.0) or 0.0
            elif c == 21: my = _safe_float(v, 0.0) or 0.0
            elif c == 40: ratio = _safe_float(v, 1.0) or 1.0
        base["is_closed"] = True
        base["raw"] = {"cx": cx, "cy": cy, "major_x": mx, "major_y": my, "ratio": ratio}
        return base, next_idx

    if etype in ("SOLID", "3DFACE"):
        corners: list[list[float]] = []
        buf: dict[int, float] = {}
        for c, v in rec[1:]:
            if c in (10, 20, 11, 21, 12, 22, 13, 23):
                val = _safe_float(v)
                if val is not None:
                    buf[c] = val
        for xc, yc in ((10, 20), (11, 21), (12, 22), (13, 23)):
            if xc in buf and yc in buf:
                corners.append([buf[xc], buf[yc]])
        base["is_closed"] = len(corners) >= 3
        base["raw"] = {"corners": corners}
        return base, next_idx

    # Unsupported/auxiliary DXF entity (kept for inventory counts only).
    base["raw"] = {}
    return base, next_idx


def _parse_blocks(
    sec_pairs: list[tuple[int, str]],
) -> dict[str, dict[str, Any]]:
    blocks: dict[str, dict[str, Any]] = {}
    records = _split_records(sec_pairs)
    i = 0
    n = len(records)
    while i < n:
        rec = records[i]
        if rec[0][1].strip().upper() != "BLOCK":
            i += 1
            continue
        name = ""
        bx = by = bz = 0.0
        flags = 0
        for c, v in rec[1:]:
            if c == 2 and not name:
                name = v.strip()
            elif c == 10:
                bx = _safe_float(v, 0.0) or 0.0
            elif c == 20:
                by = _safe_float(v, 0.0) or 0.0
            elif c == 30:
                bz = _safe_float(v, 0.0) or 0.0
            elif c == 70:
                flags = _safe_int(v, 0) or 0
        j = i + 1
        while j < n and records[j][0][1].strip().upper() != "ENDBLK":
            j += 1
        inner_records = records[i + 1 : j]
        i = j + 1
        if not name:
            continue

        parsed_entities: list[dict[str, Any]] = []
        k = 0
        while k < len(inner_records):
            ent, k = _parse_raw_entity(inner_records, k)
            if ent is not None:
                parsed_entities.append(ent)

        blocks[name] = {
            "name": name,
            "base_point": [bx, by, bz],
            "flags": flags,
            "is_anonymous": name.startswith("*"),
            "is_dimension_block": bool(re.match(r"^\*D\d+$", name, re.I)),
            "is_xref": bool(flags & 4) or bool(flags & 8),
            "is_layout": name.lower().startswith("*model_space") or name.lower().startswith("*paper_space"),
            "entities": parsed_entities,
        }
    return blocks


def _materialize_entity(
    raw_ent: dict[str, Any],
    *,
    uid: str,
    space: EntitySpace,
    transform: Affine2D,
    mm_factor: float | None,
    layer_map: dict[str, LayerInfo],
    parent_layer: str | None = None,
    parent_hex_color: str | None = None,
    block_name: str | None = None,
    block_path: list[str] | None = None,
    dimstyles: dict[str, dict[str, Any]] | None = None,
) -> EntityRecord:
    """Apply affine transform + unit conversion + color/layer inheritance to a raw entity."""
    props = raw_ent["props"]
    etype = raw_ent["entity_type"]
    raw = raw_ent["raw"]

    # AutoCAD rule: entity on layer "0" inside a block inherits INSERT layer.
    eff_layer = props["layer"] or "0"
    if space == "block_instance" and eff_layer == "0" and parent_layer:
        eff_layer = parent_layer

    layer_info = layer_map.get(eff_layer)
    layer_hex = layer_info.hex_color if layer_info else "#1e293b"
    eff_hex, color_source = resolve_entity_color(
        props["color_aci"], props["true_color"], layer_hex, byblock_hex=parent_hex_color
    )

    scale = mm_factor if mm_factor is not None else 1.0
    ocs_x_sign = -1.0 if props.get("extrusion_z", 1.0) < 0 else 1.0
    mirrored = is_mirrored(transform)

    def _xf(x: float, y: float) -> tuple[float, float]:
        wx, wy = apply_transform(transform, x * ocs_x_sign, y)
        return (wx, wy)

    def _to_mm_pt(x: float, y: float) -> list[float]:
        wx, wy = _xf(x, y)
        return [round(wx * scale, 3), round(wy * scale, 3)]

    sx_abs, sy_abs = transform_scale_factor(transform)
    uniform_r_scale = (sx_abs + sy_abs) / 2.0

    geom: dict[str, Any] = {}
    bbox_mm: list[float] | None = None
    raw_meta: dict[str, Any] = {}
    if mm_factor is None:
        raw_meta["units_unscaled"] = True
    if props.get("extrusion_z", 1.0) < 0:
        raw_meta["ocs_mirrored"] = True

    if etype == "LINE":
        p1 = _to_mm_pt(raw["x1"], raw["y1"])
        p2 = _to_mm_pt(raw["x2"], raw["y2"])
        dx, dy = p2[0] - p1[0], p2[1] - p1[1]
        length_mm = math.hypot(dx, dy)
        geom = {
            "x1_mm": p1[0],
            "y1_mm": p1[1],
            "x2_mm": p2[0],
            "y2_mm": p2[1],
            "length_mm": round(length_mm, 3),
            "angle_deg": round(math.degrees(math.atan2(dy, dx)) % 180.0, 3),
            "mid_x_mm": round((p1[0] + p2[0]) / 2.0, 3),
            "mid_y_mm": round((p1[1] + p2[1]) / 2.0, 3),
        }
        bbox_mm = _round_bbox([min(p1[0], p2[0]), min(p1[1], p2[1]), max(p1[0], p2[0]), max(p1[1], p2[1])])

    elif etype in ("LWPOLYLINE", "POLYLINE"):
        xf_verts: list[list[float]] = []
        has_bulge = False
        for vx, vy, bulge in raw["vertices"]:
            wx, wy = _xf(vx, vy)
            eff_bulge = -bulge if (mirrored ^ (ocs_x_sign < 0)) else bulge
            if abs(eff_bulge) > 1e-9:
                has_bulge = True
            xf_verts.append([round(wx * scale, 3), round(wy * scale, 3), round(eff_bulge, 6)])
        total_len = 0.0
        seg_count = len(xf_verts) if raw_ent["is_closed"] else max(0, len(xf_verts) - 1)
        poly_bbox: list[float] | None = None
        for i in range(seg_count):
            a = xf_verts[i]
            b = xf_verts[(i + 1) % len(xf_verts)]
            seg_len, seg_bb = _bulge_arc_info((a[0], a[1]), (b[0], b[1]), a[2])
            total_len += seg_len
            poly_bbox = _merge_bbox(poly_bbox, seg_bb)
        geom = {
            "vertices_mm": [[v[0], v[1]] for v in xf_verts],
            "bulges": [v[2] for v in xf_verts],
            "vertex_count": len(xf_verts),
            "is_closed": bool(raw_ent["is_closed"]),
            "total_length_mm": round(total_len, 3),
            "has_bulge": has_bulge,
            "constant_width_mm": round(float(raw.get("constant_width", 0.0)) * uniform_r_scale * scale, 3),
        }
        if poly_bbox:
            geom["width_mm"] = round(poly_bbox[2] - poly_bbox[0], 3)
            geom["height_mm"] = round(poly_bbox[3] - poly_bbox[1], 3)
            bbox_mm = _round_bbox(poly_bbox)
        raw_meta["is_lwpolyline"] = bool(raw.get("is_lwpolyline", True))
        raw_meta["has_bulge"] = has_bulge

    elif etype == "CIRCLE":
        c = _to_mm_pt(raw["cx"], raw["cy"])
        r_mm = abs(raw["radius"]) * uniform_r_scale * scale
        geom = {
            "cx_mm": c[0],
            "cy_mm": c[1],
            "radius_mm": round(r_mm, 3),
            "diameter_mm": round(2.0 * r_mm, 3),
            "circumference_mm": round(2.0 * math.pi * r_mm, 3),
        }
        bbox_mm = _round_bbox([c[0] - r_mm, c[1] - r_mm, c[0] + r_mm, c[1] + r_mm])

    elif etype == "ARC":
        c = _to_mm_pt(raw["cx"], raw["cy"])
        r_mm = abs(raw["radius"]) * uniform_r_scale * scale
        sa = transform_angle_deg(transform, raw["start_angle_deg"])
        ea = transform_angle_deg(transform, raw["end_angle_deg"])
        if mirrored:
            sa, ea = ea, sa
        sweep = (ea - sa) % 360.0
        if sweep == 0.0:
            sweep = 360.0
        arc_len = r_mm * math.radians(sweep)
        chord_len = 2.0 * r_mm * math.sin(math.radians(sweep) / 2.0)
        geom = {
            "cx_mm": c[0],
            "cy_mm": c[1],
            "radius_mm": round(r_mm, 3),
            "start_angle_deg": round(sa, 3),
            "end_angle_deg": round(ea, 3),
            "sweep_angle_deg": round(sweep, 3),
            "arc_length_mm": round(arc_len, 3),
            "chord_length_mm": round(chord_len, 3),
        }
        bbox_mm = _round_bbox(_arc_bbox(c[0], c[1], r_mm, sa, ea))

    elif etype == "INSERT":
        p = _to_mm_pt(raw["x"], raw["y"])
        geom = {
            "block_name": raw["block_name"],
            "x_mm": p[0],
            "y_mm": p[1],
            "scale_x": round(raw["scale_x"], 6),
            "scale_y": round(raw["scale_y"], 6),
            "rotation_deg": round(raw["rotation_deg"], 3),
        }
        bbox_mm = _round_bbox([p[0], p[1], p[0], p[1]])

    elif etype in ("TEXT", "MTEXT"):
        p = _to_mm_pt(raw["x"], raw["y"])
        h_mm = abs(raw.get("height", 0.0)) * sy_abs * scale
        w_mm = abs(raw.get("width", 0.0)) * sx_abs * scale
        rot = transform_angle_deg(transform, raw.get("rotation_deg", 0.0))
        geom = {
            "text": raw["text"],
            "raw_text": raw["raw_text"],
            "lines": raw["lines"],
            "x_mm": p[0],
            "y_mm": p[1],
            "height_mm": round(h_mm, 3),
            "width_mm": round(w_mm, 3),
            "rotation_deg": round(rot, 3),
            "style": raw.get("style", ""),
        }
        bbox_mm = _round_bbox([p[0], p[1], p[0], p[1]])

    elif etype == "DIMENSION":
        pts_mm = {k: _to_mm_pt(v[0], v[1]) for k, v in (raw.get("points") or {}).items()}
        meas_native = raw.get("measurement")
        meas_mm = round(meas_native * uniform_r_scale * scale, 3) if meas_native is not None else None
        ds_info = (dimstyles or {}).get(raw.get("dimstyle", ""), {})
        override_text = raw.get("override_text", "")
        has_override = bool(override_text) and override_text != "<>"
        geom = {
            "dim_type": raw["dim_type"],
            "dimstyle": raw.get("dimstyle", ""),
            "dim_block_name": raw.get("dim_block_name", ""),
            "measurement_native": round(meas_native, 6) if meas_native is not None else None,
            "measurement_mm": meas_mm,
            "override_text": override_text,
            "has_override_text": has_override,
            "rotation_deg": round(raw.get("rotation_deg", 0.0), 3),
            "points_mm": pts_mm,
        }
        raw_meta["dimstyle_dimlfac"] = ds_info.get("dimlfac")
        raw_meta["dimstyle_dimscale"] = ds_info.get("dimscale")
        raw_meta["dim_block_name"] = raw.get("dim_block_name", "")
        bbox_mm = _round_bbox(_bbox_from_points([(pt[0], pt[1]) for pt in pts_mm.values()]))

    elif etype == "HATCH":
        verts_mm = [_to_mm_pt(v[0], v[1]) for v in (raw.get("vertices") or [])]
        tn = raw.get("thickness_native")
        ln = raw.get("length_native")
        geom = {
            "pattern": raw.get("pattern", ""),
            "angle_deg": round(transform_angle_deg(transform, raw.get("angle_deg", 0.0)), 3),
            "vertex_count": len(verts_mm),
            "thickness_mm": round(tn * uniform_r_scale * scale, 3) if tn is not None else None,
            "length_mm": round(ln * uniform_r_scale * scale, 3) if ln is not None else None,
        }
        bbox_mm = _round_bbox(_bbox_from_points([(pt[0], pt[1]) for pt in verts_mm]))

    elif etype in ("LEADER", "SPLINE"):
        pts_mm = [_to_mm_pt(v[0], v[1]) for v in (raw.get("points") or [])]
        geom = {"points_mm": pts_mm}
        bbox_mm = _round_bbox(_bbox_from_points([(pt[0], pt[1]) for pt in pts_mm]))

    elif etype == "POINT":
        p = _to_mm_pt(raw["x"], raw["y"])
        geom = {"x_mm": p[0], "y_mm": p[1]}
        bbox_mm = _round_bbox([p[0], p[1], p[0], p[1]])

    elif etype == "ELLIPSE":
        c = _to_mm_pt(raw["cx"], raw["cy"])
        maj_len = math.hypot(raw["major_x"], raw["major_y"]) * uniform_r_scale * scale
        min_len = maj_len * abs(raw.get("ratio", 1.0))
        geom = {
            "cx_mm": c[0],
            "cy_mm": c[1],
            "major_radius_mm": round(maj_len, 3),
            "minor_radius_mm": round(min_len, 3),
        }
        bbox_mm = _round_bbox([c[0] - maj_len, c[1] - maj_len, c[0] + maj_len, c[1] + maj_len])

    elif etype in ("SOLID", "3DFACE"):
        corners_mm = [_to_mm_pt(v[0], v[1]) for v in (raw.get("corners") or [])]
        geom = {"corners_mm": corners_mm}
        bbox_mm = _round_bbox(_bbox_from_points([(pt[0], pt[1]) for pt in corners_mm]))

    elif etype == "ATTDEF":
        p = _to_mm_pt(raw.get("x", 0.0), raw.get("y", 0.0))
        geom = {
            "tag": raw.get("tag", ""),
            "prompt": raw.get("prompt", ""),
            "default_value": raw.get("default_value", ""),
            "x_mm": p[0],
            "y_mm": p[1],
        }
        bbox_mm = _round_bbox([p[0], p[1], p[0], p[1]])

    attrs_out: list[BlockAttributeValue] = []
    for attr in raw_ent.get("attributes") or []:
        ap = _to_mm_pt(attr["x"], attr["y"])
        attrs_out.append(
            BlockAttributeValue(
                tag=attr["tag"],
                value=attr["value"],
                layer=attr["layer"],
                handle=attr["handle"],
                x_mm=ap[0],
                y_mm=ap[1],
                height_mm=round(abs(attr["height"]) * sy_abs * scale, 3),
                rotation_deg=round(transform_angle_deg(transform, attr["rotation_deg"]), 3),
                is_invisible=bool(attr["is_invisible"]),
            )
        )

    return EntityRecord(
        uid=uid,
        handle=props["handle"],
        owner_handle=props["owner_handle"],
        entity_type=etype,
        space=space,
        layer=eff_layer,
        block_name=block_name,
        block_path=list(block_path or []),
        color_aci=props["color_aci"],
        true_color=props["true_color"],
        effective_hex_color=eff_hex,
        color_source=color_source,  # type: ignore[arg-type]
        linetype=props["linetype"] or (layer_info.linetype if layer_info else None),
        lineweight=props["lineweight"] if props["lineweight"] is not None else (layer_info.lineweight if layer_info else None),
        elevation_mm=round(float(props.get("elevation", 0.0)) * scale, 3),
        is_closed=bool(raw_ent["is_closed"]),
        geometry=geom,
        bbox_mm=bbox_mm,
        attributes=attrs_out,
        raw_metadata=raw_meta,
    )


def _compute_native_span(
    header: DrawingHeaderInfo,
    raw_model_entities: list[dict[str, Any]],
) -> float | None:
    if header.extmin and header.extmax:
        sx = header.extmax[0] - header.extmin[0]
        sy = header.extmax[1] - header.extmin[1]
        if sx > 0 or sy > 0:
            span = max(abs(sx), abs(sy))
            if math.isfinite(span) and span > 0:
                return span
    xs: list[float] = []
    ys: list[float] = []
    for ent in raw_model_entities:
        if ent["props"].get("paper_space"):
            continue
        et = ent["entity_type"]
        raw = ent["raw"]
        if et == "LINE":
            xs.extend([raw["x1"], raw["x2"]]); ys.extend([raw["y1"], raw["y2"]])
        elif et in ("LWPOLYLINE", "POLYLINE"):
            for v in raw["vertices"]:
                xs.append(v[0]); ys.append(v[1])
        elif et in ("CIRCLE", "ARC"):
            r = raw["radius"]
            xs.extend([raw["cx"] - r, raw["cx"] + r]); ys.extend([raw["cy"] - r, raw["cy"] + r])
        elif et in ("INSERT", "TEXT", "MTEXT", "POINT"):
            xs.append(raw["x"]); ys.append(raw["y"])
    if not xs or not ys:
        return None
    span = max(max(xs) - min(xs), max(ys) - min(ys))
    return span if span > 0 and math.isfinite(span) else None


def _spacing_hints(points: list[tuple[float, float]]) -> list[float]:
    if len(points) < 2:
        return []
    sample = points[:200]
    dists: list[float] = []
    for i, (x1, y1) in enumerate(sample):
        best = float("inf")
        for j, (x2, y2) in enumerate(sample):
            if i == j:
                continue
            d = math.hypot(x2 - x1, y2 - y1)
            if d > 1.0 and d < best:
                best = d
        if math.isfinite(best):
            dists.append(round(best, -1))
    counts = Counter(dists)
    return [float(d) for d, _c in counts.most_common(3)]


def _detect_repeated_patterns(entities: list[EntityRecord]) -> list[RepeatedPatternInfo]:
    patterns: list[RepeatedPatternInfo] = []

    # 1. Repeated block insertions
    blk_groups: dict[tuple[str, str], list[EntityRecord]] = defaultdict(list)
    # 2. Repeated closed polylines (similar bbox dims & vertex count)
    poly_groups: dict[tuple[str, int, int, int], list[EntityRecord]] = defaultdict(list)
    # 3. Repeated circles (similar diameter)
    circ_groups: dict[tuple[str, int], list[EntityRecord]] = defaultdict(list)

    for ent in entities:
        if ent.space not in ("model", "block_instance"):
            continue
        if ent.entity_type == "INSERT" and ent.space == "model":
            bn = str(ent.geometry.get("block_name") or "")
            if bn:
                blk_groups[(bn, ent.layer)].append(ent)
        elif ent.entity_type in ("LWPOLYLINE", "POLYLINE") and ent.is_closed:
            w = float(ent.geometry.get("width_mm") or 0.0)
            h = float(ent.geometry.get("height_mm") or 0.0)
            if w > 1.0 and h > 1.0:
                short_d = int(round(min(w, h) / 5.0) * 5)
                long_d = int(round(max(w, h) / 5.0) * 5)
                vc = int(ent.geometry.get("vertex_count") or 0)
                poly_groups[(ent.layer, vc, short_d, long_d)].append(ent)
        elif ent.entity_type == "CIRCLE":
            diam = float(ent.geometry.get("diameter_mm") or 0.0)
            if diam > 0.5:
                key_d = int(round(diam))
                circ_groups[(ent.layer, key_d)].append(ent)

    for (bn, layer), items in blk_groups.items():
        if len(items) < 2:
            continue
        pts = [
            (float(it.geometry.get("x_mm", 0.0)), float(it.geometry.get("y_mm", 0.0)))
            for it in items
        ]
        patterns.append(
            RepeatedPatternInfo(
                pattern_kind="block_insert",
                signature=f"block:{bn}",
                layer=layer,
                count=len(items),
                sample_uids=[it.uid for it in items[:10]],
                spacing_hints_mm=_spacing_hints(pts),
            )
        )

    for (layer, vc, short_d, long_d), items in poly_groups.items():
        if len(items) < 2:
            continue
        pts = [
            ((it.bbox_mm[0] + it.bbox_mm[2]) / 2.0, (it.bbox_mm[1] + it.bbox_mm[3]) / 2.0)
            for it in items
            if it.bbox_mm
        ]
        patterns.append(
            RepeatedPatternInfo(
                pattern_kind="closed_polyline_shape",
                signature=f"poly:{vc}v:{short_d}x{long_d}mm",
                layer=layer,
                count=len(items),
                sample_uids=[it.uid for it in items[:10]],
                typical_dimensions_mm={"short_mm": float(short_d), "long_mm": float(long_d)},
                spacing_hints_mm=_spacing_hints(pts),
            )
        )

    for (layer, diam_mm), items in circ_groups.items():
        if len(items) < 2:
            continue
        pts = [
            (float(it.geometry.get("cx_mm", 0.0)), float(it.geometry.get("cy_mm", 0.0)))
            for it in items
        ]
        patterns.append(
            RepeatedPatternInfo(
                pattern_kind="circle_radius",
                signature=f"circle:d{diam_mm}mm",
                layer=layer,
                count=len(items),
                sample_uids=[it.uid for it in items[:10]],
                typical_dimensions_mm={"diameter_mm": float(diam_mm)},
                spacing_hints_mm=_spacing_hints(pts),
            )
        )

    patterns.sort(key=lambda p: (-p.count, p.pattern_kind, p.layer, p.signature))
    return patterns


def _iter_dxf_pairs_from_bytes(raw_bytes: bytes) -> tuple[Any, dict[str, str]]:
    """Stream (code, value) pairs line-by-line without materializing the full file in RAM."""
    state = {"encoding": "utf-8-sig" if raw_bytes.startswith(b"\xef\xbb\xbf") else "utf-8"}

    def _decode_line(raw_line: bytes, first: bool) -> str:
        if first and state["encoding"] == "utf-8-sig":
            raw_line = raw_line.removeprefix(b"\xef\xbb\xbf")
        line = raw_line.rstrip(b"\r\n")
        try:
            return line.decode("utf-8")
        except UnicodeDecodeError:
            state["encoding"] = "cp1252"
            return line.decode("cp1252", errors="replace")

    def _gen():
        buf = io.BytesIO(raw_bytes)
        first = True
        while True:
            code_raw = buf.readline()
            if not code_raw:
                break
            val_raw = buf.readline()
            if not val_raw:
                break
            code_str = _decode_line(code_raw, first).strip()
            first = False
            val_str = _decode_line(val_raw, False)
            if not code_str:
                continue
            try:
                code = int(code_str)
            except ValueError:
                continue
            yield (code, val_str)

    return _gen(), state


def _parse_single_block_records(
    block_rec: list[tuple[int, str]],
    inner_records: list[list[tuple[int, str]]],
    blocks: dict[str, dict[str, Any]],
) -> None:
    name = ""
    bx = by = bz = 0.0
    flags = 0
    for c, v in block_rec[1:]:
        if c == 2 and not name:
            name = v.strip()
        elif c == 10:
            bx = _safe_float(v, 0.0) or 0.0
        elif c == 20:
            by = _safe_float(v, 0.0) or 0.0
        elif c == 30:
            bz = _safe_float(v, 0.0) or 0.0
        elif c == 70:
            flags = _safe_int(v, 0) or 0
    if not name:
        return

    parsed_entities: list[dict[str, Any]] = []
    k = 0
    while k < len(inner_records):
        ent, k = _parse_raw_entity(inner_records, k)
        if ent is not None:
            parsed_entities.append(ent)

    blocks[name] = {
        "name": name,
        "base_point": [bx, by, bz],
        "flags": flags,
        "is_anonymous": name.startswith("*"),
        "is_dimension_block": bool(re.match(r"^\*D\d+$", name, re.I)),
        "is_xref": bool(flags & 4) or bool(flags & 8),
        "is_layout": name.lower().startswith("*model_space") or name.lower().startswith("*paper_space"),
        "entities": parsed_entities,
    }


def _flush_pending_entity(
    pending: list[list[tuple[int, str]]],
    raw_entities: list[dict[str, Any]],
) -> None:
    if not pending:
        return
    ent, _ = _parse_raw_entity(pending, 0)
    if ent is not None:
        raw_entities.append(ent)
    pending.clear()


def _parse_dxf_sections_streaming(
    raw_bytes: bytes,
    *,
    is_binary: bool,
) -> tuple[bool, str, DrawingHeaderInfo | None, dict[str, LayerInfo], dict[str, dict[str, Any]], dict[str, dict[str, Any]], list[dict[str, Any]], bool]:
    """Stream DXF sections one at a time, skipping unused sections to minimize peak RAM."""
    pair_iter, enc_state = _iter_dxf_pairs_from_bytes(raw_bytes)
    seen_any_pair = False
    has_entities_or_blocks = False
    header_pairs: list[tuple[int, str]] = []
    tables_pairs: list[tuple[int, str]] = []
    blocks_raw: dict[str, dict[str, Any]] = {}
    raw_entities: list[dict[str, Any]] = []

    _WANTED = {"HEADER", "TABLES", "BLOCKS", "ENTITIES"}
    in_section = False
    waiting_name = False
    sec_name = ""

    # BLOCKS streaming state
    cur_block_rec: list[tuple[int, str]] | None = None
    cur_block_inner: list[list[tuple[int, str]]] = []
    cur_rec: list[tuple[int, str]] | None = None

    # ENTITIES streaming state
    pending_entity: list[list[tuple[int, str]]] = []

    def _finish_block_record(rec: list[tuple[int, str]]) -> None:
        nonlocal cur_block_rec
        rtype = rec[0][1].strip().upper()
        if rtype == "BLOCK":
            cur_block_rec = rec
            cur_block_inner.clear()
        elif rtype == "ENDBLK":
            if cur_block_rec is not None:
                _parse_single_block_records(cur_block_rec, cur_block_inner, blocks_raw)
                cur_block_rec = None
                cur_block_inner.clear()
        elif cur_block_rec is not None:
            cur_block_inner.append(rec)

    def _finish_entity_record(rec: list[tuple[int, str]]) -> None:
        rtype = rec[0][1].strip().upper()
        if pending_entity:
            head_type = pending_entity[0][0][1].strip().upper()
            if rtype == "SEQEND":
                pending_entity.append(rec)
                _flush_pending_entity(pending_entity, raw_entities)
                return
            if (head_type == "POLYLINE" and rtype == "VERTEX") or (
                head_type == "INSERT" and rtype == "ATTRIB"
            ):
                pending_entity.append(rec)
                return
            _flush_pending_entity(pending_entity, raw_entities)
        if rtype in ("POLYLINE", "INSERT"):
            pending_entity.append(rec)
        else:
            ent, _ = _parse_raw_entity([rec], 0)
            if ent is not None:
                raw_entities.append(ent)

    for c, v in pair_iter:
        seen_any_pair = True
        if not in_section:
            if c == 0 and v.strip().upper() == "SECTION":
                in_section = True
                waiting_name = True
                sec_name = ""
            continue
        if waiting_name:
            if c == 2:
                sec_name = v.strip().upper()
                waiting_name = False
                if sec_name in ("ENTITIES", "BLOCKS"):
                    has_entities_or_blocks = True
                cur_rec = None
                cur_block_rec = None
                cur_block_inner.clear()
                pending_entity.clear()
            elif c == 0 and v.strip().upper() == "ENDSEC":
                in_section = False
                waiting_name = False
            continue

        if c == 0 and v.strip().upper() == "ENDSEC":
            if sec_name == "BLOCKS":
                if cur_rec is not None:
                    _finish_block_record(cur_rec)
                    cur_rec = None
                cur_block_rec = None
                cur_block_inner.clear()
            elif sec_name == "ENTITIES":
                if cur_rec is not None:
                    _finish_entity_record(cur_rec)
                    cur_rec = None
                _flush_pending_entity(pending_entity, raw_entities)
            in_section = False
            sec_name = ""
            continue

        if sec_name not in _WANTED:
            continue
        if sec_name == "HEADER":
            header_pairs.append((c, v))
        elif sec_name == "TABLES":
            tables_pairs.append((c, v))
        elif sec_name == "BLOCKS":
            if c == 0:
                if cur_rec is not None:
                    _finish_block_record(cur_rec)
                cur_rec = [(c, v)]
            elif cur_rec is not None:
                cur_rec.append((c, v))
        elif sec_name == "ENTITIES":
            if c == 0:
                if cur_rec is not None:
                    _finish_entity_record(cur_rec)
                cur_rec = [(c, v)]
            elif cur_rec is not None:
                cur_rec.append((c, v))

    # Flush trailing unclosed section if file truncated before ENDSEC
    if in_section and sec_name == "BLOCKS" and cur_rec is not None:
        _finish_block_record(cur_rec)
    elif in_section and sec_name == "ENTITIES":
        if cur_rec is not None:
            _finish_entity_record(cur_rec)
        _flush_pending_entity(pending_entity, raw_entities)

    encoding = enc_state["encoding"]
    header = _parse_header(header_pairs, is_binary=is_binary, encoding=encoding) if seen_any_pair else None
    header_pairs.clear()
    layer_map, dimstyles = _parse_tables(tables_pairs)
    tables_pairs.clear()
    return seen_any_pair, encoding, header, layer_map, dimstyles, blocks_raw, raw_entities, has_entities_or_blocks


def build_dxf_inventory(
    raw_bytes: bytes,
    file_name: str,
    *,
    unit_override: str | None = None,
    scale_override: float = 1.0,
) -> DXFInventory:
    """Parse DXF bytes and produce a complete, normalised DXFInventory."""
    if not raw_bytes:
        raise BBSError(422, "bbs_empty_dxf", "Uploaded DXF file is empty.")

    file_sha256 = hashlib.sha256(raw_bytes).hexdigest()
    file_size = len(raw_bytes)
    is_binary = raw_bytes.startswith(_BINARY_DXF_MAGIC)
    parser_used = "bbs_ascii_parser"

    working_bytes = raw_bytes
    if is_binary:
        working_bytes = _convert_binary_dxf_to_ascii_bytes(raw_bytes)
        parser_used = "bbs_ascii_parser_via_ezdxf_binary"

    (
        seen_any_pair,
        _encoding,
        header,
        layer_map,
        dimstyles,
        blocks_raw,
        raw_entities,
        has_entities_or_blocks,
    ) = _parse_dxf_sections_streaming(working_bytes, is_binary=is_binary)
    if is_binary:
        del working_bytes
    if not seen_any_pair or header is None:
        raise BBSError(422, "bbs_dxf_parse_error", "No valid DXF group-code pairs found in file.")
    if not has_entities_or_blocks:
        raise BBSError(
            422,
            "bbs_dxf_parse_error",
            "DXF file is missing both ENTITIES and BLOCKS sections.",
        )

    native_span = _compute_native_span(header, raw_entities)
    try:
        units = resolve_unit_normalization(
            header,
            unit_override=unit_override,
            scale_override=scale_override,
            native_span=native_span,
        )
    except ValueError as exc:
        raise BBSError(422, "bbs_invalid_unit_override", str(exc)) from exc

    mm_factor = units.effective_unit_to_mm
    warnings: list[str] = list(units.warnings)

    all_entities: list[EntityRecord] = []
    unsupported_counts: Counter[str] = Counter()
    block_insert_counts: Counter[str] = Counter()
    block_max_depth: dict[str, int] = defaultdict(int)
    model_entity_count = 0
    expanded_entity_count = 0
    paper_entity_count = 0
    expansion_capped = False

    def _ensure_layer(name: str) -> LayerInfo:
        if name not in layer_map:
            layer_map[name] = LayerInfo(name=name, declared_in_table=False)
        return layer_map[name]

    def _expand_insert(
        blk_name: str,
        parent_xf: Affine2D,
        ins_raw: dict[str, Any],
        ins_handle: str,
        inherited_layer: str,
        inherited_hex: str,
        active_path: list[str],
        depth: int,
    ) -> None:
        nonlocal expanded_entity_count, expansion_capped
        if expansion_capped or depth > _MAX_BLOCK_DEPTH:
            if depth > _MAX_BLOCK_DEPTH:
                warnings.append(
                    f"Block nesting depth exceeded {_MAX_BLOCK_DEPTH} at block '{blk_name}'; stopped recursion."
                )
            return
        if any(entry.split("@", 1)[0] == blk_name for entry in active_path):
            warnings.append(f"Cyclic block reference detected at '{blk_name}'; skipped cycle.")
            return
        blk = blocks_raw.get(blk_name)
        if blk is None or blk["is_layout"] or blk["is_dimension_block"]:
            return

        bx, by, _bz = blk["base_point"]
        local_xf = make_insert_transform(
            ins_x=ins_raw["x"],
            ins_y=ins_raw["y"],
            scale_x=ins_raw["scale_x"],
            scale_y=ins_raw["scale_y"],
            rotation_deg=ins_raw["rotation_deg"],
            base_x=bx,
            base_y=by,
            extrusion_z=1.0,
        )
        world_xf = mat_mul(parent_xf, local_xf)
        block_insert_counts[blk_name] += 1
        if depth > block_max_depth[blk_name]:
            block_max_depth[blk_name] = depth

        next_path = active_path + [f"{blk_name}@{ins_handle}"]
        for b_idx, child_raw in enumerate(blk["entities"]):
            if expanded_entity_count >= _MAX_EXPANDED_ENTITIES:
                expansion_capped = True
                warnings.append(
                    f"Expanded block entity count reached safety cap ({_MAX_EXPANDED_ENTITIES}); remaining block geometry skipped."
                )
                return
            cet = child_raw["entity_type"]
            if cet == "ATTDEF":
                continue
            if cet not in _SUPPORTED_ENTITY_TYPES:
                unsupported_counts[cet] += 1
                continue
            child_handle = child_raw["props"]["handle"] or f"i{b_idx}"
            child_layer = child_raw["props"]["layer"] or "0"
            eff_child_layer = inherited_layer if child_layer == "0" else child_layer
            _ensure_layer(eff_child_layer)
            child_uid = f"ent:blk:{':'.join(next_path)}:{cet}:{child_handle}"
            child_rec = _materialize_entity(
                child_raw,
                uid=child_uid,
                space="block_instance",
                transform=world_xf,
                mm_factor=mm_factor,
                layer_map=layer_map,
                parent_layer=inherited_layer,
                parent_hex_color=inherited_hex,
                block_name=blk_name,
                block_path=next_path,
                dimstyles=dimstyles,
            )
            all_entities.append(child_rec)
            expanded_entity_count += 1
            if cet == "INSERT":
                _expand_insert(
                    child_raw["raw"]["block_name"],
                    world_xf,
                    child_raw["raw"],
                    child_handle,
                    eff_child_layer,
                    child_rec.effective_hex_color,
                    next_path,
                    depth + 1,
                )

    # Materialize model-space and paper-space entities
    for e_idx, raw_ent in enumerate(raw_entities):
        et = raw_ent["entity_type"]
        if et not in _SUPPORTED_ENTITY_TYPES:
            unsupported_counts[et] += 1
            continue
        is_paper = bool(raw_ent["props"].get("paper_space"))
        space: EntitySpace = "paper" if is_paper else "model"
        lyr = raw_ent["props"]["layer"] or "0"
        _ensure_layer(lyr)
        handle = raw_ent["props"]["handle"] or f"m{e_idx}"
        uid = f"ent:{space}:{et}:{handle}"
        rec = _materialize_entity(
            raw_ent,
            uid=uid,
            space=space,
            transform=IDENTITY_2D,
            mm_factor=mm_factor,
            layer_map=layer_map,
            dimstyles=dimstyles,
        )
        all_entities.append(rec)
        if is_paper:
            paper_entity_count += 1
        else:
            model_entity_count += 1
            if et == "INSERT":
                _expand_insert(
                    raw_ent["raw"]["block_name"],
                    IDENTITY_2D,
                    raw_ent["raw"],
                    handle,
                    rec.layer,
                    rec.effective_hex_color,
                    [],
                    1,
                )

    # Summarize block definitions (independent of expansion)
    blocks_info: list[BlockDefinitionInfo] = []
    for bname in sorted(blocks_raw.keys()):
        bdata = blocks_raw[bname]
        btype_counts: Counter[str] = Counter()
        nested: set[str] = set()
        attdefs: list[BlockAttributeDef] = []
        blk_bbox: list[float] | None = None
        for bent in bdata["entities"]:
            bet = bent["entity_type"]
            btype_counts[bet] += 1
            braw = bent["raw"]
            if bet == "INSERT" and braw.get("block_name"):
                nested.add(braw["block_name"])
            elif bet == "ATTDEF":
                attdefs.append(
                    BlockAttributeDef(
                        tag=braw.get("tag", ""),
                        prompt=braw.get("prompt", ""),
                        default_value=braw.get("default_value", ""),
                        layer=bent["props"]["layer"],
                        handle=bent["props"]["handle"],
                        is_invisible=bool(braw.get("is_invisible")),
                        is_constant=bool(braw.get("is_constant")),
                    )
                )
            elif bet == "LINE":
                blk_bbox = _merge_bbox(
                    blk_bbox,
                    [min(braw["x1"], braw["x2"]), min(braw["y1"], braw["y2"]), max(braw["x1"], braw["x2"]), max(braw["y1"], braw["y2"])],
                )
            elif bet in ("LWPOLYLINE", "POLYLINE"):
                pts = [(v[0], v[1]) for v in braw["vertices"]]
                blk_bbox = _merge_bbox(blk_bbox, _bbox_from_points(pts))
            elif bet in ("CIRCLE", "ARC"):
                r = braw["radius"]
                blk_bbox = _merge_bbox(blk_bbox, [braw["cx"] - r, braw["cy"] - r, braw["cx"] + r, braw["cy"] + r])
        blocks_info.append(
            BlockDefinitionInfo(
                name=bname,
                base_point=bdata["base_point"],
                flags=bdata["flags"],
                is_anonymous=bdata["is_anonymous"],
                is_dimension_block=bdata["is_dimension_block"],
                is_xref=bdata["is_xref"],
                is_layout=bdata["is_layout"],
                entity_count=len(bdata["entities"]),
                entity_type_counts=dict(sorted(btype_counts.items())),
                nested_block_names=sorted(nested),
                attdefs=attdefs,
                insert_count=block_insert_counts.get(bname, 0),
                max_nesting_depth=block_max_depth.get(bname, 0),
                bbox_native=_round_bbox(blk_bbox),
            )
        )

    # Release parsed raw entity/block trees before downstream aggregation
    blocks_raw.clear()
    raw_entities.clear()
    del blocks_raw, raw_entities

    # Aggregate layer statistics & counts
    entity_type_counts: Counter[str] = Counter()
    model_entity_type_counts: Counter[str] = Counter()
    space_counts: Counter[str] = Counter()
    layer_bbox: dict[str, list[float]] = {}
    dim_type_counts: Counter[str] = Counter()
    dim_override_count = 0
    dim_samples: list[dict[str, Any]] = []
    text_preview: list[dict[str, Any]] = []

    for ent in all_entities:
        entity_type_counts[ent.entity_type] += 1
        space_counts[ent.space] += 1
        if ent.space == "model":
            model_entity_type_counts[ent.entity_type] += 1

        li = _ensure_layer(ent.layer)
        li.entity_count += 1
        if ent.space == "model":
            li.model_entity_count += 1
        elif ent.space == "block_instance":
            li.expanded_entity_count += 1
        li.entity_type_counts[ent.entity_type] = li.entity_type_counts.get(ent.entity_type, 0) + 1
        if ent.bbox_mm and ent.space in ("model", "block_instance"):
            prev = layer_bbox.get(ent.layer)
            merged = _merge_bbox(prev, ent.bbox_mm)
            if merged:
                layer_bbox[ent.layer] = merged

        if ent.entity_type in ("TEXT", "MTEXT"):
            txt = str(ent.geometry.get("text") or "").strip()
            if txt:
                li.text_count += 1
                if len(li.sample_texts) < 5:
                    li.sample_texts.append(txt[:120])
                if len(text_preview) < 100 and ent.space in ("model", "block_instance"):
                    text_preview.append(
                        {
                            "uid": ent.uid,
                            "layer": ent.layer,
                            "entity_type": ent.entity_type,
                            "text": txt[:200],
                            "x_mm": ent.geometry.get("x_mm"),
                            "y_mm": ent.geometry.get("y_mm"),
                            "block_name": ent.block_name,
                        }
                    )
        elif ent.entity_type == "INSERT":
            li.block_insert_count += 1
        elif ent.entity_type == "DIMENSION":
            li.dimension_count += 1
            dt = str(ent.geometry.get("dim_type") or "unknown")
            dim_type_counts[dt] += 1
            if ent.geometry.get("has_override_text"):
                dim_override_count += 1
            if len(dim_samples) < 25:
                dim_samples.append(
                    {
                        "uid": ent.uid,
                        "layer": ent.layer,
                        "dim_type": dt,
                        "measurement_mm": ent.geometry.get("measurement_mm"),
                        "override_text": ent.geometry.get("override_text"),
                        "has_override_text": ent.geometry.get("has_override_text"),
                    }
                )

    layers_out: list[LayerInfo] = []
    for lname in sorted(layer_map.keys()):
        li = layer_map[lname]
        li.bbox_mm = _round_bbox(layer_bbox.get(lname))
        layers_out.append(li)

    coord_norm = compute_coordinate_normalization(all_entities)
    warnings.extend(coord_norm.warnings)

    if unsupported_counts:
        summary = ", ".join(f"{k}={v}" for k, v in sorted(unsupported_counts.items()))
        warnings.append(f"Skipped unsupported auxiliary entity type(s): {summary}.")

    repeated_patterns = _detect_repeated_patterns(all_entities)
    text_preview.sort(
        key=lambda t: (
            -(round(float(t.get("y_mm") or 0.0), 1)),
            round(float(t.get("x_mm") or 0.0), 1),
        )
    )

    dim_summary = DimensionSummary(
        total_count=sum(dim_type_counts.values()),
        by_type=dict(sorted(dim_type_counts.items())),
        with_override_text_count=dim_override_count,
        samples=dim_samples,
    )

    return DXFInventory(
        schema_version=BBS_SCHEMA_VERSION,
        file_name=file_name,
        file_sha256=file_sha256,
        file_size_bytes=file_size,
        parser_used=parser_used,
        header=header,
        units=units,
        coordinate_normalization=coord_norm,
        layers=layers_out,
        blocks=blocks_info,
        entities=all_entities,
        entity_type_counts=dict(sorted(entity_type_counts.items())),
        model_entity_type_counts=dict(sorted(model_entity_type_counts.items())),
        space_counts=dict(sorted(space_counts.items())),
        model_entity_count=model_entity_count,
        expanded_entity_count=expanded_entity_count,
        paper_entity_count=paper_entity_count,
        unsupported_entity_counts=dict(sorted(unsupported_counts.items())),
        dimension_summary=dim_summary,
        repeated_patterns=repeated_patterns,
        text_preview=text_preview,
        warnings=warnings,
    )
