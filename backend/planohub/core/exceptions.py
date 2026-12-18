"""Consistent Express-compatible error envelopes and HTTP exceptions."""
from __future__ import annotations

from typing import Any

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class PlatformError(Exception):
    """Domain or validation error mapped cleanly to an HTTP response."""

    def __init__(
        self,
        status_code: int,
        message: str,
        *,
        code: str | None = None,
        use_message_key: bool = False,
        extra: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.code = code
        self.use_message_key = use_message_key
        self.extra = extra or {}

    def to_payload(self) -> dict[str, Any]:
        key = "message" if self.use_message_key else "error"
        payload: dict[str, Any] = {key: self.message}
        if self.code is not None:
            payload["code"] = self.code
        if self.extra:
            payload.update(self.extra)
        return payload


async def handle_platform_error(_request: Request, exc: PlatformError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content=exc.to_payload())


async def handle_validation_error(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    errors = exc.errors()
    first = errors[0] if errors else {}
    loc = ".".join(str(part) for part in first.get("loc", []) if part != "body")
    msg = first.get("msg") or "Invalid request payload"
    message = f"{loc}: {msg}" if loc else msg
    return JSONResponse(status_code=400, content={"error": message, "details": errors})
