/**
 * Canonical Metric BOQ Studio Engine (pure JS, zero React imports).
 *
 * All dimensions, quantities, and rates are stored and computed in Metric
 * (m, m², m³, kg, L, nos) so toggling Architectural (ft-in) <-> Metric (m-mm)
 * NEVER shifts Sub Total, GST (18%), or Grand Total.
 */

import {
  EXTENDED_ROOM_TYPES,
  SITE_ELEMENT_TYPES,
  canonicalSpanKey,
  classifyLayerName,
  computeBeamFramingFromColumns,
  computeStructuralDesign,
  createDefaultLevels,
  createDefaultStructureConfig,
  deriveLevelMetrics,
} from './boqStudioStandards.js'

export {
  BUILDING_USAGES,
  CALCULATION_BASIS_ITEMS,
  COLUMN_STRATEGIES,
  CONCRETE_GRADES,
  EXTENDED_ROOM_TYPES,
  FOUNDATION_TYPES,
  IS_CODE_CATALOG,
  LAYER_ROLES,
  LEVEL_FIELDS,
  MANUAL_ROOM_BUILDER_ENABLED,
  SEISMIC_ZONES,
  SITE_ELEMENT_TYPES,
  STEEL_GRADES,
  canonicalSpanKey,
  classifyLayerName,
  computeBeamFramingFromColumns,
  computeStructuralDesign,
  createDefaultLevels,
  createDefaultStructureConfig,
  deriveLevelMetrics,
  getLayerRoleMeta,
} from './boqStudioStandards.js'

export const M_TO_FT = 3.280839895013123
export const M_TO_IN = 39.37007874015748
export const M2_TO_FT2 = 10.763910416709722
export const M3_TO_FT3 = 35.31466672148859
export const MM_PER_FT = 304.8
export const MM_PER_IN = 25.4
export const GST_RATE = 0.18

export const ROOM_TYPES = EXTENDED_ROOM_TYPES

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
  railingStyle: ['Vertical Balusters', 'Horizontal Rails', 'Toughened Glass Panels'],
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

export function getActiveBrandCategories(tanks) {
  if (!tanks?.includeOverheadTank || !tanks?.ohtType || tanks.ohtType === 'RCC Overhead Tank') {
    return BRAND_CATEGORIES
  }
  const isSteel = /steel/i.test(tanks.ohtType)
  return [
    ...BRAND_CATEGORIES,
    {
      key: 'overheadTank',
      group: 'Waterproofing & MEP',
      label: isSteel ? 'Overhead Tank (Stainless Steel)' : 'Overhead Tank (Plastic)',
      options: isSteel
        ? ['Purever', 'Beltecno', 'Jindal', 'Sun Stellar']
        : ['Sintex', 'Ashirvad', 'Vectus', 'Supreme'],
      default: isSteel ? 'Purever' : 'Sintex',
    },
  ]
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
  if (Array.isArray(value)) {
    const joined = value.map((v) => String(v || '').trim()).filter(Boolean).join(', ')
    if (custom && joined) return `${joined}, ${custom}`
    return custom || joined
  }
  return custom || String(value || '').trim()
}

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
  return `${formatLengthMetricOrFtIn(Number(match[1]) / 1000, 'imperial_ftin')} × ${formatLengthMetricOrFtIn(Number(match[2]) / 1000, 'imperial_ftin')}`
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
    hasStaircase: false,
    wallHeightM: 3.05,
    wallHeightOverridden: false,
    plinthHeightM: isGround ? 0.76 : 0,
    plinthHeightOverridden: false,
    extWallMm: '',
    intWallMm: '',
  }
}

export function createDefaultSpecs(allRooms = []) {
  const primaryRoomIds = allRooms
    .filter((r) => !r.isTerrace && !SITE_ELEMENT_TYPES.has(r.type) && !['Kitchen', 'Toilet / Bathroom', 'Balcony / Sitout'].includes(r.type))
    .map((r) => r.uid)
  const paintEmulsionIds = allRooms
    .filter((r) => !r.isTerrace && !SITE_ELEMENT_TYPES.has(r.type) && !['Toilet / Bathroom'].includes(r.type))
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
    skirtingSameAsFloor: true,
    skirtingHeightMm: 100,

    kitchenTileSizeMm: '600 × 600 mm',
    kitchenTileSizeOther: '',
    kitchenTileHeight: '2.13 m (7 ft)',
    kitchenTileHeightOther: '',
    toiletTileSizeMm: '600 × 600 mm',
    toiletTileSizeOther: '',
    toiletTileHeight: 'Match to Lintel Height',
    toiletTileHeightOther: '',

    platformMaterial: 'Granite',
    platformMaterialOther: '',
    platformFinish: 'Polished',
    platformFinishOther: '',

    interiorPutty: true,
    emulsionRoomIds: paintEmulsionIds,
    enamelRoomIds: [],
    exteriorFinish: 'Putty',
    exteriorFinishOther: '',
    exteriorPaint: 'Exterior Weatherproof Emulsion',
    exteriorPaintOther: '',

    staircaseSameAsFlooring: true,
    staircaseMaterial: 'Granite',
    staircaseMaterialOther: '',
    staircaseRailing: 'Stainless Steel',
    staircaseRailingOther: '',
    railingHeightMm: 950,
    railingStyle: 'Vertical Balusters',
    railingPostSizeMm: 40,
    railingSpacingMm: 120,
  }
}

export function createDefaultBrands() {
  const out = {}
  for (const cat of BRAND_CATEGORIES) {
    out[cat.key] = [cat.default] // Multi-select array by default (still accepts string!)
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
        isSiteElement: SITE_ELEMENT_TYPES.has(r.type),
        areaM2: pos(r.lengthM) * pos(r.widthM),
        perimeterM: 2 * (pos(r.lengthM) + pos(r.widthM)),
      })
    }
  }
  return out
}

/**
 * Discovers layers from any DXF analysis or Manual Room Builder plan.
 */
export function extractDiscoveredLayers(analysis, layerRoles = {}) {
  const counts = new Map()
  const addCount = (layerName, delta = 1) => {
    const name = String(layerName || '0').trim() || '0'
    counts.set(name, (counts.get(name) || 0) + delta)
  }

  const inner = analysis?.geometry || analysis || {}
  if (Array.isArray(inner?.layers) && inner.layers.length > 0) {
    for (const l of inner.layers) {
      addCount(l.name, Number(l.count || 0))
    }
  } else {
    for (const w of inner?.walls || []) {
      for (const r of w.runs || []) addCount(r.layer || (r.kind === 'internal' ? 'MANUAL-WALL-INT' : 'MANUAL-WALL-EXT'))
    }
    for (const seg of inner?.plan?.segments || []) {
      if (seg.layer) addCount(seg.layer)
    }
    for (const c of inner?.columns || []) {
      addCount(c.layer || 'S-COL', Number(c.count || c.instances?.length || 1))
    }
    for (const o of inner?.openings || []) {
      addCount(o.layer || (o.type === 'door' ? 'A-DOOR' : o.type === 'ventilator' ? 'A-VENT' : 'A-WINDOW'))
    }
    for (const rm of inner?.rooms || []) {
      if (rm.type === 'Swimming Pool') addCount('L-POOL')
      else if (rm.type === 'Landscape / Garden') addCount('L-LANDSCAPE')
      else if (rm.type === 'Driveway / Parking') addCount('C-DRIVEWAY')
      else if (rm.type === 'Planter Box') addCount('L-PLANTER')
      else if (rm.type === 'Kitchen') addCount('MANUAL-COUNTER')
    }
  }

  return [...counts.entries()]
    .map(([name, qty]) => ({
      name,
      qty,
      role: layerRoles[name] || classifyLayerName(name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Packs manual rooms into a crisp non-overlapping layout.
 * - Separates site elements (Pool/Landscape/Driveway/Planter) neatly beside building footprint.
 * - Tags exterior edges as MANUAL-WALL-EXT and shared internal edges as MANUAL-WALL-INT.
 * - Places columns ONLY on actual building room corners/intersections (ZERO floating columns!).
 */
export function buildPlanFromManualRooms(rooms, floorMeta = {}, floorLabel = 'Floor', manualColumns = []) {
  const safeRooms = Array.isArray(rooms) ? rooms.filter((r) => pos(r.lengthM) > 0 && pos(r.widthM) > 0) : []
  const safeCols = Array.isArray(manualColumns)
    ? manualColumns.filter((c) => Number.isFinite(Number(c?.xM)) && Number.isFinite(Number(c?.yM)))
    : []
  if (!safeRooms.length && !safeCols.length) return null

  const buildingRooms = safeRooms.filter((r) => !SITE_ELEMENT_TYPES.has(r.type))
  const siteRooms = safeRooms.filter((r) => SITE_ELEMENT_TYPES.has(r.type))
  const extMm = pos(floorMeta.extWallMm, 230)
  const intMm = pos(floorMeta.intWallMm, 115)
  const wallHeightMm = Math.round(pos(floorMeta.wallHeightM, 3.05) * 1000)

  const placedBuilding = []
  const placedSite = []

  if (buildingRooms.length > 0) {
    const totalAreaMm2 = buildingRooms.reduce((s, r) => s + r.lengthM * r.widthM * 1e6, 0)
    const targetRowMm = Math.max(
      Math.max(...buildingRooms.map((r) => r.widthM * 1000)),
      Math.sqrt(totalAreaMm2) * 1.25,
    )
    let cursorX = 0
    let cursorY = 0
    let rowHeight = 0
    for (const room of buildingRooms) {
      const wMm = room.widthM * 1000
      const lMm = room.lengthM * 1000
      if (cursorX > 0 && cursorX + wMm > targetRowMm) {
        cursorX = 0
        cursorY += rowHeight
        rowHeight = 0
      }
      placedBuilding.push({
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
        isSiteElement: false,
      })
      cursorX += wMm
      rowHeight = Math.max(rowHeight, lMm)
    }
  }

  const bMaxX = placedBuilding.length ? Math.max(...placedBuilding.map((r) => r.x + r.w)) : 0
  let siteX = bMaxX > 0 ? bMaxX + 900 : 0
  let siteY = 0
  for (const sr of siteRooms) {
    const wMm = sr.widthM * 1000
    const lMm = sr.lengthM * 1000
    placedSite.push({
      id: sr.id,
      name: sr.name || sr.type,
      type: sr.type,
      x: siteX,
      y: siteY,
      w: wMm,
      h: lMm,
      lengthM: sr.lengthM,
      widthM: sr.widthM,
      areaM2: sr.lengthM * sr.widthM,
      isSiteElement: true,
    })
    siteY += lMm + 600
  }

  const allPlaced = [...placedBuilding, ...placedSite]
  const maxx = Math.max(...allPlaced.map((r) => r.x + r.w), 1000)
  const maxy = Math.max(...allPlaced.map((r) => r.y + r.h), 1000)

  // Shared edge detection: edges referenced by 2 building rooms => INTERNAL WALL!
  const edgeCounts = new Map()
  const edgeKey = (x1, y1, x2, y2) => {
    const a = `${Math.round(x1)},${Math.round(y1)}`
    const b = `${Math.round(x2)},${Math.round(y2)}`
    return a < b ? `${a}|${b}` : `${b}|${a}`
  }

  const recordEdge = (x1, y1, x2, y2) => {
    const k = edgeKey(x1, y1, x2, y2)
    const prev = edgeCounts.get(k)
    if (prev) prev.count += 1
    else edgeCounts.set(k, { x1, y1, x2, y2, count: 1 })
  }

  for (const r of placedBuilding) {
    recordEdge(r.x, r.y, r.x + r.w, r.y)
    recordEdge(r.x, r.y + r.h, r.x + r.w, r.y + r.h)
    recordEdge(r.x, r.y, r.x, r.y + r.h)
    recordEdge(r.x + r.w, r.y, r.x + r.w, r.y + r.h)
  }

  const segments = []
  const wallRuns = []
  let extLenMm = 0
  let intLenMm = 0
  let wallCounter = 1

  for (const e of edgeCounts.values()) {
    const lenMm = Math.hypot(e.x2 - e.x1, e.y2 - e.y1)
    if (lenMm <= 1) continue
    const isInternal = e.count >= 2
    const layer = isInternal ? 'MANUAL-WALL-INT' : 'MANUAL-WALL-EXT'
    const thk = isInternal ? intMm : extMm
    segments.push({ x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, layer, isExternal: !isInternal })
    if (isInternal) intLenMm += lenMm
    else extLenMm += lenMm
    wallRuns.push({
      id: `R${wallCounter++}`,
      x1: e.x1,
      y1: e.y1,
      x2: e.x2,
      y2: e.y2,
      kind: isInternal ? 'internal' : 'external',
      layer,
      thickness_mm: thk,
      gross_length_mm: Math.round(lenMm),
      net_length_mm: Math.round(lenMm),
      column_deduction_mm: 0,
      classification_source: 'manual_room_builder',
    })
  }

  // ZERO autonomous columns: ONLY explicit user-provided columns are placed.
  const colInstances = safeCols.map((c, idx) => {
    const x = Number(c.xM) * 1000
    const y = Number(c.yM) * 1000
    const cw = Math.max(150, pos(c.widthMm, Math.max(230, extMm)))
    const ch = Math.max(150, pos(c.depthMm, Math.max(230, extMm)))
    return {
      id: c.label || `C${idx + 1}`,
      x,
      y,
      cx: x,
      cy: y,
      w: cw,
      h: ch,
      width_mm: cw,
      height_mm: ch,
      layer: 'MANUAL-COLUMN',
      type: 'RC Column',
    }
  })

  const colMaxX = colInstances.length ? Math.max(...colInstances.map((c) => c.x + c.w / 2)) : 0
  const colMaxY = colInstances.length ? Math.max(...colInstances.map((c) => c.y + c.h / 2)) : 0
  const finalMaxX = Math.max(maxx, colMaxX, 1000)
  const finalMaxY = Math.max(maxy, colMaxY, 1000)

  const extGrossM3 = (extLenMm * extMm * wallHeightMm) * 1e-9
  const intGrossM3 = (intLenMm * intMm * wallHeightMm) * 1e-9
  const totalNetM3 = extGrossM3 + intGrossM3
  const colVolM3 = colInstances.reduce((s, c) => s + (c.w * c.h * wallHeightMm) * 1e-9, 0)

  const layers = [
    ...(wallRuns.some((w) => w.kind === 'external')
      ? [{ name: 'MANUAL-WALL-EXT', count: wallRuns.filter((w) => w.kind === 'external').length }]
      : []),
    ...(wallRuns.some((w) => w.kind === 'internal')
      ? [{ name: 'MANUAL-WALL-INT', count: wallRuns.filter((w) => w.kind === 'internal').length }]
      : []),
    ...(colInstances.length > 0 ? [{ name: 'MANUAL-COLUMN', count: colInstances.length }] : []),
    ...(placedBuilding.some((r) => r.type === 'Kitchen') ? [{ name: 'MANUAL-COUNTER', count: placedBuilding.filter((r) => r.type === 'Kitchen').length }] : []),
    ...(placedSite.some((r) => r.type === 'Swimming Pool') ? [{ name: 'L-POOL', count: placedSite.filter((r) => r.type === 'Swimming Pool').length }] : []),
    ...(placedSite.some((r) => r.type === 'Landscape / Garden') ? [{ name: 'L-LANDSCAPE', count: placedSite.filter((r) => r.type === 'Landscape / Garden').length }] : []),
    ...(placedSite.some((r) => r.type === 'Driveway / Parking') ? [{ name: 'C-DRIVEWAY', count: placedSite.filter((r) => r.type === 'Driveway / Parking').length }] : []),
    ...(placedSite.some((r) => r.type === 'Planter Box') ? [{ name: 'L-PLANTER', count: placedSite.filter((r) => r.type === 'Planter Box').length }] : []),
  ]

  return {
    file: `${floorLabel} (Manual Room Builder)`,
    source_type: 'manual_rooms',
    source_units: 'mm',
    wall_height_mm: wallHeightMm,
    built_up_area_m2: placedBuilding.reduce((s, r) => s + r.areaM2, 0),
    layers,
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
    columns: colInstances.length
      ? [
          {
            type: 'RC Column',
            width_mm: colInstances[0].w,
            height_mm: colInstances[0].h,
            layer: 'MANUAL-COLUMN',
            count: colInstances.length,
            volume_m3: colVolM3,
            instances: colInstances,
          },
        ]
      : [],
    openings: [],
    volume: {
      gross_m3: round3(totalNetM3),
      net_m3: round3(totalNetM3),
      net_ft3: round2(totalNetM3 * M3_TO_FT3),
      column_deduction_m3: 0,
      opening_deduction_m3: 0,
      deduction_thickness_mm: extMm,
    },
    rooms: allPlaced,
    plan: {
      bounds: {
        minx: 0,
        miny: 0,
        maxx: finalMaxX,
        maxy: finalMaxY,
      },
      buildingBounds: placedBuilding.length
        ? {
            minx: Math.min(...placedBuilding.map((r) => r.x)),
            miny: Math.min(...placedBuilding.map((r) => r.y)),
            maxx: Math.max(...placedBuilding.map((r) => r.x + r.w)),
            maxy: Math.max(...placedBuilding.map((r) => r.y + r.h)),
          }
        : null,
      segments,
      walls: wallRuns,
      columns: colInstances,
      openings: [],
      rooms: allPlaced,
    },
  }
}

export function extractDxfSiteMetrics(analysis, layerRoles = {}) {
  const inner = analysis?.geometry || analysis || null
  const closedPolys = Array.isArray(inner?.plan?.closed_polylines) ? inner.plan.closed_polylines : []
  const segments = Array.isArray(inner?.plan?.segments) ? inner.plan.segments : []
  const openings = Array.isArray(inner?.openings) ? inner.openings : []

  let poolAreaM2 = 0
  let landscapeAreaM2 = 0
  let drivewayAreaM2 = 0
  let planterLenM = 0
  let hasCounterLayer = false
  const sitePolygons = []

  for (const poly of closedPolys) {
    const lyr = poly.layer || '0'
    const role = layerRoles[lyr] || classifyLayerName(lyr)
    const areaM2 = pos(poly.area_m2)
    const perimM = pos(poly.perimeter_m, ((Math.max(0, (poly.maxx || 0) - (poly.minx || 0)) + Math.max(0, (poly.maxy || 0) - (poly.miny || 0))) * 2) / 1000)
    if (role === 'pool' && areaM2 > 0) {
      poolAreaM2 += areaM2
      sitePolygons.push({ ...poly, role })
    } else if (role === 'landscape' && areaM2 > 0) {
      landscapeAreaM2 += areaM2
      sitePolygons.push({ ...poly, role })
    } else if (role === 'driveway' && areaM2 > 0) {
      drivewayAreaM2 += areaM2
      sitePolygons.push({ ...poly, role })
    } else if (role === 'planter' && perimM > 0) {
      planterLenM += perimM
      sitePolygons.push({ ...poly, role })
    } else if (role === 'kitchen_counter') {
      hasCounterLayer = true
    }
  }

  let gateLenM = 0
  let compoundSegLenM = 0
  const gateSegments = []
  for (const seg of segments) {
    if (!seg?.layer) continue
    const role = layerRoles[seg.layer] || classifyLayerName(seg.layer)
    const lenM = Math.hypot((seg.x2 || 0) - (seg.x1 || 0), (seg.y2 || 0) - (seg.y1 || 0)) / 1000
    if (lenM <= 0.05) continue
    if (role === 'gate') {
      gateLenM += lenM
      gateSegments.push(seg)
    } else if (role === 'compound_wall') {
      compoundSegLenM += lenM
    } else if (role === 'kitchen_counter') {
      hasCounterLayer = true
    }
  }

  let gateCount = gateSegments.length > 0 ? 1 : 0
  if (gateLenM === 0) {
    for (const op of openings) {
      const role = op.layer ? (layerRoles[op.layer] || classifyLayerName(op.layer)) : op.type
      if (op.type === 'gate' || role === 'gate') {
        gateLenM += pos(op.width_mm ?? op.measured_width_mm, 3000) / 1000
        gateCount += 1
      }
    }
  }

  return {
    poolAreaM2: round2(poolAreaM2),
    landscapeAreaM2: round2(landscapeAreaM2),
    drivewayAreaM2: round2(drivewayAreaM2),
    planterLenM: round2(planterLenM),
    gateLenM: round2(gateLenM),
    gateCount,
    gateSegments,
    compoundSegLenM: round2(compoundSegLenM),
    hasCounterLayer,
    sitePolygons,
  }
}

export function detectFloorFeatures(analysis, rooms = [], meta = {}, layerRoles = {}) {
  const geom = summarizeFloorGeometry(analysis, rooms, meta, layerRoles)
  const layers = extractDiscoveredLayers(analysis, layerRoles)
  const rolesPresent = new Set(layers.map((l) => l.role))
  const roomTypes = new Set((rooms || []).map((r) => r.type))
  return {
    compound: geom.compoundWallLenM > 0 || rolesPresent.has('compound_wall'),
    gate: geom.gateLenM > 0 || rolesPresent.has('gate'),
    pool: geom.poolAreaM2 > 0 || rolesPresent.has('pool') || roomTypes.has('Swimming Pool'),
    landscape: geom.landscapeAreaM2 > 0 || rolesPresent.has('landscape') || roomTypes.has('Landscape / Garden'),
    driveway: geom.drivewayAreaM2 > 0 || rolesPresent.has('driveway') || roomTypes.has('Driveway / Parking'),
    counter: geom.hasKitchen || geom.hasCounterLayer || rolesPresent.has('kitchen_counter'),
    planter: geom.planterLenM > 0 || rolesPresent.has('planter') || roomTypes.has('Planter Box'),
    staircase: Boolean(meta?.hasStaircase) || rolesPresent.has('staircase') || roomTypes.has('Staircase'),
  }
}

export function getFloorsMissingColumns(
  floorList = [],
  floorMetaMap = {},
  floorAnalysesMap = {},
  manualRoomsMap = {},
  manualColumnsMap = {},
  layerRoles = {},
) {
  const missing = []
  for (const floor of floorList || []) {
    const meta = floorMetaMap?.[floor.key] || createDefaultFloorMeta(floor)
    if (meta.isTerrace) continue
    const analysis = floorAnalysesMap?.[floor.key]?.combined || null
    const rooms = manualRoomsMap?.[floor.key] || []
    const manCols = manualColumnsMap?.[floor.key] || []
    if (!analysis && rooms.length === 0) continue
    const g = summarizeFloorGeometry(analysis, rooms, meta, layerRoles, manCols)
    if (g.colCount <= 0) {
      missing.push({ key: floor.key, label: floor.label })
    }
  }
  return missing
}

export function summarizeFloorGeometry(analysis, rooms = [], meta = {}, layerRoles = {}, manualColumns = [], manualMembers = []) {
  const inner = analysis?.geometry || analysis || null
  const bldgRooms = rooms.filter((r) => !SITE_ELEMENT_TYPES.has(r.type))
  const siteRooms = rooms.filter((r) => SITE_ELEMENT_TYPES.has(r.type))
  const roomAreaM2 = bldgRooms.reduce((s, r) => s + pos(r.lengthM) * pos(r.widthM), 0)
  const roomPerimeterM = bldgRooms.reduce((s, r) => s + 2 * (pos(r.lengthM) + pos(r.widthM)), 0)

  const wallHeightM = pos(meta.wallHeightM, pos(inner?.wall_height_mm, 3050) / 1000)
  const extWallMm = pos(meta.extWallMm, 230)
  const intWallMm = pos(meta.intWallMm, 115)

  let boundsAreaM2 = 0
  const bBox = inner?.plan?.buildingBounds || inner?.plan?.bounds
  if (bBox) {
    boundsAreaM2 = Math.max(0, (bBox.maxx - bBox.minx) * (bBox.maxy - bBox.miny)) * 1e-6
  }
  const builtUpAreaM2 = roomAreaM2 > 0 ? roomAreaM2 : boundsAreaM2 > 0 ? boundsAreaM2 : 0

  const walls = Array.isArray(inner?.walls) ? inner.walls : []
  const resolvedWalls = []
  let extWallLenM = 0
  let intWallLenM = 0
  let compoundWallLenM = 0
  let extWallVolM3 = 0
  let intWallVolM3 = 0

  for (const g of walls) {
    const runs = Array.isArray(g.runs) && g.runs.length ? g.runs : null
    if (runs) {
      for (const r of runs) {
        const layerName = r.layer || (r.kind === 'internal' ? 'MANUAL-WALL-INT' : 'MANUAL-WALL-EXT')
        const role = layerRoles[layerName] || (r.kind === 'internal' ? 'wall_int' : classifyLayerName(layerName))
        if (role === 'ignore' || role === 'label') continue
        resolvedWalls.push(r)
        const lenM = pos(r.net_length_mm ?? r.gross_length_mm ?? r.length_mm) / 1000
        if (role === 'compound_wall') {
          compoundWallLenM += lenM
          continue
        }
        if (role === 'wall_int') {
          const effThkMm = pos(meta.intWallMm, pos(r.thickness_mm, intWallMm))
          intWallLenM += lenM
          intWallVolM3 += lenM * (effThkMm / 1000) * wallHeightM
        } else if (role === 'wall_ext') {
          const effThkMm = pos(meta.extWallMm, pos(r.thickness_mm, extWallMm))
          extWallLenM += lenM
          extWallVolM3 += lenM * (effThkMm / 1000) * wallHeightM
        }
      }
    } else {
      const thkMm = pos(g.thickness_mm, extWallMm)
      const lenM = pos(g.net_length_mm ?? g.total_length_mm ?? g.gross_length_mm) / 1000
      const isInt = thkMm < 190 || /internal|partition/i.test(String(g.material || ''))
      const effThkMm = isInt ? pos(meta.intWallMm, thkMm) : pos(meta.extWallMm, thkMm)
      if (isInt) {
        intWallLenM += lenM
        intWallVolM3 += lenM * (effThkMm / 1000) * wallHeightM
      } else {
        extWallLenM += lenM
        extWallVolM3 += lenM * (effThkMm / 1000) * wallHeightM
      }
    }
  }

  if (extWallLenM <= 0 && builtUpAreaM2 > 0) {
    const side = Math.sqrt(builtUpAreaM2)
    extWallLenM = side * 4
    extWallVolM3 = extWallLenM * (extWallMm / 1000) * wallHeightM
  }

  // Merge manually drawn walls from 2D PlanView click-and-drag (adds masonry AND plastering!)
  let manualWallLenM = 0
  const safeManualMembers = Array.isArray(manualMembers) ? manualMembers : []
  for (const m of safeManualMembers) {
    if (!m?.wall) continue
    const x1 = Number(m.x1)
    const y1 = Number(m.y1)
    const x2 = Number(m.x2)
    const y2 = Number(m.y2)
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue
    const lenM = Math.hypot(x2 - x1, y2 - y1) / 1000
    if (lenM < 0.25) continue
    const thkMm = pos(m.wallThicknessMm, extWallMm)
    const isInt = m.wallKind === 'internal' || (m.wallKind !== 'external' && thkMm < 190)
    if (isInt) {
      intWallLenM += lenM
      intWallVolM3 += lenM * (thkMm / 1000) * wallHeightM
    } else {
      extWallLenM += lenM
      extWallVolM3 += lenM * (thkMm / 1000) * wallHeightM
    }
    manualWallLenM += lenM
    resolvedWalls.push({
      id: m.id,
      x1,
      y1,
      x2,
      y2,
      kind: isInt ? 'internal' : 'external',
      layer: 'MANUAL-WALL-DRAWN',
      thickness_mm: thkMm,
      net_length_mm: Math.round(lenM * 1000),
      isManual: true,
    })
  }

  const cols = Array.isArray(inner?.columns) ? inner.columns : []
  const resolvedColumns = []
  let colCount = 0
  for (const c of cols) {
    if (Array.isArray(c?.instances) && c.instances.length > 0) {
      for (const inst of c.instances) {
        if (analysis?.source_type === 'manual_rooms' && inst.layer === 'MANUAL-COLUMN') continue
        resolvedColumns.push({
          id: inst.id || c.id || `C${resolvedColumns.length + 1}`,
          x: inst.x_mm ?? inst.cx ?? inst.x ?? null,
          y: inst.y_mm ?? inst.cy ?? inst.y ?? null,
          w: inst.w ?? inst.width_mm ?? c.width_mm ?? extWallMm,
          h: inst.h ?? inst.height_mm ?? c.height_mm ?? extWallMm,
          type: c.type || 'RC Column',
        })
      }
      if (analysis?.source_type !== 'manual_rooms') {
        colCount += c.instances.length
      }
    } else if (analysis?.source_type !== 'manual_rooms') {
      const n = pos(c?.count, 0)
      colCount += n
    }
  }
  // Merge explicit user-provided manual columns (applies to both Manual Room Builder & DXF floors!)
  const safeManualCols = Array.isArray(manualColumns)
    ? manualColumns.filter((c) => Number.isFinite(Number(c?.xM)) && Number.isFinite(Number(c?.yM)))
    : []
  for (let mi = 0; mi < safeManualCols.length; mi++) {
    const mc = safeManualCols[mi]
    resolvedColumns.push({
      id: mc.label || `MC${mi + 1}`,
      x: Number(mc.xM) * 1000,
      y: Number(mc.yM) * 1000,
      w: Math.max(150, pos(mc.widthMm, Math.max(230, extWallMm))),
      h: Math.max(150, pos(mc.depthMm, Math.max(230, extWallMm))),
      layer: 'MANUAL-COLUMN',
      type: 'RC Column',
    })
    colCount += 1
  }
  // Strictly NO autonomous/fallback column fabrication when colCount === 0!

  const dxfSite = extractDxfSiteMetrics(analysis, layerRoles)
  const poolAreaM2 = siteRooms.filter((r) => r.type === 'Swimming Pool').reduce((s, r) => s + r.lengthM * r.widthM, 0) + dxfSite.poolAreaM2
  const landscapeAreaM2 = siteRooms.filter((r) => r.type === 'Landscape / Garden').reduce((s, r) => s + r.lengthM * r.widthM, 0) + dxfSite.landscapeAreaM2
  const drivewayAreaM2 = siteRooms.filter((r) => r.type === 'Driveway / Parking').reduce((s, r) => s + r.lengthM * r.widthM, 0) + dxfSite.drivewayAreaM2
  const planterLenM = siteRooms.filter((r) => r.type === 'Planter Box').reduce((s, r) => s + 2 * (r.lengthM + r.widthM), 0) + dxfSite.planterLenM
  const effectiveCompoundWallLenM = compoundWallLenM > 0 ? compoundWallLenM : dxfSite.compoundSegLenM

  return {
    builtUpAreaM2,
    roomPerimeterM: roomPerimeterM > 0 ? roomPerimeterM : extWallLenM + 2 * intWallLenM,
    wallHeightM,
    extWallMm,
    intWallMm,
    extWallLenM,
    intWallLenM,
    manualWallLenM,
    extWallVolM3,
    intWallVolM3,
    compoundWallLenM: effectiveCompoundWallLenM,
    colCount,
    resolvedColumns,
    resolvedWalls,
    hasKitchen: bldgRooms.some((r) => r.type === 'Kitchen'),
    hasToilet: bldgRooms.some((r) => r.type === 'Toilet / Bathroom'),
    hasCounterLayer: dxfSite.hasCounterLayer,
    kitchenPerimeterM: bldgRooms.filter((r) => r.type === 'Kitchen').reduce((s, r) => s + 2 * (r.lengthM + r.widthM), 0),
    kitchenWidthM: bldgRooms.filter((r) => r.type === 'Kitchen').reduce((s, r) => s + Math.max(r.lengthM, r.widthM), 0),
    toiletPerimeterM: bldgRooms.filter((r) => r.type === 'Toilet / Bathroom').reduce((s, r) => s + 2 * (r.lengthM + r.widthM), 0),
    toiletAreaM2: bldgRooms.filter((r) => r.type === 'Toilet / Bathroom').reduce((s, r) => s + pos(r.lengthM) * pos(r.widthM), 0),
    poolAreaM2,
    landscapeAreaM2,
    drivewayAreaM2,
    planterLenM,
    gateLenM: dxfSite.gateLenM,
    gateCount: dxfSite.gateCount,
    dxfOpenings: Array.isArray(inner?.openings) ? inner.openings : [],
  }
}

/**
 * Richer Opening Schedule Seeder:
 * Main Door, Internal Door, Toilet Door, Window, Kitchen Window, Ventilator.
 * Terrace floors receive zero openings.
 */
export function seedOpeningSchedule(floorList, floorMetaMap, floorAnalysesMap, manualRoomsMap) {
  const rows = []
  let seq = 1
  for (const floor of floorList || []) {
    const meta = floorMetaMap?.[floor.key] || createDefaultFloorMeta(floor)
    const analysis = floorAnalysesMap?.[floor.key]?.combined || null
    const rooms = (manualRoomsMap?.[floor.key] || []).filter((r) => !SITE_ELEMENT_TYPES.has(r.type))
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
      const toilets = rooms.filter((r) => r.type === 'Toilet / Bathroom').length
      const kitchens = rooms.filter((r) => r.type === 'Kitchen').length
      const habRooms = rooms.filter((r) => !['Toilet / Bathroom', 'Kitchen', 'Corridor / Passage', 'Staircase'].includes(r.type)).length
      const internalDoors = Math.max(1, rooms.filter((r) => ['Bedroom', 'Office / Study', 'Kitchen'].includes(r.type)).length)

      rows.push({
        id: `op-${seq++}`,
        floorKey: floor.key,
        floorLabel: floor.label,
        type: 'door',
        label: 'Main Door',
        widthM: 1.067,
        heightM: 2.134,
        sillM: 0,
        lintelM: 2.13,
        count: 1,
      })
      rows.push({
        id: `op-${seq++}`,
        floorKey: floor.key,
        floorLabel: floor.label,
        type: 'door',
        label: 'Internal Door',
        widthM: 0.914,
        heightM: 2.134,
        sillM: 0,
        lintelM: 2.13,
        count: internalDoors,
      })
      if (toilets > 0) {
        rows.push({
          id: `op-${seq++}`,
          floorKey: floor.key,
          floorLabel: floor.label,
          type: 'door',
          label: 'Toilet Door',
          widthM: 0.762,
          heightM: 2.134,
          sillM: 0,
          lintelM: 2.13,
          count: toilets,
        })
      }
      rows.push({
        id: `op-${seq++}`,
        floorKey: floor.key,
        floorLabel: floor.label,
        type: 'window',
        label: 'Window',
        widthM: 1.524,
        heightM: 1.219,
        sillM: 0.91,
        lintelM: 2.13,
        count: Math.max(2, habRooms),
      })
      if (kitchens > 0) {
        rows.push({
          id: `op-${seq++}`,
          floorKey: floor.key,
          floorLabel: floor.label,
          type: 'window',
          label: 'Kitchen Window',
          widthM: 1.219,
          heightM: 1.067,
          sillM: 1.07,
          lintelM: 2.13,
          count: kitchens,
        })
      }
      if (toilets > 0) {
        rows.push({
          id: `op-${seq++}`,
          floorKey: floor.key,
          floorLabel: floor.label,
          type: 'ventilator',
          label: 'Ventilator',
          widthM: 0.61,
          heightM: 0.457,
          sillM: 1.68,
          lintelM: 2.13,
          count: toilets,
        })
      }
    }
  }
  return rows
}

/**
 * Water Tank sizing per IS 1172 / NBC 2016 (135 LPCD) & IS 2470 Part 1
 * with space-analysis breakdown (Bedrooms, Toilets, Kitchens, Living/Dining).
 */
export function computeTankSizing(floorList, floorMetaMap, floorAnalysesMap, manualRoomsMap, layerRoles = {}) {
  let occupiedAreaM2 = 0
  let bedrooms = 0
  let toilets = 0
  let kitchens = 0
  let livingDining = 0
  let poolAreaM2 = 0
  let landscapeAreaM2 = 0
  let drivewayAreaM2 = 0
  let planterLenM = 0
  let gateLenM = 0

  for (const floor of floorList || []) {
    const meta = floorMetaMap?.[floor.key] || createDefaultFloorMeta(floor)
    if (meta.isTerrace) continue
    const analysis = floorAnalysesMap?.[floor.key]?.combined || null
    const rooms = manualRoomsMap?.[floor.key] || []
    if (!analysis && rooms.length === 0) continue
    const fg = summarizeFloorGeometry(analysis, rooms, meta, layerRoles)
    occupiedAreaM2 += fg.builtUpAreaM2
    poolAreaM2 += fg.poolAreaM2
    landscapeAreaM2 += fg.landscapeAreaM2
    drivewayAreaM2 += fg.drivewayAreaM2
    planterLenM += fg.planterLenM
    gateLenM += fg.gateLenM
    for (const r of rooms) {
      if (r.type === 'Bedroom') bedrooms += 1
      else if (r.type === 'Toilet / Bathroom') toilets += 1
      else if (r.type === 'Kitchen') kitchens += 1
      else if (['Living / Hall', 'Dining'].includes(r.type)) livingDining += 1
    }
  }
  const occupiedAreaSft = occupiedAreaM2 * M2_TO_FT2
  const occByArea = Math.ceil(occupiedAreaSft / 150)
  const occByRooms = bedrooms > 0 ? bedrooms * 2 + 1 : 0
  const occupancy = Math.max(4, occByArea, occByRooms)
  const dailyDemandL = occupancy * 135
  const ugSumpL = 5000
  const septicL = Math.max(3000, Math.ceil((occupancy * 350) / 500) * 500)
  const overheadL = Math.max(1000, Math.ceil((occupancy * 135) / 500) * 500)
  return {
    occupiedAreaM2: round2(occupiedAreaM2),
    occupiedAreaSft: round2(occupiedAreaSft),
    occupancy,
    dailyDemandL,
    ugSumpL,
    septicL,
    overheadL,
    bedrooms,
    toilets,
    kitchens,
    livingDining,
    poolAreaM2: round2(poolAreaM2),
    landscapeAreaM2: round2(landscapeAreaM2),
    drivewayAreaM2: round2(drivewayAreaM2),
    planterLenM: round2(planterLenM),
    gateLenM: round2(gateLenM),
  }
}

export function dimsForLitres(litres, depthM = 1.5) {
  const volM3 = Math.max(0.5, Number(litres || 1000) / 1000)
  const area = volM3 / depthM
  const wM = Number(Math.max(1.0, Math.sqrt(area / 1.35)).toFixed(2))
  const lM = Number((volM3 / (wM * depthM)).toFixed(3))
  return { lM, wM, hM: round2(depthM) }
}

/**
 * Derive a lightweight read-only Bill of Materials estimate from any PlanOHub project BOQ item list
 * (used on the Builder portal so builders can plan procurement without exposing BOM to architects).
 */
export function deriveBomFromBoqItems(boqItems = []) {
  const toMetricQty = (qty, uom) => {
    const q = Number(qty || 0)
    const u = String(uom || '').trim().toLowerCase()
    if (!Number.isFinite(q) || q <= 0) return { val: 0, kind: 'other' }
    if (u === 'cft' || u === 'cuft') return { val: q / M3_TO_FT3, kind: 'cum' }
    if (u === 'cum' || u === 'm3') return { val: q, kind: 'cum' }
    if (u === 'sft' || u === 'sqft') return { val: q / M2_TO_FT2, kind: 'sqm' }
    if (u === 'sqm' || u === 'm2') return { val: q, kind: 'sqm' }
    if (u === 'rft' || u === 'rmt') return { val: u === 'rft' ? q / M_TO_FT : q, kind: 'rm' }
    if (u === 'rm' || u === 'm') return { val: q, kind: 'rm' }
    if (u === 'kg') return { val: q, kind: 'kg' }
    if (u === 'mt' || u === 'ton' || u === 'tonne') return { val: q * 1000, kind: 'kg' }
    if (u === 'nos' || u === 'no' || u === 'each') return { val: q, kind: 'nos' }
    return { val: q, kind: u }
  }

  let rccM3 = 0
  let pccM3 = 0
  let masonryM3 = 0
  let plasterM2 = 0
  let steelKg = 0
  let formworkM2 = 0
  let puttyM2 = 0
  let paintM2 = 0
  let tileM2 = 0
  let stoneM2 = 0
  let waterproofM2 = 0
  let antiTermiteM2 = 0
  let doorsNos = 0
  let windowsM2 = 0

  for (const row of Array.isArray(boqItems) ? boqItems : []) {
    const desc = String(row.item || row.description || '').toLowerCase()
    const head = String(row.heading2 || row.heading || '').toLowerCase()
    const { val, kind } = toMetricQty(row.qty, row.uom || row.unit)
    if (val <= 0) continue

    if (/steel|reinforcement|tmt/.test(head + ' ' + desc) && kind === 'kg') steelKg += val
    else if (/formwork|shuttering/.test(head + ' ' + desc) && kind === 'sqm') formworkM2 += val
    else if (/anti.?termite/.test(head + ' ' + desc) && kind === 'sqm') antiTermiteM2 += val
    else if (/waterproof/.test(head + ' ' + desc) && kind === 'sqm') waterproofM2 += val
    else if (/p\.?c\.?c/.test(head + ' ' + desc) && kind === 'cum') pccM3 += val
    else if (/rcc|footing|column|beam|slab|lintel|staircase/.test(head + ' ' + desc) && kind === 'cum') rccM3 += val
    else if (/masonry|brick|block/.test(head + ' ' + desc) && kind === 'cum') masonryM3 += val
    else if (/plaster/.test(head + ' ' + desc) && kind === 'sqm') plasterM2 += val
    else if (/putty/.test(desc) && kind === 'sqm') puttyM2 += val
    else if (/paint|emulsion|enamel/.test(desc) && kind === 'sqm') paintM2 += val
    else if (/granite|marble|kota|stone/.test(desc) && kind === 'sqm') stoneM2 += val
    else if (/tile/.test(desc) && kind === 'sqm') tileM2 += val
    else if (/door/.test(head) && kind === 'sqm') doorsNos += Math.max(1, Math.round(val / 2.0))
    else if (/window/.test(head) && kind === 'sqm') windowsM2 += val
  }

  const out = []
  const cementBags = Math.ceil(rccM3 * 7.8 + pccM3 * 3.4 + masonryM3 * 1.45 + plasterM2 * 0.14)
  const sandCum = round2(rccM3 * 0.45 + pccM3 * 0.48 + masonryM3 * 0.25 + plasterM2 * 0.018)
  if (cementBags > 0) out.push({ category: 'Cement', material: 'OPC / PPC Cement (50 kg bags)', qty: cementBags, unit: 'Bags' })
  if (steelKg > 0) {
    out.push({ category: 'Steel', material: 'HYSD TMT Steel (Estimated)', qty: round2(steelKg), unit: 'kg' })
    out.push({ category: 'Steel', material: 'Annealed Binding Wire (10 kg/MT)', qty: round2((steelKg / 1000) * 10), unit: 'kg' })
  }
  if (masonryM3 > 0) out.push({ category: 'Masonry', material: 'Bricks / Blocks (est. 500/cum std)', qty: Math.ceil(masonryM3 * 500), unit: 'nos' })
  if (sandCum > 0) out.push({ category: 'Aggregates', material: 'River Sand / M-Sand', qty: sandCum, unit: 'cum' })
  if (rccM3 > 0) out.push({ category: 'Aggregates', material: 'Coarse Aggregate (20 mm — RCC)', qty: round2(rccM3 * 0.88), unit: 'cum' })
  if (pccM3 > 0) out.push({ category: 'Aggregates', material: 'Coarse Aggregate (40 mm — PCC)', qty: round2(pccM3 * 0.92), unit: 'cum' })
  if (formworkM2 > 0) out.push({ category: 'Shuttering', material: 'Formwork / Centering Area', qty: round2(formworkM2), unit: 'sqm' })
  if (antiTermiteM2 > 0) out.push({ category: 'Substructure', material: 'Anti-Termite Chemical', qty: round2(antiTermiteM2), unit: 'sqm' })
  if (puttyM2 > 0) out.push({ category: 'Finishes', material: 'Wall & Ceiling Putty', qty: Math.ceil(puttyM2 * 1.65), unit: 'kg' })
  if (paintM2 > 0) out.push({ category: 'Finishes', material: 'Paint (Emulsion / Enamel / Exterior)', qty: Math.ceil(paintM2 * 0.23), unit: 'L' })
  if (tileM2 > 0) out.push({ category: 'Flooring & Tiling', material: 'Tiles (Floor / Wall / Terrace)', qty: round2(tileM2), unit: 'sqm' })
  if (stoneM2 > 0) out.push({ category: 'Stone', material: 'Granite / Marble / Kota Stone', qty: round2(stoneM2), unit: 'sqm' })
  if (waterproofM2 > 0) out.push({ category: 'Waterproofing', material: 'Waterproofing Chemical', qty: Math.ceil(waterproofM2 * 0.45), unit: 'L' })
  if (doorsNos > 0) out.push({ category: 'Joinery', material: 'Door Assemblies (est.)', qty: doorsNos, unit: 'nos' })
  if (windowsM2 > 0) out.push({ category: 'Joinery', material: 'Window Assemblies', qty: round2(windowsM2), unit: 'sqm' })
  return out
}

export function createDefaultTankConfig(sizing) {
  const sumpL = sizing?.ugSumpL || 5000
  const septicL = sizing?.septicL || 3000
  const overheadL = sizing?.overheadL || 1000
  return {
    mode: 'auto', // 'auto' | 'manual'
    includeUgSump: true,
    ugSumpL: sumpL,
    sumpDims: dimsForLitres(sumpL, 1.8),
    includeSepticTank: true,
    septicL,
    septicDims: dimsForLitres(septicL, 1.5),
    includeOverheadTank: true,
    overheadL,
    ohtDims: dimsForLitres(overheadL, 1.2),
    ohtType: 'RCC Overhead Tank',
    includeTerraceParapet: true,
    includeTerraceWaterproofing: true,
    includeCoolRoofTile: true,
  }
}

export function computeActiveFinishKeys({ allRooms, openings, tanks, specs }) {
  const active = new Set()
  const bldgRooms = allRooms.filter((r) => !r.isTerrace && !r.isSiteElement)
  const groups = Array.isArray(specs?.flooringGroups) ? specs.flooringGroups : []
  const hasTileGroup = groups.some((g) => resolveChoice(g.material, g.materialOther) === 'Tile' && g.roomIds.length > 0)
  const hasGraniteGroup = groups.some((g) => resolveChoice(g.material, g.materialOther) === 'Granite' && g.roomIds.length > 0)
  if (hasTileGroup || (!hasGraniteGroup && bldgRooms.length > 0)) active.add('floorTileSft')
  if (hasGraniteGroup) active.add('floorGraniteSft')
  if (bldgRooms.length > 0) active.add('skirtingGraniteSft')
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
    convert(unitSystem) {
      if (unitSystem === 'metric') {
        return { qty: qtyMetric, rate: ratePerMetric, unit: metricUnit, factor: 1 }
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
 * Generates Final BOQ, Detailed Estimate (formula trace), Consolidated BOM (20+ materials),
 * Floor-wise Abstract, Structural Design Output, and Structural Schedules.
 */
export function computeStudioBoqReport({
  projectName = 'Residential Building Project',
  floorList = [],
  floorMetaMap = {},
  floorAnalysesMap = {},
  manualRoomsMap = {},
  manualColumnsMap = {},
  beamOverridesMap = {},
  manualMembersMap = {},
  levels = null,
  layerRoles = {},
  structure = null,
  openings = [],
  tanks = null,
  specs = null,
  brands = null,
  finishCosts = null,
  rowOverrides = {}, // { [rowId]: { qtyMetric?, ratePerMetric?, description? } }
}) {
  const rawLv = deriveLevelMetrics(levels || createDefaultLevels())
  const allRooms = collectAllRooms(floorList, floorMetaMap, manualRoomsMap)
  const resolvedSpecs = specs || createDefaultSpecs(allRooms)
  const resolvedBrands = brands || createDefaultBrands()
  const resolvedCosts = { ...createDefaultFinishCosts(), ...(finishCosts || {}) }
  const sizing = computeTankSizing(floorList, floorMetaMap, floorAnalysesMap, manualRoomsMap, layerRoles)
  const resolvedTanks = tanks || createDefaultTankConfig(sizing)

  const activeFloors = floorList.filter((floor) => {
    const hasDxf = Boolean(floorAnalysesMap?.[floor.key]?.combined)
    const hasRooms = Boolean(manualRoomsMap?.[floor.key]?.length)
    return hasDxf || hasRooms
  })

  const occupiedFloors = activeFloors.filter((f) => !(floorMetaMap?.[f.key]?.isTerrace))
  const lowestNonTerraceFloor = occupiedFloors[0] || activeFloors[0] || null
  const gfMetaRaw = lowestNonTerraceFloor ? (floorMetaMap?.[lowestNonTerraceFloor.key] || {}) : {}
  // #1: User-overridden Plinth Height becomes primary source of truth across Levels, 1b, 3b, Elevation SVG & 3D!
  const effectivePlinthM = gfMetaRaw.plinthHeightOverridden && pos(gfMetaRaw.plinthHeightM) > 0
    ? pos(gfMetaRaw.plinthHeightM)
    : rawLv.plinthHeightM
  const lv = deriveLevelMetrics({
    ...rawLv,
    gfFflToFglM: Math.max(0, effectivePlinthM - rawLv.fglToEglM),
  })
  lv.plinthHeightM = Number(effectivePlinthM.toFixed(4))

  const gfGeom = lowestNonTerraceFloor
    ? summarizeFloorGeometry(
        floorAnalysesMap?.[lowestNonTerraceFloor.key]?.combined,
        manualRoomsMap?.[lowestNonTerraceFloor.key] || [],
        {
          ...gfMetaRaw,
          wallHeightM: gfMetaRaw.wallHeightOverridden ? pos(gfMetaRaw.wallHeightM, lv.clearHeightM) : lv.clearHeightM,
        },
        layerRoles,
        manualColumnsMap?.[lowestNonTerraceFloor.key] || [],
        manualMembersMap?.[lowestNonTerraceFloor.key] || [],
      )
    : summarizeFloorGeometry(null, [], { wallHeightM: lv.clearHeightM }, layerRoles, [], [])

  const structuralDesign = computeStructuralDesign({
    structure: structure || createDefaultStructureConfig(),
    levels: lv,
    occupiedStoreys: Math.max(1, occupiedFloors.length),
    extWallMm: gfGeom.extWallMm,
    footprintAreaM2: Math.max(20, gfGeom.builtUpAreaM2),
    columnCount: gfGeom.colCount,
  })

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
    formulaTrace = '',
    nos = 1,
    lM = null,
    bM = null,
    hM = null,
  }) => {
    const ov = rowOverrides?.[id] || {}
    const qtyMetric = ov.qtyMetric != null && Number.isFinite(Number(ov.qtyMetric)) ? Number(ov.qtyMetric) : Number(defaultQtyMetric || 0)
    const ratePerMetric = ov.ratePerMetric != null && Number.isFinite(Number(ov.ratePerMetric)) ? Number(ov.ratePerMetric) : Number(defaultRatePerMetric || 0)
    const finalDesc = ov.description != null && String(ov.description).trim() !== '' ? String(ov.description) : description
    if (qtyMetric <= 0 && ov.qtyMetric == null) return null
    const amount = round2(qtyMetric * ratePerMetric)
    const row = {
      id,
      slNo,
      section,
      floorLabel,
      heading,
      description: finalDesc,
      metricUnit,
      qtyMetric,
      ratePerMetric,
      amount,
      isEstimatedRebar,
      formulaTrace,
      nos,
      lM,
      bM,
      hM,
      isOverridden: ov.qtyMetric != null || ov.ratePerMetric != null || ov.description != null,
    }
    items.push(row)
    addSectionAmount(section, amount)
    return row
  }

  let totalConcreteM3 = 0
  let totalPccM3 = 0
  let totalBrickM3 = 0
  let totalSteelKg = 0
  let totalFormworkM2 = 0
  let totalPlasterM2 = 0
  let totalPuttyM2 = 0
  let totalInteriorPaintM2 = 0
  let totalExteriorPaintM2 = 0
  let totalFloorTileM2 = 0
  let totalWallTileM2 = 0
  let totalGraniteM2 = 0
  let totalWaterproofM2 = 0
  let totalAntiTermiteM2 = 0
  let totalDoorsNos = 0
  let totalWindowsNos = 0
  let totalWindowsM2 = 0
  let totalRailingRm = 0
  let totalBuiltUpM2 = 0
  let totalCompoundWallM = 0

  const structuralSchedules = { footings: [], columns: [], beams: [], slabs: [] }
  const beamFramingByFloor = {}
  const rccRate = structuralDesign.concreteRatePerM3
  const colW = structuralDesign.colWidthMm / 1000
  const colD = structuralDesign.colDepthMm / 1000

  for (let fIdx = 0; fIdx < activeFloors.length; fIdx++) {
    const floor = activeFloors[fIdx]
    const meta = floorMetaMap?.[floor.key] || createDefaultFloorMeta(floor, fIdx)
    const effectiveWallHtM = meta.wallHeightOverridden && pos(meta.wallHeightM) > 0
      ? pos(meta.wallHeightM)
      : lv.clearHeightM
    const rooms = Array.isArray(manualRoomsMap?.[floor.key]) ? manualRoomsMap[floor.key] : []
    const manCols = Array.isArray(manualColumnsMap?.[floor.key]) ? manualColumnsMap[floor.key] : []
    const manMembers = Array.isArray(manualMembersMap?.[floor.key]) ? manualMembersMap[floor.key] : []
    const analysis = floorAnalysesMap?.[floor.key]?.combined || null
    const geom = summarizeFloorGeometry(analysis, rooms, { ...meta, wallHeightM: effectiveWallHtM }, layerRoles, manCols, manMembers)
    const section = `${floor.label} Civil Works`
    const isGround = lowestNonTerraceFloor?.key === floor.key
    const wallHtM = geom.wallHeightM

    if (!meta.isTerrace) totalBuiltUpM2 += geom.builtUpAreaM2

    const floorOpenings = openings.filter((o) => o.floorKey === floor.key)
    const doorOpenings = floorOpenings.filter((o) => o.type === 'door' && pos(o.count) > 0)
    const winOpenings = floorOpenings.filter((o) => o.type === 'window' && pos(o.count) > 0)
    const floorBeamFraming = computeBeamFramingFromColumns({
      columns: geom.resolvedColumns,
      openings: floorOpenings,
      extWallMm: geom.extWallMm,
      beamOverrides: beamOverridesMap?.[floor.key] || {},
      manualMembers: manMembers,
      walls: geom.resolvedWalls,
    })
    beamFramingByFloor[floor.key] = floorBeamFraming
    const openingAreaM2 = floorOpenings.reduce((s, o) => s + pos(o.widthM) * pos(o.heightM) * pos(o.count), 0)
    const openingDedVolM3 = floorOpenings.reduce(
      (s, o) => s + (pos(o.widthM) * pos(o.heightM) > 0.1 ? pos(o.widthM) * pos(o.heightM) * (geom.extWallMm / 1000) * pos(o.count) : 0),
      0,
    )

    // 1. Substructure (Differentiated Isolated / Raft / Pile!)
    let floorSubRccM3 = 0
    let floorFormworkM2 = 0
    if (isGround && geom.builtUpAreaM2 > 0) {
      let excVolM3 = 0
      let ftgPccM3 = 0
      let sandM3 = 0
      let ftgRccM3 = 0
      let ftgDesc = ''
      let ftgFormula = ''
      let ftgSizeLabel = structuralDesign.foundationSummary

      if (structuralDesign.foundationType === 'Raft / Mat Foundation') {
        const raftArea = geom.builtUpAreaM2 * 1.18
        excVolM3 = raftArea * lv.excavationDepthM
        sandM3 = raftArea * lv.sandCushionM
        ftgPccM3 = raftArea * lv.footingPccM
        ftgRccM3 = raftArea * structuralDesign.raftThicknessM
        floorFormworkM2 += Math.sqrt(raftArea) * 4 * structuralDesign.raftThicknessM
        ftgDesc = `RCC ${structuralDesign.concreteGrade} Raft / Mat Foundation (${Math.round(structuralDesign.raftThicknessM * 1000)} mm thk) — ${cementBrand}`
        ftgFormula = `${raftArea.toFixed(2)} m² × ${structuralDesign.raftThicknessM.toFixed(2)} m`
        structuralSchedules.footings.push({ mark: 'RAFT-1', type: 'Raft / Mat', size: ftgSizeLabel, depthM: structuralDesign.raftThicknessM, count: 1, rccM3: round2(ftgRccM3) })
      } else if (structuralDesign.foundationType === 'Pile Foundation') {
        const totalPiles = geom.colCount * structuralDesign.pilesPerCap
        const pileArea = Math.PI * (structuralDesign.pileDiaM / 2) ** 2
        const pileVol = totalPiles * pileArea * structuralDesign.pileDepthM
        const capVol = geom.colCount * structuralDesign.pileCapSizeM * structuralDesign.pileCapSizeM * lv.footingDepthM
        excVolM3 = pileVol + geom.colCount * (structuralDesign.pileCapSizeM + 0.6) ** 2 * Math.min(lv.excavationDepthM, 1.5)
        sandM3 = geom.colCount * structuralDesign.pileCapSizeM ** 2 * lv.sandCushionM
        ftgPccM3 = geom.colCount * (structuralDesign.pileCapSizeM + 0.2) ** 2 * lv.footingPccM
        ftgRccM3 = pileVol + capVol
        floorFormworkM2 += geom.colCount * 4 * structuralDesign.pileCapSizeM * lv.footingDepthM
        ftgDesc = `RCC ${structuralDesign.concreteGrade} Pile Foundation (${totalPiles} bored piles Ø${Math.round(structuralDesign.pileDiaM * 1000)}mm × ${structuralDesign.pileDepthM}m + ${geom.colCount} pile caps) — ${cementBrand}`
        ftgFormula = `Piles ${pileVol.toFixed(2)} + Caps ${capVol.toFixed(2)}`
        structuralSchedules.footings.push({ mark: 'P-1', type: 'Pile + Cap', size: ftgSizeLabel, depthM: structuralDesign.pileDepthM, count: totalPiles, rccM3: round2(ftgRccM3) })
      } else {
        const fl = structuralDesign.footingLengthM
        const fw = structuralDesign.footingWidthM
        excVolM3 = geom.colCount * (fl + 0.6) * (fw + 0.6) * lv.excavationDepthM
        sandM3 = geom.colCount * (fl + 0.2) * (fw + 0.2) * lv.sandCushionM
        ftgPccM3 = geom.colCount * (fl + 0.2) * (fw + 0.2) * lv.footingPccM
        ftgRccM3 = geom.colCount * fl * fw * lv.footingDepthM
        floorFormworkM2 += geom.colCount * 2 * (fl + fw) * lv.footingDepthM
        ftgDesc = `RCC ${structuralDesign.concreteGrade} Isolated Footings (${geom.colCount} nos, ${fl.toFixed(2)}×${fw.toFixed(2)}×${lv.footingDepthM.toFixed(2)} m) — ${cementBrand}`
        ftgFormula = `${geom.colCount} × ${fl.toFixed(2)} × ${fw.toFixed(2)} × ${lv.footingDepthM.toFixed(2)}`
        structuralSchedules.footings.push({ mark: 'F1', type: 'Isolated', size: `${fl.toFixed(2)}×${fw.toFixed(2)} m`, depthM: lv.footingDepthM, count: geom.colCount, rccM3: round2(ftgRccM3) })
      }

      const earthFillM3 = geom.builtUpAreaM2 * Math.max(0.15, lv.plinthHeightM)
      const floorBedPccM3 = geom.builtUpAreaM2 * lv.floorBedPccM

      pushItem({
        id: `${floor.key}:1a`, slNo: '1a', section, floorLabel: floor.label, heading: 'Earthwork',
        description: `Earthwork excavation in all classes of soil (${structuralDesign.foundationType}, depth ${lv.excavationDepthM.toFixed(2)} m)`,
        metricUnit: 'cum', defaultQtyMetric: round3(excVolM3), defaultRatePerMetric: 320,
        formulaTrace: `Pit/Trench depth ${lv.excavationDepthM.toFixed(2)} m`, nos: geom.colCount, hM: lv.excavationDepthM,
      })
      pushItem({
        id: `${floor.key}:1b`, slNo: '1b', section, floorLabel: floor.label, heading: 'Earthwork',
        description: `Earthwork filling inside plinth basement (height ${lv.plinthHeightM.toFixed(2)} m) in 150 mm compacted layers`,
        metricUnit: 'cum', defaultQtyMetric: round3(earthFillM3), defaultRatePerMetric: 420,
        formulaTrace: `${geom.builtUpAreaM2.toFixed(2)} m² × ${lv.plinthHeightM.toFixed(2)} m`, hM: lv.plinthHeightM,
      })
      if (sandM3 > 0) {
        pushItem({
          id: `${floor.key}:1c`, slNo: '1c', section, floorLabel: floor.label, heading: 'Earthwork',
          description: `Sand cushion bed below foundation (${Math.round(lv.sandCushionM * 1000)} mm thk)`,
          metricUnit: 'cum', defaultQtyMetric: round3(sandM3), defaultRatePerMetric: 1450,
          formulaTrace: `Depth ${lv.sandCushionM.toFixed(2)} m`, hM: lv.sandCushionM,
        })
      }
      if (ftgPccM3 > 0) {
        const pcc2a = pushItem({
          id: `${floor.key}:2a_pcc`, slNo: '2a', section, floorLabel: floor.label, heading: 'PCC',
          description: `P.C.C 1:4:8 footing levelling bed (${Math.round(lv.footingPccM * 1000)} mm thk, 40 mm metal, ${cementBrand})`,
          metricUnit: 'cum', defaultQtyMetric: round3(ftgPccM3), defaultRatePerMetric: 5400,
          formulaTrace: `Thickness ${lv.footingPccM.toFixed(2)} m`, hM: lv.footingPccM,
        })
        if (pcc2a) totalPccM3 += pcc2a.qtyMetric
      }
      const pcc2b = pushItem({
        id: `${floor.key}:2b_pcc`, slNo: '2b', section, floorLabel: floor.label, heading: 'PCC',
        description: `P.C.C 1:4:8 floor bed concrete (${Math.round(lv.floorBedPccM * 1000)} mm thk, ${cementBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(floorBedPccM3), defaultRatePerMetric: 5400,
        formulaTrace: `${geom.builtUpAreaM2.toFixed(2)} m² × ${lv.floorBedPccM.toFixed(2)} m`, hM: lv.floorBedPccM,
      })
      if (pcc2b) totalPccM3 += pcc2b.qtyMetric
      const atRow = pushItem({
        id: `${floor.key}:2_at`, slNo: '2c', section, floorLabel: floor.label, heading: 'Anti-Termite',
        description: 'Pre-constructional anti-termite chemical treatment as per IS 6313-1981',
        metricUnit: 'sqm', defaultQtyMetric: round2(geom.builtUpAreaM2), defaultRatePerMetric: 145,
        formulaTrace: `GF plinth footprint ${geom.builtUpAreaM2.toFixed(2)} m²`,
      })
      if (atRow) totalAntiTermiteM2 += atRow.qtyMetric
      if (ftgRccM3 > 0) {
        const r3a = pushItem({
          id: `${floor.key}:3a`, slNo: '3a', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
          description: ftgDesc, metricUnit: 'cum', defaultQtyMetric: round3(ftgRccM3), defaultRatePerMetric: rccRate,
          formulaTrace: ftgFormula,
        })
        if (r3a) floorSubRccM3 += r3a.qtyMetric
        const colBelowM3 = geom.colCount * colW * colD * lv.colBelowPlinthM
        floorFormworkM2 += geom.colCount * 2 * (colW + colD) * lv.colBelowPlinthM
        const r3b = pushItem({
          id: `${floor.key}:3b`, slNo: '3b', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
          description: `Columns below plinth (${geom.colCount} nos, ${structuralDesign.colWidthMm}×${structuralDesign.colDepthMm} mm, ht ${lv.colBelowPlinthM.toFixed(2)} m)`,
          metricUnit: 'cum', defaultQtyMetric: round3(colBelowM3), defaultRatePerMetric: rccRate + 250,
          formulaTrace: `${geom.colCount}×${colW.toFixed(2)}×${colD.toFixed(2)}×${lv.colBelowPlinthM.toFixed(2)} (ExD+Plinth−ScD−PccD−FD)`,
          nos: geom.colCount, lM: colW, bM: colD, hM: lv.colBelowPlinthM,
        })
        if (r3b) floorSubRccM3 += r3b.qtyMetric
        const pbSum = floorBeamFraming.summary
        const plinthBeamM3 = pbSum.totalPlinthBeamRccM3
        if (plinthBeamM3 > 0) {
          floorFormworkM2 += pbSum.totalPlinthFormworkM2
          const ovPbDepths = [...new Set(floorBeamFraming.plinthBeams.filter((b) => b.hasDepthOverride).map((b) => b.depthMm))]
          const r3c = pushItem({
            id: `${floor.key}:3c`, slNo: '3c', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
            description: `Plinth beams (${floorBeamFraming.plinthBeams.length} spans, ${pbSum.totalPlinthBeamLenM.toFixed(2)} m total${ovPbDepths.length ? `, user override: ${ovPbDepths.join('/')} mm` : ''}, ${cementBrand})`,
            metricUnit: 'cum', defaultQtyMetric: round3(plinthBeamM3), defaultRatePerMetric: rccRate + 150,
            formulaTrace: `∑(span × width × depth)${ovPbDepths.length ? ' [incl. user override]' : ''}`,
            lM: round2(pbSum.totalPlinthBeamLenM), hM: ovPbDepths.length ? Math.max(...ovPbDepths) / 1000 : null,
          })
          if (r3c) floorSubRccM3 += r3c.qtyMetric
          for (const pb of floorBeamFraming.plinthBeams) {
            const ovParts = [
              pb.hasWidthOverride ? `${pb.widthMm} mm W` : '',
              pb.hasDepthOverride ? `${pb.depthMm} mm D` : '',
            ].filter(Boolean)
            structuralSchedules.beams.push({
              mark: `${pb.id}-${floor.label}`,
              size: ovParts.length ? `Override: ${ovParts.join(' × ')} (Plinth)` : 'Plinth Beam',
              lengthM: pb.spanM,
              rccM3: pb.rccM3,
            })
          }
        }
      }
    }

    // 2. Superstructure RCC (strictly from provided columns + span-derived beams/lintels)
    const colAboveM3 = geom.colCount * colW * colD * wallHtM
    const sillBandM3 = lv.sillConcreteM > 0
      ? winOpenings.reduce((s, o) => s + (pos(o.widthM) + 0.30) * (geom.extWallMm / 1000) * lv.sillConcreteM * pos(o.count), 0)
      : 0
    const sillFormworkM2 = lv.sillConcreteM > 0
      ? winOpenings.reduce((s, o) => s + (pos(o.widthM) + 0.30) * 2 * lv.sillConcreteM * pos(o.count), 0)
      : 0
    const bmSum = floorBeamFraming.summary
    const lintelM3 = bmSum.totalLintelBeamRccM3
    const chajjaM3 = winOpenings.reduce((s, o) => s + (pos(o.widthM) + 0.30) * 0.60 * 0.085 * pos(o.count), 0)
    const chajjaFormworkM2 = winOpenings.reduce((s, o) => s + (pos(o.widthM) + 0.30) * (0.60 + 2 * 0.085) * pos(o.count), 0)
    const roofBeamLenM = bmSum.totalRoofBeamLenM
    const roofBeamM3 = bmSum.totalRoofBeamRccM3
    const slabM3 = geom.builtUpAreaM2 * lv.slabThicknessM
    const stairM3 = meta.hasStaircase ? 2.15 : 0
    let floorSuperRccM3 = 0

    if (colAboveM3 > 0) {
      floorFormworkM2 += geom.colCount * 2 * (colW + colD) * wallHtM
      const r3d = pushItem({
        id: `${floor.key}:3d`, slNo: '3d', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
        description: `RCC Columns above plinth (${geom.colCount} nos, ${structuralDesign.colWidthMm}×${structuralDesign.colDepthMm} mm, ${cementBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(colAboveM3), defaultRatePerMetric: rccRate + 350,
        formulaTrace: `${geom.colCount}×${colW.toFixed(2)}×${colD.toFixed(2)}×${wallHtM.toFixed(2)}`,
        nos: geom.colCount, lM: colW, bM: colD, hM: wallHtM,
      })
      if (r3d) floorSuperRccM3 += r3d.qtyMetric
      structuralSchedules.columns.push({ mark: `C1-${floor.label}`, size: `${structuralDesign.colWidthMm}×${structuralDesign.colDepthMm} mm`, heightM: round2(wallHtM), count: geom.colCount, rccM3: round2(r3d ? r3d.qtyMetric : colAboveM3) })
    }
    if (sillBandM3 > 0) {
      floorFormworkM2 += sillFormworkM2
      const r3e = pushItem({
        id: `${floor.key}:3e`, slNo: '3e', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
        description: `Sill concrete band under windows (${Math.round(lv.sillConcreteM * 1000)} mm thk)`,
        metricUnit: 'cum', defaultQtyMetric: round3(sillBandM3), defaultRatePerMetric: rccRate,
        formulaTrace: `Window widths × wall thk × ${lv.sillConcreteM.toFixed(2)} m`,
      })
      if (r3e) floorSuperRccM3 += r3e.qtyMetric
    }
    if (lintelM3 > 0) {
      floorFormworkM2 += bmSum.totalLintelFormworkM2
      const ovLintDepths = [...new Set(floorBeamFraming.lintelBeams.filter((b) => b.hasDepthOverride).map((b) => b.depthMm))]
      const r3f = pushItem({
        id: `${floor.key}:3f`, slNo: '3f', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
        description: `Lintel beams (${floorBeamFraming.lintelBeams.length} entries${ovLintDepths.length ? `, user override: ${ovLintDepths.join('/')} mm` : ''})`,
        metricUnit: 'cum', defaultQtyMetric: round3(lintelM3), defaultRatePerMetric: rccRate + 150,
        formulaTrace: `∑(length × width × depth)${ovLintDepths.length ? ' [incl. user override]' : ''}`,
      })
      if (r3f) floorSuperRccM3 += r3f.qtyMetric
    }
    if (chajjaM3 > 0) {
      floorFormworkM2 += chajjaFormworkM2
      const r3g = pushItem({
        id: `${floor.key}:3g`, slNo: '3g', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
        description: 'Window sunshades / chajjas (0.60 m projection, avg 85 mm thick)',
        metricUnit: 'cum', defaultQtyMetric: round3(chajjaM3), defaultRatePerMetric: rccRate + 250,
        formulaTrace: `Window widths (+0.30m) × 0.60 m × 0.085 m`,
      })
      if (r3g) floorSuperRccM3 += r3g.qtyMetric
    }
    if (roofBeamM3 > 0) {
      floorFormworkM2 += bmSum.totalRoofFormworkM2
      const ovRbDepths = [...new Set(floorBeamFraming.roofBeams.filter((b) => b.hasDepthOverride).map((b) => b.depthMm))]
      const r3h = pushItem({
        id: `${floor.key}:3h`, slNo: '3h', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
        description: `Roof beams (${floorBeamFraming.roofBeams.length} spans, ${roofBeamLenM.toFixed(2)} m total${ovRbDepths.length ? `, user override: ${ovRbDepths.join('/')} mm` : ''}, ${cementBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(roofBeamM3), defaultRatePerMetric: rccRate + 250,
        formulaTrace: `∑(span × width × depth)${ovRbDepths.length ? ' [incl. user override]' : ''}`,
        lM: round2(roofBeamLenM), bM: bmSum.roofBeamWidthM, hM: ovRbDepths.length ? Math.max(...ovRbDepths) / 1000 : null,
      })
      if (r3h) floorSuperRccM3 += r3h.qtyMetric
      for (const rb of floorBeamFraming.roofBeams) {
        const ovParts = [
          rb.hasWidthOverride ? `${rb.widthMm} mm W` : '',
          rb.hasDepthOverride ? `${rb.depthMm} mm D` : '',
        ].filter(Boolean)
        structuralSchedules.beams.push({
          mark: `${rb.id}-${floor.label}`,
          size: ovParts.length ? `Override: ${ovParts.join(' × ')} (Roof)` : 'Roof Beam',
          lengthM: rb.spanM,
          rccM3: rb.rccM3,
        })
      }
    }
    if (slabM3 > 0) {
      floorFormworkM2 += geom.builtUpAreaM2
      const r3i = pushItem({
        id: `${floor.key}:3i`, slNo: '3i', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
        description: `Roof slab (${Math.round(lv.slabThicknessM * 1000)} mm thick, ${structuralDesign.concreteGrade}, ${cementBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(slabM3), defaultRatePerMetric: rccRate + 100,
        formulaTrace: `${geom.builtUpAreaM2.toFixed(2)} m² × ${lv.slabThicknessM.toFixed(3)} m`,
        hM: lv.slabThicknessM,
      })
      if (r3i) floorSuperRccM3 += r3i.qtyMetric
      structuralSchedules.slabs.push({ mark: `S1-${floor.label}`, thicknessMm: Math.round(lv.slabThicknessM * 1000), areaM2: round2(geom.builtUpAreaM2), rccM3: round2(r3i ? r3i.qtyMetric : slabM3) })
    }
    if (stairM3 > 0) {
      floorFormworkM2 += 12.5
      const r3j = pushItem({
        id: `${floor.key}:3j`, slNo: '3j', section, floorLabel: floor.label, heading: `RCC ${structuralDesign.concreteGrade}`,
        description: `Staircase 2 flight slabs + mid-landing slab (${structuralDesign.concreteGrade}, ${cementBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(stairM3), defaultRatePerMetric: rccRate + 500,
        formulaTrace: '2 waist flights + mid-landing (incl. steps)',
      })
      if (r3j) floorSuperRccM3 += r3j.qtyMetric
    }

    const floorTotalRccM3 = floorSubRccM3 + floorSuperRccM3
    totalConcreteM3 += floorTotalRccM3
    if (floorTotalRccM3 > 0) {
      const steelKg = floorTotalRccM3 * structuralDesign.steelKgPerM3
      const r4 = pushItem({
        id: `${floor.key}:4`, slNo: '4', section, floorLabel: floor.label, heading: 'Reinforcement Steel',
        description: `${structuralDesign.steelGrade} HYSD TMT steel (${steelBrand}) — ${structuralDesign.steelKgPerM3} kg/m³ preliminary factor (${structuralDesign.seismicZone}); verify actual bars in BBS Schedule`,
        metricUnit: 'kg', defaultQtyMetric: round2(steelKg), defaultRatePerMetric: 82, isEstimatedRebar: true,
        formulaTrace: `${floorTotalRccM3.toFixed(2)} m³ × ${structuralDesign.steelKgPerM3} kg/m³`,
      })
      if (r4) totalSteelKg += r4.qtyMetric
      const r4fw = pushItem({
        id: `${floor.key}:4fw`, slNo: '4fw', section, floorLabel: floor.label, heading: 'Formwork / Shuttering',
        description: 'Centering, shuttering & strutting for RCC footings, columns, beams, sill bands, lintels, chajjas, slab & staircase',
        metricUnit: 'sqm', defaultQtyMetric: round2(floorFormworkM2), defaultRatePerMetric: 480,
        formulaTrace: 'Contact surface area of structural RCC elements',
      })
      if (r4fw) totalFormworkM2 += r4fw.qtyMetric
    }

    // 3. Masonry (deduct span-derived roof beam depth cleanly; BOM uses effective qty!)
    const effWallHtM = Math.max(1.8, wallHtM - (bmSum.avgRoofDepthM > 0 ? bmSum.avgRoofDepthM * 0.5 : 0))
    const extBrickM3 = Math.max(0, geom.extWallLenM * (geom.extWallMm / 1000) * effWallHtM - openingDedVolM3)
    const intBrickM3 = geom.intWallLenM * (geom.intWallMm / 1000) * effWallHtM
    if (extBrickM3 > 0) {
      const r5a = pushItem({
        id: `${floor.key}:5a`, slNo: '5a', section, floorLabel: floor.label, heading: 'Masonry',
        description: `External ${wallMat} masonry (${Math.round(geom.extWallMm)} mm thk) in ${mortarMix} (${brickBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(extBrickM3), defaultRatePerMetric: 6100,
        formulaTrace: `${geom.extWallLenM.toFixed(2)}×${(geom.extWallMm / 1000).toFixed(2)}×${effWallHtM.toFixed(2)} − opening ded ${openingDedVolM3.toFixed(2)}`,
      })
      if (r5a) totalBrickM3 += r5a.qtyMetric
    }
    if (intBrickM3 > 0) {
      const r5b = pushItem({
        id: `${floor.key}:5b`, slNo: '5b', section, floorLabel: floor.label, heading: 'Masonry',
        description: `Internal ${wallMat} partition (${Math.round(geom.intWallMm)} mm thk) in ${mortarMix} (${brickBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(intBrickM3), defaultRatePerMetric: 6250,
        formulaTrace: `${geom.intWallLenM.toFixed(2)}×${(geom.intWallMm / 1000).toFixed(2)}×${effWallHtM.toFixed(2)}`,
      })
      if (r5b) totalBrickM3 += r5b.qtyMetric
    }

    // 4. Plastering (IS 1200 opening rules)
    let plasterOpeningDedM2 = 0
    for (const op of floorOpenings) {
      const a = pos(op.widthM) * pos(op.heightM)
      if (a > 3.0) plasterOpeningDedM2 += a * 2 * pos(op.count)
      else if (a > 0.5) plasterOpeningDedM2 += a * 1 * pos(op.count)
    }
    const netWallPlasterM2 = Math.max(0, (geom.extWallLenM + geom.intWallLenM) * 2 * wallHtM - plasterOpeningDedM2)
    const ceilingPlasterM2 = geom.builtUpAreaM2 * 1.15
    const r6a = pushItem({
      id: `${floor.key}:6a`, slNo: '6a', section, floorLabel: floor.label, heading: 'Plastering',
      description: `12 mm thick wall plastering in C.M 1:5 mix (IS 1200 opening ded) (${cementBrand})`,
      metricUnit: 'sqm', defaultQtyMetric: round2(netWallPlasterM2), defaultRatePerMetric: 380,
      formulaTrace: `2×(${geom.extWallLenM.toFixed(1)}+${geom.intWallLenM.toFixed(1)})×${wallHtM.toFixed(2)} − ${plasterOpeningDedM2.toFixed(2)}`,
    })
    if (r6a) totalPlasterM2 += r6a.qtyMetric
    const r6b = pushItem({
      id: `${floor.key}:6b`, slNo: '6b', section, floorLabel: floor.label, heading: 'Plastering',
      description: `12 mm thick ceiling, beam & column plastering in C.M 1:3 mix (${cementBrand})`,
      metricUnit: 'sqm', defaultQtyMetric: round2(ceilingPlasterM2), defaultRatePerMetric: 420,
      formulaTrace: `${geom.builtUpAreaM2.toFixed(2)} × 1.15`,
    })
    if (r6b) totalPlasterM2 += r6b.qtyMetric

    // 5. Putty & Painting (#8: deduct openingAreaM2 proportionally from Emulsion & Enamel too!)
    const bldgFloorRooms = allRooms.filter((r) => r.floorKey === floor.key && !r.isSiteElement)
    const internalPaintAreaM2 = bldgFloorRooms.length > 0
      ? Math.max(0, bldgFloorRooms.reduce((s, r) => s + r.perimeterM * wallHtM + r.areaM2, 0) - openingAreaM2)
      : netWallPlasterM2 * 0.65 + ceilingPlasterM2
    const extPaintAreaM2 = geom.extWallLenM * wallHtM

    if (resolvedSpecs.interiorPutty && !meta.isTerrace && internalPaintAreaM2 > 0) {
      const r6c = pushItem({
        id: `${floor.key}:6c`, slNo: '6c', section, floorLabel: floor.label, heading: 'Putty & Painting',
        description: `Interior wall & ceiling putty (2 coats) with primer (${paintBrand})`,
        metricUnit: 'sqm', defaultQtyMetric: round2(internalPaintAreaM2), defaultRatePerMetric: 145,
        formulaTrace: `Room perimeters × ${wallHtM.toFixed(2)} + ceiling − openings`,
      })
      if (r6c) totalPuttyM2 += r6c.qtyMetric
    }
    if (!meta.isTerrace && internalPaintAreaM2 > 0) {
      const emRooms = bldgFloorRooms.filter((r) => (resolvedSpecs.emulsionRoomIds || []).includes(r.uid))
      const enRooms = bldgFloorRooms.filter((r) => (resolvedSpecs.enamelRoomIds || []).includes(r.uid))
      const totalRoomWallM2 = bldgFloorRooms.reduce((s, r) => s + r.perimeterM * wallHtM, 0) || 1
      const emWallM2 = emRooms.reduce((s, r) => s + r.perimeterM * wallHtM, 0)
      const enWallM2 = enRooms.reduce((s, r) => s + r.perimeterM * wallHtM, 0)
      const emDed = emRooms.length > 0 ? openingAreaM2 * (emWallM2 / totalRoomWallM2) : 0
      const enDed = enRooms.length > 0 ? openingAreaM2 * (enWallM2 / totalRoomWallM2) : 0
      const emArea = emRooms.length > 0
        ? Math.max(0, emRooms.reduce((s, r) => s + r.perimeterM * wallHtM + r.areaM2, 0) - emDed)
        : enRooms.length === 0 ? internalPaintAreaM2 : 0
      const enArea = Math.max(0, enWallM2 - enDed)
      if (emArea > 0) {
        const r6d = pushItem({
          id: `${floor.key}:6d`, slNo: '6d', section, floorLabel: floor.label, heading: 'Putty & Painting',
          description: `Interior emulsion painting (2 coats) — ${emRooms.length ? emRooms.map((r) => r.name).join(', ') : 'General Interior'} (${paintBrand})`,
          metricUnit: 'sqm', defaultQtyMetric: round2(emArea), defaultRatePerMetric: 210,
          formulaTrace: `Interior wall + ceiling − opening ded (${emDed.toFixed(2)} m²)`,
        })
        if (r6d) totalInteriorPaintM2 += r6d.qtyMetric
      }
      if (enArea > 0) {
        const r6e = pushItem({
          id: `${floor.key}:6e`, slNo: '6e', section, floorLabel: floor.label, heading: 'Putty & Painting',
          description: `Interior enamel painting (2 coats) — ${enRooms.map((r) => r.name).join(', ')} (${paintBrand})`,
          metricUnit: 'sqm', defaultQtyMetric: round2(enArea), defaultRatePerMetric: 255,
          formulaTrace: `Selected room wall − opening ded (${enDed.toFixed(2)} m²)`,
        })
        if (r6e) totalInteriorPaintM2 += r6e.qtyMetric
      }
    }
    if (extPaintAreaM2 > 0) {
      const r6f = pushItem({
        id: `${floor.key}:6f`, slNo: '6f', section, floorLabel: floor.label, heading: 'Putty & Painting',
        description: `Exterior ${exteriorFinish} finish & ${exteriorPaint} (${paintBrand})`,
        metricUnit: 'sqm', defaultQtyMetric: round2(extPaintAreaM2),
        defaultRatePerMetric: /textured/i.test(exteriorFinish) ? 360 : /no putty/i.test(exteriorFinish) ? 210 : 240,
        formulaTrace: `${geom.extWallLenM.toFixed(2)} m × ${wallHtM.toFixed(2)} m`,
      })
      if (r6f) totalExteriorPaintM2 += r6f.qtyMetric
    }

    // 6. Flooring Groups (#9a: proper stone/tile/other categorization — never literal undefined or Kajaria leak!)
    let skirtingLenM = 0
    let primaryFloorIsTile = true
    if (!meta.isTerrace) {
      let groupIdx = 1
      const assignedIds = new Set()
      for (const grp of resolvedSpecs.flooringGroups || []) {
        const gRooms = bldgFloorRooms.filter((r) => (grp.roomIds || []).includes(r.uid))
        if (!gRooms.length) continue
        gRooms.forEach((r) => assignedIds.add(r.uid))
        const areaM2 = gRooms.reduce((s, r) => s + r.areaM2, 0) * 1.05
        skirtingLenM += gRooms.reduce((s, r) => s + r.perimeterM, 0)
        const mat = resolveChoice(grp.material, grp.materialOther)
        const isStone = /granite|marble|kota/i.test(mat)
        const isTile = /tile/i.test(mat)
        if (groupIdx === 1) primaryFloorIsTile = isTile
        const baseCostSft = isStone ? pos(resolvedCosts.floorGraniteSft, 220) : pos(resolvedCosts.floorTileSft, 80)
        const finishDetail = isStone
          ? `${grp.graniteFinish || (/kota/i.test(mat) ? 'Honed / Natural' : 'Polished')} finish`
          : isTile
            ? (grp.tileSizeMm || '600 × 600 mm')
            : (grp.tileSizeMm || 'Standard finish')
        const matBrand = isStone ? graniteBrand : isTile ? tileBrand : 'Approved Material'
        const r7 = pushItem({
          id: `${floor.key}:7.${groupIdx}`, slNo: `7.${groupIdx}`, section, floorLabel: floor.label, heading: 'Flooring & Skirting',
          description: `${mat} flooring for ${grp.name} (${gRooms.map((r) => r.name).join(', ')}) — ${finishDetail}, incl. 5% wastage (${matBrand})`,
          metricUnit: 'sqm', defaultQtyMetric: round2(areaM2), defaultRatePerMetric: round2(baseCostSft * M2_TO_FT2 + 680),
          formulaTrace: `Net room area × 1.05 wastage`,
        })
        if (r7) {
          if (isStone) totalGraniteM2 += r7.qtyMetric
          else totalFloorTileM2 += r7.qtyMetric
        }
        groupIdx += 1
      }
      // Kitchen & Toilet floors explicitly included (never dropped!)
      const unassignedWet = bldgFloorRooms.filter((r) => !assignedIds.has(r.uid) && ['Kitchen', 'Toilet / Bathroom'].includes(r.type))
      if (unassignedWet.length > 0) {
        const wetAreaM2 = unassignedWet.reduce((s, r) => s + r.areaM2, 0) * 1.05
        const rWet = pushItem({
          id: `${floor.key}:7.wet`, slNo: '7.w', section, floorLabel: floor.label, heading: 'Flooring & Skirting',
          description: `Anti-skid ceramic tile flooring (${unassignedWet.map((r) => r.name).join(', ')}), incl. 5% wastage (${tileBrand})`,
          metricUnit: 'sqm', defaultQtyMetric: round2(wetAreaM2), defaultRatePerMetric: round2(pos(resolvedCosts.floorTileSft, 80) * M2_TO_FT2 + 680),
          formulaTrace: 'Kitchen/Toilet floor area × 1.05',
        })
        if (rWet) totalFloorTileM2 += rWet.qtyMetric
      } else if (assignedIds.size === 0 && geom.builtUpAreaM2 > 0 && bldgFloorRooms.length === 0) {
        const flW = geom.builtUpAreaM2 * 1.05
        skirtingLenM += geom.roomPerimeterM
        const r71 = pushItem({
          id: `${floor.key}:7.1`, slNo: '7.1', section, floorLabel: floor.label, heading: 'Flooring & Skirting',
          description: `Tile flooring (${resolvedSpecs.flooringGroups?.[0]?.tileSizeMm || '600 × 600 mm'}), incl. 5% wastage (${tileBrand})`,
          metricUnit: 'sqm', defaultQtyMetric: round2(flW), defaultRatePerMetric: round2(pos(resolvedCosts.floorTileSft, 80) * M2_TO_FT2 + 680),
          formulaTrace: `${geom.builtUpAreaM2.toFixed(2)} m² × 1.05`,
        })
        if (r71) totalFloorTileM2 += r71.qtyMetric
      }

      if (skirtingLenM > 0) {
        const skirtHtM = pos(resolvedSpecs.skirtingHeightMm, 100) / 1000
        const useTileSkirt = Boolean(resolvedSpecs.skirtingSameAsFloor) && primaryFloorIsTile
        const skirtBaseSft = useTileSkirt ? pos(resolvedCosts.floorTileSft, 80) : pos(resolvedCosts.skirtingGraniteSft, 220)
        const r8 = pushItem({
          id: `${floor.key}:8`, slNo: '8', section, floorLabel: floor.label, heading: 'Flooring & Skirting',
          description: `${Math.round(pos(resolvedSpecs.skirtingHeightMm, 100))} mm height ${useTileSkirt ? 'tile' : 'granite'} skirting (${useTileSkirt ? tileBrand : graniteBrand})`,
          metricUnit: 'rm', defaultQtyMetric: round2(skirtingLenM),
          defaultRatePerMetric: round2(skirtBaseSft * M2_TO_FT2 * skirtHtM + 260),
          formulaTrace: `Room perimeters × ${skirtHtM.toFixed(3)} m height`,
        })
        if (r8) {
          if (useTileSkirt) totalFloorTileM2 += r8.qtyMetric * skirtHtM
          else totalGraniteM2 += r8.qtyMetric * skirtHtM
        }
      }

      // Kitchen Wall Tile, Platform & Toilet Wall Tile
      if (geom.hasKitchen) {
        const kHtM = resolveTileHeightM(kitchenTileHt, wallHtM)
        const kWallAreaM2 = geom.kitchenPerimeterM * kHtM * 0.78
        const r7k = pushItem({
          id: `${floor.key}:7k`, slNo: '7.k', section, floorLabel: floor.label, heading: 'Wall Tiles & Platform',
          description: `Kitchen glazed wall tile (${kitchenTileSize}, ht ${kitchenTileHt}) (${tileBrand})`,
          metricUnit: 'sqm', defaultQtyMetric: round2(kWallAreaM2), defaultRatePerMetric: round2(pos(resolvedCosts.kitchenWallTileSft, 80) * M2_TO_FT2 + 625),
          formulaTrace: `Perim ${geom.kitchenPerimeterM.toFixed(1)} × ${kHtM.toFixed(2)} × 0.78`,
        })
        if (r7k) totalWallTileM2 += r7k.qtyMetric
        const platformAreaM2 = Math.max(1.5, geom.kitchenWidthM * 0.61)
        const r7kp = pushItem({
          id: `${floor.key}:7kp`, slNo: '7.kp', section, floorLabel: floor.label, heading: 'Wall Tiles & Platform',
          description: `Kitchen platform slab — ${platformMat} (${platformFinish} finish, 19 mm thick) (${graniteBrand})`,
          metricUnit: 'sqm', defaultQtyMetric: round2(platformAreaM2), defaultRatePerMetric: round2(pos(resolvedCosts.kitchenPlatformGraniteSft, 220) * M2_TO_FT2 + 1290),
          formulaTrace: `Length ${geom.kitchenWidthM.toFixed(2)} × 0.61 m`,
        })
        if (r7kp) totalGraniteM2 += r7kp.qtyMetric
      }
      if (geom.hasToilet) {
        const tHtM = resolveTileHeightM(toiletTileHt, wallHtM)
        const tWallAreaM2 = geom.toiletPerimeterM * tHtM * 0.85
        const r7t = pushItem({
          id: `${floor.key}:7t`, slNo: '7.t', section, floorLabel: floor.label, heading: 'Wall Tiles & Platform',
          description: `Toilet ceramic wall dado tile (${toiletTileSize}, ht ${toiletTileHt}) (${tileBrand})`,
          metricUnit: 'sqm', defaultQtyMetric: round2(tWallAreaM2), defaultRatePerMetric: round2(pos(resolvedCosts.toiletWallTileSft, 80) * M2_TO_FT2 + 625),
          formulaTrace: `Perim ${geom.toiletPerimeterM.toFixed(1)} × ${tHtM.toFixed(2)} × 0.85`,
        })
        if (r7t) totalWallTileM2 += r7t.qtyMetric
        const tWpAreaM2 = Math.max(0, (geom.toiletAreaM2 || 0) + geom.toiletPerimeterM * 0.30)
        if (tWpAreaM2 > 0) {
          const r7twp = pushItem({
            id: `${floor.key}:7t_wp`, slNo: '7.wp', section, floorLabel: floor.label, heading: 'Waterproofing',
            description: `Toilet sunken floor & 300 mm upturned waterproofing coat (${wpBrand})`,
            metricUnit: 'sqm', defaultQtyMetric: round2(tWpAreaM2), defaultRatePerMetric: 680,
            formulaTrace: `Toilet floor + perim × 0.30 m upturn`,
          })
          if (r7twp) totalWaterproofM2 += r7twp.qtyMetric
        }
      }
    }

    // 7. Window Jambs, Doors, Windows & Staircase Railing
    const jambAreaM2 = winOpenings.reduce((s, o) => s + (2 * pos(o.heightM) + pos(o.widthM)) * 0.15 * pos(o.count), 0)
    if (jambAreaM2 > 0) {
      const r8a = pushItem({
        id: `${floor.key}:8a`, slNo: '8a', section, floorLabel: floor.label, heading: 'Joinery',
        description: `19 mm thick granite for window jambs w/ 45° edge polish (${graniteBrand})`,
        metricUnit: 'sqm', defaultQtyMetric: round2(jambAreaM2), defaultRatePerMetric: round2(pos(resolvedCosts.jambGraniteSft, 200) * M2_TO_FT2 + 920),
        formulaTrace: '∑(2H + W) × 0.15 m reveal',
      })
      if (r8a) totalGraniteM2 += r8a.qtyMetric
    }
    doorOpenings.forEach((op, idx) => {
      const areaM2 = pos(op.widthM) * pos(op.heightM) * pos(op.count)
      totalDoorsNos += pos(op.count)
      const lockAllowance = pos(resolvedCosts.doorLockNos, 3000)
      pushItem({
        id: `${floor.key}:9.${idx + 1}`, slNo: `9.${idx + 1}`, section, floorLabel: floor.label, heading: 'Doors',
        description: `${op.label} (${op.count} nos) — ${doorShutter} flush, ${doorFrame} (${doorFrameSize}), ${doorFinish}, ${doorBrand} w/ ${hwBrand} lock (incl. ₹${Math.round(lockAllowance).toLocaleString('en-IN')}/nos)`,
        metricUnit: 'sqm', defaultQtyMetric: round2(areaM2), defaultRatePerMetric: round2(4550 + (lockAllowance * pos(op.count)) / Math.max(areaM2, 0.1)),
        formulaTrace: `${op.count} × ${op.widthM} × ${op.heightM}`, nos: op.count, lM: op.widthM, hM: op.heightM,
      })
    })
    winOpenings.forEach((op, idx) => {
      const areaM2 = pos(op.widthM) * pos(op.heightM) * pos(op.count)
      totalWindowsNos += pos(op.count)
      const r10 = pushItem({
        id: `${floor.key}:10.${idx + 1}`, slNo: `10.${idx + 1}`, section, floorLabel: floor.label, heading: 'Windows',
        description: `${op.label} (${op.count} nos) — ${winType} (${winBrand}), ${glassLabel} (${glassBrand})`,
        metricUnit: 'sqm', defaultQtyMetric: round2(areaM2), defaultRatePerMetric: round2(pos(resolvedCosts.windowGlazingSft, 599) * M2_TO_FT2),
        formulaTrace: `${op.count} × ${op.widthM} × ${op.heightM}`, nos: op.count, lM: op.widthM, hM: op.heightM,
      })
      if (r10) totalWindowsM2 += r10.qtyMetric
    })
    if (meta.hasStaircase) {
      const r11 = pushItem({
        id: `${floor.key}:11`, slNo: '11', section, floorLabel: floor.label, heading: 'Staircase & Railing',
        description: `Staircase railing (${resolvedSpecs.railingStyle || 'Vertical Balusters'}, ht ${resolvedSpecs.railingHeightMm || 950} mm) — ${stairRailing}${stairMaterial ? ` (steps: ${stairMaterial})` : ' (steps: same as flooring)'}`,
        metricUnit: 'rm', defaultQtyMetric: 7.5,
        defaultRatePerMetric: /stainless/i.test(stairRailing) ? 4250 : /glass/i.test(stairRailing) ? 5400 : 2850,
        formulaTrace: '2 flights + landing handrail run',
      })
      if (r11) totalRailingRm += r11.qtyMetric
    }

    // Site Elements per floor (if added via Manual Room Builder or DXF layer!)
    if (geom.compoundWallLenM > 0) {
      totalCompoundWallM += geom.compoundWallLenM
      const cwM3 = geom.compoundWallLenM * 0.23 * lv.compoundWallHeightM
      const rCw = pushItem({
        id: `${floor.key}:site_cw`, slNo: 'CW1', section: 'Site Works', floorLabel: 'Site', heading: 'Compound Wall',
        description: `Compound wall masonry (${Math.round(lv.compoundWallHeightM * 1000)} mm ht, 230 mm ${wallMat}) (${brickBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(cwM3), defaultRatePerMetric: 6100,
        formulaTrace: `${geom.compoundWallLenM.toFixed(2)}×0.23×${lv.compoundWallHeightM.toFixed(2)}`,
      })
      if (rCw) totalBrickM3 += rCw.qtyMetric
    }
    if (geom.poolAreaM2 > 0) {
      pushItem({
        id: `${floor.key}:site_pool`, slNo: 'SP1', section: 'Site Works', floorLabel: 'Site', heading: 'Swimming Pool',
        description: `Swimming pool RCC shell, waterproofing & mosaic tiling (${wpBrand})`,
        metricUnit: 'sqm', defaultQtyMetric: round2(geom.poolAreaM2), defaultRatePerMetric: 18500,
        formulaTrace: `Pool water area ${geom.poolAreaM2.toFixed(2)} m²`,
      })
    }
    if (geom.drivewayAreaM2 > 0) {
      pushItem({
        id: `${floor.key}:site_drv`, slNo: 'DW1', section: 'Site Works', floorLabel: 'Site', heading: 'Driveway',
        description: 'Driveway interlocking paver block laying over compacted sub-base',
        metricUnit: 'sqm', defaultQtyMetric: round2(geom.drivewayAreaM2), defaultRatePerMetric: 1180,
        formulaTrace: `Driveway area ${geom.drivewayAreaM2.toFixed(2)} m²`,
      })
    }
    if (geom.landscapeAreaM2 > 0) {
      pushItem({
        id: `${floor.key}:site_lnd`, slNo: 'LS1', section: 'Site Works', floorLabel: 'Site', heading: 'Landscape',
        description: `Landscape garden soil filling (depth ${lv.landscapeDepthM.toFixed(2)} m) & lawn preparation`,
        metricUnit: 'cum', defaultQtyMetric: round2(geom.landscapeAreaM2 * lv.landscapeDepthM), defaultRatePerMetric: 760,
        formulaTrace: `${geom.landscapeAreaM2.toFixed(2)} × ${lv.landscapeDepthM.toFixed(2)}`,
      })
    }
    if (geom.planterLenM > 0) {
      pushItem({
        id: `${floor.key}:site_plt`, slNo: 'PB1', section: 'Site Works', floorLabel: 'Site', heading: 'Planter Box',
        description: `Planter box masonry & waterproofing (${Math.round(lv.planterBoxHeightM * 1000)} mm ht)`,
        metricUnit: 'rm', defaultQtyMetric: round2(geom.planterLenM), defaultRatePerMetric: 2450,
        formulaTrace: `Perimeter ${geom.planterLenM.toFixed(2)} m`,
      })
    }
    if (geom.gateLenM > 0) {
      const gateAreaM2 = geom.gateLenM * lv.compoundWallHeightM
      pushItem({
        id: `${floor.key}:site_gate`, slNo: 'G1', section: 'Site Works', floorLabel: 'Site', heading: 'Main Gate',
        description: `MS Main Entry Gate (${geom.gateLenM.toFixed(2)} m wide × ${lv.compoundWallHeightM.toFixed(2)} m ht, fabricated steel w/ primer & enamel)`,
        metricUnit: 'sqm', defaultQtyMetric: round2(gateAreaM2), defaultRatePerMetric: 5200,
        formulaTrace: `${geom.gateLenM.toFixed(2)} × ${lv.compoundWallHeightM.toFixed(2)} m`,
        lM: geom.gateLenM, hM: lv.compoundWallHeightM,
      })
    }
  }

  // Terrace Works (TRUE open terrace area = below top occupied floor minus smaller headroom!)
  const topOccupiedFloor = occupiedFloors[occupiedFloors.length - 1] || null
  const terraceHeadroomFloor = activeFloors.find((f) => floorMetaMap?.[f.key]?.isTerrace) || null
  const topOccGeom = topOccupiedFloor
    ? summarizeFloorGeometry(floorAnalysesMap?.[topOccupiedFloor.key]?.combined, manualRoomsMap?.[topOccupiedFloor.key] || [], floorMetaMap?.[topOccupiedFloor.key], layerRoles, manualColumnsMap?.[topOccupiedFloor.key] || [], manualMembersMap?.[topOccupiedFloor.key] || [])
    : null
  const headroomGeom = terraceHeadroomFloor
    ? summarizeFloorGeometry(floorAnalysesMap?.[terraceHeadroomFloor.key]?.combined, manualRoomsMap?.[terraceHeadroomFloor.key] || [], floorMetaMap?.[terraceHeadroomFloor.key], layerRoles, manualColumnsMap?.[terraceHeadroomFloor.key] || [], manualMembersMap?.[terraceHeadroomFloor.key] || [])
    : null
  const openTerraceAreaM2 = Math.max(
    0,
    (topOccGeom?.builtUpAreaM2 || 0) - (headroomGeom?.builtUpAreaM2 || 0),
  )
  const terraceTotalAreaM2 = openTerraceAreaM2 > 0 ? openTerraceAreaM2 : (headroomGeom?.builtUpAreaM2 || topOccGeom?.builtUpAreaM2 || 0)
  const parapetPerimM = topOccGeom?.extWallLenM || headroomGeom?.extWallLenM || 0

  if (terraceTotalAreaM2 > 0) {
    const tSec = 'Terrace Works'
    if (resolvedTanks.includeTerraceParapet !== false && parapetPerimM > 0) {
      const parapetM3 = parapetPerimM * 0.23 * lv.parapetHeightM
      const rT0 = pushItem({
        id: 'terrace:T0', slNo: 'T0', section: tSec, floorLabel: 'Terrace', heading: 'Parapet & Coping',
        description: `Terrace parapet wall (${Math.round(lv.parapetHeightM * 1000)} mm ht, 230 mm ${wallMat}) + coping beam (${brickBrand})`,
        metricUnit: 'cum', defaultQtyMetric: round3(parapetM3), defaultRatePerMetric: 6350,
        formulaTrace: `${parapetPerimM.toFixed(2)}×0.23×${lv.parapetHeightM.toFixed(2)}`,
      })
      if (rT0) totalBrickM3 += rT0.qtyMetric
    }
    if (resolvedTanks.includeTerraceWaterproofing) {
      const rT1 = pushItem({
        id: 'terrace:T1', slNo: 'T1', section: tSec, floorLabel: 'Terrace', heading: 'Terrace Protection',
        description: `Terrace chemical waterproofing treatment (${wpBrand})`,
        metricUnit: 'sqm', defaultQtyMetric: round2(terraceTotalAreaM2), defaultRatePerMetric: 760,
        formulaTrace: `Open terrace area ${terraceTotalAreaM2.toFixed(2)} m²`,
      })
      if (rT1) totalWaterproofM2 += rT1.qtyMetric
    }
    if (resolvedTanks.includeCoolRoofTile) {
      const rT2 = pushItem({
        id: 'terrace:T2', slNo: 'T2', section: tSec, floorLabel: 'Terrace', heading: 'Terrace Protection',
        description: `Cool roof terrace tile flooring (300 × 300 mm) (${tileBrand})`,
        metricUnit: 'sqm', defaultQtyMetric: round2(terraceTotalAreaM2), defaultRatePerMetric: round2(pos(resolvedCosts.coolRoofTileSft, 55) * M2_TO_FT2 + 420),
        formulaTrace: `Open terrace area ${terraceTotalAreaM2.toFixed(2)} m²`,
      })
      if (rT2) totalFloorTileM2 += rT2.qtyMetric
    }
  }

  // Water Tanks (EXACT dimension <-> litre capacity consistency, excavation + PCC + formwork + waterproofing!)
  const resolveTank = (mode, autoL, dimsObj, defaultDepth) => {
    if (mode === 'manual' && dimsObj) {
      const l = pos(dimsObj.lM, 1.5)
      const w = pos(dimsObj.wM, 1.2)
      const h = pos(dimsObj.hM, defaultDepth)
      return { l, w, h, litres: Math.round(l * w * h * 1000) }
    }
    const d = dimsForLitres(autoL, defaultDepth)
    return { l: d.lM, w: d.wM, h: d.hM, litres: Math.round(autoL) }
  }

  if (resolvedTanks.includeUgSump) {
    const t = resolveTank(resolvedTanks.mode, resolvedTanks.ugSumpL, resolvedTanks.sumpDims, 1.8)
    const sumpCum = t.litres / 1000
    const wallRcc = 2 * (t.l + t.w) * t.h * 0.15 + t.l * t.w * 0.30
    const sumpExcM3 = (t.l + 0.9) * (t.w + 0.9) * (t.h + 0.45)
    const sumpPccM3 = (t.l + 0.5) * (t.w + 0.5) * 0.15
    const sumpFwM2 = 2 * (t.l + t.w) * t.h * 2
    const sumpWpM2 = t.l * t.w + 2 * (t.l + t.w) * t.h
    totalConcreteM3 += wallRcc
    totalSteelKg += wallRcc * structuralDesign.steelKgPerM3
    totalFormworkM2 += sumpFwM2
    totalWaterproofM2 += sumpWpM2
    pushItem({
      id: 'tanks:S1_exc', slNo: 'S1a', section: 'UG Sump', floorLabel: 'Substructure', heading: 'Earthwork',
      description: `UG Sump excavation with working space (${(t.l + 0.9).toFixed(2)}×${(t.w + 0.9).toFixed(2)}×${(t.h + 0.45).toFixed(2)} m)`,
      metricUnit: 'cum', defaultQtyMetric: round3(sumpExcM3), defaultRatePerMetric: 320,
      formulaTrace: `(L+0.9)×(W+0.9)×(H+0.45)`, lM: round2(t.l + 0.9), bM: round2(t.w + 0.9), hM: round2(t.h + 0.45),
    })
    const sPcc = pushItem({
      id: 'tanks:S1_pcc', slNo: 'S1b', section: 'UG Sump', floorLabel: 'Substructure', heading: 'PCC',
      description: `UG Sump P.C.C 1:4:8 levelling bed (150 mm thk, ${cementBrand})`,
      metricUnit: 'cum', defaultQtyMetric: round3(sumpPccM3), defaultRatePerMetric: 5400,
      formulaTrace: `(L+0.5)×(W+0.5)×0.15`, lM: round2(t.l + 0.5), bM: round2(t.w + 0.5), hM: 0.15,
    })
    if (sPcc) totalPccM3 += sPcc.qtyMetric
    pushItem({
      id: 'tanks:S1', slNo: 'S1', section: 'UG Sump', floorLabel: 'Substructure', heading: 'Water Tanks',
      description: `UG Sump RCC tank — ${t.litres.toLocaleString('en-IN')} L (${t.l}×${t.w}×${t.h} m inner; steel @ ${structuralDesign.steelKgPerM3} kg/m³; inner+floor waterproof plaster)`,
      metricUnit: 'cum', defaultQtyMetric: round3(sumpCum), defaultRatePerMetric: 14500,
      formulaTrace: `${t.l}×${t.w}×${t.h} = ${sumpCum.toFixed(2)} m³ (${t.litres} L)`, lM: t.l, bM: t.w, hM: t.h,
    })
  }
  if (resolvedTanks.includeSepticTank) {
    const t = resolveTank(resolvedTanks.mode, resolvedTanks.septicL, resolvedTanks.septicDims, 1.5)
    const sepCum = t.litres / 1000
    const sepRcc = 2 * (t.l + t.w) * t.h * 0.15 + t.l * t.w * 0.25
    const sepExcM3 = (t.l + 0.9) * (t.w + 0.9) * (t.h + 0.45)
    const sepPccM3 = (t.l + 0.5) * (t.w + 0.5) * 0.15
    const sepFwM2 = 2 * (t.l + t.w) * t.h * 2
    totalConcreteM3 += sepRcc
    totalSteelKg += sepRcc * structuralDesign.steelKgPerM3
    totalFormworkM2 += sepFwM2
    pushItem({
      id: 'tanks:ST1_exc', slNo: 'ST1a', section: 'Septic Tank', floorLabel: 'Substructure', heading: 'Earthwork',
      description: `Septic Tank excavation with working space (${(t.l + 0.9).toFixed(2)}×${(t.w + 0.9).toFixed(2)}×${(t.h + 0.45).toFixed(2)} m)`,
      metricUnit: 'cum', defaultQtyMetric: round3(sepExcM3), defaultRatePerMetric: 320,
      formulaTrace: `(L+0.9)×(W+0.9)×(H+0.45)`, lM: round2(t.l + 0.9), bM: round2(t.w + 0.9), hM: round2(t.h + 0.45),
    })
    const stPcc = pushItem({
      id: 'tanks:ST1_pcc', slNo: 'ST1b', section: 'Septic Tank', floorLabel: 'Substructure', heading: 'PCC',
      description: `Septic Tank P.C.C 1:4:8 levelling bed (150 mm thk, ${cementBrand})`,
      metricUnit: 'cum', defaultQtyMetric: round3(sepPccM3), defaultRatePerMetric: 5400,
      formulaTrace: `(L+0.5)×(W+0.5)×0.15`, lM: round2(t.l + 0.5), bM: round2(t.w + 0.5), hM: 0.15,
    })
    if (stPcc) totalPccM3 += stPcc.qtyMetric
    pushItem({
      id: 'tanks:ST1', slNo: 'ST1', section: 'Septic Tank', floorLabel: 'Substructure', heading: 'Water Tanks',
      description: `Septic Tank (IS 2470 Part 1) — ${t.litres.toLocaleString('en-IN')} L (${t.l}×${t.w}×${t.h} m inner; steel @ ${structuralDesign.steelKgPerM3} kg/m³)`,
      metricUnit: 'cum', defaultQtyMetric: round3(sepCum), defaultRatePerMetric: 12800,
      formulaTrace: `${t.l}×${t.w}×${t.h} = ${sepCum.toFixed(2)} m³ (${t.litres} L)`, lM: t.l, bM: t.w, hM: t.h,
    })
  }
  if (resolvedTanks.includeOverheadTank) {
    const t = resolveTank(resolvedTanks.mode, resolvedTanks.overheadL, resolvedTanks.ohtDims, 1.2)
    const isRccOht = resolvedTanks.ohtType === 'RCC Overhead Tank'
    const ohtRate = /plastic/i.test(resolvedTanks.ohtType) ? 13 : /steel/i.test(resolvedTanks.ohtType) ? 24 : 28
    if (isRccOht) {
      const ohtRcc = 2 * (t.l + t.w) * t.h * 0.12 + t.l * t.w * 0.24
      totalConcreteM3 += ohtRcc
      totalSteelKg += ohtRcc * structuralDesign.steelKgPerM3
      totalFormworkM2 += 2 * (t.l + t.w) * t.h * 2
    }
    // NOTE: NO PCC levelling bed placed on roof for Overhead Tank!
    pushItem({
      id: 'tanks:O1', slNo: 'O1', section: 'Overhead Tank', floorLabel: 'Terrace', heading: 'Water Tanks',
      description: `${resolvedTanks.ohtType} — ${t.litres.toLocaleString('en-IN')} L (${isRccOht ? `${cementBrand}, steel @ ${structuralDesign.steelKgPerM3} kg/m³` : ohtBrand})`,
      metricUnit: 'L', defaultQtyMetric: t.litres, defaultRatePerMetric: ohtRate,
      formulaTrace: `${t.l}×${t.w}×${t.h} × 1000`, lM: t.l, bM: t.w, hM: t.h,
    })
  }

  // Miscellaneous (MEP)
  if (totalBuiltUpM2 > 0) {
    pushItem({
      id: 'misc:M1', slNo: 'M1', section: 'Miscellaneous', floorLabel: 'All Floors', heading: 'MEP Services',
      description: `Complete electrification works, conduits, DBs & wiring (${elecBrand})`,
      metricUnit: 'sqm', defaultQtyMetric: round2(totalBuiltUpM2), defaultRatePerMetric: 1780,
      formulaTrace: `Occupied built-up ${totalBuiltUpM2.toFixed(2)} m²`,
    })
    pushItem({
      id: 'misc:M2', slNo: 'M2', section: 'Miscellaneous', floorLabel: 'All Floors', heading: 'MEP Services',
      description: `Complete plumbing & sanitary piping works (${plumbBrand})`,
      metricUnit: 'sqm', defaultQtyMetric: round2(totalBuiltUpM2), defaultRatePerMetric: 1520,
      formulaTrace: `Occupied built-up ${totalBuiltUpM2.toFixed(2)} m²`,
    })
  }

  const subTotal = round2(items.reduce((s, r) => s + r.amount, 0))
  const gstAmount = round2(subTotal * GST_RATE)
  const grandTotal = round2(subTotal + gstAmount)

  const abstract = [...sectionTotals.entries()].map(([section, amount]) => ({
    section,
    amount: round2(amount),
    sharePct: subTotal > 0 ? round2((amount / subTotal) * 100) : 0,
  }))

  // Complete 20-row Consolidated BOM (all units convert accurately — incl. rm <-> rft!)
  const cementBags = Math.ceil(totalConcreteM3 * 7.8 + totalPccM3 * 3.4 + totalBrickM3 * 1.45 + totalPlasterM2 * 0.14)
  const sandCum = round2(totalConcreteM3 * 0.45 + totalPccM3 * 0.48 + totalBrickM3 * 0.25 + totalPlasterM2 * 0.018)
  const agg20Cum = round2(totalConcreteM3 * 0.88)
  const agg40Cum = round2(totalPccM3 * 0.92)
  const unitsPerCum = /aac/i.test(wallMat) ? 42 : /concrete block/i.test(wallMat) ? 62 : 500
  const brickCount = Math.ceil(totalBrickM3 * unitsPerCum)
  const bindingWireKg = round2((totalSteelKg / 1000) * 10)
  const puttyKg = Math.ceil(totalPuttyM2 * 1.65)
  const intPaintL = Math.ceil(totalInteriorPaintM2 * 0.22)
  const extPaintL = Math.ceil(totalExteriorPaintM2 * 0.24)
  const wpChemL = Math.ceil(totalWaterproofM2 * 0.45)
  const elecWireRm = round2(totalBuiltUpM2 * 3.2) // Converts properly rm -> rft!

  const bom = [
    { category: 'Cement', material: 'OPC / PPC Cement (50 kg bags)', brand: cementBrand, qtyMetric: cementBags, metricUnit: 'Bags' },
    { category: 'Steel', material: `${structuralDesign.steelGrade} HYSD TMT Steel (Estimated)`, brand: steelBrand, qtyMetric: round2(totalSteelKg), metricUnit: 'kg' },
    ...(bindingWireKg > 0 ? [{ category: 'Steel', material: 'Annealed Binding Wire (10 kg/MT)', brand: 'IS 280', qtyMetric: bindingWireKg, metricUnit: 'kg' }] : []),
    { category: 'Masonry', material: `${wallMat} (${mortarMix})`, brand: brickBrand, qtyMetric: brickCount, metricUnit: 'nos' },
    { category: 'Aggregates', material: 'River Sand / M-Sand', brand: 'Approved Quarry', qtyMetric: sandCum, metricUnit: 'cum' },
    { category: 'Aggregates', material: 'Coarse Aggregate (20 mm — RCC)', brand: 'Approved Crusher', qtyMetric: agg20Cum, metricUnit: 'cum' },
    ...(agg40Cum > 0 ? [{ category: 'Aggregates', material: 'Coarse Aggregate (40 mm — PCC)', brand: 'Approved Crusher', qtyMetric: agg40Cum, metricUnit: 'cum' }] : []),
    ...(totalFormworkM2 > 0 ? [{ category: 'Shuttering', material: 'Formwork / Centering Area', brand: 'Plywood / Steel', qtyMetric: round2(totalFormworkM2), metricUnit: 'sqm' }] : []),
    ...(totalAntiTermiteM2 > 0 ? [{ category: 'Substructure', material: 'Anti-Termite Chemical (IS 6313)', brand: 'Approved Agency', qtyMetric: round2(totalAntiTermiteM2), metricUnit: 'sqm' }] : []),
    ...(puttyKg > 0 ? [{ category: 'Finishes', material: 'Wall & Ceiling Putty', brand: paintBrand, qtyMetric: puttyKg, metricUnit: 'kg' }] : []),
    ...(intPaintL > 0 ? [{ category: 'Finishes', material: 'Interior Paint (Emulsion / Enamel)', brand: paintBrand, qtyMetric: intPaintL, metricUnit: 'L' }] : []),
    ...(extPaintL > 0 ? [{ category: 'Finishes', material: `Exterior Paint (${exteriorPaint})`, brand: paintBrand, qtyMetric: extPaintL, metricUnit: 'L' }] : []),
    ...(totalFloorTileM2 > 0 ? [{ category: 'Flooring', material: 'Flooring & Cool Roof Tiles', brand: tileBrand, qtyMetric: round2(totalFloorTileM2), metricUnit: 'sqm' }] : []),
    ...(totalWallTileM2 > 0 ? [{ category: 'Tiling', material: 'Kitchen & Toilet Wall Tiles', brand: tileBrand, qtyMetric: round2(totalWallTileM2), metricUnit: 'sqm' }] : []),
    ...(totalGraniteM2 > 0 ? [{ category: 'Stone', material: 'Granite (Floor / Skirting / Jambs / Platform)', brand: graniteBrand, qtyMetric: round2(totalGraniteM2), metricUnit: 'sqm' }] : []),
    ...(wpChemL > 0 ? [{ category: 'Waterproofing', material: 'Waterproofing Chemical', brand: wpBrand, qtyMetric: wpChemL, metricUnit: 'L' }] : []),
    ...(totalDoorsNos > 0 ? [{ category: 'Joinery', material: `Doors (${doorFrame}, ${doorShutter} flush)`, brand: `${doorBrand} / ${hwBrand}`, qtyMetric: totalDoorsNos, metricUnit: 'nos' }] : []),
    ...(totalWindowsNos > 0 ? [{ category: 'Joinery', material: `Windows (${winType}, ${glassLabel})`, brand: `${winBrand} / ${glassBrand}`, qtyMetric: round2(totalWindowsM2), metricUnit: 'sqm' }] : []),
    ...(totalRailingRm > 0 ? [{ category: 'Metalwork', material: `Staircase Railing (${stairRailing})`, brand: 'SS 304 / Approved', qtyMetric: round2(totalRailingRm), metricUnit: 'rm' }] : []),
    ...(elecWireRm > 0 ? [{ category: 'MEP', material: 'Electrical Conduits & Wiring Run', brand: elecBrand, qtyMetric: elecWireRm, metricUnit: 'rm' }] : []),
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
    levels: lv,
    structuralDesign,
    structuralSchedules,
    beamFramingByFloor,
    specs: resolvedSpecs,
    brands: resolvedBrands,
    tanks: resolvedTanks,
    openings,
    tankSizing: sizing,
  }
}

function resolveTileHeightM(label, wallHeightM) {
  if (/ceiling/i.test(label)) return wallHeightM
  if (/lintel/i.test(label)) return Math.min(wallHeightM, 2.13)
  const m = String(label || '').match(/([\d.]+)\s*m/i)
  if (m) return Math.min(wallHeightM, Number(m[1]))
  return Math.min(wallHeightM, 2.13)
}

export function formatGuidanceFromWizard(report) {
  const s = report?.specs || {}
  const b = report?.brands || {}
  const t = report?.tanks || {}
  const sd = report?.structuralDesign || {}
  const specLines = [
    `Structure: ${sd.concreteGrade} / ${sd.steelGrade} · ${sd.foundationType} · ${sd.seismicZone || ''} · Steel ${sd.steelKgPerM3 || ''} kg/m³`,
    `Wall Masonry: ${resolveChoice(s.wallMaterial, s.wallMaterialOther)} in ${resolveChoice(s.mortarMix, s.mortarMixOther)}`,
    `Doors: ${resolveChoice(s.doorFrameMaterial, s.doorFrameMaterialOther)} frame (${resolveChoice(s.doorFrameSizeMm, s.doorFrameSizeOther)}), ${resolveChoice(s.doorShutterMm, s.doorShutterOther)} flush shutter, ${resolveChoice(s.doorFinish, s.doorFinishOther)}`,
    `Windows: ${resolveChoice(s.windowType, s.windowTypeOther)} with ${formatGlassSpec(resolveChoice(s.glassThicknessMm, s.glassThicknessOther), resolveChoice(s.glassType, s.glassTypeOther))}`,
    `Flooring Groups: ${(s.flooringGroups || []).map((g) => `${g.name}: ${resolveChoice(g.material, g.materialOther)}`).join('; ')} | Skirting: ${s.skirtingHeightMm || 100} mm`,
    `Kitchen Platform: ${resolveChoice(s.platformMaterial, s.platformMaterialOther)} (${resolveChoice(s.platformFinish, s.platformFinishOther)})`,
    `Painting: Interior Putty=${s.interiorPutty ? 'Yes (2 coats)' : 'No'} | Exterior: ${resolveChoice(s.exteriorFinish, s.exteriorFinishOther)} / ${resolveChoice(s.exteriorPaint, s.exteriorPaintOther)}`,
    `Staircase Railing: ${resolveChoice(s.staircaseRailing, s.staircaseRailingOther)} (${s.railingStyle || 'Vertical Balusters'}, ht ${s.railingHeightMm || 950} mm)`,
    `Water Tanks: UG Sump=${t.includeUgSump ? `${t.ugSumpL} L` : 'No'}, Septic=${t.includeSepticTank ? `${t.septicL} L` : 'No'}, OHT=${t.includeOverheadTank ? `${t.overheadL} L (${t.ohtType})` : 'No'}`,
  ]
  const brandLines = getActiveBrandCategories(t).map((cat) => `${cat.label}: ${resolveChoice(b[cat.key] ?? cat.default, b[`${cat.key}Other`])}`)
  return {
    materialSpecification: specLines.join('\n'),
    brandGuidance: brandLines.join('\n'),
  }
}

export function toPlanohubBoqItems(report, unitSystem = 'imperial_ftin') {
  return (report?.items || []).map((row) => {
    const conv = displayFromMetric(row.qtyMetric, row.ratePerMetric, row.metricUnit).convert(unitSystem)
    return {
      slNo: row.slNo,
      item: row.description,
      qty: conv.qty,
      uom: conv.unit,
      rate: conv.rate,
      source: 'architect_standard',
      stageName: row.floorLabel,
      heading1: row.section,
      heading2: row.heading,
      populatedFromDxf: true,
      formulaTrace: row.formulaTrace || '',
      isEstimatedRebar: Boolean(row.isEstimatedRebar),
      levels: report?.levels || null,
      structuralDesign: report?.structuralDesign || null,
    }
  })
}
