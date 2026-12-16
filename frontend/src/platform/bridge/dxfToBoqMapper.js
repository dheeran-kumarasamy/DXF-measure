export const M3_TO_FT3 = 35.3147
export const M2_TO_FT2 = 10.7639104167
export const MM_PER_INCH = 25.4
export const PARTITION_MAX_THICKNESS_MM = 190
export const PLAN_REQUIREMENTS_STORAGE_KEY = 'architect_plan_requirements_records'

function toPositiveNum(value) {
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? num : 0
}

function unwrapAnalysis(analysisResult) {
  if (!analysisResult || typeof analysisResult !== 'object') {
    return {}
  }
  const inner = analysisResult.geometry || analysisResult
  return {
    ...inner,
    file: analysisResult.file || inner.file || 'drawing.dxf',
  }
}

function isConcreteMaterial(material = '') {
  return /\b(rc|rcc|concrete)\b/i.test(String(material))
}

function allocateProportional(weights, totalToDistribute) {
  if (!weights.length || totalToDistribute <= 0) {
    return weights.map(() => 0)
  }
  const weightSum = weights.reduce((acc, w) => acc + Math.max(0, w), 0)
  if (weightSum <= 0) {
    return weights.map(() => 0)
  }
  return weights.map((w) => (Math.max(0, w) / weightSum) * totalToDistribute)
}

function computeWallGroupBreakdown(report) {
  const wallHeightMm = toPositiveNum(report.wall_height_mm) || 3000
  const rawWalls = Array.isArray(report.walls) ? report.walls : []
  const rawOpenings = Array.isArray(report.openings) ? report.openings : []
  const volume = report.volume || {}

  const groups = rawWalls
    .map((group) => {
      const runs = Array.isArray(group.runs) ? group.runs : []
      const thicknessMm =
        toPositiveNum(group.thickness_mm) ||
        toPositiveNum(volume.deduction_thickness_mm) ||
        230

      const grossLenMm =
        group.gross_length_mm != null
          ? toPositiveNum(group.gross_length_mm)
          : runs.length > 0
            ? runs.reduce(
                (s, r) => s + toPositiveNum(r.gross_length_mm ?? r.length_mm ?? r.total_length_mm),
                0,
              )
            : toPositiveNum(group.total_length_mm)

      const netLenMm =
        group.net_length_mm != null
          ? toPositiveNum(group.net_length_mm)
          : runs.length > 0
            ? runs.reduce(
                (s, r) => s + toPositiveNum(r.net_length_mm ?? r.gross_length_mm ?? r.length_mm),
                0,
              )
            : toPositiveNum(group.total_length_mm) || grossLenMm

      const grossVolM3 = (grossLenMm * thicknessMm * wallHeightMm) * 1e-9
      const runColDedVolM3 =
        (Math.max(0, grossLenMm - netLenMm) * thicknessMm * wallHeightMm) * 1e-9

      return {
        material: String(group.material || 'Masonry Wall'),
        thicknessMm,
        grossLenMm,
        netLenMm,
        grossVolM3,
        runColDedVolM3,
        openingDedM3: 0,
        colDedM3: 0,
        netVolM3: 0,
      }
    })
    .filter((g) => g.grossVolM3 > 0 || g.netLenMm > 0)

  if (groups.length === 0) {
    return []
  }

  // Distribute column deduction volume matching authoritative volume.column_deduction_m3 when provided.
  const backendColDed = volume.column_deduction_m3 != null ? toPositiveNum(volume.column_deduction_m3) : null
  const totalRunColDed = groups.reduce((s, g) => s + g.runColDedVolM3, 0)
  const colWeights =
    totalRunColDed > 0
      ? groups.map((g) => g.runColDedVolM3)
      : groups.map((g) => g.grossVolM3)
  const colTarget = backendColDed != null ? backendColDed : totalRunColDed
  const allocatedCols = allocateProportional(colWeights, colTarget)
  groups.forEach((g, idx) => {
    g.colDedM3 = allocatedCols[idx]
  })

  // Attribute each opening's deduction volume to host wall groups of matching thickness (fallback proportional).
  const fallbackOpeningThk = toPositiveNum(volume.deduction_thickness_mm) || groups[0].thicknessMm
  for (const op of rawOpenings) {
    if (op?.type !== 'door' && op?.type !== 'window') continue
    const wMm = toPositiveNum(op.width_mm ?? op.measured_width_mm ?? op.nominal_width_mm)
    const defaultH = op.type === 'door' ? 2100 : 1200
    const hMm = toPositiveNum(op.assumed_height_mm ?? op.height_mm) || defaultH
    const tMm = toPositiveNum(op.deduction_thickness_mm ?? op.wall_thickness_mm ?? fallbackOpeningThk)
    const dedM3 = (wMm * hMm * tMm) * 1e-9
    if (dedM3 <= 0) continue

    const matchingIndices = groups
      .map((g, idx) => (Math.abs(g.thicknessMm - tMm) <= 1.5 ? idx : -1))
      .filter((idx) => idx >= 0)

    const targetIndices = matchingIndices.length > 0 ? matchingIndices : groups.map((_, idx) => idx)
    const targetWeights = targetIndices.map((idx) => groups[idx].grossVolM3)
    const split = allocateProportional(targetWeights, dedM3)
    targetIndices.forEach((groupIdx, splitIdx) => {
      groups[groupIdx].openingDedM3 += split[splitIdx]
    })
  }

  // Compute net per group and reconcile proportionally to authoritative volume.net_m3 if available.
  groups.forEach((g) => {
    g.netVolM3 = Math.max(0, g.grossVolM3 - g.colDedM3 - g.openingDedM3)
  })

  if (volume.net_m3 != null && Number.isFinite(Number(volume.net_m3))) {
    const authNetM3 = Math.max(0, Number(volume.net_m3))
    const rawNetSum = groups.reduce((s, g) => s + g.netVolM3, 0)
    if (rawNetSum > 0 && Math.abs(rawNetSum - authNetM3) > 1e-6) {
      const scale = authNetM3 / rawNetSum
      groups.forEach((g) => {
        g.netVolM3 = g.netVolM3 * scale
      })
    }
  }

  return groups.map((g) => {
    const thicknessM = g.thicknessMm / 1000
    const areaSqm = thicknessM > 0 ? g.netVolM3 / thicknessM : 0
    return {
      ...g,
      thicknessInches: Number((g.thicknessMm / MM_PER_INCH).toFixed(1)),
      netVolFt3: g.netVolM3 * M3_TO_FT3,
      areaSqm,
      areaSft: areaSqm * M2_TO_FT2,
    }
  })
}

function summarizeOpenings(report) {
  const openings = Array.isArray(report.openings) ? report.openings : []
  let doorsCount = 0
  let windowsCount = 0
  let gatesCount = 0
  let ventsCount = 0
  let doorsAreaSqm = 0
  let windowsAreaSqm = 0

  for (const op of openings) {
    const type = String(op?.type || '').toLowerCase()
    const wMm = toPositiveNum(op?.width_mm ?? op?.measured_width_mm ?? op?.nominal_width_mm)
    const defaultH = type === 'door' ? 2100 : type === 'window' ? 1200 : 0
    const hMm = toPositiveNum(op?.assumed_height_mm ?? op?.height_mm) || defaultH
    const areaSqm = (wMm * hMm) * 1e-6

    if (type === 'door') {
      doorsCount += 1
      doorsAreaSqm += areaSqm
    } else if (type === 'window') {
      windowsCount += 1
      windowsAreaSqm += areaSqm
    } else if (type === 'gate') {
      gatesCount += 1
    } else if (type === 'vent') {
      ventsCount += 1
    }
  }

  return {
    doorsCount,
    windowsCount,
    gatesCount,
    ventsCount,
    doorsAreaSqm,
    doorsAreaSft: doorsAreaSqm * M2_TO_FT2,
    windowsAreaSqm,
    windowsAreaSft: windowsAreaSqm * M2_TO_FT2,
  }
}

function summarizeColumns(report) {
  const wallHeightMm = toPositiveNum(report.wall_height_mm) || 3000
  const columns = Array.isArray(report.columns) ? report.columns : []
  let totalCount = 0
  let totalVolumeM3 = 0

  for (const col of columns) {
    const count = toPositiveNum(col?.count) || 1
    const wMm = toPositiveNum(col?.width_mm)
    const hMm = toPositiveNum(col?.height_mm)
    totalCount += count
    totalVolumeM3 += (wMm * hMm * wallHeightMm * count) * 1e-9
  }

  return {
    totalCount,
    totalVolumeM3,
    totalVolumeFt3: totalVolumeM3 * M3_TO_FT3,
  }
}

/**
 * Deterministically converts a DXF-Measure `/analyze` report into `POST /projects/:projectId/items`
 * BOQ line items, supporting both `imperial_builder` (`cft`/`sft`/`nos` matching construction-abc
 * BasePricing & residential BOQ sheets) and `metric_sor` (`cum`/`sqm`/`nos` matching TN PWD SOR).
 */
export function mapDxfAnalysisToBoq(analysisResult, options = {}) {
  const report = unwrapAnalysis(analysisResult)
  const targetSystem = options.targetSystem === 'metric_sor' ? 'metric_sor' : 'imperial_builder'
  const stageName = String(options.stageName || 'Ground Floor').trim() || 'Ground Floor'
  const includeColumns = options.includeColumns !== false
  const includeOpenings = options.includeOpenings !== false

  const wallGroups = computeWallGroupBreakdown(report)
  const openingSummary = summarizeOpenings(report)
  const columnSummary = summarizeColumns(report)

  const previewRows = []

  for (const g of wallGroups) {
    if (g.netVolM3 <= 0) continue
    const concrete = isConcreteMaterial(g.material)
    const isPartition = !concrete && g.thicknessMm < PARTITION_MAX_THICKNESS_MM
    const thkLabel = `${Math.round(g.thicknessMm)} mm (${g.thicknessInches}")`

    if (targetSystem === 'metric_sor') {
      const qty = Number(g.netVolM3.toFixed(3))
      if (qty > 0) {
        previewRows.push({
          item: `${g.material} - ${thkLabel}`,
          qty,
          uom: 'cum',
          source: 'architect_standard',
          stageName,
          heading1: concrete ? 'Concrete & Steel (RCC)' : 'Masonry',
          heading2: isPartition ? 'Partition Wall' : 'Load Bearing / Core Wall',
          metricReference: `${g.netVolM3.toFixed(3)} m³ (${g.areaSqm.toFixed(2)} m²)`,
          imperialReference: `${g.netVolFt3.toFixed(1)} ft³ (${g.areaSft.toFixed(1)} ft²)`,
        })
      }
      continue
    }

    // imperial_builder: thin masonry partitions (<190mm, e.g. 4.5" / 6") are priced per Sft,
    // while >=190mm (9") masonry and concrete/RC walls are priced per Cft.
    if (isPartition) {
      const qty = Number(g.areaSft.toFixed(2))
      if (qty > 0) {
        previewRows.push({
          item: `${g.material} (${thkLabel} partition wall)`,
          qty,
          uom: 'sft',
          source: 'architect_standard',
          stageName,
          heading1: 'Masonry',
          heading2: '4.5 inch / Partition Wall',
          metricReference: `${g.areaSqm.toFixed(2)} m² (${g.netVolM3.toFixed(3)} m³)`,
          imperialReference: `${g.areaSft.toFixed(1)} ft² (${g.netVolFt3.toFixed(1)} ft³)`,
        })
      }
    } else {
      const qty = Number(g.netVolFt3.toFixed(2))
      if (qty > 0) {
        previewRows.push({
          item: `${g.material} (${thkLabel})`,
          qty,
          uom: 'cft',
          source: 'architect_standard',
          stageName,
          heading1: concrete ? 'Concrete & Steel (RCC)' : 'Masonry',
          heading2: concrete ? 'RCC Wall' : '9 inch / Structural Masonry',
          metricReference: `${g.netVolM3.toFixed(3)} m³`,
          imperialReference: `${g.netVolFt3.toFixed(1)} ft³`,
        })
      }
    }
  }

  if (includeColumns && columnSummary.totalVolumeM3 > 0) {
    const qty =
      targetSystem === 'metric_sor'
        ? Number(columnSummary.totalVolumeM3.toFixed(3))
        : Number(columnSummary.totalVolumeFt3.toFixed(2))
    const uom = targetSystem === 'metric_sor' ? 'cum' : 'cft'
    if (qty > 0) {
      previewRows.push({
        item: `RCC Columns (${columnSummary.totalCount} nos)`,
        qty,
        uom,
        source: 'architect_standard',
        stageName,
        heading1: 'Concrete & Steel (RCC)',
        heading2: 'Columns',
        metricReference: `${columnSummary.totalVolumeM3.toFixed(3)} m³`,
        imperialReference: `${columnSummary.totalVolumeFt3.toFixed(1)} ft³`,
      })
    }
  }

  if (includeOpenings) {
    if (openingSummary.doorsCount > 0) {
      previewRows.push({
        item: 'Doors (Supply & Fixing - from DXF Schedule/Openings)',
        qty: openingSummary.doorsCount,
        uom: 'nos',
        source: 'architect_standard',
        stageName,
        heading1: 'Masonry & Openings',
        heading2: 'Joinery - Doors',
        metricReference: `${openingSummary.doorsCount} nos (${openingSummary.doorsAreaSqm.toFixed(2)} m²)`,
        imperialReference: `${openingSummary.doorsCount} nos (${openingSummary.doorsAreaSft.toFixed(1)} ft²)`,
      })
    }

    if (openingSummary.windowsCount > 0) {
      const qty =
        targetSystem === 'metric_sor'
          ? Number(openingSummary.windowsAreaSqm.toFixed(2))
          : Number(openingSummary.windowsAreaSft.toFixed(2))
      const uom = targetSystem === 'metric_sor' ? 'sqm' : 'sft'
      if (qty > 0) {
        previewRows.push({
          item: `Windows (${openingSummary.windowsCount} nos - UPVC/Aluminium Joinery)`,
          qty,
          uom,
          source: 'architect_standard',
          stageName,
          heading1: 'Masonry & Openings',
          heading2: 'Joinery - Windows',
          metricReference: `${openingSummary.windowsAreaSqm.toFixed(2)} m² (${openingSummary.windowsCount} nos)`,
          imperialReference: `${openingSummary.windowsAreaSft.toFixed(1)} ft² (${openingSummary.windowsCount} nos)`,
        })
      }
    }
  }

  const items = previewRows.map(({ item, qty, uom, source, stageName: stage, heading1, heading2 }) => ({
    item,
    qty,
    uom,
    source,
    stageName: stage,
    heading1,
    heading2,
  }))

  return {
    file: report.file,
    targetSystem,
    stageName,
    wallGroups,
    openingSummary,
    columnSummary,
    volume: report.volume || {},
    previewRows,
    items,
  }
}

/**
 * Builds a structured PlanRequirementsModule record populated deterministically
 * from a DXF-Measure `/analyze` response.
 */
export function mapDxfAnalysisToPlanRequirements(analysisResult, projectName = '') {
  const report = unwrapAnalysis(analysisResult)
  const mapped = mapDxfAnalysisToBoq(report, { targetSystem: 'imperial_builder' })
  const baseName = String(report.file || 'DXF Plan').replace(/\.dxf$/i, '')
  const resolvedName = String(projectName || '').trim() || baseName

  const wallSummaryLines = mapped.wallGroups.map(
    (g) =>
      `${g.material} (${Math.round(g.thicknessMm)} mm): ${g.netVolM3.toFixed(3)} m³ / ${g.netVolFt3.toFixed(1)} ft³ (${g.areaSft.toFixed(1)} ft²)`,
  )

  const netM3 = Number(report.volume?.net_m3 ?? 0)
  const netFt3 = Number(report.volume?.net_ft3 ?? netM3 * M3_TO_FT3)

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    projectName: resolvedName,
    windowsCount: mapped.openingSummary.windowsCount,
    doorsCount: mapped.openingSummary.doorsCount,
    floorCount: 1,
    planFileName: String(report.file || 'drawing.dxf'),
    createdAt: new Date().toISOString(),
    additionalDetails: {
      excavationVolume: '',
      backfillingVolume: '',
      antiTermiteTreatment: '',
      solingPcc: '',
      concreteVolume:
        mapped.columnSummary.totalVolumeM3 > 0
          ? `RC Columns (${mapped.columnSummary.totalCount} nos): ${mapped.columnSummary.totalVolumeM3.toFixed(3)} m³ (${mapped.columnSummary.totalVolumeFt3.toFixed(1)} ft³)`
          : '',
      reinforcementWeight: '',
      formworkArea: '',
      wallAreaVolume:
        wallSummaryLines.length > 0
          ? `Net Total: ${netM3.toFixed(3)} m³ (${netFt3.toFixed(1)} ft³)\n${wallSummaryLines.join('\n')}`
          : '',
      doorCountDetails:
        mapped.openingSummary.doorsCount > 0
          ? `${mapped.openingSummary.doorsCount} nos (${mapped.openingSummary.doorsAreaSqm.toFixed(2)} m² / ${mapped.openingSummary.doorsAreaSft.toFixed(1)} ft²)`
          : '',
      windowCountDetails:
        mapped.openingSummary.windowsCount > 0
          ? `${mapped.openingSummary.windowsCount} nos (${mapped.openingSummary.windowsAreaSqm.toFixed(2)} m² / ${mapped.openingSummary.windowsAreaSft.toFixed(1)} ft²)`
          : '',
      lintelsSills: '',
      plasteringArea: '',
      flooringArea: '',
      skirtingLength: '',
      paintingArea: '',
      ceilingArea: '',
      plumbingPoints: '',
      pipeLengths: '',
      electricalPoints: '',
      wiringConduitLength: '',
      switchgear: '',
      waterproofingArea: '',
      railingLength: '',
      sitePreliminaries: '',
    },
  }
}

export function savePlanRequirementsRecord(record) {
  let existing = []
  try {
    const raw = localStorage.getItem(PLAN_REQUIREMENTS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    if (Array.isArray(parsed)) existing = parsed
  } catch {
    existing = []
  }

  const updated = [record, ...existing]
  try {
    localStorage.setItem(PLAN_REQUIREMENTS_STORAGE_KEY, JSON.stringify(updated))
  } catch {
    // ignore storage quota errors
  }
  return updated
}
