"""
Dependency-free ASCII DXF group-code parser.
Handles AutoCAD 2013 DXF (AC1027). CRLF-safe.
"""
from __future__ import annotations
import math
from dataclasses import dataclass, field
from typing import Optional

@dataclass
class DXFLine:
    id: int
    layer: str
    x1: float; y1: float
    x2: float; y2: float
    length: float
    angle_deg: float          # atan2(dy,dx) mod 180
    mid_x: float; mid_y: float

@dataclass
class DXFArc:
    layer: str
    cx: float; cy: float; radius: float
    start_angle_deg: float = 0.0
    end_angle_deg: float = 360.0

@dataclass
class DXFInsert:
    layer: str
    block_name: str
    x: float; y: float
    scale_x: float = 1.0
    scale_y: float = 1.0
    rotation: float = 0.0    # INSERT rotation, group code 50 (degrees)
    id: int | str | None = None

@dataclass
class DXFPolyline:
    """Lightweight polyline or polyline entity."""
    id: int
    layer: str
    vertices: list            # list of (x, y) tuples
    is_closed: bool = False   # code 70, flag bit 0
    is_lwpolyline: bool = True  # True for LWPOLYLINE, False for old POLYLINE

@dataclass
class DXFHatch:
    layer: str
    pattern: str
    angle: float
    verts: list          # list of (x,y) — boundary ONLY (code 91..75 range)
    cx: float = 0.0; cy: float = 0.0
    width: float = 0.0; height: float = 0.0
    # per-loop bounding-box dimensions (native units); see hatch_boundary_dimensions
    thickness_native: Optional[float] = None
    length_native: Optional[float] = None

@dataclass
class ParsedDXF:
    insunits: int = 1         # 1=inches, 4=mm, 6=metres
    unit_to_mm: float = 25.4  # conversion factor to mm
    acadver: str = ""         # e.g. 'AC1009' (R12), 'AC1027' (2013)
    lines: list = field(default_factory=list)
    arcs: list = field(default_factory=list)
    inserts: list = field(default_factory=list)
    hatches: list = field(default_factory=list)
    polylines: list = field(default_factory=list)  # LWPOLYLINE/POLYLINE entities (Fix 1)
    blocks: dict = field(default_factory=dict)   # name → list of DXFHatch in the block
    block_arcs: dict = field(default_factory=dict)  # name → list of ARC radii (native)
    block_arc_records: dict = field(default_factory=dict)  # name → list of DXFArc
    block_base: dict = field(default_factory=dict)  # name → (bx, by) BLOCK base point
    block_inserts: dict = field(default_factory=dict)  # name → [DXFInsert] nested in the block
    block_lines: dict = field(default_factory=dict)    # name → [DXFLine] inside block
    block_polylines: dict = field(default_factory=dict)  # name → [DXFPolyline] inside block
    mtext: list = field(default_factory=list)    # all TEXT/MTEXT in reading order
    texts: list = field(default_factory=list)    # list of (x, y, text) with positions
    text_records: list = field(default_factory=list)  # list of (x, y, text, layer) with positions

INSUNITS_TO_MM = {
    1: 25.4,      # inches
    2: 304.8,     # feet
    4: 1.0,       # mm
    5: 10.0,      # cm
    6: 1000.0,    # metres
}

# ── HATCH boundary dimensions (multi-loop aware) ────────────────────────────

def hatch_boundary_dimensions(h_pairs):
    """
    Extract (thickness_native, length_native) from a HATCH entity's boundary.

    h_pairs: list of (group_code, value_str) for one HATCH entity.  Group codes
    may be str or int — both are accepted.

    The boundary data lives between code 91 (number of paths) and code 75 (hatch
    style).  Each sub-path (loop) begins with a code 92 (path-type flag).  A wall
    return at a door reveal, for example, produces two separate loops; collecting
    all (10, 20) vertex pairs into a single bounding box would over-state the
    span.  Instead we split on every code 92 and bound each loop independently:

      thickness = the minimum min-edge across all loops (thinnest face)
      length    = the maximum max-edge across all loops (longest face)

    Returns (None, None) when no usable boundary is present.
    """
    # Normalise group codes to int so str-coded parsers and the spec both work.
    norm = []
    for code, val in h_pairs:
        try:
            norm.append((int(code), val))
        except (ValueError, TypeError):
            continue

    # Find the slice between code 91 and code 75
    start = end = None
    for j, (code, _) in enumerate(norm):
        if code == 91 and start is None:
            start = j
        if code == 75 and start is not None:
            end = j
            break
    if start is None or end is None:
        return None, None

    working = norm[start:end]

    # Split into per-loop vertex lists on every code 92
    loops = []
    current = []
    for code, val in working:
        if code == 92:
            if current:
                loops.append(current)
            current = []
        elif code == 10:
            current.append([None, None])
            try:
                current[-1][0] = float(val)
            except (ValueError, TypeError):
                pass
        elif code == 20 and current and current[-1][1] is None:
            try:
                current[-1][1] = float(val)
            except (ValueError, TypeError):
                pass
    if current:
        loops.append(current)

    if not loops:
        return None, None

    best_thickness = float('inf')
    best_length = 0.0

    for loop in loops:
        pts = [(x, y) for x, y in loop if x is not None and y is not None]
        if len(pts) < 2:
            continue
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        w = max(xs) - min(xs)
        h = max(ys) - min(ys)
        mn = min(w, h)
        mx = max(w, h)
        if mn < best_thickness:
            best_thickness = mn
        if mx > best_length:
            best_length = mx

    if best_thickness == float('inf'):
        return None, None
    return best_thickness, best_length


def _parse_hatch(ent, layer) -> Optional[DXFHatch]:
    """Build a DXFHatch from one HATCH entity's (code, value) pairs."""
    pat = None; ang = 0.0; verts = []
    collecting = False; px = None
    for c, v in ent:
        if c == '2' and pat is None:
            pat = v.strip()
        elif c == '52':
            try: ang = float(v)
            except (ValueError, TypeError): pass
        if c == '91':
            collecting = True; continue
        if c == '75':
            collecting = False
        if collecting and c == '10':
            try: px = float(v)
            except (ValueError, TypeError): px = None
        elif collecting and c == '20' and px is not None:
            try: verts.append((px, float(v)))
            except (ValueError, TypeError): pass
            px = None

    thickness, length = hatch_boundary_dimensions(ent)
    if not verts and thickness is None:
        return None

    xs = [p[0] for p in verts] or [0.0]
    ys = [p[1] for p in verts] or [0.0]
    return DXFHatch(
        layer=layer, pattern=pat or '', angle=ang, verts=verts,
        cx=sum(xs) / len(xs), cy=sum(ys) / len(ys),
        width=max(xs) - min(xs), height=max(ys) - min(ys),
        thickness_native=thickness, length_native=length,
    )


import re as _re
_MTEXT_FMT = _re.compile(r'\\[A-Za-z][^;\\]*;|\\[A-Za-z]|[{}]')

def _clean_text(txt: str) -> str:
    """Strip MTEXT inline formatting codes (\\f…;, \\H…;, \\P, braces …)."""
    s = txt.replace('\\P', ' ').replace('\\~', ' ')
    s = _MTEXT_FMT.sub('', s)
    return s.strip()


def parse_dxf(path: str) -> ParsedDXF:
    """Parse an ASCII DXF file and return structured primitives."""
    with open(path, 'r', encoding='utf-8', errors='replace') as f:
        raw = f.read()

    lines_raw = [l.rstrip('\r') for l in raw.split('\n')]
    pairs = []
    i = 0
    while i + 1 < len(lines_raw):
        pairs.append((lines_raw[i].strip(), lines_raw[i+1]))
        i += 2

    result = ParsedDXF()

    # ── HEADER ────────────────────────────────────────────────────────────────
    for idx, (c, v) in enumerate(pairs):
        if c == '9' and v.strip() == '$INSUNITS' and idx + 1 < len(pairs):
            try:
                iu = int(pairs[idx+1][1].strip())
                result.insunits = iu
                result.unit_to_mm = INSUNITS_TO_MM.get(iu, 25.4)
            except ValueError:
                pass
        elif c == '9' and v.strip() == '$ACADVER' and idx + 1 < len(pairs):
            result.acadver = pairs[idx+1][1].strip()

    # ── helper: split pairs into entity records by code 0 ─────────────────────
    def section_pairs(sec_name):
        start = end = None
        for idx, (c, v) in enumerate(pairs):
            if c == '0' and v.strip() == 'SECTION':
                if idx + 1 < len(pairs) and pairs[idx+1][1].strip() == sec_name:
                    start = idx
            if start is not None and c == '0' and v.strip() == 'ENDSEC':
                end = idx; break
        return pairs[start:end] if start else []

    def split_entities(sec_pairs):
        ents = []; cur = None
        for c, v in sec_pairs:
            if c == '0':
                if cur: ents.append(cur)
                cur = [(c, v)]
            elif cur is not None:
                cur.append((c, v))
        if cur: ents.append(cur)
        return ents

    def layer_of(ent):
        for c, v in ent:
            if c == '8': return v.strip()
        return ''

    def parse_line_entity(e, lyr, lid):
        d = {}
        for c, v in e:
            if c == '10': d['x1'] = float(v)
            elif c == '20': d['y1'] = float(v)
            elif c == '11': d['x2'] = float(v)
            elif c == '21': d['y2'] = float(v)
        if 'x2' in d and 'x1' in d and 'y1' in d and 'y2' in d:
            dx = d['x2'] - d['x1']; dy = d['y2'] - d['y1']
            L = math.hypot(dx, dy)
            if L > 1e-6:
                return DXFLine(
                    id=lid, layer=lyr,
                    x1=d['x1'], y1=d['y1'], x2=d['x2'], y2=d['y2'],
                    length=L,
                    angle_deg=math.degrees(math.atan2(dy, dx)) % 180,
                    mid_x=(d['x1']+d['x2'])/2, mid_y=(d['y1']+d['y2'])/2,
                )
        return None

    def parse_insert_entity(e, lyr, iid):
        d = {'bn': None, 'x': 0.0, 'y': 0.0, 'sx': 1.0, 'sy': 1.0, 'rot': 0.0}
        for c, v in e:
            if c == '2': d['bn'] = v.strip()
            elif c == '10': d['x'] = float(v)
            elif c == '20': d['y'] = float(v)
            elif c == '41': d['sx'] = float(v)
            elif c == '42': d['sy'] = float(v)
            elif c == '50':
                try: d['rot'] = float(v)
                except (ValueError, TypeError): pass
        if d['bn']:
            return DXFInsert(
                layer=lyr, block_name=d['bn'],
                x=d['x'], y=d['y'], scale_x=d['sx'], scale_y=d['sy'],
                rotation=d['rot'], id=iid,
            )
        return None

    def parse_polyline_with_vertices(raw_list, idx, pid):
        """Parse LWPOLYLINE or R12 POLYLINE -> VERTEX -> SEQEND; return (poly_or_none, next_idx)."""
        e = raw_list[idx]
        etype = e[0][1].strip()
        lyr = layer_of(e)
        vertices = []
        flags = 0
        px = None
        for c, v in e:
            if c == '70':
                try: flags = int(v)
                except (ValueError, TypeError): flags = 0
            elif c == '10':
                try: px = float(v)
                except (ValueError, TypeError): px = None
            elif c == '20' and px is not None:
                try:
                    py = float(v)
                    vertices.append((px, py))
                except (ValueError, TypeError): pass
                px = None

        next_idx = idx + 1
        if etype == 'POLYLINE':
            # In AutoCAD R11/R12 (AC1009), POLYLINE vertices follow as separate
            # VERTEX records terminated by SEQEND.
            r12_verts = []
            while next_idx < len(raw_list):
                nxt = raw_list[next_idx]
                nt = nxt[0][1].strip()
                if nt == 'VERTEX':
                    vx = vy = None
                    vflags = 0
                    for c, v in nxt:
                        if c == '70':
                            try: vflags = int(v)
                            except (ValueError, TypeError): vflags = 0
                        elif c == '10':
                            try: vx = float(v)
                            except (ValueError, TypeError): pass
                        elif c == '20':
                            try: vy = float(v)
                            except (ValueError, TypeError): pass
                    # Skip spline frame control points (bit 16) / 3D face records if missing XY
                    if vx is not None and vy is not None and not (vflags & 16):
                        r12_verts.append((vx, vy))
                    next_idx += 1
                elif nt == 'SEQEND':
                    next_idx += 1
                    break
                else:
                    break
            if r12_verts:
                vertices = r12_verts

        # A closed polygon requires at least 3 vertices even if code 70 bit 0 is set.
        is_closed = bool(flags & 1) and len(vertices) >= 3
        if len(vertices) >= 2:
            return DXFPolyline(
                id=pid, layer=lyr, vertices=vertices,
                is_closed=is_closed, is_lwpolyline=(etype == 'LWPOLYLINE'),
            ), next_idx
        return None, next_idx

    # ── ENTITIES ───────────────────────────────────────────────────────────────
    ent_id = 0
    text_items = []   # (x, y, text, layer) collected, then ordered top→bottom, left→right
    ent_records = split_entities(section_pairs('ENTITIES'))
    ei = 0
    while ei < len(ent_records):
        e = ent_records[ei]
        etype = e[0][1].strip()
        lyr = layer_of(e)

        if etype == 'LINE':
            ln = parse_line_entity(e, lyr, ent_id)
            if ln is not None:
                result.lines.append(ln)
                ent_id += 1
            ei += 1

        elif etype == 'ARC':
            d = {}
            for c, v in e:
                if c == '10': d['cx'] = float(v)
                elif c == '20': d['cy'] = float(v)
                elif c == '40': d['r'] = float(v)
            if 'r' in d:
                result.arcs.append(DXFArc(layer=lyr, cx=d.get('cx',0),
                                           cy=d.get('cy',0), radius=d['r']))
            ei += 1

        elif etype == 'INSERT':
            ins = parse_insert_entity(e, lyr, ent_id)
            if ins is not None:
                result.inserts.append(ins)
                ent_id += 1
            ei += 1

        elif etype in ('LWPOLYLINE', 'POLYLINE'):
            poly, ei = parse_polyline_with_vertices(ent_records, ei, ent_id)
            if poly is not None:
                result.polylines.append(poly)
                ent_id += 1

        elif etype == 'HATCH':
            h = _parse_hatch(e, lyr)
            if h is not None:
                result.hatches.append(h)
            ei += 1

        elif etype in ('MTEXT', 'TEXT'):
            # MTEXT main text is code 1 (with 250-char chunks in code 3 before it);
            # single-line TEXT is code 1. Insertion point is code 10/20.
            chunks = []; tx = ty = 0.0
            for c, v in e:
                if c == '1': chunks.append(v)
                elif c == '3': chunks.append(v)        # MTEXT continuation
                elif c == '10':
                    try: tx = float(v)
                    except ValueError: pass
                elif c == '20':
                    try: ty = float(v)
                    except ValueError: pass
            clean = _clean_text(''.join(chunks))
            if clean:
                text_items.append((tx, ty, clean, lyr))
            ei += 1

        else:
            ei += 1

    # Order text top→bottom then left→right so a schedule reads like a table.
    text_items.sort(key=lambda t: (-round(t[1], 1), round(t[0], 1)))
    result.text_records = text_items
    result.texts = [(x, y, txt) for (x, y, txt, _lyr) in text_items]
    result.mtext = [t[2] for t in text_items]

    # ── BLOCKS ────────────────────────────────────────────────────────────────
    # Group each block's pairs (from its BLOCK marker up to ENDBLK), split into
    # entity records, and collect HATCH, ARC, INSERT, LINE and POLYLINE/VERTEX.
    block_sec = section_pairs('BLOCKS')
    blocks_raw = []
    cur = None
    for c, v in block_sec:
        if c == '0' and v.strip() == 'BLOCK':
            cur = [(c, v)]
            blocks_raw.append(cur)
        elif c == '0' and v.strip() == 'ENDBLK':
            cur = None
        elif cur is not None:
            cur.append((c, v))

    for raw_blk in blocks_raw:
        ents = split_entities(raw_blk)
        if not ents:
            continue
        header = ents[0]   # the BLOCK record itself
        name = None
        bx = by = 0.0      # BLOCK base point (codes 10/20 on the BLOCK record)
        for c, v in header:
            if c == '2' and name is None:
                name = v.strip()
            elif c == '10':
                try: bx = float(v)
                except (ValueError, TypeError): pass
            elif c == '20':
                try: by = float(v)
                except (ValueError, TypeError): pass
        if not name:
            continue
        hatches = []
        arc_radii = []
        arc_records = []
        nested = []        # nested INSERTs (columns are often inside a grid container)
        blk_lines = []
        blk_polys = []
        bi = 1
        while bi < len(ents):
            ent = ents[bi]
            etype = ent[0][1].strip()
            blyr = layer_of(ent)
            if etype == 'HATCH':
                h = _parse_hatch(ent, blyr)
                if h is not None:
                    hatches.append(h)
                bi += 1
            elif etype == 'ARC':
                ad = {}
                for c, v in ent:
                    try:
                        if c == '10': ad['cx'] = float(v)
                        elif c == '20': ad['cy'] = float(v)
                        elif c == '40': ad['r'] = float(v)
                        elif c == '50': ad['a0'] = float(v)
                        elif c == '51': ad['a1'] = float(v)
                    except (ValueError, TypeError):
                        pass
                if 'r' in ad:
                    arc_radii.append(ad['r'])
                    arc_records.append(DXFArc(
                        layer=blyr,
                        cx=ad.get('cx', 0.0),
                        cy=ad.get('cy', 0.0),
                        radius=ad['r'],
                        start_angle_deg=ad.get('a0', 0.0),
                        end_angle_deg=ad.get('a1', 360.0),
                    ))
                bi += 1
            elif etype == 'INSERT':
                ins = parse_insert_entity(ent, blyr, f"blk:{name}:ins:{len(nested)}")
                if ins is not None:
                    nested.append(ins)
                bi += 1
            elif etype == 'LINE':
                ln = parse_line_entity(ent, blyr, len(blk_lines))
                if ln is not None:
                    blk_lines.append(ln)
                bi += 1
            elif etype in ('LWPOLYLINE', 'POLYLINE'):
                poly, bi = parse_polyline_with_vertices(ents, bi, len(blk_polys))
                if poly is not None:
                    blk_polys.append(poly)
            else:
                bi += 1
        result.blocks[name] = hatches
        result.block_base[name] = (bx, by)
        if nested:
            result.block_inserts[name] = nested
        if arc_radii:
            result.block_arcs[name] = arc_radii
            result.block_arc_records[name] = arc_records
        if blk_lines:
            result.block_lines[name] = blk_lines
        if blk_polys:
            result.block_polylines[name] = blk_polys

    return result
