"""
Door/window schedule parsing.

Architectural schedules quote a SILL LEVEL and a LINTEL LEVEL (heights above the
finished floor). The opening height is their difference:

    opening_height = lintel_level - sill_level

This module extracts those levels from the drawing's text (TEXT / MTEXT, already
ordered top→bottom, left→right by the parser). It handles the common cases:

  * same line ......... "SILL LEVEL 900"     "LINTEL LEVEL 2100"
  * label then value .. "SILL LEVEL" / "900"  (split across adjacent cells)

Schedule level numbers are assumed to already be in millimetres (standard for
architectural schedules). The result is also passed to the LLM opening
classifier, which resolves per-opening mapping for richer tables.
"""
from __future__ import annotations
import re

_NUM = re.compile(r'-?\d+(?:\.\d+)?')
_SILL = re.compile(r'\bsill\b', re.I)
_LINTEL = re.compile(r'\blintel\b', re.I)

# Plausible band for a level/height value in mm (filters out tags, areas, years).
_MIN_LEVEL_MM = 50.0
_MAX_LEVEL_MM = 6000.0


def _numbers(s: str) -> list[float]:
    return [float(x) for x in _NUM.findall(s.replace(',', ''))]


def _plausible(vals: list[float]) -> float | None:
    for v in vals:
        if _MIN_LEVEL_MM <= v <= _MAX_LEVEL_MM:
            return v
    return None


# Non-negative numbers only: in feet-inches notation the hyphen in 0'-6" is a
# separator, NOT a sign (parsing it as -6 inches is a classic bug).
_FT = re.compile(r"(\d+(?:\.\d+)?)\s*'")
_FT_IN_PAIR = re.compile(r"(\d+(?:\.\d+)?)\s*'\s*[-]?\s*(\d+(?:\.\d+)?)\s*['\"]?")
_IN = re.compile(r'(\d+(?:\.\d+)?)\s*"')
_HEADERS = ("name", "type", "tag", "mark", "description", "sill", "lintel", "width", "size", "dimensions", "nos")
_TITLE_KEYWORDS = (
    "opening schedule",
    "joineries list",
    "joinery schedule",
    "door schedule",
    "window & ventilator schedule",
    "window schedule",
)


def feet_inches_to_mm(s: str) -> float:
    """Parse imperial notation like 4'-4\", 0'-6\", 8'-0\", 3'6' (or a plain mm number)."""
    s = (s or "").strip()
    if not s:
        return 0.0
    # Normalise the foot-inch separator so the inch number is read as positive.
    s_norm = s.replace("'-", "' ")
    pair_m = _FT_IN_PAIR.search(s_norm)
    if pair_m:
        ft = float(pair_m.group(1))
        inch = float(pair_m.group(2)) if pair_m.group(2) is not None else 0.0
        return ft * 304.8 + inch * 25.4
    ftm = _FT.search(s_norm)
    inm = _IN.search(s_norm)
    if ftm or inm:
        ft = float(ftm.group(1)) if ftm else 0.0
        inch = float(inm.group(1)) if inm else 0.0
        return ft * 304.8 + inch * 25.4
    try:
        cleaned = re.sub(r"[^0-9.]", "", s)
        return float(cleaned) if cleaned else 0.0   # already metric
    except ValueError:
        return 0.0


def _plausible_imperial_level(line: str) -> float | None:
    """Parse an imperial feet/inches level inside 50..6000 mm if quote marks exist."""
    if "'" not in line and '"' not in line:
        return None
    val = feet_inches_to_mm(line)
    if _MIN_LEVEL_MM <= val <= _MAX_LEVEL_MM:
        return round(val, 1)
    return None


def _level_for(lines: list[str], label: re.Pattern, lookahead: int = 3) -> float | None:
    """Find the level value associated with a label (same line, else next cells)."""
    for i, line in enumerate(lines):
        if not label.search(line):
            continue
        # Check imperial feet/inches first if present (avoids grabbing line numbers like "3. ... 8'0\"")
        imp_same = _plausible_imperial_level(line)
        if imp_same is not None:
            return imp_same
        # value on the same line as the label?
        same = _plausible(_numbers(line))
        if same is not None:
            return same
        # otherwise the value sits in one of the next few cells
        for j in range(i + 1, min(i + 1 + lookahead, len(lines))):
            # don't run into the other label's cell
            if _SILL.search(lines[j]) or _LINTEL.search(lines[j]):
                break
            imp_nxt = _plausible_imperial_level(lines[j])
            if imp_nxt is not None:
                return imp_nxt
            nxt = _plausible(_numbers(lines[j]))
            if nxt is not None:
                return nxt
    return None


def parse_opening_heights(lines: list[str]) -> dict:
    """
    Extract sill/lintel levels and the derived opening height from schedule text.

    Returns:
        {
          "source": "schedule" | "none",
          "sill_level_mm":   float | None,
          "lintel_level_mm": float | None,
          "height_mm":       float | None,   # lintel - sill, when both found
        }
    """
    lines = [l for l in (lines or []) if l and l.strip()]
    sill = _level_for(lines, _SILL)
    lintel = _level_for(lines, _LINTEL)

    height = None
    if sill is not None and lintel is not None and lintel > sill:
        height = round(lintel - sill, 1)

    return {
        "source": "schedule" if height is not None else "none",
        "sill_level_mm": sill,
        "lintel_level_mm": lintel,
        "height_mm": height,
    }


# ── Fix 6 — positional Opening-Schedule table parser ─────────────────────────
#
# The schedule is a grid of separately-positioned TEXT cells (a title, a header
# row Name/Description/Sill/Lintel/Width/Nos, then one row per opening). A regex
# over a single string cannot recover it, so we reconstruct the grid from the
# (x, y, text) cells the parser captured.


def _cluster_rows(cells, row_tol):
    """Group (x, y, text) cells into rows by shared Y."""
    rows = []
    for cell in sorted(cells, key=lambda c: -c[1]):
        placed = False
        for row in rows:
            if abs(row[0][1] - cell[1]) <= row_tol:
                row.append(cell); placed = True; break
        if not placed:
            rows.append([cell])
    return rows


def parse_opening_schedule(texts, row_tol: float = 12.0, col_tol: float = 45.0) -> list:
    """
    Reconstruct the Opening Schedule grid from positioned TEXT cells.

    texts: list of (x, y, text). Returns a list of row dicts:
        {name, description, sill_mm, lintel_mm, width_mm, height_mm, nos}
    Empty list when no schedule is present (not an error).
    """
    if not texts:
        return []

    # 1. Locate the schedule by its title.
    title = None
    for kw in _TITLE_KEYWORDS:
        title = next((c for c in texts if kw in (c[2] or "").lower()), None)
        if title is not None:
            break
    if not title:
        return []
    title_y = title[1]

    # 2. Header row: cells just below the title whose text is a known column name.
    header = [c for c in texts
              if c[1] < title_y and (title_y - c[1]) < 80
              and c[2].strip().lower() in _HEADERS]
    col_x = {}
    for x, y, t in header:
        key = t.strip().lower()
        if key in ("type", "tag", "mark"):
            key = "name"
        elif key == "dimensions":
            key = "size"
        col_x[key] = x
    if "name" not in col_x:
        return []
    header_y = min(c[1] for c in header)
    x_min, x_max = min(col_x.values()), max(col_x.values())

    # 3. Body cells: below the header, within the schedule's X-band (excludes plan
    #    tags / room labels that share a Y but sit far to the right).
    def _is_section_banner(text: str) -> bool:
        low = " ".join((text or "").strip().lower().split())
        if not low:
            return False
        if low in ("joineries list", "joinery list", "joineries schedule"):
            return True
        if low.endswith("schedule") and len(low) <= 32:
            return True
        return False

    body = [c for c in texts
            if c[1] < header_y - 1 and (x_min - col_tol) <= c[0] <= (x_max + col_tol)
            and not _is_section_banner(c[2])]

    # Adapt row clustering tolerance when distinct schedule rows are pitched closer
    # than 2 * row_tol (e.g. ~11.4" row spacing in R12 CAD tables vs 12" default).
    name_x = col_x["name"]
    name_ys = sorted(
        {
            round(c[1], 2)
            for c in body
            if abs(c[0] - name_x) <= col_tol
            and c[2].strip().lower() not in ("name", "type", "tag", "mark")
        },
        reverse=True,
    )
    y_gaps = [name_ys[i] - name_ys[i + 1] for i in range(len(name_ys) - 1) if (name_ys[i] - name_ys[i + 1]) > 2.0]
    eff_row_tol = min(row_tol, max(3.0, min(y_gaps) * 0.45)) if y_gaps else row_tol

    def assign(row):
        fields = {}
        for x, y, t in row:
            col = min(col_x, key=lambda k: abs(col_x[k] - x))
            if abs(col_x[col] - x) <= col_tol and col not in fields:
                fields[col] = t.strip()
        return fields

    schedule = []
    for row in _cluster_rows(body, eff_row_tol):
        f = assign(row)
        name = f.get("name", "").strip()
        if not name:
            continue
        nl = name.lower()
        if nl in ("name", "type", "tag", "mark") or "schedule" in nl:
            continue
        desc = f.get("description", "").strip()
        size_str = f.get("size", "").strip()
        width_str = f.get("width", "").strip()
        if not desc and not size_str and not width_str:
            continue

        sill = feet_inches_to_mm(f.get("sill", "0"))
        lintel = feet_inches_to_mm(f.get("lintel", "0"))
        size_h = 0.0
        if width_str:
            width = feet_inches_to_mm(width_str)
        elif size_str:
            parts = re.split(r"\s*[x×]\s*", size_str, maxsplit=1, flags=re.I)
            width = feet_inches_to_mm(parts[0])
            if len(parts) > 1:
                size_h = feet_inches_to_mm(parts[1])
        else:
            width = 0.0

        if width <= 0.0:
            continue

        if size_h > 0.0:
            height = size_h
        elif lintel > sill:
            height = lintel - sill
        else:
            height = 0.0

        nos_digits = re.sub(r"\D", "", f.get("nos", "") or "")
        schedule.append({
            "name": name,
            "description": desc,
            "sill_mm": round(sill, 1),
            "lintel_mm": round(lintel, 1),
            "width_mm": round(width, 1),
            "height_mm": round(height, 1),
            "nos": int(nos_digits) if nos_digits else 0,
        })
    return schedule
