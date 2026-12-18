"""SMS webhook delivery service."""
from __future__ import annotations

import os
from typing import Any

import httpx


async def send_sms_notification(
    *,
    to: str | None,
    message: str,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    provider = (os.environ.get("SMS_PROVIDER") or "webhook").strip().lower()
    recipient = str(to or "").strip()

    if not recipient:
        return {"sent": False, "provider": provider, "reason": "missing_recipient_phone"}

    webhook_url = (os.environ.get("SMS_WEBHOOK_URL") or "").strip()
    if not webhook_url:
        return {"sent": False, "provider": provider, "reason": "sms_webhook_not_configured"}

    token = (os.environ.get("SMS_WEBHOOK_TOKEN") or "").strip()
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                webhook_url,
                headers=headers,
                json={
                    "to": recipient,
                    "message": message,
                    "metadata": metadata or {},
                },
            )
        if resp.status_code >= 400:
            return {
                "sent": False,
                "provider": provider,
                "reason": f"sms_provider_error_{resp.status_code}",
            }
        return {"sent": True, "provider": provider}
    except Exception:
        return {"sent": False, "provider": provider, "reason": "sms_provider_network_error"}
