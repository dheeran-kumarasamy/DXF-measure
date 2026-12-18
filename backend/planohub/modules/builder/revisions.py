"""Revision diff summaries and automated revision note generation."""
from __future__ import annotations

import re
from typing import Any

from planohub.modules.builder.schemas import to_float
from planohub.services.llm import call_gemini_text

_REVISION_NOTE_MODELS: tuple[str, ...] = (
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-1.5-flash",
    "gemini-1.5-flash-8b",
)


def normalize_snapshot_items(items: Any) -> list[dict[str, Any]]:
    if not isinstance(items, list):
        return []
    out: list[dict[str, Any]] = []
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        qty = to_float(item.get("qty") if item.get("qty") is not None else item.get("Qty"))
        rate = to_float(
            item.get("rate") if item.get("rate") is not None else item.get("Rate")
        )
        total = to_float(
            item.get("total") if item.get("total") is not None else qty * rate
        )
        item_id = int(to_float(item.get("id"))) or (idx + 1)
        raw_name = (
            item.get("item")
            if item.get("item") is not None
            else (item.get("Item") if item.get("Item") is not None else item.get("description"))
        )
        raw_uom = (
            item.get("uom")
            if item.get("uom") is not None
            else (item.get("UOM") if item.get("UOM") is not None else item.get("unit"))
        )
        out.append(
            {
                "id": item_id,
                "item": str(raw_name or "").strip(),
                "qty": qty,
                "uom": str(raw_uom or "").strip(),
                "rate": rate,
                "total": total,
                "category": str(item.get("category") or "material").strip(),
            }
        )
    return out


def _item_key(item: dict[str, Any]) -> str:
    return f"{str(item.get('item') or '').strip().lower()}::{str(item.get('uom') or '').strip().lower()}"


def compute_revision_diff_summary(
    previous_items_raw: list[dict[str, Any]],
    current_items_raw: list[dict[str, Any]],
    previous_grand_total: float,
    current_grand_total: float,
) -> dict[str, Any]:
    prev_items = normalize_snapshot_items(previous_items_raw)
    curr_items = normalize_snapshot_items(current_items_raw)

    prev_by_key = {_item_key(i): i for i in prev_items}
    curr_by_key = {_item_key(i): i for i in curr_items}

    changed_rate_count = 0
    newly_priced_count = 0
    added_item_count = 0
    removed_item_count = 0
    top_changes: list[dict[str, Any]] = []

    for curr in curr_items:
        key = _item_key(curr)
        prev = prev_by_key.get(key)
        if not prev:
            added_item_count += 1
            if curr["rate"] > 0:
                top_changes.append(
                    {
                        "item": curr["item"],
                        "previousRate": 0.0,
                        "currentRate": curr["rate"],
                        "qty": curr["qty"],
                        "totalDelta": curr["qty"] * curr["rate"],
                    }
                )
            continue

        prev_rate = to_float(prev.get("rate"))
        curr_rate = to_float(curr.get("rate"))
        if abs(curr_rate - prev_rate) > 0.0001:
            changed_rate_count += 1
            if prev_rate <= 0 < curr_rate:
                newly_priced_count += 1
            top_changes.append(
                {
                    "item": curr["item"],
                    "previousRate": prev_rate,
                    "currentRate": curr_rate,
                    "qty": to_float(curr.get("qty")),
                    "totalDelta": to_float(curr.get("qty")) * (curr_rate - prev_rate),
                }
            )

    for prev in prev_items:
        if _item_key(prev) not in curr_by_key:
            removed_item_count += 1

    top_changes.sort(key=lambda c: abs(c["totalDelta"]), reverse=True)
    prev_total = to_float(previous_grand_total)
    curr_total = to_float(current_grand_total)
    return {
        "changedRateCount": changed_rate_count,
        "newlyPricedCount": newly_priced_count,
        "addedItemCount": added_item_count,
        "removedItemCount": removed_item_count,
        "previousGrandTotal": prev_total,
        "currentGrandTotal": curr_total,
        "grandTotalDelta": curr_total - prev_total,
        "topChanges": top_changes[:5],
    }


def build_deterministic_revision_note(
    revision_number: int, summary: dict[str, Any]
) -> str:
    delta = to_float(summary.get("grandTotalDelta"))
    if delta > 0:
        delta_label = f"increased by ₹{abs(delta):.2f}"
    elif delta < 0:
        delta_label = f"reduced by ₹{abs(delta):.2f}"
    else:
        delta_label = "kept unchanged"

    header = (
        f"Revision {revision_number}: {summary['changedRateCount']} item rates updated, "
        f"{summary['newlyPricedCount']} zero-rate items priced; total {delta_label}."
    )
    top_changes = summary.get("topChanges") or []
    if not top_changes:
        return header
    top = "; ".join(
        f"{c['item']} ({c['previousRate']:.2f}→{c['currentRate']:.2f})"
        for c in top_changes[:3]
    )
    return f"{header} Major updates: {top}."


async def build_auto_revision_notes(
    revision_number: int,
    previous_items_raw: list[dict[str, Any]] | None,
    current_items_raw: list[dict[str, Any]],
    previous_grand_total: float,
    current_grand_total: float,
    margin_config: dict[str, float],
) -> str:
    previous_items = previous_items_raw if isinstance(previous_items_raw, list) else []
    if revision_number <= 1 or not previous_items:
        count = len(current_items_raw) if isinstance(current_items_raw, list) else 0
        return (
            f"Revision {revision_number}: Initial submission prepared with {count} priced BOQ items. "
            f"Grand total set to ₹{to_float(current_grand_total):.2f}."
        )

    summary = compute_revision_diff_summary(
        previous_items,
        current_items_raw,
        previous_grand_total,
        current_grand_total,
    )
    prompt_payload = {
        "task": "Generate concise builder revision notes",
        "constraints": [
            "Return plain text only.",
            "Max 2 short sentences.",
            "Focus only on what changed vs previous revision.",
            "Mention if zero-rate items were filled.",
            "Mention total impact direction (increased/reduced/unchanged).",
            "Do not mention margin percent explicitly.",
        ],
        "revisionNumber": revision_number,
        "marginConfig": margin_config,
        "diffSummary": summary,
    }
    llm_res = await call_gemini_text(
        system_prompt="You write concise construction estimate revision notes.",
        payload=prompt_payload,
        temperature=0.15,
        max_output_tokens=140,
        model_candidates=_REVISION_NOTE_MODELS,
    )
    text = str(llm_res.get("text") or "").strip()
    if text:
        return re.sub(r"\s+", " ", text)[:420]
    return build_deterministic_revision_note(revision_number, summary)
