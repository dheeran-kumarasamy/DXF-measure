"""Recognition adapter plugin namespace for consultant-independent BBS parsing."""
from bbs.adapters.base import (
    AdapterCandidate,
    AdapterRegistry,
    BBSRecognitionAdapter,
    default_adapter_registry,
)
from bbs.adapters.builtin import (
    GenericGeometryRebarAdapter,
    GenericTextRebarAdapter,
    create_default_adapter_registry,
)

__all__ = [
    "AdapterCandidate",
    "AdapterRegistry",
    "BBSRecognitionAdapter",
    "GenericGeometryRebarAdapter",
    "GenericTextRebarAdapter",
    "create_default_adapter_registry",
    "default_adapter_registry",
]
