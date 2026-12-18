"""AI-assisted target cost optimizer and heuristic fallback for builders."""
from __future__ import annotations

import os
import re
from typing import Any

from planohub.core.exceptions import PlatformError
from planohub.modules.builder.bidding import assert_builder_project_access
from planohub.modules.builder.schemas import (
    calculate_grand_total,
    categorize_cost_totals,
    normalize_margin_config,
    to_float,
)
from planohub.services import llm as llm_service

_OPTIMIZER_MODELS: tuple[str, ...] = (
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-1.5-flash",
    "gemini-1.5-flash-8b",
)

_EXPENSE_MODELS: tuple[str, ...] = (
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
)

_VALID_SUGGESTION_TYPES = {"brand_swap", "finish_change", "spec_variant", "vendor_switch"}
_VALID_PRIORITIES = {"zero_rate_fill", "location_pricing", "target_alignment"}


def infer_city(site_address: str | None = None) -> str:
    value = str(site_address or "").strip()
    if not value:
        return ""
    parts = [p.strip() for p in value.split(",") if p.strip()]
    if not parts:
        return ""
    return parts[max(len(parts) - 2, 0)] or parts[-1] or ""


def _is_architect_locked_by_text(item_name: str) -> bool:
    return bool(
        re.search(
            r"as per architect|architect specified|mandatory|must use|required by architect|do not change|non[-\s]?negotiable",
            item_name,
            re.I,
        )
    )


def _is_quality_critical(item_name: str) -> bool:
    return bool(
        re.search(
            r"structural|steel|rebar|cement|concrete|fire|waterproof|electrical safety|load bearing|grade\s*[a-z0-9]+|fe\s*500|isi|iso",
            item_name,
            re.I,
        )
    )


def _infer_suggestion_type(item_name: str) -> str:
    value = item_name.lower()
    if re.search(r"paint|finish|coating|texture|polish", value):
        return "finish_change"
    if re.search(r"brand|cement|steel|tile|sanitary|fixture", value):
        return "brand_swap"
    if re.search(r"supplier|vendor|transport|freight|delivery", value):
        return "vendor_switch"
    return "spec_variant"


def _infer_suggestion_priority(
    item: dict[str, Any], reason: str, llm_priority: str | None = None
) -> str:
    if llm_priority in _VALID_PRIORITIES:
        return llm_priority
    if to_float(item.get("rate")) <= 0:
        return "zero_rate_fill"
    if re.search(
        r"city|location|regional|market rate|local market|site location",
        str(reason or "").lower(),
    ):
        return "location_pricing"
    return "target_alignment"


def _get_max_reduction_pct(item: dict[str, Any]) -> float:
    item_name = str(item.get("item") or "")
    if _is_quality_critical(item_name):
        return 0.04
    category = str(item.get("category") or "material").lower()
    if "labor" in category or "labour" in category:
        return 0.06
    if "mach" in category:
        return 0.08
    if "other" in category:
        return 0.05
    return 0.1


def _get_grand_impact_multiplier(
    item: dict[str, Any], margin_config: dict[str, float]
) -> float:
    category = str(item.get("category") or "material").lower()
    margin_factor = 1.0 + margin_config["overallMargin"] / 100.0
    if "labor" in category or "labour" in category:
        return (1.0 + margin_config["laborUplift"] / 100.0) * margin_factor
    if "mach" in category:
        return (1.0 + margin_config["machineryUplift"] / 100.0) * margin_factor
    return margin_factor


async def _generate_llm_suggestions(
    target_total: float,
    current_total: float,
    candidate_items: list[dict[str, Any]],
    selected_guardrails: list[str],
    project_context: dict[str, Any] | None = None,
    *,
    zero_rate_only: bool = False,
) -> dict[str, Any]:
    api_key = llm_service.get_configured_llm_api_key()
    primary_model = llm_service.get_configured_llm_model()
    if not api_key or not candidate_items:
        return {
            "suggestions": [],
            "attempted": False,
            "configured": bool(api_key),
            "model": primary_model,
            "failureReason": "missing_api_key" if not api_key else "no_actionable_items",
        }

    ctx = project_context or {}
    city = str(ctx.get("city") or "").strip() or infer_city(ctx.get("siteAddress"))
    prompt_payload = {
        "targetTotal": target_total,
        "currentTotal": current_total,
        "projectLocation": {
            "city": city,
            "siteAddress": str(ctx.get("siteAddress") or "").strip(),
        },
        "selectedGuardrails": selected_guardrails,
        "priorityOrder": [
            "1) Fill rates for all BOQ items currently at 0 price",
            "2) Suggest city/location-correct pricing for BOQ items",
            "3) Suggest revisions to align final estimate with target total",
            "4) Respect all selected builder guardrails strictly",
        ],
        "zeroRateOnlyMode": bool(zero_rate_only),
        "requiredZeroRateItemIds": (
            [item["id"] for item in candidate_items if to_float(item.get("rate")) <= 0]
            if zero_rate_only
            else []
        ),
        "objective": (
            "Reduce overall estimate toward target by suggesting revised unit rates for "
            "specific BOQ items using equivalent alternatives."
        ),
        "pricingGuidelines": [
            "If current item is a premium brand/spec, suggest equivalent mainstream alternative when quality remains compliant.",
            "Example style: Tata Steel @80/kg -> JSW Steel @75/kg when grade/spec remains equivalent.",
            "Do not suggest any rate increase.",
            "Keep suggestions practical and procurement-friendly.",
        ],
        "outputRules": [
            "Return strict JSON only with shape: { suggestions: [...] }.",
            "Return suggestions only for provided boqItemId values.",
            "For items with currentRate > 0, suggestedRate must be > 0 and <= currentRate unless city-specific correction is clearly justified.",
            "For items with currentRate = 0, suggestedRate must be > 0 and realistic for the provided city/site context.",
            "If zeroRateOnlyMode is true, return one suggestion for every requiredZeroRateItemIds entry.",
            "Confidence must be between 0 and 1.",
            "Include short qualityValidation proving no quality compromise.",
            "Provide 1-3 alternatives as plain text.",
            "Set priority as one of: zero_rate_fill, location_pricing, target_alignment.",
        ],
        "items": [
            {
                "boqItemId": item["id"],
                "item": item.get("item"),
                "qty": item.get("qty"),
                "uom": item.get("uom"),
                "category": item.get("category") or "material",
                "currentRate": item.get("rate"),
                "currentTotal": item.get("total"),
            }
            for item in candidate_items
        ],
    }

    res = await llm_service.call_gemini_json(
        system_prompt=(
            "You are a construction cost optimization assistant. Suggest lower-cost but compliant "
            "alternatives. Never compromise safety, quality, statutory code compliance, or architect-mandated specs."
        ),
        payload=prompt_payload,
        temperature=0.15,
        model_candidates=_OPTIMIZER_MODELS,
    )

    data = res.get("data")
    if not res.get("attempted") or not isinstance(data, dict):
        return {
            "suggestions": [],
            "attempted": bool(res.get("attempted")),
            "configured": bool(res.get("configured")),
            "model": res.get("model") or primary_model,
            "failureReason": res.get("failureReason") or "request_exception",
        }

    raw_suggestions = data.get("suggestions") if isinstance(data.get("suggestions"), list) else []
    normalized: list[dict[str, Any]] = []
    for raw in raw_suggestions:
        if not isinstance(raw, dict):
            continue
        boq_item_id = to_float(raw.get("boqItemId"), float("nan"))
        suggested_rate = to_float(raw.get("suggestedRate"), float("nan"))
        confidence = to_float(raw.get("confidence"), float("nan"))
        s_type = str(raw.get("type") or "spec_variant")
        if (
            boq_item_id != boq_item_id
            or suggested_rate != suggested_rate
            or suggested_rate <= 0
            or confidence != confidence
            or confidence < 0
            or confidence > 1
            or s_type not in _VALID_SUGGESTION_TYPES
        ):
            continue
        alts = raw.get("alternatives")
        normalized.append(
            {
                "boqItemId": int(boq_item_id),
                "type": s_type,
                "priority": str(raw.get("priority") or ""),
                "suggestedRate": suggested_rate,
                "reason": str(
                    raw.get("reason") or "Suggested equivalent option to reduce cost"
                ),
                "confidence": confidence,
                "qualityValidation": str(
                    raw.get("qualityValidation")
                    or "Validated as quality-compliant alternative"
                ),
                "alternatives": (
                    [str(x) for x in alts][:3] if isinstance(alts, list) else []
                ),
            }
        )

    return {
        "suggestions": normalized,
        "attempted": True,
        "configured": True,
        "model": res.get("model") or primary_model,
        "failureReason": None if normalized else "empty_or_invalid_llm_output",
    }


async def _generate_expense_recommendations(
    priced_items: list[dict[str, Any]],
    project_context: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    totals = categorize_cost_totals(priced_items)
    material_total = totals["materialTotal"]
    fallback_labor = max(round(material_total * 0.15, 2), 0.0)
    fallback_machinery = max(round(material_total * 0.05, 2), 0.0)
    fallback = [
        {
            "head": "labor",
            "suggestedAmount": fallback_labor,
            "reason": "Suggested labour provision based on BOQ material and activity mix",
            "confidence": 0.72,
            "source": "heuristic",
        },
        {
            "head": "machinery",
            "suggestedAmount": fallback_machinery,
            "reason": "Suggested machinery/tooling provision based on BOQ execution scope",
            "confidence": 0.68,
            "source": "heuristic",
        },
    ]

    if not llm_service.get_configured_llm_api_key():
        return fallback

    ctx = project_context or {}
    payload = {
        "task": "Suggest labour and machinery expense provisions for BOQ estimate",
        "outputRules": [
            "Return strict JSON: { recommendations: [{ head: 'labor'|'machinery', suggestedAmount: number, reason: string, confidence: number }] }",
            "Provide exactly 2 entries: one for labor, one for machinery",
            "suggestedAmount must be positive",
            "confidence between 0 and 1",
        ],
        "projectContext": {
            "city": str(ctx.get("city") or "").strip() or infer_city(ctx.get("siteAddress")),
            "siteAddress": str(ctx.get("siteAddress") or "").strip(),
        },
        "boqSummary": {
            "itemCount": len(priced_items),
            "totals": totals,
            "sampleItems": [
                {
                    "item": i.get("item"),
                    "qty": i.get("qty"),
                    "uom": i.get("uom"),
                    "category": i.get("category") or "material",
                    "total": i.get("total"),
                }
                for i in priced_items[:50]
            ],
        },
    }

    res = await llm_service.call_gemini_json(
        system_prompt="You are a construction costing assistant.",
        payload=payload,
        temperature=0.2,
        model_candidates=_EXPENSE_MODELS,
    )
    data = res.get("data")
    if not isinstance(data, dict) or not isinstance(data.get("recommendations"), list):
        return fallback

    by_head: dict[str, dict[str, Any]] = {}
    for row in data["recommendations"]:
        if not isinstance(row, dict):
            continue
        head = str(row.get("head") or "").lower()
        amt = to_float(row.get("suggestedAmount"), float("nan"))
        conf = to_float(row.get("confidence"), float("nan"))
        if head not in {"labor", "machinery"} or amt != amt or amt <= 0 or conf != conf or not (0 <= conf <= 1):
            continue
        by_head[head] = {
            "head": head,
            "suggestedAmount": amt,
            "reason": str(row.get("reason") or "").strip() or "Recommended from BOQ scope",
            "confidence": conf,
            "source": "llm",
        }

    return [by_head.get("labor") or fallback[0], by_head.get("machinery") or fallback[1]]


async def suggest_target_optimizations(
    project_id: str,
    user_id: str,
    target_total: float,
    priced_items: list[dict[str, Any]],
    margin_config_input: dict[str, Any] | None = None,
    hard_fail_input: bool | None = None,
    selected_guardrails: list[str] | None = None,
    project_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute target-cost optimization suggestions using Gemini with heuristic fallback."""
    await assert_builder_project_access(user_id, project_id)

    margin_config = normalize_margin_config(margin_config_input)
    env_hard_fail = str(os.environ.get("LLM_HARD_FAIL") or "").lower() == "true"
    hard_fail = hard_fail_input if isinstance(hard_fail_input, bool) else env_hard_fail

    if not target_total or target_total <= 0:
        raise PlatformError(400, "Target total must be a positive number", code="INVALID_OPTIMIZER_INPUT")

    current_total = calculate_grand_total(priced_items, margin_config)
    gap_to_close = current_total - target_total
    valid_items = [item for item in priced_items if to_float(item.get("qty")) > 0]

    blocked_suggestions: list[dict[str, Any]] = []
    actionable_items: list[dict[str, Any]] = []
    for item in valid_items:
        item_name = str(item.get("item") or "")
        if _is_architect_locked_by_text(item_name):
            rate = to_float(item.get("rate"))
            blocked_suggestions.append(
                {
                    "suggestionId": f"opt-{item['id']}-blocked",
                    "boqItemId": item["id"],
                    "itemDescription": item_name,
                    "priority": "target_alignment",
                    "type": _infer_suggestion_type(item_name),
                    "reason": "No pricing tweak proposed due to architect non-negotiable requirement",
                    "oldRate": rate,
                    "newRate": rate,
                    "rateDelta": 0.0,
                    "totalDelta": 0.0,
                    "confidence": 0.96,
                    "blocked": True,
                    "blockReason": "Architect explicit requirement detected",
                    "qualityValidation": "Retained current specification to avoid quality/safety compromise",
                    "source": "heuristic",
                }
            )
        else:
            actionable_items.append(item)

    llm_candidates = sorted(
        actionable_items,
        key=lambda item: (
            0 if to_float(item.get("rate")) <= 0 else 1,
            -to_float(item.get("total")),
        ),
    )[:20]

    guardrails = selected_guardrails or []
    llm_result = await _generate_llm_suggestions(
        target_total, current_total, llm_candidates, guardrails, project_context
    )
    llm_suggestions = list(llm_result["suggestions"])

    zero_rate_items = [i for i in actionable_items if to_float(i.get("rate")) <= 0]

    def _missing_zero_items() -> list[dict[str, Any]]:
        covered = {
            s["boqItemId"]
            for s in llm_suggestions
            if to_float(s.get("suggestedRate")) > 0
        }
        return [i for i in zero_rate_items if i["id"] not in covered]

    missing_zero = _missing_zero_items()
    if missing_zero:
        retry = await _generate_llm_suggestions(
            target_total,
            current_total,
            missing_zero,
            guardrails,
            project_context,
            zero_rate_only=True,
        )
        if retry["suggestions"]:
            llm_suggestions.extend(retry["suggestions"])
        missing_zero = _missing_zero_items()

    if hard_fail and actionable_items:
        if not llm_result["configured"]:
            raise PlatformError(
                422,
                "Hard fail enabled: GEMINI_API_KEY / GOOGLE_AI_API_KEY is missing; cannot run LLM optimization",
                code="LLM_OPTIMIZATION_UNAVAILABLE",
            )
        if not llm_result["attempted"]:
            raise PlatformError(
                422,
                "Hard fail enabled: LLM optimization was not attempted",
                code="LLM_OPTIMIZATION_UNAVAILABLE",
            )
        if not llm_suggestions:
            raise PlatformError(
                422,
                f"Hard fail enabled: LLM returned no valid optimization suggestions ({llm_result.get('failureReason') or 'unknown_error'})",
                code="LLM_OPTIMIZATION_UNAVAILABLE",
            )
        if missing_zero:
            missing_ids = ",".join(str(i["id"]) for i in missing_zero)
            raise PlatformError(
                422,
                f"Hard fail enabled: LLM did not return prescribed rates for zero-priced BOQ items ({missing_ids})",
                code="LLM_OPTIMIZATION_UNAVAILABLE",
            )

    llm_by_item: dict[int, list[dict[str, Any]]] = {}
    for suggestion in llm_suggestions:
        llm_by_item.setdefault(suggestion["boqItemId"], []).append(suggestion)

    actionable_suggestions: list[dict[str, Any]] = []
    for item in actionable_items:
        item_name = str(item.get("item") or "")
        llm_options = llm_by_item.get(item["id"]) or []
        if llm_options:
            for idx, opt in enumerate(llm_options[:2]):
                curr_rate = to_float(item.get("rate"))
                max_red = _get_max_reduction_pct(item)
                sug_rate = to_float(opt.get("suggestedRate"), curr_rate)
                if curr_rate > 0:
                    new_rate = round(min(curr_rate, max(curr_rate * (1.0 - max_red), sug_rate)), 2)
                else:
                    new_rate = round(max(0.0, sug_rate), 2)
                rate_delta = round(new_rate - curr_rate, 2)
                base_delta = rate_delta * to_float(item.get("qty"))
                total_delta = round(
                    base_delta * _get_grand_impact_multiplier(item, margin_config), 2
                )
                conf = to_float(opt.get("confidence"), float("nan"))
                norm_conf = (
                    max(0.5, min(0.95, conf)) if conf == conf else 0.74
                )
                actionable_suggestions.append(
                    {
                        "suggestionId": f"opt-{item['id']}-llm-{idx + 1}",
                        "boqItemId": item["id"],
                        "itemDescription": item_name,
                        "priority": _infer_suggestion_priority(
                            item, opt.get("reason", ""), opt.get("priority")
                        ),
                        "type": opt["type"],
                        "reason": opt["reason"],
                        "oldRate": curr_rate,
                        "newRate": new_rate,
                        "rateDelta": rate_delta,
                        "totalDelta": total_delta,
                        "confidence": norm_conf,
                        "blocked": False,
                        "qualityValidation": opt.get("qualityValidation"),
                        "alternatives": opt.get("alternatives") or [],
                        "source": "llm",
                    }
                )
            continue

        if hard_fail:
            raise PlatformError(
                422,
                f"Hard fail enabled: missing LLM suggestion for BOQ item {item['id']}",
                code="LLM_OPTIMIZATION_UNAVAILABLE",
            )

        if to_float(item.get("rate")) <= 0:
            actionable_suggestions.append(
                {
                    "suggestionId": f"opt-{item['id']}-missing-rate",
                    "boqItemId": item["id"],
                    "itemDescription": item_name,
                    "priority": "zero_rate_fill",
                    "type": _infer_suggestion_type(item_name),
                    "reason": "No LLM rate available for this zero-priced BOQ item. Please provide local market/base rate manually.",
                    "oldRate": 0.0,
                    "newRate": 0.0,
                    "rateDelta": 0.0,
                    "totalDelta": 0.0,
                    "confidence": 0.6,
                    "blocked": True,
                    "blockReason": "LLM did not return a valid rate for this item",
                    "qualityValidation": "Manual validation required before submission",
                    "alternatives": [],
                    "source": "heuristic",
                }
            )
            continue

        max_red = _get_max_reduction_pct(item)
        curr_rate = to_float(item.get("rate"))
        new_rate = round(curr_rate * (1.0 - max_red), 2)
        rate_delta = round(new_rate - curr_rate, 2)
        base_delta = rate_delta * to_float(item.get("qty"))
        total_delta = round(
            base_delta * _get_grand_impact_multiplier(item, margin_config), 2
        )
        actionable_suggestions.append(
            {
                "suggestionId": f"opt-{item['id']}-heuristic",
                "boqItemId": item["id"],
                "itemDescription": item_name,
                "priority": _infer_suggestion_priority(
                    item, "location and target alignment heuristic"
                ),
                "type": _infer_suggestion_type(item_name),
                "reason": "Consider equivalent compliant alternative to reduce cost without changing mandatory quality requirements",
                "oldRate": curr_rate,
                "newRate": new_rate,
                "rateDelta": rate_delta,
                "totalDelta": total_delta,
                "confidence": 0.72,
                "blocked": False,
                "qualityValidation": "Rule-based check passed; verify brand/spec compliance before acceptance",
                "alternatives": [],
                "source": "heuristic",
            }
        )

    actionable_savings = sorted(
        [
            s
            for s in actionable_suggestions
            if not s["blocked"] and s["totalDelta"] < 0 and s["oldRate"] > 0
        ],
        key=lambda s: s["totalDelta"],
    )
    zero_fill = sorted(
        [
            s
            for s in actionable_suggestions
            if not s["blocked"] and s["oldRate"] <= 0 and s["newRate"] > 0
        ],
        key=lambda s: s["confidence"],
        reverse=True,
    )

    selected: list[dict[str, Any]] = []
    zero_seen: set[int] = set()
    for s in zero_fill:
        if s["boqItemId"] not in zero_seen:
            selected.append(s)
            zero_seen.add(s["boqItemId"])

    accumulated_savings = 0.0
    needed_savings = max(gap_to_close, 0.0)
    for s in actionable_savings:
        selected.append(s)
        accumulated_savings += abs(s["totalDelta"])
        if needed_savings > 0 and accumulated_savings >= needed_savings:
            break

    min_zero_needed = sum(1 for s in selected if s["priority"] == "zero_rate_fill")
    max_suggestions = max(12, min_zero_needed)
    remaining = max(0, max_suggestions - len(selected))
    final_suggestions = (selected + blocked_suggestions[:remaining])[:max_suggestions]

    llm_used = any(s.get("source") == "llm" for s in final_suggestions)
    expense_recs = await _generate_expense_recommendations(priced_items, project_context)

    return {
        "currentTotal": current_total,
        "targetTotal": target_total,
        "gapToClose": gap_to_close,
        "potentialSavings": sum(abs(s["totalDelta"]) for s in actionable_savings),
        "suggestionEngine": "llm" if llm_used else "heuristic",
        "llmUsed": llm_used,
        "llmAttempted": llm_result["attempted"],
        "llmConfigured": llm_result["configured"],
        "llmCandidateCount": len(llm_candidates),
        "llmSuggestionCount": len(llm_suggestions),
        "llmFailureReason": llm_result.get("failureReason") or None,
        "llmModel": llm_result["model"],
        "hardFail": hard_fail,
        "marginConfig": margin_config,
        "suggestions": final_suggestions,
        "expenseRecommendations": expense_recs,
    }
