"""Pydantic models for the TN PWD SOR rate engine."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class ComputeRateInput(BaseModel):
    template_id: str
    location_zone_id: str | None = None
    conveyance_distance_km: float | None = None
    terrain: Literal["plains", "hills"] = "plains"
    floor_level: str | None = None
    height_above_gl: float | None = None
    depth_below_gl: float | None = None
    override_overhead: float | None = None
    override_profit: float | None = None
    override_gst: float | None = None


class BatchComputeRequest(BaseModel):
    items: list[ComputeRateInput] | None = None
