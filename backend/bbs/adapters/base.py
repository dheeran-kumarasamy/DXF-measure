"""Consultant-independent parser/recognition adapter protocol and registry.

Phase 1 provides the extension seam so later phases (Phase 2/3) can register
consultant-specific text, layer, block, or graphical reinforcement conventions
without modifying the core inventory or engineering calculation engines.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

from bbs.models import DXFInventory


@dataclass
class AdapterCandidate:
    """Generic output slot populated by Phase 2/3 adapters."""
    adapter_name: str
    kind: str
    payload: dict[str, Any] = field(default_factory=dict)
    confidence: float = 0.0
    source_uids: list[str] = field(default_factory=list)


class BBSRecognitionAdapter(Protocol):
    """Contract implemented by pluggable consultant/convention adapters."""

    name: str
    priority: int

    def can_handle(self, inventory: DXFInventory) -> bool: ...

    def extract(self, inventory: DXFInventory) -> list[AdapterCandidate]: ...


class AdapterRegistry:
    """Ordered registry of recognition adapters (deterministic priority first)."""

    def __init__(self) -> None:
        self._adapters: list[BBSRecognitionAdapter] = []

    def register(self, adapter: BBSRecognitionAdapter) -> None:
        self._adapters = [a for a in self._adapters if a.name != adapter.name]
        self._adapters.append(adapter)
        self._adapters.sort(key=lambda a: (a.priority, a.name))

    def list_adapters(self) -> list[str]:
        return [a.name for a in self._adapters]

    def run_all(self, inventory: DXFInventory) -> list[AdapterCandidate]:
        results: list[AdapterCandidate] = []
        for adapter in self._adapters:
            if adapter.can_handle(inventory):
                results.extend(adapter.extract(inventory))
        return results


default_adapter_registry = AdapterRegistry()
