"""Multipart upload validation and filesystem storage helpers."""
from __future__ import annotations

import secrets
import time
from pathlib import Path

from fastapi import UploadFile

from planohub.core.exceptions import PlatformError


async def read_upload_with_limit(
    upload: UploadFile,
    max_bytes: int,
    *,
    too_large_message: str | None = None,
) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(64 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            mb = max(1, max_bytes // (1024 * 1024))
            msg = too_large_message or f"File is too large. Maximum allowed size is {mb}MB"
            raise PlatformError(400, msg, code="LIMIT_FILE_SIZE")
        chunks.append(chunk)
    return b"".join(chunks)


def save_bytes_unique(directory: Path, prefix: str, original_filename: str, data: bytes) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    ext = Path(original_filename or "").suffix.lower()
    unique = f"{int(time.time() * 1000)}-{secrets.randbelow(10**9)}"
    target = directory / f"{prefix}-{unique}{ext}"
    target.write_bytes(data)
    return target
