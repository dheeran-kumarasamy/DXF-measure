/**
 * Canonical Metric BOQ Studio Engine (pure JS, zero React imports).
 *
 * All quantities, dimensions, and rates are stored and computed in Metric
 * (m, m², m³, kg, L, nos) so toggling Architectural (ft-in) <-> Metric (m-mm)
 * NEVER changes Sub Total, GST (18%), or Grand Total.
 */

export const M_TO_FT = 3.280839895013123
export const M_TO_IN = 39.37007874015748
export const M2_TO_FT2 = 10.763910416709722
export const M3_TO_FT3 = 35.31466672148859
export const MM_PER_FT = 304.8
export const MM_PER_IN = 25.4
export const GST_RATE = 0.18

export const ROOM_TYPES = [
  'Living / Hall',
  'Dining',
  'Bedroom',
  'Kitchen',
  'Toilet / Bathroom',
  'Balcony / Sitout',
  'Office / Study',
  'Corridor / Passage',
  'Staircase',
  'Other',
]

export const SPEC_SECTIONS = [
  { id: 'masonry', title: 'Wall Masonry & Mortar' },
  { id: 'doors', title: 'Doors' },
  { id: 'windows', title: 'Windows & Glass' },
  { id: 'flooring', title: 'Flooring & Skirting' },
  { id: 'wallTiles', title: 'Kitchen & Toilet Wall Tile' },
  { id: 'kitchenPlatform', title: 'Kitchen Platform Slab' },
  { id: 'painting', title: 'Plastering & Painting' },
  { id: 'staircase', title: 'Staircase & Railing' },
]

export const SPEC_OPTIONS = {
  wallMaterial: ['Flyash Brick', 'Red Brick', 'AAC Block', 'Solid Concrete Block', 'Hollow Concrete Block', 'Wire-Cut Brick'],
  mortarMix: ['Cement Mortar 1:6', 'Cement Mortar 1:5', 'Cement Mortar 1:4', 'Polymer-Modified Adhesive', 'Block Jointing Mortar'],
  doorFrameMaterial: ['Teak Wood', 'Hardwood', 'Sal Wood', 'WPC', 'Aluminum', 'UPVC'],
  doorFrameSizeMm: ['100 × 75 mm', '125 × 75 mm', '150 × 75 mm'],
  doorShutterMm: ['25 mm', '32 mm', '35 mm', '40 mm', '45 mm'],
  doorFinish: ['1 mm Laminate', '4 mm Veneer', 'PU Paint', 'Enamel Paint'],
  windowType: ['UPVC', 'Aluminum', 'Wooden', 'Steel'],
  glassThicknessMm: ['5 mm', '6 mm', '8 mm', '10 mm', '12 mm'],
  glassType: ['Toughened', 'Laminated', 'Double Glazed Unit', 'Clear Float', 'Frosted'],
  flooringMaterial: ['Tile', 'Granite', 'Marble', 'Terrazzo', 'Laminated Wooden Flooring', 'Raw Wood Flooring', 'Kota Stone'],
  tileSizeMm: ['600 × 600 mm', '600 × 1200 mm', '1200 × 1200 mm', '2400 × 1200 mm'],
  wallTileSizeMm: ['300 × 300 mm', '600 × 600 mm', '600 × 1200 mm', '1200 × 1200 mm'],
  wallTileHeightOptions: ['1.22 m (4 ft)', '2.13 m (7 ft)', '2.44 m (8 ft)', 'Match to Lintel Height', 'Match to Ceiling Height'],
  graniteFinish: ['Polished', 'Leather', 'Lapato', 'Sand Blast', 'Flamed'],
  platformMaterial: ['Granite', 'Marble', 'Quartz', 'Engineered Stone'],
  platformFinish: ['Polished', 'Leather', 'Honed', 'Matte'],
  exteriorFinish: ['Putty', 'Textured', 'No Putty'],
  exteriorPaint: ['Exterior Weatherproof Emulsion', 'Emulsion', 'Enamel'],
  staircaseMaterial: ['Granite', 'Tile', 'Marble', 'Wood'],
  staircaseRailing: ['Stainless Steel', 'Mild Steel', 'Wood', 'Glass with Stainless Steel'],
  ohtType: ['RCC Overhead Tank', 'Plastic Tank', 'Stainless Steel Tank'],
}

export const BRAND_CATEGORIES = [
  { key: 'cement', group: 'Core Structure', label: 'Cement', options: ['UltraTech', 'Ramco', 'Dalmia', 'ACC', 'Coromandel'], default: 'UltraTech' },
  { key: 'steel', group: 'Core Structure', label: 'Reinforcement Steel', options: ['Tata Tiscon', 'JSW Neosteel', 'SAIL', 'Kamdhenu'], default: 'Tata Tiscon' },
  { key: 'bricks', group: 'Core Structure', label: 'Wall Blocks / Bricks', options: ['Approved Local Kiln', 'Birla Aerocon', 'Magicrete'], default: 'Approved Local Kiln' },
  { key: 'floorTiles', group: 'Finishes & Interiors', label: 'Floor Tiles', options: ['Kajaria', 'Somany', 'Nitco', 'Johnson', 'Simpolo'], default: 'Kajaria' },
  { key: 'granite', group: 'Finishes & Interiors', label: 'Granite / Marble', options: ['Approved Quarry Lot', 'KalingaStone', 'Caesarstone'], default: 'Approved Quarry Lot' },
  { key: 'paints', group: 'Finishes & Interiors', label: 'Paints & Putty', options: ['Asian Paints', 'Berger', 'Dulux', 'Nerolac', 'Birla White'], default: 'Asian Paints' },
  { key: 'doors', group: 'Joinery & Fenestration', label: 'Flush Doors & Laminate', options: ['CenturyPly', 'Greenply', 'Merino', 'Kitply'], default: 'CenturyPly' },
  { key: 'hardware', group: 'Joinery & Fenestration', label: 'Hardware & Locks', options: ['Godrej', 'Dorset', 'Hafele', 'Hettich', 'Europa'], default: 'Godrej' },
  { key: 'windowProfiles', group: 'Joinery & Fenestration', label: 'Window Profiles', options: ['Hindalco', 'Jindal', 'Fenesta', 'VEKA'], default: 'Hindalco' },
  { key: 'glass', group: 'Joinery & Fenestration', label: 'Window Glass', options: ['Saint-Gobain', 'AIS', 'Modiguard', 'Gold Plus'], default: 'Saint-Gobain' },
  { key: 'waterproofing', group: 'Waterproofing & MEP', label: 'Waterproofing', options: ['Dr. Fixit', 'Fosroc', 'Sika', 'Asian Paints SmartCare'], default: 'Dr. Fixit' },
  { key: 'plumbing', group: 'Waterproofing & MEP', label: 'Plumbing Pipes', options: ['Astral', 'Ashirvad', 'Supreme', 'Finolex'], default: 'Astral' },
  { key: 'electrical', group: 'Waterproofing & MEP', label: 'Electrical Wires & Switches', options: ['Polycab', 'Havells', 'Finolex', 'Legrand'], default: 'Polycab' },
]

/**
 * Returns active brand categories (13 by default; adds 14th conditional "Overhead Tank"
 * category with type-appropriate brands when a non-RCC Overhead Tank is enabled).
 */
export function getActiveBrandCategories(tanks) {
  if (!tanks?.includeOverheadTank || !tanks?.ohtType || tanks.ohtType === 'RCC Overhead Tank') {
    return BRAND_CATEGORIES
  }
  const isSteel = /steel/i.test(tanks.ohtType)
  const ohtCategory = {
    key: 'overheadTank',
    group: 'Waterproofing & MEP',
    label: isSteel ? 'Overhead Tank (Stainless Steel)' : 'Overhead Tank (Plastic)',
    options: isSteel
      ? ['Purever', 'Beltecno', 'Jindal', 'Sun Stellar']
      : ['Sintex', 'Ashirvad', 'Vectus', 'Supreme'],
    default: isSteel ? 'Purever' : 'Sintex',
  }
  return [...BRAND_CATEGORIES, ohtCategory]
}

export const FINISH_COST_FIELDS = [
  { key: 'floorTileSft', group: 'Basic Cost of Tile', label: 'Flooring Tile', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 80 },
  { key: 'kitchenWallTileSft', group: 'Basic Cost of Tile', label: 'Kitchen Wall Tile', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 80 },
  { key: 'toiletWallTileSft', group: 'Basic Cost of Tile', label: 'Toilet Wall Tile', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 80 },
  { key: 'coolRoofTileSft', group: 'Basic Cost of Tile', label: 'Cool Roof Terrace Tile', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 55 },
  { key: 'floorGraniteSft', group: 'Basic Cost of Granite', label: 'Flooring / General Granite Slab', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 220 },
  { key: 'skirtingGraniteSft', group: 'Basic Cost of Granite', label: 'Wall Skirting Granite', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 220 },
  { key: 'jambGraniteSft', group: 'Basic Cost of Granite', label: 'Wall Cladding & Window Jambs Granite', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 200 },
  { key: 'kitchenPlatformGraniteSft', group: 'Basic Cost of Granite', label: 'Kitchen Platform Slab Granite', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 220 },
  { key: 'doorLockNos', group: 'Additional Material Basic Costs', label: 'Door Lock Allowance', unitImperial: '₹/nos', unitMetric: '₹/nos', defaultRateSft: 3000, isUnitEach: true },
  { key: 'windowGlazingSft', group: 'Additional Material Basic Costs', label: 'Window Glazing & Profile', unitImperial: '₹/sft', unitMetric: '₹/sqm', defaultRateSft: 599 },
]

/**
 * Computes the live resulting composite BOQ unit rate preview shown inside Step 5.
 * Uses exact Metric laying adders so toggling ft-in <-> m-mm is always 1:1.
 */
export function getCompositeRatePreview(fieldKey, finishCosts, specs, unitSystem = 'imperial_ftin') {
  const basicSft = Number(finishCosts?.[fieldKey] ?? 0)
  const basicSqm = basicSft * M2_TO_FT2
  const isMetric = unitSystem === 'metric'
  const fmt = (val, unit) => `₹${Math.round(val).toLocaleString('en-IN')} / ${unit}`

  switch (fieldKey) {
    case 'floorTileSft':
    case 'floorGraniteSft': {
      const rateSqm = basicSqm + 680
      return fmt(isMetric ? rateSqm : rateSqm / M2_TO_FT2, isMetric ? 'sqm' : 'sft')
    }
    case 'coolRoofTileSft': {
      const rateSqm = basicSqm + 420
      return fmt(isMetric ? rateSqm : rateSqm / M2_TO_FT2, isMetric ? 'sqm' : 'sft')
    }
    case 'kitchenWallTileSft':
    case 'toiletWallTileSft': {
      const rateSqm = basicSqm + 625
      return fmt(isMetric ? rateSqm : rateSqm / M2_TO_FT2, isMetric ? 'sqm' : 'sft')
    }
    case 'skirtingGraniteSft': {
      const htM = pos(specs?.skirtingHeightMm, 100) / 1000
      const rateRm = basicSqm * htM + 260
      return fmt(isMetric ? rateRm : rateRm / M_TO_FT, isMetric ? 'rm' : 'rft')
    }
    case 'jambGraniteSft': {
      const rateSqm = basicSqm + 920
      return fmt(isMetric ? rateSqm : rateSqm / M2_TO_FT2, isMetric ? 'sqm' : 'sft')
    }
    case 'kitchenPlatformGraniteSft': {
      const rateSqm = basicSqm + 1290
      return fmt(isMetric ? rateSqm : rateSqm / M2_TO_FT2, isMetric ? 'sqm' : 'sft')
    }
    case 'windowGlazingSft':
      return fmt(isMetric ? basicSqm : basicSft, isMetric ? 'sqm' : 'sft')
    case 'doorLockNos':
      return `Added to Door BOQ rate (+₹${Math.round(basicSft).toLocaleString('en-IN')}/door)`
    default:
      return ''
  }
}

function pos(v, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function round2(n) {
  return Number(Number(n || 0).toFixed(2))
}

function round3(n) {
  return Number(Number(n || 0).toFixed(3))
}

function resolveChoice(value, other) {
  const custom = String(other || '').trim()
  return custom || String(value || '').trim()
}

export function formatLengthMetricOrFtIn(metres, unitSystem) {
  const m = Number(metres || 0)
  if (unitSystem === 'metric') return `${m.toFixed(2)} m`
  const totalInches = Math.round(m * M_TO_IN)
  const ft = Math.floor(totalInches / 12)
  const inch = totalInches % 12
  return `${ft}'-${inch}"`
}

export function formatTileSize(sizeMmStr, unitSystem) {
  if (unitSystem === 'metric') return sizeMmStr
  const match = String(sizeMmStr || '').match(/(\d+)\s*[×x]\s*(\d+)/i)
  if (!match) return sizeMmStr
  const wFt = Math.round((Number(match[1]) / MM_PER_FT) * 10) / 10
  const hFt = Math.round((Number(match[2]) / MM_PER_FT) * 10) / 10
  return `${formatLengthMetricOrFtIn(wFt / M_TO_FT, 'imperial_ftin')} × ${formatLengthMetricOrFtIn(hFt / M_TO_FT, 'imperial_ftin')}`
}

export function formatGlassSpec(thicknessMm, glassType) {
  const rawType = String(glassType || '').trim().replace(/\s*glass$/i, '')
  const thick = String(thicknessMm || '').trim()
  return `${thick} ${rawType} Glass`.trim()
}

export function createDefaultFloorMeta(floor, index = 0) {
  const isGround = !floor?.isBasement && (index === 0 || /ground/i.test(floor?.label || ''))
  const isTerrace = Boolean(/terrace|roof/i.test(floor?.label || ''))
  return {
    isTerrace,
    hasStaircase: false, // Never silently carry over staircase flag to upper/terrace floors
    wallHeightM: 3.05, // ~10 ft
    plinthHeightM: isGround ? 0.61 : 0, // ~2 ft, shown on Ground Floor only
    extWallMm: '',
    intWallMm: '',
  }
}

export function createDefaultSpecs(allRooms = []) {
  const primaryRoomIds = allRooms
    .filter((r) => !r.isTerrace && !['Kitchen', 'Toilet / Bathroom', 'Balcony / Sitout'].includes(r.type))
    .map((r) => r.uid)
  const paintEmulsionIds = allRooms
    .filter((r) => !r.isTerrace && !['Toilet / Bathroom'].includes(r.type))
    .map((r) => r.uid)

  return {
    wallMaterial: 'Flyash Brick',
    wallMaterialOther: '',
    mortarMix: 'Cement Mortar 1:6',
    mortarMixOther: '',

    doorFrameMaterial: 'Teak Wood',
    doorFrameMaterialOther: '',
    doorFrameSizeMm: '100 × 75 mm',
    doorFrameSizeOther: '',
    doorShutterMm: '32 mm',
    doorShutterOther: '',
    doorFinish: '1 mm Laminate',
    doorFinishOther: '',

    windowType: 'Aluminum',
    windowTypeOther: '',
    glassThicknessMm: '10 mm',
    glassThicknessOther: '',
    glassType: 'Toughened',
    glassTypeOther: '',

    flooringGroups: [
      {
        id: 'fg-1',
        name: 'Primary Rooms',
        material: 'Tile',
        materialOther: '',
        tileSizeMm: '600 × 600 mm',
        graniteFinish: 'Polished',
        roomIds: primaryRoomIds,
      },
    ],
    skirtingHeightMm: 100, // 4 in equivalent, always stored in mm

    kitchenTileSizeMm: '600 × 600 mm',
    kitchenTileHeight: '2.13 m (7 ft)',
    toiletTileSizeMm: '600 × 600 mm',
    toiletTileHeight: 'Match to Lintel Height',

    platformMaterial: 'Granite',
    platformMaterialOther: '',
    platformFinish: 'Polished',
    platformFinishOther: '',

    interiorPutty: true,
    emulsionRoomIds: paintEmulsionIds,
    enamelRoomIds: [],
    exteriorFinish: 'Putty',
    exteriorPaint: 'Exterior Weatherproof Emulsion',

    staircaseSameAsFlooring: true,
    staircaseMaterial: 'Granite',
    staircaseMaterialOther: '',
    staircaseRailing: 'Stainless Steel',
    staircaseRailingOther: '',
  }
}

export function createDefaultBrands() {
  const out = {}
  for (const cat of BRAND_CATEGORIES) {
    out[cat.key] = cat.default
    out[`${cat.key}Other`] = ''
  }
  return out
}

export function createDefaultFinishCosts() {
  const out = {}
  for (const field of FINISH_COST_FIELDS) {
    out[field.key] = field.defaultRateSft
  }
  return out
}

/**
 * Collects a flat list of rooms across all floors with globally unique `uid`s.
 */
export function collectAllRooms(floorList, floorMetaMap, manualRoomsMap) {
  const out = []
  for (const floor of floorList || []) {
    const meta = floorMetaMap?.[floor.key] || createDefaultFloorMeta(floor)
    const rooms = Array.isArray(manualRoomsMap?.[floor.key]) ? manualRoomsMap[floor.key] : []
    for (const r of rooms) {
      out.push({
        ...r,
        uid: `${floor.key}:${r.id}`,
        floorKey: floor.key,
        floorLabel: floor.label,
        isTerrace: Boolean(meta.isTerrace),
        areaM2: pos(r.lengthM) * pos(r.widthM),
        perimeterM: 2 * (pos(r.lengthM) + pos(r.widthM)),
      })
    }
  }
  return out
}

/**
 * Auto-packs manual rooms into a crisp non-overlapping 2D floor plan layout
 * compatible with the existing PlanView.jsx SVG viewer AND Building3DView.jsx.
 */
export function buildPlanFromManualRooms(rooms, floorMeta = {}, floorLabel = 'Floor') {
  const safeRooms = Array.isArray(rooms) ? rooms.filter((r) => pos(r.lengthM) > 0 && pos(r.widthM) > 0) : []
  if (!safeRooms.length) return null

  const extMm = pos(floorMeta.extWallMm, 230)
  const intMm = pos(floorMeta.intWallMm, 115)
  const wallHeightMm = Math.round(pos(floorMeta.wallHeightM, 3.05) * 1000)

  const totalAreaMm2 = safeRooms.reduce((s, r) => s + r.lengthM * r.widthM * 1e6, 0)
  const targetRowMm = Math.max(
    Math.max(...safeRooms.map((r) => r.widthM * 1000)),
    Math.sqrt(totalAreaMm2) * 1.25,
  )

  let cursorX = 0
  let cursorY = 0
  let rowHeight = 0
  const placedRooms = []

  for (const room of safeRooms) {
    const wMm = room.widthM * 1000
    const lMm = room.lengthM * 1000
    if (cursorX > 0 && cursorX + wMm > targetRowMm) {
      cursorX = 0
      cursorY += rowHeight
      rowHeight = 0
    }
    placedRooms.push({
      id: room.id,
      name: room.name || room.type,
      type: room.type || 'Other',
      x: cursorX,
      y: cursorY,
      w: wMm,
      h: lMm,
      lengthM: room.lengthM,
      widthM: room.widthM,
      areaM2: room.lengthM * room.widthM,
    })
    cursorX += wMm
    rowHeight = Math.max(rowHeight, lMm)
  }

  const maxx = Math.max(...placedRooms.map((r) => r.x + r.w))
  const maxy = Math.max(...placedRooms.map((r) => r.y + r.h))

  const segments = []
  const wallRuns = []
  const cornerMap = new Map()
  let extLenMm = 0
  let intLenMm = 0
  let wallCounter = 1

  const addCorner = (x, y) => {
    const key = `${Math.round(x / 50) * 50}:${Math.round(y / 50) * 50}`
    if (!cornerMap.has(key)) cornerMap.set(key, { x, y })
  }

  const seenEdge = new Set()
  const addEdge = (x1, y1, x2, y2, isExternal) => {
    const a = `${Math.round(x1)},${Math.round(y1)}`
    const b = `${Math.round(x2)},${Math.round(y2)}`
    const key = a < b ? `${a}|${b}` : `${b}|${a}`
    if (seenEdge.has(key)) return
    seenEdge.add(key)
    const lenMm = Math.hypot(x2 - x1, y2 - y1)
    if (lenMm <= 1) return
    segments.push({ x1, y1, x2, y2, isExternal })
    const thk = isExternal ? extMm : intMm
    if (isExternal) extLenMm += lenMm
    else intLenMm += lenMm
    wallRuns.push({
      id: `R${wallCounter++}`,
      x1,
      y1,
      x2,
      y2,
      kind: isExternal ? 'external' : 'internal',
      thickness_mm: thk,
      gross_length_mm: Math.round(lenMm),
      net_length_mm: Math.round(lenMm),
      column_deduction_mm: 0,
      classification_source: 'manual_room_builder',
    })
  }

  const eps = 25
  for (const r of placedRooms) {
    const { x, y, w, h } = r
    addEdge(x, y, x + w, y, Math.abs(y) < eps)
    addEdge(x, y + h, x + w, y + h, Math.abs(y + h - maxy) < eps)
    addEdge(x, y, x, y + h, Math.abs(x) < eps)
    addEdge(x + w, y, x + w, y + h, Math.abs(x + w - maxx) < eps)
    addCorner(x, y)
    addCorner(x + w, y)
    addCorner(x, y + h)
    addCorner(x + w, y + h)
  }

  const colW = Math.max(230, extMm)
  const colH = Math.max(230, extMm)
  const colInstances = [...cornerMap.values()].map((pt, idx) => ({
    id: `C${idx + 1}`,
    x: pt.x,
    y: pt.y,
    cx: pt.x,
    cy: pt.y,
    width_mm: colW,
    height_mm: colH,
    type: 'RC Column',
  }))

  const extGrossM3 = (extLenMm * extMm * wallHeightMm) * 1e-9
  const intGrossM3 = (intLenMm * intMm * wallHeightMm) * 1e-9
  const totalNetM3 = extGrossM3 + intGrossM3
  const colVolM3 = (colInstances.length * colW * colH * wallHeightMm) * 1e-9

  return {
    file: `${floorLabel} (Manual Room Builder)`,
    source_type: 'manual_rooms',
    source_units: 'mm',
    wall_height_mm: wallHeightMm,
    built_up_area_m2: safeRooms.reduce((s, r) => s + r.lengthM * r.widthM, 0),
    walls: [
      {
        material: 'External Masonry',
        thickness_mm: extMm,
        total_length_mm: Math.round(extLenMm),
        gross_length_mm: Math.round(extLenMm),
        net_length_mm: Math.round(extLenMm),
        runs: wallRuns.filter((w) => w.kind === 'external'),
      },
      ...(intLenMm > 0
        ? [
            {
              material: 'Internal Partition',
              thickness_mm: intMm,
              total_length_mm: Math.round(intLenMm),
              gross_length_mm: Math.round(intLenMm),
              net_length_mm: Math.round(intLenMm),
              runs: wallRuns.filter((w) => w.kind === 'internal'),
            },
          ]
        : []),
    ],
    columns: [
      {
        type: 'RC Column',
        width_mm: colW,
        height_mm: colH,
        count: colInstances.length,
        volume_m3: colVolM3,
        instances: colInstances,
      },
    ],
    openings: [],
    volume: {
      gross_m3: round3(totalNetM3),
      net_m3: round3(totalNetM3),
      net_ft3: round2(totalNetM3 * M3_TO_FT3),
      column_deduction_m3: 0,
      opening_deduction_m3: 0,
      deduction_thickness_mm: extMm,
    },
    rooms: placedRooms,
    plan: {
      bounds: { minx: 0, miny: 0, maxx, maxy },
      segments,
      walls: wallRuns,
      columns: colInstances,
      openings: [],
      rooms: placedRooms,
    },
  }
}

/**
 * Extracts floor geometry stats from either a real DXF /analyze result or a manual room plan.
 */
export function summarizeFloorGeometry(analysis, rooms = [], meta = {}) {
  const inner = analysis?.geometry || analysis || null
  const roomAreaM2 = rooms.reduce((s, r) => s + pos(r.lengthM) * pos(r.widthM), 0)
  const roomPerimeterM = rooms.reduce((s, r) => s + 2 * (pos(r.lengthM) + pos(r.widthM)), 0)

  const wallHeightM = pos(meta.wallHeightM, pos(inner?.wall_height_mm, 3050) / 1000)
  const extWallMm = pos(meta.extWallMm, 230)
  const intWallMm = pos(meta.intWallMm, 115)

  let boundsAreaM2 = 0
  if (inner?.plan?.bounds) {
    const b = inner.plan.bounds
    boundsAreaM2 = Math.max(0, (b.maxx - b.minx) * (b.maxy - b.miny)) * 1e-6
  }

  const builtUpAreaM2 = roomAreaM2 > 0 ? roomAreaM2 : boundsAreaM2 > 0 ? boundsAreaM2 : 0
  const walls = Array.isArray(inner?.walls) ? inner.walls : []

  let extWallLenM = 0
  let intWallLenM = 0
  let extWallVolM3 = 0
  let intWallVolM3 = 0
  for (const g of walls) {
    const thkMm = pos(g.thickness_mm, extWallMm)
    const lenM = pos(g.net_length_mm ?? g.total_length_mm ?? g.gross_length_mm) / 1000
    const isInt = thkMm < 190 || /internal|partition/i.test(String(g.material || ''))
    const effThkMm = isInt ? pos(meta.intWallMm, thkMm) : pos(meta.extWallMm, thkMm)
    const vol = lenM * (effThkMm / 1000) * wallHeightM
    if (isInt) {
      intWallLenM += lenM
      intWallVolM3 += vol
    } else {
      extWallLenM += lenM
      extWallVolM3 += vol
    }
  }

  if (extWallLenM <= 0 && builtUpAreaM2 > 0) {
    const side = Math.sqrt(builtUpAreaM2)
    extWallLenM = side * 4
    extWallVolM3 = extWallLenM * (extWallMm / 1000) * wallHeightM
  }

  const cols = Array.isArray(inner?.columns) ? inner.columns : []
  let colCount = 0
  let colVolM3 = 0
  for (const c of cols) {
    const cnt = pos(c.count, 1)
    colCount += cnt
    colVolM3 += (pos(c.width_mm, 230) * pos(c.height_mm, 300) * (wallHeightM * 1000) * cnt) * 1e-9
  }
  if (colCount === 0 && builtUpAreaM2 > 0) {
    colCount = Math.max(4, Math.ceil(builtUpAreaM2 / 14) + 2)
    colVolM3 = colCount * 0.23 * 0.30 * wallHeightM
  }

  const openings = Array.isArray(inner?.openings) ? inner.openings : []
  return {
    builtUpAreaM2,
    roomPerimeterM: roomPerimeterM > 0 ? roomPerimeterM : extWallLenM + 2 * intWallLenM,
    wallHeightM,
    extWallMm,
    intWallMm,
    extWallLenM,
    intWallLenM,
    extWallVolM3,
    intWallVolM3,
    colCount,
    colVolM3,
    dxfOpenings: openings,
    hasKitchen: rooms.some((r) => r.type === 'Kitchen'),
    hasToilet: rooms.some((r) => r.type === 'Toilet / Bathroom'),
    kitchenPerimeterM: rooms.filter((r) => r.type === 'Kitchen').reduce((s, r) => s + 2 * (r.lengthM + r.widthM), 0),
    kitchenWidthM: rooms.filter((r) => r.type === 'Kitchen').reduce((s, r) => s + Math.max(r.lengthM, r.widthM), 0),
    toiletPerimeterM: rooms.filter((r) => r.type === 'Toilet / Bathroom').reduce((s, r) => s + 2 * (r.lengthM + r.widthM), 0),
  }
}

/**
 * Seeds the Opening Schedule from detected DXF openings (or residential defaults
 * on non-terrace floors). Terrace floors receive no auto-seeded doors/windows.
 */
export function seedOpeningSchedule(floorList, floorMetaMap, floorAnalysesMap, manualRoomsMap) {
  const rows = []
  let seq = 1
  for (const floor of floorList || []) {
    const meta = floorMetaMap?.[floor.key] || createDefaultFloorMeta(floor)
    const analysis = floorAnalysesMap?.[floor.key]?.combined || null
    const rooms = manualRoomsMap?.[floor.key] || []
    if (!analysis && rooms.length === 0) continue
    if (meta.isTerrace) continue

    const inner = analysis?.geometry || analysis || {}
    const dxfOpenings = Array.isArray(inner.openings) ? inner.openings : []
    if (dxfOpenings.length > 0) {
      const grouped = new Map()
      for (const op of dxfOpenings) {
        const type = String(op.type || 'window').toLowerCase()
        if (!['door', 'window', 'ventilator'].includes(type)) continue
        const wM = pos(op.width_mm ?? op.measured_width_mm ?? op.nominal_width_mm, type === 'door' ? 914 : 1524) / 1000
        const hM = pos(op.assumed_height_mm ?? op.height_mm, type === 'door' ? 2134 : type === 'ventilator' ? 610 : 1219) / 1000
        const sillM = op.sill_level_mm != null ? Number(op.sill_level_mm) / 1000 : type === 'door' ? 0 : type === 'ventilator' ? 1.83 : 0.91
        const lintelM = op.lintel_level_mm != null ? Number(op.lintel_level_mm) / 1000 : sillM + hM
        const label = String(op.name || (type === 'door' ? 'Door' : type === 'ventilator' ? 'Ventilator' : 'Window'))
        const gKey = `${type}|${label}|${wM.toFixed(2)}|${hM.toFixed(2)}`
        const prev = grouped.get(gKey)
        if (prev) prev.count += 1
        else {
          grouped.set(gKey, {
            id: `op-${seq++}`,
            floorKey: floor.key,
            floorLabel: floor.label,
            type,
            label,
            widthM: round3(wM),
            heightM: round3(hM),
            sillM: round2(sillM),
            lintelM: round2(lintelM),
            count: 1,
          })
        }
      }
      rows.push(...grouped.values())
    } else {
      rows.push(
        {
          id: `op-${seq++}`,
          floorKey: floor.key,
          floorLabel: floor.label,
          type: 'door',
          label: 'Main Door',
          widthM: 1.067, // 3'-6"
          heightM: 2.134, // 7'-0"
          sillM: 0,
          lintelM: 2.13,
          count: 1,
        },
        {
          id: `op-${seq++}`,
          floorKey: floor.key,
          floorLabel: floor.label,
          type: 'door',
          label: 'Internal Door',
          widthM: 0.914, // 3'-0"
          heightM: 2.134,
          sillM: 0,
          lintelM: 2.13,
          count: Math.max(1, rooms.filter((r) => !['Living / Hall', 'Dining', 'Corridor / Passage'].includes(r.type)).length),
        },
        {
          id: `op-${seq++}`,
          floorKey: floor.key,
          floorLabel: floor.label,
          type: 'window',
          label: 'Window',
          widthM: 1.524, // 5'-0"
          heightM: 1.219, // 4'-0"
          sillM: 0.91,
          lintelM: 2.13,
          count: Math.max(2, rooms.filter((r) => !['Toilet / Bathroom', 'Corridor / Passage', 'Staircase'].includes(r.type)).length),
        },
      )
    }
  }
  return rows
}

/**
 * Water Tank sizing per IS 1172 / NBC 2016 (135 LPCD) & IS 2470 Part 1.
 * Excludes Terrace / Roof floors from occupancy & built-up area.
 */
export function computeTankSizing(floorList, floorMetaMap, floorAnalysesMap, manualRoomsMap) {
  let occupiedAreaM2 = 0
  for (const floor of floorList || []) {
    const meta = floorMetaMap?.[floor.key] || createDefaultFloorMeta(floor)
    if (meta.isTerrace) continue
    const analysis = floorAnalysesMap?.[floor.key]?.combined || null
    const rooms = manualRoomsMap?.[floor.key] || []
    if (!analysis && rooms.length === 0) continue
    occupiedAreaM2 += summarizeFloorGeometry(analysis, rooms, meta).builtUpAreaM2
  }
  const occupiedAreaSft = occupiedAreaM2 * M2_TO_FT2
  const occupancy = Math.max(4, Math.ceil(occupiedAreaSft / 150))
  const dailyDemandL = occupancy * 135
  const ugSumpL = 5000 // Standard residential minimum reserve (editable)
  const septicL = Math.max(3000, Math.ceil((occupancy * 350) / 500) * 500) // IS 2470 Part 1
  const overheadL = Math.max(1000, Math.ceil((occupancy * 135) / 500) * 500) // IS 1172 / NBC 2016
  return {
    occupiedAreaM2: round2(occupiedAreaM2),
    occupiedAreaSft: round2(occupiedAreaSft),
    occupancy,
    dailyDemandL,
    ugSumpL,
    septicL,
    overheadL,
  }
}

export function createDefaultTankConfig(sizing) {
  return {
    includeUgSump: true,
    ugSumpL: sizing?.ugSumpL || 5000,
    includeSepticTank: true,
    septicL: sizing?.septicL || 3000,
    includeOverheadTank: true,
    overheadL: sizing?.overheadL || 1000,
    ohtType: 'RCC Overhead Tank',
    includeTerraceWaterproofing: true,
    includeCoolRoofTile: true,
  }
}

/**
 * Determines which Basic Cost of Finishes fields are actively used in the BOQ.
 */
export function computeActiveFinishKeys({ allRooms, openings, tanks, specs }) {
  const active = new Set()
  const nonTerraceRooms = allRooms.filter((r) => !r.isTerrace)
  const groups = Array.isArray(specs?.flooringGroups) ? specs.flooringGroups : []
  const hasTileGroup = groups.some((g) => resolveChoice(g.material, g.materialOther) === 'Tile' && g.roomIds.length > 0)
  const hasGraniteGroup = groups.some((g) => resolveChoice(g.material, g.materialOther) === 'Granite' && g.roomIds.length > 0)
  const hasAssignedFloorRooms = groups.some((g) => g.roomIds.length > 0)
  if (hasTileGroup || (!hasGraniteGroup && nonTerraceRooms.length > 0)) active.add('floorTileSft')
  if (hasGraniteGroup) active.add('floorGraniteSft')
  if (hasAssignedFloorRooms || nonTerraceRooms.length > 0) active.add('skirtingGraniteSft')
  if (allRooms.some((r) => r.type === 'Kitchen')) {
    active.add('kitchenWallTileSft')
    active.add('kitchenPlatformGraniteSft')
  }
  if (allRooms.some((r) => r.type === 'Toilet / Bathroom')) active.add('toiletWallTileSft')
  if (tanks?.includeCoolRoofTile) active.add('coolRoofTileSft')
  if ((openings || []).some((o) => o.type === 'door' && pos(o.count) > 0)) active.add('doorLockNos')
  if ((openings || []).some((o) => o.type === 'window' && pos(o.count) > 0)) {
    active.add('windowGlazingSft')
    active.add('jambGraniteSft')
  }
  return active
}

function displayFromMetric(qtyMetric, ratePerMetric, metricUnit) {
  return {
    metric: { qty: qtyMetric, rate: ratePerMetric, unit: metricUnit },
    convert(unitSystem) {
      if (unitSystem === 'metric') {
        const displayUnit = metricUnit === 'cum' ? 'cum' : metricUnit === 'sqm' ? 'sqm' : metricUnit === 'rm' ? 'rm' : metricUnit === 'kg' ? 'kg' : metricUnit
        return { qty: qtyMetric, rate: ratePerMetric, unit: displayUnit, factor: 1 }
      }
      if (metricUnit === 'cum') {
        return { qty: qtyMetric * M3_TO_FT3, rate: ratePerMetric / M3_TO_FT3, unit: 'cft', factor: M3_TO_FT3 }
      }
      if (metricUnit === 'sqm') {
        return { qty: qtyMetric * M2_TO_FT2, rate: ratePerMetric / M2_TO_FT2, unit: 'sft', factor: M2_TO_FT2 }
      }
      if (metricUnit === 'rm') {
        return { qty: qtyMetric * M_TO_FT, rate: ratePerMetric / M_TO_FT, unit: 'rft', factor: M_TO_FT }
      }
      return { qty: qtyMetric, rate: ratePerMetric, unit: metricUnit, factor: 1 }
    },
  }
}

export function convertQtyToDisplay(qtyMetric, metricUnit, unitSystem) {
  return displayFromMetric(Number(qtyMetric || 0), 0, metricUnit).convert(unitSystem)
}

export function convertQtyFromDisplayToMetric(displayQty, metricUnit, unitSystem) {
  const q = Math.max(0, Number(displayQty || 0))
  if (unitSystem === 'metric') return q
  if (metricUnit === 'cum') return q / M3_TO_FT3
  if (metricUnit === 'sqm') return q / M2_TO_FT2
  if (metricUnit === 'rm') return q / M_TO_FT
  return q
}

export function convertRateFromDisplayToMetric(displayRate, metricUnit, unitSystem) {
  const r = Math.max(0, Number(displayRate || 0))
  if (unitSystem === 'metric') return r
  if (metricUnit === 'cum') return r * M3_TO_FT3
  if (metricUnit === 'sqm') return r * M2_TO_FT2
  if (metricUnit === 'rm') return r * M_TO_FT
  return r
}

/**
 * Generates the complete Final BOQ, Consolidated BOM (14+ materials),
 * and Floor-wise Abstract Summary using canonical Metric math.
 */
export function computeStudioBoqReport({
  projectName = 'Residential Building Project',
  floorList = [],
  floorMetaMap = {},
  floorAnalysesMap = {},
  manualRoomsMap = {},
  openings = [],
  tanks = null,
  specs = null,
  brands = null,
  finishCosts = null,
  rowOverrides = {}, // { [rowId]: { qtyMetric?: number, ratePerMetric?: number } }
}) {
  const allRooms = collectAllRooms(floorList, floorMetaMap, manualRoomsMap)
  const resolvedSpecs = specs || createDefaultSpecs(allRooms)
  const resolvedBrands = brands || createDefaultBrands()
  const resolvedCosts = { ...createDefaultFinishCosts(), ...(finishCosts || {}) }
  const sizing = computeTankSizing(floorList, floorMetaMap, floorAnalysesMap, manualRoomsMap)
  const resolvedTanks = tanks || createDefaultTankConfig(sizing)

  const wallMat = resolveChoice(resolvedSpecs.wallMaterial, resolvedSpecs.wallMaterialOther)
  const mortarMix = resolveChoice(resolvedSpecs.mortarMix, resolvedSpecs.mortarMixOther)
  const doorFrame = resolveChoice(resolvedSpecs.doorFrameMaterial, resolvedSpecs.doorFrameMaterialOther)
  const doorFrameSize = resolveChoice(resolvedSpecs.doorFrameSizeMm, resolvedSpecs.doorFrameSizeOther)
  const doorShutter = resolveChoice(resolvedSpecs.doorShutterMm, resolvedSpecs.doorShutterOther)
  const doorFinish = resolveChoice(resolvedSpecs.doorFinish, resolvedSpecs.doorFinishOther)
  const winType = resolveChoice(resolvedSpecs.windowType, resolvedSpecs.windowTypeOther)
  const glassThick = resolveChoice(resolvedSpecs.glassThicknessMm, resolvedSpecs.glassThicknessOther)
  const glassType = resolveChoice(resolvedSpecs.glassType, resolvedSpecs.glassTypeOther)
  const glassLabel = formatGlassSpec(glassThick, glassType)
  const platformMat = resolveChoice(resolvedSpecs.platformMaterial, resolvedSpecs.platformMaterialOther)
  const platformFinish = resolveChoice(resolvedSpecs.platformFinish, resolvedSpecs.platformFinishOther)
  const kitchenTileSize = resolveChoice(resolvedSpecs.kitchenTileSizeMm, resolvedSpecs.kitchenTileSizeOther)
  const kitchenTileHt = resolveChoice(resolvedSpecs.kitchenTileHeight, resolvedSpecs.kitchenTileHeightOther)
  const toiletTileSize = resolveChoice(resolvedSpecs.toiletTileSizeMm, resolvedSpecs.toiletTileSizeOther)
  const toiletTileHt = resolveChoice(resolvedSpecs.toiletTileHeight, resolvedSpecs.toiletTileHeightOther)
  const exteriorFinish = resolveChoice(resolvedSpecs.exteriorFinish, resolvedSpecs.exteriorFinishOther)
  const exteriorPaint = resolveChoice(resolvedSpecs.exteriorPaint, resolvedSpecs.exteriorPaintOther)
  const stairMaterial = resolvedSpecs.staircaseSameAsFlooring
    ? null
    : resolveChoice(resolvedSpecs.staircaseMaterial, resolvedSpecs.staircaseMaterialOther)
  const stairRailing = resolveChoice(resolvedSpecs.staircaseRailing, resolvedSpecs.staircaseRailingOther)
  const cementBrand = resolveChoice(resolvedBrands.cement, resolvedBrands.cementOther)
  const steelBrand = resolveChoice(resolvedBrands.steel, resolvedBrands.steelOther)
  const brickBrand = resolveChoice(resolvedBrands.bricks, resolvedBrands.bricksOther)
  const tileBrand = resolveChoice(resolvedBrands.floorTiles, resolvedBrands.floorTilesOther)
  const graniteBrand = resolveChoice(resolvedBrands.granite, resolvedBrands.graniteOther)
  const paintBrand = resolveChoice(resolvedBrands.paints, resolvedBrands.paintsOther)
  const wpBrand = resolveChoice(resolvedBrands.waterproofing, resolvedBrands.waterproofingOther)
  const doorBrand = resolveChoice(resolvedBrands.doors, resolvedBrands.doorsOther)
  const hwBrand = resolveChoice(resolvedBrands.hardware, resolvedBrands.hardwareOther)
  const winBrand = resolveChoice(resolvedBrands.windowProfiles, resolvedBrands.windowProfilesOther)
  const glassBrand = resolveChoice(resolvedBrands.glass, resolvedBrands.glassOther)
  const plumbBrand = resolveChoice(resolvedBrands.plumbing, resolvedBrands.plumbingOther)
  const elecBrand = resolveChoice(resolvedBrands.electrical, resolvedBrands.electricalOther)
  const ohtDefaultBrand = /steel/i.test(resolvedTanks.ohtType || '') ? 'Purever' : 'Sintex'
  const ohtBrand = resolveChoice(resolvedBrands.overheadTank || ohtDefaultBrand, resolvedBrands.overheadTankOther)

  const activeFloors = floorList.filter((floor) => {
    const hasDxf = Boolean(floorAnalysesMap?.[floor.key]?.combined)
    const hasRooms = Boolean(manualRoomsMap?.[floor.key]?.length)
    return hasDxf || hasRooms
  })

  const items = []
  const sectionTotals = new Map()
  const addSectionAmount = (sectionName, amt) => {
    sectionTotals.set(sectionName, (sectionTotals.get(sectionName) || 0) + amt)
  }

  const pushItem = ({
    id,
    slNo,
    section,
    floorLabel,
    heading,
    description,
    metricUnit,
    defaultQtyMetric,
    defaultRatePerMetric,
    isEstimatedRebar = false,
  }) => {
    const ov = rowOverrides?.[id] || {}
    const qtyMetric = ov.qtyMetric != null && Number.isFinite(Number(ov.qtyMetric)) ? Number(ov.qtyMetric) : Number(defaultQtyMetric || 0)
    const ratePerMetric = ov.ratePerMetric != null && Number.isFinite(Number(ov.ratePerMetric)) ? Number(ov.ratePerMetric) : Number(defaultRatePerMetric || 0)
    if (qtyMetric <= 0 && ov.qtyMetric == null) return null
    const amount = round2(qtyMetric * ratePerMetric)
    const row = {
      id,
      slNo,
      section,
      floorLabel,
      heading,
      description,
      metricUnit,
      qtyMetric,
      ratePerMetric,
      amount,
      isEstimatedRebar,
      isOverridden: ov.qtyMetric != null || ov.ratePerMetric != null,
    }
    items.push(row)
    addSectionAmount(section, amount)
    return row
  }

  // Accumulators for complete Consolidated BOM (14+ materials)
  let totalConcreteM3 = 0
  let totalPccM3 = 0
  let totalBrickM3 = 0
  let totalSteelKg = 0
  let totalPlasterM2 = 0
  let totalPuttyM2 = 0
  let totalInteriorPaintM2 = 0
  let totalExteriorPaintM2 = 0
  let totalFloorTileM2 = 0
  let totalWallTileM2 = 0
  let totalGraniteM2 = 0
  let totalWaterproofM2 = 0
  let totalDoorsNos = 0
  let totalWindowsNos = 0
  let totalWindowsM2 = 0
  let totalBuiltUpM2 = 0

  const lowestNonTerraceFloor = activeFloors.find((f) => !(floorMetaMap?.[f.key]?.isTerrace)) || activeFloors[0]
  const highestFloor = activeFloors[activeFloors.length - 1] || null
  const terraceFloor = activeFloors.find((f) => floorMetaMap?.[f.key]?.isTerrace) || highestFloor

  // Floor-by-floor Civil & Finish Calculations
  for (const floor of activeFloors) {
    const meta = floorMetaMap?.[floor.key] || createDefaultFloorMeta(floor)
    const rooms = Array.isArray(manualRoomsMap?.[floor.key]) ? manualRoomsMap[floor.key] : []
    const analysis = floorAnalysesMap?.[floor.key]?.combined || null
    const geom = summarizeFloorGeometry(analysis, rooms, meta)
    const section = `${floor.label} Civil Works`
    const isGround = lowestNonTerraceFloor?.key === floor.key

    if (!meta.isTerrace) totalBuiltUpM2 += geom.builtUpAreaM2

    const plinthH = isGround ? pos(meta.plinthHeightM, 0.61) : 0
    const floorOpenings = openings.filter((o) => o.floorKey === floor.key)
    const doorOpenings = floorOpenings.filter((o) => o.type === 'door' && pos(o.count) > 0)
    const winOpenings = floorOpenings.filter((o) => o.type === 'window' && pos(o.count) > 0)
    const openingAreaM2 = floorOpenings.reduce((s, o) => s + pos(o.widthM) * pos(o.heightM) * pos(o.count), 0)
    const openingDedVolM3 = floorOpenings.reduce(
      (s, o) => s + (pos(o.widthM) * pos(o.heightM) > 0.1 ? pos(o.widthM) * pos(o.heightM) * (geom.extWallMm / 1000) * pos(o.count) : 0),
      0,
    )

    // 1. Substructure (Lowest non-terrace floor only)
    if (isGround && geom.builtUpAreaM2 > 0) {
      const excVolM3 = Math.max(geom.colCount * 1.5 * 1.5 * 1.52, geom.builtUpAreaM2 * 0.42)
      const earthFillM3 = geom.builtUpAreaM2 * Math.max(0.45, plinthH)
      const pccM3 = geom.builtUpAreaM2 * 0.125 + geom.colCount * 1.5 * 1.5 * 0.15
      totalPccM3 += pccM3

      pushItem({
        id: `${floor.key}:1a`,
        slNo: '1a',
        section,
        floorLabel: floor.label,
        heading: 'Earthwork',
        description: 'Earthwork excavation in all classes of soil up to 1.52 m depth for footings & foundation trenches',
        metricUnit: 'cum',
        defaultQtyMetric: round3(excVolM3),
        defaultRatePerMetric: 320,
      })
      pushItem({
        id: `${floor.key}:1b`,
        slNo: '1b',
        section,
        floorLabel: floor.label,
        heading: 'Earthwork',
        description: 'Earthwork filling inside plinth basement in 150 mm compacted layers with watering',
        metricUnit: 'cum',
        defaultQtyMetric: round3(earthFillM3),
        defaultRatePerMetric: 420,
      })
      pushItem({
        id: `${floor.key}:2`,
        slNo: '2',
        section,
        floorLabel: floor.label,
        heading: 'PCC',
        description: `P.C.C 1:4:8 mix using 40 mm hard blue granite metal (${cementBrand} cement)`,
        metricUnit: 'cum',
        defaultQtyMetric: round3(pccM3),
        defaultRatePerMetric: 5400,
      })
      pushItem({
        id: `${floor.key}:2a`,
        slNo: '2a',
        section,
        floorLabel: floor.label,
        heading: 'Anti-Termite',
        description: 'Pre-constructional anti-termite chemical treatment as per IS 6313-1981',
        metricUnit: 'sqm',
        defaultQtyMetric: round2(geom.builtUpAreaM2),
        defaultRatePerMetric: 145,
      })
    }

    // 2. RCC & Estimated Reinforcement Steel
    const footingM3 = isGround ? geom.colCount * 1.35 * 1.35 * 0.35 : 0
    const plinthBeamM3 = isGround ? geom.extWallLenM * 0.23 * 0.30 : 0
    const beamM3 = (geom.extWallLenM + geom.intWallLenM * 0.5) * 0.23 * 0.30
    const slabM3 = geom.builtUpAreaM2 * 0.125
    const lintelM3 = floorOpenings.reduce((s, o) => s + (pos(o.widthM) + 0.30) * 0.23 * 0.15 * pos(o.count), 0)
    const stairM3 = meta.hasStaircase ? 1.85 : 0
    const rccM3 = footingM3 + plinthBeamM3 + geom.colVolM3 + beamM3 + slabM3 + lintelM3 + stairM3
    const steelKg = rccM3 * 95 // Estimated 95 kg/m³ — strictly flagged vs BBS
    totalConcreteM3 += rccM3
    totalSteelKg += steelKg

    pushItem({
      id: `${floor.key}:3`,
      slNo: '3',
      section,
      floorLabel: floor.label,
      heading: 'RCC M20',
      description: `R.C.C M20 (1:1.5:3) — ${isGround ? 'footings, plinth beams, ' : ''}columns (${geom.colCount} nos), beams, lintels${meta.hasStaircase ? ', staircase' : ''} & roof slab (${cementBrand})`,
      metricUnit: 'cum',
      defaultQtyMetric: round3(rccM3),
      defaultRatePerMetric: 6900,
    })
    pushItem({
      id: `${floor.key}:4`,
      slNo: '4',
      section,
      floorLabel: floor.label,
      heading: 'Reinforcement Steel',
      description: `Fe500D HYSD TMT reinforcement steel (${steelBrand}) — estimated factor 95 kg/m³; verify actual bars in BBS Schedule`,
      metricUnit: 'kg',
      defaultQtyMetric: round2(steelKg),
      defaultRatePerMetric: 82,
      isEstimatedRebar: true,
    })

    // 3. Masonry
    const extBrickM3 = Math.max(0, geom.extWallVolM3 - openingDedVolM3)
    const intBrickM3 = geom.intWallVolM3
    totalBrickM3 += extBrickM3 + intBrickM3
    if (extBrickM3 > 0) {
      pushItem({
        id: `${floor.key}:5a`,
        slNo: '5a',
        section,
        floorLabel: floor.label,
        heading: 'Masonry',
        description: `External ${wallMat} masonry (${Math.round(geom.extWallMm)} mm thk) in ${mortarMix} (${brickBrand})`,
        metricUnit: 'cum',
        defaultQtyMetric: round3(extBrickM3),
        defaultRatePerMetric: 6100,
      })
    }
    if (intBrickM3 > 0) {
      pushItem({
        id: `${floor.key}:5b`,
        slNo: '5b',
        section,
        floorLabel: floor.label,
        heading: 'Masonry',
        description: `Internal ${wallMat} partition (${Math.round(geom.intWallMm)} mm thk) in ${mortarMix} (${brickBrand})`,
        metricUnit: 'cum',
        defaultQtyMetric: round3(intBrickM3),
        defaultRatePerMetric: 6250,
      })
    }

    // 4. Plastering (IS 1200-style opening deductions for faces)
    let plasterOpeningDedM2 = 0
    for (const op of floorOpenings) {
      const a = pos(oArea(op))
      if (a > 3.0) plasterOpeningDedM2 += a * 2 * pos(op.count)
      else if (a > 0.5) plasterOpeningDedM2 += a * 1 * pos(op.count)
    }
    const grossWallPlasterM2 = (geom.extWallLenM + geom.intWallLenM) * 2 * geom.wallHeightM
    const netWallPlasterM2 = Math.max(0, grossWallPlasterM2 - plasterOpeningDedM2)
    const ceilingPlasterM2 = geom.builtUpAreaM2 * 1.15
    totalPlasterM2 += netWallPlasterM2 + ceilingPlasterM2

    pushItem({
      id: `${floor.key}:6a`,
      slNo: '6a',
      section,
      floorLabel: floor.label,
      heading: 'Plastering',
      description: `12 mm thick wall plastering in C.M 1:5 mix (net of opening deductions) (${cementBrand})`,
      metricUnit: 'sqm',
      defaultQtyMetric: round2(netWallPlasterM2),
      defaultRatePerMetric: 380,
    })
    pushItem({
      id: `${floor.key}:6b`,
      slNo: '6b',
      section,
      floorLabel: floor.label,
      heading: 'Plastering',
      description: `12 mm thick ceiling, beam & column plastering in C.M 1:3 mix (${cementBrand})`,
      metricUnit: 'sqm',
      defaultQtyMetric: round2(ceilingPlasterM2),
      defaultRatePerMetric: 420,
    })

    // 5. Putty & Painting (Explicitly INCLUDED — prototype dropped these!)
    const floorRooms = allRooms.filter((r) => r.floorKey === floor.key)
    const internalPaintAreaM2 = floorRooms.length > 0
      ? Math.max(0, floorRooms.reduce((s, r) => s + r.perimeterM * geom.wallHeightM + r.areaM2, 0) - openingAreaM2)
      : netWallPlasterM2 * 0.65 + ceilingPlasterM2
    const extPaintAreaM2 = geom.extWallLenM * geom.wallHeightM

    if (resolvedSpecs.interiorPutty && !meta.isTerrace && internalPaintAreaM2 > 0) {
      totalPuttyM2 += internalPaintAreaM2
      pushItem({
        id: `${floor.key}:6c`,
        slNo: '6c',
        section,
        floorLabel: floor.label,
        heading: 'Putty & Painting',
        description: `Interior wall & ceiling putty (2 coats) with primer (${paintBrand})`,
        metricUnit: 'sqm',
        defaultQtyMetric: round2(internalPaintAreaM2),
        defaultRatePerMetric: 145,
      })
    }

    if (!meta.isTerrace && internalPaintAreaM2 > 0) {
      const emulsionRooms = floorRooms.filter((r) => (resolvedSpecs.emulsionRoomIds || []).includes(r.uid))
      const enamelRooms = floorRooms.filter((r) => (resolvedSpecs.enamelRoomIds || []).includes(r.uid))
      const emArea = emulsionRooms.length > 0
        ? emulsionRooms.reduce((s, r) => s + r.perimeterM * geom.wallHeightM + r.areaM2, 0)
        : enamelRooms.length === 0 ? internalPaintAreaM2 : 0
      const enArea = enamelRooms.reduce((s, r) => s + r.perimeterM * geom.wallHeightM, 0)

      if (emArea > 0) {
        totalInteriorPaintM2 += emArea
        pushItem({
          id: `${floor.key}:6d`,
          slNo: '6d',
          section,
          floorLabel: floor.label,
          heading: 'Putty & Painting',
          description: `Interior emulsion painting (2 coats over primer) — ${emulsionRooms.length ? emulsionRooms.map((r) => r.name).join(', ') : 'General Interior'} (${paintBrand})`,
          metricUnit: 'sqm',
          defaultQtyMetric: round2(emArea),
          defaultRatePerMetric: 210,
        })
      }
      if (enArea > 0) {
        totalInteriorPaintM2 += enArea
        pushItem({
          id: `${floor.key}:6e`,
          slNo: '6e',
          section,
          floorLabel: floor.label,
          heading: 'Putty & Painting',
          description: `Interior enamel painting (2 coats) — ${enamelRooms.map((r) => r.name).join(', ')} (${paintBrand})`,
          metricUnit: 'sqm',
          defaultQtyMetric: round2(enArea),
          defaultRatePerMetric: 255,
        })
      }
    }

    if (extPaintAreaM2 > 0) {
      totalExteriorPaintM2 += extPaintAreaM2
      pushItem({
        id: `${floor.key}:6f`,
        slNo: '6f',
        section,
        floorLabel: floor.label,
        heading: 'Putty & Painting',
        description: `Exterior ${exteriorFinish} finish & ${exteriorPaint} (${paintBrand})`,
        metricUnit: 'sqm',
        defaultQtyMetric: round2(extPaintAreaM2),
        defaultRatePerMetric: /textured/i.test(exteriorFinish) ? 360 : /no putty/i.test(exteriorFinish) ? 210 : 240,
      })
    }

    // 6. Flooring Groups & Skirting (Terrace rooms NEVER auto-receive primary flooring!)
    let skirtingLenM = 0
    if (!meta.isTerrace) {
      let groupIdx = 1
      let assignedAnyRoom = false
      for (const grp of resolvedSpecs.flooringGroups || []) {
        const gRooms = floorRooms.filter((r) => (grp.roomIds || []).includes(r.uid))
        if (!gRooms.length) continue
        assignedAnyRoom = true
        const areaM2 = gRooms.reduce((s, r) => s + r.areaM2, 0) * 1.05 // 5% cutting/wastage allowance
        skirtingLenM += gRooms.reduce((s, r) => s + r.perimeterM, 0)
        const mat = resolveChoice(grp.material, grp.materialOther)
        const isGranite = /granite|marble/i.test(mat)
        if (isGranite) totalGraniteM2 += areaM2
        else totalFloorTileM2 += areaM2
        const baseCostSft = isGranite ? pos(resolvedCosts.floorGraniteSft, 220) : pos(resolvedCosts.floorTileSft, 80)
        const ratePerSqm = baseCostSft * M2_TO_FT2 + 680 // exact +₹680/sqm (+₹63/sft) laying allowance
        pushItem({
          id: `${floor.key}:7.${groupIdx}`,
          slNo: `7.${groupIdx}`,
          section,
          floorLabel: floor.label,
          heading: 'Flooring & Skirting',
          description: `${mat} flooring for ${grp.name} (${gRooms.map((r) => r.name).join(', ')}) — ${isGranite ? `${grp.graniteFinish} finish` : grp.tileSizeMm}, incl. 5% wastage (${isGranite ? graniteBrand : tileBrand})`,
          metricUnit: 'sqm',
          defaultQtyMetric: round2(areaM2),
          defaultRatePerMetric: round2(ratePerSqm),
        })
        groupIdx += 1
      }
      if (!assignedAnyRoom && geom.builtUpAreaM2 > 0 && floorRooms.length === 0) {
        const floorQtyWastage = geom.builtUpAreaM2 * 1.05
        totalFloorTileM2 += floorQtyWastage
        skirtingLenM += geom.roomPerimeterM
        pushItem({
          id: `${floor.key}:7.1`,
          slNo: '7.1',
          section,
          floorLabel: floor.label,
          heading: 'Flooring & Skirting',
          description: `Tile flooring (${resolvedSpecs.flooringGroups?.[0]?.tileSizeMm || '600 × 600 mm'}) w/ polymer grout, incl. 5% wastage (${tileBrand})`,
          metricUnit: 'sqm',
          defaultQtyMetric: round2(floorQtyWastage),
          defaultRatePerMetric: round2(pos(resolvedCosts.floorTileSft, 80) * M2_TO_FT2 + 680),
        })
      }

      if (skirtingLenM > 0) {
        const skirtHtM = pos(resolvedSpecs.skirtingHeightMm, 100) / 1000
        totalGraniteM2 += skirtingLenM * skirtHtM
        const skirtRateRm = pos(resolvedCosts.skirtingGraniteSft, 220) * M2_TO_FT2 * skirtHtM + 260
        pushItem({
          id: `${floor.key}:8`,
          slNo: '8',
          section,
          floorLabel: floor.label,
          heading: 'Flooring & Skirting',
          description: `${Math.round(pos(resolvedSpecs.skirtingHeightMm, 100))} mm height granite skirting (19 mm thick) (${graniteBrand})`,
          metricUnit: 'rm',
          defaultQtyMetric: round2(skirtingLenM),
          defaultRatePerMetric: round2(skirtRateRm),
        })
      }

      // 7. Kitchen Wall Tile, Toilet Wall Tile & Kitchen Platform (Explicitly INCLUDED!)
      if (geom.hasKitchen) {
        const kHtM = resolveTileHeightM(kitchenTileHt, geom.wallHeightM)
        const kWallAreaM2 = geom.kitchenPerimeterM * kHtM * 0.78
        totalWallTileM2 += kWallAreaM2
        pushItem({
          id: `${floor.key}:7k`,
          slNo: '7.k',
          section,
          floorLabel: floor.label,
          heading: 'Wall Tiles & Platform',
          description: `Kitchen glazed wall tile (${kitchenTileSize}, height ${kitchenTileHt}) (${tileBrand})`,
          metricUnit: 'sqm',
          defaultQtyMetric: round2(kWallAreaM2),
          defaultRatePerMetric: round2(pos(resolvedCosts.kitchenWallTileSft, 80) * M2_TO_FT2 + 625),
        })
        const platformAreaM2 = Math.max(1.5, geom.kitchenWidthM * 0.61)
        totalGraniteM2 += platformAreaM2
        pushItem({
          id: `${floor.key}:7kp`,
          slNo: '7.kp',
          section,
          floorLabel: floor.label,
          heading: 'Wall Tiles & Platform',
          description: `Kitchen platform slab — ${platformMat} (${platformFinish} finish, 19 mm thick w/ edge moulding) (${graniteBrand})`,
          metricUnit: 'sqm',
          defaultQtyMetric: round2(platformAreaM2),
          defaultRatePerMetric: round2(pos(resolvedCosts.kitchenPlatformGraniteSft, 220) * M2_TO_FT2 + 1290),
        })
      }
      if (geom.hasToilet) {
        const tHtM = resolveTileHeightM(toiletTileHt, geom.wallHeightM)
        const tWallAreaM2 = geom.toiletPerimeterM * tHtM * 0.85
        totalWallTileM2 += tWallAreaM2
        pushItem({
          id: `${floor.key}:7t`,
          slNo: '7.t',
          section,
          floorLabel: floor.label,
          heading: 'Wall Tiles & Platform',
          description: `Toilet ceramic wall dado tile (${toiletTileSize}, height ${toiletTileHt}) (${tileBrand})`,
          metricUnit: 'sqm',
          defaultQtyMetric: round2(tWallAreaM2),
          defaultRatePerMetric: round2(pos(resolvedCosts.toiletWallTileSft, 80) * M2_TO_FT2 + 625),
        })
      }
    }

    // 8. Window Jambs Granite
    const jambAreaM2 = winOpenings.reduce((s, o) => s + (2 * pos(o.heightM) + pos(o.widthM)) * 0.15 * pos(o.count), 0)
    if (jambAreaM2 > 0) {
      totalGraniteM2 += jambAreaM2
      pushItem({
        id: `${floor.key}:8a`,
        slNo: '8a',
        section,
        floorLabel: floor.label,
        heading: 'Joinery',
        description: `19 mm thick granite for window jambs w/ 45° edge polish (${graniteBrand})`,
        metricUnit: 'sqm',
        defaultQtyMetric: round2(jambAreaM2),
        defaultRatePerMetric: round2(pos(resolvedCosts.jambGraniteSft, 200) * M2_TO_FT2 + 920),
      })
    }

    // 9. Doors
    doorOpenings.forEach((op, idx) => {
      const areaM2 = pos(op.widthM) * pos(op.heightM) * pos(op.count)
      totalDoorsNos += pos(op.count)
      const lockAllowance = pos(resolvedCosts.doorLockNos, 3000)
      const lockAdderPerSqm = (lockAllowance * pos(op.count)) / Math.max(areaM2, 0.1)
      pushItem({
        id: `${floor.key}:9.${idx + 1}`,
        slNo: `9.${idx + 1}`,
        section,
        floorLabel: floor.label,
        heading: 'Doors',
        description: `${op.label} (${op.count} nos) — ${doorShutter} flush, ${doorFrame} frame (${doorFrameSize}), ${doorFinish}, ${doorBrand} w/ ${hwBrand} lock (incl. ₹${Math.round(lockAllowance).toLocaleString('en-IN')}/nos lock allowance)`,
        metricUnit: 'sqm',
        defaultQtyMetric: round2(areaM2),
        defaultRatePerMetric: round2(4550 + lockAdderPerSqm),
      })
    })

    // 10. Windows
    winOpenings.forEach((op, idx) => {
      const areaM2 = pos(op.widthM) * pos(op.heightM) * pos(op.count)
      totalWindowsNos += pos(op.count)
      totalWindowsM2 += areaM2
      pushItem({
        id: `${floor.key}:10.${idx + 1}`,
        slNo: `10.${idx + 1}`,
        section,
        floorLabel: floor.label,
        heading: 'Windows',
        description: `${op.label} (${op.count} nos) — ${winType} (${winBrand}), ${glassLabel} (${glassBrand})`,
        metricUnit: 'sqm',
        defaultQtyMetric: round2(areaM2),
        defaultRatePerMetric: round2(pos(resolvedCosts.windowGlazingSft, 599) * M2_TO_FT2),
      })
    })

    // 11. Staircase Railing (strictly per-floor checkbox — zero carry-over bleed!)
    if (meta.hasStaircase) {
      pushItem({
        id: `${floor.key}:11`,
        slNo: '11',
        section,
        floorLabel: floor.label,
        heading: 'Staircase & Railing',
        description: `Staircase railing — ${stairRailing}${stairMaterial ? ` (steps finish: ${stairMaterial})` : ' (steps finish: same as primary flooring)'}`,
        metricUnit: 'rm',
        defaultQtyMetric: 7.5,
        defaultRatePerMetric: /stainless/i.test(stairRailing) ? 4250 : /glass/i.test(stairRailing) ? 5400 : 2850,
      })
    }
  }

  // Terrace Works
  const terraceAreaM2 = terraceFloor
    ? summarizeFloorGeometry(
        floorAnalysesMap?.[terraceFloor.key]?.combined,
        manualRoomsMap?.[terraceFloor.key] || [],
        floorMetaMap?.[terraceFloor.key],
      ).builtUpAreaM2
    : 0
  if (terraceAreaM2 > 0 && (resolvedTanks.includeTerraceWaterproofing || resolvedTanks.includeCoolRoofTile)) {
    const tSec = 'Terrace Works'
    if (resolvedTanks.includeTerraceWaterproofing) {
      totalWaterproofM2 += terraceAreaM2
      pushItem({
        id: 'terrace:T1',
        slNo: 'T1',
        section: tSec,
        floorLabel: 'Terrace',
        heading: 'Terrace Protection',
        description: `Terrace chemical waterproofing treatment (${wpBrand})`,
        metricUnit: 'sqm',
        defaultQtyMetric: round2(terraceAreaM2),
        defaultRatePerMetric: 760,
      })
    }
    if (resolvedTanks.includeCoolRoofTile) {
      totalFloorTileM2 += terraceAreaM2
      pushItem({
        id: 'terrace:T2',
        slNo: 'T2',
        section: tSec,
        floorLabel: 'Terrace',
        heading: 'Terrace Protection',
        description: `Cool roof terrace tile flooring (300 × 300 mm) (${tileBrand})`,
        metricUnit: 'sqm',
        defaultQtyMetric: round2(terraceAreaM2),
        defaultRatePerMetric: round2(pos(resolvedCosts.coolRoofTileSft, 55) * M2_TO_FT2 + 420),
      })
    }
  }

  // Water Tanks
  if (resolvedTanks.includeUgSump && pos(resolvedTanks.ugSumpL) > 0) {
    const sumpCum = pos(resolvedTanks.ugSumpL) / 1000
    pushItem({
      id: 'tanks:S1',
      slNo: 'S1',
      section: 'UG Sump',
      floorLabel: 'Substructure',
      heading: 'Water Tanks',
      description: `UG Sump RCC tank — ${Math.round(resolvedTanks.ugSumpL).toLocaleString('en-IN')} L capacity (excavation, PCC, RCC & waterproofing)`,
      metricUnit: 'cum',
      defaultQtyMetric: round3(sumpCum),
      defaultRatePerMetric: 14500,
    })
  }
  if (resolvedTanks.includeSepticTank && pos(resolvedTanks.septicL) > 0) {
    const sepCum = pos(resolvedTanks.septicL) / 1000
    pushItem({
      id: 'tanks:ST1',
      slNo: 'ST1',
      section: 'Septic Tank',
      floorLabel: 'Substructure',
      heading: 'Water Tanks',
      description: `Septic Tank (IS 2470 Part 1) — ${Math.round(resolvedTanks.septicL).toLocaleString('en-IN')} L capacity`,
      metricUnit: 'cum',
      defaultQtyMetric: round3(sepCum),
      defaultRatePerMetric: 12800,
    })
  }
  if (resolvedTanks.includeOverheadTank && pos(resolvedTanks.overheadL) > 0) {
    const isRccOht = resolvedTanks.ohtType === 'RCC Overhead Tank'
    const ohtRate = /plastic/i.test(resolvedTanks.ohtType) ? 13 : /steel/i.test(resolvedTanks.ohtType) ? 24 : 28
    pushItem({
      id: 'tanks:O1',
      slNo: 'O1',
      section: 'Overhead Tank',
      floorLabel: 'Terrace',
      heading: 'Water Tanks',
      description: `${resolvedTanks.ohtType} — ${Math.round(resolvedTanks.overheadL).toLocaleString('en-IN')} L capacity${isRccOht ? ` (${cementBrand})` : ` (${ohtBrand})`}`,
      metricUnit: 'L',
      defaultQtyMetric: Math.round(resolvedTanks.overheadL),
      defaultRatePerMetric: ohtRate,
    })
  }

  // Miscellaneous (MEP)
  if (totalBuiltUpM2 > 0) {
    pushItem({
      id: 'misc:M1',
      slNo: 'M1',
      section: 'Miscellaneous',
      floorLabel: 'All Floors',
      heading: 'MEP Services',
      description: `Complete electrification works, conduits, DBs & wiring (${elecBrand})`,
      metricUnit: 'sqm',
      defaultQtyMetric: round2(totalBuiltUpM2),
      defaultRatePerMetric: 1780,
    })
    pushItem({
      id: 'misc:M2',
      slNo: 'M2',
      section: 'Miscellaneous',
      floorLabel: 'All Floors',
      heading: 'MEP Services',
      description: `Complete plumbing & sanitary piping works (${plumbBrand})`,
      metricUnit: 'sqm',
      defaultQtyMetric: round2(totalBuiltUpM2),
      defaultRatePerMetric: 1520,
    })
  }

  const subTotal = round2(items.reduce((s, r) => s + r.amount, 0))
  const gstAmount = round2(subTotal * GST_RATE)
  const grandTotal = round2(subTotal + gstAmount)

  // Floor-wise Abstract (exact sum of section line items — guaranteed consistent!)
  const abstract = [...sectionTotals.entries()].map(([section, amount]) => ({
    section,
    amount: round2(amount),
    sharePct: subTotal > 0 ? round2((amount / subTotal) * 100) : 0,
  }))

  // Complete Consolidated BOM (14+ procurement materials, not just 4!)
  const cementBags = Math.ceil(totalConcreteM3 * 7.8 + totalPccM3 * 3.4 + totalBrickM3 * 1.45 + totalPlasterM2 * 0.14)
  const sandCum = round2(totalConcreteM3 * 0.45 + totalPccM3 * 0.48 + totalBrickM3 * 0.25 + totalPlasterM2 * 0.018)
  const agg20Cum = round2(totalConcreteM3 * 0.88)
  const agg40Cum = round2(totalPccM3 * 0.92)
  // Material-aware masonry unit factor (bricks vs AAC blocks vs solid/hollow concrete blocks)
  const unitsPerCum = /aac/i.test(wallMat)
    ? 42
    : /concrete block/i.test(wallMat)
      ? 62
      : 500
  const brickCount = Math.ceil(totalBrickM3 * unitsPerCum)
  const puttyKg = Math.ceil(totalPuttyM2 * 1.65)
  const intPaintL = Math.ceil(totalInteriorPaintM2 * 0.22)
  const extPaintL = Math.ceil(totalExteriorPaintM2 * 0.24)
  const wpChemL = Math.ceil(totalWaterproofM2 * 0.45)

  const bom = [
    { category: 'Cement', material: 'OPC / PPC Cement (50 kg bags)', brand: cementBrand, qtyMetric: cementBags, metricUnit: 'Bags' },
    { category: 'Steel', material: 'Fe500D HYSD TMT Reinforcement Steel (Estimated)', brand: steelBrand, qtyMetric: round2(totalSteelKg), metricUnit: 'kg' },
    { category: 'Masonry', material: `${wallMat} (${mortarMix})`, brand: brickBrand, qtyMetric: brickCount, metricUnit: 'nos' },
    { category: 'Aggregates', material: 'River Sand / M-Sand', brand: 'Approved Quarry / Plant', qtyMetric: sandCum, metricUnit: 'cum' },
    { category: 'Aggregates', material: 'Coarse Aggregate (20 mm — RCC)', brand: 'Approved Crusher', qtyMetric: agg20Cum, metricUnit: 'cum' },
    ...(agg40Cum > 0 ? [{ category: 'Aggregates', material: 'Coarse Aggregate (40 mm — PCC)', brand: 'Approved Crusher', qtyMetric: agg40Cum, metricUnit: 'cum' }] : []),
    ...(puttyKg > 0 ? [{ category: 'Finishes', material: 'Wall & Ceiling Putty', brand: paintBrand, qtyMetric: puttyKg, metricUnit: 'kg' }] : []),
    ...(intPaintL > 0 ? [{ category: 'Finishes', material: 'Interior Paint (Emulsion / Enamel)', brand: paintBrand, qtyMetric: intPaintL, metricUnit: 'L' }] : []),
    ...(extPaintL > 0 ? [{ category: 'Finishes', material: `Exterior Paint (${exteriorPaint})`, brand: paintBrand, qtyMetric: extPaintL, metricUnit: 'L' }] : []),
    ...(totalFloorTileM2 > 0 ? [{ category: 'Flooring', material: 'Flooring & Cool Roof Tiles', brand: tileBrand, qtyMetric: round2(totalFloorTileM2), metricUnit: 'sqm' }] : []),
    ...(totalWallTileM2 > 0 ? [{ category: 'Tiling', material: 'Kitchen & Toilet Wall Tiles', brand: tileBrand, qtyMetric: round2(totalWallTileM2), metricUnit: 'sqm' }] : []),
    ...(totalGraniteM2 > 0 ? [{ category: 'Stone', material: 'Granite (Floor / Skirting / Jambs / Platform)', brand: graniteBrand, qtyMetric: round2(totalGraniteM2), metricUnit: 'sqm' }] : []),
    ...(wpChemL > 0 ? [{ category: 'Waterproofing', material: 'Terrace Waterproofing Chemical', brand: wpBrand, qtyMetric: wpChemL, metricUnit: 'L' }] : []),
    ...(totalDoorsNos > 0 ? [{ category: 'Joinery', material: `Doors (${doorFrame} frame, ${doorShutter} flush)`, brand: `${doorBrand} / ${hwBrand}`, qtyMetric: totalDoorsNos, metricUnit: 'nos' }] : []),
    ...(totalWindowsNos > 0 ? [{ category: 'Joinery', material: `Windows (${winType}, ${glassLabel})`, brand: `${winBrand} / ${glassBrand}`, qtyMetric: round2(totalWindowsM2), metricUnit: 'sqm' }] : []),
    ...(totalBuiltUpM2 > 0 ? [{ category: 'MEP', material: 'Electrical Conduits, Wires & DB Allowance', brand: elecBrand, qtyMetric: round2(totalBuiltUpM2), metricUnit: 'sqm' }] : []),
    ...(totalBuiltUpM2 > 0 ? [{ category: 'MEP', material: 'Plumbing & Sanitary Piping Allowance', brand: plumbBrand, qtyMetric: round2(totalBuiltUpM2), metricUnit: 'sqm' }] : []),
  ]

  return {
    projectName,
    builtUpAreaM2: round2(totalBuiltUpM2),
    builtUpAreaSft: round2(totalBuiltUpM2 * M2_TO_FT2),
    floorCount: activeFloors.length,
    items,
    bom,
    abstract,
    subTotal,
    gstAmount,
    grandTotal,
    gstRate: GST_RATE,
    specs: resolvedSpecs,
    brands: resolvedBrands,
    tanks: resolvedTanks,
    openings,
    tankSizing: sizing,
  }
}

function oArea(op) {
  return pos(op.widthM) * pos(op.heightM)
}

function resolveTileHeightM(label, wallHeightM) {
  if (/ceiling/i.test(label)) return wallHeightM
  if (/lintel/i.test(label)) return Math.min(wallHeightM, 2.13)
  const m = String(label || '').match(/([\d.]+)\s*m/i)
  if (m) return Math.min(wallHeightM, Number(m[1]))
  return Math.min(wallHeightM, 2.13)
}

/**
 * Formats structured wizard specs/brands/tanks into readable text for
 * `boqs.material_specification` and `boqs.brand_guidance`.
 */
export function formatGuidanceFromWizard(report) {
  const s = report?.specs || {}
  const b = report?.brands || {}
  const t = report?.tanks || {}
  const specLines = [
    `Wall Masonry: ${resolveChoice(s.wallMaterial, s.wallMaterialOther)} in ${resolveChoice(s.mortarMix, s.mortarMixOther)}`,
    `Doors: ${resolveChoice(s.doorFrameMaterial, s.doorFrameMaterialOther)} frame (${resolveChoice(s.doorFrameSizeMm, s.doorFrameSizeOther)}), ${resolveChoice(s.doorShutterMm, s.doorShutterOther)} flush shutter, ${resolveChoice(s.doorFinish, s.doorFinishOther)}`,
    `Windows: ${resolveChoice(s.windowType, s.windowTypeOther)} with ${formatGlassSpec(resolveChoice(s.glassThicknessMm, s.glassThicknessOther), resolveChoice(s.glassType, s.glassTypeOther))}`,
    `Flooring Groups: ${(s.flooringGroups || []).map((g) => `${g.name}: ${resolveChoice(g.material, g.materialOther)}`).join('; ')} | Skirting: ${s.skirtingHeightMm || 100} mm`,
    `Kitchen Platform: ${resolveChoice(s.platformMaterial, s.platformMaterialOther)} (${resolveChoice(s.platformFinish, s.platformFinishOther)})`,
    `Painting: Interior Putty=${s.interiorPutty ? 'Yes (2 coats)' : 'No'} | Exterior: ${resolveChoice(s.exteriorFinish, s.exteriorFinishOther)} / ${resolveChoice(s.exteriorPaint, s.exteriorPaintOther)}`,
    `Staircase Railing: ${resolveChoice(s.staircaseRailing, s.staircaseRailingOther)}`,
    `Water Tanks: UG Sump=${t.includeUgSump ? `${t.ugSumpL} L` : 'No'}, Septic=${t.includeSepticTank ? `${t.septicL} L` : 'No'}, OHT=${t.includeOverheadTank ? `${t.overheadL} L (${t.ohtType})` : 'No'}`,
  ]
  const brandLines = getActiveBrandCategories(t).map((cat) => `${cat.label}: ${resolveChoice(b[cat.key] || cat.default, b[`${cat.key}Other`])}`)
  return {
    materialSpecification: specLines.join('\n'),
    brandGuidance: brandLines.join('\n'),
  }
}

/**
 * Converts a studio BOQ report into PlanOHub's `/api/projects/:id/items` schema.
 */
export function toPlanohubBoqItems(report, unitSystem = 'imperial_ftin') {
  return (report?.items || []).map((row) => {
    const conv = displayFromMetric(row.qtyMetric, row.ratePerMetric, row.metricUnit).convert(unitSystem)
    return {
      slNo: row.slNo,
      item: row.description,
      qty: round2(conv.qty),
      uom: conv.unit,
      rate: round2(conv.rate),
      source: 'architect_standard',
      stageName: row.floorLabel,
      heading1: row.section,
      heading2: row.heading,
      populatedFromDxf: true,
    }
  })
}
