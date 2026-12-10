import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { buildOpeningRows, downloadMeasurementExcel } from '../src/excelExport.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'analyze.smoke.json')

function assert(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

function loadFixture() {
  const text = fs.readFileSync(FIXTURE, 'utf-8')
  return JSON.parse(text)
}

function validateAnalyzeContractShape(payload) {
  const requiredTop = [
    'schema_version',
    'file',
    'engine',
    'authoritative',
    'source_units',
    'length_definition',
    'legend_status',
    'walls',
    'columns',
    'openings',
    'schedule',
    'plan',
    'volume',
    'reconciliation_warnings',
  ]

  for (const key of requiredTop) {
    assert(payload[key] !== undefined, `missing required key: ${key}`)
  }

  assert(typeof payload.schema_version === 'string', 'schema_version must be string')
  assert(typeof payload.length_definition?.rule === 'string', 'length_definition.rule must be string')
  assert(typeof payload.legend_status?.present === 'boolean', 'legend_status.present must be boolean')
  assert(Array.isArray(payload.walls), 'walls must be an array')
  assert(Array.isArray(payload.columns), 'columns must be an array')
  assert(Array.isArray(payload.openings), 'openings must be an array')
  assert(typeof payload.volume?.net_m3 === 'number', 'volume.net_m3 must be number')
  assert(Array.isArray(payload.reconciliation_warnings), 'reconciliation_warnings must be array')
}

function runExcelSmoke(payload) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dxf-measure-frontend-smoke-'))
  const originalCwd = process.cwd()
  try {
    process.chdir(tmpDir)
    downloadMeasurementExcel(payload)

    const expected = `${String(payload.file || 'measurement').replace(/\.dxf$/i, '')}.measurement.xlsx`
    const outPath = path.join(tmpDir, expected)
    assert(fs.existsSync(outPath), `expected excel output missing: ${outPath}`)

    const stat = fs.statSync(outPath)
    assert(stat.size > 0, 'excel output is empty')
  } finally {
    process.chdir(originalCwd)
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

function runExcelReconciliationCheck() {
  // Mixed host-wall thicknesses (229 mm + 152 mm), dominant fallback (229 mm), and non-deducted vent.
  const mixedPayload = {
    file: 'mixed-reconcile.dxf',
    wall_height_mm: 3000,
    walls: [
      { material: 'Brickwall', thickness_mm: 229, runs: [] },
      { material: 'RC Wall', thickness_mm: 152, runs: [] },
    ],
    openings: [
      {
        type: 'window',
        width_mm: 1200,
        measured_width_mm: 1200,
        assumed_height_mm: 1200,
        deduction_thickness_mm: 229,
        deduction_thickness_source: 'geometry',
      },
      {
        type: 'door',
        width_mm: 900,
        measured_width_mm: 950,
        assumed_height_mm: 2100,
        deduction_thickness_mm: 152,
        deduction_thickness_source: 'geometry',
      },
      {
        type: 'window',
        width_mm: 1000,
        measured_width_mm: 1000,
        assumed_height_mm: 1200,
        deduction_thickness_mm: 229,
        deduction_thickness_source: 'dominant_wall',
      },
      {
        type: 'vent',
        width_mm: 300,
        measured_width_mm: 300,
        assumed_height_mm: 300,
        deduction_thickness_mm: 0,
        deduction_thickness_source: 'not_deducted',
      },
    ],
    columns: [],
    volume: {
      gross_m3: 10,
      deduction_m3: 0.892,
      deduction_thickness_source: 'mixed',
      deduction_thickness_mm: null,
      net_m3: 9.108,
      net_ft3: 321.6,
    },
  }

  const rows = buildOpeningRows(mixedPayload.openings, 230)
  assert(rows[0]['Deduction Thickness (mm)'] === 229, 'opening 0 must use 229 mm')
  assert(rows[1]['Deduction Thickness (mm)'] === 152, 'opening 1 must use 152 mm')
  assert(rows[1]['Width Used (mm)'] === 900, 'opening 1 must use width_mm matching backend')
  assert(rows[2]['Deduction Thickness (mm)'] === 229, 'opening 2 must use dominant 229 mm')
  assert(rows[3]['Deduction Volume (m3)'] === 0, 'vent must have 0 deduction')

  const totalExcelDeduction = rows.reduce((s, r) => s + r['Deduction Volume (m3)'], 0)
  assert(
    Math.abs(totalExcelDeduction - mixedPayload.volume.deduction_m3) <= 0.001,
    `Excel deduction sum ${totalExcelDeduction} did not reconcile with backend ${mixedPayload.volume.deduction_m3}`,
  )
}

function main() {
  const payload = loadFixture()
  validateAnalyzeContractShape(payload)

  runExcelSmoke(payload)
  runExcelSmoke({ file: payload.file, geometry: payload })
  runExcelReconciliationCheck()

  console.log('frontend smoke passed')
}

main()
