"""Brevo HTTP v3 API and SMTP fallback email delivery service."""
from __future__ import annotations

import asyncio
import html as html_lib
import os
import re
import smtplib
import ssl
from email.message import EmailMessage
from typing import Any

import httpx

from planohub.core.config import parse_bool

DEFAULT_APP_NAME = "Planohub.in"
PLANOHUB_URL = "https://www.planohub.in"
BUILDOHUB_URL = "https://Buildohub.in"


def _resolve_app_name() -> str:
    """Return configured brand name, upgrading legacy 'Construction App' to Planohub.in."""
    raw = (os.environ.get("APP_NAME") or "").strip()
    if not raw or raw.lower() == "construction app":
        return DEFAULT_APP_NAME
    return raw


def _esc(value: str, *, quote: bool = False) -> str:
    return html_lib.escape(str(value or ""), quote=quote)


def _render_wordmark_html(app_name: str) -> str:
    if app_name.lower() in ("planohub.in", "planohub"):
        return (
            '<span style="font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;">'
            'Plan<span style="color:#f97316;">O</span>Hub'
            '<span style="font-size:12px;font-weight:600;color:#A8AE8A;margin-left:1px;">.in</span>'
            "</span>"
        )
    return (
        f'<span style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;">'
        f"{_esc(app_name)}</span>"
    )


def _render_email_shell(
    *,
    app_name: str,
    badge: str,
    title: str,
    body_html: str,
) -> str:
    """Responsive, table-based professional HTML email shell aligned to Planohub.in branding."""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{_esc(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f1f5f9;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;box-shadow:0 4px 16px rgba(15,23,42,0.06);">
          <!-- Header -->
          <tr>
            <td style="background-color:#1e293b;padding:20px 28px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td align="left" style="vertical-align:middle;">
                    <a href="{PLANOHUB_URL}" style="text-decoration:none;display:inline-block;">
                      {_render_wordmark_html(app_name)}
                    </a>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;background-color:rgba(249,115,22,0.18);border:1px solid rgba(249,115,22,0.45);color:#fdba74;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;padding:5px 10px;border-radius:999px;">
                      {_esc(badge)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Orange Accent Rule -->
          <tr>
            <td style="height:3px;background-color:#f97316;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <!-- Main Content -->
          <tr>
            <td style="padding:30px 28px 20px;">
              <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;font-weight:800;color:#1e293b;">
                {_esc(title)}
              </h1>
              {body_html}
            </td>
          </tr>
          <!-- Buildohub.in Materials Callout -->
          <tr>
            <td style="padding:0 28px 26px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#fff7ed;border:1px solid #fed7aa;border-left:4px solid #f97316;border-radius:8px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:12px;font-weight:800;color:#9a3412;margin-bottom:4px;">
                      All Your Building Material Needs
                    </div>
                    <div style="font-size:13px;line-height:1.5;color:#475569;">
                      Looking to source cement, TMT steel, bricks, tiles, paints, plumbing, or electrical supplies? Visit
                      <a href="{BUILDOHUB_URL}" style="color:#ea580c;font-weight:700;text-decoration:underline;">{BUILDOHUB_URL}</a>
                      for reliable pricing and procurement for your projects.
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 28px;text-align:center;">
              <div style="font-size:12px;font-weight:700;color:#1e293b;margin-bottom:6px;">
                {_esc(app_name)} &middot; <span style="font-weight:500;color:#64748b;">DXF Geometry &middot; Validated BOQs &middot; Tamil Nadu Market Rates</span>
              </div>
              <div style="font-size:11px;color:#64748b;margin-bottom:6px;">
                <a href="{PLANOHUB_URL}" style="color:#475569;text-decoration:none;font-weight:600;">Planohub.in</a>
                &nbsp;&bull;&nbsp;
                <a href="{BUILDOHUB_URL}" style="color:#ea580c;text-decoration:none;font-weight:600;">Buildohub.in</a>
              </div>
              <div style="font-size:10px;color:#94a3b8;">
                This is an automated email from {_esc(app_name)}. Please do not reply directly to this message.
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


def sanitize_header_value(value: str) -> str:
    """Strip CR/LF characters from email headers to prevent header injection."""
    return " ".join(str(value or "").replace("\r", " ").replace("\n", " ").split())


def mask_email(email: str) -> str:
    """Mask email local-part for safe logging (e.g. ab***@domain.com)."""
    raw = str(email or "").strip()
    if "@" not in raw:
        return "***"
    local, domain = raw.split("@", 1)
    if len(local) <= 2:
        return f"***@{domain}"
    return f"{local[:2]}***@{domain}"


def _env_name() -> str:
    return (
        os.environ.get("APP_ENV")
        or os.environ.get("VERCEL_ENV")
        or os.environ.get("NODE_ENV")
        or os.environ.get("ENVIRONMENT")
        or "development"
    ).strip().lower()


def _is_production_env() -> bool:
    return _env_name() == "production"


def _normalize_smtp_host(host: str) -> str:
    cleaned = str(host or "").strip()
    cleaned = re.sub(r"^https?://", "", cleaned, flags=re.IGNORECASE)
    return cleaned.rstrip("/")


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


def _resolve_from_addr_and_source() -> tuple[str, str]:
    """Return (sender_value, env_var_name) for the highest-priority configured sender."""
    for key in (
        "SES_FROM_EMAIL",
        "EMAIL_FROM",
        "SMTP_FROM",
        "BREVO_SMTP_FROM",
        "SMTP_USERNAME",
        "SMTP_USER",
        "BREVO_SMTP_LOGIN",
    ):
        val = (os.environ.get(key) or "").strip()
        if val:
            return val, key
    return "", "default"


def get_email_delivery_health() -> dict[str, Any]:
    host = _normalize_smtp_host(
        os.environ.get("SMTP_HOST")
        or os.environ.get("BREVO_SMTP_HOST")
        or "smtp-relay.brevo.com"
    )
    port = int(os.environ.get("SMTP_PORT") or os.environ.get("BREVO_SMTP_PORT") or "587")
    user = (
        os.environ.get("SMTP_USERNAME")
        or os.environ.get("SMTP_USER")
        or os.environ.get("BREVO_SMTP_LOGIN")
        or ""
    ).strip()
    pass_val = (
        os.environ.get("SMTP_PASSWORD")
        or os.environ.get("SMTP_PASS")
        or os.environ.get("BREVO_SMTP_KEY")
        or ""
    ).strip()
    secure = parse_bool(os.environ.get("SMTP_SECURE"), port == 465)
    from_addr, from_source = _resolve_from_addr_and_source()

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
            "fromSource": from_source,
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
            "name": (
                from_name
                if from_name and from_name.strip().lower() != "construction app"
                else _resolve_app_name()
            ),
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
            print(f"[email] Brevo API send failed for {mask_email(to)}: {detail}")
            return False, detail
        return True, None
    except httpx.TimeoutException:
        detail = "Brevo API request timeout"
        print(f"[email] Brevo API request failed for {mask_email(to)}: {detail}")
        return False, detail
    except Exception as exc:
        detail = f"Brevo API request error: {exc}"
        print(f"[email] Brevo API request failed for {mask_email(to)}: {detail}")
        return False, detail


def _send_via_smtp_sync(
    *,
    host: str,
    port: int,
    username: str,
    password: str,
    secure: bool,
    timeout_sec: float,
    msg: EmailMessage,
) -> None:
    context = ssl.create_default_context()
    if secure or port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=timeout_sec, context=context) as server:
            server.login(username, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=timeout_sec) as server:
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
            server.login(username, password)
            server.send_message(msg)


async def _send_via_smtp(
    *,
    from_header: str,
    to: str,
    subject: str,
    text: str,
    html: str | None = None,
) -> None:
    health = get_email_delivery_health()["smtp"]
    if not health["configured"]:
        raise RuntimeError("SMTP_NOT_CONFIGURED")

    msg = EmailMessage()
    msg["From"] = sanitize_header_value(from_header)
    msg["To"] = sanitize_header_value(to)
    msg["Subject"] = sanitize_header_value(subject)
    msg.set_content(text, charset="utf-8")
    if html:
        msg.add_alternative(html, subtype="html")

    user = (
        os.environ.get("SMTP_USERNAME")
        or os.environ.get("SMTP_USER")
        or os.environ.get("BREVO_SMTP_LOGIN")
        or ""
    ).strip()
    password = (
        os.environ.get("SMTP_PASSWORD")
        or os.environ.get("SMTP_PASS")
        or os.environ.get("BREVO_SMTP_KEY")
        or ""
    ).strip()
    timeout_sec = float(os.environ.get("SMTP_CONNECTION_TIMEOUT_MS") or "5000") / 1000.0

    await asyncio.to_thread(
        _send_via_smtp_sync,
        host=health["host"],
        port=health["port"],
        username=user,
        password=password,
        secure=bool(health["secure"]),
        timeout_sec=timeout_sec,
        msg=msg,
    )


async def send_plain_text_email(
    to_email: str,
    subject: str,
    body_text: str,
) -> tuple[bool, str | None]:
    """Send a plain-text transactional email using BuildOHub SMTP invariants."""
    if not _is_production_env():
        print(
            f"[email] Non-production ({_env_name()}) — suppressed email send to {mask_email(to_email)}"
        )
        return True, None

    health = get_email_delivery_health()["smtp"]
    if not health["configured"]:
        return False, "SMTP_NOT_CONFIGURED"

    from_header, _, _ = _resolve_sender()
    try:
        await _send_via_smtp(
            from_header=from_header,
            to=to_email,
            subject=subject,
            text=body_text,
            html=None,
        )
        return True, None
    except Exception as exc:
        print(f"[email] DELIVERY_FAILED for {mask_email(to_email)}: {type(exc).__name__}")
        return False, f"DELIVERY_FAILED: {type(exc).__name__}: {exc}"


def _resolve_sender() -> tuple[str, str, str | None]:
    app_name = _resolve_app_name()
    from_raw = (
        os.environ.get("SES_FROM_EMAIL")
        or os.environ.get("EMAIL_FROM")
        or os.environ.get("SMTP_FROM")
        or os.environ.get("BREVO_SMTP_FROM")
        or os.environ.get("SMTP_USERNAME")
        or os.environ.get("SMTP_USER")
        or os.environ.get("BREVO_SMTP_LOGIN")
        or "noreply@planohub.in"
    )
    from_email, from_name = _parse_from_address(from_raw)
    resolved_email = from_email or "noreply@planohub.in"
    resolved_name = (
        from_name
        if from_name and from_name.strip().lower() != "construction app"
        else app_name
    )
    header = sanitize_header_value(f"{resolved_name} <{resolved_email}>")
    return header, resolved_email, resolved_name


async def send_invite_email(
    *,
    to: str,
    invite_link: str,
    invitee_role: str,
    invited_by_email: str | None = None,
    is_existing_user: bool = False,
) -> bool:
    app_name = _resolve_app_name()
    from_header, from_email, from_name = _resolve_sender()
    role_label = "Builder" if invitee_role == "builder" else "Architect Team"
    invited_by_plain = f" from {invited_by_email}" if invited_by_email else ""
    invited_by_row = (
        f'<tr><td style="padding:4px 0;font-size:12px;color:#64748b;width:110px;">Invited by</td>'
        f'<td style="padding:4px 0;font-size:13px;font-weight:600;color:#1e293b;">{_esc(invited_by_email)}</td></tr>'
        if invited_by_email
        else ""
    )
    safe_link = _esc(invite_link, quote=True)
    safe_link_text = _esc(invite_link)

    if is_existing_user and invitee_role == "builder":
        subject = f"{app_name}: New project shared with you"
        text = "\n".join(
            [
                f"Hello,",
                "",
                f"A new project has been shared with you on {app_name} as {role_label}{invited_by_plain}.",
                "",
                "Since you already have an account, this project is now available on your dashboard. Log in using the link below to review the BOQ and submit your estimate:",
                invite_link,
                "",
                "You can continue using your existing password to sign in.",
                "",
                f"For all your building material needs, visit: {BUILDOHUB_URL}",
                "",
                f"— {app_name}",
            ]
        )
        body_html = f"""
              <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">
                Hello, a new construction project has been shared with you on <strong>{_esc(app_name)}</strong>.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin:0 0 20px;">
                <tr>
                  <td style="padding:12px 16px;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                      <tr>
                        <td style="padding:4px 0;font-size:12px;color:#64748b;width:110px;">Your Role</td>
                        <td style="padding:4px 0;font-size:13px;font-weight:700;color:#1e293b;">{_esc(role_label)}</td>
                      </tr>
                      {invited_by_row}
                      <tr>
                        <td style="padding:4px 0;font-size:12px;color:#64748b;">Access</td>
                        <td style="padding:4px 0;font-size:13px;color:#334155;">Available immediately on your dashboard</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#475569;">
                Since you already have an account, sign in with your existing password to review the BOQ and submit your estimate.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0;">
                <tr>
                  <td align="center" style="border-radius:8px;background-color:#f97316;">
                    <a href="{safe_link}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">
                      Log In &amp; View Project
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:14px 0 4px;font-size:12px;color:#64748b;">If the button doesn&rsquo;t work, copy and paste this link into your browser:</p>
              <p style="margin:0;font-size:12px;word-break:break-all;">
                <a href="{safe_link}" style="color:#2563eb;text-decoration:underline;">{safe_link_text}</a>
              </p>"""
        html = _render_email_shell(
            app_name=app_name,
            badge="Project Shared",
            title=f"New Project Shared on {app_name}",
            body_html=body_html,
        )
    else:
        subject = f"{app_name}: {role_label} invitation"
        text = "\n".join(
            [
                "Hello,",
                "",
                f"You have been invited to join {app_name} as {role_label}{invited_by_plain}.",
                "",
                "Use the link below to accept your invitation and get started:",
                invite_link,
                "",
                "This invitation expires in 7 days.",
                "",
                f"For all your building material needs, visit: {BUILDOHUB_URL}",
                "",
                f"— {app_name}",
            ]
        )
        body_html = f"""
              <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">
                Hello, you have been invited to collaborate on <strong>{_esc(app_name)}</strong>.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin:0 0 20px;">
                <tr>
                  <td style="padding:12px 16px;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                      <tr>
                        <td style="padding:4px 0;font-size:12px;color:#64748b;width:110px;">Invited As</td>
                        <td style="padding:4px 0;font-size:13px;font-weight:700;color:#1e293b;">{_esc(role_label)}</td>
                      </tr>
                      {invited_by_row}
                      <tr>
                        <td style="padding:4px 0;font-size:12px;color:#64748b;">Link Expiry</td>
                        <td style="padding:4px 0;font-size:13px;color:#334155;">Expires in 7 days</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#475569;">
                Accept your invitation to review validated BOQs, manage estimates, and collaborate on your project workspace.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0;">
                <tr>
                  <td align="center" style="border-radius:8px;background-color:#f97316;">
                    <a href="{safe_link}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">
                      Accept Invitation
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:14px 0 4px;font-size:12px;color:#64748b;">If the button doesn&rsquo;t work, copy and paste this link into your browser:</p>
              <p style="margin:0;font-size:12px;word-break:break-all;">
                <a href="{safe_link}" style="color:#2563eb;text-decoration:underline;">{safe_link_text}</a>
              </p>"""
        html = _render_email_shell(
            app_name=app_name,
            badge=f"{role_label} Invite",
            title=f"You're Invited to {app_name}",
            body_html=body_html,
        )

    if not _is_production_env():
        print(
            f"[email] Non-production ({_env_name()}) — suppressed invite email send to {mask_email(to)}"
        )
        return True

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
            print(f"[email] Invite Brevo API send failed for {mask_email(to)}: {err}")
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
        print(f"[email] sendMail failed for {mask_email(to)}: {exc}")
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
    app_name = _resolve_app_name()
    from_header, from_email, from_name = _resolve_sender()

    subject = f"{app_name}: Your verification code"
    text = "\n".join(
        [
            f"Your {app_name} verification code is: {otp}",
            "",
            "This code expires in 10 minutes. Do not share it with anyone.",
            "",
            f"For all your building material needs, visit: {BUILDOHUB_URL}",
            "",
            f"— {app_name}",
        ]
    )
    body_html = f"""
              <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
                Use the one-time verification code below to verify your email address on <strong>{_esc(app_name)}</strong>:
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f8fafc;border:2px dashed #A8AE8A;border-radius:10px;margin:0 0 18px;">
                <tr>
                  <td align="center" style="padding:18px 16px;">
                    <div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:800;letter-spacing:8px;color:#1e293b;">
                      {_esc(otp)}
                    </div>
                  </td>
                </tr>
              </table>
              <p style="margin:0;font-size:13px;line-height:1.5;color:#64748b;">
                This code expires in <strong>10 minutes</strong>. For your security, never share it with anyone.
              </p>"""
    html = _render_email_shell(
        app_name=app_name,
        badge="Verification Code",
        title="Verify Your Email Address",
        body_html=body_html,
    )

    if not _is_production_env():
        print(
            f"[email] Non-production ({_env_name()}) — suppressed OTP email send to {mask_email(to)}"
        )
        return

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
        raise RuntimeError(f"DELIVERY_FAILED: {err or 'Brevo API request failed'}")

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
            f"SMTP_NOT_CONFIGURED: {err or 'Email service is not configured.'}"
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
            raise RuntimeError(f"DELIVERY_FAILED: {exc}; {err}") from exc
        raise RuntimeError(f"DELIVERY_FAILED: {exc}") from exc
