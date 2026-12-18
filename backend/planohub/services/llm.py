"""Shared Gemini REST client, model-fallback runner, and JSON payload helper."""
from __future__ import annotations

import json
import os
import re
from typing import Any, Sequence
from urllib.parse import quote

import httpx

DEFAULT_MODEL_CANDIDATES: tuple[str, ...] = (
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-1.5-flash",
    "gemini-1.5-flash-8b",
)


def get_configured_llm_model() -> str:
    raw = str(os.environ.get("LLM_MODEL") or "").strip()
    if not raw or re.match(r"^gpt-|^o\d", raw, re.I):
        return "gemini-3.1-pro-preview"
    normalized = re.sub(r"\s+", "-", raw.lower())
    if normalized in {"gemini-3.1-pro", "gemini-3-pro"}:
        return "gemini-3.1-pro-preview"
    return normalized


def get_configured_llm_api_key() -> str:
    raw = (
        os.environ.get("GEMINI_API_KEY")
        or os.environ.get("GOOGLE_AI_API_KEY")
        or os.environ.get("LLM_API_KEY")
        or ""
    )
    return str(raw).strip().strip("'\"")


def extract_json_payload(raw: str) -> Any:
    text = str(raw or "").strip()
    if not text:
        return None
    fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.I)
    candidate = fenced.group(1).strip() if fenced else text
    try:
        return json.loads(candidate)
    except Exception:
        pass
    first = candidate.find("{")
    last = candidate.rfind("}")
    if first >= 0 and last > first:
        try:
            return json.loads(candidate[first : last + 1])
        except Exception:
            pass
    return None


def _build_candidate_models(
    primary: str, extra_candidates: Sequence[str] | None = None
) -> list[str]:
    ordered = [primary, *(extra_candidates or DEFAULT_MODEL_CANDIDATES)]
    seen: set[str] = set()
    result: list[str] = []
    for m in ordered:
        if m and m not in seen:
            seen.add(m)
            result.append(m)
    return result


def _classify_http_error(status_code: int, body_text: str) -> str:
    lower = (body_text or "").lower()
    if status_code in (401, 403) or "api key" in lower:
        return "auth_error"
    if status_code == 404 or "model" in lower:
        return "model_error"
    if status_code == 429 or "quota" in lower or "rate" in lower:
        return "rate_limit"
    if status_code == 400:
        return "bad_request"
    return "request_exception"


async def call_gemini_text(
    *,
    system_prompt: str,
    payload: Any,
    temperature: float = 0.1,
    timeout: float = 30.0,
    max_output_tokens: int | None = None,
    response_mime_type: str | None = None,
    model_candidates: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Call Gemini generateContent across candidate models and return raw text + metadata."""
    api_key = get_configured_llm_api_key()
    primary = get_configured_llm_model()
    if not api_key:
        return {
            "configured": False,
            "attempted": False,
            "text": None,
            "model": primary,
            "failureReason": "missing_api_key",
        }

    candidates = _build_candidate_models(primary, model_candidates)
    gen_config: dict[str, Any] = {"temperature": temperature}
    if response_mime_type:
        gen_config["responseMimeType"] = response_mime_type
    if max_output_tokens is not None:
        gen_config["maxOutputTokens"] = max_output_tokens

    body = {
        "generationConfig": gen_config,
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": system_prompt},
                    {"text": payload if isinstance(payload, str) else json.dumps(payload)},
                ],
            }
        ],
    }

    last_failure_reason: str | None = None
    selected_model = primary
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            for model in candidates:
                endpoint = (
                    f"https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{quote(model, safe='')}:generateContent?key={quote(api_key, safe='')}"
                )
                resp = await client.post(endpoint, json=body)
                if resp.status_code >= 400:
                    reason = _classify_http_error(resp.status_code, resp.text)
                    last_failure_reason = reason
                    if reason == "model_error":
                        continue
                    return {
                        "configured": True,
                        "attempted": True,
                        "text": None,
                        "model": model,
                        "failureReason": reason,
                    }

                selected_model = model
                raw_json = resp.json()
                parts = (
                    (raw_json.get("candidates") or [{}])[0]
                    .get("content", {})
                    .get("parts", [])
                )
                content = "\n".join(str(p.get("text") or "") for p in parts).strip()
                if not content:
                    return {
                        "configured": True,
                        "attempted": True,
                        "text": None,
                        "model": selected_model,
                        "failureReason": "empty_completion_content",
                    }
                return {
                    "configured": True,
                    "attempted": True,
                    "text": content,
                    "model": selected_model,
                    "failureReason": None,
                }
    except Exception:
        return {
            "configured": True,
            "attempted": True,
            "text": None,
            "model": primary,
            "failureReason": "request_exception",
        }

    return {
        "configured": True,
        "attempted": True,
        "text": None,
        "model": primary,
        "failureReason": last_failure_reason or "request_exception",
    }


async def call_gemini_json(
    *,
    system_prompt: str,
    payload: Any,
    temperature: float = 0.1,
    timeout: float = 30.0,
    model_candidates: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Call Gemini generateContent expecting a JSON response payload."""
    res = await call_gemini_text(
        system_prompt=system_prompt,
        payload=payload,
        temperature=temperature,
        timeout=timeout,
        response_mime_type="application/json",
        model_candidates=model_candidates,
    )
    if not res["text"]:
        return {
            "configured": res["configured"],
            "attempted": res["attempted"],
            "data": None,
            "model": res["model"],
            "failureReason": res["failureReason"],
        }

    parsed = extract_json_payload(res["text"])
    if parsed is None:
        return {
            "configured": True,
            "attempted": True,
            "data": None,
            "model": res["model"],
            "failureReason": "empty_or_invalid_llm_output",
        }
    return {
        "configured": True,
        "attempted": True,
        "data": parsed,
        "model": res["model"],
        "failureReason": None,
    }
