"""Built-in deterministic, consultant-independent BBS recognition adapters."""
from __future__ import annotations

from bbs.adapters.base import AdapterCandidate, AdapterRegistry
from bbs.geometry_rebar_recognizer import recognize_inventory_geometry_reinforcement
from bbs.models import DXFInventory
from bbs.text_rebar_parser import parse_inventory_text_reinforcement


class GenericTextRebarAdapter:
    """Extracts reinforcement candidates from TEXT, MTEXT, ATTRIB, and DIMENSION overrides."""

    name = "generic_text_rebar"
    priority = 10

    def can_handle(self, inventory: DXFInventory) -> bool:
        return any(
            e.entity_type in ("TEXT", "MTEXT", "INSERT", "DIMENSION")
            for e in inventory.entities
            if e.space in ("model", "block_instance")
        )

    def extract(self, inventory: DXFInventory) -> list[AdapterCandidate]:
        cands, ambiguous = parse_inventory_text_reinforcement(
            inventory, adapter_name=self.name
        )
        out: list[AdapterCandidate] = [
            AdapterCandidate(
                adapter_name=self.name,
                kind="reinforcement_candidate",
                payload={"candidate": c.model_dump()},
                confidence=c.confidence,
                source_uids=[r.uid for r in c.source_refs],
            )
            for c in cands
        ]
        out.extend(
            AdapterCandidate(
                adapter_name=self.name,
                kind="ambiguous_annotation",
                payload={"annotation": a.model_dump()},
                confidence=0.0,
                source_uids=[a.uid],
            )
            for a in ambiguous
        )
        return out


class GenericGeometryRebarAdapter:
    """Extracts reinforcement candidates from layer-independent DXF geometry signatures."""

    name = "generic_geometry_rebar"
    priority = 20

    def can_handle(self, inventory: DXFInventory) -> bool:
        if inventory.units.effective_unit_to_mm is None:
            return False
        return any(
            e.entity_type in ("LINE", "LWPOLYLINE", "POLYLINE", "CIRCLE")
            for e in inventory.entities
            if e.space in ("model", "block_instance")
        )

    def extract(self, inventory: DXFInventory) -> list[AdapterCandidate]:
        cands = recognize_inventory_geometry_reinforcement(
            inventory, adapter_name=self.name
        )
        return [
            AdapterCandidate(
                adapter_name=self.name,
                kind="reinforcement_candidate",
                payload={"candidate": c.model_dump()},
                confidence=c.confidence,
                source_uids=[r.uid for r in c.source_refs],
            )
            for c in cands
        ]


def create_default_adapter_registry() -> AdapterRegistry:
    """Return a fresh registry populated with the built-in deterministic adapters."""
    registry = AdapterRegistry()
    registry.register(GenericTextRebarAdapter())
    registry.register(GenericGeometryRebarAdapter())
    return registry
