"""Recognition adapter plugin namespace for consultant-independent BBS parsing."""
from bbs.adapters.base import AdapterCandidate, AdapterRegistry, BBSRecognitionAdapter, default_adapter_registry

__all__ = [
    "AdapterCandidate",
    "AdapterRegistry",
    "BBSRecognitionAdapter",
    "default_adapter_registry",
]
