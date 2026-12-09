import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from classification_engine import ClassificationEngine
from material_profile import DEFAULT_PROFILE


def test_confidence_profile_unique():
    engine = ClassificationEngine(DEFAULT_PROFILE)
    result = engine.classify(
        measured_thickness_mm=229.0,
        effective_hatch_angle=0.0,
        hatch_pattern="ANSI32",
        positional_context=None,
        thickness_source="geometry",
    )
    assert result.confidence == "profile_unique"
    assert result.material_name == "Brickwall"


def test_confidence_profile_ambiguous():
    profile = {
        "materials": [
            {"name": "W1", "pattern": "X", "angle": 0, "thickness_mm": 200, "role": "wall"},
            {"name": "W2", "pattern": "X", "angle": 0, "thickness_mm": 200, "role": "wall"},
        ]
    }
    engine = ClassificationEngine(profile)
    result = engine.classify(
        measured_thickness_mm=200.0,
        effective_hatch_angle=0.0,
        hatch_pattern="X",
        positional_context=None,
        thickness_source="geometry",
    )
    assert result.confidence == "profile_ambiguous"
    assert set(result.candidates) == {"W1", "W2"}


def test_confidence_thickness_only():
    engine = ClassificationEngine(DEFAULT_PROFILE)
    result = engine.classify(
        measured_thickness_mm=245.0,
        effective_hatch_angle=None,
        hatch_pattern=None,
        positional_context=None,
        thickness_source="default",
    )
    assert result.confidence == "thickness_only"
    assert result.material_name is not None


def test_confidence_unclassified():
    engine = ClassificationEngine(None)
    result = engine.classify(
        measured_thickness_mm=245.0,
        effective_hatch_angle=None,
        hatch_pattern=None,
        positional_context=None,
        thickness_source="geometry",
    )
    assert result.confidence == "unclassified"
    assert result.material_name is None


def test_ansi31_dual_use_angles():
    engine = ClassificationEngine(DEFAULT_PROFILE)

    flat = engine.classify(
        measured_thickness_mm=229.0,
        effective_hatch_angle=0.0,
        hatch_pattern="ANSI31",
        positional_context={"preferred_role": "wall"},
        thickness_source="geometry",
    )
    steep_90 = engine.classify(
        measured_thickness_mm=229.0,
        effective_hatch_angle=90.0,
        hatch_pattern="ANSI31",
        positional_context={"preferred_role": "column"},
        thickness_source="geometry",
    )
    steep_965 = engine.classify(
        measured_thickness_mm=229.0,
        effective_hatch_angle=96.5,
        hatch_pattern="ANSI31",
        positional_context={"preferred_role": "column"},
        thickness_source="geometry",
    )

    assert flat.material_name == "Compound Wall"
    assert steep_90.material_name == "RC Column"
    assert steep_965.material_name == "RC Column"
