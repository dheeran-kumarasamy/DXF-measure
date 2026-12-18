"""
Geometry-vs-schedule comparison via Claude.

Builds a comparison table of every wall group, opening, and column found in the
geometry report versus what the drawing schedule declared.  Returns structured
JSON with per-row status (match | warning | missing_geometry | missing_schedule)
and a summary.
"""
from __future__ import annotations
import json
import os

def _get_client():
    """Return an Anthropic client, raising RuntimeError for missing/placeholder keys."""
    import os
    from anthropic import Anthropic
    key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not key or key.startswith("sk-ant-api03-REPLACE") or key == "sk-ant-...":
        raise RuntimeError(
            "ANTHROPIC_API_KEY is missing or is a placeholder. "
            "Set a valid key in your environment or .env file."
        )
    timeout_s = float(os.environ.get("COMPARE_TIMEOUT_SECONDS") or "75")
    return Anthropic(api_key=key, timeout=timeout_s)


MODEL = os.environ.get("CLAUDE_MODEL", "claude-sonnet-4-6")

COMPARE_SYSTEM = (
    "You are an expert architectural quantity surveyor. "
    "You receive two measurement sets for the same floor plan.\n"
    "GEOMETRY: values extracted directly from DXF geometry (authoritative).\n"
    "SCHEDULE: values from door/window/wall schedules in the drawing.\n\n"
    "Your task:\n"
    "- Compare every item: walls (by material/run), openings (by type/name), columns.\n"
    "- Match items by description similarity and numeric proximity.\n"
    "- Status rules:\n"
    "    match            – present in both, values agree within 5 %.\n"
    "    warning          – present in both but discrepancy > 5 %.\n"
    "    missing_geometry – in schedule but no matching geometry item.\n"
    "    missing_schedule – in geometry but no matching schedule item.\n"
    "- discrepancy_pct = abs(geometry_value - schedule_value) / schedule_value * 100 "
    "  (null when either value is null).\n"
    "- Return ONLY valid JSON – no prose, no markdown fences."
)

COMPARE_USER_TEMPLATE = """\
GEOMETRY_DATA:
{geometry_json}

SCHEDULE_DATA:
{schedule_json}

Return this exact JSON structure (no extra keys, no prose):
{{
  "comparison_rows": [
    {{
      "id": "<W-01 | D-01 | C-01 …>",
      "category": "<wall|opening|column>",
      "description": "<human-readable label>",
      "geometry_value": <number or null>,
      "schedule_value": <number or null>,
      "unit": "<mm|count>",
      "status": "<match|warning|missing_geometry|missing_schedule>",
      "discrepancy_pct": <number or null>,
      "note": "<string or null>"
    }}
  ],
  "summary": {{
    "total": 0,
    "matched": 0,
    "warnings": 0,
    "missing_in_geometry": 0,
    "missing_in_schedule": 0
  }}
}}"""


def run_comparison(geometry_data: dict, schedule_data: dict) -> dict:
    """
    Call Claude to compare geometry vs schedule measurements.
    Returns the parsed dict with comparison_rows + summary.
    Raises RuntimeError / ValueError on failure.
    """
    client = _get_client()

    user_msg = COMPARE_USER_TEMPLATE.format(
        geometry_json=json.dumps(geometry_data, indent=2),
        schedule_json=json.dumps(schedule_data, indent=2),
    )

    response = client.messages.create(
        model=MODEL,
        max_tokens=4096,
        system=COMPARE_SYSTEM,
        messages=[{"role": "user", "content": user_msg}],
    )

    raw = response.content[0].text.strip()

    # Strip markdown code fences if the model included them.
    if raw.startswith("```"):
        lines = raw.splitlines()
        raw = "\n".join(
            line for line in lines
            if not line.strip().startswith("```")
        ).strip()

    return json.loads(raw)


def build_geometry_payload(analyze_result: dict) -> dict:
    """
    Distil the /analyze response into a compact geometry payload for comparison.
    Keeps walls, openings, and columns with only the fields the LLM needs.
    """
    r = analyze_result.get("geometry") or analyze_result

    walls = []
    for group in (r.get("walls") or []):
        walls.append({
            "material": group.get("material"),
            "thickness_mm": group.get("thickness_mm"),
            "total_length_mm": group.get("total_length_mm"),
            "total_length_m": group.get("total_length_m"),
            "run_count": group.get("run_count"),
        })

    openings = []
    for o in (r.get("openings") or []):
        openings.append({
            "type": o.get("type"),
            "name": o.get("name") or o.get("block"),
            "description": o.get("description"),
            "width_mm": o.get("width_mm"),
            "height_mm": o.get("height_mm"),
            "confidence": o.get("confidence"),
        })

    columns = []
    for c in (r.get("columns") or []):
        columns.append({
            "shape": c.get("shape"),
            "width_mm": c.get("width_mm"),
            "depth_mm": c.get("depth_mm"),
        })

    return {"walls": walls, "openings": openings, "columns": columns}


def build_schedule_payload(analyze_result: dict) -> dict:
    """
    Distil schedule/reconciliation info for comparison.
    """
    r = analyze_result.get("geometry") or analyze_result

    sched_rows = (r.get("schedule") or {}).get("rows") or []
    schedule = []
    for row in sched_rows:
        schedule.append({
            "name": row.get("name"),
            "description": row.get("description"),
            "nos": row.get("nos"),
            "width_mm": row.get("width_mm"),
            "height_mm": row.get("height_mm"),
        })

    return {
        "schedule_rows": schedule,
        "schedule_source": (r.get("schedule") or {}).get("source"),
        "schedule_reconciliation": r.get("schedule_reconciliation") or {},
    }
