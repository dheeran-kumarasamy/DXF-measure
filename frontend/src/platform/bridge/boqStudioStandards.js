/**
 * BIS / IS Code catalog, Calculation Basis, Levels defaults, Layer Role taxonomy,
 * smarter auto-classifier, and Structural Design engine (pure JS, zero React imports).
 */

export const M2_TO_FT2 = 10.763910416709722

export const EXTENDED_ROOM_TYPES = [
  'Living / Hall',
  'Dining',
  'Bedroom',
  'Kitchen',
  'Toilet / Bathroom',
  'Balcony / Sitout',
  'Office / Study',
  'Corridor / Passage',
  'Staircase',
  'Swimming Pool',
  'Landscape / Garden',
  'Driveway / Parking',
  'Planter Box',
  'Other',
]

export const SITE_ELEMENT_TYPES = new Set([
  'Swimming Pool',
  'Landscape / Garden',
  'Driveway / Parking',
  'Planter Box',
])

export const LAYER_ROLES = [
  { id: 'wall_ext', label: 'Main Wall (Ext)', color: '#2563eb' },
  { id: 'wall_int', label: 'Internal Wall', color: '#64748b' },
  { id: 'compound_wall', label: 'Compound Wall', color: '#92400e' },
  { id: 'column', label: 'Column', color: '#f97316' },
  { id: 'footing', label: 'Footing', color: '#a16207' },
  { id: 'door', label: 'Door', color: '#ea580c' },
  { id: 'window', label: 'Window', color: '#16a34a' },
  { id: 'ventilator', label: 'Ventilator', color: '#0d9488' },
  { id: 'staircase', label: 'Staircase', color: '#7c3aed' },
  { id: 'kitchen_counter', label: 'Kitchen Counter', color: '#0284c7' },
  { id: 'pool', label: 'Swimming Pool', color: '#0ea5e9' },
  { id: 'landscape', label: 'Landscape', color: '#22c55e' },
  { id: 'gate', label: 'Gate', color: '#9333ea' },
  { id: 'driveway', label: 'Driveway', color: '#475569' },
  { id: 'planter', label: 'Planter Box', color: '#15803d' },
  { id: 'beam', label: 'Beam', color: '#dc2626' },
  { id: 'label', label: 'Label / Text', color: '#334155' },
  { id: 'ignore', label: 'Ignore', color: '#cbd5e1' },
]

export function getLayerRoleMeta(roleId) {
  return LAYER_ROLES.find((r) => r.id === roleId) || LAYER_ROLES[LAYER_ROLES.length - 1]
}

/**
 * Smarter DXF layer-name auto-classifier.
 * - Explicitly distinguishes internal/partition walls (A-WALL-INT, PARTITION) from external walls.
 * - Defaults unknown/custom layers to 'ignore' (Unclassified/Review) — NEVER Main Wall (Ext).
 */
export function classifyLayerName(layerName) {
  const n = String(layerName || '').trim().toUpperCase()
  if (!n) return 'ignore'
  if (/IGNORE|DEFPOINT|VIEWPORT|TITLE|BORDER|GRID|AXIS|HATCH|FURN|DIM/.test(n)) return 'ignore'
  if (/TEXT|LABEL|ANNO|NOTE|TAG|ROOM/.test(n)) return 'label'
  if (/COMPOUND|BOUNDARY|FENCE/.test(n)) return 'compound_wall'
  if (/POOL|SWIM/.test(n)) return 'pool'
  if (/PLANTER|PLANT/.test(n)) return 'planter'
  if (/LANDSCAP|GARDEN|LAWN|GREEN/.test(n)) return 'landscape'
  if (/DRIVE|PARK|PAVING|ROAD/.test(n)) return 'driveway'
  if (/COUNTER|KITCHEN.?SLAB|PLATFORM/.test(n)) return 'kitchen_counter'
  if (/GATE/.test(n)) return 'gate'
  if (/VENT|LOUVER/.test(n)) return 'ventilator'
  if (/DOOR/.test(n)) return 'door'
  if (/WIN/.test(n)) return 'window'
  if (/STAIR|STEP/.test(n)) return 'staircase'
  if (/FOOT|FDN|FND/.test(n)) return 'footing'
  if (/BEAM|LINTEL|PLINTH.?B/.test(n)) return 'beam'
  if (/COL|PILLAR|RCC.?C/.test(n)) return 'column'
  if (/WALL/.test(n) && /(INT|PART|INNER|4\.?5|100|115)/.test(n)) return 'wall_int'
  if (/^(PART|INNER|INT.?WALL)/.test(n)) return 'wall_int'
  if (/(^|[-_ ])(INTERNAL|INNER|PARTITION)($|[-_ ])/.test(n)) return 'wall_int'
  if (/(^|[-_ ])INT($|[-_ ])/.test(n) && !/PRINT|POINT|HINT|PAINT|TINT/.test(n)) return 'wall_int'
  if (/WALL/.test(n)) return 'wall_ext'
  // Unknown / custom layers must NOT be assumed load-bearing exterior walls
  return 'ignore'
}

export const LEVEL_FIELDS = [
  { key: 'clearHeightM', group: 'Superstructure & Floor', label: 'Clear Height', defaultM: 3.05, minM: 2.1, maxM: 6.0, perFloor: true },
  { key: 'plinthHeightM', group: 'Substructure & Foundation', label: 'Plinth / FFL Offset', defaultM: 0.76, minM: 0, maxM: 3.0, derived: true },
  { key: 'fglToEglM', group: 'Substructure & Foundation', label: 'FGL to EGL', defaultM: 0.30, minM: 0, maxM: 1.8 },
  { key: 'gfFflToFglM', group: 'Substructure & Foundation', label: 'GF FFL to FGL', defaultM: 0.46, minM: 0, maxM: 1.8 },
  { key: 'excavationDepthM', group: 'Substructure & Foundation', label: 'Excavation Depth', defaultM: 1.52, minM: 0.6, maxM: 4.5 },
  { key: 'footingDepthM', group: 'Substructure & Foundation', label: 'Footing Depth', defaultM: 0.46, minM: 0.25, maxM: 1.5 },
  { key: 'sandCushionM', group: 'Substructure & Foundation', label: 'Sand Cushion', defaultM: 0.15, minM: 0, maxM: 0.45 },
  { key: 'footingPccM', group: 'Substructure & Foundation', label: 'Footing PCC', defaultM: 0.23, minM: 0.075, maxM: 0.45 },
  { key: 'floorBedPccM', group: 'Substructure & Foundation', label: 'Floor Bed PCC', defaultM: 0.15, minM: 0.075, maxM: 0.35 },
  { key: 'plinthBeamDepthM', group: 'Substructure & Foundation', label: 'Plinth Beam Depth', defaultM: 0.30, minM: 0.20, maxM: 0.75 },
  { key: 'sillConcreteM', group: 'Superstructure & Site Levels', label: 'Sill Concrete', defaultM: 0.05, minM: 0, maxM: 0.20 },
  { key: 'lintelBeamDepthM', group: 'Superstructure & Site Levels', label: 'Lintel Beam Depth', defaultM: 0.15, minM: 0.10, maxM: 0.40 },
  { key: 'roofBeamWidthM', group: 'Superstructure & Site Levels', label: 'Roof Beam Width', defaultM: 0.23, minM: 0.15, maxM: 0.60 },
  { key: 'roofBeamDepthM', group: 'Superstructure & Site Levels', label: 'Roof Beam Depth', defaultM: 0.38, minM: 0.23, maxM: 0.90 },
  { key: 'slabThicknessM', group: 'Superstructure & Site Levels', label: 'Slab Thickness', defaultM: 0.125, minM: 0.10, maxM: 0.30 },
  { key: 'parapetHeightM', group: 'Superstructure & Site Levels', label: 'Parapet Height', defaultM: 1.07, minM: 0.60, maxM: 1.80 },
  { key: 'compoundWallHeightM', group: 'Superstructure & Site Levels', label: 'Compound Wall Ht', defaultM: 1.83, minM: 0.90, maxM: 3.0 },
  { key: 'landscapeDepthM', group: 'Superstructure & Site Levels', label: 'Landscape Depth', defaultM: 0.61, minM: 0.15, maxM: 1.5 },
  { key: 'planterBoxHeightM', group: 'Superstructure & Site Levels', label: 'Planter Box Ht', defaultM: 0.61, minM: 0.30, maxM: 1.2 },
]

export function createDefaultLevels() {
  const out = {}
  for (const f of LEVEL_FIELDS) {
    out[f.key] = f.defaultM
  }
  out.plinthHeightM = Number((out.fglToEglM + out.gfFflToFglM).toFixed(4))
  return out
}

export function deriveLevelMetrics(levels = {}) {
  const lv = { ...createDefaultLevels(), ...levels }
  const plinthHeightM = Number((Number(lv.fglToEglM || 0) + Number(lv.gfFflToFglM || 0)).toFixed(4))
  const colBelowPlinthM = Math.max(
    0,
    Number(lv.excavationDepthM || 0) + plinthHeightM - Number(lv.sandCushionM || 0) - Number(lv.footingPccM || 0) - Number(lv.footingDepthM || 0),
  )
  return {
    ...lv,
    plinthHeightM,
    colBelowPlinthM: Number(colBelowPlinthM.toFixed(4)),
    floorToFloorM: Number((Number(lv.clearHeightM || 3.05) + Number(lv.slabThicknessM || 0.125)).toFixed(4)),
  }
}

export const BUILDING_USAGES = [
  { id: 'Residential', label: 'Residential', liveLoadKnM2: 2.0 },
  { id: 'Office / Commercial', label: 'Office / Commercial', liveLoadKnM2: 3.0 },
  { id: 'Institutional', label: 'Institutional', liveLoadKnM2: 4.0 },
  { id: 'Assembly', label: 'Assembly', liveLoadKnM2: 5.0 },
]

export const SEISMIC_ZONES = [
  { id: 'Zone II', zFactor: 0.10, steelAdder: -6 },
  { id: 'Zone III', zFactor: 0.16, steelAdder: 0 },
  { id: 'Zone IV', zFactor: 0.24, steelAdder: 6 },
  { id: 'Zone V', zFactor: 0.36, steelAdder: 12 },
]

export const FOUNDATION_TYPES = [
  'Isolated Footing',
  'Raft / Mat Foundation',
  'Pile Foundation',
]

export const CONCRETE_GRADES = ['M20', 'M25', 'M30']
export const STEEL_GRADES = ['Fe500D', 'Fe550D']
export const COLUMN_STRATEGIES = [
  { id: 'hidden_in_wall', label: 'Hidden Inside Wall Thickness (Recommended)' },
  { id: 'load_based', label: 'IS 456 / IS 13920 Load-Based Size' },
  { id: 'manual', label: 'Manual Column Size (mm)' },
]

export function createDefaultStructureConfig() {
  return {
    autoEnabled: true,
    buildingUsage: 'Residential',
    seismicZone: 'Zone III',
    foundationType: 'Isolated Footing',
    soilSbcKnM2: 180,
    concreteGrade: 'M20',
    steelGrade: 'Fe500D',
    columnStrategy: 'hidden_in_wall',
    manualColWidthMm: 230,
    manualColDepthMm: 300,
  }
}

export const CONCRETE_RATE_MAP_PER_M3 = {
  M20: 6900,
  M25: 7650,
  M30: 8450,
}

/**
 * Deterministic preliminary structural sizing output (IS 456 / IS 875 / IS 1893 / IS 6403 / SP 16 / SP 34).
 * Always clearly marked preliminary — actual structural member sizing & BBS require a licensed engineer.
 */
export function computeStructuralDesign({
  structure,
  levels,
  occupiedStoreys = 1,
  extWallMm = 230,
  footprintAreaM2 = 50,
  columnCount = 6,
}) {
  const s = { ...createDefaultStructureConfig(), ...(structure || {}) }
  const lv = deriveLevelMetrics(levels)
  const usageMeta = BUILDING_USAGES.find((u) => u.id === s.buildingUsage) || BUILDING_USAGES[0]
  const zoneMeta = SEISMIC_ZONES.find((z) => z.id === s.seismicZone) || SEISMIC_ZONES[1]
  const storeys = Math.max(1, Number(occupiedStoreys || 1))
  const sbc = Math.max(60, Math.min(500, Number(s.soilSbcKnM2 || 180)))

  // Column size
  let colWidthMm = Math.max(230, Number(extWallMm || 230))
  let colDepthMm = colWidthMm
  if (s.columnStrategy === 'load_based') {
    colWidthMm = Math.max(230, Number(extWallMm || 230))
    colDepthMm = storeys >= 4 ? 450 : storeys >= 2 ? 350 : 300
    if (usageMeta.liveLoadKnM2 >= 3) colDepthMm = Math.max(colDepthMm, 380)
  } else if (s.columnStrategy === 'manual') {
    colWidthMm = Math.max(200, Math.min(900, Number(s.manualColWidthMm || 230)))
    colDepthMm = Math.max(200, Math.min(1200, Number(s.manualColDepthMm || 300)))
  }

  // Steel ratio kg/m³ (preliminary)
  let steelKgPerM3 = 100 + storeys * 4 + zoneMeta.steelAdder
  if (s.concreteGrade === 'M25') steelKgPerM3 += 5
  if (s.concreteGrade === 'M30') steelKgPerM3 += 10
  if (s.steelGrade === 'Fe550D') steelKgPerM3 -= 4
  steelKgPerM3 = Math.max(85, Math.min(150, Math.round(steelKgPerM3)))

  // Axial load per column estimate (DL + LL factored preliminary)
  const tribAreaM2 = Math.max(8, Number(footprintAreaM2 || 50) / Math.max(4, Number(columnCount || 6)))
  const floorLoadKnM2 = 12.0 + usageMeta.liveLoadKnM2
  const serviceLoadKn = tribAreaM2 * floorLoadKnM2 * storeys

  // Foundation geometry differentiated properly by foundationType
  let footingLengthM = 1.25
  let footingWidthM = 1.25
  let raftThicknessM = 0.45
  let pileDiaM = 0.45
  let pileDepthM = 8.0
  let pilesPerCap = 2
  let pileCapSizeM = 1.35
  let foundationSummary = ''

  if (s.foundationType === 'Raft / Mat Foundation') {
    raftThicknessM = Number(Math.max(0.40, Math.min(0.85, 0.30 + storeys * 0.08 + (180 / sbc) * 0.05)).toFixed(2))
    foundationSummary = `Raft Mat ${Math.round(raftThicknessM * 1000)} mm thk`
  } else if (s.foundationType === 'Pile Foundation') {
    pileDiaM = storeys >= 3 ? 0.50 : 0.40
    pileDepthM = Number(Math.max(6.0, Math.min(16.0, 6.0 + storeys * 1.5 + (140 / sbc) * 1.0)).toFixed(1))
    pilesPerCap = serviceLoadKn > 650 ? 3 : 2
    pileCapSizeM = pilesPerCap === 3 ? 1.55 : 1.35
    foundationSummary = `${pilesPerCap}× Ø${Math.round(pileDiaM * 1000)}mm piles (${pileDepthM}m)`
  } else {
    const reqAreaM2 = (serviceLoadKn * 1.1) / sbc
    const sideM = Math.max(1.2, Math.min(3.2, Math.sqrt(reqAreaM2)))
    footingLengthM = Number((Math.ceil(sideM * 20) / 20).toFixed(2))
    footingWidthM = footingLengthM
    foundationSummary = `${footingLengthM.toFixed(2)} × ${footingWidthM.toFixed(2)} m`
  }

  return {
    autoEnabled: Boolean(s.autoEnabled),
    storeys,
    liveLoadKnM2: usageMeta.liveLoadKnM2,
    zFactor: zoneMeta.zFactor,
    colWidthMm,
    colDepthMm,
    strategyLabel: (COLUMN_STRATEGIES.find((c) => c.id === s.columnStrategy) || COLUMN_STRATEGIES[0]).label,
    slabThicknessMm: Math.round(lv.slabThicknessM * 1000),
    beamWidthMm: Math.round(lv.roofBeamWidthM * 1000),
    beamDepthMm: Math.round(lv.roofBeamDepthM * 1000),
    steelKgPerM3,
    concreteGrade: s.concreteGrade,
    steelGrade: s.steelGrade,
    foundationType: s.foundationType,
    footingLengthM,
    footingWidthM,
    raftThicknessM,
    pileDiaM,
    pileDepthM,
    pilesPerCap,
    pileCapSizeM,
    foundationSummary,
    colBelowPlinthM: lv.colBelowPlinthM,
    concreteRatePerM3: CONCRETE_RATE_MAP_PER_M3[s.concreteGrade] || 6900,
    soilSbcKnM2: sbc,
  }
}

/** Complete BIS / IS Code catalog (35 rows across categories A–F). */
export const IS_CODE_CATALOG = [
  // A. Loads & Lateral Forces (3)
  { cat: 'A. Loads & Lateral Forces', code: 'IS 875 (Parts 1–5)', title: 'Code of Practice for Design Loads (Dead, Imposed, Wind, Snow, Special)' },
  { cat: 'A. Loads & Lateral Forces', code: 'IS 1893 (Parts 1–5)', title: 'Criteria for Earthquake Resistant Design of Structures' },
  { cat: 'A. Loads & Lateral Forces', code: 'IS 13920:2016', title: 'Ductile Design & Detailing of RC Structures Subjected to Seismic Forces' },
  // B. Foundations & Substructure (8)
  { cat: 'B. Foundations & Substructure', code: 'IS 1904:2021', title: 'Design and Construction of Foundations in Soils — General Requirements' },
  { cat: 'B. Foundations & Substructure', code: 'IS 456:2000 & IS 1080', title: 'Plain & Reinforced Concrete / Shallow Foundations on Soils' },
  { cat: 'B. Foundations & Substructure', code: 'IS 2950 (Part 1)', title: 'Code of Practice for Design & Construction of Raft Foundations' },
  { cat: 'B. Foundations & Substructure', code: 'IS 6403:1981', title: 'Determination of Bearing Capacity of Shallow Foundations' },
  { cat: 'B. Foundations & Substructure', code: 'IS 8009 (Parts 1–2)', title: 'Calculation of Settlements of Foundations' },
  { cat: 'B. Foundations & Substructure', code: 'IS 2911 (Parts 1–4)', title: 'Design and Construction of Pile Foundations' },
  { cat: 'B. Foundations & Substructure', code: 'IS 14458 (Parts 1–3)', title: 'Retaining Wall for Hill Area — Guidelines' },
  { cat: 'B. Foundations & Substructure', code: 'IS 2720 (42 Parts)', title: 'Methods of Test for Soils' },
  // C. RCC Superstructure (6)
  { cat: 'C. RCC Superstructure', code: 'IS 456:2000', title: 'Plain and Reinforced Concrete — Code of Practice (4th Revision)' },
  { cat: 'C. RCC Superstructure', code: 'IS 1343:2012', title: 'Prestressed Concrete — Code of Practice' },
  { cat: 'C. RCC Superstructure', code: 'IS 16700:2017', title: 'Structural Safety of Tall Concrete Buildings' },
  { cat: 'C. RCC Superstructure', code: 'IS 2210 & IS 2204', title: 'Shell Structures & Concrete Shell Construction' },
  { cat: 'C. RCC Superstructure', code: 'IS 3414:1968', title: 'Design & Installation of Joints in Buildings' },
  { cat: 'C. RCC Superstructure', code: 'IS 2502:1963', title: 'Code of Practice for Bending and Fixing of Bars for Concrete Reinforcement' },
  // D. Structural Steel (7)
  { cat: 'D. Structural Steel', code: 'IS 800:2007', title: 'General Construction in Steel — Code of Practice' },
  { cat: 'D. Structural Steel', code: 'IS 801:1975', title: 'Use of Cold-Formed Light Gauge Steel Structural Members' },
  { cat: 'D. Structural Steel', code: 'IS 806:1968', title: 'Use of Steel Tubes in General Building Construction' },
  { cat: 'D. Structural Steel', code: 'IS 808:1989', title: 'Dimensions for Hot Rolled Steel Beam, Column, Channel & Angle Sections' },
  { cat: 'D. Structural Steel', code: 'IS 4000:1992', title: 'High Strength Bolts in Steel Structures' },
  { cat: 'D. Structural Steel', code: 'IS 816 & IS 2751', title: 'Metal Arc Welding & Welding of Mild Steel Bars for RCC' },
  { cat: 'D. Structural Steel', code: 'IS 3935:1966', title: 'Composite Construction in Structural Steel & Concrete' },
  // E. Water Tanks, Masonry & Special Structures (6)
  { cat: 'E. Water Tanks, Masonry & Special Structures', code: 'IS 3370 (Parts 1–4)', title: 'Concrete Structures for Storage of Liquids' },
  { cat: 'E. Water Tanks, Masonry & Special Structures', code: 'IS 804 & IS 805', title: 'Rectangular Pressed Steel Tanks / Cylindrical Tanks' },
  { cat: 'E. Water Tanks, Masonry & Special Structures', code: 'IS 1905:1987', title: 'Structural Use of Unreinforced Masonry' },
  { cat: 'E. Water Tanks, Masonry & Special Structures', code: 'IS 4326:2013', title: 'Earthquake Resistant Design & Construction of Buildings' },
  { cat: 'E. Water Tanks, Masonry & Special Structures', code: 'IS 4995 (Parts 1–2)', title: 'Design of Reinforced Concrete Bins for Storage of Granular/Powdery Materials' },
  { cat: 'E. Water Tanks, Masonry & Special Structures', code: 'IS 4998', title: 'Criteria for Design of Reinforced Concrete Chimneys' },
  // F. Essential BIS Design Handbooks (5)
  { cat: 'F. Essential BIS Design Handbooks', code: 'SP 16:1980', title: 'Design Aids for Reinforced Concrete to IS 456' },
  { cat: 'F. Essential BIS Design Handbooks', code: 'SP 34:1987', title: 'Handbook on Concrete Reinforcement and Detailing' },
  { cat: 'F. Essential BIS Design Handbooks', code: 'SP 6 (Parts 1–7)', title: 'Handbook for Structural Engineers (Steel Sections)' },
  { cat: 'F. Essential BIS Design Handbooks', code: 'SP 20:1991', title: 'Handbook on Masonry Design and Construction' },
  { cat: 'F. Essential BIS Design Handbooks', code: 'SP 24:1983', title: 'Explanatory Handbook on IS 456:1978' },
]

export const CALCULATION_BASIS_ITEMS = [
  { topic: 'Canonical Unit Storage', rule: 'All dimensions, quantities & rates are stored canonically in Metric (m, m², m³, kg, L, nos). Toggling ft-in ↔ m-mm converts display only — zero Grand Total drift.' },
  { topic: 'Plinth & Column Below Plinth', rule: 'Plinth / FFL Offset = (FGL to EGL) + (GF FFL to FGL). Column below plinth = ExD + Plinth − Sand Cushion − Footing PCC − Footing Depth.' },
  { topic: 'Excavation & Substructure', rule: 'Isolated footing pit excavation adds 0.30 m working space per side; Raft uses footprint + 0.50 m edge offset; Pile includes bore volume & pile cap pit.' },
  { topic: 'Concrete Mix Proportions', rule: 'PCC 1:4:8 (40 mm aggregate); RCC M20 (1:1.5:3), M25, M30 (20 mm aggregate); Mortars CM 1:6 (masonry), CM 1:5 (wall plaster), CM 1:3 (ceiling plaster).' },
  { topic: 'Reinforcement Steel Basis', rule: 'Preliminary kg/m³ factor derived from storeys, Seismic Zone (IS 1893), concrete grade & steel grade. Tank steel uses active Structure steel factor. Actual bar cutting requires PlanOHub BBS Schedule (IS 2502).' },
  { topic: 'Masonry Unit Factors', rule: 'Red / Flyash / Wire-Cut Brick: 500 nos/cum · AAC Block (600×200×200): 42 blocks/cum · Solid / Hollow Concrete Block (400×200×200): 62 blocks/cum.' },
  { topic: 'Opening Deductions (IS 1200)', rule: 'Masonry deducts openings > 0.10 m². Plastering: ≤ 0.5 m² no deduction, 0.5–3.0 m² deducts 1 face, > 3.0 m² deducts 2 faces.' },
  { topic: 'Flooring Wastage & Skirting', rule: 'Flooring quantities include +5% cutting/wastage allowance. Skirting uses assigned flooring material rate when matching floor, or Granite rate when explicitly granite.' },
  { topic: 'Water Tanks (IS 1172 / IS 2470)', rule: 'Occupancy = max(4, ceil(occupied area sft / 150)). Daily demand = 135 LPCD. Septic = max(3000 L, ceil(occ × 350 / 500) × 500). OHT = max(1000 L, ceil(occ × 135 / 500) × 500). Tank internal dimensions match stated capacity exactly.' },
  { topic: 'Anti-Termite & Taxes', rule: 'Pre-constructional anti-termite treatment per IS 6313-1981 on Ground Floor footprint + footing contact zone. GST applied at 18% on Sub Total.' },
  { topic: 'Unit Conversion Constants', rule: '1 m = 3.28084 ft = 39.37008 in · 1 m² = 10.76391 sft · 1 m³ = 35.31467 cft · 1 MT = 1,000 kg.' },
  { topic: 'Professional Disclaimer', rule: 'BOQ Studio structural outputs are preliminary estimating aids only — final structural sizing, soil investigation, foundation design, and reinforcement detailing must be certified by a licensed structural engineer.' },
]
