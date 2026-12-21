"""Optional 1D stock-length cutting-pattern optimiser (BBS Phase 7).

Separates theoretical procurement quantities (number of standard stock bars,
cutting patterns, leftovers, and theoretical wastage) completely from actual
installed reinforcement weight reported in `BBSScheduleReport`.

Algorithm:
  Deterministic pattern-fill cutting optimiser (exact zero/minimal-waste
  per-bar subset packing anchored on the longest remaining piece, with Best-Fit
  Decreasing fallback for very large distinct-length sets), grouped by bar
  diameter with configurable standard stock lengths (default 12 m) and optional
  saw-kerf loss (default 0 mm). Identical cutting patterns are grouped with
  `repeat_count`. Bars exceeding the stock length are NEVER truncated or
  silently dropped; they are surfaced in `oversized_bars` with an explicit
  lap-splice notice.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone

from bbs import BBS_SCHEMA_VERSION
from bbs.engineering import steel_weight_kg, unit_weight_kg_per_m
from bbs.errors import BBSError
from bbs.models import (
    BBSScheduleReport,
    CutPiece,
    CuttingPattern,
    DiameterOptimizationResult,
    OversizedBarWarning,
    StockOptimizationReport,
)


def _lookup_stock_length_m(
    dia: float,
    default_stock_m: float,
    per_dia: dict[str, float],
) -> float:
    for k, v in per_dia.items():
        try:
            if abs(float(k) - dia) < 0.05:
                val = float(v)
                if val <= 0:
                    raise BBSError(
                        422,
                        "bbs_invalid_stock_length",
                        f"Stock length for diameter {dia:g} mm must be positive.",
                    )
                return val
        except ValueError:
            continue
    return float(default_stock_m)


def _pack_bfd(
    pieces: list[CutPiece],
    stock_m: float,
    kerf_m: float,
) -> list[tuple[list[CutPiece], float, float]]:
    """Best-Fit Decreasing bin packing fallback for very large distinct-length sets."""
    sorted_pieces = sorted(pieces, key=lambda p: (-p.length_m, p.bar_mark, p.element_identification))
    bins: list[tuple[list[CutPiece], float, float]] = []
    for piece in sorted_pieces:
        best_idx: int | None = None
        best_rem = float("inf")
        for idx, (cuts, used_m, k_loss_m) in enumerate(bins):
            extra_kerf = kerf_m if cuts else 0.0
            rem = stock_m - (used_m + k_loss_m + extra_kerf + piece.length_m)
            if rem >= -1e-9 and rem < best_rem:
                best_rem = rem
                best_idx = idx
        if best_idx is None:
            bins.append(([piece], piece.length_m, 0.0))
        else:
            cuts, used_m, k_loss_m = bins[best_idx]
            bins[best_idx] = (cuts + [piece], used_m + piece.length_m, k_loss_m + (kerf_m if cuts else 0.0))
    return bins


def _pack_cutting_stock(
    pieces: list[CutPiece],
    stock_m: float,
    kerf_m: float,
) -> list[tuple[list[CutPiece], float, float]]:
    """Fill each bar with minimum waste anchored on longest piece; BFD fallback if large."""
    # Group identical rounded lengths (mm) for compact histogram search
    buckets: dict[int, list[CutPiece]] = defaultdict(list)
    for p in sorted(pieces, key=lambda item: (-item.length_m, item.bar_mark, item.element_identification)):
        key_mm = int(round(p.length_m * 1000.0))
        buckets[key_mm].append(p)

    # Fall back to standard BFD when distinct length count is very large
    if len(buckets) > 40 or len(pieces) > 1000:
        return _pack_bfd(pieces, stock_m, kerf_m)

    lens_desc = sorted(buckets.keys(), reverse=True)
    counts = [len(buckets[k]) for k in lens_desc]
    stock_eff_mm = int(round((stock_m + 1e-9) * 1000.0))
    kerf_eff_mm = int(round(kerf_m * 1000.0))
    bins: list[tuple[list[CutPiece], float, float]] = []

    def _find_best_combo(rem_mm: int, avail: list[int], budget: int = 8000) -> list[int] | None:
        best_rem = rem_mm
        best_pick: list[int] = []
        nodes = 0
        n = len(lens_desc)

        def _dfs(idx: int, cur_rem: int, chosen: list[int]) -> bool:
            nonlocal best_rem, best_pick, nodes
            nodes += 1
            if cur_rem < best_rem:
                best_rem = cur_rem
                best_pick = chosen.copy()
                if best_rem <= 1:  # exact fit within 1 mm
                    return True
            if nodes >= budget or idx >= n:
                return False
            piece_mm = lens_desc[idx]
            step_mm = piece_mm + kerf_eff_mm
            max_take = min(avail[idx], cur_rem // step_mm if step_mm > 0 else 0)
            for take in range(max_take, -1, -1):
                if take > 0:
                    chosen.extend([idx] * take)
                found = _dfs(idx + 1, cur_rem - take * step_mm, chosen)
                if take > 0:
                    del chosen[-take:]
                if found:
                    return True
                if nodes >= budget:
                    return False
            return False

        _dfs(0, rem_mm, [])
        return best_pick

    while any(c > 0 for c in counts):
        # Always anchor a new bar on the longest remaining piece
        anchor_idx = next(i for i, c in enumerate(counts) if c > 0)
        counts[anchor_idx] -= 1
        anchor_piece = buckets[lens_desc[anchor_idx]].pop(0)
        cuts = [anchor_piece]
        used_m = anchor_piece.length_m
        k_loss_m = 0.0
        rem_mm = stock_eff_mm - int(round(anchor_piece.length_m * 1000.0))

        extra_idxs = _find_best_combo(rem_mm, counts) or []
        for idx in extra_idxs:
            if counts[idx] <= 0:
                continue
            p = buckets[lens_desc[idx]][0]
            needed_m = used_m + k_loss_m + kerf_m + p.length_m
            if needed_m > stock_m + 1e-9:
                continue
            counts[idx] -= 1
            buckets[lens_desc[idx]].pop(0)
            cuts.append(p)
            used_m += p.length_m
            k_loss_m += kerf_m

        bins.append((cuts, used_m, k_loss_m))

    return bins


def optimize_stock_lengths(
    schedule: BBSScheduleReport,
    *,
    stock_length_m: float = 12.0,
    per_diameter_stock_length_m: dict[str, float] | None = None,
    kerf_mm: float = 0.0,
    optimized_at: str | None = None,
) -> StockOptimizationReport:
    """Compute diameter-wise cutting-stock optimisation WITHOUT mutating `schedule`."""
    if stock_length_m <= 0:
        raise BBSError(422, "bbs_invalid_stock_length", "stock_length_m must be positive.")
    if kerf_mm < 0:
        raise BBSError(422, "bbs_invalid_kerf", "kerf_mm cannot be negative.")

    per_dia = dict(per_diameter_stock_length_m or {})
    kerf_m = float(kerf_mm) / 1000.0
    divisor = float(schedule.rules_applied.weight_divisor or 162.0)
    now = optimized_at or datetime.now(timezone.utc).isoformat()

    pieces_by_dia: dict[float, list[CutPiece]] = defaultdict(list)
    oversized: list[OversizedBarWarning] = []
    warnings: list[str] = []

    for rec in schedule.bar_mark_schedule:
        d = float(rec.diameter_mm)
        s_len = _lookup_stock_length_m(d, stock_length_m, per_dia)
        cut_m = float(rec.individual_cutting_length_m)
        if cut_m > s_len + 1e-9:
            oversized.append(
                OversizedBarWarning(
                    bar_mark=rec.bar_mark,
                    element_identification=rec.element_identification,
                    diameter_mm=d,
                    quantity=rec.quantity,
                    cutting_length_m=cut_m,
                    stock_length_m=s_len,
                    reason=(
                        f"Bar cutting length ({cut_m:.3f} m) exceeds stock bar length "
                        f"({s_len:g} m). Enable lap splicing in Phase 5 rules or supply a longer stock bar."
                    ),
                )
            )
            continue
        piece = CutPiece(
            bar_mark=rec.bar_mark,
            element_identification=rec.element_identification,
            length_m=cut_m,
        )
        for _ in range(rec.quantity):
            pieces_by_dia[d].append(piece)

    if oversized:
        warnings.append(
            f"{len(oversized)} bar mark(s) exceed configured stock length and were excluded from cutting-stock packing."
        )

    dia_results: list[DiameterOptimizationResult] = []
    tot_bars = 0
    tot_inst_len = 0.0
    tot_purch_len = 0.0
    tot_left_len = 0.0
    tot_inst_wt = 0.0
    tot_purch_wt = 0.0
    tot_waste_wt = 0.0

    for d in sorted(pieces_by_dia.keys()):
        s_len = _lookup_stock_length_m(d, stock_length_m, per_dia)
        pieces = pieces_by_dia[d]
        packed_bins = _pack_cutting_stock(pieces, s_len, kerf_m)

        # Group identical cutting patterns (matching rounded length signature)
        grouped: dict[tuple[float, ...], dict] = {}
        leftovers: list[float] = []
        d_inst_len = 0.0
        d_kerf_len = 0.0
        d_left_len = 0.0

        for cuts, used_m, k_loss_m in packed_bins:
            left_m = max(0.0, s_len - used_m - k_loss_m)
            leftovers.append(left_m)
            d_inst_len += used_m
            d_kerf_len += k_loss_m
            d_left_len += left_m
            sig = tuple(round(c.length_m, 4) for c in cuts)
            if sig not in grouped:
                eff = (used_m / s_len * 100.0) if s_len > 0 else 0.0
                grouped[sig] = {
                    "cuts": cuts,
                    "cut_lengths_m": [c.length_m for c in cuts],
                    "repeat_count": 1,
                    "used_length_m": used_m,
                    "kerf_loss_m": k_loss_m,
                    "leftover_length_m": left_m,
                    "efficiency_pct": eff,
                }
            else:
                grouped[sig]["repeat_count"] += 1

        patterns: list[CuttingPattern] = []
        for idx, (_sig, pdata) in enumerate(
            sorted(grouped.items(), key=lambda kv: (-kv[1]["repeat_count"], kv[1]["leftover_length_m"])),
            start=1,
        ):
            patterns.append(
                CuttingPattern(
                    pattern_id=f"P-{d:g}-{idx:02d}",
                    cuts=pdata["cuts"],
                    cut_lengths_m=pdata["cut_lengths_m"],
                    repeat_count=pdata["repeat_count"],
                    used_length_m=pdata["used_length_m"],
                    kerf_loss_m=pdata["kerf_loss_m"],
                    leftover_length_m=pdata["leftover_length_m"],
                    efficiency_pct=pdata["efficiency_pct"],
                )
            )

        bars_req = len(packed_bins)
        d_purch_len = bars_req * s_len
        d_waste_len = max(0.0, d_purch_len - d_inst_len)
        wastage_pct = (d_waste_len / d_purch_len * 100.0) if d_purch_len > 0 else 0.0
        u_wt = unit_weight_kg_per_m(d, divisor=divisor)
        d_inst_wt = steel_weight_kg(d, d_inst_len, divisor=divisor)
        d_purch_wt = steel_weight_kg(d, d_purch_len, divisor=divisor)
        d_waste_wt = steel_weight_kg(d, d_waste_len, divisor=divisor)

        dia_results.append(
            DiameterOptimizationResult(
                diameter_mm=d,
                stock_length_m=s_len,
                kerf_mm=float(kerf_mm),
                piece_count=len(pieces),
                stock_bars_required=bars_req,
                total_installed_length_m=d_inst_len,
                total_kerf_loss_m=d_kerf_len,
                total_purchased_length_m=d_purch_len,
                total_leftover_length_m=d_left_len,
                theoretical_wastage_pct=wastage_pct,
                unit_weight_kg_per_m=u_wt,
                total_installed_weight_kg=d_inst_wt,
                total_purchased_weight_kg=d_purch_wt,
                total_wastage_weight_kg=d_waste_wt,
                leftover_pieces_m=sorted(leftovers, reverse=True),
                patterns=patterns,
            )
        )

        tot_bars += bars_req
        tot_inst_len += d_inst_len
        tot_purch_len += d_purch_len
        tot_left_len += d_left_len
        tot_inst_wt += d_inst_wt
        tot_purch_wt += d_purch_wt
        tot_waste_wt += d_waste_wt

    overall_wastage_pct = (
        ((tot_purch_len - tot_inst_len) / tot_purch_len) * 100.0 if tot_purch_len > 0 else 0.0
    )

    return StockOptimizationReport(
        schema_version=BBS_SCHEMA_VERSION,
        phase=7,
        project_id=schedule.project_id,
        optimized_at=now,
        default_stock_length_m=float(stock_length_m),
        per_diameter_stock_length_m=per_dia,
        kerf_mm=float(kerf_mm),
        by_diameter=dia_results,
        oversized_bars=oversized,
        total_stock_bars_required=tot_bars,
        total_installed_length_m=tot_inst_len,
        total_purchased_length_m=tot_purch_len,
        total_leftover_length_m=tot_left_len,
        total_installed_weight_kg=tot_inst_wt,
        total_purchased_weight_kg=tot_purch_wt,
        total_wastage_weight_kg=tot_waste_wt,
        overall_wastage_pct=overall_wastage_pct,
        warnings=warnings,
    )
