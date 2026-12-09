from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from material_profile import match_profile_candidates


@dataclass
class ClassificationResult:
    material_name: str | None
    confidence: Literal["profile_unique", "profile_ambiguous", "thickness_only", "unclassified"]
    candidates: list[str]
    positional_hint: str | None
    thickness_source: Literal["geometry", "default"]


class ClassificationEngine:
    """
    Priority chain classifier.

    Mirrors the existing project behavior while centralizing decisions used by
    walls/columns/openings where material labels are required.
    """

    def __init__(self, profile: dict | None):
        self.profile = profile

    def _positional_hint(self, positional_context, _matches) -> str | None:
        if positional_context is None:
            return None
        return positional_context.get("hint")

    def _resolve_by_position(self, matches, positional_context):
        if not matches:
            return None
        if positional_context is None:
            return matches[0]
        preferred_role = positional_context.get("preferred_role")
        if preferred_role:
            for m in matches:
                if m.get("role") == preferred_role:
                    return m
        return matches[0]

    def classify(
        self,
        measured_thickness_mm: float,
        effective_hatch_angle: float | None,
        hatch_pattern: str | None,
        positional_context: dict | None,
        thickness_source: Literal["geometry", "default"],
    ) -> ClassificationResult:
        if self.profile and hatch_pattern:
            matches = match_profile_candidates(
                pattern=hatch_pattern,
                angle=effective_hatch_angle,
                thickness_mm=measured_thickness_mm,
                profile=self.profile,
                tolerance_mm=5.0,
            )
            if len(matches) == 1:
                return ClassificationResult(
                    material_name=matches[0].get("name"),
                    confidence="profile_unique",
                    candidates=[],
                    positional_hint=None,
                    thickness_source=thickness_source,
                )

            if len(matches) > 1:
                hint = self._positional_hint(positional_context, matches)
                best = self._resolve_by_position(matches, positional_context)
                return ClassificationResult(
                    material_name=best.get("name") if best else None,
                    confidence="profile_ambiguous",
                    candidates=[m.get("name") for m in matches if m.get("name")],
                    positional_hint=hint,
                    thickness_source=thickness_source,
                )

        if self.profile:
            return ClassificationResult(
                material_name=f"{round(measured_thickness_mm)} mm wall (material not classified — no legend/profile match)",
                confidence="thickness_only",
                candidates=[],
                positional_hint=None,
                thickness_source=thickness_source,
            )

        return ClassificationResult(
            material_name=None,
            confidence="unclassified",
            candidates=[],
            positional_hint=None,
            thickness_source=thickness_source,
        )
