// Display-unit helpers. Backend values are ALWAYS metric internally
// (mm for dimensions, m for runs, m³ for volume); these convert for display only.
// Toggling the unit system never re-runs extraction and never changes stored values.
//
// Default display system is architectural feet-and-inches (imperial_ftin):
//   9"      -> 0'-9"
//   262.45" -> 21'-10 7/16"   (fractions reduced to the nearest 1/16")

export const SYSTEMS = [
  { id: 'imperial_ftin', label: 'Feet-Inches', hint: `ft-in · ft³` },
  { id: 'metric', label: 'Metric', hint: 'mm · m · m³' },
]

export const DEFAULT_SYSTEM = 'imperial_ftin'

const MM_PER_IN = 25.4
const MM_PER_FT = 304.8
const M3_TO_FT3 = 35.3147
const FRACTION_DENOM = 16 // round fractional inches to nearest 1/16"

const EMPTY = { value: '–', unit: '' }
const ok = (n) => n != null && !Number.isNaN(Number(n))

// ── architectural feet-inches ────────────────────────────────────────────────

/**
 * Format a length given in inches as architectural feet-and-inches with a
 * reduced fraction, e.g. inchesToFtIn(9) -> `0'-9"`, inchesToFtIn(262.45) ->
 * `21'-10 7/16"`. `denom` is the fraction base (16 -> nearest 1/16").
 */
export function inchesToFtIn(totalInches, denom = FRACTION_DENOM) {
  if (!ok(totalInches)) return '–'
  const sign = totalInches < 0 ? '-' : ''
  let t = Math.abs(totalInches)

  let feet = Math.floor(t / 12)
  let rem = t - feet * 12
  let whole = Math.floor(rem)
  let num = Math.round((rem - whole) * denom)
  let den = denom

  // carry rounding up through inches → feet
  if (num === den) { whole += 1; num = 0 }
  if (whole === 12) { feet += 1; whole = 0 }

  // reduce the fraction (e.g. 8/16 -> 1/2)
  while (num !== 0 && num % 2 === 0 && den % 2 === 0) { num /= 2; den /= 2 }

  let inch = `${whole}`
  if (num !== 0) inch += ` ${num}/${den}`
  return `${sign}${feet}'-${inch}"`
}

// ── shared formatter contract ────────────────────────────────────────────────

/** Length given in millimetres -> display string for the chosen system. */
export function formatLength(mm, system) {
  if (!ok(mm)) return '–'
  if (system === 'metric') {
    return Math.abs(mm) >= 1000
      ? `${(mm / 1000).toFixed(2)} m`
      : `${Math.round(mm)} mm`
  }
  return inchesToFtIn(mm / MM_PER_IN)
}

/** Volume given in cubic metres -> display string for the chosen system. */
export function formatVolume(m3, system) {
  if (!ok(m3)) return '–'
  return system === 'metric'
    ? `${Number(m3).toFixed(3)} m³`
    : `${(m3 * M3_TO_FT3).toFixed(1)} ft³`
}

// ── {value, unit} helpers used by the report tables ───────────────────────────
// For imperial_ftin the whole measurement lives in `value` (the unit symbols are
// inside the string), so `unit` is empty.

// Small dimension, supplied in millimetres (thickness, width, height).
export function dim(mm, system) {
  if (!ok(mm)) return EMPTY
  return system === 'imperial_ftin'
    ? { value: inchesToFtIn(mm / MM_PER_IN), unit: '' }
    : { value: String(Math.round(mm)), unit: 'mm' }
}

// Run length, supplied in metres (wall lengths).
export function run(m, system) {
  if (!ok(m)) return EMPTY
  return system === 'imperial_ftin'
    ? { value: inchesToFtIn((m * 1000) / MM_PER_IN), unit: '' }
    : { value: Number(m).toFixed(2), unit: 'm' }
}

// Volume, supplied in cubic metres.
export function vol(m3, system) {
  if (!ok(m3)) return EMPTY
  return system === 'imperial_ftin'
    ? { value: (m3 * M3_TO_FT3).toFixed(1), unit: 'ft³' }
    : { value: Number(m3).toFixed(3), unit: 'm³' }
}
