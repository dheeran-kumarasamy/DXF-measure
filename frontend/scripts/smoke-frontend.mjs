import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { downloadMeasurementExcel } from '../src/excelExport.js'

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

function main() {
  const payload = loadFixture()
  validateAnalyzeContractShape(payload)

  runExcelSmoke(payload)
  runExcelSmoke({ file: payload.file, geometry: payload })

  console.log('frontend smoke passed')
}

main()
