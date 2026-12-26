import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPlanFromManualRooms,
  collectAllRooms,
  computeActiveFinishKeys,
  computeStudioBoqReport,
  computeStructuralDesign,
  computeTankSizing,
  convertQtyFromDisplayToMetric,
  convertQtyToDisplay,
  createDefaultBrands,
  createDefaultFinishCosts,
  createDefaultFloorMeta,
  createDefaultLevels,
  createDefaultSpecs,
  createDefaultStructureConfig,
  createDefaultTankConfig,
  classifyLayerName,
  deriveLevelMetrics,
  formatGlassSpec,
  getActiveBrandCategories,
  getCompositeRatePreview,
  seedOpeningSchedule,
  toPlanohubBoqItems,
} from '../src/platform/bridge/boqStudioEngine.js'

const FLOORS = [
  { key: 'floor_0', label: 'Ground Floor', isBasement: false },
  { key: 'floor_1', label: 'First Floor', isBasement: false },
  { key: 'floor_2', label: 'Second Floor', isBasement: false },
]

const FLOOR_META = {
  floor_0: { ...createDefaultFloorMeta(FLOORS[0], 0), hasStaircase: true },
  floor_1: { ...createDefaultFloorMeta(FLOORS[1], 1), hasStaircase: false },
  floor_2: { ...createDefaultFloorMeta(FLOORS[2], 2), isTerrace: true, hasStaircase: false },
}

const ROOMS = {
  floor_0: [
    { id: 'r1', name: 'Living Room', type: 'Living / Hall', lengthM: 4.72, widthM: 3.66 },
    { id: 'r2', name: 'Master Bedroom', type: 'Bedroom', lengthM: 3.66, widthM: 3.35 },
    { id: 'r3', name: 'Kitchen', type: 'Kitchen', lengthM: 3.05, widthM: 2.44 },
  ],
  floor_1: [
    { id: 'r4', name: 'Guest Bedroom', type: 'Bedroom', lengthM: 4.27, widthM: 3.66 },
  ],
  floor_2: [
    { id: 'r5', name: 'Staircase Headroom', type: 'Staircase', lengthM: 3.05, widthM: 2.44 },
  ],
}

test('formatGlassSpec avoids duplicate glass word', () => {
  assert.equal(formatGlassSpec('10 mm', 'Toughened'), '10 mm Toughened Glass')
  assert.equal(formatGlassSpec('10 mm', 'Toughened Glass'), '10 mm Toughened Glass')
})

test('new floors default to hasStaircase=false (no carry-over bleed)', () => {
  assert.equal(createDefaultFloorMeta({ label: 'First Floor' }, 1).hasStaircase, false)
  assert.equal(createDefaultFloorMeta({ label: 'Terrace' }, 2).isTerrace, true)
})

test('manual room packing creates valid PlanView & 3D bounds', () => {
  const plan = buildPlanFromManualRooms(ROOMS.floor_0, FLOOR_META.floor_0, 'Ground Floor')
  assert.ok(plan.plan.bounds.maxx > 0)
  assert.ok(plan.plan.bounds.maxy > 0)
  assert.equal(plan.rooms.length, 3)
  assert.ok(plan.columns[0].instances.length >= 4)
})

test('tank sizing excludes Terrace floor from occupancy', () => {
  const analyses = {
    floor_0: { combined: buildPlanFromManualRooms(ROOMS.floor_0, FLOOR_META.floor_0, 'Ground Floor') },
    floor_1: { combined: buildPlanFromManualRooms(ROOMS.floor_1, FLOOR_META.floor_1, 'First Floor') },
    floor_2: { combined: buildPlanFromManualRooms(ROOMS.floor_2, FLOOR_META.floor_2, 'Second Floor') },
  }
  const sizing = computeTankSizing(FLOORS, FLOOR_META, analyses, ROOMS)
  const expectedM2 = 4.72 * 3.66 + 3.66 * 3.35 + 3.05 * 2.44 + 4.27 * 3.66
  assert.ok(Math.abs(sizing.occupiedAreaM2 - expectedM2) < 0.05)
})

test('report includes putty, paint, kitchen wall tile, kitchen platform, full BOM & zero terrace bleed', () => {
  const analyses = {
    floor_0: { combined: buildPlanFromManualRooms(ROOMS.floor_0, FLOOR_META.floor_0, 'Ground Floor') },
    floor_1: { combined: buildPlanFromManualRooms(ROOMS.floor_1, FLOOR_META.floor_1, 'First Floor') },
    floor_2: { combined: buildPlanFromManualRooms(ROOMS.floor_2, FLOOR_META.floor_2, 'Second Floor') },
  }
  const allRooms = collectAllRooms(FLOORS, FLOOR_META, ROOMS)
  const openings = seedOpeningSchedule(FLOORS, FLOOR_META, analyses, ROOMS)
  const sizing = computeTankSizing(FLOORS, FLOOR_META, analyses, ROOMS)
  const report = computeStudioBoqReport({
    projectName: 'Test Villa',
    floorList: FLOORS,
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: ROOMS,
    openings,
    tanks: createDefaultTankConfig(sizing),
    specs: createDefaultSpecs(allRooms),
    brands: createDefaultBrands(),
    finishCosts: createDefaultFinishCosts(),
  })

  // Must include previously dropped wizard items
  assert.ok(report.items.some((i) => i.id === 'floor_0:6c')) // Interior Putty
  assert.ok(report.items.some((i) => i.id === 'floor_0:6d')) // Interior Emulsion Paint
  assert.ok(report.items.some((i) => i.id === 'floor_0:7k')) // Kitchen Wall Tile
  assert.ok(report.items.some((i) => i.id === 'floor_0:7kp')) // Kitchen Platform Granite

  // Staircase railing only on Ground Floor (floor_0), NOT bled to floor_1 or floor_2
  const railings = report.items.filter((i) => i.slNo === '11')
  assert.equal(railings.length, 1)
  assert.equal(railings[0].floorLabel, 'Ground Floor')

  // Terrace Headroom never gets primary room flooring or skirting
  assert.equal(report.items.some((i) => i.id === 'floor_2:7.1'), false)
  assert.equal(report.items.some((i) => i.id === 'floor_2:8'), false)

  // Terrace receives waterproofing & cool roof tile
  assert.ok(report.items.some((i) => i.id === 'terrace:T1'))
  assert.ok(report.items.some((i) => i.id === 'terrace:T2'))

  // Full BOM (> 10 materials, not just 4)
  assert.ok(report.bom.length >= 12)

  // Exact Abstract == Sub Total invariant
  const abstractSum = Number(report.abstract.reduce((s, r) => s + r.amount, 0).toFixed(2))
  assert.ok(Math.abs(abstractSum - report.subTotal) < 0.05)

  // Reinforcement flagged as estimated (never disguised as BBS)
  const rebar = report.items.find((i) => i.slNo === '4')
  assert.equal(rebar.isEstimatedRebar, true)

  // Active vs Standby finish badges
  const active = computeActiveFinishKeys({ allRooms, openings, tanks: createDefaultTankConfig(sizing), specs: createDefaultSpecs(allRooms) })
  assert.equal(active.has('kitchenWallTileSft'), true)
  assert.equal(active.has('toiletWallTileSft'), false)

  // Unit conversion roundtrip is lossless (zero drift)
  const dispFt = convertQtyToDisplay(10, 'cum', 'imperial_ftin')
  const backM = convertQtyFromDisplayToMetric(dispFt.qty, 'cum', 'imperial_ftin')
  assert.ok(Math.abs(backM - 10) < 1e-9)

  // Conversion to PlanOHub BOQ items schema works cleanly in both unit systems
  const impItems = toPlanohubBoqItems(report, 'imperial_ftin')
  const metItems = toPlanohubBoqItems(report, 'metric')
  assert.equal(impItems.length, metItems.length)
  assert.ok(impItems.every((r) => r.uom && r.item))
})

test('conditional 14th Overhead Tank brand switches Plastic vs Stainless Steel lists and interpolates in O1', () => {
  assert.equal(getActiveBrandCategories({ includeOverheadTank: true, ohtType: 'RCC Overhead Tank' }).length, 13)
  assert.equal(getActiveBrandCategories({ includeOverheadTank: false, ohtType: 'Plastic Tank' }).length, 13)

  const plasticCats = getActiveBrandCategories({ includeOverheadTank: true, ohtType: 'Plastic Tank' })
  assert.equal(plasticCats.length, 14)
  assert.ok(plasticCats[13].options.includes('Sintex'))

  const steelCats = getActiveBrandCategories({ includeOverheadTank: true, ohtType: 'Stainless Steel Tank' })
  assert.equal(steelCats.length, 14)
  assert.ok(steelCats[13].options.includes('Purever'))
  assert.equal(steelCats[13].options.includes('Sintex'), false)

  const analyses = { floor_0: { combined: buildPlanFromManualRooms(ROOMS.floor_0, FLOOR_META.floor_0, 'Ground Floor') } }
  const allRooms = collectAllRooms([FLOORS[0]], FLOOR_META, ROOMS)
  const report = computeStudioBoqReport({
    projectName: 'OHT Test',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: ROOMS,
    openings: seedOpeningSchedule([FLOORS[0]], FLOOR_META, analyses, ROOMS),
    tanks: { ...createDefaultTankConfig(computeTankSizing([FLOORS[0]], FLOOR_META, analyses, ROOMS)), ohtType: 'Plastic Tank' },
    specs: createDefaultSpecs(allRooms),
    brands: { ...createDefaultBrands(), overheadTank: 'Ashirvad' },
    finishCosts: createDefaultFinishCosts(),
  })
  const oht = report.items.find((i) => i.slNo === 'O1')
  assert.equal(oht.ratePerMetric, 13)
  assert.ok(oht.description.includes('Ashirvad'))
})

test('tank sizing follows IS 2470 / NBC 2016 thresholds across areas', () => {
  const mkRoom = (sft) => [{ id: 'r', name: 'Hall', type: 'Living / Hall', lengthM: Math.sqrt(sft / 10.7639104167), widthM: Math.sqrt(sft / 10.7639104167) }]
  const s1 = computeTankSizing([FLOORS[0]], FLOOR_META, {}, { floor_0: mkRoom(434) })
  assert.equal(s1.occupancy, 4)
  assert.equal(s1.ugSumpL, 5000)
  assert.equal(s1.septicL, 3000)
  assert.equal(s1.overheadL, 1000)

  const s2 = computeTankSizing([FLOORS[0]], FLOOR_META, {}, { floor_0: mkRoom(1634) })
  assert.equal(s2.occupancy, 11) // ceil(1634/150)=11
  assert.equal(s2.septicL, 4000) // ceil(11*350/500)*500=4000
  assert.equal(s2.overheadL, 1500) // ceil(11*135/500)*500=1500
})

test('AAC Block BOM uses realistic block count vs Flyash Brick and Basic Cost deltas apply 1:1', () => {
  const analyses = { floor_0: { combined: buildPlanFromManualRooms(ROOMS.floor_0, FLOOR_META.floor_0, 'Ground Floor') } }
  const allRooms = collectAllRooms([FLOORS[0]], FLOOR_META, ROOMS)
  const openings = seedOpeningSchedule([FLOORS[0]], FLOOR_META, analyses, ROOMS)
  const tanks = createDefaultTankConfig(computeTankSizing([FLOORS[0]], FLOOR_META, analyses, ROOMS))

  const brickReport = computeStudioBoqReport({
    projectName: 'Brick',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: ROOMS,
    openings,
    tanks,
    specs: { ...createDefaultSpecs(allRooms), wallMaterial: 'Flyash Brick' },
    brands: createDefaultBrands(),
    finishCosts: createDefaultFinishCosts(),
  })
  const aacReport = computeStudioBoqReport({
    projectName: 'AAC',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: ROOMS,
    openings,
    tanks,
    specs: { ...createDefaultSpecs(allRooms), wallMaterial: 'AAC Block' },
    brands: createDefaultBrands(),
    finishCosts: { ...createDefaultFinishCosts(), floorTileSft: 100, doorLockNos: 4000, windowGlazingSft: 699 },
  })

  const brickNos = brickReport.bom.find((b) => b.category === 'Masonry').qtyMetric
  const aacNos = aacReport.bom.find((b) => b.category === 'Masonry').qtyMetric
  assert.ok(aacNos < brickNos / 8)

  // Verify Door Lock Allowance actually updates Door BOQ rate (unlike prototype bug!)
  const dBefore = brickReport.items.find((i) => i.slNo === '9.1')
  const dAfter = aacReport.items.find((i) => i.slNo === '9.1')
  assert.ok(dAfter.ratePerMetric > dBefore.ratePerMetric)
  assert.ok(dAfter.description.includes('4,000/nos'))

  // Flooring includes 5% wastage and Basic Cost preview matches exact +₹20/sft delta
  assert.ok(brickReport.items.find((i) => i.id === 'floor_0:7.1').description.includes('5% wastage'))
  assert.equal(getCompositeRatePreview('floorTileSft', { floorTileSft: 80 }, createDefaultSpecs(allRooms), 'imperial_ftin'), '₹143 / sft')
  assert.equal(getCompositeRatePreview('floorTileSft', { floorTileSft: 100 }, createDefaultSpecs(allRooms), 'imperial_ftin'), '₹163 / sft')
})

test('Levels cascade, smart Layer classification & shared internal partition walls work accurately', () => {
  const lv = deriveLevelMetrics({ ...createDefaultLevels(), excavationDepthM: 1.52, fglToEglM: 0.30, gfFflToFglM: 0.46, sandCushionM: 0.15, footingPccM: 0.23, footingDepthM: 0.46 })
  assert.equal(lv.plinthHeightM, 0.76)
  assert.ok(Math.abs(lv.colBelowPlinthM - 1.44) < 0.02)

  // Smarter DXF layer classifier fixes prototype misclassifications
  assert.equal(classifyLayerName('A-WALL-INT'), 'wall_int')
  assert.equal(classifyLayerName('A-WALL'), 'wall_ext')
  assert.equal(classifyLayerName('MISC-CUSTOM'), 'ignore')
  assert.equal(classifyLayerName('L-POOL'), 'pool')
  assert.equal(classifyLayerName('C-COMPOUND'), 'compound_wall')

  // Adjacent manual rooms produce MANUAL-WALL-INT on shared wall & separate site elements
  const plan = buildPlanFromManualRooms(
    [
      { id: 'r1', name: 'Living', type: 'Living / Hall', lengthM: 4, widthM: 3 },
      { id: 'r2', name: 'Bed', type: 'Bedroom', lengthM: 4, widthM: 3 },
      { id: 's1', name: 'Pool', type: 'Swimming Pool', lengthM: 5, widthM: 3 },
    ],
    FLOOR_META.floor_0,
    'Ground Floor',
  )
  assert.ok(plan.plan.walls.some((w) => w.kind === 'internal'))
  assert.ok(plan.walls.some((g) => /Internal/i.test(g.material)))
  assert.ok(plan.layers.some((l) => l.name === 'MANUAL-WALL-INT'))
  assert.ok(plan.layers.some((l) => l.name === 'L-POOL'))
})

test('Structure differentiates Isolated / Raft / Pile, respects autoEnabled=false, converts wiring rm->rft, and schedules members', () => {
  const lv = createDefaultLevels()
  const iso = computeStructuralDesign({ structure: { ...createDefaultStructureConfig(), foundationType: 'Isolated Footing', soilSbcKnM2: 100 }, levels: lv, occupiedStoreys: 2, footprintAreaM2: 80, columnCount: 8 })
  const raft = computeStructuralDesign({ structure: { ...createDefaultStructureConfig(), foundationType: 'Raft / Mat Foundation' }, levels: lv, occupiedStoreys: 2, footprintAreaM2: 80, columnCount: 8 })
  const pile = computeStructuralDesign({ structure: { ...createDefaultStructureConfig(), foundationType: 'Pile Foundation' }, levels: lv, occupiedStoreys: 2, footprintAreaM2: 80, columnCount: 8 })
  assert.ok(iso.foundationSummary.includes('×'))
  assert.ok(raft.foundationSummary.includes('Raft Mat'))
  assert.ok(pile.foundationSummary.includes('piles'))

  const roomsWithSite = {
    floor_0: [
      ...ROOMS.floor_0,
      { id: 't1', name: 'Toilet', type: 'Toilet / Bathroom', lengthM: 2.1, widthM: 1.5 },
      { id: 'p1', name: 'Lap Pool', type: 'Swimming Pool', lengthM: 4, widthM: 2.5 },
    ],
  }
  const analyses = { floor_0: { combined: buildPlanFromManualRooms(roomsWithSite.floor_0, FLOOR_META.floor_0, 'Ground Floor') } }
  const allRooms = collectAllRooms([FLOORS[0]], FLOOR_META, roomsWithSite)
  const ops = seedOpeningSchedule([FLOORS[0]], FLOOR_META, analyses, roomsWithSite)
  assert.ok(ops.some((o) => o.label === 'Toilet Door'))
  assert.ok(ops.some((o) => o.label === 'Kitchen Window'))
  assert.ok(ops.some((o) => o.label === 'Ventilator'))

  const enabledReport = computeStudioBoqReport({
    projectName: 'Struct ON',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: roomsWithSite,
    levels: lv,
    structure: { ...createDefaultStructureConfig(), foundationType: 'Pile Foundation', seismicZone: 'Zone V', concreteGrade: 'M30' },
    openings: ops,
    tanks: createDefaultTankConfig(computeTankSizing([FLOORS[0]], FLOOR_META, analyses, roomsWithSite)),
    specs: createDefaultSpecs(allRooms),
    brands: createDefaultBrands(),
    finishCosts: createDefaultFinishCosts(),
  })
  assert.ok(enabledReport.items.some((i) => i.slNo === '3a' && i.description.includes('Pile Foundation')))
  assert.ok(enabledReport.items.some((i) => i.slNo === '4fw')) // Formwork
  assert.ok(enabledReport.items.some((i) => i.slNo === 'SP1')) // Swimming Pool
  assert.ok(enabledReport.structuralSchedules.footings.length > 0)
  assert.ok(enabledReport.items.every((i) => i.formulaTrace))
  assert.ok(enabledReport.bom.length >= 16)

  // Electrical wiring converts rm -> rft accurately (fixing prototype bug!)
  const wire = enabledReport.bom.find((b) => /Electrical Conduits/.test(b.material))
  assert.equal(wire.metricUnit, 'rm')
  const wireFt = convertQtyToDisplay(wire.qtyMetric, wire.metricUnit, 'imperial_ftin')
  assert.equal(wireFt.unit, 'rft')
  assert.ok(wireFt.qty > wire.qtyMetric * 3.2)

  // Skirting matches floor tile when skirtingSameAsFloor=true (never leaks Granite rate!)
  const skirt = enabledReport.items.find((i) => i.slNo === '8')
  assert.ok(skirt.description.includes('tile skirting'))

  // autoEnabled=false excludes footings, columns, beams, rebar & formwork
  const disabledReport = computeStudioBoqReport({
    projectName: 'Struct OFF',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: roomsWithSite,
    levels: lv,
    structure: { ...createDefaultStructureConfig(), autoEnabled: false },
    openings: ops,
    tanks: createDefaultTankConfig(computeTankSizing([FLOORS[0]], FLOOR_META, analyses, roomsWithSite)),
    specs: createDefaultSpecs(allRooms),
    brands: createDefaultBrands(),
    finishCosts: createDefaultFinishCosts(),
  })
  assert.equal(disabledReport.items.some((i) => i.slNo === '3a' || i.slNo === '3d' || i.slNo === '4' || i.slNo === '4fw'), false)
})
