"""
Renders a parsed DXF document (ParsedDXF from dxf_parser) to PDF or PNG bytes
using matplotlib only — no ezdxf dependency.

This repo uses a dependency-free ASCII DXF parser (dxf_parser.parse_dxf) that
yields a ParsedDXF with flat primitive lists (lines, arcs, polylines, hatches).
The renderer draws those primitives directly so the geometry engine remains the
single authority; rendering is a read-only, best-effort visualisation used only
to give Claude Vision a picture to cross-check against.

Primary format: PDF  (sent to Claude as a document/pdf content block)
Fallback format: PNG  (sent as image/png if PDF render fails; also usable for UI)

matplotlib is OPTIONAL — RENDERER_AVAILABLE is False when it is absent, and all
public functions return None rather than raising.
"""
from __future__ import annotations
import logging
from io import BytesIO
from typing import Optional

log = logging.getLogger(__name__)

try:
    import matplotlib
    matplotlib.use("Agg")              # non-interactive; must precede pyplot import
    import matplotlib.pyplot as plt
    from matplotlib.patches import Circle, Polygon
    from matplotlib.collections import LineCollection
    RENDERER_AVAILABLE = True
except Exception:                       # ImportError or backend failure
    RENDERER_AVAILABLE = False

# Fallback figure size (inches) when extents are missing or degenerate.
_FALLBACK_W_IN = 16.0
_FALLBACK_H_IN = 12.0
# A drawing whose bounding-box diagonal (in mm) is below this is "degenerate".
_DEGENERATE_DIAG_MM = 100.0
# Hard pixel cap per dimension (width/height) to avoid oversized images.
_MAX_PIXELS = 4096


def _drawing_bbox(dxf):
    """
    Compute (min_x, min_y, max_x, max_y) in native drawing units from every
    primitive the parser exposes. Returns None when nothing is renderable.
    """
    xs: list = []
    ys: list = []

    for l in getattr(dxf, "lines", []) or []:
        xs.extend((l.x1, l.x2))
        ys.extend((l.y1, l.y2))

    for a in getattr(dxf, "arcs", []) or []:
        r = getattr(a, "radius", 0.0) or 0.0
        xs.extend((a.cx - r, a.cx + r))
        ys.extend((a.cy - r, a.cy + r))

    for p in getattr(dxf, "polylines", []) or []:
        for (vx, vy) in (p.vertices or []):
            xs.append(vx)
            ys.append(vy)

    for h in getattr(dxf, "hatches", []) or []:
        for (vx, vy) in (getattr(h, "verts", []) or []):
            xs.append(vx)
            ys.append(vy)

    if not xs or not ys:
        return None
    return (min(xs), min(ys), max(xs), max(ys))


def _figure_from_dxf(dxf, dpi):
    """
    Build a matplotlib Figure depicting the whole drawing (all layers — the LLM
    needs to see everything). Returns None on any failure.
    """
    try:
        import math

        u2mm = float(getattr(dxf, "unit_to_mm", 25.4) or 25.4)
        bbox = _drawing_bbox(dxf)

        if bbox is None:
            width_in, height_in = _FALLBACK_W_IN, _FALLBACK_H_IN
            min_x = min_y = 0.0
            max_x = max_y = 0.0
        else:
            min_x, min_y, max_x, max_y = bbox
            span_x = max_x - min_x
            span_y = max_y - min_y
            diag_mm = math.hypot(span_x, span_y) * u2mm

            if diag_mm < _DEGENERATE_DIAG_MM or span_x <= 0 or span_y <= 0:
                width_in, height_in = _FALLBACK_W_IN, _FALLBACK_H_IN
            else:
                # Preserve aspect ratio, normalise the longer side to the
                # fallback long edge, then clamp to the pixel cap.
                aspect = span_y / span_x
                if aspect <= 1.0:
                    width_in = _FALLBACK_W_IN
                    height_in = max(2.0, _FALLBACK_W_IN * aspect)
                else:
                    height_in = _FALLBACK_H_IN
                    width_in = max(2.0, _FALLBACK_H_IN / aspect)

        max_in = _MAX_PIXELS / float(dpi)
        width_in = min(width_in, max_in)
        height_in = min(height_in, max_in)

        fig = plt.figure(figsize=(width_in, height_in), dpi=dpi)
        ax = fig.add_subplot(111)
        ax.set_aspect("equal", adjustable="datalim")
        ax.axis("off")

        # Hatch boundaries first (light fill, underneath the linework).
        for h in getattr(dxf, "hatches", []) or []:
            verts = getattr(h, "verts", []) or []
            if len(verts) >= 3:
                ax.add_patch(Polygon(
                    verts, closed=True, facecolor="#cccccc",
                    edgecolor="#888888", linewidth=0.4, alpha=0.5, zorder=1))

        # Lines as a single collection (fast, low memory).
        segments = [((l.x1, l.y1), (l.x2, l.y2))
                    for l in (getattr(dxf, "lines", []) or [])]
        if segments:
            ax.add_collection(LineCollection(
                segments, colors="#111111", linewidths=0.5, zorder=3))

        # Arcs — the parser keeps only centre+radius, so draw full circles.
        for a in getattr(dxf, "arcs", []) or []:
            r = getattr(a, "radius", 0.0) or 0.0
            if r > 0:
                ax.add_patch(Circle(
                    (a.cx, a.cy), r, fill=False,
                    edgecolor="#111111", linewidth=0.5, zorder=3))

        # Polylines (closed loops get joined back to the first vertex).
        for p in getattr(dxf, "polylines", []) or []:
            vs = p.vertices or []
            if len(vs) < 2:
                continue
            pts = list(vs)
            if getattr(p, "is_closed", False):
                pts = pts + [pts[0]]
            ax.plot([x for x, _ in pts], [y for _, y in pts],
                    color="#111111", linewidth=0.5, zorder=2)

        if bbox is not None and (max_x > min_x) and (max_y > min_y):
            pad_x = (max_x - min_x) * 0.02
            pad_y = (max_y - min_y) * 0.02
            ax.set_xlim(min_x - pad_x, max_x + pad_x)
            ax.set_ylim(min_y - pad_y, max_y + pad_y)
        else:
            ax.autoscale_view()

        fig.tight_layout(pad=0.2)
        return fig
    except Exception as e:  # noqa: BLE001 — never propagate render failures
        log.warning("DXF figure build failed: %s", e)
        return None


def _render(dxf, dpi, fmt) -> Optional[bytes]:
    """Shared PDF/PNG path: build figure, savefig to bytes, always close."""
    if not RENDERER_AVAILABLE:
        return None
    fig = _figure_from_dxf(dxf, dpi)
    if fig is None:
        return None
    try:
        buf = BytesIO()
        fig.savefig(buf, format=fmt, bbox_inches="tight", dpi=dpi)
        return buf.getvalue()
    except Exception as e:  # noqa: BLE001
        log.warning("DXF %s render failed: %s", fmt, e)
        return None
    finally:
        plt.close(fig)


def render_dxf_to_pdf(dxf, dpi: int = 150) -> Optional[bytes]:
    """Render the drawing to PDF bytes, or None on failure / unavailability."""
    return _render(dxf, dpi, "pdf")


def render_dxf_to_png(dxf, dpi: int = 150) -> Optional[bytes]:
    """Render the drawing to PNG bytes, or None on failure / unavailability."""
    return _render(dxf, dpi, "png")
