"""Pytest configuration for external DXF test fixtures.

Allows supplying a single external fixture directory via ``--dxf-sample-dir``
or the ``DXF_SAMPLE_DIR`` environment variable so all fixture-gated test
modules (including canonical/floor modules that otherwise read separate env vars)
resolve against that directory without modifying any existing test files.
"""
from __future__ import annotations

import os


def pytest_addoption(parser) -> None:
    parser.addoption(
        "--dxf-sample-dir",
        action="store",
        default=None,
        help="External directory containing the original DXF test fixtures.",
    )


def _pick_first_existing(directory: str, candidates: tuple[str, ...]) -> str:
    for name in candidates:
        candidate = os.path.join(directory, name)
        if os.path.exists(candidate):
            return candidate
    return os.path.join(directory, candidates[0])


def pytest_configure(config) -> None:
    cli_dir = config.getoption("--dxf-sample-dir")
    sample_dir = (cli_dir or os.environ.get("DXF_SAMPLE_DIR", "")).strip()
    if not sample_dir:
        return

    sample_dir = os.path.abspath(os.path.expanduser(sample_dir))
    os.environ["DXF_SAMPLE_DIR"] = sample_dir

    os.environ.setdefault("CANONICAL_BASE_DXF", os.path.join(sample_dir, "01. Base Drawing.dxf"))
    os.environ.setdefault("CANONICAL_GROUND_DXF", os.path.join(sample_dir, "02. Ground Floor.dxf"))
    os.environ.setdefault("CANONICAL_SECOND_DXF", os.path.join(sample_dir, "04. Second Floor.dxf"))
    os.environ.setdefault("FIRST_FLOOR_DXF", os.path.join(sample_dir, "03. First Floor.dxf"))
    os.environ.setdefault(
        "SECOND_FLOOR_DXF",
        _pick_first_existing(sample_dir, ("04__Second_Floor.dxf", "04. Second Floor.dxf")),
    )
    os.environ.setdefault(
        "BASE_DXF",
        _pick_first_existing(
            sample_dir,
            ("01.Base Drawing (With Measurement).dxf", "01. Base Drawing.dxf"),
        ),
    )
