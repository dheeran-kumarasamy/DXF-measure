import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPlanFromManualRooms,
  collectAllRooms,
  computeActiveFinishKeys,
  computeBeamFramingFromColumns,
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
  deriveBomFromBoqItems,
  classifyLayerName,
  deriveLevelMetrics,
  detectFloorFeatures,
  extractDxfSiteMetrics,
  formatGlassSpec,
  getActiveBrandCategories,
  getCompositeRatePreview,
  getFloorsMissingColumns,
  seedOpeningSchedule,
  summarizeFloorGeometry,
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

test('manual room packing creates valid PlanView & 3D bounds with ZERO autonomous columns', () => {
  const planNoCols = buildPlanFromManualRooms(ROOMS.floor_0, FLOOR_META.floor_0, 'Ground Floor')
  assert.ok(planNoCols.plan.bounds.maxx > 0)
  assert.ok(planNoCols.plan.bounds.maxy > 0)
  assert.equal(planNoCols.rooms.length, 3)
  assert.equal(planNoCols.columns.length, 0)
  assert.equal(planNoCols.plan.columns.length, 0)

  const explicitCols = [
    { id: 'c1', label: 'C1', xM: 0, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c2', label: 'C2', xM: 4.5, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c3', label: 'C3', xM: 0, yM: 3.6, widthMm: 230, depthMm: 230 },
    { id: 'c4', label: 'C4', xM: 4.5, yM: 3.6, widthMm: 230, depthMm: 230 },
  ]
  const planWithCols = buildPlanFromManualRooms(ROOMS.floor_0, FLOOR_META.floor_0, 'Ground Floor', explicitCols)
  assert.equal(planWithCols.columns[0].instances.length, 4)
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
  const explicitCols = {
    floor_0: [
      { id: 'c1', label: 'C1', xM: 0, yM: 0, widthMm: 230, depthMm: 230 },
      { id: 'c2', label: 'C2', xM: 4.5, yM: 0, widthMm: 230, depthMm: 230 },
      { id: 'c3', label: 'C3', xM: 9.0, yM: 0, widthMm: 230, depthMm: 230 },
      { id: 'c4', label: 'C4', xM: 0, yM: 4.0, widthMm: 230, depthMm: 230 },
      { id: 'c5', label: 'C5', xM: 4.5, yM: 4.0, widthMm: 230, depthMm: 230 },
      { id: 'c6', label: 'C6', xM: 9.0, yM: 4.0, widthMm: 230, depthMm: 230 },
    ],
    floor_1: [
      { id: 'c1', label: 'C1', xM: 0, yM: 0, widthMm: 230, depthMm: 230 },
      { id: 'c2', label: 'C2', xM: 4.5, yM: 0, widthMm: 230, depthMm: 230 },
    ],
  }
  const analyses = {
    floor_0: { combined: buildPlanFromManualRooms(ROOMS.floor_0, FLOOR_META.floor_0, 'Ground Floor', explicitCols.floor_0) },
    floor_1: { combined: buildPlanFromManualRooms(ROOMS.floor_1, FLOOR_META.floor_1, 'First Floor', explicitCols.floor_1) },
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
    manualColumnsMap: explicitCols,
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
  const manCols0 = [
    { id: 'c1', label: 'C1', xM: 0, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c2', label: 'C2', xM: 4.5, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c3', label: 'C3', xM: 0, yM: 4.0, widthMm: 230, depthMm: 230 },
    { id: 'c4', label: 'C4', xM: 4.5, yM: 4.0, widthMm: 230, depthMm: 230 },
  ]
  const analyses = { floor_0: { combined: buildPlanFromManualRooms(roomsWithSite.floor_0, FLOOR_META.floor_0, 'Ground Floor', manCols0) } }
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
    manualColumnsMap: { floor_0: manCols0 },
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

  // Legacy autoEnabled=false is removed: structural RCC items are always calculated consistently
  const legacyDisabledReport = computeStudioBoqReport({
    projectName: 'Legacy autoEnabled Ignored',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: roomsWithSite,
    manualColumnsMap: { floor_0: manCols0 },
    levels: lv,
    structure: { ...createDefaultStructureConfig(), autoEnabled: false },
    openings: ops,
    tanks: createDefaultTankConfig(computeTankSizing([FLOORS[0]], FLOOR_META, analyses, roomsWithSite)),
    specs: createDefaultSpecs(allRooms),
    brands: createDefaultBrands(),
    finishCosts: createDefaultFinishCosts(),
  })
  assert.ok(legacyDisabledReport.items.some((i) => i.slNo === '3a'))
  assert.ok(legacyDisabledReport.items.some((i) => i.slNo === '3i'))
  assert.ok(legacyDisabledReport.items.some((i) => i.slNo === '4'))
})

test('audit fixes: plinth/clear overrides, emulsion/enamel opening deduction, Kota Stone, BOM override sync, tank excavation/PCC, exact push precision & builder BOM', () => {
  const floor = { key: 'floor_0', label: 'Ground Floor', isBasement: false }
  const cols = [
    { id: 'c1', label: 'C1', xM: 0, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c2', label: 'C2', xM: 4, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c3', label: 'C3', xM: 0, yM: 4, widthMm: 230, depthMm: 230 },
    { id: 'c4', label: 'C4', xM: 4, yM: 4, widthMm: 230, depthMm: 230 },
  ]
  const rooms = [
    { id: 'r1', name: 'Living', type: 'Living / Hall', lengthM: 4, widthM: 4 },
    { id: 'r2', name: 'Toilet', type: 'Toilet / Bathroom', lengthM: 2, widthM: 1.5 },
  ]
  const baseMeta = createDefaultFloorMeta(floor, 0)
  const analyses = { floor_0: { combined: buildPlanFromManualRooms(rooms, baseMeta, 'GF', cols) } }
  const sizing = computeTankSizing([floor], { floor_0: baseMeta }, analyses, { floor_0: rooms })
  const allRooms = [
    { ...rooms[0], uid: 'floor_0:r1', floorKey: 'floor_0', areaM2: 16, perimeterM: 16 },
    { ...rooms[1], uid: 'floor_0:r2', floorKey: 'floor_0', areaM2: 3, perimeterM: 7 },
  ]
  const ops = [{ id: 'o1', floorKey: 'floor_0', type: 'window', label: 'W1', widthM: 2, heightM: 1.5, count: 2 }]

  // #1: Non-overridden floorMeta follows levels.clearHeightM; explicit override wins!
  const levels275 = { ...createDefaultLevels(), clearHeightM: 2.75 }
  const rFollowLevels = computeStudioBoqReport({
    projectName: 'Follow Levels', floorList: [floor], floorMetaMap: { floor_0: { ...baseMeta, wallHeightM: 3.6, wallHeightOverridden: false } },
    floorAnalysesMap: analyses, manualRoomsMap: { floor_0: rooms }, manualColumnsMap: { floor_0: cols },
    levels: levels275, openings: ops, tanks: createDefaultTankConfig(sizing), specs: createDefaultSpecs(allRooms),
    brands: createDefaultBrands(), finishCosts: createDefaultFinishCosts(),
  })
  assert.equal(rFollowLevels.items.find((i) => i.slNo === '3d').hM, 2.75)

  const ovMeta = { ...baseMeta, wallHeightM: 3.6, wallHeightOverridden: true, plinthHeightM: 1.2, plinthHeightOverridden: true }
  const specsKota = {
    ...createDefaultSpecs(allRooms),
    flooringGroups: [{ id: 'g1', name: 'Kota', material: 'Kota Stone', roomIds: ['floor_0:r1'] }],
    emulsionRoomIds: ['floor_0:r1', 'floor_0:r2'],
  }
  const rOvBase = computeStudioBoqReport({
    projectName: 'Audit Fixed', floorList: [floor], floorMetaMap: { floor_0: ovMeta },
    floorAnalysesMap: analyses, manualRoomsMap: { floor_0: rooms }, manualColumnsMap: { floor_0: cols },
    levels: levels275, openings: ops, tanks: createDefaultTankConfig(sizing), specs: specsKota,
    brands: createDefaultBrands(), finishCosts: createDefaultFinishCosts(),
  })
  // #1: Explicit user override wins for both Plinth & Clear Height
  assert.equal(rOvBase.items.find((i) => i.slNo === '1b').hM, 1.2)
  assert.equal(rOvBase.items.find((i) => i.slNo === '3d').hM, 3.6)

  // #8: Emulsion opening deduction matches Putty exactly when all rooms assigned
  assert.equal(rOvBase.items.find((i) => i.slNo === '6c').qtyMetric, rOvBase.items.find((i) => i.slNo === '6d').qtyMetric)

  // #9a: Kota Stone never prints 'undefined' or 'Kajaria'
  const kotaDesc = rOvBase.items.find((i) => i.slNo === '7.1').description
  assert.equal(kotaDesc.includes('undefined'), false)
  assert.equal(kotaDesc.includes('Kajaria'), false)
  assert.ok(kotaDesc.includes('Honed / Natural'))

  // #9c: UG Sump / Septic Tank excavation & PCC + toilet waterproofing exist
  assert.ok(rOvBase.items.some((i) => i.id === 'tanks:S1_exc'))
  assert.ok(rOvBase.items.some((i) => i.id === 'tanks:S1_pcc'))
  assert.ok(rOvBase.items.some((i) => i.id === 'tanks:ST1_exc'))
  assert.ok(rOvBase.items.some((i) => i.id === 'tanks:ST1_pcc'))
  assert.ok(rOvBase.items.some((i) => i.id === 'floor_0:7t_wp'))

  // #9b: Overriding BOQ Roof Slab qty updates BOM Cement live!
  const rOvSlab = computeStudioBoqReport({
    projectName: 'Audit Ov Slab', floorList: [floor], floorMetaMap: { floor_0: ovMeta },
    floorAnalysesMap: analyses, manualRoomsMap: { floor_0: rooms }, manualColumnsMap: { floor_0: cols },
    levels: levels275, openings: ops, tanks: createDefaultTankConfig(sizing), specs: specsKota,
    brands: createDefaultBrands(), finishCosts: createDefaultFinishCosts(),
    rowOverrides: { 'floor_0:3i': { qtyMetric: 100 } },
  })
  assert.ok(
    rOvSlab.bom.find((b) => b.category === 'Cement').qtyMetric >
    rOvBase.bom.find((b) => b.category === 'Cement').qtyMetric,
  )

  // #11: toPlanohubBoqItems preserves exact unrounded qty/rate (zero drift!) + metadata
  const pushed = toPlanohubBoqItems(rOvBase, 'imperial_ftin')
  const pushedSum = pushed.reduce((s, it) => s + it.qty * it.rate, 0)
  assert.ok(Math.abs(pushedSum - rOvBase.subTotal) < 0.05, `expected zero drift, got ${pushedSum - rOvBase.subTotal}`)
  assert.ok('formulaTrace' in pushed[0] && 'isEstimatedRebar' in pushed[0] && 'levels' in pushed[0] && 'structuralDesign' in pushed[0])

  // Builder read-only BOM helper produces populated material rows
  const builderBom = deriveBomFromBoqItems(pushed)
  assert.ok(builderBom.length >= 6)
})

test('classifyLayerName handles A-INTERNAL and DXF closed polylines, gate BOQ, space analysis & feature badges work end-to-end', () => {
  assert.equal(classifyLayerName('A-INTERNAL'), 'wall_int')
  assert.equal(classifyLayerName('INTERNAL'), 'wall_int')
  assert.equal(classifyLayerName('A-WALL-INT'), 'wall_int')
  assert.equal(classifyLayerName('PARTITION'), 'wall_int')
  assert.equal(classifyLayerName('PRINT-FRAME'), 'ignore')
  assert.equal(classifyLayerName('POINT-GRID'), 'ignore')
  assert.equal(classifyLayerName('MISC-CUSTOM'), 'ignore')

  const dxfAnalysis = {
    file: 'site-plan.dxf',
    wall_height_mm: 3050,
    walls: [
      { material: 'Brick', thickness_mm: 230, runs: [{ layer: 'A-WALL', net_length_mm: 28000, thickness_mm: 230 }] },
    ],
    columns: [{ count: 6, instances: [] }],
    openings: [],
    plan: {
      bounds: { minx: 0, miny: 0, maxx: 15000, maxy: 8500 },
      segments: [
        { x1: 0, y1: 0, x2: 12000, y2: 0, layer: 'C-COMPOUND' },
        { x1: 12000, y1: 0, x2: 15000, y2: 0, layer: 'C-GATE' },
      ],
      closed_polylines: [
        { layer: 'L-POOL', area_m2: 8.75, perimeter_m: 12, minx: 9000, miny: 1000, maxx: 12500, maxy: 3500 },
        { layer: 'L-LANDSCAPE', area_m2: 8.05, perimeter_m: 11.4, minx: 9000, miny: 4500, maxx: 12500, maxy: 6800 },
        { layer: 'CUSTOM-DRIVE', area_m2: 14.0, perimeter_m: 15, minx: 12800, miny: 1000, maxx: 14800, maxy: 8000 },
        { layer: 'L-PLANTER', area_m2: 1.5, perimeter_m: 6.0, minx: 1000, miny: 7800, maxx: 3500, maxy: 8400 },
      ],
    },
  }
  const layerRoles = { 'CUSTOM-DRIVE': 'driveway' }

  const site = extractDxfSiteMetrics(dxfAnalysis, layerRoles)
  assert.equal(site.poolAreaM2, 8.75)
  assert.equal(site.landscapeAreaM2, 8.05)
  assert.equal(site.drivewayAreaM2, 14)
  assert.equal(site.planterLenM, 6)
  assert.equal(site.gateLenM, 3)
  assert.equal(site.compoundSegLenM, 12)
  assert.equal(site.gateSegments.length, 1)

  const feats = detectFloorFeatures(dxfAnalysis, [], { hasStaircase: false }, layerRoles)
  assert.equal(feats.compound, true)
  assert.equal(feats.gate, true)
  assert.equal(feats.pool, true)
  assert.equal(feats.landscape, true)
  assert.equal(feats.driveway, true)
  assert.equal(feats.planter, true)
  assert.equal(feats.counter, false)
  assert.equal(feats.staircase, false)

  const analyses = { floor_0: { combined: dxfAnalysis } }
  const sizing = computeTankSizing([FLOORS[0]], FLOOR_META, analyses, {}, layerRoles)
  assert.equal(sizing.poolAreaM2, 8.75)
  assert.equal(sizing.landscapeAreaM2, 8.05)
  assert.equal(sizing.drivewayAreaM2, 14)
  assert.equal(sizing.planterLenM, 6)
  assert.equal(sizing.gateLenM, 3)

  const report = computeStudioBoqReport({
    projectName: 'Site DXF Test',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: {},
    layerRoles,
    levels: createDefaultLevels(),
    openings: [],
    tanks: createDefaultTankConfig(sizing),
    specs: createDefaultSpecs([]),
    brands: createDefaultBrands(),
    finishCosts: createDefaultFinishCosts(),
  })
  const gateItem = report.items.find((i) => i.slNo === 'G1')
  assert.ok(gateItem)
  assert.ok(gateItem.description.includes('MS Main Entry Gate'))
  assert.equal(gateItem.qtyMetric, Number((3 * 1.83).toFixed(2)))
  assert.ok(report.items.some((i) => i.slNo === 'CW1'))
  assert.ok(report.items.some((i) => i.slNo === 'SP1'))
  assert.ok(report.items.some((i) => i.slNo === 'DW1'))
  assert.ok(report.items.some((i) => i.slNo === 'LS1'))
  assert.ok(report.items.some((i) => i.slNo === 'PB1'))
})

test('zero-column DXF reports colCount=0 and IS 456 beam framing derives span-based plinth, roof & lintel depths', () => {
  const zeroColDxf = {
    file: 'no-cols.dxf',
    wall_height_mm: 3050,
    walls: [{ material: 'Brick', thickness_mm: 230, runs: [{ layer: 'A-WALL', net_length_mm: 20000, thickness_mm: 230 }] }],
    columns: [],
    openings: [],
    plan: { bounds: { minx: 0, miny: 0, maxx: 6000, maxy: 5000 }, segments: [], walls: [], columns: [], openings: [] },
  }
  const g0 = summarizeFloorGeometry(zeroColDxf, [], FLOOR_META.floor_0, {}, [])
  assert.equal(g0.colCount, 0)
  const missing = getFloorsMissingColumns([FLOORS[0]], FLOOR_META, { floor_0: { combined: zeroColDxf } }, {}, {}, {})
  assert.equal(missing.length, 1)
  assert.equal(missing[0].key, 'floor_0')

  // Adding explicit manual columns unblocks missing-column gate
  const explicitCols = [
    { id: 'c1', label: 'C1', xM: 0, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c2', label: 'C2', xM: 4.5, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c3', label: 'C3', xM: 9.0, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c4', label: 'C4', xM: 0, yM: 3.6, widthMm: 230, depthMm: 230 },
    { id: 'c5', label: 'C5', xM: 4.5, yM: 3.6, widthMm: 230, depthMm: 230 },
    { id: 'c6', label: 'C6', xM: 9.0, yM: 3.6, widthMm: 230, depthMm: 230 },
  ]
  const missingAfter = getFloorsMissingColumns([FLOORS[0]], FLOOR_META, { floor_0: { combined: zeroColDxf } }, {}, { floor_0: explicitCols }, {})
  assert.equal(missingAfter.length, 0)

  // Verify IS 456:2000 span-based beam depths (rounded up to 25 mm):
  // Horizontal row of 3 cols (4.5 m spans) => continuous => 4500/15 + 50 = 350 mm
  // Vertical col pair (3.6 m span) => simply supported => 3600/12 + 50 = 350 mm
  const framing = computeBeamFramingFromColumns({
    columns: explicitCols.map((c) => ({ x: c.xM * 1000, y: c.yM * 1000, w: c.widthMm, h: c.depthMm, id: c.label })),
    openings: [
      { id: 'o1', label: 'Window', widthM: 1.5, count: 2 },
      { id: 'o2', label: 'Wide Opening', widthM: 2.7, count: 1 },
    ],
    extWallMm: 230,
  })
  assert.equal(framing.roofBeams.length, 7) // 4 horizontal + 3 vertical
  assert.equal(framing.plinthBeams.length, 7)
  const horizBeam = framing.roofBeams.find((b) => b.gridAxis === 'X')
  assert.equal(horizBeam.isContinuous, true)
  assert.equal(horizBeam.depthMm, 350) // 4500/15 + 50 = 350
  const vertBeam = framing.roofBeams.find((b) => b.gridAxis === 'Y')
  assert.equal(vertBeam.isContinuous, false)
  assert.equal(vertBeam.depthMm, 350) // 3600/12 + 50 = 350
  const plinthHoriz = framing.plinthBeams.find((b) => b.gridAxis === 'X')
  assert.equal(plinthHoriz.depthMm, 300) // max(300, 4500/15=300) = 300
  const winLint = framing.lintelBeams.find((l) => l.label === 'Window')
  assert.equal(winLint.depthMm, 150) // max(150, 1500/12=125)
  const wideLint = framing.lintelBeams.find((l) => l.label === 'Wide Opening')
  assert.equal(wideLint.depthMm, 225) // ceil(2700/12 / 25)*25 = 225 mm!
  // Labels must NEVER expose auto-calculated depth when no override is set
  assert.equal(horizBeam.hasDepthOverride, false)
  assert.equal(horizBeam.label, horizBeam.id)
})

test('beam overrides, multi-flag drawn members (with masonry + plastering), and auto-depth UI suppression work end-to-end', () => {
  const cols = [
    { id: 'c1', label: 'C1', xM: 0, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c2', label: 'C2', xM: 4.5, yM: 0, widthMm: 230, depthMm: 230 },
    { id: 'c3', label: 'C3', xM: 0, yM: 3.6, widthMm: 230, depthMm: 230 },
    { id: 'c4', label: 'C4', xM: 4.5, yM: 3.6, widthMm: 230, depthMm: 230 },
  ]
  const dxfWithWall = {
    file: 'wall-override.dxf',
    wall_height_mm: 3050,
    walls: [
      {
        material: 'External Brick',
        thickness_mm: 230,
        runs: [
          { id: 'R1', x1: 0, y1: 0, x2: 4500, y2: 0, layer: 'A-WALL', thickness_mm: 230, net_length_mm: 4500 },
          { id: 'R2', x1: 0, y1: 3600, x2: 4500, y2: 3600, layer: 'A-WALL', thickness_mm: 230, net_length_mm: 4500 },
          { id: 'R3', x1: 0, y1: 0, x2: 0, y2: 3600, layer: 'A-WALL', thickness_mm: 230, net_length_mm: 3600 },
          { id: 'R4', x1: 4500, y1: 0, x2: 4500, y2: 3600, layer: 'A-WALL', thickness_mm: 230, net_length_mm: 3600 },
        ],
      },
    ],
    columns: [{ count: 4, instances: cols.map((c) => ({ id: c.label, x: c.xM * 1000, y: c.yM * 1000, w: c.widthMm, h: c.depthMm })) }],
    openings: [],
    plan: {
      bounds: { minx: 0, miny: 0, maxx: 4500, maxy: 3600 },
      segments: [],
      walls: [],
      columns: [],
      openings: [],
    },
  }
  const analyses = { floor_0: { combined: dxfWithWall } }
  const ops = [{ id: 'op1', floorKey: 'floor_0', type: 'window', label: 'W1', widthM: 1.5, heightM: 1.2, count: 1, x: 2250, y: 0 }]

  // Baseline report WITHOUT overrides — must NOT leak auto depths or IS 456!
  const baseReport = computeStudioBoqReport({
    projectName: 'No Override Check',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: {},
    manualColumnsMap: { floor_0: cols },
    openings: ops,
    tanks: createDefaultTankConfig(computeTankSizing([FLOORS[0]], FLOOR_META, analyses, {})),
    specs: createDefaultSpecs([]),
    brands: createDefaultBrands(),
    finishCosts: createDefaultFinishCosts(),
  })
  for (const slNo of ['3c', '3f', '3h']) {
    const row = baseReport.items.find((i) => i.slNo === slNo)
    assert.ok(row, `expected ${slNo}`)
    assert.equal(/IS 456/i.test(row.description), false)
    assert.equal(/IS 456/i.test(row.formulaTrace), false)
    assert.equal(/\d+\s*mm/i.test(row.description), false, `${slNo} must not expose auto depth mm: ${row.description}`)
    assert.equal(row.hM, null)
  }
  for (const schedRow of baseReport.structuralSchedules.beams) {
    assert.equal(/\d+×\d+|\d+\s*mm/i.test(schedRow.size), false, `schedule must not leak auto depth: ${schedRow.size}`)
  }

  // With wall override on R1 (450 roof, 400 plinth, 200 lintel) AND a 4m multi-flag drawn line!
  const drawnMember = {
    id: 'MM-1',
    x1: 0,
    y1: 1800,
    x2: 4000,
    y2: 1800,
    roofBeam: true,
    plinthBeam: true,
    lintelBeam: true,
    wall: true,
    roofDepthMm: 500,
    plinthDepthMm: 400,
    lintelDepthMm: '',
    beamWidthMm: 230,
    wallThicknessMm: 230,
    wallKind: 'external',
  }
  const ovReport = computeStudioBoqReport({
    projectName: 'Override & Drawn Member Check',
    floorList: [FLOORS[0]],
    floorMetaMap: FLOOR_META,
    floorAnalysesMap: analyses,
    manualRoomsMap: {},
    manualColumnsMap: { floor_0: cols },
    beamOverridesMap: { floor_0: { 'wall:R1': { roofDepthMm: 450, plinthDepthMm: 400, lintelDepthMm: 200 } } },
    manualMembersMap: { floor_0: [drawnMember] },
    openings: ops,
    tanks: createDefaultTankConfig(computeTankSizing([FLOORS[0]], FLOOR_META, analyses, {})),
    specs: createDefaultSpecs([]),
    brands: createDefaultBrands(),
    finishCosts: createDefaultFinishCosts(),
  })

  // Beam override applied & user override depths shown
  const ovRb = ovReport.beamFramingByFloor.floor_0.roofBeams.find((b) => b.y1 === 0 && b.y2 === 0 && !b.isManual)
  assert.equal(ovRb.hasDepthOverride, true)
  assert.equal(ovRb.depthMm, 450)
  assert.equal(ovRb.label, `${ovRb.id} · 450 mm`)

  const ovPb = ovReport.beamFramingByFloor.floor_0.plinthBeams.find((b) => b.y1 === 0 && b.y2 === 0 && !b.isManual)
  assert.equal(ovPb.depthMm, 400)

  const ovLint = ovReport.beamFramingByFloor.floor_0.lintelBeams.find((l) => l.openingId === 'op1')
  assert.equal(ovLint.hasDepthOverride, true)
  assert.equal(ovLint.depthMm, 200)

  // Drawn line added manual roof, plinth, and lintel beams
  assert.ok(ovReport.beamFramingByFloor.floor_0.roofBeams.some((b) => b.isManual && b.depthMm === 500))
  assert.ok(ovReport.beamFramingByFloor.floor_0.plinthBeams.some((b) => b.isManual && b.depthMm === 400))
  assert.ok(ovReport.beamFramingByFloor.floor_0.lintelBeams.some((l) => l.isManual && !l.hasDepthOverride))

  // Quantities strictly increased for RCC beams, masonry (5a), AND wall plastering (6a)!
  assert.ok(ovReport.items.find((i) => i.slNo === '3h').qtyMetric > baseReport.items.find((i) => i.slNo === '3h').qtyMetric)
  assert.ok(ovReport.items.find((i) => i.slNo === '3c').qtyMetric > baseReport.items.find((i) => i.slNo === '3c').qtyMetric)
  assert.ok(ovReport.items.find((i) => i.slNo === '3f').qtyMetric > baseReport.items.find((i) => i.slNo === '3f').qtyMetric)
  assert.ok(ovReport.items.find((i) => i.slNo === '5a').qtyMetric > baseReport.items.find((i) => i.slNo === '5a').qtyMetric)
  assert.ok(ovReport.items.find((i) => i.slNo === '6a').qtyMetric > baseReport.items.find((i) => i.slNo === '6a').qtyMetric)
  // User override depths appear explicitly in BOQ 3h description; auto lintel depth does NOT leak!
  assert.ok(ovReport.items.find((i) => i.slNo === '3h').description.includes('450'))
  assert.ok(ovReport.items.find((i) => i.slNo === '3h').description.includes('500'))
})
