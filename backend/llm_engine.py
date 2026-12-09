"""
LLM — quarantined to opening-schedule TEXT parsing only.

Governing rule (handoff §2.1): geometry is authoritative for everything
physically present in the file (columns, wall runs/lengths, opening entities,
volume). The LLM must NEVER produce, override, or supplement counts, dimensions,
or entity lists. Its single permitted use is to parse Opening-Schedule MTEXT, and
only as a FALLBACK when the deterministic positional parser (schedule_parser.
parse_opening_schedule) returns nothing.

`parse_schedule_with_llm` is therefore given ONLY raw schedule text — never the
geometry, never asked for counts or measurements. Rows it returns are tagged
`schedule_source: "llm_text_parse"` and are used solely for naming / nominal
width & height, exactly like deterministically-parsed rows. The function NEVER
raises: any failure (no key, SDK missing, timeout, empty/unparseable reply)
returns an empty list, so the pipeline behaves as if no schedule were present.
"""
from __future__ import annotations
import json, os, re

# Mid-tier default; override with LLM_MODEL. Confirm availability/limits at
# https://docs.claude.com/en/api/overview
LLM_MODEL   = os.environ.get("LLM_MODEL", "claude-sonnet-4-6")
LLM_TIMEOUT = float(os.environ.get("LLM_TIMEOUT_S", "60"))
MAX_TOKENS  = int(os.environ.get("LLM_MAX_TOKENS", "2048"))

_MAX_TEXT_LINES = 400        # cap the text handed to the model

SCHEDULE_SYSTEM = """You extract an architectural OPENING SCHEDULE from raw \
drawing text fragments. Return ONLY valid JSON, no prose, no markdown fences:

{"rows": [{"name": string, "description": string, "sill_mm": number,
           "lintel_mm": number, "width_mm": number, "height_mm": number,
           "nos": integer}]}

Rules:
- Use ONLY the text provided. Do NOT invent rows, dimensions, or quantities that
  are not present in the text.
- Convert feet-inches to millimetres (1' = 304.8 mm, 1" = 25.4 mm). The hyphen in
  a value like 0'-6" is a SEPARATOR, not a minus sign (0'-6" = 152.4 mm).
- height_mm = lintel_mm - sill_mm when both are present; otherwise 0.
- nos is the quantity column; default to 1 if it is absent for a row.
- If the text contains no opening schedule at all, return {"rows": []}."""

_FENCE = re.compile(r"^\s*```(?:json)?\s*|\s*```\s*$", re.IGNORECASE)


def _extract_json(text: str):
    """Parse the model's reply into a dict, tolerating stray ```json fences."""
    if not text:
        return None
    s = _FENCE.sub("", text.strip())
    try:
        obj = json.loads(s)
        return obj if isinstance(obj, dict) else None
    except json.JSONDecodeError:
        pass
    start, end = s.find("{"), s.rfind("}")
    if start != -1 and end > start:
        try:
            obj = json.loads(s[start:end + 1])
            return obj if isinstance(obj, dict) else None
        except json.JSONDecodeError:
            return None
    return None


def _num(v) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def _normalise_rows(rows) -> list:
    """Coerce model rows onto the deterministic schedule schema; tag the source."""
    out = []
    for r in rows or []:
        if not isinstance(r, dict):
            continue
        name = str(r.get("name", "")).strip()
        if not name:
            continue
        sill = round(_num(r.get("sill_mm")), 1)
        lintel = round(_num(r.get("lintel_mm")), 1)
        height = r.get("height_mm")
        height = round(_num(height), 1) if height not in (None, "") else round(lintel - sill, 1)
        nos = r.get("nos")
        try:
            nos = int(nos)
        except (TypeError, ValueError):
            nos = 1
        out.append({
            "name": name,
            "description": str(r.get("description", "")).strip(),
            "sill_mm": sill,
            "lintel_mm": lintel,
            "width_mm": round(_num(r.get("width_mm")), 1),
            "height_mm": height,
            "nos": nos if nos > 0 else 1,
            "schedule_source": "llm_text_parse",
        })
    return out


def parse_schedule_with_llm(text_lines) -> list:
    """
    FALLBACK schedule-text parser. `text_lines` is a list of raw text strings from
    the drawing (no coordinates, no geometry). Returns a list of schedule rows
    tagged `schedule_source: "llm_text_parse"`, or [] on any failure. NEVER raises.
    """
    lines = [t for t in (text_lines or []) if t and str(t).strip()]
    if not lines:
        return []

    api_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not api_key or api_key == "sk-ant-...":
        return []

    try:
        from anthropic import Anthropic
    except Exception:
        return []

    payload = {"text_fragments": lines[:_MAX_TEXT_LINES]}
    try:
        client = Anthropic(api_key=api_key, timeout=LLM_TIMEOUT)
        resp = client.messages.create(
            model=LLM_MODEL,
            max_tokens=MAX_TOKENS,
            temperature=0,
            system=SCHEDULE_SYSTEM,
            messages=[{"role": "user", "content": json.dumps(payload)}],
        )
    except Exception:
        return []

    text = "".join(
        getattr(b, "text", "") for b in resp.content if getattr(b, "type", "") == "text"
    )
    data = _extract_json(text)
    if not isinstance(data, dict):
        return []
    return _normalise_rows(data.get("rows"))
