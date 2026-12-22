import { mapDxfAnalysisToBoq } from './dxfToBoqMapper.js'

/**
 * Standard Basic Materials Rate List from the attached Abstract Estimate format (rows 325–346).
 * Rates and Source/Brand are intentionally left blank for the architect/tenderer.
 */
export const BASIC_MATERIAL_RATES = [
  { slNo: '1', description: '40 mm hard blue granite metal.', uom: 'Cft', rate: '', sourceBrand: '' },
  { slNo: '2', description: '20 mm hard blue granite metal.', uom: 'Cft', rate: '', sourceBrand: '' },
  { slNo: '3', description: '12 mm and below chips.', uom: 'Cft', rate: '', sourceBrand: '' },
  { slNo: '4', description: 'Size stones', uom: 'Each', rate: '', sourceBrand: '' },
  { slNo: '5', description: 'Soling stones', uom: 'Cft', rate: '', sourceBrand: '' },
  { slNo: '6', description: 'River sand.', uom: 'Cft', rate: '', sourceBrand: '' },
  { slNo: '7', description: 'Gravel.', uom: 'Cft', rate: '', sourceBrand: '' },
  { slNo: '8', description: 'Bricks (First class table moulded chamber burnt brick)', uom: 'Each', rate: '', sourceBrand: '' },
  { slNo: '9', description: 'Brick bats (Approx. 20 mm size).', uom: 'Cft', rate: '', sourceBrand: '' },
  { slNo: '10', description: 'Slaked lime.', uom: 'Cft', rate: '', sourceBrand: '' },
  { slNo: '11', description: 'Hydraulic pressed clay tiles (Size 9" x 9")', uom: 'Each', rate: '', sourceBrand: '' },
  { slNo: '12', description: 'Kottayam/Birla white cement.', uom: 'Kg', rate: '', sourceBrand: '' },
  { slNo: '13', description: 'Cement paint', uom: 'Kg', rate: '', sourceBrand: '' },
  { slNo: '14', description: 'Satin Enamel paint', uom: 'Litre', rate: '', sourceBrand: '' },
  { slNo: '15', description: 'Emulsion paint', uom: 'Litre', rate: '', sourceBrand: '' },
  { slNo: '16', description: 'Fibre mesh for plastering', uom: 'Sft', rate: '', sourceBrand: '' },
  { slNo: '17', description: 'Steel', uom: 'MT', rate: '', sourceBrand: '' },
  { slNo: '18', description: 'Cement', uom: 'Bags', rate: '', sourceBrand: '' },
]

function round2(n) {
  return Number(Number(n).toFixed(2))
}

function round3(n) {
  return Number(Number(n).toFixed(3))
}

function blankRow({ slNo, item, uom, stageName, heading1, heading2, metricReference = '—', imperialReference = '—' }) {
  return {
    slNo,
    item,
    qty: '',
    uom,
    rate: '',
    source: 'architect_standard',
    stageName,
    heading1,
    heading2,
    populatedFromDxf: false,
    metricReference,
    imperialReference,
  }
}

function populatedOrBlank({
  slNo,
  item,
  qty,
  uom,
  stageName,
  heading1,
  heading2,
  metricReference = '—',
  imperialReference = '—',
}) {
  const hasQty = qty != null && qty !== '' && Number.isFinite(Number(qty)) && Number(qty) > 0
  return {
    slNo,
    item,
    qty: hasQty ? Number(qty) : '',
    uom,
    rate: '',
    source: 'architect_standard',
    stageName,
    heading1,
    heading2,
    populatedFromDxf: hasQty,
    metricReference: hasQty ? metricReference : '—',
    imperialReference: hasQty ? imperialReference : '—',
  }
}

/**
 * Extracts DXF quantities mapped cleanly onto the Abstract Estimate template slots.
 */
function extractDxfQuantities(analysisResult, options = {}) {
  const mapped = mapDxfAnalysisToBoq(analysisResult, {
    targetSystem: options.targetSystem === 'metric_sor' ? 'metric_sor' : 'imperial_builder',
    stageName: options.stageName || 'Ground Floor',
    includeColumns: options.includeColumns !== false,
    includeOpenings: options.includeOpenings !== false,
  })

  const wallGroups = mapped.wallGroups || []
  let thickBrickVolFt3 = 0
  let thickBrickAreaSft = 0
  let thickBrickVolM3 = 0
  let thickBrickAreaSqm = 0

  let thinBrickVolFt3 = 0
  let thinBrickAreaSft = 0
  let thinBrickVolM3 = 0
  let thinBrickAreaSqm = 0

  const rcWallGroups = []

  for (const g of wallGroups) {
    if (g.netVolM3 <= 0) continue
    const isRc = /\b(rc|rcc|concrete)\b/i.test(String(g.material || ''))
    if (isRc) {
      rcWallGroups.push(g)
      continue
    }
    if (g.thicknessMm < 190) {
      thinBrickVolFt3 += g.netVolFt3
      thinBrickAreaSft += g.areaSft
      thinBrickVolM3 += g.netVolM3
      thinBrickAreaSqm += g.areaSqm
    } else {
      thickBrickVolFt3 += g.netVolFt3
      thickBrickAreaSft += g.areaSft
      thickBrickVolM3 += g.netVolM3
      thickBrickAreaSqm += g.areaSqm
    }
  }

  return {
    mapped,
    thickBrickVolFt3,
    thickBrickAreaSft,
    thickBrickVolM3,
    thickBrickAreaSqm,
    thinBrickVolFt3,
    thinBrickAreaSft,
    thinBrickVolM3,
    thinBrickAreaSqm,
    rcWallGroups,
    columnSummary: mapped.columnSummary || { totalCount: 0, totalVolumeM3: 0, totalVolumeFt3: 0 },
    openingSummary: mapped.openingSummary || {
      doorsCount: 0,
      windowsCount: 0,
      gatesCount: 0,
      ventsCount: 0,
      doorsAreaSqm: 0,
      doorsAreaSft: 0,
      windowsAreaSqm: 0,
      windowsAreaSft: 0,
    },
  }
}

function buildBasementTemplateRows(extracted, includeColumns, options = {}) {
  const label = options.displayFloorLabel || 'Basement'
  const stageA = label === 'Basement' ? 'Upto Basement' : `${label} — Upto Basement`
  const stageB = label === 'Basement' ? 'Above Basement' : `${label} — Above Basement`
  const {
    thickBrickVolFt3,
    thickBrickVolM3,
    thinBrickAreaSft,
    thinBrickAreaSqm,
    thinBrickVolM3,
    rcWallGroups,
    columnSummary,
    openingSummary,
  } = extracted

  const rows = [
    // Section A: Upto Basement
    blankRow({ slNo: 'A.1.a.i', item: "Earth excavation in all classes of soils for foundation basement — Excavation for Basement (Upto 5')", uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Earthwork' }),
    blankRow({ slNo: 'A.1.b.i', item: "Earth excavation in all classes of soils for foundation basement — Excavation for Column pits (Above 5')", uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Earthwork' }),
    blankRow({ slNo: 'A.2.a', item: 'Supply of approved earth — Basement Filling', uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Earth Filling' }),
    blankRow({ slNo: 'A.2.b', item: 'Supply of approved earth — Earth filling for Column pits', uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Earth Filling' }),
    blankRow({ slNo: 'A.2.c', item: 'Supply of approved earth — Sand bed for Footing 4" tk', uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Earth Filling' }),
    blankRow({ slNo: 'A.3.a', item: 'P.C.C 1:4:8 mix for foundation to 9" thk using hard blue granite metal of 40mm size', uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Plain Cement Concrete (PCC)' }),
    blankRow({ slNo: 'A.4.a', item: 'R.C.C 1:1.5:3 mix — Column footing 1st step', uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: 'A.4.b', item: 'R.C.C 1:1.5:3 mix — Column upto Basement', uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: 'A.4.c', item: 'R.C.C 1:1.5:3 mix — Plinth beam', uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: 'A.5.a', item: 'Brick work 9" thk wall in C.M 1:6 mix using best table moulded chamber bricks', uom: 'cft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Brick work' }),
    blankRow({ slNo: 'A.5.b', item: 'Brick on edge for Plinth beams in 1:6', uom: 'rft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Brick work' }),
    blankRow({ slNo: 'A.6.a', item: 'Wall plastering in C.M 1:5 mix (12mm thk) — Outter surface wall plastering', uom: 'sft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Plastering' }),
    blankRow({ slNo: 'A.7', item: 'Pest control using approved agencies', uom: 'sft', stageName: stageA, heading1: 'Upto Basement', heading2: 'Anti-Termite' }),
    blankRow({ slNo: 'A.8', item: 'Supplying, fabricating and fixing in position of Reinforcement steel for all RCC works (Upto Basement)', uom: 'MT', stageName: stageA, heading1: 'Upto Basement', heading2: 'Reinforcement Steel' }),

    // Section B: Above Basement
    blankRow({ slNo: 'B.1', item: 'P.C.C 1:4:8 mix for flooring to 5" thk using hard blue granite metal of 40mm size', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Plain Cement Concrete (PCC)' }),
    populatedOrBlank({
      slNo: 'B.2.a',
      item: includeColumns && columnSummary.totalCount > 0
        ? `R.C.C 1:1.5:3 mix — Column (${columnSummary.totalCount} nos)`
        : 'R.C.C 1:1.5:3 mix — Column',
      qty: includeColumns && columnSummary.totalVolumeFt3 > 0 ? round2(columnSummary.totalVolumeFt3) : '',
      uom: 'cft',
      stageName: stageB,
      heading1: 'Above Basement',
      heading2: 'RCC 1:1.5:3',
      metricReference: `${columnSummary.totalVolumeM3.toFixed(3)} m³`,
      imperialReference: `${columnSummary.totalVolumeFt3.toFixed(1)} ft³`,
    }),
    blankRow({ slNo: 'B.2.b', item: 'R.C.C 1:1.5:3 mix — Roof beam', uom: 'cft', stageName: stageB, heading1: 'Above Basement', heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: 'B.2.c', item: 'R.C.C 1:1.5:3 mix — Roof slab', uom: 'cft', stageName: stageB, heading1: 'Above Basement', heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: 'B.2.d', item: 'R.C.C 1:1.5:3 mix — Lintel beam', uom: 'cft', stageName: stageB, heading1: 'Above Basement', heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: 'B.2.e', item: 'R.C.C 1:1.5:3 mix — Flight slab for Staircase', uom: 'cft', stageName: stageB, heading1: 'Above Basement', heading2: 'RCC 1:1.5:3' }),
    populatedOrBlank({
      slNo: 'B.3.a',
      item: 'Brick work 9" thk wall in C.M 1:6 mix using best table moulded chamber bricks',
      qty: thickBrickVolFt3 > 0 ? round2(thickBrickVolFt3) : '',
      uom: 'cft',
      stageName: stageB,
      heading1: 'Above Basement',
      heading2: 'Brick work',
      metricReference: `${thickBrickVolM3.toFixed(3)} m³`,
      imperialReference: `${thickBrickVolFt3.toFixed(1)} ft³`,
    }),
  ]

  if (thinBrickAreaSft > 0) {
    rows.push(
      populatedOrBlank({
        slNo: 'B.3.b',
        item: 'Brick work 4.5" thk partition wall in C.M 1:6 mix using best table moulded chamber bricks',
        qty: round2(thinBrickAreaSft),
        uom: 'sft',
        stageName: stageB,
        heading1: 'Above Basement',
        heading2: 'Brick work',
        metricReference: `${thinBrickAreaSqm.toFixed(2)} m² (${thinBrickVolM3.toFixed(3)} m³)`,
        imperialReference: `${thinBrickAreaSft.toFixed(1)} ft²`,
      }),
    )
  }

  for (const rc of rcWallGroups) {
    rows.push(
      populatedOrBlank({
        slNo: 'B.2.f',
        item: `R.C.C 1:1.5:3 mix — ${rc.material} (${Math.round(rc.thicknessMm)} mm)`,
        qty: round2(rc.netVolFt3),
        uom: 'cft',
        stageName: stageB,
        heading1: 'Above Basement',
        heading2: 'RCC 1:1.5:3',
        metricReference: `${rc.netVolM3.toFixed(3)} m³`,
        imperialReference: `${rc.netVolFt3.toFixed(1)} ft³`,
      }),
    )
  }

  rows.push(
    blankRow({ slNo: 'B.4.a', item: 'Wall plastering in C.M 1:5 mix (12mm thk) — Inner surface wall plastering', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Wall Plastering' }),
    blankRow({ slNo: 'B.4.b', item: 'Wall plastering in C.M 1:5 mix (12mm thk) — Outter surface wall plastering', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Wall Plastering' }),
    blankRow({ slNo: 'B.5.a', item: 'Ceiling plastering in C.M 1:3 mix (12mm thk, sponge finish) — Ceiling plastering', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Ceiling Plastering' }),
    blankRow({ slNo: 'B.5.b', item: 'Ceiling plastering in C.M 1:3 mix (12mm thk, sponge finish) — Beams and Column plastering', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Ceiling Plastering' }),
    blankRow({ slNo: 'B.6', item: 'Providing white washing one coat with cement', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Painting & Putty' }),
    blankRow({ slNo: 'B.7', item: 'Providing JK putty two coats of the walls', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Painting & Putty' }),
    blankRow({ slNo: 'B.8', item: 'Providing JK putty two coats for the ceilings', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Painting & Putty' }),
    blankRow({ slNo: 'B.9', item: 'Applying two coats of emulsion paint over the putty surface', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Painting & Putty' }),
    blankRow({
      slNo: 'B.10',
      item: openingSummary.ventsCount > 0
        ? `Supply and Fixing of Jali Ventilator (${openingSummary.ventsCount} nos detected in DXF)`
        : 'Supply and Fixing of Jali Ventilator to required size with all necessary fitting',
      uom: 'sft',
      stageName: stageB,
      heading1: 'Above Basement',
      heading2: 'Ventilators & Cladding',
    }),
    blankRow({ slNo: 'B.11', item: 'Supply and Cladding of External wall stone (basic cost of tile @ Rs.160/Sft)', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Ventilators & Cladding' }),
    blankRow({ slNo: 'B.12', item: 'Supply and laying of De-Watered Cement Flooring', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Flooring' }),
    blankRow({ slNo: 'B.13', item: 'Supply and fixing of best quality Paver stone (basic cost @ Rs.90/Sft)', uom: 'sft', stageName: stageB, heading1: 'Above Basement', heading2: 'Flooring' }),
    blankRow({ slNo: 'B.14', item: 'Supplying, fabricating and fixing in position of Reinforcement steel for all RCC works (Above Basement)', uom: 'MT', stageName: stageB, heading1: 'Above Basement', heading2: 'Reinforcement Steel' }),
    blankRow({ slNo: 'B.O.1', item: 'Plumbing work complete', uom: 'sft', stageName: stageB, heading1: 'Above Basement — Others', heading2: 'Services' }),
    blankRow({ slNo: 'B.O.2', item: 'Electrical work complete', uom: 'sft', stageName: stageB, heading1: 'Above Basement — Others', heading2: 'Services' }),
    blankRow({ slNo: 'B.O.3', item: 'Supplying and fixing in position of Handrails', uom: 'sft', stageName: stageB, heading1: 'Above Basement — Others', heading2: 'Services' }),
  )

  return rows
}

function buildStandardFloorTemplateRows(extracted, { stageName, targetSystem, includeColumns, includeOpenings, sectionCode: sectionCodeOverride, isTopFloor: isTopFloorOverride }) {
  const isMetric = targetSystem === 'metric_sor'
  const isGround = stageName === 'Ground Floor'
  const isTopFloor =
    typeof isTopFloorOverride === 'boolean'
      ? isTopFloorOverride
      : stageName === 'Third Floor' || stageName === 'Terrace'
  const sectionCode =
    sectionCodeOverride ||
    (stageName === 'Ground Floor'
      ? 'C'
      : stageName === 'First Floor'
        ? 'D'
        : stageName === 'Second Floor'
          ? 'E'
          : 'F')

  const {
    thickBrickAreaSft,
    thickBrickAreaSqm,
    thickBrickVolM3,
    thickBrickVolFt3,
    thinBrickAreaSft,
    thinBrickAreaSqm,
    thinBrickVolM3,
    thinBrickVolFt3,
    rcWallGroups,
    columnSummary,
    openingSummary,
  } = extracted

  const volUom = isMetric ? 'cum' : 'cft'
  const areaUom = isMetric ? 'sqm' : 'sft'

  const rows = [
    populatedOrBlank({
      slNo: `${sectionCode}.1.a`,
      item: includeColumns && columnSummary.totalCount > 0
        ? `R.C.C 1:1.5:3 mix — Column (${columnSummary.totalCount} nos)`
        : 'R.C.C 1:1.5:3 mix — Column',
      qty: includeColumns && columnSummary.totalVolumeM3 > 0
        ? isMetric ? round3(columnSummary.totalVolumeM3) : round2(columnSummary.totalVolumeFt3)
        : '',
      uom: volUom,
      stageName,
      heading1: stageName,
      heading2: 'RCC 1:1.5:3',
      metricReference: `${columnSummary.totalVolumeM3.toFixed(3)} m³`,
      imperialReference: `${columnSummary.totalVolumeFt3.toFixed(1)} ft³`,
    }),
    blankRow({ slNo: `${sectionCode}.1.b`, item: 'R.C.C 1:1.5:3 mix — Roof beam', uom: volUom, stageName, heading1: stageName, heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: `${sectionCode}.1.c`, item: 'R.C.C 1:1.5:3 mix — Roof slab', uom: volUom, stageName, heading1: stageName, heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: `${sectionCode}.1.d`, item: 'R.C.C 1:1.5:3 mix — Lintel beam', uom: volUom, stageName, heading1: stageName, heading2: 'RCC 1:1.5:3' }),
    blankRow({ slNo: `${sectionCode}.1.e`, item: 'R.C.C 1:1.5:3 mix — Flight slab for Staircase', uom: volUom, stageName, heading1: stageName, heading2: 'RCC 1:1.5:3' }),
  ]

  for (const rc of rcWallGroups) {
    rows.push(
      populatedOrBlank({
        slNo: `${sectionCode}.1.f`,
        item: `R.C.C 1:1.5:3 mix — ${rc.material} (${Math.round(rc.thicknessMm)} mm)`,
        qty: isMetric ? round3(rc.netVolM3) : round2(rc.netVolFt3),
        uom: volUom,
        stageName,
        heading1: stageName,
        heading2: 'RCC 1:1.5:3',
        metricReference: `${rc.netVolM3.toFixed(3)} m³`,
        imperialReference: `${rc.netVolFt3.toFixed(1)} ft³`,
      }),
    )
  }

  rows.push(
    populatedOrBlank({
      slNo: `${sectionCode}.2.a`,
      item: 'Brick work 9" thk wall in C.M 1:6 mix using best table moulded chamber bricks',
      qty: thickBrickAreaSft > 0
        ? isMetric ? round3(thickBrickVolM3) : round2(thickBrickAreaSft)
        : '',
      uom: isMetric ? 'cum' : 'sft',
      stageName,
      heading1: stageName,
      heading2: 'Brick Work',
      metricReference: `${thickBrickAreaSqm.toFixed(2)} m² (${thickBrickVolM3.toFixed(3)} m³)`,
      imperialReference: `${thickBrickAreaSft.toFixed(1)} ft² (${thickBrickVolFt3.toFixed(1)} ft³)`,
    }),
    populatedOrBlank({
      slNo: `${sectionCode}.2.b`,
      item: 'Brick work 4.5" thk wall in C.M 1:6 mix using best table moulded chamber bricks',
      qty: thinBrickAreaSft > 0
        ? isMetric ? round3(thinBrickVolM3) : round2(thinBrickAreaSft)
        : '',
      uom: isMetric ? 'cum' : 'sft',
      stageName,
      heading1: stageName,
      heading2: 'Brick Work',
      metricReference: `${thinBrickAreaSqm.toFixed(2)} m² (${thinBrickVolM3.toFixed(3)} m³)`,
      imperialReference: `${thinBrickAreaSft.toFixed(1)} ft² (${thinBrickVolFt3.toFixed(1)} ft³)`,
    }),
    blankRow({ slNo: `${sectionCode}.3`, item: 'Supply and fixing of 12mm thick toughened glass partition with patch fittings', uom: areaUom, stageName, heading1: stageName, heading2: 'Partitions' }),
    blankRow({ slNo: `${sectionCode}.4.a`, item: 'Wall plastering in C.M 1:5 mix (12mm thk) — Inner surface wall plastering', uom: areaUom, stageName, heading1: stageName, heading2: 'Wall Plastering' }),
    blankRow({ slNo: `${sectionCode}.4.b`, item: 'Wall plastering in C.M 1:5 mix (12mm thk) — Outter surface wall plastering', uom: areaUom, stageName, heading1: stageName, heading2: 'Wall Plastering' }),
    blankRow({ slNo: `${sectionCode}.5.a`, item: 'Ceiling plastering in C.M 1:3 mix (12mm thk, sponge finish) — Ceiling plastering', uom: areaUom, stageName, heading1: stageName, heading2: 'Ceiling Plastering' }),
    blankRow({ slNo: `${sectionCode}.5.b`, item: 'Ceiling plastering in C.M 1:3 mix (12mm thk, sponge finish) — Beams and Column plastering', uom: areaUom, stageName, heading1: stageName, heading2: 'Ceiling Plastering' }),
    blankRow({ slNo: `${sectionCode}.6`, item: 'Providing white washing one coat with cement', uom: areaUom, stageName, heading1: stageName, heading2: 'Painting & Putty' }),
    blankRow({ slNo: `${sectionCode}.7`, item: 'Providing JK putty two coats of the walls', uom: areaUom, stageName, heading1: stageName, heading2: 'Painting & Putty' }),
    blankRow({ slNo: `${sectionCode}.8`, item: 'Providing JK putty two coats for the ceilings', uom: areaUom, stageName, heading1: stageName, heading2: 'Painting & Putty' }),
    blankRow({ slNo: `${sectionCode}.9`, item: 'Applying two coats of emulsion paint over the putty surface', uom: areaUom, stageName, heading1: stageName, heading2: 'Painting & Putty' }),
    populatedOrBlank({
      slNo: `${sectionCode}.10`,
      item: isGround
        ? includeOpenings && openingSummary.doorsCount > 0
          ? `Supply and Fixing of Doors (${openingSummary.doorsCount} nos — Glass / Flush doors with frames & fittings)`
          : 'Supply and Fixing of Glass doors to required size with outer frames & fittings'
        : includeOpenings && openingSummary.doorsCount > 0
          ? `40mm Flush door finished with 1mm Laminate and 12mm hardwood beading (${openingSummary.doorsCount} nos)`
          : '40mm Flush door finished with 1mm Laminate and 12mm hardwood beading on all sides',
      qty: includeOpenings && openingSummary.doorsAreaSqm > 0
        ? isMetric ? round2(openingSummary.doorsAreaSqm) : round2(openingSummary.doorsAreaSft)
        : '',
      uom: areaUom,
      stageName,
      heading1: stageName,
      heading2: 'Doors',
      metricReference: `${openingSummary.doorsAreaSqm.toFixed(2)} m² (${openingSummary.doorsCount} nos)`,
      imperialReference: `${openingSummary.doorsAreaSft.toFixed(1)} ft² (${openingSummary.doorsCount} nos)`,
    }),
    populatedOrBlank({
      slNo: `${sectionCode}.11`,
      item: includeOpenings && openingSummary.windowsCount > 0
        ? `Supply and Fixing of Fixed with 3/4, top openable UPVC windows (${openingSummary.windowsCount} nos)`
        : 'Supply and Fixing of Fixed with 3/4, top openable UPVC windows to required size with outer frames',
      qty: includeOpenings && openingSummary.windowsAreaSqm > 0
        ? isMetric ? round2(openingSummary.windowsAreaSqm) : round2(openingSummary.windowsAreaSft)
        : '',
      uom: areaUom,
      stageName,
      heading1: stageName,
      heading2: 'Windows',
      metricReference: `${openingSummary.windowsAreaSqm.toFixed(2)} m² (${openingSummary.windowsCount} nos)`,
      imperialReference: `${openingSummary.windowsAreaSft.toFixed(1)} ft² (${openingSummary.windowsCount} nos)`,
    }),
    blankRow({ slNo: `${sectionCode}.12`, item: 'Supply and Cladding of External wall stone (basic cost of tile @ Rs.160/Sft)', uom: areaUom, stageName, heading1: stageName, heading2: 'Cladding' }),
    blankRow({ slNo: `${sectionCode}.13.a`, item: 'Flooring — Vitrified ceramic floor tiles (basic cost of tile @ Rs.250/Sft)', uom: areaUom, stageName, heading1: stageName, heading2: 'Flooring' }),
    blankRow({ slNo: `${sectionCode}.13.b`, item: 'Flooring — 3/4" tk leather finished Granite floor slabs (basic cost @ Rs.220/Sft)', uom: areaUom, stageName, heading1: stageName, heading2: 'Flooring' }),
    blankRow({ slNo: `${sectionCode}.14`, item: 'Supply and Fixing of 3" ht skirting tile same as floor tiles (basic cost @ Rs.250/Sft)', uom: areaUom, stageName, heading1: stageName, heading2: 'Flooring' }),
  )

  if (isTopFloor) {
    rows.push(
      blankRow({ slNo: `${sectionCode}.15`, item: 'Weathering course using brick jelly with lime mortar and pressed clay tile', uom: areaUom, stageName, heading1: stageName, heading2: 'Terrace Protection' }),
      blankRow({ slNo: `${sectionCode}.16`, item: 'Terrace Water Proofing', uom: areaUom, stageName, heading1: stageName, heading2: 'Terrace Protection' }),
    )
  }

  rows.push(
    blankRow({ slNo: isTopFloor ? `${sectionCode}.17` : `${sectionCode}.15`, item: 'Supplying, fabricating and fixing in position of reinforcement steel for all RCC works', uom: 'MT', stageName, heading1: stageName, heading2: 'Reinforcement Steel' }),
  )

  if (!isGround) {
    rows.push(
      blankRow({ slNo: `${sectionCode}.O.1`, item: 'False ceiling for common areas — 12mm Gypsum board (Saint Gobain Gyproc)', uom: areaUom, stageName, heading1: `${stageName} — Others`, heading2: 'False Ceiling' }),
    )
  }

  rows.push(
    blankRow({ slNo: `${sectionCode}.O.2`, item: 'Plumbing work complete', uom: areaUom, stageName, heading1: `${stageName} — Others`, heading2: 'Services' }),
    blankRow({ slNo: `${sectionCode}.O.3`, item: 'Electrical work complete', uom: areaUom, stageName, heading1: `${stageName} — Others`, heading2: 'Services' }),
    blankRow({ slNo: `${sectionCode}.O.4`, item: 'Supplying and fixing in position of Handrails', uom: areaUom, stageName, heading1: `${stageName} — Others`, heading2: 'Services' }),
  )

  return rows
}

function buildMiscellaneousTemplateRows() {
  const stage = 'Miscellaneous'
  return [
    // UG Sump
    blankRow({ slNo: 'G.UG.1.a', item: 'UG Sump — Earth excavation: Filling Soil & Soft Clay', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.1.b', item: 'UG Sump — Earth excavation: Kankar soil', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.2', item: 'UG Sump — P.C.C 1:4:8 mix for foundation to 6" thk', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.3.a', item: 'UG Sump — R.C.C 1:1.5:3 Flooring concrete', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.3.b', item: 'UG Sump — R.C.C 1:1.5:3 Wall', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.3.c', item: 'UG Sump — R.C.C 1:1.5:3 Covering slab', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.3.d', item: 'UG Sump — 3" thk Brick on Edge for RCC wall', uom: 'rft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.4.a', item: 'UG Sump — Wall plastering C.M 1:5 (12mm) Inner Side walls', uom: 'sft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.5', item: 'UG Sump — 3" thk Ellis pattern', uom: 'sft', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),
    blankRow({ slNo: 'G.UG.6', item: 'UG Sump — Reinforcement steel for all RCC works', uom: 'MT', stageName: stage, heading1: 'Miscellaneous', heading2: 'UG Sump' }),

    // Septic Tank
    blankRow({ slNo: 'G.ST.1.a', item: 'Septic Tank — Earth excavation: Filling Soil & Soft Clay', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.1.b', item: 'Septic Tank — Earth excavation: Kankar soil', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.2', item: 'Septic Tank — P.C.C 1:4:8 mix for foundation to 6" thk', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.3.a', item: 'Septic Tank — R.C.C 1:1.5:3 Flooring concrete', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.3.b', item: 'Septic Tank — R.C.C 1:1.5:3 Wall', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.3.c', item: 'Septic Tank — R.C.C 1:1.5:3 Covering slab', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.3.d', item: 'Septic Tank — 3" thk Brick on Edge for RCC wall', uom: 'rft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.4.a', item: 'Septic Tank — Wall plastering C.M 1:5 (12mm) Inner Side walls', uom: 'sft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.5', item: 'Septic Tank — 3" thk Ellis pattern', uom: 'sft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),
    blankRow({ slNo: 'G.ST.6', item: 'Septic Tank — Reinforcement steel for all RCC works', uom: 'MT', stageName: stage, heading1: 'Miscellaneous', heading2: 'Septic Tank' }),

    // Over Head Tank
    blankRow({ slNo: 'G.OHT.1.a', item: 'Over Head Tank — R.C.C 1:1.5:3 wall', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Over Head Tank' }),
    blankRow({ slNo: 'G.OHT.1.b', item: 'Over Head Tank — R.C.C 1:1.5:3 Slab 6" thk', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Over Head Tank' }),
    blankRow({ slNo: 'G.OHT.1.c', item: 'Over Head Tank — R.C.C 1:1.5:3 Covering slab', uom: 'cft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Over Head Tank' }),
    blankRow({ slNo: 'G.OHT.2', item: 'Over Head Tank — 3" thk ellis pattern', uom: 'sft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Over Head Tank' }),
    blankRow({ slNo: 'G.OHT.3.a', item: 'Over Head Tank — Wall plastering C.M 1:5 (12mm) Inner surface', uom: 'sft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Over Head Tank' }),
    blankRow({ slNo: 'G.OHT.3.b', item: 'Over Head Tank — Wall plastering C.M 1:5 (12mm) Outter surface', uom: 'sft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Over Head Tank' }),
    blankRow({ slNo: 'G.OHT.4', item: 'Over Head Tank — White washing one coat with cement', uom: 'sft', stageName: stage, heading1: 'Miscellaneous', heading2: 'Over Head Tank' }),
    blankRow({ slNo: 'G.OHT.5', item: 'Over Head Tank — Reinforcement steel for all RCC works', uom: 'MT', stageName: stage, heading1: 'Miscellaneous', heading2: 'Over Head Tank' }),

    // Elevator
    blankRow({ slNo: 'G.EL.1', item: 'Elevator — Supply and Fixing (Kone Machine Roomless of Capacity 10 Persons)', uom: 'no', stageName: stage, heading1: 'Miscellaneous', heading2: 'Elevator' }),
  ]
}

/**
 * Generates an Abstract Estimate BOQ payload from a DXF-Measure `/analyze` result:
 * populates every field derivable from DXF geometry and leaves all other template fields
 * blank (`qty: ''`) for the architect to fill in as required.
 */
export function buildAbstractEstimateBoqItems(analysisResult, options = {}) {
  const stageName = String(options.stageName || 'Ground Floor').trim() || 'Ground Floor'
  const targetSystem = options.targetSystem === 'metric_sor' ? 'metric_sor' : 'imperial_builder'
  const includeColumns = options.includeColumns !== false
  const includeOpenings = options.includeOpenings !== false
  const includeMiscellaneous = options.includeMiscellaneous !== false

  const extracted = extractDxfQuantities(analysisResult, {
    stageName,
    targetSystem,
    includeColumns,
    includeOpenings,
  })

  const floorRows =
    stageName === 'Basement'
      ? buildBasementTemplateRows(extracted, includeColumns, {
          displayFloorLabel: options.displayFloorLabel,
        })
      : buildStandardFloorTemplateRows(extracted, {
          stageName,
          targetSystem,
          includeColumns,
          includeOpenings,
          sectionCode: options.sectionCode,
          isTopFloor: options.isTopFloor,
        })

  const previewRows = includeMiscellaneous
    ? [...floorRows, ...buildMiscellaneousTemplateRows()]
    : floorRows

  const items = previewRows.map(
    ({ slNo, item, qty, uom, rate, source, stageName: stage, heading1, heading2, populatedFromDxf }) => ({
      slNo,
      item,
      qty,
      uom,
      rate,
      source,
      stageName: stage,
      heading1,
      heading2,
      populatedFromDxf: Boolean(populatedFromDxf),
    }),
  )

  const populatedCount = previewRows.filter((r) => r.populatedFromDxf).length
  const blankCount = previewRows.length - populatedCount

  return {
    file: extracted.mapped.file,
    targetSystem: 'abstract_estimate',
    stageName,
    populatedCount,
    blankCount,
    previewRows,
    items,
    basicMaterialRates: BASIC_MATERIAL_RATES,
  }
}
