"""Pydantic data models for the BBS module (Phase 1: Inventory & Normalisation)."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

VerificationStatus = Literal["confirmed", "inferred", "missing"]
EntitySpace = Literal["model", "paper", "block_def", "block_instance"]
ColorSource = Literal["entity", "bylayer", "byblock", "default"]
UnitSource = Literal[
    "user_override",
    "header_insunits",
    "header_measurement",
    "extent_heuristic",
    "unknown",
]


class AuditEntry(BaseModel):
    timestamp: str
    actor: str = "system"
    action: str
    field: str | None = None
    old_value: Any = None
    new_value: Any = None
    note: str | None = None


class SourceReference(BaseModel):
    uid: str
    handle: str | None = None
    entity_type: str
    space: EntitySpace
    layer: str
    block_name: str | None = None
    block_path: list[str] = Field(default_factory=list)


class DrawingHeaderInfo(BaseModel):
    acadver: str = ""
    dwgcodepage: str = ""
    insunits: int | None = None
    insunits_name: str = "unitless"
    measurement: int | None = None  # 0 = Imperial/English, 1 = Metric
    lunits: int | None = None       # 1=Sci, 2=Dec, 3=Eng, 4=Arch, 5=Frac
    ltscale: float | None = None
    dimscale: float | None = None
    dimlfac: float | None = None
    extmin: list[float] | None = None
    extmax: list[float] | None = None
    limmin: list[float] | None = None
    limmax: list[float] | None = None
    is_binary: bool = False
    encoding: str = "utf-8"


class UnitNormalization(BaseModel):
    unit_name: str
    unit_code: int | None = None
    unit_to_mm: float | None = None
    scale_override: float = 1.0
    effective_unit_to_mm: float | None = None
    dim_scale_factor: float | None = None
    dim_linear_factor: float | None = None
    status: VerificationStatus
    source: UnitSource
    warnings: list[str] = Field(default_factory=list)


class CoordinateNormalization(BaseModel):
    raw_bounds_mm: list[float] | None = None         # [minx, miny, maxx, maxy]
    normalized_bounds_mm: list[float] | None = None  # shifted by origin_offset_mm
    origin_offset_mm: list[float] = Field(default_factory=lambda: [0.0, 0.0])
    drawing_span_mm: list[float] = Field(default_factory=lambda: [0.0, 0.0])
    far_origin_detected: bool = False
    outlier_entity_uids: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class LayerInfo(BaseModel):
    name: str
    aci_color: int | None = None
    true_color: int | None = None
    hex_color: str = "#1e293b"
    linetype: str = "Continuous"
    lineweight: int | None = None
    is_off: bool = False
    is_frozen: bool = False
    is_locked: bool = False
    is_plottable: bool = True
    declared_in_table: bool = False
    entity_count: int = 0
    model_entity_count: int = 0
    expanded_entity_count: int = 0
    entity_type_counts: dict[str, int] = Field(default_factory=dict)
    text_count: int = 0
    dimension_count: int = 0
    block_insert_count: int = 0
    sample_texts: list[str] = Field(default_factory=list)
    bbox_mm: list[float] | None = None


class BlockAttributeDef(BaseModel):
    tag: str
    prompt: str = ""
    default_value: str = ""
    layer: str = "0"
    handle: str | None = None
    is_invisible: bool = False
    is_constant: bool = False


class BlockAttributeValue(BaseModel):
    tag: str
    value: str
    layer: str = "0"
    handle: str | None = None
    x_mm: float | None = None
    y_mm: float | None = None
    height_mm: float | None = None
    rotation_deg: float = 0.0
    is_invisible: bool = False


class BlockDefinitionInfo(BaseModel):
    name: str
    base_point: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0])
    flags: int = 0
    is_anonymous: bool = False
    is_dimension_block: bool = False
    is_xref: bool = False
    is_layout: bool = False
    entity_count: int = 0
    entity_type_counts: dict[str, int] = Field(default_factory=dict)
    nested_block_names: list[str] = Field(default_factory=list)
    attdefs: list[BlockAttributeDef] = Field(default_factory=list)
    insert_count: int = 0
    max_nesting_depth: int = 0
    bbox_native: list[float] | None = None


class EntityRecord(BaseModel):
    model_config = ConfigDict(extra="allow")

    uid: str
    handle: str | None = None
    owner_handle: str | None = None
    entity_type: str
    space: EntitySpace
    layer: str
    block_name: str | None = None
    block_path: list[str] = Field(default_factory=list)
    color_aci: int | None = None
    true_color: int | None = None
    effective_hex_color: str = "#1e293b"
    color_source: ColorSource = "default"
    linetype: str | None = None
    lineweight: int | None = None
    elevation_mm: float = 0.0
    is_closed: bool = False
    geometry: dict[str, Any] = Field(default_factory=dict)
    bbox_mm: list[float] | None = None
    attributes: list[BlockAttributeValue] = Field(default_factory=list)
    raw_metadata: dict[str, Any] = Field(default_factory=dict)


class DimensionSummary(BaseModel):
    total_count: int = 0
    by_type: dict[str, int] = Field(default_factory=dict)
    with_override_text_count: int = 0
    samples: list[dict[str, Any]] = Field(default_factory=list)


class RepeatedPatternInfo(BaseModel):
    pattern_kind: Literal["block_insert", "closed_polyline_shape", "circle_radius"]
    signature: str
    layer: str
    count: int
    sample_uids: list[str] = Field(default_factory=list)
    typical_dimensions_mm: dict[str, float] = Field(default_factory=dict)
    spacing_hints_mm: list[float] = Field(default_factory=list)


class DXFInventorySummary(BaseModel):
    schema_version: str
    file_name: str
    file_sha256: str
    file_size_bytes: int
    parser_used: str
    header: DrawingHeaderInfo
    units: UnitNormalization
    coordinate_normalization: CoordinateNormalization
    layer_count: int
    block_count: int
    entity_count_total: int
    model_entity_count: int
    expanded_entity_count: int
    paper_entity_count: int
    entity_type_counts: dict[str, int] = Field(default_factory=dict)
    model_entity_type_counts: dict[str, int] = Field(default_factory=dict)
    space_counts: dict[str, int] = Field(default_factory=dict)
    unsupported_entity_counts: dict[str, int] = Field(default_factory=dict)
    dimension_summary: DimensionSummary = Field(default_factory=DimensionSummary)
    repeated_pattern_count: int = 0
    warnings: list[str] = Field(default_factory=list)


class DXFInventory(BaseModel):
    schema_version: str
    file_name: str
    file_sha256: str
    file_size_bytes: int
    parser_used: str
    header: DrawingHeaderInfo
    units: UnitNormalization
    coordinate_normalization: CoordinateNormalization
    layers: list[LayerInfo] = Field(default_factory=list)
    blocks: list[BlockDefinitionInfo] = Field(default_factory=list)
    entities: list[EntityRecord] = Field(default_factory=list)
    entity_type_counts: dict[str, int] = Field(default_factory=dict)
    model_entity_type_counts: dict[str, int] = Field(default_factory=dict)
    space_counts: dict[str, int] = Field(default_factory=dict)
    model_entity_count: int = 0
    expanded_entity_count: int = 0
    paper_entity_count: int = 0
    unsupported_entity_counts: dict[str, int] = Field(default_factory=dict)
    dimension_summary: DimensionSummary = Field(default_factory=DimensionSummary)
    repeated_patterns: list[RepeatedPatternInfo] = Field(default_factory=list)
    text_preview: list[dict[str, Any]] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)

    def to_summary(self) -> DXFInventorySummary:
        return DXFInventorySummary(
            schema_version=self.schema_version,
            file_name=self.file_name,
            file_sha256=self.file_sha256,
            file_size_bytes=self.file_size_bytes,
            parser_used=self.parser_used,
            header=self.header,
            units=self.units,
            coordinate_normalization=self.coordinate_normalization,
            layer_count=len(self.layers),
            block_count=len(self.blocks),
            entity_count_total=len(self.entities),
            model_entity_count=self.model_entity_count,
            expanded_entity_count=self.expanded_entity_count,
            paper_entity_count=self.paper_entity_count,
            entity_type_counts=self.entity_type_counts,
            model_entity_type_counts=self.model_entity_type_counts,
            space_counts=self.space_counts,
            unsupported_entity_counts=self.unsupported_entity_counts,
            dimension_summary=self.dimension_summary,
            repeated_pattern_count=len(self.repeated_patterns),
            warnings=self.warnings,
        )


class BBSProject(BaseModel):
    id: str
    name: str
    file_name: str
    file_sha256: str
    file_size_bytes: int
    phase: int = 1
    status: Literal["inventory_ready", "review_required", "approved"] = "inventory_ready"
    created_at: str
    updated_at: str
    created_by: str = "anonymous"
    unit_override: str | None = None
    scale_override: float = 1.0
    notes: str = ""
    metadata: dict[str, Any] = Field(default_factory=dict)
    inventory_summary: DXFInventorySummary
    audit_history: list[AuditEntry] = Field(default_factory=list)


class BBSProjectListItem(BaseModel):
    id: str
    name: str
    file_name: str
    phase: int
    status: str
    created_at: str
    updated_at: str
    unit_name: str
    unit_status: VerificationStatus
    layer_count: int
    block_count: int
    model_entity_count: int


class BBSProjectListResponse(BaseModel):
    projects: list[BBSProjectListItem]


class BBSAnalyzeResponse(BaseModel):
    project: BBSProject
    inventory_summary: DXFInventorySummary
    layers: list[LayerInfo]
    blocks: list[BlockDefinitionInfo]
    repeated_patterns: list[RepeatedPatternInfo]
    text_preview: list[dict[str, Any]]
    entities: list[EntityRecord] | None = None


class BBSProjectResponse(BaseModel):
    project: BBSProject
    inventory_summary: DXFInventorySummary
    layers: list[LayerInfo]
    blocks: list[BlockDefinitionInfo]
    repeated_patterns: list[RepeatedPatternInfo]
    text_preview: list[dict[str, Any]]
    entities: list[EntityRecord] | None = None
    entities_total: int = 0
    entities_filtered: int = 0


class BBSProjectUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    notes: str | None = None
    unit_override: str | None = None
    scale_override: float | None = Field(default=None, gt=0)
    metadata: dict[str, Any] | None = None
