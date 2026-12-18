"""Brevo HTTP v3 API and SMTP fallback email delivery service."""
from __future__ import annotations

import os
import re
from email.message import EmailMessage
from typing import Any

import aiosmtplib
import httpx

from planohub.core.config import parse_bool


def _get_brevo_api_key() -> str:
    return (
        os.environ.get("BREVO_API_KEY") or os.environ.get("BREVO_API_V3_KEY") or ""
    ).strip()


def _get_brevo_api_url() -> str:
    return (
        os.environ.get("BREVO_API_URL") or "https://api.brevo.com/v3/smtp/email"
    ).strip()


def _parse_from_address(value: str | None) -> tuple[str, str | None]:
    raw = str(value or "").strip()
    if not raw:
        return "", None
    match = re.match(r"^(.*)<([^>]+)>$", raw)
    if match:
        name = match.group(1).strip().strip('"')
        email = match.group(2).strip()
        return email, (name or None)
    return raw, None


def _is_likely_smtp_connectivity_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    keywords = ("timeout", "timed out", "connection", "enotfound", "esocket", "econn", "refused", "unreachable")
    return any(k in msg for k in keywords)


def get_email_delivery_health() -> dict[str, Any]:
    host = (
        os.environ.get("SMTP_HOST")
        or os.environ.get("BREVO_SMTP_HOST")
        or "smtp-relay.brevo.com"
    ).strip()
    port = int(os.environ.get("SMTP_PORT") or os.environ.get("BREVO_SMTP_PORT") or "587")
    user = (
        os.environ.get("SMTP_USER") or os.environ.get("BREVO_SMTP_LOGIN") or ""
    ).strip()
    pass_val = (
        os.environ.get("SMTP_PASS") or os.environ.get("BREVO_SMTP_KEY") or ""
    ).strip()
    secure = parse_bool(os.environ.get("SMTP_SECURE"), port == 465)
    from_addr = (
        os.environ.get("SMTP_FROM")
        or os.environ.get("BREVO_SMTP_FROM")
        or os.environ.get("SMTP_USER")
        or os.environ.get("BREVO_SMTP_LOGIN")
        or ""
    ).strip()

    brevo_api_url = _get_brevo_api_url()
    has_brevo_api_key = bool(_get_brevo_api_key())
    has_smtp_user = bool(user)
    has_smtp_pass = bool(pass_val)
    smtp_configured = bool(host and has_smtp_user and has_smtp_pass)

    strategy = (
        "brevo_api"
        if has_brevo_api_key
        else ("smtp" if smtp_configured else "unconfigured")
    )

    return {
        "smtp": {
            "configured": smtp_configured,
            "host": host,
            "port": port,
            "secure": secure,
            "hasUser": has_smtp_user,
            "hasPass": has_smtp_pass,
            "from": from_addr,
        },
        "brevoApi": {
            "configured": has_brevo_api_key,
            "url": brevo_api_url,
        },
        "strategy": strategy,
    }


async def _send_via_brevo_api(
    *,
    to: str,
    subject: str,
    html: str,
    text: str,
    from_email: str,
    from_name: str | None = None,
) -> tuple[bool, str | None]:
    api_key = _get_brevo_api_key()
    if not api_key:
        return False, "Missing BREVO_API_KEY"

    timeout_sec = float(os.environ.get("BREVO_API_TIMEOUT_MS") or "8000") / 1000.0
    body = {
        "sender": {
            "email": from_email,
            "name": from_name or os.environ.get("APP_NAME") or "Construction App",
        },
        "to": [{"email": to}],
        "subject": subject,
        "htmlContent": html,
        "textContent": text,
    }

    try:
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            response = await client.post(
                _get_brevo_api_url(),
                headers={"Content-Type": "application/json", "api-key": api_key},
                json=body,
            )
        if response.status_code >= 400:
            err_text = response.text.strip()
            detail = f"Brevo API status={response.status_code}" + (
                f" {err_text}" if err_text else ""
            )
            print(f"[email] Brevo API send failed for {to}: {detail}")
            return False, detail
        return True, None
    except httpx.TimeoutException:
        detail = "Brevo API request timeout"
        print(f"[email] Brevo API request failed for {to}: {detail}")
        return False, detail
    except Exception as exc:
        detail = f"Brevo API request error: {exc}"
        print(f"[email] Brevo API request failed for {to}: {detail}")
        return False, detail


async def _send_via_smtp(
    *,
    from_header: str,
    to: str,
    subject: str,
    text: str,
    html: str,
) -> None:
    health = get_email_delivery_health()["smtp"]
    if not health["configured"]:
        raise RuntimeError("SMTP is not configured")

    msg = EmailMessage()
    msg["From"] = from_header
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")

    user = (
        os.environ.get("SMTP_USER") or os.environ.get("BREVO_SMTP_LOGIN") or ""
    ).strip()
    password = (
        os.environ.get("SMTP_PASS") or os.environ.get("BREVO_SMTP_KEY") or ""
    ).strip()
    timeout_sec = float(os.environ.get("SMTP_CONNECTION_TIMEOUT_MS") or "10000") / 1000.0

    await aiosmtplib.send(
        msg,
        hostname=health["host"],
        port=health["port"],
        username=user,
        password=password,
        use_tls=health["secure"],
        start_tls=not health["secure"],
        timeout=timeout_sec,
    )


def _resolve_sender() -> tuple[str, str, str | None]:
    from_raw = (
        os.environ.get("SMTP_FROM")
        or os.environ.get("BREVO_SMTP_FROM")
        or os.environ.get("SMTP_USER")
        or os.environ.get("BREVO_SMTP_LOGIN")
        or "no-reply@example.com"
    )
    from_email, from_name = _parse_from_address(from_raw)
    header = from_raw if from_email else "no-reply@example.com"
    return header, (from_email or "no-reply@example.com"), from_name


async def send_invite_email(
    *,
    to: str,
    invite_link: str,
    invitee_role: str,
    invited_by_email: str | None = None,
) -> bool:
    app_name = os.environ.get("APP_NAME") or "Construction App"
    from_header, from_email, from_name = _resolve_sender()
    role_label = "Builder" if invitee_role == "builder" else "Architect Team"
    invited_by = f" from {invited_by_email}" if invited_by_email else ""

    subject = f"{app_name}: {role_label} invite"
    text = "\n".join(
        [
            f"You have been invited as {role_label}{invited_by}.",
            "",
            "Use the link below to sign up and accept your invite:",
            invite_link,
            "",
            "This invite expires in 7 days.",
        ]
    )
    html = f"""
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #0f172a;">
      <h2 style="margin: 0 0 12px;">{app_name} Invite</h2>
      <p>You have been invited as <strong>{role_label}</strong>{invited_by}.</p>
      <p>Click the button below to sign up and accept your invite:</p>
      <p style="margin: 20px 0;">
        <a href="{invite_link}" style="background:#0f766e;color:#fff;padding:10px 14px;border-radius:6px;text-decoration:none;display:inline-block;">Accept Invite</a>
      </p>
      <p>If the button doesn't work, use this link:</p>
      <p><a href="{invite_link}">{invite_link}</a></p>
      <p style="color:#64748b;">This invite expires in 7 days.</p>
    </div>
    """

    if _get_brevo_api_key():
        ok, err = await _send_via_brevo_api(
            to=to,
            subject=subject,
            text=text,
            html=html,
            from_email=from_email,
            from_name=from_name or app_name,
        )
        if not ok:
            print(f"[email] Invite Brevo API send failed for {to}: {err}")
        return ok

    health = get_email_delivery_health()
    if not health["smtp"]["configured"]:
        ok, _ = await _send_via_brevo_api(
            to=to,
            subject=subject,
            text=text,
            html=html,
            from_email=from_email,
            from_name=from_name or app_name,
        )
        return ok

    try:
        await _send_via_smtp(
            from_header=from_header, to=to, subject=subject, text=text, html=html
        )
        return True
    except Exception as exc:
        print(f"[email] sendMail failed for {to}: {exc}")
        if _is_likely_smtp_connectivity_error(exc):
            ok, _ = await _send_via_brevo_api(
                to=to,
                subject=subject,
                text=text,
                html=html,
                from_email=from_email,
                from_name=from_name or app_name,
            )
            return ok
        return False


async def send_otp_email(*, to: str, otp: str, purpose: str | None = None) -> None:
    app_name = os.environ.get("APP_NAME") or "Construction App"
    from_header, from_email, from_name = _resolve_sender()

    subject = f"{app_name}: Your verification code"
    text = "\n".join(
        [
            f"Your {app_name} verification code is: {otp}",
            "",
            "This code expires in 10 minutes. Do not share it with anyone.",
        ]
    )
    html = f"""
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #0f172a;">
      <h2 style="margin: 0 0 12px;">{app_name} — Email Verification</h2>
      <p>Use the code below to complete your registration:</p>
      <p style="font-size: 36px; font-weight: bold; letter-spacing: 8px; color: #0f766e; margin: 20px 0;">
        {otp}
      </p>
      <p style="color:#64748b;">This code expires in <strong>10 minutes</strong>. Do not share it with anyone.</p>
    </div>
    """

    if _get_brevo_api_key():
        ok, err = await _send_via_brevo_api(
            to=to,
            subject=subject,
            text=text,
            html=html,
            from_email=from_email,
            from_name=from_name or app_name,
        )
        if ok:
            return
        raise RuntimeError(f"Email delivery failed: {err or 'Brevo API request failed'}")

    health = get_email_delivery_health()
    if not health["smtp"]["configured"]:
        ok, err = await _send_via_brevo_api(
            to=to,
            subject=subject,
            text=text,
            html=html,
            from_email=from_email,
            from_name=from_name or app_name,
        )
        if ok:
            return
        raise RuntimeError(
            f"Email service is not configured. {err or 'Please contact support or try again later.'}"
        )

    try:
        await _send_via_smtp(
            from_header=from_header, to=to, subject=subject, text=text, html=html
        )
    except Exception as exc:
        if _is_likely_smtp_connectivity_error(exc):
            ok, err = await _send_via_brevo_api(
                to=to,
                subject=subject,
                text=text,
                html=html,
                from_email=from_email,
                from_name=from_name or app_name,
            )
            if ok:
                return
            raise RuntimeError(f"Email delivery failed: {exc}; {err}") from exc
        raise RuntimeError(f"Email delivery failed: {exc}") from exc
