"""Bar Bending Schedule (BBS) module for DXF Measure.

Architecture invariant:
  1. Extraction & Inventory (Phase 1-3): pure DXF parsing, unit/coordinate
     normalisation, annotation parsing, graphical recognition, classification,
     and element association. Zero assumed layer names or single annotation format.
  2. Verification State (Phase 4): Confirmed / Inferred / Missing statuses with
     immutable source traceability and audit history.
  3. Engineering Calculation Engine (Phase 5): deterministic IS 2502 / IS 456
     bar shapes, cutting lengths, and steel weights. Never uses AI for quantities.
  4. Reporting & Procurement Optimisation (Phase 6-7): multi-sheet Excel, PDF,
     and optional stock-length cutting optimisation kept strictly separate from
     installed reinforcement weights.

Currently implemented:
  Phase 1 — DXF inventory, entity extraction, layer/block analysis, unit and
            coordinate normalisation, repeated-pattern indexing, adapter
            skeleton, file-based project persistence, and Phase 1 API routes.
  Phase 2 — Consultant-independent deterministic text & graphical reinforcement
            extraction, built-in adapter registration, general note capture,
            ambiguous annotation quarantine, duplicate detection, and
            text-to-geometry reconciliation with full source traceability.
  Phase 3 — Layer-independent structural element classification (footings,
            columns, beams, plinth beams, slabs, staircases, retaining walls,
            other), floor-level detection, and deterministic reinforcement-to-
            element association with provenance and unassociated tracking.
  Phase 4 — Verification mutations (edit candidates/elements, manual entry,
            approve/reject, conflict & ambiguous-note resolution), strict
            approval gating, and interactive DXF review UI.
  Phase 5 — Independent deterministic engineering calculation engine aligned
            with IS 2502:1961 / IS 456:2000, full-precision cutting length &
            d²/162 weight calculations, all 6 BBS report views (A–F), and
            POST /bbs/projects/{id}/calculate + GET /bbs/projects/{id}/schedule.
  Phase 6 — Multi-sheet Excel (openpyxl) and vector-sketch PDF (PyMuPDF) BBS
            exports covering all report views (A–F) with zero new dependencies.
  Phase 7 — Optional deterministic 1D stock-length cutting optimisation by bar
            diameter (configurable stock length, kerf, leftovers, wastage %),
            strictly separated from installed reinforcement weights.
"""
from __future__ import annotations

BBS_SCHEMA_VERSION = "bbs-2026-12.phase7"
BBS_CURRENT_PHASE = 7

__all__ = ["BBS_SCHEMA_VERSION", "BBS_CURRENT_PHASE"]
