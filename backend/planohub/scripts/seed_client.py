"""CLI script to seed a client user (equivalent to seedClient.ts)."""
from __future__ import annotations

import os
import sys

from planohub.scripts.seed_admin import _parse_arg, seed_privileged_user

if __name__ == "__main__":
    argv = sys.argv[1:]
    email = (
        os.environ.get("CLIENT_EMAIL")
        or _parse_arg("--email", argv)
        or "client@example.com"
    )
    password = (
        os.environ.get("CLIENT_PASSWORD")
        or _parse_arg("--password", argv)
        or "test1234"
    )
    seed_privileged_user(role="client", email=email, password=password)
    print(f"Seeded client user: {email.strip().lower()}")
