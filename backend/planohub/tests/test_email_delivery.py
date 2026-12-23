"""Unit tests for BuildOHub-aligned SMTP email configuration, sanitization, and fail-closed delivery."""
from __future__ import annotations

import asyncio
from unittest.mock import MagicMock

from planohub.services.email import (
    get_email_delivery_health,
    mask_email,
    sanitize_header_value,
    send_plain_text_email,
)


def test_sanitize_header_value_strips_crlf():
    assert sanitize_header_value("user@planohub.in\r\nBcc: attacker@evil.com") == (
        "user@planohub.in Bcc: attacker@evil.com"
    )
    assert sanitize_header_value("Subject\nLine\rTwo") == "Subject Line Two"


def test_mask_email_redacts_local_part():
    assert mask_email("architect@planohub.in") == "ar***@planohub.in"
    assert mask_email("ab@planohub.in") == "***@planohub.in"
    assert mask_email("invalid-email") == "***"


def test_email_health_supports_buildohub_env_vars(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "https://smtp.mailer91.com/")
    monkeypatch.setenv("SMTP_PORT", "587")
    monkeypatch.setenv("SMTP_USERNAME", "emailer@planohub.in")
    monkeypatch.setenv("SMTP_PASSWORD", "secret-pass")
    monkeypatch.setenv("SES_FROM_EMAIL", "noreply@planohub.in")
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("BREVO_API_V3_KEY", raising=False)

    health = get_email_delivery_health()
    assert health["strategy"] == "smtp"
    assert health["smtp"]["configured"] is True
    assert health["smtp"]["host"] == "smtp.mailer91.com"
    assert health["smtp"]["port"] == 587
    assert health["smtp"]["secure"] is False
    assert health["smtp"]["from"] == "noreply@planohub.in"
    assert health["smtp"]["fromSource"] == "SES_FROM_EMAIL"


def test_non_prod_suppresses_external_smtp_sends(monkeypatch, capsys):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.delenv("SMTP_USERNAME", raising=False)
    monkeypatch.delenv("SMTP_PASSWORD", raising=False)

    ok, err = asyncio.run(send_plain_text_email("architect@planohub.in", "Test", "Body"))
    assert ok is True
    assert err is None
    captured = capsys.readouterr().out
    assert "ar***@planohub.in" in captured
    assert "architect@planohub.in" not in captured


def test_prod_fails_closed_when_smtp_unconfigured(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    for var in (
        "SMTP_USERNAME",
        "SMTP_USER",
        "BREVO_SMTP_LOGIN",
        "SMTP_PASSWORD",
        "SMTP_PASS",
        "BREVO_SMTP_KEY",
    ):
        monkeypatch.delenv(var, raising=False)

    ok, err = asyncio.run(send_plain_text_email("architect@planohub.in", "OTP", "123456"))
    assert ok is False
    assert err == "SMTP_NOT_CONFIGURED"


def test_prod_smtp_587_starttls_and_465_ssl(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SMTP_HOST", "smtp.mailer91.com")
    monkeypatch.setenv("SMTP_USERNAME", "emailer@planohub.in")
    monkeypatch.setenv("SMTP_PASSWORD", "secret-pass")
    monkeypatch.setenv("SES_FROM_EMAIL", "noreply@planohub.in")

    starttls_server = MagicMock()
    starttls_cm = MagicMock()
    starttls_cm.__enter__.return_value = starttls_server
    smtp_ctor = MagicMock(return_value=starttls_cm)

    monkeypatch.setenv("SMTP_PORT", "587")
    monkeypatch.delenv("SMTP_SECURE", raising=False)
    monkeypatch.setattr("smtplib.SMTP", smtp_ctor)

    ok_587, err_587 = asyncio.run(
        send_plain_text_email("architect@planohub.in", "Alert\r\nTest", "Hello")
    )
    assert ok_587 is True
    assert err_587 is None
    smtp_ctor.assert_called_once()
    assert smtp_ctor.call_args.kwargs["timeout"] == 5.0
    starttls_server.starttls.assert_called_once()
    starttls_server.login.assert_called_once_with("emailer@planohub.in", "secret-pass")
    sent_msg = starttls_server.send_message.call_args.args[0]
    assert sent_msg["Subject"] == "Alert Test"

    ssl_server = MagicMock()
    ssl_cm = MagicMock()
    ssl_cm.__enter__.return_value = ssl_server
    ssl_ctor = MagicMock(return_value=ssl_cm)

    monkeypatch.setenv("SMTP_PORT", "465")
    monkeypatch.setattr("smtplib.SMTP_SSL", ssl_ctor)

    ok_465, err_465 = asyncio.run(
        send_plain_text_email("architect@planohub.in", "Alert", "Hello")
    )
    assert ok_465 is True
    assert err_465 is None
    ssl_ctor.assert_called_once()
    assert ssl_ctor.call_args.kwargs["timeout"] == 5.0
    ssl_server.login.assert_called_once_with("emailer@planohub.in", "secret-pass")
    ssl_server.send_message.assert_called_once()
