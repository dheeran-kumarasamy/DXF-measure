import { mapDxfAnalysisToBoq, M3_TO_FT3 } from './dxfToBoqMapper.js'
import { BASIC_MATERIAL_RATES, buildAbstractEstimateBoqItems } from './abstractEstimateTemplate.js'

const FLOOR_NAMES = [
  'Ground Floor',
  'First Floor',
  'Second Floor',
  'Third Floor',
  'Fourth Floor',
  'Fifth Floor',
  'Sixth Floor',
  'Seventh Floor',
  'Eighth Floor',
  'Ninth Floor',
  'Tenth Floor',
]

function ordinalWord(n) {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  switch (n % 10) {
    case 1: return `${n}st`
    case 2: return `${n}nd`
    case 3: return `${n}rd`
    default: return `${n}th`
  }
}

function aboveGroundLabel(index) {
  return FLOOR_NAMES[index] || `${ordinalWord(index)} Floor`
}

function sectionCodeForIndex(idx) {
  // Ground Floor = C, First = D, Second = E, Third = F, Fourth = G, etc.
  // Skip 'G' only when building multi-floor Abstract Estimate Miscellaneous ('M').
  const code = 67 + idx // 'C' = 67
  if (code <= 90) return String.fromCharCode(code)
  return `F${idx + 1}`
}

/**
 * Generates the ordered list of floor upload slots from a project's
 * `floors_below_ground` and `floors_above_ground` counts.
 */
export function getProjectFloorList(project) {
  const rawBelow = Number(project?.floors_below_ground ?? project?.floorsBelowGround ?? 0)
  const rawAbove = Number(project?.floors_above_ground ?? project?.floorsAboveGround ?? 1)
  const belowCount = Number.isInteger(rawBelow) && rawBelow > 0 ? Math.min(rawBelow, 5) : 0
  const aboveCount = Number.isInteger(rawAbove) && rawAbove >= 1 ? Math.min(rawAbove, 30) : 1

  const floors = []

  for (let b = belowCount; b >= 1; b -= 1) {
    const label = belowCount === 1 ? 'Basement' : `Basement ${b}`
    floors.push({
      key: `basement_${b}`,
      label,
      sectionCode: belowCount === 1 ? 'B' : `B${b}`,
      isBasement: true,
      isTopFloor: false,
      order: -b,
    })
  }

  for (let a = 0; a < aboveCount; a += 1) {
    const label = aboveGroundLabel(a)
    floors.push({
      key: `floor_${a}`,
      label,
      sectionCode: sectionCodeForIndex(a),
      isBasement: false,
      isTopFloor: a === aboveCount - 1,
      order: a,
    })
  }

  return floors
}

function unwrap(result) {
  if (!result || typeof result !== 'object') return {}
  const inner = result.geometry || result
  return {
    ...inner,
    file: result.file || inner.file || 'drawing.dxf',
  }
}

function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function mergeWallGroups(reports) {
  const map = new Map()
  for (const rep of reports) {
    const groups = Array.isArray(rep.walls) ? rep.walls : []
    const repFile = rep.file || 'drawing.dxf'
    for (const g of groups) {
      const material = String(g.material || 'Masonry Wall')
      const thk = Number(g.thickness_mm || 0)
      const key = `${material.toLowerCase()}__${Math.round(thk * 10)}`
      const runs = (Array.isArray(g.runs) ? g.runs : []).map((r, idx) => ({
        ...r,
        source_file: r.source_file || repFile,
        run_id: r.run_id ?? idx,
      }))
      const grossLen = num(g.gross_length_mm ?? g.total_length_mm ?? runs.reduce((s, r) => s + num(r.gross_length_mm ?? r.length_mm), 0))
      const netLen = num(g.net_length_mm ?? g.total_length_mm ?? runs.reduce((s, r) => s + num(r.net_length_mm ?? r.gross_length_mm ?? r.length_mm), 0))
      const colDed = num(g.column_deduction_mm ?? runs.reduce((s, r) => s + num(r.column_deduction_mm), 0))

      if (!map.has(key)) {
        map.set(key, {
          ...g,
          material,
          thickness_mm: thk,
          runs: [...runs],
          run_count: runs.length || num(g.run_count),
          segment_count: num(g.segment_count || runs.length),
          gross_length_mm: grossLen,
          net_length_mm: netLen,
          column_deduction_mm: colDed,
          total_length_mm: netLen,
          total_length_m: netLen / 1000,
        })
      } else {
        const cur = map.get(key)
        const nextGross = cur.gross_length_mm + grossLen
        const nextNet = cur.net_length_mm + netLen
        const nextCol = cur.column_deduction_mm + colDed
        cur.runs = [...cur.runs, ...runs]
        cur.run_count = cur.runs.length || cur.run_count + num(g.run_count)
        cur.segment_count = cur.segment_count + num(g.segment_count || runs.length)
        cur.gross_length_mm = Number(nextGross.toFixed(1))
        cur.net_length_mm = Number(nextNet.toFixed(1))
        cur.column_deduction_mm = Number(nextCol.toFixed(1))
        cur.total_length_mm = cur.net_length_mm
        cur.total_length_m = Number((nextNet / 1000).toFixed(3))
      }
    }
  }
  return Array.from(map.values())
}

function mergeColumns(reports) {
  const map = new Map()
  for (const rep of reports) {
    const cols = Array.isArray(rep.columns) ? rep.columns : []
    for (const c of cols) {
      const type = String(c.type || 'RC Column')
      const w = num(c.width_mm)
      const h = num(c.height_mm)
      const key = `${type.toLowerCase()}__${Math.round(w)}__${Math.round(h)}`
      const cnt = num(c.count || 1)
      if (!map.has(key)) {
        map.set(key, { ...c, type, width_mm: w, height_mm: h, count: cnt })
      } else {
        const cur = map.get(key)
        cur.count += cnt
        if (Array.isArray(cur.positions) && Array.isArray(c.positions)) {
          cur.positions = [...cur.positions, ...c.positions]
        }
      }
    }
  }
  return Array.from(map.values())
}

function mergeOpenings(reports) {
  const out = []
  for (const rep of reports) {
    const ops = Array.isArray(rep.openings) ? rep.openings : []
    const repFile = rep.file || 'drawing.dxf'
    for (const op of ops) {
      out.push({
        ...op,
        source_file: op.source_file || repFile,
      })
    }
  }
  return out
}

function mergeLegend(reports) {
  const seen = new Set()
  const out = []
  for (const rep of reports) {
    for (const item of Array.isArray(rep.legend) ? rep.legend : []) {
      const k = `${String(item?.label || item?.material || '').toLowerCase()}__${item?.pattern || ''}`
      if (!seen.has(k)) {
        seen.add(k)
        out.push(item)
      }
    }
  }
  return out
}

function mergeVolumes(reports) {
  const acc = {
    gross_m3: 0,
    gross_ft3: 0,
    deduction_m3: 0,
    deduction_ft3: 0,
    column_deduction_m3: 0,
    column_deduction_ft3: 0,
    net_m3: 0,
    net_ft3: 0,
    opening_count: 0,
    wall_height_mm: 0,
    deduction_thickness_source: 'combined',
    deduction_thickness_mm: null,
  }
  let weightedHeightSum = 0
  let weightTotal = 0

  for (const rep of reports) {
    const v = rep.volume || {}
    const gm3 = num(v.gross_m3)
    const nm3 = num(v.net_m3)
    const dm3 = num(v.deduction_m3)
    const cm3 = num(v.column_deduction_m3)
    acc.gross_m3 += gm3
    acc.gross_ft3 += v.gross_ft3 != null ? num(v.gross_ft3) : gm3 * M3_TO_FT3
    acc.deduction_m3 += dm3
    acc.deduction_ft3 += v.deduction_ft3 != null ? num(v.deduction_ft3) : dm3 * M3_TO_FT3
    acc.column_deduction_m3 += cm3
    acc.column_deduction_ft3 += v.column_deduction_ft3 != null ? num(v.column_deduction_ft3) : cm3 * M3_TO_FT3
    acc.net_m3 += nm3
    acc.net_ft3 += v.net_ft3 != null ? num(v.net_ft3) : nm3 * M3_TO_FT3
    acc.opening_count += num(v.opening_count)

    const wh = num(v.wall_height_mm || rep.wall_height_mm)
    const wt = Math.max(gm3, 0.001)
    if (wh > 0) {
      weightedHeightSum += wh * wt
      weightTotal += wt
    }
    if (acc.deduction_thickness_mm == null && v.deduction_thickness_mm != null) {
      acc.deduction_thickness_mm = num(v.deduction_thickness_mm)
    }
  }

  acc.gross_m3 = Number(acc.gross_m3.toFixed(3))
  acc.gross_ft3 = Number(acc.gross_ft3.toFixed(1))
  acc.deduction_m3 = Number(acc.deduction_m3.toFixed(3))
  acc.deduction_ft3 = Number(acc.deduction_ft3.toFixed(1))
  acc.column_deduction_m3 = Number(acc.column_deduction_m3.toFixed(3))
  acc.column_deduction_ft3 = Number(acc.column_deduction_ft3.toFixed(1))
  acc.net_m3 = Number(acc.net_m3.toFixed(3))
  acc.net_ft3 = Number(acc.net_ft3.toFixed(1))
  acc.wall_height_mm = weightTotal > 0 ? Math.round(weightedHeightSum / weightTotal) : 3000
  return acc
}

export function combineAnalyses(analyses = []) {
  const reports = analyses.filter(Boolean).map(unwrap)
  if (reports.length === 0) return null
  if (reports.length === 1) return analyses[0]

  const files = reports.map((r) => r.file || 'drawing.dxf')
  const volume = mergeVolumes(reports)
  const unitSet = new Set(reports.map((r) => r.source_units || 'unknown'))
  const sourceUnits = unitSet.size === 1 ? [...unitSet][0] : `mixed (${[...unitSet].join(', ')})`
  const warnings = reports.flatMap((r) =>
    (Array.isArray(r.reconciliation_warnings) ? r.reconciliation_warnings : []).map(
      (w) => `[${r.file || 'DXF'}] ${w}`,
    ),
  )

  return {
    ...reports[reports.length - 1],
    file: files.join(' + '),
    source_units: sourceUnits,
    wall_height_mm: volume.wall_height_mm,
    walls: mergeWallGroups(reports),
    columns: mergeColumns(reports),
    openings: mergeOpenings(reports),
    legend: mergeLegend(reports),
    volume,
    reconciliation_warnings: warnings,
    combined_files: files,
    combined_count: reports.length,
    // Keep the latest plan SVG for preview without overlapping mismatched world coordinates.
    plan: reports[reports.length - 1].plan,
  }
}

/**
 * Adds or replaces a floor's DXF takeoff entry.
 * - `mode === 'replace'` (or no existing entry): keeps only the new DXF.
 * - `mode === 'add'`: appends the new DXF and merges measurements deterministically.
 */
export function mergeFloorAnalyses(existingEntry, newAnalysis, mode = 'replace') {
  const fileName = newAnalysis?.file || newAnalysis?.geometry?.file || 'drawing.dxf'
  const now = new Date().toISOString()

  if (mode === 'add' && existingEntry?.analyses?.length) {
    const nextAnalyses = [...existingEntry.analyses, newAnalysis]
    const nextFiles = [...(existingEntry.files || []), fileName]
    return {
      files: nextFiles,
      analyses: nextAnalyses,
      combined: combineAnalyses(nextAnalyses),
      mode: 'add',
      updatedAt: now,
    }
  }

  return {
    files: [fileName],
    analyses: [newAnalysis],
    combined: newAnalysis,
    mode: 'replace',
    updatedAt: now,
  }
}

/**
 * Builds a single BOQ payload spanning all uploaded floors in project order.
 * Reflects every floor's add/replace state automatically.
 */
export function buildMultiFloorBoq(floorTakeoffs = {}, floorList = [], options = {}) {
  const targetSystem = options.targetSystem || 'abstract_estimate'
  const includeColumns = options.includeColumns !== false
  const includeOpenings = options.includeOpenings !== false

  const activeFloors = floorList.filter((f) => Boolean(floorTakeoffs?.[f.key]?.combined))
  if (activeFloors.length === 0) {
    return {
      file: '',
      targetSystem,
      floorsIncluded: [],
      populatedCount: 0,
      blankCount: 0,
      previewRows: [],
      items: [],
      basicMaterialRates: targetSystem === 'abstract_estimate' ? BASIC_MATERIAL_RATES : [],
    }
  }

  const allPreviewRows = []
  const allItems = []

  if (targetSystem === 'abstract_estimate') {
    for (const floor of activeFloors) {
      const entry = floorTakeoffs[floor.key]
      const res = buildAbstractEstimateBoqItems(entry.combined, {
        stageName: floor.isBasement ? 'Basement' : floor.label,
        displayFloorLabel: floor.label,
        sectionCode: floor.sectionCode,
        isTopFloor: floor.isTopFloor,
        includeColumns,
        includeOpenings,
        includeMiscellaneous: false,
      })
      allPreviewRows.push(...res.previewRows)
      allItems.push(...res.items)
    }
    // Append Miscellaneous (UG Sump, Septic Tank, OHT, Elevator) once at the end.
    const miscRes = buildAbstractEstimateBoqItems(activeFloors[0] ? floorTakeoffs[activeFloors[0].key].combined : {}, {
      stageName: 'Ground Floor',
      includeMiscellaneous: true,
    })
    const miscPreview = miscRes.previewRows.filter((r) => r.heading1 === 'Miscellaneous')
    const miscItems = miscRes.items.filter((r) => r.heading1 === 'Miscellaneous')
    allPreviewRows.push(...miscPreview)
    allItems.push(...miscItems)

    const populatedCount = allPreviewRows.filter((r) => r.populatedFromDxf).length
    const blankCount = allPreviewRows.length - populatedCount
    return {
      file: activeFloors.map((f) => `${f.label}: ${(floorTakeoffs[f.key].files || []).join(' + ')}`).join(' | '),
      targetSystem: 'abstract_estimate',
      floorsIncluded: activeFloors.map((f) => ({
        key: f.key,
        label: f.label,
        fileCount: floorTakeoffs[f.key].files?.length || 1,
        files: floorTakeoffs[f.key].files || [],
      })),
      populatedCount,
      blankCount,
      previewRows: allPreviewRows,
      items: allItems,
      basicMaterialRates: BASIC_MATERIAL_RATES,
    }
  }

  for (const floor of activeFloors) {
    const entry = floorTakeoffs[floor.key]
    const res = mapDxfAnalysisToBoq(entry.combined, {
      targetSystem,
      stageName: floor.label,
      includeColumns,
      includeOpenings,
    })
    allPreviewRows.push(...res.previewRows)
    allItems.push(...res.items)
  }

  return {
    file: activeFloors.map((f) => `${f.label}: ${(floorTakeoffs[f.key].files || []).join(' + ')}`).join(' | '),
    targetSystem,
    floorsIncluded: activeFloors.map((f) => ({
      key: f.key,
      label: f.label,
      fileCount: floorTakeoffs[f.key].files?.length || 1,
      files: floorTakeoffs[f.key].files || [],
    })),
    populatedCount: allItems.length,
    blankCount: 0,
    previewRows: allPreviewRows,
    items: allItems,
    basicMaterialRates: [],
  }
}

const STORAGE_PREFIX = 'planohub_floor_takeoffs_v1:'

function stripPlanSvg(analysis) {
  if (!analysis || typeof analysis !== 'object') return analysis
  if (analysis.geometry && typeof analysis.geometry === 'object') {
    const { plan: _p, ...restGeo } = analysis.geometry
    const { plan: _p2, ...rest } = analysis
    return { ...rest, geometry: restGeo }
  }
  const { plan: _p, ...rest } = analysis
  return rest
}

export function loadStoredFloorTakeoffs(projectId) {
  if (!projectId) return {}
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${projectId}`)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    // Rebuild combined object defensively if needed
    const out = {}
    for (const [k, entry] of Object.entries(parsed)) {
      if (!entry || !Array.isArray(entry.analyses) || entry.analyses.length === 0) continue
      out[k] = {
        ...entry,
        combined: entry.combined || combineAnalyses(entry.analyses),
      }
    }
    return out
  } catch {
    return {}
  }
}

export function saveStoredFloorTakeoffs(projectId, floorTakeoffs) {
  if (!projectId) return
  const key = `${STORAGE_PREFIX}${projectId}`
  try {
    localStorage.setItem(key, JSON.stringify(floorTakeoffs))
  } catch {
    // Fallback without heavy plan SVG payloads if localStorage quota is tight
    try {
      const compact = {}
      for (const [fk, entry] of Object.entries(floorTakeoffs || {})) {
        if (!entry?.analyses?.length) continue
        const strippedAnalyses = entry.analyses.map(stripPlanSvg)
        compact[fk] = {
          ...entry,
          analyses: strippedAnalyses,
          combined: stripPlanSvg(entry.combined),
        }
      }
      localStorage.setItem(key, JSON.stringify(compact))
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
}
