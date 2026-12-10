# Volume Calculator Discrepancy — Technical Decision Note

**Status:** Pending owner decision (no code or tests modified)  
**Affected Failing Tests:**
- `backend/tests/test_volume_calculator.py::test_opening_deduction_applied`
- `backend/tests/test_volume_calculator.py::test_dominant_thickness_used_for_openings`

---

## 1. Summary of the Discrepancy

Running `pytest backend/tests/test_volume_calculator.py` produces 3 passes and 2 failures:

| Test | Input Walls | Input Openings | Expected `opening_deduction_total_m3` | Actual `opening_deduction_total_m3` |
|---|---|---|---|---|
| `test_opening_deduction_applied` | Brickwall `229 mm` (`10,000 mm` long) | Door `900×2100`, Window `1200×1200` (no `wall_thickness_mm`) | `0.763` (using `229 mm`) | `0.766` (using `230.0 mm`) |
| `test_dominant_thickness_used_for_openings` | Brickwall `229 mm` (`2,000 mm`), RC Wall `152 mm` (`20,000 mm`) | Door `1000×2100` (no `wall_thickness_mm`) | `0.319` (using `152 mm`) | `0.483` (using `230.0 mm`) |

---

## 2. Relevant Existing Code Paths

1. **[backend/volume_calculator.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/volume_calculator.py#L42-L126) (`calculate_net_volume`)**:
   - **Lines 49–50:** Parameters `profile_default_thickness_mm: float = 230.0` and `default_thickness_mm: float = 230.0`.
   - **Lines 53–61:** Computes `dom_thickness = max(wall_groups, key=lambda g: g.get('total_length_mm', 0)).get('thickness_mm', 229.0)`, accompanied by a comment still stating: *"we deduct from the dominant (thickest/longest) wall thickness as a conservative approach"*.
   - **Lines 65–81:** Opening thickness resolution loop:
     1. `op.get("wall_thickness_mm")` (if truthy and `> 0`) → `deduction_thickness_source = "geometry"`
     2. `elif profile_default_thickness_mm:` → `t = profile_default_thickness_mm` (`230.0`) → `deduction_thickness_source = "profile_fallback"`
     3. `else:` → `t = default_thickness_mm` (`230.0`) → `deduction_thickness_source = "default_fallback"`
   - **Line 91:** `dom_thickness` is only used as a fallback for wall group gross volume (`t = g.get('thickness_mm', dom_thickness)`), never in the opening loop.
   - **Lines 64, 125:** Attaches `deduction_thickness_source` to the returned `TotalVolumeResult`.

2. **[backend/opening_extractor.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/opening_extractor.py)**:
   - Repo-wide search shows `wall_thickness_mm` is **never set** on opening dicts by `opening_extractor.py` or `main.py` (`volume_calculator.py:69` is the sole reference to `wall_thickness_mm`). Consequently, in production `/analyze` calls, **every** opening hits `profile_default_thickness_mm=230.0` (`"profile_fallback"`).

3. **[backend/main.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/main.py#L397-L459) & OpenAPI contract**:
   - Lines 397–401 explicitly pass `profile_default_thickness_mm=230.0, default_thickness_mm=230.0`.
   - `VolumeBlock` (line 101), response payload (line 452), `frontend/src/api/openapi.json` (line 512), and `frontend/src/api/generated.ts` (line 236) all expose `deduction_thickness_source: str`.

4. **[backend/tests/test_metric_fixes.py](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/backend/tests/test_metric_fixes.py#L50-L86) & [.baselines/](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/.baselines/postchange/01__Base_Drawing.json)**:
   - `test_metric_fixes.py` passes `profile_default_thickness_mm=230.0, default_thickness_mm=230.0` and captures `deduction_thickness_source`.
   - Checked-in golden baselines (`.baselines/prechange/` and `.baselines/postchange/`) lock `deduction_m3` values (`3.583` for `01__Base_Drawing`, `3.935` for `02__Ground_Floor`, `4.169` for `04__Second_Floor`) — note: changing `230.0` to `228.6` on imperial drawings changes `deduction_m3` by `~0.6%` (`228.6 / 230.0`).

5. **[frontend/src/excelExport.js](file:///Users/sindhujachandrasekar/Documents/DXF-Measure/frontend/src/excelExport.js#L155-L158)**:
   - Computes per-opening Excel deduction rows using `toNumber(r.volume?.deduction_thickness_mm ?? r.walls?.[0]?.thickness_mm ?? 230)`. Because `main.py` does not emit `volume.deduction_thickness_mm`, Excel per-opening rows currently use `r.walls?.[0]?.thickness_mm` (for example, `228.6 mm` or `152 mm`), which can differ from the backend's `230.0 mm` total deduction.

---

## 3. Competing Behaviours & Implications

### Behaviour 1: Use Dominant Wall Thickness (`dom_thickness`) for Opening Deductions
When an opening lacks per-opening `wall_thickness_mm`, deduct using the thickness of the longest wall group (`dom_thickness`) in the drawing.

- **Pros:**
  - Physically consistent with the drawing's actual geometry (imperial `9"` Brickwall `228.6 mm`, metric `230 mm` Brickwall, `152 mm` RC Wall, `114.3 mm` partition drawings).
  - Matches the existing docstring/comments in `volume_calculator.py:55–57` and restores `test_volume_calculator.py` to 100% passing without changing test expectations.
  - Naturally works for drawings dominated by non-230 mm walls (e.g., `152 mm` RC walls or `115 mm` brick partitions) instead of over-deducting `230 mm`.
- **Cons / Risks:**
  - **Changes numeric `deduction_m3` and `net_m3` outputs** on drawings whose dominant wall thickness is not `230.0 mm` (for example, `228.6 mm` imperial drawings shift opening deductions by ~`0.6%`), which could differ from `.baselines/*/01__Base_Drawing.json`, `02__Ground_Floor.json`, and `04__Second_Floor.json` if those baselines were recorded under `230.0 mm`.
  - If `profile_default_thickness_mm` is bypassed whenever `wall_groups` is non-empty, `deduction_thickness_source` semantics change (or `dom_thickness` would become `"dominant_wall"` / `"geometry"` rather than `"profile_fallback"`).

### Behaviour 2: Use Configured Profile Default Thickness (`profile_default_thickness_mm = 230.0`)
Keep the current `volume_calculator.py` precedence: `op.get("wall_thickness_mm")` → `profile_default_thickness_mm` → `default_thickness_mm` (using `dom_thickness` only when `wall_groups` needs a thickness fallback or if profile default is explicitly `0`/`None`).

- **Pros:**
  - Preserves exact current `/analyze` numeric outputs (`deduction_m3`, `net_m3`) and `deduction_thickness_source` contract checked by `test_metric_fixes.py` and `.baselines/`.
  - Predictable constant fallback (`230.0 mm`, or a profile-configured thickness if `main.py` reads it from the loaded material profile in the future).
- **Cons / Risks:**
  - **Over-deducts** on drawings whose walls are thinner than `230 mm` (e.g., `152 mm` RC wall or `114 mm` half-brick wall), because `opening_extractor.py` never attaches `wall_thickness_mm` to openings.
  - `main.py:400` currently hardcodes `profile_default_thickness_mm=230.0` rather than reading from `profile`, so selecting a different profile has no effect on opening deduction thickness.
  - Leaves `volume_calculator.py:55–61` (`dom_thickness` comment/computation) and `test_volume_calculator.py` out of sync with actual runtime behavior, and leaves `frontend/src/excelExport.js` (`walls[0].thickness_mm`) inconsistent with backend `volume.deduction_m3`.

---

## 4. Decision Needed Before Any Code/Test Change

Please confirm which direction you want once the external DXF fixtures are also available to check baseline parity:

1. **Adopt Behaviour 1 (`dom_thickness` fallback before `profile_default_thickness_mm`):** Update `calculate_net_volume()` so openings without `wall_thickness_mm` use `dom_thickness` when `wall_groups` is present (and only fall back to `profile_default_thickness_mm` / `default_thickness_mm` when `wall_groups` is empty), then verify impact against the canonical DXF baselines.
2. **Adopt Behaviour 2 (`profile_default_thickness_mm` stays primary fallback):** Keep `volume_calculator.py` logic as-is, update `test_volume_calculator.py` (or pass `profile_default_thickness_mm=0` in `test_volume_calculator.py` to test `dom_thickness` separately if kept as fallback), clean up the stale comment in `volume_calculator.py:55–57`, and align `excelExport.js` with the backend thickness.
3. **Hybrid (Best long-term geometry fix):** Populate per-opening `wall_thickness_mm` in `opening_extractor.py` from the host wall/gap, falling back to `dom_thickness` and then `profile_default_thickness_mm`. *(Requires checking against canonical DXFs.)*
