"""BOQ file parser (Excel, CSV, PDF) with deterministic heuristics and Gemini LLM fallback."""
from __future__ import annotations

import csv
import io
import re
from pathlib import Path
from typing import Any

import fitz  # PyMuPDF

from planohub.core.exceptions import PlatformError
from planohub.core.spreadsheets import read_tabular_rows_from_bytes
from planohub.services.llm import call_gemini_json

UNIT_TOKENS = {
    "kg", "kgs", "mt", "ton", "tons", "nos", "no", "each", "ea", "m", "rm", "rmt",
    "rft", "ft", "sft", "sqft", "m2", "sqm", "cft", "cuft", "m3", "cum", "ltr", "l", "set",
}

_PDF_LINE_RE = re.compile(
    r"^(?:\d+[.)\-]?\s*)?(.+?)\s+(-?\d+(?:[.,]\d+)?)\s+(?:kg|kgs|mt|ton|tons|nos?|no|each|ea|m|rm|rmt|rft|ft|sft|sqft|m2|sqm|cft|cuft|m3|cum|ltr|l|set)\b",
    re.I,
)
_PDF_CAPTURE_RE = re.compile(
    r"^(?:\d+[.)\-]?\s*)?(.+?)\s+(-?\d+(?:[.,]\d+)?)\s+(kg|kgs|mt|ton|tons|nos?|no|each|ea|m|rm|rmt|rft|ft|sft|sqft|m2|sqm|cft|cuft|m3|cum|ltr|l|set)\b",
    re.I,
)

_ITEM_POS = re.compile(
    r"(item(\s*description)?|description|particulars?|activity|work\s*description|material|specification|item\s*name)",
    re.I,
)
_ITEM_NEG = re.compile(
    r"(qty|quantity|uom|unit|rate|amount|price|total|code|id|s/?no|serial|remark|gst|tax)",
    re.I,
)
_QTY_POS = re.compile(r"(qty|quantity|quant(?:ity)?|required\s*qty|boq\s*qty)", re.I)
_QTY_NEG = re.compile(
    r"(amount|rate|price|total|uom|unit|description|item|code|remark|gst|tax)", re.I
)
_UOM_POS = re.compile(r"(uom|unit\s*of\s*measure(?:ment)?|unit|measure(?:ment)?)", re.I)
_UOM_NEG = re.compile(
    r"(amount|rate|price|total|qty|quantity|description|item|code|remark|gst|tax)", re.I
)


def detect_boq_file_kind(mimetype: str, filename: str = "") -> str:
    mime = (mimetype or "").lower()
    ext = Path(filename or "").suffix.lower()
    if (
        mime in {
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }
        or ext in {".xls", ".xlsx"}
    ):
        return "excel"
    if mime == "application/pdf" or ext == ".pdf":
        return "pdf"
    return "csv"


def clean_qty(value: Any) -> float | str:
    text = str(value if value is not None else "").strip()
    if not text:
        return ""
    norm = re.sub(r"[^0-9.\-]", "", text.replace(",", ""))
    try:
        parsed = float(norm)
    except ValueError:
        return text
    if not (parsed == parsed):
        return text
    return round(parsed, 3)


def extract_pdf_rows_from_text(raw_text: str) -> tuple[list[str], list[dict[str, Any]]]:
    lines = [
        re.sub(r"\s+", " ", ln).strip()
        for ln in str(raw_text or "").splitlines()
        if ln.strip()
    ]
    items: list[dict[str, Any]] = []
    for ln in lines:
        m = _PDF_CAPTURE_RE.match(ln)
        if not m:
            continue
        item = m.group(1).strip()
        qty_raw = m.group(2).replace(",", "")
        uom = m.group(3).strip()
        try:
            qty = float(qty_raw)
        except ValueError:
            continue
        if len(item) < 3 or not uom:
            continue
        items.append({"item": item, "qty": round(qty, 3), "uom": uom})
    return lines, items


def _normalize_header(val: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", (val or "").lower())).strip()


def _score_header(header: str, kind: str) -> int:
    norm = _normalize_header(header)
    if not norm:
        return -999
    if kind == "item":
        s = 0
        if _ITEM_POS.search(norm):
            s += 6
        if re.search(r"\b(item|description|particulars?)\b", norm):
            s += 3
        if re.search(r"\b(amount|rate|total|qty|quantity|uom|unit)\b", norm):
            s -= 4
        if _ITEM_NEG.search(norm):
            s -= 3
        return s
    if kind == "qty":
        s = 0
        if _QTY_POS.search(norm):
            s += 7
        if re.search(r"\b(qty|quantity|quant)\b", norm):
            s += 4
        if re.search(r"\b(amount|rate|total|price)\b", norm):
            s -= 6
        if _QTY_NEG.search(norm):
            s -= 3
        return s
    s = 0
    if _UOM_POS.search(norm):
        s += 7
    if re.search(r"\b(uom|unit|measure)\b", norm):
        s += 3
    if re.search(r"\b(amount|rate|total|qty|quantity)\b", norm):
        s -= 5
    if _UOM_NEG.search(norm):
        s -= 2
    return s


def _derive_stats_mapping(headers: list[str], rows: list[dict[str, str]]) -> dict[str, str]:
    if not rows:
        return {}
    stats = []
    for h in headers:
        vals = [str(r.get(h, "")).strip() for r in rows[:120] if str(r.get(h, "")).strip()]
        cnt = len(vals) or 1
        num_r = sum(1 for v in vals if re.match(r"^-?\d+(?:\.\d+)?$", v.replace(",", ""))) / cnt
        uom_r = sum(1 for v in vals if v.lower() in UNIT_TOKENS) / cnt
        txt_r = sum(1 for v in vals if len(v) >= 12 and re.search(r"[a-zA-Z]", v)) / cnt
        stats.append({"header": h, "num_r": num_r, "uom_r": uom_r, "txt_r": txt_r})

    best_qty = max(
        (s for s in stats if not re.search(r"amount|rate|price|total", s["header"], re.I)),
        key=lambda s: s["num_r"],
        default=None,
    )
    best_uom = max(
        (s for s in stats if not re.search(r"amount|rate|price|total|qty|quantity", s["header"], re.I)),
        key=lambda s: s["uom_r"],
        default=None,
    )
    best_item = max(
        (s for s in stats if not re.search(r"amount|rate|price|total|qty|quantity|uom|unit", s["header"], re.I)),
        key=lambda s: s["txt_r"],
        default=None,
    )
    out: dict[str, str] = {}
    if best_item and best_item["txt_r"] > 0.2:
        out["item"] = best_item["header"]
    if best_qty and best_qty["num_r"] > 0.2:
        out["qty"] = best_qty["header"]
    if best_uom and best_uom["uom_r"] > 0.15:
        out["uom"] = best_uom["header"]
    return out


def _detect_column_mapping(headers: list[str], rows: list[dict[str, str]]) -> dict[str, str]:
    available = list(headers)
    mapping: dict[str, str] = {}
    for field in ("item", "qty", "uom"):
        ranked = sorted(
            ((h, _score_header(h, field)) for h in available),
            key=lambda x: x[1],
            reverse=True,
        )
        if ranked and ranked[0][1] > 0:
            mapping[field] = ranked[0][0]
            available.remove(ranked[0][0])

    fb = _derive_stats_mapping(headers, rows)
    return {
        "item": mapping.get("item") or fb.get("item") or "",
        "qty": mapping.get("qty") or fb.get("qty") or "",
        "uom": mapping.get("uom") or fb.get("uom") or "",
    }


def _sanitize_llm_mapping(
    llm_map: dict[str, Any], headers: list[str], fallback: dict[str, str]
) -> dict[str, str]:
    hset = set(headers)
    accepted: dict[str, str] = {}
    for field in ("item", "qty", "uom"):
        cand = str(llm_map.get(field) or "").strip()
        if not cand or cand not in hset or cand in accepted.values():
            continue
        if _score_header(cand, field) <= 0:
            continue
        accepted[field] = cand
    return {
        "item": accepted.get("item") or fallback.get("item") or "",
        "qty": accepted.get("qty") or fallback.get("qty") or "",
        "uom": accepted.get("uom") or fallback.get("uom") or "",
    }


async def extract_boq_with_llm(
    columns: list[str], sample_rows: list[dict[str, Any]]
) -> dict[str, Any]:
    if not columns or not sample_rows:
        return {"mapping": {}, "items": [], "llmUsed": False}

    prompt_payload = {
        "task": "Extract BOQ rows with only item description, quantity required, and unit of measure",
        "columns": columns,
        "sampleRows": sample_rows[:80],
        "outputRules": [
            "Return strict JSON only",
            "Output shape: { mapping: { item: string, qty: string, uom: string }, items: [{ item: string, qty: number|string, uom: string }] }",
            "mapping values must be from provided columns when possible",
            "Ignore irrelevant columns and rows with no meaningful item",
            "qty should be numeric when obvious, otherwise keep original token",
            "uom should be short normalized unit token where possible (kg, nos, m, sft, cft, rft, mt, ltr)",
        ],
    }
    res = await call_gemini_json(
        system_prompt="You are a construction BOQ parser. Extract only Item Description, Quantity, and UOM from noisy template tables.",
        payload=prompt_payload,
        temperature=0.1,
    )
    parsed = res.get("data")
    if not isinstance(parsed, dict):
        return {"mapping": {}, "items": [], "llmUsed": False}

    m_raw = parsed.get("mapping") if isinstance(parsed.get("mapping"), dict) else {}
    mapped = {
        "item": str(m_raw.get("item") or "").strip(),
        "qty": str(m_raw.get("qty") or "").strip(),
        "uom": str(m_raw.get("uom") or "").strip(),
    }
    items = []
    for row in (parsed.get("items") if isinstance(parsed.get("items"), list) else []):
        if not isinstance(row, dict):
            continue
        it = str(row.get("item") or "").strip()
        q = clean_qty(row.get("qty"))
        u = str(row.get("uom") or "").strip()
        if it or q or u:
            items.append({"item": it, "qty": q, "uom": u})
    items = items[:1000]
    used = bool(items or mapped["item"] or mapped["qty"] or mapped["uom"])
    return {"mapping": mapped, "items": items, "llmUsed": used}


async def parse_boq_file(
    buffer: bytes,
    mimetype: str,
    override_mapping: dict[str, str] | None = None,
    original_filename: str = "",
) -> dict[str, Any]:
    kind = detect_boq_file_kind(mimetype, original_filename)

    if kind == "pdf":
        try:
            doc = fitz.open(stream=buffer, filetype="pdf")
            extracted = "\n".join(page.get_text("text") or "" for page in doc)
            doc.close()
        except Exception as exc:
            raise PlatformError(400, "Failed to extract BOQ content from PDF") from exc

        if not extracted.strip():
            return {
                "columns": ["item", "qty", "uom"],
                "mapping": {"item": "item", "qty": "qty", "uom": "uom"},
                "items": [],
                "preview": [],
                "llmUsed": False,
            }

        lines, items = extract_pdf_rows_from_text(extracted)
        llm_used = False
        if not items:
            llm_res = await extract_boq_with_llm(
                ["line"], [{"line": ln} for ln in lines[:180]]
            )
            if llm_res["llmUsed"] and llm_res["items"]:
                items = llm_res["items"]
                llm_used = True
        return {
            "columns": ["item", "qty", "uom"],
            "mapping": {"item": "item", "qty": "qty", "uom": "uom"},
            "items": items,
            "preview": items[:5],
            "llmUsed": llm_used,
        }

    # Excel or CSV
    if kind == "excel":
        raw_table = read_tabular_rows_from_bytes(
            buffer, filename=original_filename, mimetype=mimetype
        )
    else:
        text = buffer.decode("utf-8-sig", errors="replace")
        reader = csv.reader(io.StringIO(text))
        raw_table = [[c.strip() for c in r] for r in reader if any(c.strip() for c in r)]

    if len(raw_table) < 2:
        return {"columns": [], "mapping": {}, "items": [], "preview": []}

    headers = [str(h).strip() or f"Column {i + 1}" for i, h in enumerate(raw_table[0])]
    dict_rows = [
        {h: (r[i].strip() if i < len(r) else "") for i, h in enumerate(headers)}
        for r in raw_table[1:]
    ]

    mapping = (
        dict(override_mapping)
        if override_mapping and len(override_mapping) > 0
        else _detect_column_mapping(headers, dict_rows)
    )

    items = []
    for row in dict_rows:
        it = str(row.get(mapping.get("item", ""), "")).strip() if mapping.get("item") else ""
        q = clean_qty(row.get(mapping.get("qty", ""), "")) if mapping.get("qty") else ""
        u = str(row.get(mapping.get("uom", ""), "")).strip() if mapping.get("uom") else ""
        if it or q or u:
            items.append({"item": it, "qty": q, "uom": u})

    llm_used = False
    if not override_mapping or len(override_mapping) == 0:
        llm_res = await extract_boq_with_llm(headers, dict_rows[:120])
        if llm_res["llmUsed"]:
            if any(llm_res["mapping"].values()):
                mapping = _sanitize_llm_mapping(llm_res["mapping"], headers, mapping)
            if llm_res["items"]:
                items = llm_res["items"]
            llm_used = True

    return {
        "columns": headers,
        "mapping": mapping,
        "items": items,
        "preview": items[:5],
        "llmUsed": llm_used,
    }
