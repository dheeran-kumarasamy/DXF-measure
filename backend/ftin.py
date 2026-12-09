"""Architectural feet-inches formatting for the report (primary display unit)."""
from __future__ import annotations

MM_PER_IN = 25.4
MM_PER_FT = 304.8


def mm_to_ftin(mm, denom: int = 16) -> str:
    """Format a millimetre length as feet-and-inches with a reduced fraction to
    the nearest 1/denom (e.g. 6553.2 -> 21'-6"; 228.6 -> 0'-9"). The hyphen is a
    separator. Returns '' for None."""
    if mm is None:
        return ""
    total_in = mm / MM_PER_IN
    sign = "-" if total_in < 0 else ""
    t = abs(total_in)
    feet = int(t // 12)
    rem = t - feet * 12
    whole = int(rem)
    num = round((rem - whole) * denom)
    den = denom
    if num == den:
        whole += 1; num = 0
    if whole == 12:
        feet += 1; whole = 0
    while num and num % 2 == 0 and den % 2 == 0:
        num //= 2; den //= 2
    inch = f"{whole}" + (f" {num}/{den}" if num else "")
    return f"{sign}{feet}'-{inch}\""
