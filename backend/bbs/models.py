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
RepresentationType = Literal["text", "geometry", "mixed", "manual"]
BarShapeHint = Literal[
    "straight",
    "l_bar",
    "u_bar",
    "rectangular_stirrup",
    "circular_stirrup",
    "cranked",
    "dot_section",
    "custom",
    "unknown",
]
ReinforcementRole = Literal[
    "main",
    "distribution",
    "stirrup",
    "tie",
    "crosstie",
    "chair",
    "temperature",
    "extra",
    "unknown",
]
PlacementZone = Literal[
    "top",
    "bottom",
    "side_face",
    "extra_top",
    "extra_bottom",
    "mid_span",
    "support",
    "both_faces",
    "both_ways",
    "corners",
    "unknown",
]
ConflictType = Literal[
    "duplicate_exact",
    "duplicate_text_overlap",
    "text_geometry_mismatch",
    "unit_conflict",
    "diameter_conflict",
    "spacing_conflict",
    "shape_conflict",
    "non_standard_diameter",
]
ConflictSeverity = Literal["info", "warning", "error"]
StructuralElementType = Literal[
    "footing",
    "column",
    "beam",
    "plinth_beam",
    "slab",
    "staircase",
    "retaining_wall",
    "other",
]
ClassificationMethod = Literal[
    "explicit_label",
    "geometry_with_label",
    "geometry_signature",
    "reinforcement_ref_only",
]
AssociationMethod = Literal[
    "explicit_ref",
    "leader_link",
    "spatial_containment",
    "spatial_proximity",
    "manual",
]
CalculatedBarShape = Literal[
    "straight",
    "l_bar",
    "u_bar",
    "rectangular_stirrup",
    "circular_stirrup",
    "cranked",
    "custom",
]
StirrupDimBasis = Literal[
    "stirrup_outer",
    "stirrup_centerline",
    "element_outer",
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


class ExtractedFieldProvenance(BaseModel):
    status: VerificationStatus
    source_uids: list[str] = Field(default_factory=list)
    raw_token: str | None = None
    note: str | None = None


class HookBendSpec(BaseModel):
    hook_angle_deg: float | None = None
    hook_length_mm: float | None = None
    bend_angle_deg: float | None = None
    is_bent_up: bool = False
    raw_text: str | None = None


class LapAnchorageSpec(BaseModel):
    lap_length_mm: float | None = None
    lap_diameter_mult: float | None = None
    development_length_mm: float | None = None
    ld_diameter_mult: float | None = None
    anchorage_mm: float | None = None
    anchorage_diameter_mult: float | None = None
    cover_mm: float | None = None
    raw_text: str | None = None


class ReinforcementCandidate(BaseModel):
    id: str
    representation: RepresentationType
    adapter_name: str
    raw_text: str | None = None
    bar_mark: str | None = None
    element_ref: str | None = None
    diameter_mm: float | None = None
    diameter_grade: str | None = None
    quantity: int | None = None
    quantity_expression: str | None = None
    layer_count: int | None = None
    spacing_mm: float | None = None
    spacing_zones_mm: list[float] = Field(default_factory=list)
    stirrup_legs: int | None = None
    role: ReinforcementRole = "unknown"
    placement_zone: PlacementZone = "unknown"
    shape_hint: BarShapeHint = "unknown"
    dimensions_mm: dict[str, float] = Field(default_factory=dict)
    segments_mm: list[float] = Field(default_factory=list)
    segment_angles_deg: list[float] = Field(default_factory=list)
    hook_bend: HookBendSpec | None = None
    lap_anchorage: LapAnchorageSpec | None = None
    anchor_xy_mm: list[float] | None = None
    layer: str = "0"
    status: VerificationStatus = "inferred"
    confidence: float = 0.0
    source_refs: list[SourceReference] = Field(default_factory=list)
    field_status: dict[str, ExtractedFieldProvenance] = Field(default_factory=dict)
    missing_mandatory_fields: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    verification_history: list[AuditEntry] = Field(default_factory=list)
    rejected: bool = False
    rejection_note: str | None = None


class ReconciliationConflict(BaseModel):
    id: str
    conflict_type: ConflictType
    severity: ConflictSeverity
    message: str
    candidate_ids: list[str] = Field(default_factory=list)
    source_uids: list[str] = Field(default_factory=list)
    details: dict[str, Any] = Field(default_factory=dict)
    resolved: bool = False
    resolution_note: str | None = None


class AmbiguousAnnotation(BaseModel):
    uid: str
    layer: str
    entity_type: str
    raw_text: str
    x_mm: float | None = None
    y_mm: float | None = None
    reason: str
    tokens_detected: list[str] = Field(default_factory=list)
    resolved: bool = False
    resolution_note: str | None = None


class GeneralNoteValue(BaseModel):
    key: str
    value: Any
    unit: str | None = None
    raw_text: str
    source_uid: str
    status: VerificationStatus = "confirmed"


class ReinforcementExtractionSummary(BaseModel):
    schema_version: str
    phase: int = 2
    adapters_run: list[str] = Field(default_factory=list)
    candidate_count: int = 0
    conflict_count: int = 0
    unresolved_conflict_count: int = 0
    ambiguous_annotation_count: int = 0
    duplicates_merged_count: int = 0
    mixed_reconciled_count: int = 0
    status_counts: dict[str, int] = Field(default_factory=dict)
    representation_counts: dict[str, int] = Field(default_factory=dict)
    general_notes_count: int = 0
    warnings: list[str] = Field(default_factory=list)


class ReinforcementExtractionReport(BaseModel):
    schema_version: str
    phase: int = 2
    adapters_run: list[str] = Field(default_factory=list)
    candidates: list[ReinforcementCandidate] = Field(default_factory=list)
    conflicts: list[ReconciliationConflict] = Field(default_factory=list)
    ambiguous_annotations: list[AmbiguousAnnotation] = Field(default_factory=list)
    drawing_notes: list[GeneralNoteValue] = Field(default_factory=list)
    duplicates_merged_count: int = 0
    mixed_reconciled_count: int = 0
    status_counts: dict[str, int] = Field(default_factory=dict)
    representation_counts: dict[str, int] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)

    def to_summary(self) -> ReinforcementExtractionSummary:
        return ReinforcementExtractionSummary(
            schema_version=self.schema_version,
            phase=self.phase,
            adapters_run=self.adapters_run,
            candidate_count=len(self.candidates),
            conflict_count=len(self.conflicts),
            unresolved_conflict_count=sum(1 for c in self.conflicts if not c.resolved),
            ambiguous_annotation_count=len(self.ambiguous_annotations),
            duplicates_merged_count=self.duplicates_merged_count,
            mixed_reconciled_count=self.mixed_reconciled_count,
            status_counts=self.status_counts,
            representation_counts=self.representation_counts,
            general_notes_count=len(self.drawing_notes),
            warnings=self.warnings,
        )


class StructuralElement(BaseModel):
    id: str
    mark: str | None = None
    element_type: StructuralElementType
    floor_level: str = "UNASSIGNED"
    floor_status: VerificationStatus = "missing"
    classification_method: ClassificationMethod
    classification_reason: str
    instance_count: int = 1
    instance_count_status: VerificationStatus = "inferred"
    bbox_mm: list[float] | None = None
    dimensions_mm: dict[str, float] = Field(default_factory=dict)
    layer: str = "0"
    status: VerificationStatus = "inferred"
    confidence: float = 0.0
    source_refs: list[SourceReference] = Field(default_factory=list)
    associated_candidate_ids: list[str] = Field(default_factory=list)
    missing_details: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    verification_history: list[AuditEntry] = Field(default_factory=list)


class RebarAssociation(BaseModel):
    candidate_id: str
    element_id: str
    element_mark: str | None = None
    element_type: StructuralElementType
    method: AssociationMethod
    confidence: float
    status: VerificationStatus
    distance_mm: float | None = None
    reason: str
    source_uids: list[str] = Field(default_factory=list)


class ClassificationSummary(BaseModel):
    schema_version: str
    phase: int = 3
    element_count: int = 0
    element_type_counts: dict[str, int] = Field(default_factory=dict)
    floor_counts: dict[str, int] = Field(default_factory=dict)
    associated_candidate_count: int = 0
    unassociated_candidate_count: int = 0
    association_method_counts: dict[str, int] = Field(default_factory=dict)
    status_counts: dict[str, int] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class ClassificationReport(BaseModel):
    schema_version: str
    phase: int = 3
    elements: list[StructuralElement] = Field(default_factory=list)
    associations: list[RebarAssociation] = Field(default_factory=list)
    unassociated_candidate_ids: list[str] = Field(default_factory=list)
    element_type_counts: dict[str, int] = Field(default_factory=dict)
    floor_counts: dict[str, int] = Field(default_factory=dict)
    association_method_counts: dict[str, int] = Field(default_factory=dict)
    status_counts: dict[str, int] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)

    def to_summary(self) -> ClassificationSummary:
        return ClassificationSummary(
            schema_version=self.schema_version,
            phase=self.phase,
            element_count=len(self.elements),
            element_type_counts=self.element_type_counts,
            floor_counts=self.floor_counts,
            associated_candidate_count=len(self.associations),
            unassociated_candidate_count=len(self.unassociated_candidate_ids),
            association_method_counts=self.association_method_counts,
            status_counts=self.status_counts,
            warnings=self.warnings,
        )


class DetailingRuleSet(BaseModel):
    """Explicit engineering detailing rules; never silently invents missing values."""

    rule_set_name: str = "custom"
    code_standard: str = "IS 2502:1961 / IS 456:2000"
    code_edition: str = "IS 2502:1961 (Reaffirmed 1999); IS 456:2000 (4th Rev, Reaffirmed 2021)"
    approved_by_user: bool = False
    weight_divisor: float = Field(default=162.0, gt=0)
    apply_bend_deductions: bool = True
    bend_deduction_d_mult: dict[str, float] = Field(
        default_factory=lambda: {"45": 1.0, "90": 2.0, "135": 3.0, "180": 4.0}
    )
    stirrup_hook_angle_deg: float | None = None
    stirrup_hook_length_d_mult: float | None = None
    stirrup_dim_basis: StirrupDimBasis = "stirrup_outer"
    cover_mm: float | None = Field(default=None, ge=0)
    lap_diameter_mult: float | None = Field(default=None, gt=0)
    ld_diameter_mult: float | None = Field(default=None, gt=0)
    anchorage_diameter_mult: float | None = Field(default=None, gt=0)
    include_development_length: bool = False
    auto_lap_above_stock_length: bool = False
    stock_bar_length_mm: float = Field(default=12000.0, gt=0)
    display_length_dp: int = Field(default=3, ge=0, le=6)
    display_weight_dp: int = Field(default=3, ge=0, le=6)


class BendDetail(BaseModel):
    angle_deg: float
    count: int = 1
    deduction_d_mult: float
    deduction_mm: float


class BarMarkRecord(BaseModel):
    bar_mark: str
    candidate_id: str
    floor: str
    structural_element: StructuralElementType
    element_identification: str
    element_id: str
    element_instance_count: int = 1
    reinforcement_description: str
    diameter_mm: float
    diameter_grade: str | None = None
    bar_shape: CalculatedBarShape
    shape_dimensions_mm: dict[str, float] = Field(default_factory=dict)
    quantity_per_element: int
    quantity: int
    individual_cutting_length_mm: float
    individual_cutting_length_m: float
    total_length_m: float
    unit_weight_kg_per_m: float
    total_weight_kg: float
    bend_geometry: list[BendDetail] = Field(default_factory=list)
    hook_count: int = 0
    hook_angle_deg: float | None = None
    hook_length_mm: float = 0.0
    hook_total_mm: float = 0.0
    lap_count: int = 0
    lap_length_mm: float = 0.0
    lap_total_mm: float = 0.0
    development_length_mm: float = 0.0
    deductions_total_mm: float = 0.0
    allowances_total_mm: float = 0.0
    formula_breakdown: str
    source_refs: list[SourceReference] = Field(default_factory=list)
    verification_status: VerificationStatus
    assumptions: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class SkippedCandidate(BaseModel):
    candidate_id: str
    bar_mark: str | None = None
    element_identification: str | None = None
    reason: str
    missing_fields: list[str] = Field(default_factory=list)


class DiameterSummaryRow(BaseModel):
    diameter_mm: float
    bar_mark_count: int
    total_quantity: int
    total_length_m: float
    unit_weight_kg_per_m: float
    total_weight_kg: float
    total_weight_mt: float
    weight_share_pct: float


class FloorSummaryRow(BaseModel):
    floor: str
    element_count: int
    bar_mark_count: int
    total_quantity: int
    total_length_m: float
    total_weight_kg: float
    total_weight_mt: float
    diameter_breakdown_kg: dict[str, float] = Field(default_factory=dict)


class ElementScheduleRow(BaseModel):
    element_id: str
    element_identification: str
    structural_element: StructuralElementType
    floor: str
    instance_count: int
    bar_mark_count: int
    total_quantity: int
    total_length_m: float
    total_weight_kg: float
    diameter_breakdown_kg: dict[str, float] = Field(default_factory=dict)
    bar_marks: list[str] = Field(default_factory=list)


class ProcurementSummaryRow(BaseModel):
    diameter_mm: float
    installed_total_length_m: float
    installed_total_weight_kg: float
    installed_total_weight_mt: float
    stock_length_m: float
    theoretical_stock_bars_note: str


class BuildingBBSSummary(BaseModel):
    element_count: int
    bar_mark_count: int
    total_quantity: int
    total_length_m: float
    total_weight_kg: float
    total_weight_mt: float
    skipped_candidate_count: int = 0
    is_preliminary: bool = False
    code_standard: str
    code_edition: str


class BBSScheduleSummary(BaseModel):
    schema_version: str
    phase: int = 5
    calculated_at: str
    is_preliminary: bool = False
    code_standard: str
    code_edition: str
    bar_mark_count: int = 0
    skipped_candidate_count: int = 0
    total_length_m: float = 0.0
    total_weight_kg: float = 0.0
    total_weight_mt: float = 0.0
    warnings: list[str] = Field(default_factory=list)


class BBSScheduleReport(BaseModel):
    schema_version: str
    phase: int = 5
    project_id: str
    project_name: str
    file_name: str
    calculated_at: str
    is_preliminary: bool = False
    rules_applied: DetailingRuleSet
    assumptions: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    complete_building_bbs: BuildingBBSSummary
    floor_wise_bbs: list[FloorSummaryRow] = Field(default_factory=list)
    element_wise_bbs: list[ElementScheduleRow] = Field(default_factory=list)
    bar_mark_schedule: list[BarMarkRecord] = Field(default_factory=list)
    diameter_wise_summary: list[DiameterSummaryRow] = Field(default_factory=list)
    procurement_summary: list[ProcurementSummaryRow] = Field(default_factory=list)
    skipped_candidates: list[SkippedCandidate] = Field(default_factory=list)

    def to_summary(self) -> BBSScheduleSummary:
        return BBSScheduleSummary(
            schema_version=self.schema_version,
            phase=self.phase,
            calculated_at=self.calculated_at,
            is_preliminary=self.is_preliminary,
            code_standard=self.rules_applied.code_standard,
            code_edition=self.rules_applied.code_edition,
            bar_mark_count=self.complete_building_bbs.bar_mark_count,
            skipped_candidate_count=self.complete_building_bbs.skipped_candidate_count,
            total_length_m=self.complete_building_bbs.total_length_m,
            total_weight_kg=self.complete_building_bbs.total_weight_kg,
            total_weight_mt=self.complete_building_bbs.total_weight_mt,
            warnings=self.warnings,
        )


class BBSCalculateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rules: DetailingRuleSet | None = None
    use_is_code_preset: bool = False
    allow_preliminary: bool = False
    note: str | None = None


class CutPiece(BaseModel):
    bar_mark: str
    element_identification: str
    length_m: float


class CuttingPattern(BaseModel):
    pattern_id: str
    cuts: list[CutPiece] = Field(default_factory=list)
    cut_lengths_m: list[float] = Field(default_factory=list)
    repeat_count: int = 1
    used_length_m: float
    kerf_loss_m: float = 0.0
    leftover_length_m: float
    efficiency_pct: float


class OversizedBarWarning(BaseModel):
    bar_mark: str
    element_identification: str
    diameter_mm: float
    quantity: int
    cutting_length_m: float
    stock_length_m: float
    reason: str


class DiameterOptimizationResult(BaseModel):
    diameter_mm: float
    stock_length_m: float
    kerf_mm: float = 0.0
    piece_count: int
    stock_bars_required: int
    total_installed_length_m: float
    total_kerf_loss_m: float = 0.0
    total_purchased_length_m: float
    total_leftover_length_m: float
    theoretical_wastage_pct: float
    unit_weight_kg_per_m: float
    total_installed_weight_kg: float
    total_purchased_weight_kg: float
    total_wastage_weight_kg: float
    leftover_pieces_m: list[float] = Field(default_factory=list)
    patterns: list[CuttingPattern] = Field(default_factory=list)


class StockOptimizationSummary(BaseModel):
    schema_version: str
    phase: int = 7
    optimized_at: str
    default_stock_length_m: float
    kerf_mm: float = 0.0
    total_stock_bars_required: int = 0
    total_installed_weight_kg: float = 0.0
    total_purchased_weight_kg: float = 0.0
    total_wastage_weight_kg: float = 0.0
    overall_wastage_pct: float = 0.0
    oversized_bar_count: int = 0


class StockOptimizationReport(BaseModel):
    schema_version: str
    phase: int = 7
    project_id: str
    optimized_at: str
    note: str = (
        "Theoretical procurement stock-length optimisation — strictly SEPARATE from "
        "actual installed reinforcement weight in the BBS schedule."
    )
    default_stock_length_m: float
    per_diameter_stock_length_m: dict[str, float] = Field(default_factory=dict)
    kerf_mm: float = 0.0
    by_diameter: list[DiameterOptimizationResult] = Field(default_factory=list)
    oversized_bars: list[OversizedBarWarning] = Field(default_factory=list)
    total_stock_bars_required: int = 0
    total_installed_length_m: float = 0.0
    total_purchased_length_m: float = 0.0
    total_leftover_length_m: float = 0.0
    total_installed_weight_kg: float = 0.0
    total_purchased_weight_kg: float = 0.0
    total_wastage_weight_kg: float = 0.0
    overall_wastage_pct: float = 0.0
    warnings: list[str] = Field(default_factory=list)

    def to_summary(self) -> StockOptimizationSummary:
        return StockOptimizationSummary(
            schema_version=self.schema_version,
            phase=self.phase,
            optimized_at=self.optimized_at,
            default_stock_length_m=self.default_stock_length_m,
            kerf_mm=self.kerf_mm,
            total_stock_bars_required=self.total_stock_bars_required,
            total_installed_weight_kg=self.total_installed_weight_kg,
            total_purchased_weight_kg=self.total_purchased_weight_kg,
            total_wastage_weight_kg=self.total_wastage_weight_kg,
            overall_wastage_pct=self.overall_wastage_pct,
            oversized_bar_count=len(self.oversized_bars),
        )


class BBSOptimizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stock_length_m: float = Field(default=12.0, gt=0)
    per_diameter_stock_length_m: dict[str, float] = Field(default_factory=dict)
    kerf_mm: float = Field(default=0.0, ge=0, le=50.0)
    note: str | None = None


class BBSProject(BaseModel):
    id: str
    name: str
    file_name: str
    file_sha256: str
    file_size_bytes: int
    phase: int = 7
    status: Literal["inventory_ready", "review_required", "approved"] = "inventory_ready"
    created_at: str
    updated_at: str
    created_by: str = "anonymous"
    unit_override: str | None = None
    scale_override: float = 1.0
    notes: str = ""
    metadata: dict[str, Any] = Field(default_factory=dict)
    inventory_summary: DXFInventorySummary
    extraction_summary: ReinforcementExtractionSummary | None = None
    classification_summary: ClassificationSummary | None = None
    schedule_summary: BBSScheduleSummary | None = None
    optimization_summary: StockOptimizationSummary | None = None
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
    rebar_candidate_count: int = 0
    conflict_count: int = 0
    structural_element_count: int = 0


class BBSProjectListResponse(BaseModel):
    projects: list[BBSProjectListItem]


class ApprovalBlocker(BaseModel):
    code: str
    category: Literal["units", "conflict", "candidate", "association", "element", "ambiguous"]
    message: str
    target_ids: list[str] = Field(default_factory=list)


class ApprovalReadiness(BaseModel):
    can_approve: bool
    blocker_count: int = 0
    blockers: list[ApprovalBlocker] = Field(default_factory=list)
    confirmed_candidate_count: int = 0
    inferred_candidate_count: int = 0
    missing_candidate_count: int = 0
    rejected_candidate_count: int = 0


class CandidateUpdatePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    bar_mark: str | None = None
    element_ref: str | None = None
    element_id: str | None = None
    diameter_mm: float | None = Field(default=None, gt=0)
    diameter_grade: str | None = None
    quantity: int | None = Field(default=None, gt=0)
    spacing_mm: float | None = Field(default=None, gt=0)
    stirrup_legs: int | None = Field(default=None, gt=0)
    role: ReinforcementRole | None = None
    placement_zone: PlacementZone | None = None
    shape_hint: BarShapeHint | None = None
    dimensions_mm: dict[str, float] | None = None
    segments_mm: list[float] | None = None
    hook_bend: HookBendSpec | None = None
    lap_anchorage: LapAnchorageSpec | None = None
    status: VerificationStatus | None = None
    note: str | None = None


class ManualCandidateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    element_id: str | None = None
    element_ref: str | None = None
    bar_mark: str | None = None
    diameter_mm: float = Field(gt=0)
    diameter_grade: str | None = "Fe500"
    quantity: int | None = Field(default=None, gt=0)
    spacing_mm: float | None = Field(default=None, gt=0)
    stirrup_legs: int | None = Field(default=None, gt=0)
    role: ReinforcementRole = "main"
    placement_zone: PlacementZone = "unknown"
    shape_hint: BarShapeHint = "straight"
    dimensions_mm: dict[str, float] = Field(default_factory=dict)
    segments_mm: list[float] = Field(default_factory=list)
    hook_bend: HookBendSpec | None = None
    lap_anchorage: LapAnchorageSpec | None = None
    layer: str = "MANUAL"
    note: str = "Manually added reinforcement entry."


class CandidateActionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    action: Literal["approve", "reject", "restore", "mark_missing"]
    note: str | None = None


class ElementUpdatePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    mark: str | None = None
    element_type: StructuralElementType | None = None
    floor_level: str | None = None
    instance_count: int | None = Field(default=None, gt=0)
    dimensions_mm: dict[str, float] | None = None
    status: VerificationStatus | None = None
    note: str | None = None


class ConflictResolutionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    resolved: bool = True
    resolution_note: str | None = None


class AmbiguousResolutionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    uid: str
    resolved: bool = True
    resolution_note: str | None = None


class BBSAnalyzeResponse(BaseModel):
    project: BBSProject
    inventory_summary: DXFInventorySummary
    layers: list[LayerInfo]
    blocks: list[BlockDefinitionInfo]
    repeated_patterns: list[RepeatedPatternInfo]
    text_preview: list[dict[str, Any]]
    extraction_summary: ReinforcementExtractionSummary | None = None
    extraction: ReinforcementExtractionReport | None = None
    classification_summary: ClassificationSummary | None = None
    classification: ClassificationReport | None = None
    approval_readiness: ApprovalReadiness | None = None
    entities: list[EntityRecord] | None = None


class BBSProjectResponse(BaseModel):
    project: BBSProject
    inventory_summary: DXFInventorySummary
    layers: list[LayerInfo]
    blocks: list[BlockDefinitionInfo]
    repeated_patterns: list[RepeatedPatternInfo]
    text_preview: list[dict[str, Any]]
    extraction_summary: ReinforcementExtractionSummary | None = None
    extraction: ReinforcementExtractionReport | None = None
    classification_summary: ClassificationSummary | None = None
    classification: ClassificationReport | None = None
    approval_readiness: ApprovalReadiness | None = None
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
    status: Literal["inventory_ready", "review_required", "approved"] | None = None
    candidate_updates: list[CandidateUpdatePatch] | None = None
    manual_candidates: list[ManualCandidateInput] | None = None
    candidate_actions: list[CandidateActionInput] | None = None
    element_updates: list[ElementUpdatePatch] | None = None
    conflict_resolutions: list[ConflictResolutionInput] | None = None
    ambiguous_resolutions: list[AmbiguousResolutionInput] | None = None
