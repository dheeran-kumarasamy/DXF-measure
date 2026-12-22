import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildMultiFloorBoq,
  getProjectFloorList,
  mergeFloorAnalyses,
} from '../src/platform/bridge/floorTakeoff.js'

const PLAN_A = {
  file: 'ground_part1.dxf',
  source_units: 'mm',
  wall_height_mm: 3000,
  walls: [
    {
      material: 'Brickwork',
      thickness_mm: 229,
      run_count: 1,
      gross_length_mm: 10000,
      net_length_mm: 10000,
      column_deduction_mm: 0,
      runs: [{ run_id: 1, gross_length_mm: 10000, net_length_mm: 10000 }],
    },
  ],
  columns: [{ type: 'RC Column', width_mm: 300, height_mm: 300, count: 2 }],
  openings: [{ type: 'door', width_mm: 900, assumed_height_mm: 2100, deduction_thickness_mm: 229 }],
  volume: {
    gross_m3: 6.87,
    gross_ft3: 242.6,
    deduction_m3: 0.433,
    deduction_ft3: 15.3,
    column_deduction_m3: 0,
    column_deduction_ft3: 0,
    net_m3: 6.437,
    net_ft3: 227.3,
    opening_count: 1,
    wall_height_mm: 3000,
  },
}

const PLAN_B = {
  file: 'ground_part2.dxf',
  source_units: 'mm',
  wall_height_mm: 3000,
  walls: [
    {
      material: 'Brickwork',
      thickness_mm: 229,
      run_count: 1,
      gross_length_mm: 5000,
      net_length_mm: 5000,
      column_deduction_mm: 0,
      runs: [{ run_id: 1, gross_length_mm: 5000, net_length_mm: 5000 }],
    },
  ],
  columns: [{ type: 'RC Column', width_mm: 300, height_mm: 300, count: 1 }],
  openings: [{ type: 'window', width_mm: 1200, assumed_height_mm: 1200, deduction_thickness_mm: 229 }],
  volume: {
    gross_m3: 3.435,
    gross_ft3: 121.3,
    deduction_m3: 0.33,
    deduction_ft3: 11.7,
    column_deduction_m3: 0,
    column_deduction_ft3: 0,
    net_m3: 3.105,
    net_ft3: 109.6,
    opening_count: 1,
    wall_height_mm: 3000,
  },
}

test('getProjectFloorList derives ordered floors from project above/below ground counts', () => {
  assert.deepEqual(
    getProjectFloorList(null).map((f) => f.label),
    ['Ground Floor'],
  )

  const multi = getProjectFloorList({ floors_below_ground: 1, floors_above_ground: 3 })
  assert.deepEqual(
    multi.map((f) => [f.label, f.isBasement, f.isTopFloor]),
    [
      ['Basement', true, false],
      ['Ground Floor', false, false],
      ['First Floor', false, false],
      ['Second Floor', false, true],
    ],
  )

  const twoBsmt = getProjectFloorList({ floors_below_ground: 2, floors_above_ground: 2 })
  assert.deepEqual(
    twoBsmt.map((f) => f.label),
    ['Basement 2', 'Basement 1', 'Ground Floor', 'First Floor'],
  )
})

test('mergeFloorAnalyses handles add and replace modes accurately', () => {
  const first = mergeFloorAnalyses(null, PLAN_A, 'replace')
  assert.deepEqual(first.files, ['ground_part1.dxf'])
  assert.equal(first.combined.volume.net_m3, 6.437)

  const added = mergeFloorAnalyses(first, PLAN_B, 'add')
  assert.deepEqual(added.files, ['ground_part1.dxf', 'ground_part2.dxf'])
  assert.equal(added.combined.combined_count, 2)
  assert.equal(added.combined.walls.length, 1)
  assert.equal(added.combined.walls[0].net_length_mm, 15000)
  assert.equal(added.combined.columns[0].count, 3)
  assert.equal(added.combined.openings.length, 2)
  assert.ok(Math.abs(added.combined.volume.net_m3 - (6.437 + 3.105)) < 0.002)

  const replaced = mergeFloorAnalyses(added, PLAN_B, 'replace')
  assert.deepEqual(replaced.files, ['ground_part2.dxf'])
  assert.equal(replaced.combined.walls[0].net_length_mm, 5000)
  assert.equal(replaced.combined.columns[0].count, 1)
  assert.equal(replaced.combined.openings.length, 1)
  assert.equal(replaced.combined.volume.net_m3, 3.105)
})

test('buildMultiFloorBoq reflects add/replace choices across floors without duplicating Miscellaneous', () => {
  const floors = getProjectFloorList({ floors_below_ground: 0, floors_above_ground: 2 })
  const gfAdded = mergeFloorAnalyses(mergeFloorAnalyses(null, PLAN_A, 'replace'), PLAN_B, 'add')
  const ffSingle = mergeFloorAnalyses(null, PLAN_B, 'replace')

  const takeoffsAdded = {
    [floors[0].key]: gfAdded,
    [floors[1].key]: ffSingle,
  }

  const boqAdded = buildMultiFloorBoq(takeoffsAdded, floors, { targetSystem: 'abstract_estimate' })
  assert.equal(boqAdded.floorsIncluded.length, 2)
  // Miscellaneous appears exactly once
  const miscRows = boqAdded.items.filter((i) => i.heading1 === 'Miscellaneous')
  assert.equal(miscRows.filter((i) => i.slNo === 'G.EL.1').length, 1)
  // Only top floor (First Floor) gets Terrace Water Proofing
  assert.equal(boqAdded.items.filter((i) => i.item.includes('Terrace Water Proofing')).length, 1)
  assert.equal(
    boqAdded.items.find((i) => i.item.includes('Terrace Water Proofing'))?.stageName,
    'First Floor',
  )

  // Check Ground Floor column quantity reflects PLAN_A (2) + PLAN_B (1) = 3 columns
  const gfColAdded = boqAdded.items.find((i) => i.stageName === 'Ground Floor' && i.slNo === 'C.1.a')
  assert.match(gfColAdded?.item || '', /3 nos/)

  // Now replace Ground Floor with PLAN_B only -> drops to 1 column
  const boqReplaced = buildMultiFloorBoq(
    { [floors[0].key]: mergeFloorAnalyses(gfAdded, PLAN_B, 'replace'), [floors[1].key]: ffSingle },
    floors,
    { targetSystem: 'abstract_estimate' },
  )
  const gfColReplaced = boqReplaced.items.find((i) => i.stageName === 'Ground Floor' && i.slNo === 'C.1.a')
  assert.match(gfColReplaced?.item || '', /1 nos/)
  assert.ok(Number(gfColReplaced?.qty) < Number(gfColAdded?.qty))

  // Metric mode combines rows from both floors
  const metricBoq = buildMultiFloorBoq(takeoffsAdded, floors, { targetSystem: 'metric_sor' })
  assert.ok(metricBoq.items.some((i) => i.stageName === 'Ground Floor' && i.uom === 'cum'))
  assert.ok(metricBoq.items.some((i) => i.stageName === 'First Floor' && i.uom === 'cum'))
})
