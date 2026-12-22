import test from 'node:test'
import assert from 'node:assert/strict'

import {
  M2_TO_FT2,
  M3_TO_FT3,
  mapDxfAnalysisToBoq,
  mapDxfAnalysisToPlanRequirements,
} from '../src/platform/bridge/dxfToBoqMapper.js'
import {
  BASIC_MATERIAL_RATES,
  buildAbstractEstimateBoqItems,
} from '../src/platform/bridge/abstractEstimateTemplate.js'
import { authenticatePlatformWithGoogle } from '../src/platform/services/googleOAuth.js'
import { getPlatformApiBaseUrl, safeReadJson } from '../src/platform/services/platformApi.js'
import { getRoleHomePath } from '../src/platform/rolePaths.js'

const SAMPLE_ANALYSIS = {
  file: 'floor-plan-v2.dxf',
  wall_height_mm: 3000,
  walls: [
    {
      material: 'Brickwork',
      thickness_mm: 229,
      runs: [{ gross_length_mm: 10000, net_length_mm: 10000, column_deduction_mm: 0 }],
    },
    {
      material: 'Flyash Brick Partition',
      thickness_mm: 115,
      runs: [{ gross_length_mm: 5000, net_length_mm: 5000, column_deduction_mm: 0 }],
    },
    {
      material: 'RC Wall',
      thickness_mm: 150,
      runs: [{ gross_length_mm: 2000, net_length_mm: 2000, column_deduction_mm: 0 }],
    },
  ],
  openings: [
    {
      type: 'door',
      width_mm: 900,
      assumed_height_mm: 2100,
      deduction_thickness_mm: 229,
    },
    {
      type: 'window',
      width_mm: 1200,
      assumed_height_mm: 1200,
      deduction_thickness_mm: 115,
    },
  ],
  columns: [
    {
      type: 'RC Column',
      width_mm: 300,
      height_mm: 300,
      count: 2,
    },
  ],
  volume: {
    // Brickwork gross: 10 * 0.229 * 3 = 6.87 m3; door ded = 0.9*2.1*0.229 = 0.43281 -> 6.43719
    // Partition gross: 5 * 0.115 * 3 = 1.725 m3; win ded = 1.2*1.2*0.115 = 0.1656 -> 1.5594
    // RC Wall gross: 2 * 0.15 * 3 = 0.90 m3
    // Total net = 8.89659 -> 8.897 m3
    gross_m3: 9.495,
    deduction_m3: 0.598,
    column_deduction_m3: 0,
    net_m3: 8.897,
    net_ft3: 314.2,
  },
}

test('mapDxfAnalysisToBoq converts thick/partition masonry, concrete, columns, and openings cleanly in imperial_builder mode', () => {
  const mapped = mapDxfAnalysisToBoq(SAMPLE_ANALYSIS, {
    targetSystem: 'imperial_builder',
    stageName: 'Ground Floor',
  })

  // Sum of wall group net volumes reconciles to authoritative net_m3
  const sumWallsM3 = mapped.wallGroups.reduce((s, g) => s + g.netVolM3, 0)
  assert.ok(Math.abs(sumWallsM3 - SAMPLE_ANALYSIS.volume.net_m3) <= 0.002)

  const brick229 = mapped.items.find((i) => i.item.includes('Brickwork') && i.uom === 'cft')
  assert.ok(brick229, '229mm wall should output in cft')
  assert.equal(brick229.stageName, 'Ground Floor')
  assert.equal(brick229.source, 'architect_standard')

  const partition115 = mapped.items.find((i) => i.item.includes('Partition'))
  assert.ok(partition115, '115mm partition wall should be present')
  assert.equal(partition115.uom, 'sft')
  // Partition net area = 1.5594 / 0.115 = 13.56 sqm -> ~145.96 sft
  assert.ok(Math.abs(partition115.qty - (1.5594 / 0.115) * M2_TO_FT2) < 0.25)

  const rcWall150 = mapped.items.find((i) => i.item.includes('RC Wall'))
  assert.ok(rcWall150, 'thin concrete wall must still stay cubic')
  assert.equal(rcWall150.uom, 'cft')
  assert.ok(Math.abs(rcWall150.qty - 0.9 * M3_TO_FT3) < 0.2)

  const cols = mapped.items.find((i) => i.item.includes('RCC Columns'))
  assert.ok(cols)
  assert.equal(cols.uom, 'cft')
  // 2 * 0.3 * 0.3 * 3.0 = 0.54 m3 * 35.3147 = 19.07 cft
  assert.ok(Math.abs(cols.qty - 0.54 * M3_TO_FT3) < 0.05)

  const doors = mapped.items.find((i) => i.item.startsWith('Doors'))
  assert.equal(doors?.qty, 1)
  assert.equal(doors?.uom, 'nos')

  const windows = mapped.items.find((i) => i.item.startsWith('Windows'))
  assert.equal(windows?.uom, 'sft')
  // 1.2 * 1.2 = 1.44 sqm * 10.76391 = 15.50 sft
  assert.ok(Math.abs(windows.qty - 1.44 * M2_TO_FT2) < 0.05)
})

test('mapDxfAnalysisToBoq outputs metric cum/sqm/nos in metric_sor mode and unwraps legacy geometry wrapper', () => {
  const mapped = mapDxfAnalysisToBoq(
    { file: 'wrapped.dxf', geometry: SAMPLE_ANALYSIS },
    { targetSystem: 'metric_sor', stageName: 'First Floor' },
  )

  const brick229 = mapped.items.find((i) => i.item.includes('Brickwork'))
  const partition115 = mapped.items.find((i) => i.item.includes('Partition'))
  const windows = mapped.items.find((i) => i.item.startsWith('Windows'))

  assert.equal(brick229?.uom, 'cum')
  assert.equal(partition115?.uom, 'cum')
  assert.equal(windows?.uom, 'sqm')
  assert.equal(windows?.qty, 1.44)
  assert.equal(brick229?.stageName, 'First Floor')
})

test('mapDxfAnalysisToPlanRequirements produces valid localStorage requirement payload', () => {
  const record = mapDxfAnalysisToPlanRequirements(SAMPLE_ANALYSIS, 'Custom Villa')
  assert.equal(record.projectName, 'Custom Villa')
  assert.equal(record.doorsCount, 1)
  assert.equal(record.windowsCount, 1)
  assert.equal(record.planFileName, 'floor-plan-v2.dxf')
  assert.match(record.additionalDetails.wallAreaVolume, /Net Total: 8\.897 m³/)
  assert.match(record.additionalDetails.concreteVolume, /RC Columns \(2 nos\)/)
})

test('authenticatePlatformWithGoogle sends raw credential token and never decodes client profile JSON', async () => {
  await assert.rejects(
    () => authenticatePlatformWithGoogle('', 'architect'),
    /Google credential token is required/,
  )
  await assert.rejects(
    () => authenticatePlatformWithGoogle('header.payload.sig', 'invalid_role'),
    /Role must be architect, builder, or dealer/,
  )

  let capturedUrl = ''
  let capturedBody = null
  const mockFetch = async (url, init) => {
    capturedUrl = String(url)
    capturedBody = JSON.parse(init.body)
    return {
      ok: true,
      async json() {
        return {
          token: 'platform-jwt',
          role: 'architect',
          email: 'arch@planohub.in',
          isNewUser: false,
        }
      },
    }
  }

  const res = await authenticatePlatformWithGoogle('raw.google.id.token', 'architect', mockFetch)
  assert.match(capturedUrl, /\/auth\/oauth\/google-callback$/)
  assert.deepEqual(capturedBody, {
    credential: 'raw.google.id.token',
    role: 'architect',
  })
  assert.equal('profile' in capturedBody, false)
  assert.equal(res.token, 'platform-jwt')

  const errorMockFetch = async () => ({
    ok: false,
    status: 503,
    headers: { get: () => 'application/json' },
    async text() {
      return JSON.stringify({
        error: { code: 'database_unavailable', message: 'Database unavailable' },
      })
    },
  })
  await assert.rejects(
    () => authenticatePlatformWithGoogle('raw.google.id.token', 'architect', errorMockFetch),
    /Database unavailable/,
  )
})

test('getRoleHomePath maps each role to its platform workspace route', () => {
  assert.equal(getRoleHomePath('architect'), '/architect')
  assert.equal(getRoleHomePath('builder'), '/builder')
  assert.equal(getRoleHomePath('dealer'), '/prices')
  assert.equal(getRoleHomePath('admin'), '/admin')
  assert.equal(getRoleHomePath('client'), '/client')
  assert.equal(getRoleHomePath('unknown'), '/login')
})

test('getPlatformApiBaseUrl routes hosted Vercel / planohub.in domains away from static origin and safeReadJson rejects HTML', async () => {
  assert.equal(
    getPlatformApiBaseUrl({ protocol: 'https:', hostname: 'www.planohub.in' }),
    'https://api.planohub.in',
  )
  assert.equal(
    getPlatformApiBaseUrl({ protocol: 'https:', hostname: 'planohub.in' }),
    'https://api.planohub.in',
  )
  assert.equal(
    getPlatformApiBaseUrl({ protocol: 'https:', hostname: 'dxf-measure-git.vercel.app' }),
    'https://api.planohub.in',
  )
  assert.equal(
    getPlatformApiBaseUrl({ protocol: 'http:', hostname: 'localhost' }),
    'http://localhost:4000',
  )
  assert.equal(
    getPlatformApiBaseUrl({ protocol: 'https:', hostname: 'app.custom-domain.com' }),
    'https://app.custom-domain.com',
  )

  const htmlRes = {
    status: 405,
    url: 'https://www.planohub.in/auth/login',
    headers: { get: () => 'text/html; charset=utf-8' },
    async text() {
      return '<!doctype html><html><body>405</body></html>'
    },
  }
  await assert.rejects(() => safeReadJson(htmlRes), /returned HTML \(HTTP 405\) instead of JSON/)

  const okRes = {
    status: 200,
    headers: { get: () => 'application/json' },
    async text() {
      return JSON.stringify({ status: 'ok' })
    },
  }
  assert.deepEqual(await safeReadJson(okRes), { status: 'ok' })

  const nestedErrRes = {
    ok: false,
    status: 500,
    headers: { get: () => 'application/json' },
    async text() {
      return JSON.stringify({
        error: { code: 'internal_error', message: 'Database unavailable' },
        detail: 'Database unavailable',
      })
    },
  }
  const normalizedErr = await safeReadJson(nestedErrRes)
  assert.equal(normalizedErr.error, 'Database unavailable')
  assert.deepEqual(normalizedErr.rawError, {
    code: 'internal_error',
    message: 'Database unavailable',
  })
})

test('buildAbstractEstimateBoqItems populates DXF-applicable fields and leaves all other template fields blank', () => {
  const gf = buildAbstractEstimateBoqItems(SAMPLE_ANALYSIS, { stageName: 'Ground Floor' })
  assert.equal(gf.targetSystem, 'abstract_estimate')
  assert.ok(gf.populatedCount >= 5)
  assert.ok(gf.blankCount > 20)
  assert.equal(gf.basicMaterialRates.length, 18)
  assert.equal(BASIC_MATERIAL_RATES.every((m) => m.rate === '' && m.sourceBrand === ''), true)

  const col = gf.items.find((r) => r.slNo === 'C.1.a')
  assert.equal(col?.populatedFromDxf, true)
  assert.equal(col?.uom, 'cft')
  assert.ok(Number(col?.qty) > 0)

  const brick9 = gf.items.find((r) => r.slNo === 'C.2.a')
  assert.equal(brick9?.populatedFromDxf, true)
  assert.equal(brick9?.uom, 'sft')
  assert.ok(Number(brick9?.qty) > 0)

  const brick45 = gf.items.find((r) => r.slNo === 'C.2.b')
  assert.equal(brick45?.populatedFromDxf, true)
  assert.equal(brick45?.uom, 'sft')
  assert.ok(Number(brick45?.qty) > 0)

  const door = gf.items.find((r) => r.slNo === 'C.10')
  assert.equal(door?.populatedFromDxf, true)
  assert.equal(door?.uom, 'sft')
  assert.ok(Number(door?.qty) > 0)

  const win = gf.items.find((r) => r.slNo === 'C.11')
  assert.equal(win?.populatedFromDxf, true)
  assert.equal(win?.uom, 'sft')
  assert.ok(Number(win?.qty) > 0)

  // Non-DXF template items must remain blank for the architect
  for (const slNo of ['C.1.b', 'C.1.c', 'C.4.a', 'C.6', 'C.13.a', 'G.UG.1.a', 'G.ST.1.a', 'G.OHT.1.a', 'G.EL.1']) {
    const row = gf.items.find((r) => r.slNo === slNo)
    assert.ok(row, `Expected template row ${slNo}`)
    assert.equal(row.populatedFromDxf, false)
    assert.equal(row.qty, '')
    assert.equal(row.rate, '')
  }

  // Basement stage includes Sections A & B
  const bsmt = buildAbstractEstimateBoqItems(SAMPLE_ANALYSIS, { stageName: 'Basement' })
  assert.ok(bsmt.items.some((r) => r.slNo === 'A.1.a.i' && r.qty === ''))
  assert.ok(bsmt.items.some((r) => r.slNo === 'B.2.a' && r.populatedFromDxf === true && r.uom === 'cft'))
  assert.ok(bsmt.items.some((r) => r.slNo === 'B.3.a' && r.populatedFromDxf === true && r.uom === 'cft'))
})
