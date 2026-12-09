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


def _level_for(lines: list[str], label: re.Pattern, lookahead: int = 3) -> float | None:
    """Find the level value associated with a label (same line, else next cells)."""
    for i, line in enumerate(lines):
        if not label.search(line):
            continue
        # value on the same line as the label?
        same = _plausible(_numbers(line))
        if same is not None:
            return same
        # otherwise the value sits in one of the next few cells
        for j in range(i + 1, min(i + 1 + lookahead, len(lines))):
            # don't run into the other label's cell
            if _SILL.search(lines[j]) or _LINTEL.search(lines[j]):
                break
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

# Non-negative numbers only: in feet-inches notation the hyphen in 0'-6" is a
# separator, NOT a sign (parsing it as -6 inches is a classic bug).
_FT = re.compile(r"(\d+(?:\.\d+)?)\s*'")
_IN = re.compile(r'(\d+(?:\.\d+)?)\s*"')
_HEADERS = ("name", "description", "sill", "lintel", "width", "nos")


def feet_inches_to_mm(s: str) -> float:
    """Parse imperial notation like 4'-4\", 0'-6\", 8'-0\" (or a plain mm number)."""
    s = (s or "").strip()
    if not s:
        return 0.0
    # Normalise the foot-inch separator so the inch number is read as positive.
    s_norm = s.replace("'-", "' ")
    ftm = _FT.search(s_norm)
    inm = _IN.search(s_norm)
    if ftm or inm:
        ft = float(ftm.group(1)) if ftm else 0.0
        inch = float(inm.group(1)) if inm else 0.0
        return ft * 304.8 + inch * 25.4
    try:
        return float(re.sub(r"[^0-9.]", "", s))   # already metric
    except ValueError:
        return 0.0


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
    title = next((c for c in texts if "opening schedule" in c[2].lower()), None)
    if not title:
        return []
    title_y = title[1]

    # 2. Header row: cells just below the title whose text is a known column name.
    header = [c for c in texts
              if c[1] < title_y and (title_y - c[1]) < 80
              and c[2].strip().lower() in _HEADERS]
    col_x = {}
    for x, y, t in header:
        col_x[t.strip().lower()] = x
    if "name" not in col_x:
        return []
    header_y = min(c[1] for c in header)
    x_min, x_max = min(col_x.values()), max(col_x.values())

    # 3. Body cells: below the header, within the schedule's X-band (excludes plan
    #    tags / room labels that share a Y but sit far to the right).
    body = [c for c in texts
            if c[1] < header_y - 1 and (x_min - col_tol) <= c[0] <= (x_max + col_tol)]

    def assign(row):
        fields = {}
        for x, y, t in row:
            col = min(col_x, key=lambda k: abs(col_x[k] - x))
            if abs(col_x[col] - x) <= col_tol and col not in fields:
                fields[col] = t.strip()
        return fields

    schedule = []
    for row in _cluster_rows(body, row_tol):
        f = assign(row)
        name = f.get("name", "").strip()
        if not name:
            continue
        sill = feet_inches_to_mm(f.get("sill", "0"))
        lintel = feet_inches_to_mm(f.get("lintel", "0"))
        width = feet_inches_to_mm(f.get("width", "0"))
        nos_digits = re.sub(r"\D", "", f.get("nos", "") or "")
        schedule.append({
            "name": name,
            "description": f.get("description", "").strip(),
            "sill_mm": round(sill, 1),
            "lintel_mm": round(lintel, 1),
            "width_mm": round(width, 1),
            "height_mm": round(lintel - sill, 1),
            "nos": int(nos_digits) if nos_digits else 0,
        })
    return schedule
