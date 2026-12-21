"""Layer-independent structural element classification and rebar association (BBS Phase 3).

Identifies reinforcement-bearing structural elements across arbitrary consultant
layer conventions:
  - footing
  - column
  - beam
  - plinth_beam
  - slab
  - staircase
  - retaining_wall
  - other

And associates Phase 2 `ReinforcementCandidate` entries deterministically via:
  1. Explicit element reference (`element_ref == element.mark`)
  2. Leader link (`LEADER` connecting candidate anchor to element boundary)
  3. Spatial containment (role-aware tie-breaking for column-inside-footing)
  4. Spatial proximity (bounded radius, tagged `inferred`)

Unassociated candidates are explicitly retained in `unassociated_candidate_ids`
for Phase 4 human review — never silently dropped or randomly assigned.
"""
from __future__ import annotations

import hashlib
import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from statistics import median
from typing import Any

from bbs import BBS_SCHEMA_VERSION
from bbs.models import (
    AssociationMethod,
    ClassificationMethod,
    ClassificationReport,
    DXFInventory,
    EntityRecord,
    RebarAssociation,
    ReinforcementCandidate,
    ReinforcementExtractionReport,
    SourceReference,
    StructuralElement,
    StructuralElementType,
    VerificationStatus,
)
from bbs.text_rebar_parser import normalize_rebar_text

# Element label rules (order matters: most specific first!)
_LABEL_PATTERNS: list[tuple[StructuralElementType, re.Pattern[str], str]] = [
    (
        "plinth_beam",
        re.compile(
            r"\b(?:PLINTH\s+BEAM|TIE\s+BEAM|GRADE\s+BEAM)\s*(?:[-:=]?\s*(PB|TB|GB)[-:\s]?(\d{1,3}[A-Z]?))?\b|\b(PB|TB|GB)[-\s]?(\d{1,3}[A-Z]?)\b",
            re.I,
        ),
        "PB",
    ),
    (
        "retaining_wall",
        re.compile(
            r"\b(?:RETAINING\s+WALL|BASEMENT\s+WALL|STEM\s+WALL)\s*(?:[-:=]?\s*(RW|BW)[-:\s]?(\d{1,3}[A-Z]?))?\b|\b(RW)[-\s]?(\d{1,3}[A-Z]?)\b",
            re.I,
        ),
        "RW",
    ),
    (
        "staircase",
        re.compile(
            r"\b(?:STAIR\s*CASE|STAIRS?|WAIST\s+SLAB|FLIGHT)\s*(?:[-:=]?\s*(ST|SC)[-:\s]?(\d{1,3}[A-Z]?))?\b|\b(ST)[-\s]?(\d{1,3}[A-Z]?)\b",
            re.I,
        ),
        "ST",
    ),
    (
        "footing",
        re.compile(
            r"\b(?:ISOLATED\s+FOOTING|COMBINED\s+FOOTING|PILE\s+CAP|MAT\s+FOUNDATION|RAFT(?:\s+FOUNDATION)?|FOOTING|FTG)\s*(?:[-:=]?\s*(F|FTG|PC)[-:\s]?(\d{1,3}[A-Z]?))?\b|\b(FTG|PC)[-\s]?(\d{1,3}[A-Z]?)\b|\b(F)[-\s]?(\d{1,3}[A-Z]?)\b",
            re.I,
        ),
        "F",
    ),
    (
        "column",
        re.compile(
            r"\b(?:RC\s+COLUMN|RCC\s+COLUMN|COLUMN|PEDESTAL|COL)\s*(?:[-:=]?\s*(C|COL|P)[-:\s]?(\d{1,3}[A-Z]?))?\b|\b(COL)[-\s]?(\d{1,3}[A-Z]?)\b|\b(C)[-\s]?(\d{1,3}[A-Z]?)\b",
            re.I,
        ),
        "C",
    ),
    (
        "beam",
        re.compile(
            r"\b(?:FLOOR\s+BEAM|ROOF\s+BEAM|HIDDEN\s+BEAM|BEAM)\s*(?:[-:=]?\s*(B|FB|RB|HB)[-:\s]?(\d{1,3}[A-Z]?))?\b|\b(FB|RB|HB)[-\s]?(\d{1,3}[A-Z]?)\b|\b(B)[-\s]?(\d{1,3}[A-Z]?)\b",
            re.I,
        ),
        "B",
    ),
    (
        "slab",
        re.compile(
            r"\b(?:ONE[\s\-]?WAY\s+SLAB|TWO[\s\-]?WAY\s+SLAB|CANTILEVER\s+SLAB|ROOF\s+SLAB|FLOOR\s+SLAB|SLAB)\s*(?:[-:=]?\s*(S|SL)[-:\s]?(\d{1,3}[A-Z]?))?\b|\b(S)[-\s]?(\d{1,3}[A-Z]?)\b",
            re.I,
        ),
        "S",
    ),
    (
        "other",
        re.compile(
            r"\b(?:SHEAR\s+WALL|LINTEL(?:\s+BEAM)?|SUNSHADE|CHAJJA|CORBEL|DROP\s+PANEL|PARAPET|WATER\s+TANK|SUMP)\s*(?:[-:=]?\s*(SW|LB|L)[-:\s]?(\d{1,3}[A-Z]?))?\b|\b(SW)[-\s]?(\d{1,3}[A-Z]?)\b",
            re.I,
        ),
        "SW",
    ),
]

# Floor / level label rules (exclude element names like "PLINTH BEAM" or "ROOF BEAM")
_FLOOR_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(?:FOUNDATION(?:\s+PLAN|\s+LEVEL)?|FOOTING\s+LEVEL|SUB[\s\-]?STRUCTURE|FNDN)\b", re.I), "FOUNDATION"),
    (re.compile(r"\b(?:PLINTH\s+LEVEL|PLINTH\s+FLOOR|PLINTH\s+PLAN|AT\s+PLINTH|\bPLINTH\b(?!\s+BEAM))\b", re.I), "PLINTH"),
    (re.compile(r"\b(?:BASEMENT\s*(\d+)?|BSMT)\b(?!\s+WALL)", re.I), "BASEMENT"),
    (re.compile(r"\b(?:GROUND\s+FLOOR|G\.?\s*F\.?(?:\s+LEVEL|\s+SLAB|\s+BEAM|\s+PLAN)?)\b", re.I), "GF"),
    (re.compile(r"\b(?:FIRST\s+FLOOR|1ST\s+FLOOR|F\.?\s*F\.?(?:\s+LEVEL|\s+SLAB|\s+BEAM|\s+PLAN)?)\b", re.I), "FF"),
    (re.compile(r"\b(?:SECOND\s+FLOOR|2ND\s+FLOOR|S\.?\s*F\.?(?:\s+LEVEL|\s+SLAB|\s+BEAM|\s+PLAN)?)\b", re.I), "SF"),
    (re.compile(r"\b(?:THIRD\s+FLOOR|3RD\s+FLOOR|T\.?\s*F\.?(?:\s+LEVEL|\s+SLAB|\s+BEAM|\s+PLAN)?)\b", re.I), "TF"),
    (re.compile(r"\b(?:TERRACE|ROOF\s+LEVEL|ROOF\s+FLOOR|ROOF\s+PLAN|TOP\s+FLOOR)\b", re.I), "TERRACE"),
    (re.compile(r"\b(?:TYPICAL\s+FLOOR|TYP\.?\s*FLOOR)\b", re.I), "TYPICAL"),
]
_LEVEL_ELEV_RE = re.compile(r"\b(?:LVL|LEVEL|EL)\s*[:=]?\s*([+\-]?\d+(?:\.\d+)?)\s*(m|mm)?\b", re.I)

# Dimension patterns in element labels
_DIM_3_RE = re.compile(
    r"\b(\d{2,4}(?:\.\d+)?)\s*[x×X]\s*(\d{2,4}(?:\.\d+)?)\s*[x×X]\s*(\d{2,4}(?:\.\d+)?)(?:\s*(mm|cm|m))?\b"
)
_DIM_2_RE = re.compile(
    r"\b(\d{2,4}(?:\.\d+)?)\s*[x×X]\s*(\d{2,4}(?:\.\d+)?)(?:\s*(mm|cm|m))?\b"
)
_THK_RE = re.compile(
    r"\b(?:THK|THICKNESS|D|DEPTH|H|HEIGHT)\s*[:=]?\s*(\d{2,4}(?:\.\d+)?)\s*(mm|cm|m)?\b"
    r"|\b(\d{2,4}(?:\.\d+)?)\s*(mm|cm|m)?\s*(?:THK|THICKNESS)\b",
    re.I,
)
_NOS_RE = re.compile(r"\b(\d{1,3})\s*(?:nos\.?|no\.?|off|pcs\.?)\b", re.I)

# Guard against classifying bar-mark tokens or rebar callouts as dedicated element labels
_BAR_MARK_PREFIX_RE = re.compile(r"\b(?:BAR\s*MARK|BM|MK)\s*[-:=]?\s*[A-Z]{0,3}\d", re.I)
_REBAR_CTX_GUARD_RE = re.compile(
    r"\b\d{1,3}\s*[-–\s]\s*(?:Fe\s*\d+D?|HYSD|TMT|CTD|TOR|MS|[TYRØ#])\s*\d{1,2}\b|\b\d{1,2}\s*[Ø#]|@",
    re.I,
)
_FULL_ELEM_KEYWORD_RE = re.compile(
    r"\b(?:FOOTING|FTG|PILE\s+CAP|RAFT|MAT\s+FOUNDATION|COLUMN|COL|PEDESTAL|PLINTH\s+BEAM|TIE\s+BEAM|GRADE\s+BEAM|BEAM|SLAB|STAIR|WAIST\s+SLAB|RETAINING\s+WALL|BASEMENT\s+WALL|STEM\s+WALL|SHEAR\s+WALL|LINTEL|SUNSHADE|CHAJJA|CORBEL|PARAPET|WATER\s+TANK|SUMP)\b",
    re.I,
)


@dataclass
class _ElementLabel:
    element_type: StructuralElementType
    mark: str | None
    raw_text: str
    norm_text: str
    x_mm: float
    y_mm: float
    layer: str
    source_ref: SourceReference
    dimensions_mm: dict[str, float] = field(default_factory=dict)
    instance_count: int | None = None
    floor_hint: str | None = None
    is_dedicated_label: bool = False  # True when not just an embedded rebar callout


@dataclass
class _FloorTag:
    floor_level: str
    raw_text: str
    x_mm: float
    y_mm: float
    source_uid: str


def _elem_id(etype: StructuralElementType, key: str) -> str:
    h = hashlib.sha1(f"{etype}|{key}".encode("utf-8")).hexdigest()[:10]
    return f"elem:{etype}:{h}"


def _source_ref(ent: EntityRecord) -> SourceReference:
    return SourceReference(
        uid=ent.uid,
        handle=ent.handle,
        entity_type=ent.entity_type,
        space=ent.space,
        layer=ent.layer,
        block_name=ent.block_name,
        block_path=ent.block_path,
    )


def _to_mm(value: float, unit: str | None) -> float:
    u = (unit or "mm").strip().lower()
    if u == "m":
        return value * 1000.0
    if u == "cm":
        return value * 10.0
    return value


def _detect_floor_tag(norm_text: str) -> str | None:
    for pattern, canon in _FLOOR_PATTERNS:
        m = pattern.search(norm_text)
        if m:
            if canon == "BASEMENT" and m.group(1):
                return f"BASEMENT_{m.group(1)}"
            return canon
    m_el = _LEVEL_ELEV_RE.search(norm_text)
    if m_el:
        unit = (m_el.group(2) or "m").lower()
        return f"LVL_{m_el.group(1)}{unit}"
    return None


def _parse_label_dimensions(norm_text: str, etype: StructuralElementType) -> dict[str, float]:
    dims: dict[str, float] = {}
    m3 = _DIM_3_RE.search(norm_text)
    if m3:
        unit = m3.group(4) or "mm"
        a, b, c = (_to_mm(float(m3.group(i)), unit) for i in (1, 2, 3))
        if etype == "footing":
            dims["width_mm"] = round(min(a, b), 2)
            dims["length_mm"] = round(max(a, b), 2)
            dims["depth_mm"] = round(c, 2)
        else:
            dims["width_mm"] = round(min(a, b), 2)
            dims["depth_mm"] = round(max(a, b), 2)
            dims["length_mm"] = round(c, 2)
        return dims

    m2 = _DIM_2_RE.search(norm_text)
    if m2:
        unit = m2.group(3) or "mm"
        a, b = _to_mm(float(m2.group(1)), unit), _to_mm(float(m2.group(2)), unit)
        if etype in ("beam", "plinth_beam"):
            dims["width_mm"] = round(min(a, b), 2)
            dims["depth_mm"] = round(max(a, b), 2)
        elif etype == "column":
            dims["width_mm"] = round(min(a, b), 2)
            dims["depth_mm"] = round(max(a, b), 2)
        else:
            dims["width_mm"] = round(min(a, b), 2)
            dims["length_mm"] = round(max(a, b), 2)

    mt = _THK_RE.search(norm_text)
    if mt:
        raw_val = mt.group(1) or mt.group(3)
        raw_unit = mt.group(2) or mt.group(4) or "mm"
        val = _to_mm(float(raw_val), raw_unit)
        if 50.0 <= val <= 5000.0:
            if etype == "slab":
                dims.setdefault("thickness_mm", round(val, 2))
            elif etype in ("footing", "beam", "plinth_beam"):
                dims.setdefault("depth_mm", round(val, 2))
            elif etype == "retaining_wall":
                dims.setdefault("thickness_mm", round(val, 2))
            else:
                dims.setdefault("depth_mm", round(val, 2))
    return dims


def _extract_labels_and_floors(
    inventory: DXFInventory,
) -> tuple[list[_ElementLabel], list[_FloorTag]]:
    labels: list[_ElementLabel] = []
    floors: list[_FloorTag] = []

    def _scan_text(raw: str, x_mm: float, y_mm: float, layer: str, sref: SourceReference) -> None:
        norm = normalize_rebar_text(raw)
        if not norm:
            return

        floor_hit = _detect_floor_tag(norm)
        if floor_hit:
            floors.append(
                _FloorTag(
                    floor_level=floor_hit,
                    raw_text=raw.strip(),
                    x_mm=x_mm,
                    y_mm=y_mm,
                    source_uid=sref.uid,
                )
            )

        # Strip explicit "BAR MARK BM-01" prefix so BM-01 isn't confused with an element
        scrubbed = _BAR_MARK_PREFIX_RE.sub("", norm).strip()
        if not scrubbed:
            return

        matched_type: StructuralElementType | None = None
        matched_mark: str | None = None
        for etype, pat, default_prefix in _LABEL_PATTERNS:
            m = pat.search(scrubbed)
            if not m:
                continue
            # Avoid classifying pure "B/W" or "C/C" or "S/F" fragments
            if m.start() > 0 and scrubbed[m.start() - 1] == "/":
                continue
            # Extract (prefix, num) from whichever capture group pair matched
            groups = [g for g in m.groups() if g is not None]
            if len(groups) >= 2:
                pfx = groups[0].upper()
                num = groups[1].upper()
                if pfx in ("FTG", "FOOTING"):
                    pfx = "F"
                elif pfx == "COL":
                    pfx = "C"
                elif pfx == "SL":
                    pfx = "S"
                elif pfx == "SC":
                    pfx = "ST"
                matched_mark = f"{pfx}{num}"
            elif len(groups) == 1 and groups[0].isdigit():
                matched_mark = f"{default_prefix}{groups[0]}"
            matched_type = etype
            break

        if matched_type is None:
            return

        # A text containing rebar callout tokens is only a dedicated element label
        # if it also contains an explicit structural element keyword (e.g. "FOOTING F1 ...").
        has_rebar_token = bool(_REBAR_CTX_GUARD_RE.search(scrubbed))
        has_elem_keyword = bool(_FULL_ELEM_KEYWORD_RE.search(scrubbed))
        is_dedicated = (not has_rebar_token) or has_elem_keyword
        if not is_dedicated:
            return

        dims = _parse_label_dimensions(norm, matched_type)
        m_nos = _NOS_RE.search(norm)
        inst_cnt = int(m_nos.group(1)) if (m_nos and is_dedicated) else None

        labels.append(
            _ElementLabel(
                element_type=matched_type,
                mark=matched_mark,
                raw_text=raw.strip(),
                norm_text=norm,
                x_mm=x_mm,
                y_mm=y_mm,
                layer=layer,
                source_ref=sref,
                dimensions_mm=dims,
                instance_count=inst_cnt,
                floor_hint=floor_hit,
                is_dedicated_label=is_dedicated,
            )
        )

    for ent in inventory.entities:
        if ent.space not in ("model", "block_instance"):
            continue
        sref = _source_ref(ent)
        if ent.entity_type == "TEXT":
            txt = str(ent.geometry.get("text") or "").strip()
            _scan_text(
                txt,
                float(ent.geometry.get("x_mm", 0.0)),
                float(ent.geometry.get("y_mm", 0.0)),
                ent.layer,
                sref,
            )
        elif ent.entity_type == "MTEXT":
            lines = ent.geometry.get("lines") or []
            if not lines:
                fb = str(ent.geometry.get("text") or "").strip()
                lines = [fb] if fb else []
            x0 = float(ent.geometry.get("x_mm", 0.0))
            y0 = float(ent.geometry.get("y_mm", 0.0))
            for idx, ln in enumerate(lines):
                _scan_text(ln, x0, y0 - idx * 10.0, ent.layer, sref)
        elif ent.entity_type == "INSERT" and ent.attributes:
            for aidx, attr in enumerate(ent.attributes):
                val = str(attr.value or "").strip()
                if not val:
                    continue
                ax = float(attr.x_mm if attr.x_mm is not None else ent.geometry.get("x_mm", 0.0))
                ay = float(attr.y_mm if attr.y_mm is not None else ent.geometry.get("y_mm", 0.0))
                aref = SourceReference(
                    uid=f"{ent.uid}:attr:{attr.tag}:{aidx}",
                    handle=attr.handle or ent.handle,
                    entity_type="ATTRIB",
                    space=ent.space,
                    layer=attr.layer or ent.layer,
                    block_name=ent.block_name,
                    block_path=ent.block_path,
                )
                _scan_text(val, ax, ay, attr.layer or ent.layer, aref)

    return labels, floors


def _bbox_contains(outer: list[float], inner: list[float], tol: float = 1.0) -> bool:
    return (
        inner[0] >= outer[0] - tol
        and inner[1] >= outer[1] - tol
        and inner[2] <= outer[2] + tol
        and inner[3] <= outer[3] + tol
    )


def _point_in_bbox(px: float, py: float, bbox: list[float], pad: float = 0.0) -> bool:
    return (
        bbox[0] - pad <= px <= bbox[2] + pad
        and bbox[1] - pad <= py <= bbox[3] + pad
    )


def _point_to_bbox_dist(px: float, py: float, bbox: list[float]) -> float:
    dx = max(bbox[0] - px, 0.0, px - bbox[2])
    dy = max(bbox[1] - py, 0.0, py - bbox[3])
    return math.hypot(dx, dy)


def _bbox_area(bb: list[float]) -> float:
    return max(0.0, bb[2] - bb[0]) * max(0.0, bb[3] - bb[1])


def _extract_leader_links(inventory: DXFInventory) -> list[tuple[list[float], list[float]]]:
    out: list[tuple[list[float], list[float]]] = []
    for ent in inventory.entities:
        if ent.entity_type == "LEADER" and ent.space in ("model", "block_instance"):
            pts = ent.geometry.get("points_mm") or []
            if len(pts) >= 2:
                out.append((pts[0], pts[-1]))
    return out


def _detect_staircase_tread_groups(
    inventory: DXFInventory,
) -> list[tuple[list[float], list[SourceReference], dict[str, float]]]:
    """Detect >= 5 parallel lines spaced 220..350 mm apart (staircase treads)."""
    buckets: dict[tuple[str, int, int], list[EntityRecord]] = defaultdict(list)
    for ent in inventory.entities:
        if ent.space not in ("model", "block_instance") or ent.entity_type != "LINE":
            continue
        length = float(ent.geometry.get("length_mm") or 0.0)
        if not (700.0 <= length <= 2500.0):
            continue
        ang = float(ent.geometry.get("angle_deg") or 0.0) % 180.0
        ab = int(round(ang / 2.0)) % 90
        lb = int(round(length / 50.0))
        buckets[(ent.layer, ab, lb)].append(ent)

    groups: list[tuple[list[float], list[SourceReference], dict[str, float]]] = []
    for (_lyr, _ab, _lb), lines in buckets.items():
        if len(lines) < 5:
            continue
        ref_ang = math.radians(float(lines[0].geometry.get("angle_deg") or 0.0))
        ux, uy = math.cos(ref_ang), math.sin(ref_ang)
        nx, ny = -uy, ux

        enriched = []
        for ln in lines:
            g = ln.geometry
            p0 = min(g["x1_mm"] * ux + g["y1_mm"] * uy, g["x2_mm"] * ux + g["y2_mm"] * uy)
            p1 = max(g["x1_mm"] * ux + g["y1_mm"] * uy, g["x2_mm"] * ux + g["y2_mm"] * uy)
            perp = g["mid_x_mm"] * nx + g["mid_y_mm"] * ny
            enriched.append((perp, p0, p1, ln))
        enriched.sort(key=lambda r: r[0])

        cur = [enriched[0]]
        clusters: list[list[Any]] = []
        for item in enriched[1:]:
            prev = cur[-1]
            gap = item[0] - prev[0]
            ov = min(item[2], prev[2]) - max(item[1], prev[1])
            min_len = min(item[3].geometry["length_mm"], prev[3].geometry["length_mm"])
            if 220.0 <= gap <= 350.0 and ov >= 0.7 * min_len:
                cur.append(item)
            else:
                if len(cur) >= 5:
                    clusters.append(cur)
                cur = [item]
        if len(cur) >= 5:
            clusters.append(cur)

        for cl in clusters:
            gaps = [cl[i + 1][0] - cl[i][0] for i in range(len(cl) - 1)]
            med_gap = float(median(gaps))
            if med_gap <= 0:
                continue
            if any(abs(g - med_gap) > max(20.0, 0.15 * med_gap) for g in gaps):
                continue
            xs: list[float] = []
            ys: list[float] = []
            refs: list[SourceReference] = []
            for item in cl:
                ln = item[3]
                if ln.bbox_mm:
                    xs.extend([ln.bbox_mm[0], ln.bbox_mm[2]])
                    ys.extend([ln.bbox_mm[1], ln.bbox_mm[3]])
                refs.append(_source_ref(ln))
            bbox = [round(min(xs), 3), round(min(ys), 3), round(max(xs), 3), round(max(ys), 3)]
            tread_w = round(float(median(it[3].geometry["length_mm"] for it in cl)), 2)
            groups.append(
                (
                    bbox,
                    refs,
                    {
                        "flight_width_mm": tread_w,
                        "tread_mm": round(med_gap, 1),
                        "tread_count": float(len(cl)),
                        "run_length_mm": round(med_gap * (len(cl) - 1), 1),
                    },
                )
            )
    return groups


def _assign_floor(
    bbox_mm: list[float] | None,
    label_floor: str | None,
    floors: list[_FloorTag],
) -> tuple[str, VerificationStatus]:
    if label_floor:
        return label_floor, "confirmed"
    if not floors:
        return "UNASSIGNED", "missing"
    distinct = {f.floor_level for f in floors}
    if len(distinct) == 1:
        return next(iter(distinct)), "inferred"
    if bbox_mm is None:
        return "UNASSIGNED", "missing"

    cx = (bbox_mm[0] + bbox_mm[2]) / 2.0
    cy = (bbox_mm[1] + bbox_mm[3]) / 2.0
    # Prefer the closest floor header positioned above or horizontally aligned with element
    above = [f for f in floors if f.y_mm >= cy - 500.0]
    pool = above if above else floors
    best = min(pool, key=lambda f: math.hypot(f.x_mm - cx, (f.y_mm - cy) * 1.2))
    return best.floor_level, "inferred"


def _layer_hint(layer: str) -> StructuralElementType | None:
    """Weak secondary hint only — never sole classification basis."""
    l = (layer or "").lower()
    if "plinth" in l or re.search(r"\bpb\b", l):
        return "plinth_beam"
    if "retain" in l or re.search(r"\brw\b", l):
        return "retaining_wall"
    if "stair" in l:
        return "staircase"
    if "foot" in l or "ftg" in l or "found" in l:
        return "footing"
    if "col" in l:
        return "column"
    if "beam" in l:
        return "beam"
    if "slab" in l:
        return "slab"
    return None


def _rebar_entity_uids(extraction: ReinforcementExtractionReport) -> set[str]:
    """Identify entity UIDs already consumed as reinforcement shapes (stirrups/ties/dots)."""
    uids: set[str] = set()
    for c in extraction.candidates:
        if c.representation in ("geometry", "mixed") and c.shape_hint in (
            "rectangular_stirrup",
            "circular_stirrup",
            "dot_section",
            "l_bar",
            "u_bar",
            "cranked",
            "straight",
        ):
            for r in c.source_refs:
                if r.entity_type in ("LWPOLYLINE", "POLYLINE", "CIRCLE", "LINE"):
                    uids.add(r.uid)
    return uids


def _is_sheet_border(ent: EntityRecord, total_bounds: list[float] | None) -> bool:
    if not ent.bbox_mm or not total_bounds:
        return False
    w = ent.bbox_mm[2] - ent.bbox_mm[0]
    h = ent.bbox_mm[3] - ent.bbox_mm[1]
    if max(w, h) < 15_000.0:
        return False
    tot_area = _bbox_area(total_bounds)
    if tot_area <= 0:
        return False
    return (_bbox_area(ent.bbox_mm) / tot_area) >= 0.90


def _required_missing_details(
    etype: StructuralElementType,
    dims: dict[str, float],
    floor_status: VerificationStatus,
    associated_ids: list[str],
) -> list[str]:
    missing: list[str] = []
    if not dims:
        missing.append("section_dimensions")
    elif etype in ("column", "footing", "beam", "plinth_beam") and not (
        "depth_mm" in dims or "height_mm" in dims or "diameter_mm" in dims
    ):
        missing.append("element_depth_or_height")
    elif etype in ("slab", "retaining_wall") and "thickness_mm" not in dims:
        missing.append("element_thickness")
    if floor_status == "missing":
        missing.append("floor_level")
    if not associated_ids:
        missing.append("reinforcement_entries")
    return missing


def _associate_candidates(
    elements: list[StructuralElement],
    candidates: list[ReinforcementCandidate],
    leader_links: list[tuple[list[float], list[float]]],
) -> tuple[list[RebarAssociation], list[str]]:
    associations: list[RebarAssociation] = []
    unassociated: list[str] = []

    by_mark: dict[str, list[StructuralElement]] = defaultdict(list)
    for el in elements:
        if el.mark:
            by_mark[el.mark.upper()].append(el)

    for cand in candidates:
        matched: tuple[StructuralElement, AssociationMethod, float, float | None, str] | None = None

        # Priority 1: Explicit element reference (element_ref == element.mark)
        if cand.element_ref:
            targets = by_mark.get(cand.element_ref.upper()) or []
            if len(targets) == 1:
                matched = (
                    targets[0],
                    "explicit_ref",
                    0.95,
                    0.0,
                    f"Matched explicit element reference '{cand.element_ref}'.",
                )
            elif len(targets) > 1 and cand.anchor_xy_mm:
                ax, ay = cand.anchor_xy_mm
                nearest = min(
                    targets,
                    key=lambda el: _point_to_bbox_dist(ax, ay, el.bbox_mm) if el.bbox_mm else float("inf"),
                )
                d = _point_to_bbox_dist(ax, ay, nearest.bbox_mm) if nearest.bbox_mm else None
                matched = (
                    nearest,
                    "explicit_ref",
                    0.90,
                    round(d, 2) if d is not None else None,
                    f"Matched explicit reference '{cand.element_ref}' (disambiguated by proximity).",
                )

        # Priority 2: Leader link connecting candidate anchor to element bbox
        if matched is None and cand.anchor_xy_mm and leader_links:
            ax, ay = cand.anchor_xy_mm
            for p0, p1 in leader_links:
                other = None
                if math.hypot(ax - p0[0], ay - p0[1]) <= 250.0:
                    other = p1
                elif math.hypot(ax - p1[0], ay - p1[1]) <= 250.0:
                    other = p0
                if other is None:
                    continue
                hit_els = [
                    el for el in elements if el.bbox_mm and _point_in_bbox(other[0], other[1], el.bbox_mm, pad=250.0)
                ]
                if hit_els:
                    hit_els.sort(key=lambda e: _bbox_area(e.bbox_mm or [0, 0, 0, 0]))
                    matched = (
                        hit_els[0],
                        "leader_link",
                        0.90,
                        0.0,
                        "Linked via DXF LEADER entity.",
                    )
                    break

        # Priority 3: Spatial containment with role-aware tie-breaking
        if matched is None and cand.anchor_xy_mm:
            ax, ay = cand.anchor_xy_mm
            containing = [
                el for el in elements if el.bbox_mm and _point_in_bbox(ax, ay, el.bbox_mm, pad=10.0)
            ]
            if containing:
                containing.sort(key=lambda e: _bbox_area(e.bbox_mm or [0, 0, 0, 0]))
                chosen = containing[0]
                if len(containing) > 1 and cand.placement_zone == "both_ways":
                    slab_or_ftg = [e for e in containing if e.element_type in ("footing", "slab")]
                    if slab_or_ftg:
                        chosen = slab_or_ftg[0]
                matched = (
                    chosen,
                    "spatial_containment",
                    0.88,
                    0.0,
                    f"Candidate anchor lies inside {chosen.element_type} boundary.",
                )

        # Priority 4: Bounded spatial proximity (inferred)
        if matched is None and cand.anchor_xy_mm:
            ax, ay = cand.anchor_xy_mm
            best_prox: tuple[float, StructuralElement] | None = None
            for el in elements:
                if not el.bbox_mm:
                    continue
                max_rad = 2000.0 if el.element_type in ("slab", "staircase") else 1500.0
                d = _point_to_bbox_dist(ax, ay, el.bbox_mm)
                if d <= max_rad and (best_prox is None or d < best_prox[0]):
                    best_prox = (d, el)
            if best_prox is not None:
                d, el = best_prox
                conf = round(max(0.60, 0.80 - (d / 2000.0) * 0.20), 2)
                matched = (
                    el,
                    "spatial_proximity",
                    conf,
                    round(d, 2),
                    f"Nearest {el.element_type} boundary within {d:.0f} mm.",
                )

        if matched is None:
            unassociated.append(cand.id)
            continue

        el, method, conf, dist_mm, reason = matched
        el.associated_candidate_ids.append(cand.id)
        assoc_status: VerificationStatus = (
            "confirmed"
            if method in ("explicit_ref", "leader_link") and cand.status == "confirmed"
            else "inferred"
        )
        associations.append(
            RebarAssociation(
                candidate_id=cand.id,
                element_id=el.id,
                element_mark=el.mark,
                element_type=el.element_type,
                method=method,
                confidence=conf,
                status=assoc_status,
                distance_mm=dist_mm,
                reason=reason,
                source_uids=[r.uid for r in cand.source_refs],
            )
        )

    return associations, unassociated


def classify_and_associate(
    inventory: DXFInventory,
    extraction: ReinforcementExtractionReport,
) -> ClassificationReport:
    """Classify structural elements and associate extracted reinforcement candidates."""
    warnings: list[str] = []
    if inventory.units.effective_unit_to_mm is None:
        warnings.append(
            "Drawing units are unresolved; geometric structural element classification skipped."
        )

    labels, floors = _extract_labels_and_floors(inventory)
    leader_links = _extract_leader_links(inventory)
    rebar_uids = _rebar_entity_uids(extraction)
    total_bounds = inventory.coordinate_normalization.raw_bounds_mm

    # Collect candidate outer concrete boundaries (closed polylines & structural circles)
    outer_shapes: list[EntityRecord] = []
    if inventory.units.effective_unit_to_mm is not None:
        for ent in inventory.entities:
            if ent.space not in ("model", "block_instance"):
                continue
            if ent.uid in rebar_uids or not ent.bbox_mm:
                continue
            if ent.entity_type in ("LWPOLYLINE", "POLYLINE") and ent.is_closed:
                if _is_sheet_border(ent, total_bounds):
                    continue
                w = ent.bbox_mm[2] - ent.bbox_mm[0]
                h = ent.bbox_mm[3] - ent.bbox_mm[1]
                if min(w, h) >= 150.0 and max(w, h) <= 30_000.0:
                    outer_shapes.append(ent)
            elif ent.entity_type == "CIRCLE":
                d = float(ent.geometry.get("diameter_mm") or 0.0)
                if 200.0 <= d <= 2000.0:
                    outer_shapes.append(ent)

    # Track rebar candidates contained in each outer shape (stirrups/dots/arrays)
    rebar_inside: dict[str, list[ReinforcementCandidate]] = defaultdict(list)
    for ent in outer_shapes:
        if not ent.bbox_mm:
            continue
        for c in extraction.candidates:
            if c.anchor_xy_mm and _point_in_bbox(c.anchor_xy_mm[0], c.anchor_xy_mm[1], ent.bbox_mm, pad=5.0):
                rebar_inside[ent.uid].append(c)

    # Detect which outer shapes enclose a smaller column-sized shape (footing signature)
    encloses_smaller_col: set[str] = set()
    for outer in outer_shapes:
        if not outer.bbox_mm:
            continue
        ow = outer.bbox_mm[2] - outer.bbox_mm[0]
        oh = outer.bbox_mm[3] - outer.bbox_mm[1]
        if min(ow, oh) < 800.0:
            continue
        for inner in outer_shapes:
            if inner.uid == outer.uid or not inner.bbox_mm:
                continue
            iw = inner.bbox_mm[2] - inner.bbox_mm[0]
            ih = inner.bbox_mm[3] - inner.bbox_mm[1]
            if 150.0 <= min(iw, ih) <= 900.0 and max(iw, ih) <= 1200.0:
                if _bbox_contains(outer.bbox_mm, inner.bbox_mm, tol=1.0) and _bbox_area(inner.bbox_mm) < 0.5 * _bbox_area(outer.bbox_mm):
                    encloses_smaller_col.add(outer.uid)
                    break

    # Match labels to outer shapes (smallest containing first, else closest within 1200 mm)
    used_label_indices: set[int] = set()
    shape_labels: dict[str, list[tuple[int, _ElementLabel]]] = defaultdict(list)
    for lidx, lbl in enumerate(labels):
        if not lbl.is_dedicated_label:
            continue
        inside = [
            sh for sh in outer_shapes if sh.bbox_mm and _point_in_bbox(lbl.x_mm, lbl.y_mm, sh.bbox_mm, pad=20.0)
        ]
        if inside:
            inside.sort(key=lambda s: _bbox_area(s.bbox_mm or [0, 0, 0, 0]))
            chosen = inside[0]
            if lbl.element_type == "footing":
                for s in inside:
                    if s.uid in encloses_smaller_col or min(
                        s.bbox_mm[2] - s.bbox_mm[0], s.bbox_mm[3] - s.bbox_mm[1]
                    ) >= 800.0:
                        chosen = s
                        break
            elif lbl.element_type == "column" and (
                chosen.uid in encloses_smaller_col
                or min(chosen.bbox_mm[2] - chosen.bbox_mm[0], chosen.bbox_mm[3] - chosen.bbox_mm[1]) >= 900.0
            ):
                # Column callout placed just beside the column, inside the outer footing box
                nested_cols = [
                    (
                        _point_to_bbox_dist(lbl.x_mm, lbl.y_mm, s.bbox_mm),
                        s,
                    )
                    for s in outer_shapes
                    if s.uid != chosen.uid
                    and s.bbox_mm
                    and _bbox_contains(chosen.bbox_mm, s.bbox_mm, tol=1.0)
                    and min(s.bbox_mm[2] - s.bbox_mm[0], s.bbox_mm[3] - s.bbox_mm[1]) <= 900.0
                    and _point_to_bbox_dist(lbl.x_mm, lbl.y_mm, s.bbox_mm) <= 800.0
                ]
                if nested_cols:
                    nested_cols.sort(key=lambda pair: pair[0])
                    chosen = nested_cols[0][1]
            shape_labels[chosen.uid].append((lidx, lbl))
            continue

        near = []
        for sh in outer_shapes:
            if not sh.bbox_mm:
                continue
            d = _point_to_bbox_dist(lbl.x_mm, lbl.y_mm, sh.bbox_mm)
            if d <= 1200.0:
                near.append((d, sh))
        if near:
            near.sort(key=lambda item: item[0])
            shape_labels[near[0][1].uid].append((lidx, lbl))

    elements: list[StructuralElement] = []

    # 1. Classify geometry shapes
    for sh in outer_shapes:
        bb = sh.bbox_mm
        if not bb:
            continue
        w = bb[2] - bb[0]
        h = bb[3] - bb[1]
        short_s, long_s = min(w, h), max(w, h)
        aspect = long_s / short_s if short_s > 0 else 999.0
        area_m2 = (w * h) / 1e6
        attached = shape_labels.get(sh.uid, [])
        inside_cands = rebar_inside.get(sh.uid, [])
        has_stirrup_or_dots = any(
            c.shape_hint in ("rectangular_stirrup", "circular_stirrup", "dot_section")
            for c in inside_cands
        )
        has_parallel_array = any(c.spacing_mm is not None and c.shape_hint == "straight" for c in inside_cands)

        etype: StructuralElementType | None = None
        method: ClassificationMethod = "geometry_signature"
        reason = ""
        conf = 0.0
        mark: str | None = None
        dims: dict[str, float] = {}
        refs: list[SourceReference] = [_source_ref(sh)]
        lbl_floor: str | None = None
        inst_count = 1
        inst_status: VerificationStatus = "inferred"
        el_warnings: list[str] = []

        if attached:
            lidx, lbl = attached[0]
            for idx_used, other_lbl in attached:
                used_label_indices.add(idx_used)
                refs.append(other_lbl.source_ref)
            etype = lbl.element_type
            mark = lbl.mark
            method = "geometry_with_label"
            reason = f"Boundary matched explicit label '{lbl.raw_text}'."
            conf = 0.92
            lbl_floor = lbl.floor_hint
            if lbl.instance_count is not None:
                inst_count = lbl.instance_count
                inst_status = "confirmed"
            dims.update(lbl.dimensions_mm)
        else:
            # Pure geometry classification (zero mandatory layer assumptions)
            hint = _layer_hint(sh.layer)
            if sh.uid in encloses_smaller_col and aspect <= 2.5:
                etype = "footing"
                reason = "Outer boundary encloses smaller column-sized boundary."
                conf = 0.84
            elif sh.entity_type == "CIRCLE" and (has_stirrup_or_dots or hint == "column"):
                etype = "column"
                reason = "Circular section containing concentric tie or rebar dots."
                conf = 0.82
            elif 180.0 <= short_s <= 900.0 and long_s <= 1200.0 and aspect <= 3.5 and (has_stirrup_or_dots or hint == "column"):
                etype = "column"
                reason = "Compact rectangular section with internal reinforcement signature."
                conf = 0.82 if has_stirrup_or_dots else 0.72
            elif 150.0 <= short_s <= 800.0 and long_s >= 1000.0 and aspect >= 2.5:
                if hint == "plinth_beam":
                    etype = "plinth_beam"
                    reason = "Elongated rectangular geometry corroborated by layer hint."
                    conf = 0.76
                elif hint == "retaining_wall":
                    etype = "retaining_wall"
                    reason = "Elongated wall-like geometry corroborated by layer hint."
                    conf = 0.76
                else:
                    etype = "beam"
                    reason = "Elongated rectangular structural geometry (beam/plinth beam candidate)."
                    conf = 0.72
            elif short_s >= 1500.0 and area_m2 >= 4.0 and (has_parallel_array or hint == "slab"):
                etype = "slab"
                reason = "Large planar region with distributed reinforcement or slab cue."
                conf = 0.72 if has_parallel_array else 0.65
            elif hint == "footing" and short_s >= 800.0 and aspect <= 2.5:
                etype = "footing"
                reason = "Footing-proportioned closed boundary corroborated by layer hint."
                conf = 0.72

        if etype is None:
            continue

        # Add measured plan geometry dimensions without overwriting explicit label dimensions
        if sh.entity_type == "CIRCLE":
            d_mm = round(float(sh.geometry.get("diameter_mm") or short_s), 2)
            dims.setdefault("diameter_mm", d_mm)
        elif etype in ("beam", "plinth_beam"):
            dims.setdefault("width_mm", round(short_s, 2))
            dims.setdefault("length_mm", round(long_s, 2))
        elif etype == "column":
            dims.setdefault("width_mm", round(short_s, 2))
            dims.setdefault("depth_mm", round(long_s, 2))
        else:
            dims.setdefault("width_mm", round(short_s, 2))
            dims.setdefault("length_mm", round(long_s, 2))

        floor_level, floor_status = _assign_floor(bb, lbl_floor, floors)
        status: VerificationStatus = "confirmed" if method == "geometry_with_label" else "inferred"

        elements.append(
            StructuralElement(
                id=_elem_id(etype, sh.uid),
                mark=mark,
                element_type=etype,
                floor_level=floor_level,
                floor_status=floor_status,
                classification_method=method,
                classification_reason=reason,
                instance_count=inst_count,
                instance_count_status=inst_status,
                bbox_mm=bb,
                dimensions_mm=dims,
                layer=sh.layer,
                status=status,
                confidence=conf,
                source_refs=refs,
                warnings=el_warnings,
            )
        )

    # 2. Detect staircase tread geometry signatures
    if inventory.units.effective_unit_to_mm is not None:
        for sb_bbox, sb_refs, sb_dims in _detect_staircase_tread_groups(inventory):
            # Attach matching staircase label if present
            matched_lbl: tuple[int, _ElementLabel] | None = None
            for lidx, lbl in enumerate(labels):
                if lidx in used_label_indices or lbl.element_type != "staircase":
                    continue
                if _point_to_bbox_dist(lbl.x_mm, lbl.y_mm, sb_bbox) <= 1500.0:
                    matched_lbl = (lidx, lbl)
                    break
            if matched_lbl is not None:
                lidx, lbl = matched_lbl
                used_label_indices.add(lidx)
                sb_refs.append(lbl.source_ref)
                method = "geometry_with_label"
                status = "confirmed"
                conf = 0.90
                mark = lbl.mark
                lbl_floor = lbl.floor_hint
                reason = f"Parallel tread geometry matched label '{lbl.raw_text}'."
            else:
                method = "geometry_signature"
                status = "inferred"
                conf = 0.76
                mark = None
                lbl_floor = None
                reason = f"Detected {int(sb_dims['tread_count'])} uniformly spaced parallel stair treads."
            floor_level, floor_status = _assign_floor(sb_bbox, lbl_floor, floors)
            elements.append(
                StructuralElement(
                    id=_elem_id("staircase", sb_refs[0].uid),
                    mark=mark,
                    element_type="staircase",
                    floor_level=floor_level,
                    floor_status=floor_status,
                    classification_method=method,
                    classification_reason=reason,
                    bbox_mm=sb_bbox,
                    dimensions_mm=sb_dims,
                    layer=sb_refs[0].layer,
                    status=status,
                    confidence=conf,
                    source_refs=sb_refs,
                )
            )

    # 3. Create label-only elements for explicit labels with no matched closed boundary
    seen_marks = {e.mark.upper() for e in elements if e.mark}
    for lidx, lbl in enumerate(labels):
        if lidx in used_label_indices or not lbl.is_dedicated_label:
            continue
        if lbl.mark and lbl.mark.upper() in seen_marks:
            continue
        floor_level, floor_status = _assign_floor([lbl.x_mm, lbl.y_mm, lbl.x_mm, lbl.y_mm], lbl.floor_hint, floors)
        el_status: VerificationStatus = "confirmed" if lbl.dimensions_mm else "inferred"
        elements.append(
            StructuralElement(
                id=_elem_id(lbl.element_type, lbl.source_ref.uid),
                mark=lbl.mark,
                element_type=lbl.element_type,
                floor_level=floor_level,
                floor_status=floor_status,
                classification_method="explicit_label",
                classification_reason=f"Explicit structural label '{lbl.raw_text}' without matched closed boundary.",
                instance_count=lbl.instance_count or 1,
                instance_count_status="confirmed" if lbl.instance_count is not None else "inferred",
                bbox_mm=[lbl.x_mm, lbl.y_mm, lbl.x_mm, lbl.y_mm],
                dimensions_mm=dict(lbl.dimensions_mm),
                layer=lbl.layer,
                status=el_status,
                confidence=0.82 if lbl.dimensions_mm else 0.70,
                source_refs=[lbl.source_ref],
                warnings=["No enclosing structural geometry boundary matched; verify element dimensions."],
            )
        )
        if lbl.mark:
            seen_marks.add(lbl.mark.upper())

    # 4. Create placeholder elements for explicit rebar element_refs with no matched element
    for cand in extraction.candidates:
        if not cand.element_ref:
            continue
        eref_up = cand.element_ref.upper()
        if eref_up in seen_marks:
            continue
        inferred_type: StructuralElementType = "other"
        if eref_up.startswith("PB"):
            inferred_type = "plinth_beam"
        elif eref_up.startswith("RW"):
            inferred_type = "retaining_wall"
        elif eref_up.startswith("ST"):
            inferred_type = "staircase"
        elif eref_up.startswith("F") and not eref_up.startswith("FB"):
            inferred_type = "footing"
        elif eref_up.startswith("C"):
            inferred_type = "column"
        elif eref_up.startswith("B") or eref_up.startswith("FB"):
            inferred_type = "beam"
        elif eref_up.startswith("S") and not eref_up.startswith("SW"):
            inferred_type = "slab"
        floor_level, floor_status = _assign_floor(
            [cand.anchor_xy_mm[0], cand.anchor_xy_mm[1], cand.anchor_xy_mm[0], cand.anchor_xy_mm[1]]
            if cand.anchor_xy_mm
            else None,
            None,
            floors,
        )
        elements.append(
            StructuralElement(
                id=_elem_id(inferred_type, f"ref:{eref_up}"),
                mark=cand.element_ref,
                element_type=inferred_type,
                floor_level=floor_level,
                floor_status=floor_status,
                classification_method="reinforcement_ref_only",
                classification_reason=f"Placeholder created from reinforcement reference '{cand.element_ref}'.",
                bbox_mm=(
                    [cand.anchor_xy_mm[0], cand.anchor_xy_mm[1], cand.anchor_xy_mm[0], cand.anchor_xy_mm[1]]
                    if cand.anchor_xy_mm
                    else None
                ),
                layer=cand.layer,
                status="missing",
                confidence=0.45,
                source_refs=list(cand.source_refs),
                warnings=["No structural boundary or label found for this element reference; confirm geometry."],
            )
        )
        seen_marks.add(eref_up)

    # 5. Associate reinforcement candidates -> structural elements
    associations, unassociated = _associate_candidates(elements, extraction.candidates, leader_links)

    # 6. Compute missing details & finalize deterministic ordering
    for el in elements:
        el.missing_details = _required_missing_details(
            el.element_type, el.dimensions_mm, el.floor_status, el.associated_candidate_ids
        )
        if el.status == "confirmed" and not el.associated_candidate_ids:
            el.warnings.append("Element has no associated reinforcement candidates yet.")

    elements.sort(key=lambda e: (e.floor_level, e.element_type, e.mark or "~", e.id))

    if unassociated:
        warnings.append(
            f"{len(unassociated)} reinforcement candidate(s) could not be associated with a structural element and require manual assignment."
        )
    unassigned_floors = sum(1 for e in elements if e.floor_status == "missing")
    if unassigned_floors:
        warnings.append(
            f"{unassigned_floors} structural element(s) have no floor/level assignment ('UNASSIGNED')."
        )

    return ClassificationReport(
        schema_version=BBS_SCHEMA_VERSION,
        phase=3,
        elements=elements,
        associations=associations,
        unassociated_candidate_ids=unassociated,
        element_type_counts=dict(sorted(Counter(e.element_type for e in elements).items())),
        floor_counts=dict(sorted(Counter(e.floor_level for e in elements).items())),
        association_method_counts=dict(sorted(Counter(a.method for a in associations).items())),
        status_counts=dict(sorted(Counter(e.status for e in elements).items())),
        warnings=warnings,
    )
