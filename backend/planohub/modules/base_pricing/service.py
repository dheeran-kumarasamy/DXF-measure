"""Base pricing starter template, stage factors, Excel/CSV parsing, and bulk lookup."""
from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from planohub.core.db import transaction
from planohub.core.exceptions import PlatformError
from planohub.core.spreadsheets import read_tabular_rows_from_path
from planohub.modules.base_pricing.calculator import DEFAULT_RATES

PWD_STAGE_FACTORS: list[dict[str, Any]] = [
    {
        "stageId": "land_preparation",
        "label": "Land Preparation",
        "match": ["excavation", "earthwork", "filling", "land levelling", "site clearing"],
        "materials": [
            {"material": "Earthwork / Filling", "uom": "cum", "factor": 1},
            {"material": "Gravel / Soling", "uom": "cum", "factor": 0.2},
        ],
    },
    {
        "stageId": "foundation",
        "label": "Foundation",
        "match": ["foundation", "footing", "pcc", "rcc footing", "pedestal"],
        "materials": [
            {"material": "Cement", "uom": "bags", "factor": 6},
            {"material": "Sand", "uom": "cum", "factor": 0.45},
            {"material": "Aggregate", "uom": "cum", "factor": 0.9},
            {"material": "Steel", "uom": "kg", "factor": 12},
        ],
    },
    {
        "stageId": "superstructure",
        "label": "Superstructure (RCC Frame)",
        "match": ["column", "beam", "slab", "rcc", "lintel", "stair"],
        "materials": [
            {"material": "Cement", "uom": "bags", "factor": 7},
            {"material": "Sand", "uom": "cum", "factor": 0.5},
            {"material": "Aggregate", "uom": "cum", "factor": 1},
            {"material": "Steel", "uom": "kg", "factor": 16},
        ],
    },
    {
        "stageId": "masonry_plaster",
        "label": "Masonry & Plaster",
        "match": ["brick", "block", "masonry", "plaster", "pointing"],
        "materials": [
            {"material": "Bricks / Blocks", "uom": "nos", "factor": 55},
            {"material": "Cement", "uom": "bags", "factor": 1.8},
            {"material": "Sand", "uom": "cum", "factor": 0.24},
        ],
    },
    {
        "stageId": "joinery_flooring",
        "label": "Doors, Windows & Flooring",
        "match": ["door", "window", "joinery", "tile", "flooring", "granite", "marble", "dado"],
        "materials": [
            {"material": "Doors / Windows Units", "uom": "nos", "factor": 1},
            {"material": "Tiles / Stone", "uom": "sqm", "factor": 1},
            {"material": "Tile Adhesive", "uom": "bags", "factor": 0.18},
        ],
    },
    {
        "stageId": "painting_finishing",
        "label": "Painting & Final Finishing",
        "match": ["paint", "primer", "putty", "distemper", "polish", "texture", "finishing"],
        "materials": [
            {"material": "Wall Putty", "uom": "kg", "factor": 0.2},
            {"material": "Primer", "uom": "ltr", "factor": 0.1},
            {"material": "Paint", "uom": "ltr", "factor": 0.12},
        ],
    },
]

_UOM_MAP: dict[str, str] = {
    "nos": "nos",
    "no": "nos",
    "number": "nos",
    "numbers": "nos",
    "pcs": "pcs",
    "pc": "pcs",
    "piece": "pcs",
    "pieces": "pcs",
    "kg": "kg",
    "kilogram": "kg",
    "kilograms": "kg",
    "m": "m",
    "meter": "m",
    "metre": "m",
    "meters": "m",
    "metres": "m",
    "rft": "rft",
    "running feet": "rft",
    "sqm": "sqm",
    "sq m": "sqm",
    "m2": "sqm",
    "sqft": "sqft",
    "sq ft": "sqft",
    "ft2": "sqft",
    "cum": "cum",
    "m3": "cum",
    "ltr": "ltr",
    "litre": "ltr",
    "liter": "ltr",
    "day": "day",
    "hr": "hr",
    "hour": "hr",
    "mt": "mt",
    "tons": "mt",
    "tonne": "mt",
    "tonnes": "mt",
}


def _norm_text(value: Any) -> str:
    return str(value if value is not None else "").strip().lower()


def _parse_rate(value: Any) -> float | None:
    raw = str(value if value is not None else "").strip()
    if not raw:
        return None
    cleaned = raw.replace(",", "")
    cleaned = re.sub(r"[₹$€£]", "", cleaned)
    cleaned = re.sub(r"\(([^)]+)\)", r"-\1", cleaned)
    cleaned = re.sub(r"[^0-9.\-]", "", cleaned)
    try:
        parsed = float(cleaned)
    except ValueError:
        return None
    if not (parsed == parsed):  # NaN guard
        return None
    return round(parsed, 4)


def _to_title_case(key: str) -> str:
    with_spaces = key.replace("_", " ")
    with_spaces = re.sub(r"([a-z])([A-Z])", r"\1 \2", with_spaces)
    with_spaces = re.sub(r"\s+", " ", with_spaces).strip()
    return " ".join(w[0].upper() + w[1:] for w in with_spaces.split(" ") if w)


def _normalize_uom(value: Any) -> str:
    raw = _norm_text(value)
    if not raw:
        return "unit"
    return _UOM_MAP.get(raw, raw)


def _normalize_category(value: Any) -> str:
    raw = _norm_text(value)
    if not raw:
        return "Material"
    if re.search(r"labor|labour|manpower|worker|wages", raw):
        return "Labor"
    if re.search(r"mach|equipment|plant|tool|rental", raw):
        return "Machinery"
    if re.search(r"other|overhead|misc|transport|freight|tax|elevation|waterproof|electrical|plumbing", raw):
        return "Other"
    return "Material"


def _infer_category_from_rate_key(key: str) -> str:
    if re.match(r"^(electrical|plumbing)", key) or re.search(
        r"waterproof|elevation|pest|manhole|antiTermite", key
    ):
        return "Other"
    if key.startswith("centering") or key.startswith("rampFormation"):
        return "Labor"
    if re.search(r"msGrill|msGate|balconyHandrail|staircaseRailing", key):
        return "Machinery"
    return "Material"


def _infer_uom_from_rate_key(key: str) -> str:
    if "steelRate" in key:
        return "mt"
    if "msGate" in key:
        return "kg"
    if re.search(r"balconyHandrail|staircaseRailing|brickOnEdge|pipeLength", key):
        return "rft"
    if re.search(r"mainDoor|internalDoor|frpManhole|electricalPerPoint|plumbingPerFixture", key):
        return "nos"
    if re.search(r"electricalLumpSum|plumbingLumpSum", key):
        return "lumpsum"
    if re.search(r"excavation|backFilling|bringEarth|rampFormation|pcc|msandCushion|surkhi|rcc|rrMasonry", key):
        return "cft"
    if re.search(
        r"centering|Plaster|Tiles|granite|whiteWash|texturePutty|interiorEmulsion|exteriorApex|waterproofing|msGrill|windows|antiTermite|pestControl|elevationCladding|elevationWorks|screedFlooring|surchargeScreed",
        key,
        re.I,
    ):
        return "sft"
    return "unit"


def get_base_pricing_starter_template() -> dict[str, Any]:
    rows = [
        {
            "sourceKey": key,
            "item": _to_title_case(key),
            "rate": float(val),
            "uom": _infer_uom_from_rate_key(key),
            "category": _infer_category_from_rate_key(key),
        }
        for key, val in DEFAULT_RATES.items()
    ]
    rows.sort(key=lambda r: r["item"])

    csv_lines = ["Item Name,Rate,UOM,Category"]
    for row in rows:
        vals = [
            f'"{str(v).replace(chr(34), chr(34) * 2)}"'
            for v in (row["item"], row["rate"], row["uom"], row["category"])
        ]
        csv_lines.append(",".join(vals))

    return {
        "columns": ["Item Name", "Rate", "UOM", "Category", "Source Key"],
        "rows": rows,
        "csv": "\n".join(csv_lines),
    }


def get_pwd_stage_factor_template() -> dict[str, Any]:
    return {"stages": PWD_STAGE_FACTORS}


def _get_sheet_data(file_path: str | Path) -> tuple[list[str], list[list[str]], int]:
    data = read_tabular_rows_from_path(file_path)
    if not data:
        raise PlatformError(400, "File is empty")

    keyword_re = re.compile(
        r"item|description|material|name|rate|price|cost|uom|unit|category|type", re.I
    )
    header_idx = 0
    best_score = -1
    for idx, row in enumerate(data[:20]):
        populated = sum(1 for c in row if str(c).strip())
        if populated < 2:
            continue
        score = sum(1 for c in row if keyword_re.search(str(c).strip()))
        if score > best_score:
            best_score = score
            header_idx = idx

    raw_headers = data[header_idx]
    headers = [
        str(h).strip() or f"Column {i + 1}" for i, h in enumerate(raw_headers)
    ]
    rows = [r for r in data[header_idx + 1 :] if any(str(c).strip() for c in r)]
    return headers, rows, header_idx


def _detect_column_mapping(headers: list[str]) -> dict[str, str]:
    item_re = re.compile(r"item|item\s*name|material|description|product|name|spec", re.I)
    rate_re = re.compile(r"rate|unit\s*rate|price|cost|amount|basic\s*rate|value", re.I)
    uom_re = re.compile(r"uom|unit|measure|measurement|unit\s*of\s*measure", re.I)
    cat_re = re.compile(r"category|type|class|group|cost\s*type", re.I)

    return {
        "item": next((h for h in headers if item_re.search(h)), ""),
        "rate": next((h for h in headers if rate_re.search(h)), ""),
        "uom": next((h for h in headers if uom_re.search(h)), ""),
        "category": next((h for h in headers if cat_re.search(h)), ""),
    }


def parse_base_pricing_file(file_path: str | Path) -> dict[str, Any]:
    headers, rows, header_idx = _get_sheet_data(file_path)
    suggested = _detect_column_mapping(headers)

    preview = []
    for row in rows[:15]:
        preview.append(
            {
                h: (row[i].strip() if i < len(row) else "")
                for i, h in enumerate(headers)
            }
        )

    item_idx = headers.index(suggested["item"]) if suggested["item"] in headers else -1
    rate_idx = headers.index(suggested["rate"]) if suggested["rate"] in headers else -1

    missing_item = 0
    missing_rate = 0
    zero_or_neg = 0

    for row in rows:
        item = row[item_idx].strip() if 0 <= item_idx < len(row) else ""
        rate = _parse_rate(row[rate_idx]) if 0 <= rate_idx < len(row) else None
        if not item:
            missing_item += 1
        if rate is None:
            missing_rate += 1
            continue
        if rate <= 0:
            zero_or_neg += 1

    return {
        "columns": headers,
        "preview": preview,
        "suggestedMapping": suggested,
        "diagnostics": {
            "detectedHeaderRow": header_idx + 1,
            "totalRows": len(rows),
            "missingItemRows": missing_item,
            "missingRateRows": missing_rate,
            "zeroOrNegativeRateRows": zero_or_neg,
        },
    }


async def upload_base_pricing(
    file_path: str | Path,
    builder_org_id: str,
    column_mapping: dict[str, Any],
) -> dict[str, Any]:
    headers, rows, _ = _get_sheet_data(file_path)
    item_col = str((column_mapping or {}).get("item") or "")
    rate_col = str((column_mapping or {}).get("rate") or "")
    uom_col = str((column_mapping or {}).get("uom") or "")
    cat_col = str((column_mapping or {}).get("category") or "")

    item_idx = headers.index(item_col) if item_col in headers else -1
    rate_idx = headers.index(rate_col) if rate_col in headers else -1
    uom_idx = headers.index(uom_col) if uom_col in headers else -1
    cat_idx = headers.index(cat_col) if cat_col in headers else -1

    if item_idx == -1 or rate_idx == -1:
        raise PlatformError(400, "Invalid column mapping")

    diagnostics = {
        "totalRows": len(rows),
        "nonEmptyRows": 0,
        "importedRows": 0,
        "invalidRows": 0,
        "missingItemRows": 0,
        "missingRateRows": 0,
        "zeroOrNegativeRateRows": 0,
        "duplicateMerged": 0,
    }
    item_map: dict[str, dict[str, Any]] = {}

    for row in rows:
        if not any(str(c).strip() for c in row):
            continue
        diagnostics["nonEmptyRows"] += 1

        item = row[item_idx].strip() if item_idx < len(row) else ""
        rate = _parse_rate(row[rate_idx]) if rate_idx < len(row) else None
        uom = _normalize_uom(row[uom_idx]) if 0 <= uom_idx < len(row) else "unit"
        category = _normalize_category(row[cat_idx]) if 0 <= cat_idx < len(row) else "Material"

        if not item:
            diagnostics["missingItemRows"] += 1
            diagnostics["invalidRows"] += 1
            continue
        if rate is None:
            diagnostics["missingRateRows"] += 1
            diagnostics["invalidRows"] += 1
            continue
        if rate <= 0:
            diagnostics["zeroOrNegativeRateRows"] += 1
            diagnostics["invalidRows"] += 1
            continue

        dedupe_key = f"{_norm_text(item)}|{_norm_text(uom)}"
        if dedupe_key in item_map:
            diagnostics["duplicateMerged"] += 1
        item_map[dedupe_key] = {
            "item": item,
            "rate": rate,
            "uom": uom,
            "category": category,
        }

    items = list(item_map.values())
    diagnostics["importedRows"] = len(items)

    if items:
        async with transaction() as conn:
            async with conn.cursor() as cur:
                await cur.executemany(
                    """
                    INSERT INTO base_pricing (builder_org_id, item_name, uom, category, rate)
                    VALUES (%s, %s, %s, %s, %s)
                    """,
                    [
                        (builder_org_id, i["item"], i["uom"], i["category"], i["rate"])
                        for i in items
                    ],
                )

    return {"count": len(items), "items": items, "diagnostics": diagnostics}


def bulk_lookup_prices_service(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    template = get_base_pricing_starter_template()
    template_map = {
        f"{_norm_text(r['item'])}|{_norm_text(r['uom'])}": {
            "rate": r["rate"],
            "category": r["category"],
        }
        for r in template["rows"]
    }

    results = []
    for item in items:
        key = f"{_norm_text(item.get('item'))}|{_norm_text(item.get('uom'))}"
        match = template_map.get(key)
        results.append(
            {
                "item": item.get("item"),
                "uom": item.get("uom"),
                "rate": match["rate"] if match else item.get("rate", 0),
                "category": item.get("category") or (match["category"] if match else "Material"),
                "boqType": item.get("boqType"),
            }
        )
    return results
