"""Consultant-independent deterministic reinforcement annotation parser (BBS Phase 2).

Parses TEXT, MTEXT (line-by-line), INSERT ATTRIBs, and DIMENSION override text
across Indian and international structural drawing notations without assuming a
single annotation format or fixed DXF layer names.

Safety rules:
  - Deterministic regex & token parsing first; never fabricates missing fields.
  - Non-standard bar diameters are flagged as warnings/inferred rather than
    silently coerced to standard diameters.
  - Rebar-like annotations that cannot be parsed cleanly are placed into the
    quarantined `ambiguous_annotations` list for manual review (or optional
    future AI fallback that never invents final quantities).
"""
from __future__ import annotations

import hashlib
import re
from typing import Any

from bbs.models import (
    AmbiguousAnnotation,
    BarShapeHint,
    DXFInventory,
    EntityRecord,
    ExtractedFieldProvenance,
    GeneralNoteValue,
    HookBendSpec,
    LapAnchorageSpec,
    PlacementZone,
    ReinforcementCandidate,
    ReinforcementRole,
    SourceReference,
    VerificationStatus,
)

STANDARD_REBAR_DIAMETERS_MM: tuple[float, ...] = (
    6.0,
    8.0,
    10.0,
    12.0,
    14.0,
    16.0,
    18.0,
    20.0,
    22.0,
    25.0,
    28.0,
    32.0,
    36.0,
    40.0,
)

_GRADE_TOKEN = r"(?:Fe\s*500D|Fe\s*500|Fe\s*415|Fe\s*550D|Fe\s*550|HYSD|TMT|CTD|TOR|MS|T|Y|R|Ø|#)"

# Pre-compiled normalization replacements (applied to working copy; raw_text kept intact)
_UNICODE_ESCAPE_RE = re.compile(r"\\U\+([0-9A-Fa-f]{4})")
_AUTOCAD_DIA_RE = re.compile(r"%%[cC]|[Φφ∅⌀ø]")
_AUTOCAD_DEG_RE = re.compile(r"%%[dD]")
_AUTOCAD_PM_RE = re.compile(r"%%[pP]")

# Helper regex used by _split_callout_groups to distinguish "4-T16 + 2-T12" from "2+2-Y20"
_HAS_BAR_TOKEN_RE = re.compile(
    r"(?:Fe\s*\d+D?|HYSD|TMT|CTD|TOR|MS|[TYRØ#])\s*[-–]?\s*\d{1,2}\b|\d{1,2}\s*(?:mm\s*)?[Ø#]|\b\d{1,2}\s*mm\b|@\s*\d+",
    re.I,
)


def _split_callout_groups(norm_full: str) -> list[str]:
    """Split '4-T16 + 2-T12' while preserving count sums like '2+2-Y20'."""
    if "+" not in norm_full:
        return [norm_full]
    raw_chunks = [c.strip() for c in norm_full.split("+") if c.strip()]
    if len(raw_chunks) <= 1:
        return [norm_full]
    groups: list[str] = [raw_chunks[0]]
    for nxt in raw_chunks[1:]:
        if _HAS_BAR_TOKEN_RE.search(groups[-1]) and _HAS_BAR_TOKEN_RE.search(nxt):
            groups.append(nxt)
        else:
            groups[-1] = f"{groups[-1]}+{nxt}"
    return groups

# Stirrup leg prefix: "2L-", "4-LEGGED", "2 legged"
_LEGS_RE = re.compile(
    r"\b([2468]|10|12)\s*(?:-\s*)?(?:LEGGED|LEGS|LEG|LGS|L)\b(?=\s*[-–:\s]|\s*(?:Fe|HYSD|TMT|CTD|TOR|MS|[TYRØ#]|\d))",
    re.I,
)

# Spacing: "@150", "@ 100/150/100 c/c", "@ 6\" c/c", "@ 0.15m c/c", "@ 15cm"
_SPACING_RE = re.compile(
    r"(?:@|\bat\b|\bspac(?:ed|ing)\s*(?:at)?\b)\s*(\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?){0,2})\s*(mm|cm|m|in|inch|inches|\")?(?:\s*(?:c\s*/\s*c|c\.c\.|o\s*/\s*c))?",
    re.I,
)
_DIA_DASH_SPACING_RE = re.compile(
    r"(?:^|[\s,:(])(?:Fe\s*\d+D?|HYSD|TMT|CTD|TOR|MS|[TYRØ#])\s*(\d{1,2})\s*[-–]\s*(\d{2,3})\s*(?:c\s*/\s*c|c\.c\.|o\s*/\s*c)",
    re.I,
)

# Count + optional layer/sum expression + diameter
_COUNT_EXPR_RE = re.compile(
    r"\b(\d{1,3})\s*\+\s*(\d{1,3})(?:\s*\+\s*(\d{1,3}))?\s*(?:[-–\s]|nos\.?|no\.?|bars?)?\s*(Fe\s*\d+D?|HYSD|TMT|CTD|TOR|MS|[TYRØ#])?\s*(\d{1,2})\s*(mm|[Ø#])?(?=\b|@|[-–\s,)/]|$)",
    re.I,
)
_LAYERS_COUNT_RE = re.compile(
    r"\b(\d)\s*(?:layers?|lyr|x|×)\s*(\d{1,3})\s*(?:[-–\s]|nos\.?|bars?)?\s*(Fe\s*\d+D?|HYSD|TMT|CTD|TOR|MS|[TYRØ#])\s*(\d{1,2})\b",
    re.I,
)
_COUNT_DIA_A_RE = re.compile(
    r"(?<![A-Za-z0-9/])(\d{1,3})\s*(?:nos\.?|no\.?|bars?|bar|pcs\.?|ea)?\s*[-–\s]\s*(Fe\s*\d+D?|HYSD|TMT|CTD|TOR|MS|[TYRØ#])\s*[-–]?\s*(\d{1,2})(?:\s*(mm))?(?=\b|@|[-–\s,)/]|$)",
    re.I,
)
_COUNT_DIA_B_RE = re.compile(
    r"(?<![A-Za-z0-9/])(\d{1,3})\s*(?:nos\.?|no\.?|bars?|bar|pcs\.?|ea)?\s*[-–\s]?\s*(\d{1,2})\s*(?:mm\s*)?([Ø#]|dia\.?)(?=\b|@|[-–\s,)/]|$)",
    re.I,
)
_COUNT_DIA_MM_RE = re.compile(
    r"(?<![A-Za-z0-9/])(\d{1,3})\s*(?:nos\.?|no\.?|bars?|bar|pcs\.?)\s+(?:of\s+)?(\d{1,2})\s*mm\b",
    re.I,
)

# Standalone diameter (no count before it)
_DIA_A_RE = re.compile(
    r"(?<![A-Za-z0-9.])(Fe\s*\d+D?|HYSD|TMT|CTD|TOR|MS|[TYRØ#])\s*[-–]?\s*(\d{1,2})(?:\s*(mm))?(?=\b|@|[-–\s,)/]|$)",
    re.I,
)
_DIA_B_RE = re.compile(
    r"(?<![A-Za-z0-9.])(\d{1,2})\s*(?:mm\s*)?([Ø#]|dia\.?)(?=\b|@|[-–\s,)/]|$)",
    re.I,
)

# Explicit length / rectangular stirrup dimensions
_LENGTH_RE = re.compile(
    r"\b(?:L|LEN|LENGTH|CUT\s*LENGTH)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|ft|in|\")?\b",
    re.I,
)
_RECT_DIM_RE = re.compile(
    r"\b(\d{2,4}(?:\.\d+)?)\s*[x×X]\s*(\d{2,4}(?:\.\d+)?)(?:\s*(mm|cm|m))?\b"
)

# Bar marks and structural element references
_BAR_MARK_RE = re.compile(
    r"\b(?:(BAR\s*MARK|MARK|B\.M\.)\s*[-:=]?\s*([A-Z]{0,3}-?\d{1,4}[A-Z]?)|(BM|MK)\s*[-:=]?\s*(\d{1,4}[A-Z]?))\b",
    re.I,
)
_ELEMENT_REF_EXPLICIT_RE = re.compile(
    r"\b(PB|FTG|FOOTING|COL|COLUMN|BEAM|SLAB|STAIR|ST|RW|SW|LW|F|C|B|S)\s*[-:]?\s*(\d{1,3}[A-Z]?)\b",
    re.I,
)
_ELEMENT_PREFIX_MAP = {
    "FOOTING": "F",
    "FTG": "F",
    "COLUMN": "C",
    "COL": "C",
    "BEAM": "B",
    "SLAB": "S",
    "STAIR": "ST",
}

# Hook / bend / lap / anchorage / cover
_HOOK_ANGLE_RE = re.compile(r"(?:(\d{2,3})\s*°\s*hooks?|\bhooks?\s*[:=]?\s*(\d{2,3})\s*°)", re.I)
_HOOK_LEN_RE = re.compile(r"\bhooks?(?:\s*len(?:gth)?)?\s*[:=]\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|d)?\b", re.I)
_BEND_ANGLE_RE = re.compile(r"(?:(\d{2,3})\s*°\s*(?:bends?|cranks?)|\b(?:bends?|cranks?)\s*[:=]?\s*(\d{2,3})\s*°)", re.I)
_LAP_RE = re.compile(r"\blap(?:\s*len(?:gth)?)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(d|mm|cm|m)\b", re.I)
_LD_RE = re.compile(r"\b(?:ld|dev(?:elopment)?\.?\s*len(?:gth)?)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(d|mm|cm|m)\b", re.I)
_ANCH_RE = re.compile(r"\banch(?:orage)?\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(d|mm|cm|m)\b", re.I)
_COVER_RE = re.compile(r"\b(?:clear\s*|clr\.?\s*|nom(?:inal)?\.?\s*)?cover\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(mm|cm|m)\b", re.I)

# General note detection
_STEEL_GRADE_RE = re.compile(r"\b(Fe\s*500D|Fe\s*500|Fe\s*415|Fe\s*550D|Fe\s*550)\b", re.I)
_CONCRETE_GRADE_RE = re.compile(r"\b(M\s*(?:15|20|25|30|35|40|45|50))\b")

# Rebar hint keywords for ambiguous annotation capture
_REBAR_HINT_RE = re.compile(
    r"\b(?:rebar|reinforcement|reinf\.?|bar|bars|stirrup|stirrups|tie|ties|ring|rings|link|links|spiral|helix|hysd|tmt|fe\s*415|fe\s*500|fe\s*550|c/c|o/c|lap|hook|anchorage|crank|bent\s*up|dowel|chair|dia\.?|distribution|main\s+bar)\b|[Ø@#]",
    re.I,
)


def normalize_rebar_text(raw_text: str) -> str:
    """Normalize AutoCAD control sequences and Unicode diameter/degree glyphs."""
    s = str(raw_text or "")

    def _uni_repl(m: re.Match[str]) -> str:
        code = int(m.group(1), 16)
        if code in (0x2205, 0x00D8, 0x2300, 0x00F8, 0x03A6, 0x03C6):
            return "Ø"
        if code == 0x00B0:
            return "°"
        if code == 0x00B1:
            return "±"
        return m.group(0)

    s = _UNICODE_ESCAPE_RE.sub(_uni_repl, s)
    s = _AUTOCAD_DIA_RE.sub("Ø", s)
    s = _AUTOCAD_DEG_RE.sub("°", s)
    s = _AUTOCAD_PM_RE.sub("±", s)
    s = s.replace("\u00d7", "x")
    return " ".join(s.split())


def _to_mm(value: float, unit: str | None, *, default_unit: str = "mm") -> float:
    u = (unit or default_unit).strip().lower()
    if u == "m":
        return value * 1000.0
    if u == "cm":
        return value * 10.0
    if u in ("in", "inch", "inches", '"'):
        return value * 25.4
    if u in ("ft", "foot", "feet", "'"):
        return value * 304.8
    return value


def _normalize_grade(raw_grade: str | None) -> str | None:
    if not raw_grade:
        return None
    g = re.sub(r"\s+", "", raw_grade).upper()
    if g in ("FE500D", "FE500", "FE415", "FE550", "FE550D"):
        return "Fe" + g[2:]
    if g in ("T", "Y", "R", "MS", "HYSD", "TMT", "CTD", "TOR", "Ø", "#"):
        return g
    return raw_grade.strip()


def _is_standard_diameter(dia: float) -> bool:
    return any(abs(dia - std) < 0.05 for std in STANDARD_REBAR_DIAMETERS_MM)


def _detect_role(text: str, *, has_legs: bool = False) -> ReinforcementRole:
    t = text.lower()
    if re.search(r"\b(?:cross[\s\-]?ties?|crosstie|pin\s+bars?)\b", t):
        return "crosstie"
    if re.search(r"\b(?:stirrups?|rings?|links?|spiral|helix|helical)\b", t) or has_legs:
        return "stirrup"
    if re.search(r"\b(?:ties?|lateral\s+tie)\b", t):
        return "tie"
    if re.search(r"\bchairs?\b", t):
        return "chair"
    if re.search(r"\b(?:temp(?:erature)?\.?)\b", t):
        return "temperature"
    if re.search(r"\b(?:dist(?:ribution)?\.?)\b", t):
        return "distribution"
    if re.search(r"\b(?:extra|ext\.?|addl\.?|additional|curtail(?:ed)?)\b", t):
        return "extra"
    if re.search(r"\b(?:main|primary|longitudinal|long\.?)\b", t):
        return "main"
    return "unknown"


def _detect_placement_zone(text: str) -> PlacementZone:
    t = text.lower()
    if re.search(r"\b(?:extra|ext\.?|addl\.?)\s*(?:top|t\b)|\btop\s*(?:extra|ext\.?)\b", t):
        return "extra_top"
    if re.search(r"\b(?:extra|ext\.?|addl\.?)\s*(?:bot(?:tom)?|b\b)|\bbot(?:tom)?\s*(?:extra|ext\.?)\b", t):
        return "extra_bottom"
    if re.search(r"\b(?:t\s*&\s*b|both\s+faces?|each\s+face|e\.?\s*f\.?)\b", t):
        return "both_faces"
    if re.search(r"\b(?:both\s+ways?|b\s*/\s*w|each\s+way|e\.?\s*w\.?)\b", t):
        return "both_ways"
    if re.search(r"\b(?:side\s+face|sfr|s\.f\.r\.?|web\s+bar)\b", t):
        return "side_face"
    if re.search(r"\b(?:mid[\s\-]?span|center\s+span|centre\s+span)\b", t):
        return "mid_span"
    if re.search(r"\b(?:support|end\s+zone|at\s+ends?)\b", t):
        return "support"
    if re.search(r"\b(?:corners?)\b", t):
        return "corners"
    if re.search(r"\b(?:top|t/f|t\.f\.)\b|\(\s*t\s*\)", t):
        return "top"
    if re.search(r"\b(?:bot(?:tom)?|b/f|b\.f\.)\b|\(\s*b\s*\)", t):
        return "bottom"
    return "unknown"


def _detect_shape_hint(text: str, role: ReinforcementRole) -> BarShapeHint:
    t = text.lower()
    if re.search(r"\b(?:spiral|helix|helical|circular\s+stirrup|circular\s+tie|circular\s+ring)\b", t):
        return "circular_stirrup"
    if re.search(r"\b(?:crank(?:ed)?|bent[\s\-]?up|swan[\s\-]?neck)\b", t):
        return "cranked"
    if re.search(r"\b(?:u[\s\-]?bar|u[\s\-]?shape|hairpin|u[\s\-]?link)\b", t):
        return "u_bar"
    if re.search(r"\b(?:l[\s\-]?bar|l[\s\-]?shape|l[\s\-]?bend|dowel)\b", t):
        return "l_bar"
    if role in ("stirrup", "tie") or re.search(r"\b(?:rect(?:angular)?\s+stirrup|closed\s+ring|closed\s+link)\b", t):
        return "rectangular_stirrup"
    if re.search(r"\b(?:straight)\b", t):
        return "straight"
    return "unknown"


def _parse_hook_bend(text: str) -> HookBendSpec | None:
    hook_angle = None
    hook_len = None
    bend_angle = None
    is_bent_up = bool(re.search(r"\b(?:bent[\s\-]?up|crank(?:ed)?)\b", text, re.I))
    m_ha = _HOOK_ANGLE_RE.search(text)
    if m_ha:
        hook_angle = float(m_ha.group(1) or m_ha.group(2))
    m_hl = _HOOK_LEN_RE.search(text)
    if m_hl and (m_hl.group(2) or "").lower() != "d":
        hook_len = round(_to_mm(float(m_hl.group(1)), m_hl.group(2)), 2)
    m_ba = _BEND_ANGLE_RE.search(text)
    if m_ba:
        bend_angle = float(m_ba.group(1) or m_ba.group(2))
    if hook_angle is None and hook_len is None and bend_angle is None and not is_bent_up:
        return None
    return HookBendSpec(
        hook_angle_deg=hook_angle,
        hook_length_mm=hook_len,
        bend_angle_deg=bend_angle,
        is_bent_up=is_bent_up,
        raw_text=text,
    )


def _parse_lap_anchorage(text: str) -> LapAnchorageSpec | None:
    spec = LapAnchorageSpec(raw_text=text)
    found = False
    for regex, mm_attr, d_attr in (
        (_LAP_RE, "lap_length_mm", "lap_diameter_mult"),
        (_LD_RE, "development_length_mm", "ld_diameter_mult"),
        (_ANCH_RE, "anchorage_mm", "anchorage_diameter_mult"),
    ):
        m = regex.search(text)
        if not m:
            continue
        found = True
        val = float(m.group(1))
        unit = m.group(2).lower()
        if unit == "d":
            setattr(spec, d_attr, val)
        else:
            setattr(spec, mm_attr, round(_to_mm(val, unit), 2))
    mc = _COVER_RE.search(text)
    if mc:
        found = True
        spec.cover_mm = round(_to_mm(float(mc.group(1)), mc.group(2)), 2)
    return spec if found else None


def _extract_element_ref(text: str) -> str | None:
    for m in _ELEMENT_REF_EXPLICIT_RE.finditer(text):
        prefix = m.group(1).upper()
        num = m.group(2).upper()
        # Avoid false positives like "T16" (not matched) or "B 10" inside "4-T16" / grade tokens
        # Also skip "F" immediately preceded by "E" or "T" or "C" inside words
        if prefix in ("F", "C", "B", "S"):
            start = m.start()
            # Ensure standalone token not like "C/C" or "S/F"
            if start > 0 and text[start - 1] in ("/", "-"):
                continue
        canon = _ELEMENT_PREFIX_MAP.get(prefix, prefix)
        return f"{canon}{num}"
    return None


def _extract_bar_mark(text: str) -> str | None:
    m = _BAR_MARK_RE.search(text)
    if not m:
        return None
    if m.group(2):
        return m.group(2).upper()
    if m.group(3) and m.group(4):
        return f"{m.group(3).upper()}-{m.group(4).upper()}"
    return None


def _candidate_id(prefix: str, source_uid: str, index: int, key_text: str) -> str:
    digest = hashlib.sha1(f"{source_uid}|{index}|{key_text}".encode("utf-8")).hexdigest()[:10]
    return f"rebar:{prefix}:{digest}"


def _extract_diameter_and_quantity(
    seg: str,
) -> tuple[float | None, str | None, int | None, str | None, int | None, str | None]:
    """Return (diameter_mm, grade, quantity, qty_expr, layer_count, raw_token)."""
    # 1. Layer multiplier: "2 LAYERS 4-T16" or "2x4-T20"
    m_lyr = _LAYERS_COUNT_RE.search(seg)
    if m_lyr:
        layers = int(m_lyr.group(1))
        per_layer = int(m_lyr.group(2))
        grade = _normalize_grade(m_lyr.group(3))
        dia = float(m_lyr.group(4))
        return dia, grade, layers * per_layer, f"{layers}x{per_layer}", layers, m_lyr.group(0).strip()

    # 2. Split count expression: "2+2-T16"
    m_expr = _COUNT_EXPR_RE.search(seg)
    if m_expr:
        parts = [int(m_expr.group(i)) for i in (1, 2, 3) if m_expr.group(i)]
        grade = _normalize_grade(m_expr.group(4) or m_expr.group(6))
        dia = float(m_expr.group(5))
        expr = "+".join(str(p) for p in parts)
        if m_expr.group(4) or m_expr.group(6):
            return dia, grade, sum(parts), expr, None, m_expr.group(0).strip()

    # 3. Count + grade + dia: "4-T16", "4 Nos. Fe500 16"
    m_ca = _COUNT_DIA_A_RE.search(seg)
    if m_ca:
        qty = int(m_ca.group(1))
        grade = _normalize_grade(m_ca.group(2))
        dia = float(m_ca.group(3))
        # Guard against matching stirrup legs "2L-T8" as quantity 2 (handled separately)
        span_text = m_ca.group(0)
        if dia >= 4.0 and dia <= 50.0 and not re.match(r"^\d+\s*[Ll]\b", span_text):
            return dia, grade, qty, None, None, span_text.strip()

    # 4. Count + dia + Ø/#: "4-16Ø", "4 12#"
    m_cb = _COUNT_DIA_B_RE.search(seg)
    if m_cb:
        qty = int(m_cb.group(1))
        dia = float(m_cb.group(2))
        grade = _normalize_grade(m_cb.group(3))
        if 4.0 <= dia <= 50.0:
            return dia, grade, qty, None, None, m_cb.group(0).strip()

    # 5. Count + "nos" + dia + "mm": "6 nos 16mm"
    m_cm = _COUNT_DIA_MM_RE.search(seg)
    if m_cm:
        qty = int(m_cm.group(1))
        dia = float(m_cm.group(2))
        if 4.0 <= dia <= 50.0:
            return dia, "mm", qty, None, None, m_cm.group(0).strip()

    # 6. Diameter only (spacing-driven bars like "T10@150", "2L-T8@125", "12Ø@150")
    m_da = _DIA_A_RE.search(seg)
    if m_da:
        grade = _normalize_grade(m_da.group(1))
        dia = float(m_da.group(2))
        # Skip concrete grades like M25 / steel grades like Fe500
        if 4.0 <= dia <= 50.0:
            return dia, grade, None, None, None, m_da.group(0).strip()

    m_db = _DIA_B_RE.search(seg)
    if m_db:
        dia = float(m_db.group(1))
        grade = _normalize_grade(m_db.group(2))
        if 4.0 <= dia <= 50.0:
            return dia, grade, None, None, None, m_db.group(0).strip()

    return None, None, None, None, None, None


def _parse_single_callout_line(
    line_text: str,
    *,
    source_ref: SourceReference,
    anchor_xy_mm: list[float] | None,
    layer: str,
    adapter_name: str,
    idx_offset: int = 0,
) -> tuple[list[ReinforcementCandidate], list[AmbiguousAnnotation]]:
    norm_full = normalize_rebar_text(line_text)
    if not norm_full:
        return [], []

    # Shared context inherited across split '+' segments on the same line
    ctx_element_ref = _extract_element_ref(norm_full)
    ctx_bar_mark = _extract_bar_mark(norm_full)
    ctx_zone = _detect_placement_zone(norm_full)
    ctx_hook = _parse_hook_bend(norm_full)
    ctx_lap = _parse_lap_anchorage(norm_full)

    # Split multi-bar callouts like "4-T16 + 2-T12" while preserving "2+2-Y20"
    parts = _split_callout_groups(norm_full)
    if not parts:
        parts = [norm_full]

    candidates: list[ReinforcementCandidate] = []
    for p_idx, part in enumerate(parts):
        # Strip stirrup leg marker before running count-dia to prevent "2L-T8" -> qty=2
        legs: int | None = None
        m_leg = _LEGS_RE.search(part)
        part_for_dia = part
        if m_leg:
            legs = int(m_leg.group(1))
            part_for_dia = part[: m_leg.start()] + " " + part[m_leg.end() :]

        dia, grade, qty, qty_expr, layer_count, dia_token = _extract_diameter_and_quantity(
            part_for_dia
        )

        # Spacing extraction
        spacing_mm: float | None = None
        spacing_zones: list[float] = []
        spacing_token: str | None = None
        m_sp = _SPACING_RE.search(part)
        if m_sp:
            sp_unit = m_sp.group(2)
            raw_zones = [float(x.strip()) for x in m_sp.group(1).split("/") if x.strip()]
            # Guard: bare integer >= 5000 is rarely rebar spacing
            mm_zones = [round(_to_mm(z, sp_unit), 2) for z in raw_zones]
            if mm_zones and all(20.0 <= z <= 1000.0 for z in mm_zones):
                spacing_zones = mm_zones
                spacing_mm = mm_zones[0]
                spacing_token = m_sp.group(0).strip()
        else:
            m_ds = _DIA_DASH_SPACING_RE.search(part)
            if m_ds:
                val = float(m_ds.group(2))
                if 20.0 <= val <= 1000.0:
                    spacing_mm = val
                    spacing_zones = [val]
                    spacing_token = m_ds.group(0).strip()

        # Skip pure notes that have neither diameter nor spacing
        if dia is None and spacing_mm is None:
            continue

        # Explicit dimensions / lengths
        dims: dict[str, float] = {}
        m_len = _LENGTH_RE.search(part)
        if m_len:
            l_val = float(m_len.group(1))
            l_unit = m_len.group(2)
            if not l_unit and l_val <= 20.0:
                # Ambiguous unit for short number — do not silently guess metres vs mm
                pass
            else:
                dims["total_length_mm"] = round(_to_mm(l_val, l_unit or "mm"), 2)

        m_rect = _RECT_DIM_RE.search(part)
        if m_rect:
            w = _to_mm(float(m_rect.group(1)), m_rect.group(3) or "mm")
            d = _to_mm(float(m_rect.group(2)), m_rect.group(3) or "mm")
            dims["width_mm"] = round(min(w, d), 2)
            dims["depth_mm"] = round(max(w, d), 2)

        role = _detect_role(part, has_legs=(legs is not None))
        if role == "unknown":
            role = _detect_role(norm_full, has_legs=(legs is not None))
        zone = _detect_placement_zone(part)
        if zone == "unknown":
            zone = ctx_zone
        shape = _detect_shape_hint(part, role)
        if shape == "unknown":
            shape = _detect_shape_hint(norm_full, role)

        warnings: list[str] = []
        field_status: dict[str, ExtractedFieldProvenance] = {}
        missing_mandatory: list[str] = []

        if dia is not None:
            if _is_standard_diameter(dia):
                field_status["diameter_mm"] = ExtractedFieldProvenance(
                    status="confirmed",
                    source_uids=[source_ref.uid],
                    raw_token=dia_token,
                )
            else:
                warnings.append(
                    f"Non-standard rebar diameter {dia:g} mm extracted from '{dia_token}'; verify drawing."
                )
                field_status["diameter_mm"] = ExtractedFieldProvenance(
                    status="inferred",
                    source_uids=[source_ref.uid],
                    raw_token=dia_token,
                    note="Non-standard diameter",
                )
        else:
            missing_mandatory.append("diameter_mm")
            field_status["diameter_mm"] = ExtractedFieldProvenance(
                status="missing",
                source_uids=[source_ref.uid],
            )

        if qty is not None:
            field_status["quantity"] = ExtractedFieldProvenance(
                status="confirmed",
                source_uids=[source_ref.uid],
                raw_token=qty_expr or str(qty),
            )
        if spacing_mm is not None:
            field_status["spacing_mm"] = ExtractedFieldProvenance(
                status="confirmed",
                source_uids=[source_ref.uid],
                raw_token=spacing_token,
            )
        if qty is None and spacing_mm is None:
            missing_mandatory.append("quantity_or_spacing")

        if dims:
            field_status["dimensions_mm"] = ExtractedFieldProvenance(
                status="confirmed",
                source_uids=[source_ref.uid],
                raw_token=part,
            )
        else:
            missing_mandatory.append("cutting_dimensions")

        if shape != "unknown":
            field_status["shape_hint"] = ExtractedFieldProvenance(
                status="inferred",
                source_uids=[source_ref.uid],
                note="Derived from text terminology; confirm against bar shape geometry.",
            )

        if ctx_hook is not None:
            field_status["hook_bend"] = ExtractedFieldProvenance(
                status="confirmed",
                source_uids=[source_ref.uid],
                raw_token=ctx_hook.raw_text,
            )
        if ctx_lap is not None:
            field_status["lap_anchorage"] = ExtractedFieldProvenance(
                status="confirmed",
                source_uids=[source_ref.uid],
                raw_token=ctx_lap.raw_text,
            )

        # Status rule:
        # - missing: diameter missing OR neither quantity nor spacing present
        # - confirmed: diameter standard & confirmed AND (qty or spacing) present AND no warnings
        # - inferred: otherwise (e.g. non-standard diameter or partial)
        status: VerificationStatus
        if dia is None or (qty is None and spacing_mm is None):
            status = "missing"
            confidence = 0.35
        elif warnings:
            status = "inferred"
            confidence = 0.65
        else:
            status = "confirmed"
            confidence = 0.90 if dims else 0.85

        part_el_ref = _extract_element_ref(part) or ctx_element_ref
        part_mark = _extract_bar_mark(part) or ctx_bar_mark
        cid = _candidate_id("txt", source_ref.uid, idx_offset + p_idx, part)

        candidates.append(
            ReinforcementCandidate(
                id=cid,
                representation="text",
                adapter_name=adapter_name,
                raw_text=line_text.strip(),
                bar_mark=part_mark,
                element_ref=part_el_ref,
                diameter_mm=dia,
                diameter_grade=grade,
                quantity=qty,
                quantity_expression=qty_expr,
                layer_count=layer_count,
                spacing_mm=spacing_mm,
                spacing_zones_mm=spacing_zones,
                stirrup_legs=legs,
                role=role,
                placement_zone=zone,
                shape_hint=shape,
                dimensions_mm=dims,
                hook_bend=ctx_hook,
                lap_anchorage=ctx_lap,
                anchor_xy_mm=anchor_xy_mm,
                layer=layer,
                status=status,
                confidence=confidence,
                source_refs=[source_ref],
                field_status=field_status,
                missing_mandatory_fields=missing_mandatory,
                warnings=warnings,
            )
        )

    ambiguous: list[AmbiguousAnnotation] = []
    if not candidates and _REBAR_HINT_RE.search(norm_full):
        tokens = sorted({m.group(0) for m in _REBAR_HINT_RE.finditer(norm_full)})[:10]
        ambiguous.append(
            AmbiguousAnnotation(
                uid=source_ref.uid,
                layer=layer,
                entity_type=source_ref.entity_type,
                raw_text=line_text.strip(),
                x_mm=anchor_xy_mm[0] if anchor_xy_mm else None,
                y_mm=anchor_xy_mm[1] if anchor_xy_mm else None,
                reason="Contains reinforcement indicators but no deterministic diameter/spacing could be parsed.",
                tokens_detected=tokens,
            )
        )

    return candidates, ambiguous


def extract_drawing_general_notes(inventory: DXFInventory) -> list[GeneralNoteValue]:
    """Capture explicit drawing-wide structural parameters (cover, lap, Ld, grades)."""
    notes: list[GeneralNoteValue] = []
    seen: set[tuple[str, str]] = set()

    for ent in inventory.entities:
        if ent.space not in ("model", "block_instance"):
            continue
        if ent.entity_type not in ("TEXT", "MTEXT"):
            continue
        raw = str(ent.geometry.get("text") or "").strip()
        if not raw:
            continue
        norm = normalize_rebar_text(raw)

        # Only record as drawing-level note if it looks like a general/spec statement
        is_note_context = bool(
            re.search(r"\b(?:clear\s*cover|clr\.?\s*cover|nominal\s*cover|cover|lap|ld|development|steel|grade|concrete|fe\s*\d+|m\d{2})\b", norm, re.I)
        )
        if not is_note_context:
            continue

        mc = _COVER_RE.search(norm)
        if mc:
            val = round(_to_mm(float(mc.group(1)), mc.group(2)), 2)
            key = ("cover_mm", str(val))
            if key not in seen:
                seen.add(key)
                notes.append(GeneralNoteValue(key="cover_mm", value=val, unit="mm", raw_text=raw, source_uid=ent.uid))

        ml = _LAP_RE.search(norm)
        if ml:
            val = float(ml.group(1))
            unit = ml.group(2).lower()
            note_key = "lap_diameter_mult" if unit == "d" else "lap_length_mm"
            out_val = val if unit == "d" else round(_to_mm(val, unit), 2)
            key = (note_key, str(out_val))
            if key not in seen:
                seen.add(key)
                notes.append(GeneralNoteValue(key=note_key, value=out_val, unit="d" if unit == "d" else "mm", raw_text=raw, source_uid=ent.uid))

        mld = _LD_RE.search(norm)
        if mld:
            val = float(mld.group(1))
            unit = mld.group(2).lower()
            note_key = "ld_diameter_mult" if unit == "d" else "ld_length_mm"
            out_val = val if unit == "d" else round(_to_mm(val, unit), 2)
            key = (note_key, str(out_val))
            if key not in seen:
                seen.add(key)
                notes.append(GeneralNoteValue(key=note_key, value=out_val, unit="d" if unit == "d" else "mm", raw_text=raw, source_uid=ent.uid))

        msg = _STEEL_GRADE_RE.search(norm)
        if msg:
            val = _normalize_grade(msg.group(1)) or msg.group(1)
            key = ("steel_grade", val)
            if key not in seen:
                seen.add(key)
                notes.append(GeneralNoteValue(key="steel_grade", value=val, unit=None, raw_text=raw, source_uid=ent.uid))

        mcg = _CONCRETE_GRADE_RE.search(norm)
        if mcg:
            val = re.sub(r"\s+", "", mcg.group(1)).upper()
            key = ("concrete_grade", val)
            if key not in seen:
                seen.add(key)
                notes.append(GeneralNoteValue(key="concrete_grade", value=val, unit=None, raw_text=raw, source_uid=ent.uid))

    return notes


def _source_ref_from_entity(ent: EntityRecord) -> SourceReference:
    return SourceReference(
        uid=ent.uid,
        handle=ent.handle,
        entity_type=ent.entity_type,
        space=ent.space,
        layer=ent.layer,
        block_name=ent.block_name,
        block_path=ent.block_path,
    )


def parse_inventory_text_reinforcement(
    inventory: DXFInventory,
    *,
    adapter_name: str = "generic_text_rebar",
) -> tuple[list[ReinforcementCandidate], list[AmbiguousAnnotation]]:
    """Scan TEXT, MTEXT, INSERT ATTRIBs, and DIMENSION overrides for rebar annotations."""
    candidates: list[ReinforcementCandidate] = []
    ambiguous: list[AmbiguousAnnotation] = []

    for ent in inventory.entities:
        if ent.space not in ("model", "block_instance"):
            continue
        sref = _source_ref_from_entity(ent)

        if ent.entity_type == "TEXT":
            txt = str(ent.geometry.get("text") or "").strip()
            if not txt:
                continue
            anchor = [
                float(ent.geometry.get("x_mm", 0.0)),
                float(ent.geometry.get("y_mm", 0.0)),
            ]
            cands, amb = _parse_single_callout_line(
                txt,
                source_ref=sref,
                anchor_xy_mm=anchor,
                layer=ent.layer,
                adapter_name=adapter_name,
            )
            candidates.extend(cands)
            ambiguous.extend(amb)

        elif ent.entity_type == "MTEXT":
            lines = ent.geometry.get("lines") or []
            if not lines:
                fallback = str(ent.geometry.get("text") or "").strip()
                lines = [fallback] if fallback else []
            anchor = [
                float(ent.geometry.get("x_mm", 0.0)),
                float(ent.geometry.get("y_mm", 0.0)),
            ]
            offset = 0
            for ln in lines:
                cands, amb = _parse_single_callout_line(
                    ln,
                    source_ref=sref,
                    anchor_xy_mm=anchor,
                    layer=ent.layer,
                    adapter_name=adapter_name,
                    idx_offset=offset,
                )
                candidates.extend(cands)
                ambiguous.extend(amb)
                offset += max(1, len(cands))

        elif ent.entity_type == "INSERT" and ent.attributes:
            for attr_idx, attr in enumerate(ent.attributes):
                val = str(attr.value or "").strip()
                if not val:
                    continue
                anchor = (
                    [attr.x_mm, attr.y_mm]
                    if attr.x_mm is not None and attr.y_mm is not None
                    else [float(ent.geometry.get("x_mm", 0.0)), float(ent.geometry.get("y_mm", 0.0))]
                )
                attr_ref = SourceReference(
                    uid=f"{ent.uid}:attr:{attr.tag}:{attr_idx}",
                    handle=attr.handle or ent.handle,
                    entity_type="ATTRIB",
                    space=ent.space,
                    layer=attr.layer or ent.layer,
                    block_name=ent.block_name,
                    block_path=ent.block_path,
                )
                cands, amb = _parse_single_callout_line(
                    val,
                    source_ref=attr_ref,
                    anchor_xy_mm=anchor,
                    layer=attr.layer or ent.layer,
                    adapter_name=adapter_name,
                    idx_offset=attr_idx * 10,
                )
                candidates.extend(cands)
                ambiguous.extend(amb)

        elif ent.entity_type == "DIMENSION" and ent.geometry.get("has_override_text"):
            override_txt = str(ent.geometry.get("override_text") or "").strip()
            if not override_txt:
                continue
            pts = ent.geometry.get("points_mm") or {}
            tm = pts.get("text_midpoint") or pts.get("defpoint")
            anchor = [float(tm[0]), float(tm[1])] if tm else None
            cands, amb = _parse_single_callout_line(
                override_txt,
                source_ref=sref,
                anchor_xy_mm=anchor,
                layer=ent.layer,
                adapter_name=adapter_name,
            )
            # Attach measured dimension reference without overwriting explicit dimensions
            meas_mm = ent.geometry.get("measurement_mm")
            for c in cands:
                if meas_mm is not None and "dimension_measurement_mm" not in c.dimensions_mm:
                    c.dimensions_mm["dimension_measurement_mm"] = float(meas_mm)
            candidates.extend(cands)
            ambiguous.extend(amb)

    return candidates, ambiguous
