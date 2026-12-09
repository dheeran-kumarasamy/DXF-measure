"""
Cross-checks geometry engine output against a rendered DXF image using Claude
Vision.

This service is:
  - Read-only: it never modifies the geometry result passed to it.
  - Advisory: all findings are labelled advisory=True; the geometry engine is
    authoritative for every count and measurement.
  - Fault-tolerant: any failure returns ReconciliationReport(status="failed" or
    "skipped") and the caller returns the geometry result unchanged.

It renders the ParsedDXF to PDF (preferred) or PNG (fallback) via dxf_renderer,
sends that image plus a compact JSON summary of the geometry result to Claude,
and maps the model's JSON reply onto typed assessment dataclasses.
"""
from __future__ import annotations
import os
import json
import base64
import logging
from dataclasses import dataclass, field
from typing import Literal, List, Optional

from dxf_renderer import (
    RENDERER_AVAILABLE,
    render_dxf_to_pdf,
    render_dxf_to_png,
)

log = logging.getLogger(__name__)

# Vision model: reuse the project-wide CLAUDE_MODEL env var (the rest of the app
# already standardises on it); fall back to the value shipped in .env.
VISION_MODEL = os.environ.get("CLAUDE_MODEL", "claude-opus-4-8")


# ── data classes ──────────────────────────────────────────────────────────────

@dataclass
class DiscrepancyFlag:
    element_type: Literal["wall", "column", "door", "window", "gate"]
    severity: Literal["high", "medium", "low"]
    description: str
    # Approximate drawing-space coordinates or verbal location
    # ("upper-right quadrant"). None when the LLM cannot estimate a position.
    approximate_coords: Optional[str]
    advisory: bool = True   # always True; never authoritative


@dataclass
class ElementAssessment:
    geometry_count: int
    vision_estimate: int
    possibly_missed: List[DiscrepancyFlag] = field(default_factory=list)
    confidence: Literal["high", "medium", "low", "not_assessed"] = "not_assessed"


@dataclass
class ReconciliationReport:
    status: Literal["completed", "skipped", "failed"]
    model_used: str = VISION_MODEL
    render_format: Literal["pdf", "png", "none"] = "none"
    walls:   ElementAssessment = field(default_factory=lambda: ElementAssessment(0, 0))
    columns: ElementAssessment = field(default_factory=lambda: ElementAssessment(0, 0))
    doors:   ElementAssessment = field(default_factory=lambda: ElementAssessment(0, 0))
    windows: ElementAssessment = field(default_factory=lambda: ElementAssessment(0, 0))
    gates:   ElementAssessment = field(default_factory=lambda: ElementAssessment(0, 0))
    discrepancy_flags: List[DiscrepancyFlag] = field(default_factory=list)
    advisory_note: str = (
        "This assessment is visual-only and advisory. "
        "Geometry engine results are authoritative for all measurements and counts."
    )
    error: Optional[str] = None


# ── geometry summary ──────────────────────────────────────────────────────────

# element key in the report  -> opening "type" value in geometry_result
_OPENING_TYPES = {"doors": "door", "windows": "window", "gates": "gate"}


def _geometry_counts(geometry_result: dict) -> dict:
    """Authoritative counts pulled straight from the geometry result schema."""
    walls = geometry_result.get("walls") or []
    columns = geometry_result.get("columns") or []
    openings = geometry_result.get("openings") or []

    wall_count = sum(int(g.get("run_count", 0) or 0) for g in walls)
    column_count = sum(int(c.get("count", 0) or 0) for c in columns)

    counts = {"walls": wall_count, "columns": column_count}
    for key, otype in _OPENING_TYPES.items():
        counts[key] = sum(1 for o in openings if o.get("type") == otype)
    return counts


def _build_geometry_summary(geometry_result: dict) -> str:
    """
    Compact (~300–500 token) JSON summary for the prompt. No raw coordinate
    arrays or per-wall lengths — only counts, thicknesses, types, bbox, legend.
    """
    walls = geometry_result.get("walls") or []
    columns = geometry_result.get("columns") or []
    counts = _geometry_counts(geometry_result)

    thicknesses = sorted({
        round(float(g.get("thickness_mm", 0) or 0))
        for g in walls if g.get("thickness_mm")
    })

    col_by_type: dict = {}
    for c in columns:
        ctype = c.get("type", "unknown")
        col_by_type[ctype] = col_by_type.get(ctype, 0) + int(c.get("count", 0) or 0)

    # Bounding box (mm) if the result carries one; else derived from wall_gaps /
    # plan extents when present. Best-effort only.
    bbox = geometry_result.get("extents") or geometry_result.get("bbox")

    legend = [
        e.get("label") for e in (geometry_result.get("legend") or [])
        if isinstance(e, dict) and e.get("label")
    ]

    summary = {
        "walls": {
            "count": counts["walls"],
            "unique_thicknesses_mm": thicknesses,
        },
        "columns": {
            "count": counts["columns"],
            "by_type": col_by_type,
        },
        "doors": counts["doors"],
        "windows": counts["windows"],
        "gates": counts["gates"],
        "bounding_box_mm": bbox,
        "legend_materials": legend,
        "source_units": geometry_result.get("source_units"),
    }
    return json.dumps(summary, indent=2)


# ── prompt ────────────────────────────────────────────────────────────────────

RESPONSE_SCHEMA = """{
  "walls":   { "vision_estimate": 0, "confidence": "high|medium|low", "possibly_missed": [{"location": "", "reason": ""}] },
  "columns": { "vision_estimate": 0, "confidence": "high|medium|low", "possibly_missed": [{"location": "", "reason": ""}] },
  "doors":   { "vision_estimate": 0, "confidence": "high|medium|low", "possibly_missed": [{"location": "", "reason": ""}] },
  "windows": { "vision_estimate": 0, "confidence": "high|medium|low", "possibly_missed": [{"location": "", "reason": ""}] },
  "gates":   { "vision_estimate": 0, "confidence": "high|medium|low", "possibly_missed": [{"location": "", "reason": ""}] },
  "overall_confidence": "high|medium|low",
  "notes": ""
}"""

RECONCILIATION_PROMPT = """You are a structural draughting validator. You are given a rendered architectural floor plan image and the JSON summary of a geometry engine that has already analysed the same DXF file.

Your task: identify POTENTIAL DISCREPANCIES — elements visible in the drawing that the geometry engine may have missed or undercounted. You are cross-checking, not reanalysing.

GEOMETRY ENGINE SUMMARY (authoritative — do not second-guess measurements):
{geometry_summary}

VISUAL CROSS-CHECK INSTRUCTIONS:
1. Count visible walls: hatched areas or parallel line pairs forming room enclosures.
2. Count visible columns: small hatched rectangles or squares inside rooms or at wall junctions.
3. Count visible doors: arc-plus-line swing symbols, or rectangular threshold markers.
4. Count visible windows: parallel lines or a glazing symbol spanning a gap in a wall.
5. Count visible gates: large opening with a swing arc or double-leaf symbol.
6. For each element type: compare your visual count to the geometry engine count.
7. If your visual estimate exceeds the geometry count by more than 1, describe the approximate location of the possibly-missed element(s) — use quadrant names ("upper-left"), room names if legible, or estimated drawing coordinates in mm.
8. Be conservative: only flag elements you are reasonably confident about. Do not flag unclear or ambiguous marks.

CONSTRAINTS:
- Your assessment is ADVISORY ONLY. The geometry engine result is authoritative.
- Do not invent elements that are not clearly visible.
- Respond with ONLY a valid JSON object — no markdown fences, no preamble, no trailing text.

REQUIRED JSON RESPONSE (fill all fields; use 0 for unknown counts; use [] for empty lists):
{response_schema}"""


# ── Claude call ───────────────────────────────────────────────────────────────

def _call_claude_vision(
    image_bytes: bytes,
    media_type: Literal["application/pdf", "image/png"],
    prompt_text: str,
    api_key: Optional[str],
    timeout: int,
) -> dict:
    """
    Call Claude with the rendered image + prompt and return the parsed JSON dict.
    Raises on API/parse error so the caller can record status="failed".
    """
    import anthropic

    client = anthropic.Anthropic(api_key=api_key)   # None → ANTHROPIC_API_KEY env

    data_b64 = base64.standard_b64encode(image_bytes).decode()
    if media_type == "application/pdf":
        content_block = {
            "type": "document",
            "source": {"type": "base64",
                       "media_type": "application/pdf",
                       "data": data_b64},
        }
    else:
        content_block = {
            "type": "image",
            "source": {"type": "base64",
                       "media_type": "image/png",
                       "data": data_b64},
        }

    response = client.messages.create(
        model=VISION_MODEL,
        max_tokens=1024,
        timeout=timeout,
        messages=[{
            "role": "user",
            "content": [content_block, {"type": "text", "text": prompt_text}],
        }],
    )

    text = "".join(b.text for b in response.content if hasattr(b, "text"))
    text = text.strip()
    if text.startswith("```json"):
        text = text[len("```json"):]
    elif text.startswith("```"):
        text = text[len("```"):]
    if text.endswith("```"):
        text = text[:-len("```")]
    return json.loads(text.strip())


# ── response mapping ──────────────────────────────────────────────────────────

_ELEMENT_SINGULAR = {
    "walls": "wall", "columns": "column",
    "doors": "door", "windows": "window", "gates": "gate",
}


def _severity_for_delta(delta: int) -> str:
    if delta >= 2:
        return "high"
    if delta == 1:
        return "medium"
    return "low"


def _parse_llm_response(llm_dict: dict, geometry_result: dict) -> ReconciliationReport:
    """
    Convert the raw LLM dict into a partially-built ReconciliationReport
    (status / render_format are set by the caller). Reads geometry_result only.
    """
    counts = _geometry_counts(geometry_result)
    report = ReconciliationReport(status="completed")
    all_flags: List[DiscrepancyFlag] = []

    for key in ("walls", "columns", "doors", "windows", "gates"):
        elem = llm_dict.get(key) or {}
        geometry_count = int(counts.get(key, 0))
        try:
            vision_estimate = int(elem.get("vision_estimate", 0) or 0)
        except (TypeError, ValueError):
            vision_estimate = 0
        delta = vision_estimate - geometry_count
        severity = _severity_for_delta(delta)
        singular = _ELEMENT_SINGULAR[key]

        flags: List[DiscrepancyFlag] = []
        for item in (elem.get("possibly_missed") or []):
            if not isinstance(item, dict):
                continue
            location = (item.get("location") or "").strip()
            reason = (item.get("reason") or "").strip()
            description = " — ".join(p for p in (location, reason) if p) or \
                f"Possible additional {singular} visible in the drawing."
            flags.append(DiscrepancyFlag(
                element_type=singular,
                severity=severity,
                description=description,
                approximate_coords=location or None,
            ))

        confidence = elem.get("confidence", "not_assessed")
        if confidence not in ("high", "medium", "low", "not_assessed"):
            confidence = "not_assessed"

        assessment = ElementAssessment(
            geometry_count=geometry_count,
            vision_estimate=vision_estimate,
            possibly_missed=flags,
            confidence=confidence,
        )
        setattr(report, key, assessment)
        all_flags.extend(flags)

    _rank = {"high": 0, "medium": 1, "low": 2}
    report.discrepancy_flags = sorted(
        (f for f in all_flags if f.severity in ("high", "medium")),
        key=lambda f: _rank.get(f.severity, 3),
    )
    return report


# ── top-level entry point ─────────────────────────────────────────────────────

def reconcile(
    dxf,
    geometry_result: dict,
    anthropic_api_key: Optional[str] = None,
    render_dpi: int = 150,
    timeout_seconds: int = 60,
) -> ReconciliationReport:
    """
    Render the DXF, ask Claude Vision to cross-check the geometry counts, and
    return an advisory ReconciliationReport. Never mutates geometry_result and
    never raises — failures are reported via status="skipped"/"failed".
    """
    if not RENDERER_AVAILABLE:
        return ReconciliationReport(
            status="skipped",
            error="matplotlib not installed (DXF rendering unavailable)",
        )

    image_bytes = render_dxf_to_pdf(dxf, dpi=render_dpi)
    media_type: Literal["application/pdf", "image/png"] = "application/pdf"
    render_format: Literal["pdf", "png", "none"] = "pdf"

    if image_bytes is None:
        image_bytes = render_dxf_to_png(dxf, dpi=render_dpi)
        media_type = "image/png"
        render_format = "png"

    if image_bytes is None:
        return ReconciliationReport(status="skipped", error="DXF render failed")

    summary = _build_geometry_summary(geometry_result)
    prompt_text = RECONCILIATION_PROMPT.format(
        geometry_summary=summary,
        response_schema=RESPONSE_SCHEMA,
    )

    try:
        llm_dict = _call_claude_vision(
            image_bytes, media_type, prompt_text,
            anthropic_api_key, timeout_seconds,
        )
        report = _parse_llm_response(llm_dict, geometry_result)
        report.status = "completed"
        report.render_format = render_format
        return report
    except Exception as e:  # noqa: BLE001 — advisory layer must never break /analyze
        log.warning("Vision reconciliation failed: %s", e)
        return ReconciliationReport(
            status="failed", render_format=render_format, error=str(e),
        )
