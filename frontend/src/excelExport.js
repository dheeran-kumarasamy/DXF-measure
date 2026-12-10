import * as XLSX from 'xlsx'

function toNumber(value, fallback = 0) {
  const num = Number(value)
  return Number.isFinite(num) ? num : fallback
}

function buildWallRows(walls = [], wallHeightMm = 0) {
  const rows = []
  let runNo = 1
  for (const group of walls) {
    for (const run of group.runs || []) {
      const grossLen = toNumber(run.gross_length_mm ?? run.length_mm ?? run.total_length_mm)
      const netLen = toNumber(run.net_length_mm ?? grossLen)
      const dedLen = toNumber(run.column_deduction_mm)
      const thickness = toNumber(run.thickness_mm ?? group.thickness_mm)
      const grossVolM3 = (grossLen * thickness * wallHeightMm) / 1e9
      const netVolM3 = (netLen * thickness * wallHeightMm) / 1e9

      rows.push({
        'Run #': runNo,
        'Run ID': `R${runNo}`,
        Material: group.material,
        Kind: run.kind || '',
        'Thickness (mm)': thickness,
        'Gross Length (mm)': grossLen,
        'Column Deduction (mm)': dedLen,
        'Net Length (mm)': netLen,
        'Wall Height (mm)': wallHeightMm,
        'Gross Run Volume (m3)': Number(grossVolM3.toFixed(6)),
        'Net Run Volume (m3)': Number(netVolM3.toFixed(6)),
        Calculation: dedLen > 0
          ? `${grossLen} - ${dedLen} = ${netLen} mm`
          : `${grossLen} = ${netLen} mm`,
        Source: run.classification_source || group.classification_source || '',
        'Line IDs': (run.line_ids || []).join(', '),
      })
      runNo += 1
    }
  }
  return rows
}

function buildOpeningRows(openings = [], fallbackDeductionThicknessMm = 0) {
  return openings.map((opening, index) => {
    const width = toNumber(opening.width_mm ?? opening.measured_width_mm ?? opening.nominal_width_mm)
    const height = toNumber(opening.assumed_height_mm ?? opening.height_mm)
    const isDeducted = opening.type === 'door' || opening.type === 'window'
    const thickness = isDeducted
      ? toNumber(opening.deduction_thickness_mm ?? fallbackDeductionThicknessMm)
      : 0
    const deductionM3 = isDeducted ? (width * height * thickness) / 1e9 : 0
    return {
      'Opening #': index + 1,
      Type: opening.type || '',
      Name: opening.name || '',
      'Width Used (mm)': width,
      'Height Used (mm)': height,
      'Deduction Thickness (mm)': thickness,
      'Deduction Volume (m3)': Number(deductionM3.toFixed(6)),
      'Nominal Width (mm)': opening.nominal_width_mm ?? '',
      'Measured Width (mm)': opening.measured_width_mm ?? '',
      'Sill Level (mm)': opening.sill_level_mm ?? '',
      'Lintel Level (mm)': opening.lintel_level_mm ?? '',
      Confidence: opening.confidence || '',
      Source: opening.source || '',
      'Thickness Source': opening.deduction_thickness_source || '',
      'Entity ID': opening.source_entity_id || '',
      Calculation: isDeducted
        ? `${width} × ${height} × ${thickness} / 1e9`
        : '0 (not deducted)',
    }
  })
}

function buildColumnRows(columns = []) {
  const rows = []
  columns.forEach((column, index) => {
    const width = toNumber(column.width_mm)
    const height = toNumber(column.height_mm)
    const count = toNumber(column.count, 1)
    rows.push({
      'Column Group #': index + 1,
      Type: column.type || '',
      Block: column.block_name || '',
      Pattern: column.pattern || '',
      'Angle (deg)': column.angle_deg ?? '',
      'Width (mm)': width,
      'Height (mm)': height,
      Count: count,
      'Group Area (mm2)': Number((width * height * count).toFixed(1)),
      Embedded: column.embedded === true ? 'Yes' : 'No',
      Calculation: `${width} × ${height} × ${count}`,
    })

    for (const instance of column.instances || []) {
      rows.push({
        'Column Group #': index + 1,
        Type: `${column.type || ''} (instance)`,
        Block: column.block_name || '',
        Pattern: '',
        'Angle (deg)': instance.rot_deg ?? '',
        'Width (mm)': width,
        'Height (mm)': height,
        Count: 1,
        'Group Area (mm2)': Number((width * height).toFixed(1)),
        Embedded: instance.embedded === true ? 'Yes' : (instance.embedded === false ? 'No' : ''),
        Calculation: `x=${instance.x_mm ?? ''}, y=${instance.y_mm ?? ''}`,
      })
    }
  })
  return rows
}

function buildVolumeDetailSheet(payload) {
  const r = payload.geometry || payload
  const wallHeight = toNumber(r.wall_height_mm)
  const volume = r.volume || {}
  const walls = buildWallRows(r.walls || [], wallHeight)

  const totalGrossLen = walls.reduce((sum, row) => sum + toNumber(row['Gross Length (mm)']), 0)
  const totalNetLen = walls.reduce((sum, row) => sum + toNumber(row['Net Length (mm)']), 0)
  const totalWallGrossVol = walls.reduce((sum, row) => sum + toNumber(row['Gross Run Volume (m3)']), 0)
  const totalWallNetVolBeforeOpenings = walls.reduce((sum, row) => sum + toNumber(row['Net Run Volume (m3)']), 0)

  return [
    { Metric: 'Wall Height (mm)', Value: wallHeight, Formula: 'Input' },
    { Metric: 'Total Gross Wall Length (mm)', Value: Number(totalGrossLen.toFixed(1)), Formula: 'Σ gross_length_mm' },
    { Metric: 'Total Net Wall Length (mm)', Value: Number(totalNetLen.toFixed(1)), Formula: 'Σ net_length_mm' },
    { Metric: 'Gross Wall Volume (m3)', Value: Number(totalWallGrossVol.toFixed(6)), Formula: 'Σ (gross_len × thk × height / 1e9)' },
    { Metric: 'Wall Volume After Column Cuts (m3)', Value: Number(totalWallNetVolBeforeOpenings.toFixed(6)), Formula: 'Σ (net_len × thk × height / 1e9)' },
    { Metric: 'Opening Deduction (m3)', Value: toNumber(volume.deduction_m3), Formula: 'From openings table' },
    { Metric: 'Column Deduction (m3)', Value: toNumber(volume.column_deduction_m3), Formula: 'From backend column overlap model' },
    { Metric: 'Net Wall Volume (m3)', Value: toNumber(volume.net_m3), Formula: 'gross_m3 - deduction_m3 - column_deduction_m3' },
    { Metric: 'Gross Wall Volume (ft3)', Value: toNumber(volume.gross_ft3), Formula: 'backend output' },
    { Metric: 'Opening Deduction (ft3)', Value: toNumber(volume.deduction_ft3), Formula: 'backend output' },
    { Metric: 'Column Deduction (ft3)', Value: toNumber(volume.column_deduction_ft3), Formula: 'backend output' },
    { Metric: 'Net Wall Volume (ft3)', Value: toNumber(volume.net_ft3), Formula: 'backend output' },
    { Metric: 'Openings Count Deducted', Value: toNumber(volume.opening_count), Formula: 'count(openings)' },
  ]
}

function autoFitColumns(ws, dataRows) {
  const keys = dataRows.length ? Object.keys(dataRows[0]) : []
  ws['!cols'] = keys.map((key) => {
    const maxLen = dataRows.reduce((acc, row) => {
      const value = row[key] == null ? '' : String(row[key])
      return Math.max(acc, value.length)
    }, key.length)
    return { wch: Math.min(Math.max(maxLen + 2, 12), 50) }
  })
}

export { buildWallRows, buildOpeningRows }

export function downloadMeasurementExcel(payload) {
  const r = payload.geometry || payload
  const fileName = (payload.file || r.file || 'measurement').replace(/\.dxf$/i, '')
  const wallHeightMm = toNumber(r.wall_height_mm)

  const wb = XLSX.utils.book_new()

  const wallRows = buildWallRows(r.walls || [], wallHeightMm)
  const openingRows = buildOpeningRows(
    r.openings || [],
    toNumber(r.volume?.deduction_thickness_mm ?? r.walls?.[0]?.thickness_mm ?? 230),
  )
  const columnRows = buildColumnRows(r.columns || [])
  const volumeRows = buildVolumeDetailSheet(payload)

  const summaryRows = [
    { Item: 'File', Value: payload.file || r.file || '' },
    { Item: 'Engine', Value: r.engine || '' },
    { Item: 'Source Units', Value: r.source_units || '' },
    { Item: 'Wall Height (mm)', Value: wallHeightMm },
    { Item: 'Wall Runs', Value: wallRows.length },
    { Item: 'Columns (total count)', Value: (r.columns || []).reduce((s, c) => s + toNumber(c.count), 0) },
    { Item: 'Openings', Value: (r.openings || []).length },
    { Item: 'Net Wall Volume (m3)', Value: toNumber(r.volume?.net_m3) },
    { Item: 'Net Wall Volume (ft3)', Value: toNumber(r.volume?.net_ft3) },
  ]

  const summarySheet = XLSX.utils.json_to_sheet(summaryRows)
  const volumeSheet = XLSX.utils.json_to_sheet(volumeRows)
  const wallSheet = XLSX.utils.json_to_sheet(wallRows)
  const openingSheet = XLSX.utils.json_to_sheet(openingRows)
  const columnSheet = XLSX.utils.json_to_sheet(columnRows)

  autoFitColumns(summarySheet, summaryRows)
  autoFitColumns(volumeSheet, volumeRows)
  autoFitColumns(wallSheet, wallRows)
  autoFitColumns(openingSheet, openingRows)
  autoFitColumns(columnSheet, columnRows)

  XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary')
  XLSX.utils.book_append_sheet(wb, volumeSheet, 'Net Wall Volume Calc')
  XLSX.utils.book_append_sheet(wb, wallSheet, 'Measurement Table - Walls')
  XLSX.utils.book_append_sheet(wb, openingSheet, 'Measurement Table - Openings')
  XLSX.utils.book_append_sheet(wb, columnSheet, 'Measurement Table - Columns')

  XLSX.writeFile(wb, `${fileName}.measurement.xlsx`)
}
