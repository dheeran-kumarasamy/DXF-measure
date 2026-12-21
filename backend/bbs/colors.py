"""AutoCAD Color Index (ACI) and 24-bit TrueColor resolution helpers."""
from __future__ import annotations

# Standard AutoCAD ACI palette for indices 1..9 (plus key structural hues)
_ACI_CORE: dict[int, str] = {
    0: "#1e293b",   # BYBLOCK fallback
    1: "#ff0000",   # Red
    2: "#ffff00",   # Yellow
    3: "#00ff00",   # Green
    4: "#00ffff",   # Cyan
    5: "#0000ff",   # Blue
    6: "#ff00ff",   # Magenta
    7: "#1e293b",   # White/Black (ink-safe charcoal for light canvas)
    8: "#808080",   # Dark gray
    9: "#c0c0c0",   # Light gray
    10: "#ff0000",
    11: "#ff7f7f",
    12: "#cc0000",
    13: "#cc6666",
    14: "#990000",
    20: "#ff3f00",
    30: "#ff7f00",
    40: "#ffbf00",
    50: "#ffff00",
    60: "#bfff00",
    70: "#7fff00",
    80: "#3fff00",
    90: "#00ff00",
    100: "#00ff3f",
    110: "#00ff7f",
    120: "#00ffbf",
    130: "#00ffff",
    140: "#00bfff",
    150: "#007fff",
    160: "#003fff",
    170: "#0000ff",
    180: "#3f00ff",
    190: "#7f00ff",
    200: "#bf00ff",
    210: "#ff00ff",
    220: "#ff00bf",
    230: "#ff007f",
    240: "#ff003f",
    250: "#333333",
    251: "#505050",
    252: "#696969",
    253: "#828282",
    254: "#bebebe",
    255: "#ffffff",
}

_HUE_RGB: list[tuple[int, int, int]] = [
    (255, 0, 0),
    (255, 63, 0),
    (255, 127, 0),
    (255, 191, 0),
    (255, 255, 0),
    (191, 255, 0),
    (127, 255, 0),
    (63, 255, 0),
    (0, 255, 0),
    (0, 255, 63),
    (0, 255, 127),
    (0, 255, 191),
    (0, 255, 255),
    (0, 191, 255),
    (0, 127, 255),
    (0, 63, 255),
    (0, 0, 255),
    (63, 0, 255),
    (127, 0, 255),
    (191, 0, 255),
    (255, 0, 255),
    (255, 0, 191),
    (255, 0, 127),
    (255, 0, 63),
]


def true_color_to_hex(true_color: int | None) -> str | None:
    if true_color is None:
        return None
    val = int(true_color) & 0xFFFFFF
    return f"#{val:06x}"


def aci_to_hex(aci: int | None) -> str:
    if aci is None:
        return "#1e293b"
    idx = abs(int(aci))
    if idx in _ACI_CORE:
        return _ACI_CORE[idx]
    if 10 <= idx <= 249:
        hue_idx = (idx - 10) // 10
        shade = (idx - 10) % 10
        r, g, b = _HUE_RGB[hue_idx % len(_HUE_RGB)]
        # Even shades are full-ish sat, odd shades are lighter tints; higher pairs darken.
        factor = [1.0, 1.0, 0.8, 0.8, 0.6, 0.6, 0.45, 0.45, 0.3, 0.3][shade]
        if shade % 2 == 1:
            r = int(r + (255 - r) * 0.45)
            g = int(g + (255 - g) * 0.45)
            b = int(b + (255 - b) * 0.45)
        r = max(0, min(255, int(r * factor)))
        g = max(0, min(255, int(g * factor)))
        b = max(0, min(255, int(b * factor)))
        return f"#{r:02x}{g:02x}{b:02x}"
    return "#1e293b"


def resolve_entity_color(
    entity_aci: int | None,
    entity_true_color: int | None,
    layer_hex: str,
    byblock_hex: str | None = None,
) -> tuple[str, str]:
    """Return (hex_color, color_source) resolving TrueColor -> ACI -> BYBLOCK -> BYLAYER."""
    if entity_true_color is not None:
        tc_hex = true_color_to_hex(entity_true_color)
        if tc_hex:
            return tc_hex, "entity"
    if entity_aci is None or entity_aci == 256:
        return (layer_hex or "#1e293b"), "bylayer"
    if entity_aci == 0:
        if byblock_hex:
            return byblock_hex, "byblock"
        return (layer_hex or "#1e293b"), "byblock"
    return aci_to_hex(entity_aci), "entity"
