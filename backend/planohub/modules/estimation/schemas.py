"""Pydantic request schemas for TN PWD SOR Estimation endpoints."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict


class CreateTemplateRequest(BaseModel):
    code: str
    name: str
    category: str
    sub_category: str | None = None
    unit: str
    overhead_percent: float = 15.0
    profit_percent: float = 15.0
    gst_percent: float = 18.0


class UpdateTemplateRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    name: str | None = None
    category: str | None = None
    sub_category: str | None = None
    unit: str | None = None
    overhead_percent: float | None = None
    profit_percent: float | None = None
    gst_percent: float | None = None


class AddLineItemRequest(BaseModel):
    resource_id: str | None = None
    sub_template_id: str | None = None
    coefficient: float
    wastage_percent: float | None = None
    remarks: str | None = None


class UpdateLineItemRequest(BaseModel):
    resource_id: str | None = None
    sub_template_id: str | None = None
    coefficient: float | None = None
    wastage_percent: float | None = None
    remarks: str | None = None
    sort_order: int | None = None


class CustomLineItemRequest(BaseModel):
    code: str | None = None
    name: str
    category: str
    sub_category: str | None = None
    unit: str
    overhead_percent: float = 15.0
    profit_percent: float = 15.0
    gst_percent: float = 18.0
    resource_id: str
    coefficient: float
    wastage_percent: float | None = None
    remarks: str | None = None


class AdminEditPendingTemplateRequest(BaseModel):
    name: str | None = None
    category: str | None = None
    sub_category: str | None = None
    unit: str | None = None
    overhead_percent: float | None = None
    profit_percent: float | None = None
    gst_percent: float | None = None
    resource_id: str | None = None
    coefficient: float | None = None
    wastage_percent: float | None = None
    remarks: str | None = None


class CreateEstimationProjectRequest(BaseModel):
    name: str
    client_name: str | None = None
    project_location: str | None = None
    district_id: str | None = None
    location_zone_id: str | None = None
    description: str | None = None
    global_overhead_percent: float | None = None
    global_profit_percent: float | None = None
    global_gst_percent: float | None = None
    default_conveyance_distance_km: float | None = None
    terrain: str = "plains"


class CreateSectionRequest(BaseModel):
    name: str
    sort_order: int = 0


class UpdateSectionRequest(BaseModel):
    name: str | None = None
    sort_order: int | None = None


class CreateItemRequest(BaseModel):
    section_id: str
    project_id: str
    item_number: str | None = None
    description: str
    template_id: str | None = None
    quantity: float
    unit: str
    floor_level: str | None = None
    height_above_gl: float | None = None
    depth_below_gl: float | None = None
    sort_order: int = 0


class ValidatePlinthRequest(BaseModel):
    plinth_area_sqm: float
    building_class: str
    num_floors: int


class FingerInAirRequest(BaseModel):
    building_class: str | None = None
    roof_type: str | None = None
    plinth_area_sqm: float | None = None
    plinth_area_sqft: float | None = None
    num_floors: int | None = None
    location_zone: str | None = None
    quality_grade: str | None = None
    include_services: bool | None = None
    include_external_works: bool | None = None
    contingency_percent: float | None = None
    escalation_percent: float | None = None
