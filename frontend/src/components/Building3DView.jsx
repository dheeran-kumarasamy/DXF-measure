import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Camera, Layers, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { useWorkspacePreferences } from '../platform/context/WorkspacePreferencesContext.jsx'
import { deriveLevelMetrics, SITE_ELEMENT_TYPES, classifyLayerName } from '../platform/bridge/boqStudioEngine.js'

const LAYER_KEYS = [
  { key: 'footings', label: 'Footings' },
  { key: 'frame', label: 'Frame' },
  { key: 'walls', label: 'Walls' },
  { key: 'openings', label: 'Doors/Win' },
  { key: 'site', label: 'Site' },
  { key: 'roof', label: 'Roof' },
]

function shadeHex(hex, factor) {
  const clean = hex.replace('#', '')
  const r = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor)))
  const g = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor)))
  const b = Math.min(255, Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor)))
  return `rgb(${r},${g},${b})`
}

function makeRotatedBoxFaces(cx, cy, w, d, rotDeg, z0, z1, baseHex, stroke, alpha, label, layer) {
  const rad = (Number(rotDeg || 0) * Math.PI) / 180
  if (Math.abs(rad) < 0.01) {
    return makeBoxFaces(cx - w / 2, cy - d / 2, z0, cx + w / 2, cy + d / 2, z1, baseHex, stroke, alpha, label, layer)
  }
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const hw = w / 2
  const hd = d / 2
  const rotPt = (dx, dy, z) => [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos, z]
  const v = [
    rotPt(-hw, -hd, z0), rotPt(hw, -hd, z0), rotPt(hw, hd, z0), rotPt(-hw, hd, z0),
    rotPt(-hw, -hd, z1), rotPt(hw, -hd, z1), rotPt(hw, hd, z1), rotPt(-hw, hd, z1),
  ]
  const defs = [
    { idx: [4, 5, 6, 7], shade: 1.08 },
    { idx: [0, 3, 2, 1], shade: 0.70 },
    { idx: [0, 1, 5, 4], shade: 0.90 },
    { idx: [2, 3, 7, 6], shade: 0.84 },
    { idx: [1, 2, 6, 5], shade: 0.78 },
    { idx: [3, 0, 4, 7], shade: 0.96 },
  ]
  return defs.map((df) => ({ pts: df.idx.map((i) => v[i]), fill: shadeHex(baseHex, df.shade), stroke, alpha, label, layer }))
}

function rectsOverlap(ax0, ay0, ax1, ay1, bx0, by0, bx1, by1, pad = 200) {
  return ax0 - pad < bx1 && ax1 + pad > bx0 && ay0 - pad < by1 && ay1 + pad > by0
}

function makeBoxFaces(x0, y0, z0, x1, y1, z1, baseHex, stroke, alpha, label, layer) {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ]
  const defs = [
    { idx: [4, 5, 6, 7], shade: 1.08 }, // top
    { idx: [0, 3, 2, 1], shade: 0.70 }, // bottom
    { idx: [0, 1, 5, 4], shade: 0.90 }, // south
    { idx: [2, 3, 7, 6], shade: 0.84 }, // north
    { idx: [1, 2, 6, 5], shade: 0.78 }, // east
    { idx: [3, 0, 4, 7], shade: 0.96 }, // west
  ]
  return defs.map((d) => ({
    pts: d.idx.map((i) => v[i]),
    fill: shadeHex(baseHex, d.shade),
    stroke,
    alpha,
    label,
    layer,
  }))
}

/**
 * Upgraded zero-dependency solid/flat-shaded HTML5 Canvas 3D building renderer.
 * Features: depth-sorted faces, directional shading, ground grid, elevation markers,
 * hover tooltips, PNG snapshot, 6 layer toggles, Explode, X-Ray, Iso/Front/Side/Top,
 * Shift+Drag pan, drag-to-orbit, and non-passive scroll zoom.
 * Renders Isolated/Raft/Pile foundations, columns, plinth/lintel/roof beams, stepped walls,
 * openings, open lower-terrace parapet, collision-free UG Sump, Septic Tank, OHT, Stairs & Site!
 */
export default function Building3DView({
  floors = [],
  levels = null,
  structuralDesign = null,
  tanks = null,
  layerRoles = {},
  className = '',
}) {
  const { theme } = useWorkspacePreferences()
  const isDark = theme === 'dark'

  const [yaw, setYaw] = useState(0.66)
  const [pitch, setPitch] = useState(0.46)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [explode, setExplode] = useState(false)
  const [xray, setXray] = useState(false)
  const [vis, setVis] = useState({ footings: true, frame: true, walls: true, openings: true, site: true, roof: true })
  const [hoverLabel, setHoverLabel] = useState('')
  const [canvasSize, setCanvasSize] = useState({ w: 560, h: 330 })

  const canvasRef = useRef(null)
  const dragRef = useRef(null)
  const hitPolysRef = useRef([])

  const lv = useMemo(() => deriveLevelMetrics(levels || {}), [levels])

  useEffect(() => {
    const el = canvasRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const update = () => {
      const w = Math.max(240, Math.round(el.clientWidth || 560))
      const h = Math.max(200, Math.round(el.clientHeight || 330))
      setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      e.preventDefault()
      e.stopPropagation()
      const factor = e.deltaY < 0 ? 1.12 : 0.89
      setZoom((z) => Math.max(0.35, Math.min(4.0, z * factor)))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const scene = useMemo(() => {
    const valid = floors.filter((f) => f && f.bounds && f.bounds.maxx > f.bounds.minx && f.bounds.maxy > f.bounds.miny)
    if (!valid.length) return null

    const minX = Math.min(...valid.map((f) => f.bounds.minx))
    const maxX = Math.max(...valid.map((f) => f.bounds.maxx))
    const minY = Math.min(...valid.map((f) => f.bounds.miny))
    const maxY = Math.max(...valid.map((f) => f.bounds.maxy))
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const span = Math.max(maxX - minX, maxY - minY, 2000)

    const faces = []
    const markers = []
    const slabThk = Math.max(100, lv.slabThicknessM * 1000)
    const plinthH = lv.plinthHeightM * 1000
    const excD = lv.excavationDepthM * 1000
    const pccD = lv.footingPccM * 1000
    const ftgD = lv.footingDepthM * 1000
    const parapetH = lv.parapetHeightM * 1000
    const colW = (structuralDesign?.colWidthMm || 230)
    const colD = (structuralDesign?.colDepthMm || 230)
    const stroke = isDark ? 'rgba(15,23,42,0.65)' : 'rgba(30,41,59,0.35)'
    const wallAlpha = xray ? 0.25 : 0.92
    const slabAlpha = xray ? 0.28 : 0.94

    // Ground grid lines (EGL = 0)
    const pad = span * 0.45
    const gridLines = []
    const gStep = Math.max(1500, Math.round(span / 6 / 500) * 500)
    for (let gx = minX - pad; gx <= maxX + pad; gx += gStep) {
      gridLines.push([[gx, minY - pad, 0], [gx, maxY + pad, 0]])
    }
    for (let gy = minY - pad; gy <= maxY + pad; gy += gStep) {
      gridLines.push([[minX - pad, gy, 0], [maxX + pad, gy, 0]])
    }

    const baseFloor = valid[0]
    const b0 = baseFloor.buildingBounds || baseFloor.bounds
    const gapMm = explode ? span * 0.42 : 0

    // Sub-ground Foundations (differentiated Isolated / Raft / Pile!)
    if (vis.footings) {
      const fType = structuralDesign?.foundationType || 'Isolated Footing'
      if (fType === 'Raft / Mat Foundation') {
        const off = 450
        const zBot = -excD + lv.sandCushionM * 1000
        faces.push(...makeBoxFaces(b0.minx - off, b0.miny - off, zBot, b0.maxx + off, b0.maxy + off, zBot + pccD, '#94a3b8', stroke, 0.9, 'Raft PCC Bed', 'footings'))
        faces.push(...makeBoxFaces(b0.minx - off, b0.miny - off, zBot + pccD, b0.maxx + off, b0.maxy + off, zBot + pccD + (structuralDesign?.raftThicknessM || 0.45) * 1000, '#64748b', stroke, 0.92, `Raft Mat ${Math.round((structuralDesign?.raftThicknessM || 0.45) * 1000)}mm`, 'footings'))
      } else {
        const cols = (baseFloor.columns || []).slice(0, 400)
        const fl = ((structuralDesign?.footingLengthM || 1.35) * 1000) / 2
        const fw = ((structuralDesign?.footingWidthM || 1.35) * 1000) / 2
        cols.forEach((c, idx) => {
          const x = c.cx ?? c.x ?? b0.minx
          const y = c.cy ?? c.y ?? b0.miny
          const zSand = -excD + lv.sandCushionM * 1000
          if (fType === 'Pile Foundation') {
            const cap = ((structuralDesign?.pileCapSizeM || 1.35) * 1000) / 2
            faces.push(...makeBoxFaces(x - cap - 100, y - cap - 100, zSand, x + cap + 100, y + cap + 100, zSand + pccD, '#cbd5e1', stroke, 0.85, `Pile Cap PCC ${c.id || idx + 1}`, 'footings'))
            faces.push(...makeBoxFaces(x - cap, y - cap, zSand + pccD, x + cap, y + cap, zSand + pccD + ftgD, '#64748b', stroke, 0.92, `Pile Cap ${c.id || idx + 1}`, 'footings'))
            const pileLen = Math.min(4000, Math.max(1800, Number(structuralDesign?.pileDepthM || 6) * 350))
            faces.push(...makeBoxFaces(x - cap * 0.55, y - 180, zSand - pileLen, x - cap * 0.15, y + 180, zSand, '#475569', stroke, 0.9, 'Bored Pile Shaft', 'footings'))
            faces.push(...makeBoxFaces(x + cap * 0.15, y - 180, zSand - pileLen, x + cap * 0.55, y + 180, zSand, '#475569', stroke, 0.9, 'Bored Pile Shaft', 'footings'))
          } else {
            faces.push(...makeBoxFaces(x - fl - 100, y - fw - 100, zSand, x + fl + 100, y + fw + 100, zSand + pccD, '#cbd5e1', stroke, 0.85, `Footing PCC ${c.id || idx + 1}`, 'footings'))
            faces.push(...makeBoxFaces(x - fl, y - fw, zSand + pccD, x + fl, y + fw, zSand + pccD + ftgD, '#64748b', stroke, 0.92, `Footing ${c.id || idx + 1} (${Math.round(fl * 2)}×${Math.round(fw * 2)})`, 'footings'))
          }
          faces.push(...makeRotatedBoxFaces(x, y, colW, colD, c.rot || 0, zSand + pccD + ftgD, plinthH, '#f97316', stroke, 0.95, `Column Below Plinth ${c.id || idx + 1}`, 'frame'))
        })
      }
    }

    // Collision-free UG Sump & Septic Tank avoiding site elements!
    if (vis.site && tanks) {
      const siteObstacles = [
        ...(baseFloor.rooms || []).filter((rm) => SITE_ELEMENT_TYPES.has(rm.type)).map((rm) => ({ x0: rm.x, y0: rm.y, x1: rm.x + rm.w, y1: rm.y + rm.h })),
        ...(baseFloor.closedPolylines || []).map((pl) => ({ x0: pl.minx || 0, y0: pl.miny || 0, x1: pl.maxx || 0, y1: pl.maxy || 0 })),
      ]
      const placeTankClear = (baseX, baseY, l, w, stepX, stepY) => {
        let tx = baseX
        let ty = baseY
        for (let attempt = 0; attempt < 6; attempt++) {
          const hit = siteObstacles.some((ob) => rectsOverlap(tx, ty, tx + l, ty + w, ob.x0, ob.y0, ob.x1, ob.y1))
          if (!hit) break
          tx += stepX
          ty += stepY
        }
        return [tx, ty]
      }
      if (tanks.includeUgSump) {
        const sL = (tanks.sumpDims?.lM || 2.1) * 1000
        const sW = (tanks.sumpDims?.wM || 1.6) * 1000
        const sH = (tanks.sumpDims?.hM || 1.6) * 1000
        const [sx, sy] = placeTankClear(b0.minx - sL - 1200, b0.miny, sL, sW, -sL - 600, 0)
        faces.push(...makeBoxFaces(sx, sy, -sH, sx + sL, sy + sW, 60, '#0284c7', '#0369a1', 0.62, `UG Sump (${tanks.ugSumpL} L)`, 'site'))
      }
      if (tanks.includeSepticTank) {
        const pL = (tanks.septicDims?.lM || 1.9) * 1000
        const pW = (tanks.septicDims?.wM || 1.4) * 1000
        const pH = (tanks.septicDims?.hM || 1.4) * 1000
        const [px, py] = placeTankClear(b0.maxx + 1200, b0.maxy - pW, pL, pW, pL + 600, 0)
        faces.push(...makeBoxFaces(px, py, -pH, px + pL, py + pW, 60, '#65a30d', '#3f6212', 0.62, `Septic Tank (${tanks.septicL} L)`, 'site'))
      }
    }

    // Iterate Floors
    let zCursor = plinthH
    let maxBuildingZ = plinthH
    valid.forEach((floor, idx) => {
      const hMm = Math.max(2400, Number(floor.heightMm || lv.clearHeightM * 1000))
      const z0 = zCursor
      const z1 = z0 + hMm
      const fb = floor.buildingBounds || floor.bounds
      const isTerrace = Boolean(floor.isTerrace)
      markers.push({ pos: [fb.maxx + 500, fb.miny, z0], text: `${floor.label} +${(z0 / 1000).toFixed(2)}m` })

      // Floor base slab always stays visible (even when Roof toggle is off)
      faces.push(...makeBoxFaces(fb.minx, fb.miny, z0 - slabThk, fb.maxx, fb.maxy, z0, isTerrace ? '#f97316' : '#cbd5e1', stroke, slabAlpha, `${floor.label} Slab (${Math.round(slabThk)}mm)`, 'roof'))

      // Columns + Plinth/Roof Beams (Frame)
      if (vis.frame) {
        const cols = (floor.columns || []).slice(0, 400)
        cols.forEach((c, ci) => {
          const x = c.cx ?? c.x ?? fb.minx
          const y = c.cy ?? c.y ?? fb.miny
          faces.push(...makeRotatedBoxFaces(x, y, colW, colD, c.rot || 0, z0, z1, '#f97316', '#9a3412', 0.96, `Col ${c.id || ci + 1}`, 'frame'))
        })
        const floorBeams = floor.beams || {}
        const targetBeams = idx === 0
          ? [...(floorBeams.plinthBeams || []), ...(floorBeams.roofBeams || [])]
          : [...(floorBeams.roofBeams || [])]
        const plinthCount = idx === 0 ? (floorBeams.plinthBeams || []).length : 0
        targetBeams.forEach((bm, bi) => {
          const isPlinth = bi < plinthCount
          const bw = Math.max(150, Number(bm.widthMm || 230))
          const bd = Math.max(200, Number(bm.depthMm || 300))
          const xMin = Math.min(bm.x1, bm.x2)
          const xMax = Math.max(bm.x1, bm.x2)
          const yMin = Math.min(bm.y1, bm.y2)
          const yMax = Math.max(bm.y1, bm.y2)
          const isHoriz = (xMax - xMin) >= (yMax - yMin)
          const bx0 = isHoriz ? xMin : xMin - bw / 2
          const bx1 = isHoriz ? xMax : xMax + bw / 2
          const by0 = isHoriz ? yMin - bw / 2 : yMin
          const by1 = isHoriz ? yMax + bw / 2 : yMax
          const bz1 = isPlinth ? z0 : z1
          const bz0 = bz1 - bd
          const hasDepthOv = Boolean(bm.hasDepthOverride)
          const hasWidthOv = Boolean(bm.hasWidthOverride)
          const ovText = hasDepthOv || hasWidthOv
            ? ` [${[hasWidthOv ? `${bw}mm W` : '', hasDepthOv ? `${bd}mm D` : ''].filter(Boolean).join(' × ')}]`
            : ''
          faces.push(...makeBoxFaces(
            bx0, by0, bz0, bx1, by1, bz1,
            isPlinth ? '#334155' : '#475569', stroke, 0.92,
            `${bm.id || 'Beam'}${ovText} (L=${bm.spanM || '?'} m${isPlinth ? ', Plinth' : ''})`,
            'frame',
          ))
        })
      }

      // Stepped Walls (manual rooms OR actual DXF wall segments filtered by layerRoles!)
      const rooms = floor.rooms || []
      const floorWalls = Array.isArray(floor.walls) ? floor.walls : []
      if (vis.walls) {
        const renderWallBox = (w, wi) => {
          const layerName = w.layer || (w.kind === 'internal' ? 'MANUAL-WALL-INT' : 'MANUAL-WALL-EXT')
          const role = layerRoles[layerName] || (w.kind === 'internal' ? 'wall_int' : classifyLayerName(layerName))
          if (role === 'ignore' || role === 'label') return
          const isCompound = role === 'compound_wall'
          const isInt = role === 'wall_int' || w.kind === 'internal'
          const wt = Math.max(100, Number(w.thickness_mm || (isInt ? 115 : 230)))
          const xMin = Math.min(w.x1, w.x2)
          const xMax = Math.max(w.x1, w.x2)
          const yMin = Math.min(w.y1, w.y2)
          const yMax = Math.max(w.y1, w.y2)
          const isHoriz = (xMax - xMin) >= (yMax - yMin)
          const bx0 = isHoriz ? xMin : xMin - wt / 2
          const bx1 = isHoriz ? xMax : xMax + wt / 2
          const by0 = isHoriz ? yMin - wt / 2 : yMin
          const by1 = isHoriz ? yMax + wt / 2 : yMax
          const wTop = isCompound ? z0 + lv.compoundWallHeightM * 1000 : z1
          const wCol = w.isManual ? '#93c5fd' : isCompound ? '#a16207' : isInt ? '#cbd5e1' : isTerrace ? '#fed7aa' : '#e2e8f0'
          faces.push(...makeBoxFaces(bx0, by0, z0, bx1, by1, wTop, wCol, stroke, wallAlpha, `${w.id || `Wall ${wi + 1}`} (${w.isManual ? 'Drawn Wall' : layerName})`, isCompound ? 'site' : 'walls'))
        }
        if (rooms.length > 0) {
          rooms.forEach((rm) => {
            if (SITE_ELEMENT_TYPES.has(rm.type)) return
            const wt = 200
            const wCol = isTerrace ? '#fed7aa' : '#e2e8f0'
            faces.push(...makeBoxFaces(rm.x, rm.y, z0, rm.x + rm.w, rm.y + wt, z1, wCol, stroke, wallAlpha, `${rm.name} Wall`, 'walls'))
            faces.push(...makeBoxFaces(rm.x, rm.y + rm.h - wt, z0, rm.x + rm.w, rm.y + rm.h, z1, wCol, stroke, wallAlpha, `${rm.name} Wall`, 'walls'))
            faces.push(...makeBoxFaces(rm.x, rm.y, z0, rm.x + wt, rm.y + rm.h, z1, wCol, stroke, wallAlpha, `${rm.name} Wall`, 'walls'))
            faces.push(...makeBoxFaces(rm.x + rm.w - wt, rm.y, z0, rm.x + rm.w, rm.y + rm.h, z1, wCol, stroke, wallAlpha, `${rm.name} Wall`, 'walls'))
          })
          floorWalls.filter((w) => w.isManual).forEach(renderWallBox)
        } else if (floorWalls.length > 0) {
          floorWalls.slice(0, 600).forEach(renderWallBox)
        } else {
          const wt = 230
          faces.push(...makeBoxFaces(fb.minx, fb.miny, z0, fb.maxx, fb.miny + wt, z1, '#e2e8f0', stroke, wallAlpha, `${floor.label} Wall`, 'walls'))
          faces.push(...makeBoxFaces(fb.minx, fb.maxy - wt, z0, fb.maxx, fb.maxy, z1, '#e2e8f0', stroke, wallAlpha, `${floor.label} Wall`, 'walls'))
          faces.push(...makeBoxFaces(fb.minx, fb.miny, z0, fb.minx + wt, fb.maxy, z1, '#e2e8f0', stroke, wallAlpha, `${floor.label} Wall`, 'walls'))
          faces.push(...makeBoxFaces(fb.maxx - wt, fb.miny, z0, fb.maxx, fb.maxy, z1, '#e2e8f0', stroke, wallAlpha, `${floor.label} Wall`, 'walls'))
        }
      }

      // Site rooms (Pool, Landscape, Driveway, Planter) + DXF closed polylines & Gate panel
      if (vis.site) {
        rooms.filter((rm) => SITE_ELEMENT_TYPES.has(rm.type)).forEach((rm) => {
          const color = rm.type === 'Swimming Pool' ? '#0ea5e9' : rm.type === 'Landscape / Garden' ? '#22c55e' : rm.type === 'Planter Box' ? '#15803d' : '#64748b'
          const h = rm.type === 'Planter Box' ? lv.planterBoxHeightM * 1000 : rm.type === 'Swimming Pool' ? 250 : 120
          faces.push(...makeBoxFaces(rm.x, rm.y, 0, rm.x + rm.w, rm.y + rm.h, h, color, stroke, 0.85, `${rm.name} (${rm.type})`, 'site'))
        })

        // DXF closed site polylines (when added via CAD DXF layers)
        const closedPolys = Array.isArray(floor.closedPolylines) ? floor.closedPolylines : []
        closedPolys.slice(0, 60).forEach((poly, pi) => {
          const role = layerRoles[poly.layer] || classifyLayerName(poly.layer)
          if (!['pool', 'landscape', 'driveway', 'planter'].includes(role)) return
          const color = role === 'pool' ? '#0ea5e9' : role === 'landscape' ? '#22c55e' : role === 'planter' ? '#15803d' : '#64748b'
          const h = role === 'planter' ? lv.planterBoxHeightM * 1000 : role === 'pool' ? 220 : 110
          const lbl = role === 'pool' ? 'Swimming Pool' : role === 'landscape' ? 'Landscape' : role === 'planter' ? 'Planter Box' : 'Driveway'
          if ((poly.maxx || 0) > (poly.minx || 0) && (poly.maxy || 0) > (poly.miny || 0)) {
            faces.push(...makeBoxFaces(poly.minx, poly.miny, 0, poly.maxx, poly.maxy, h, color, stroke, 0.85, `${lbl} (${poly.layer || pi + 1})`, 'site'))
          }
        })

        // Solid MS Main Entry Gate panels from DXF segments mapped to 'gate'
        const segs = Array.isArray(floor.segments) ? floor.segments : []
        segs.slice(0, 200).forEach((seg, si) => {
          if (!seg?.layer) return
          const role = layerRoles[seg.layer] || classifyLayerName(seg.layer)
          if (role !== 'gate') return
          const xMin = Math.min(seg.x1, seg.x2)
          const xMax = Math.max(seg.x1, seg.x2)
          const yMin = Math.min(seg.y1, seg.y2)
          const yMax = Math.max(seg.y1, seg.y2)
          const isHoriz = (xMax - xMin) >= (yMax - yMin)
          const gt = 95
          const gh = lv.compoundWallHeightM * 1000
          const gx0 = isHoriz ? xMin : xMin - gt / 2
          const gx1 = isHoriz ? xMax : xMax + gt / 2
          const gy0 = isHoriz ? yMin - gt / 2 : yMin
          const gy1 = isHoriz ? yMax + gt / 2 : yMax
          faces.push(...makeBoxFaces(gx0, gy0, 0, gx1, gy1, gh, '#ea580c', '#7c2d12', 0.94, `MS Main Entry Gate (${seg.layer || si + 1})`, 'site'))
        })
      }

      // Door & Window openings (uses real DXF positions when available!)
      if (vis.openings && !isTerrace) {
        const floorOps = (Array.isArray(floor.openings) ? floor.openings : []).filter((o) => o.x != null && o.y != null)
        if (floorOps.length > 0) {
          floorOps.slice(0, 80).forEach((op, oi) => {
            const ow = Math.max(400, Number(op.width_mm || (op.widthM ? op.widthM * 1000 : 1200)))
            const isDoor = op.type === 'door'
            const isVent = op.type === 'ventilator'
            const oz0 = z0 + (isDoor ? 0 : isVent ? 1800 : 910)
            const oz1 = z0 + (isDoor ? 2100 : isVent ? 2200 : 2130)
            faces.push(...makeBoxFaces(
              op.x - ow / 2, op.y - 120, oz0,
              op.x + ow / 2, op.y + 120, oz1,
              isDoor ? '#c2410c' : isVent ? '#0d9488' : '#38bdf8',
              isDoor ? '#7c2d12' : '#0284c7',
              0.82,
              `${op.name || op.label || op.type || `Opening ${oi + 1}`}`,
              'openings',
            ))
          })
        } else {
          const winW = Math.min(1500, (fb.maxx - fb.minx) * 0.25)
          const wx = (fb.minx + fb.maxx - winW) / 2
          faces.push(...makeBoxFaces(wx, fb.miny - 30, z0 + 910, wx + winW, fb.miny + 230, z0 + 2130, '#38bdf8', '#0284c7', 0.78, 'Window Opening', 'openings'))
          faces.push(...makeBoxFaces(fb.minx + 400, fb.miny - 30, z0, fb.minx + 1400, fb.miny + 230, z0 + 2100, '#c2410c', '#7c2d12', 0.85, 'Main Door', 'openings'))
        }
      }

      // Staircase Flights (rendered when hasStaircase is checked!)
      if (vis.frame && floor.hasStaircase) {
        const stSteps = 8
        const stX = fb.minx + 400
        const stY = fb.maxy - 1400
        for (let s = 0; s < stSteps; s++) {
          const sz0 = z0 + (hMm / stSteps) * s
          const sy = stY + s * 160
          faces.push(...makeBoxFaces(stX, sy, sz0, stX + 1000, sy + 180, sz0 + 180, '#a855f7', '#581c87', 0.9, 'Staircase Flight', 'frame'))
        }
      }

      // Roof Slab + Parapet around lower OPEN terrace too!
      const isTopFloor = idx === valid.length - 1
      const nextFloor = valid[idx + 1]
      if (vis.roof && (isTopFloor || nextFloor?.isTerrace)) {
        const roofZ = z1
        faces.push(...makeBoxFaces(fb.minx, fb.miny, roofZ, fb.maxx, fb.maxy, roofZ + slabThk, isTerrace ? '#fb923c' : '#94a3b8', stroke, slabAlpha, `${floor.label} Roof Slab`, 'roof'))
        const pt = 180
        faces.push(...makeBoxFaces(fb.minx, fb.miny, roofZ + slabThk, fb.maxx, fb.miny + pt, roofZ + slabThk + parapetH, '#ea580c', '#9a3412', 0.88, 'Parapet Wall', 'roof'))
        faces.push(...makeBoxFaces(fb.minx, fb.maxy - pt, roofZ + slabThk, fb.maxx, fb.maxy, roofZ + slabThk + parapetH, '#ea580c', '#9a3412', 0.88, 'Parapet Wall', 'roof'))
        faces.push(...makeBoxFaces(fb.minx, fb.miny, roofZ + slabThk, fb.minx + pt, fb.maxy, roofZ + slabThk + parapetH, '#ea580c', '#9a3412', 0.88, 'Parapet Wall', 'roof'))
        faces.push(...makeBoxFaces(fb.maxx - pt, fb.miny, roofZ + slabThk, fb.maxx, fb.maxy, roofZ + slabThk + parapetH, '#ea580c', '#9a3412', 0.88, 'Parapet Wall', 'roof'))
      }

      maxBuildingZ = z1 + slabThk
      zCursor = z1 + gapMm
    })

    // Overhead Tank (RCC grey / Plastic blue / SS metallic silver)
    if (vis.site && tanks?.includeOverheadTank) {
      const topF = valid[valid.length - 1]
      const tb = topF.buildingBounds || topF.bounds
      const oL = (tanks.ohtDims?.lM || 1.2) * 1000
      const oW = (tanks.ohtDims?.wM || 1.0) * 1000
      const oH = (tanks.ohtDims?.hM || 1.1) * 1000
      const ox = (tb.minx + tb.maxx - oL) / 2
      const oy = (tb.miny + tb.maxy - oW) / 2
      const oCol = /plastic/i.test(tanks.ohtType) ? '#2563eb' : /steel/i.test(tanks.ohtType) ? '#94a3b8' : '#64748b'
      faces.push(...makeBoxFaces(ox, oy, maxBuildingZ, ox + oL, oy + oW, maxBuildingZ + oH, oCol, stroke, 0.96, `${tanks.ohtType} (${tanks.overheadL} L)`, 'site'))
    }

    return { faces, gridLines, markers, cx, cy, midZ: (maxBuildingZ - excD * 0.4) / 2, maxDim: Math.max(span * 1.45, maxBuildingZ + excD) }
  }, [floors, lv, structuralDesign, tanks, layerRoles, vis, explode, xray, isDark])

  // Render Canvas dynamically at container aspect ratio (zero stretching!)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const W = canvasSize.w
    const H = canvasSize.h
    const dpr = window.devicePixelRatio || 1
    canvas.width = W * dpr
    canvas.height = H * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    ctx.fillStyle = isDark ? '#0b1220' : '#f8fafc'
    ctx.fillRect(0, 0, W, H)

    if (!scene) {
      hitPolysRef.current = []
      ctx.fillStyle = isDark ? '#94a3b8' : '#64748b'
      ctx.font = '600 13px Inter, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('3D Building Preview', W / 2, H / 2 - 8)
      ctx.font = '11px Inter, sans-serif'
      ctx.fillText('Upload a DXF or add rooms. Drag to orbit, Shift+Drag to pan, scroll to zoom.', W / 2, H / 2 + 12)
      return
    }

    const scale = (Math.min(W, H) * 0.66 * zoom) / scene.maxDim
    const cosY = Math.cos(yaw)
    const sinY = Math.sin(yaw)
    const cosP = Math.cos(pitch)
    const sinP = Math.sin(pitch)
    const centerX = W / 2 + pan.x
    const centerY = H / 2 + 24 + pan.y

    const P = ([x, y, z]) => {
      const dx = x - scene.cx
      const dy = y - scene.cy
      const dz = z - scene.midZ
      const rx = dx * cosY - dy * sinY
      const ry = dx * sinY + dy * cosY
      return {
        sx: centerX + rx * scale,
        sy: centerY + (ry * cosP - dz * sinP) * scale,
        depth: ry * sinP + dz * cosP,
      }
    }

    // Ground grid
    ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(30,41,59,0.08)'
    ctx.lineWidth = 0.8
    for (const [a, b] of scene.gridLines) {
      const pa = P(a)
      const pb = P(b)
      ctx.beginPath()
      ctx.moveTo(pa.sx, pa.sy)
      ctx.lineTo(pb.sx, pb.sy)
      ctx.stroke()
    }

    // Painter's algorithm depth sort
    const projected = scene.faces.map((f) => {
      const pts = f.pts.map(P)
      const avgDepth = pts.reduce((s, p) => s + p.depth, 0) / pts.length
      return { ...f, spts: pts, avgDepth }
    })
    projected.sort((a, b) => a.avgDepth - b.avgDepth)
    hitPolysRef.current = projected

    for (const f of projected) {
      ctx.beginPath()
      ctx.moveTo(f.spts[0].sx, f.spts[0].sy)
      for (let i = 1; i < f.spts.length; i++) ctx.lineTo(f.spts[i].sx, f.spts[i].sy)
      ctx.closePath()
      ctx.save()
      ctx.globalAlpha = f.alpha
      ctx.fillStyle = f.fill
      ctx.fill()
      ctx.strokeStyle = f.stroke
      ctx.lineWidth = 0.7
      ctx.stroke()
      ctx.restore()
    }

    // Elevation markers
    ctx.font = '700 10px ui-monospace, monospace'
    ctx.textAlign = 'left'
    for (const m of scene.markers) {
      const pm = P(m.pos)
      ctx.fillStyle = isDark ? '#fdba74' : '#c2410c'
      ctx.fillText(m.text, pm.sx, pm.sy)
    }
  }, [scene, yaw, pitch, zoom, pan, isDark, canvasSize])

  function onPointerDown(e) {
    dragRef.current = { x: e.clientX, y: e.clientY, yaw, pitch, panX: pan.x, panY: pan.y, shift: e.shiftKey }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  function onPointerMove(e) {
    if (dragRef.current) {
      const dx = e.clientX - dragRef.current.x
      const dy = e.clientY - dragRef.current.y
      if (dragRef.current.shift) {
        setPan({ x: dragRef.current.panX + dx, y: dragRef.current.panY + dy })
      } else {
        setYaw(dragRef.current.yaw + dx * 0.009)
        setPitch(Math.max(0.05, Math.min(1.5, dragRef.current.pitch + dy * 0.008)))
      }
      return
    }
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const mx = ((e.clientX - rect.left) / rect.width) * canvasSize.w
    const my = ((e.clientY - rect.top) / rect.height) * canvasSize.h
    const polys = hitPolysRef.current
    for (let i = polys.length - 1; i >= 0; i--) {
      const pts = polys[i].spts
      let inside = false
      for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
        const xi = pts[a].sx; const yi = pts[a].sy
        const xj = pts[b].sx; const yj = pts[b].sy
        if ((yi > my) !== (yj > my) && mx < ((xj - xi) * (my - yi)) / (yj - yi + 1e-9) + xi) inside = !inside
      }
      if (inside) {
        setHoverLabel(polys[i].label || '')
        return
      }
    }
    setHoverLabel('')
  }

  function exportPng() {
    const canvas = canvasRef.current
    if (!canvas) return
    const a = document.createElement('a')
    a.href = canvas.toDataURL('image/png')
    a.download = 'planohub-3d-model.png'
    a.click()
  }

  return (
    <div className={`rounded-xl border border-border bg-white shadow-sm overflow-hidden ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-[#1e293b]">
          <Box size={14} className="text-[#f97316]" />
          <span>3D Building Model</span>
          {floors.length > 0 && (
            <span className="rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[10px] font-semibold text-[#64748b]">
              {floors.length}F
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => setExplode((v) => !v)} className={`rounded border px-2 py-0.5 text-[10px] font-bold ${explode ? 'border-[#f97316] bg-[#f97316] text-white' : 'border-border text-[#475569]'}`}>
            <Layers size={10} className="inline mr-1" />Explode
          </button>
          <button type="button" onClick={() => setXray((v) => !v)} className={`rounded border px-2 py-0.5 text-[10px] font-bold ${xray ? 'border-[#0284c7] bg-[#0284c7] text-white' : 'border-border text-[#475569]'}`}>
            X-Ray
          </button>
          {[
            { label: 'Iso', y: 0.66, p: 0.46 },
            { label: 'Front', y: 0, p: 0.08 },
            { label: 'Side', y: Math.PI / 2, p: 0.08 },
            { label: 'Top', y: 0, p: 1.48 },
          ].map((cam) => (
            <button key={cam.label} type="button" onClick={() => { setYaw(cam.y); setPitch(cam.p) }} className="rounded border border-border px-1.5 py-0.5 text-[10px] font-semibold text-[#475569] hover:border-[#f97316]">
              {cam.label}
            </button>
          ))}
          <button type="button" aria-label="Zoom in 3D" onClick={() => setZoom((z) => Math.min(4, z * 1.18))} className="rounded border border-border p-1 text-[#475569]"><ZoomIn size={11} /></button>
          <button type="button" aria-label="Zoom out 3D" onClick={() => setZoom((z) => Math.max(0.35, z * 0.85))} className="rounded border border-border p-1 text-[#475569]"><ZoomOut size={11} /></button>
          <button type="button" aria-label="Reset 3D" onClick={() => { setYaw(0.66); setPitch(0.46); setZoom(1); setPan({ x: 0, y: 0 }) }} className="rounded border border-border p-1 text-[#475569]"><RotateCcw size={11} /></button>
          <button type="button" aria-label="Save 3D PNG Snapshot" title="Download 3D PNG Snapshot" onClick={exportPng} className="rounded border border-border p-1 text-[#475569] hover:border-[#f97316]"><Camera size={11} /></button>
        </div>
      </div>

      {/* 6 Layer toggles */}
      <div className="flex flex-wrap items-center gap-1 border-b border-border bg-[#f8fafc] px-3 py-1.5">
        {LAYER_KEYS.map((lk) => (
          <button
            key={lk.key}
            type="button"
            onClick={() => setVis((v) => ({ ...v, [lk.key]: !v[lk.key] }))}
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              vis[lk.key]
                ? 'border-[#1e293b] bg-[#1e293b] text-white'
                : 'border-border bg-white text-[#94a3b8]'
            }`}
          >
            {lk.label}
          </button>
        ))}
        {hoverLabel ? (
          <span className="ml-auto rounded bg-[#f97316]/15 px-2 py-0.5 text-[10px] font-bold text-[#c2410c]">
            {hoverLabel}
          </span>
        ) : null}
      </div>

      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => { dragRef.current = null }}
        onPointerLeave={() => { dragRef.current = null; setHoverLabel('') }}
        style={{ touchAction: 'none' }}
        className={`block h-[330px] w-full ${scene ? 'cursor-grab active:cursor-grabbing' : ''}`}
      />
      <div className="border-t border-border px-3 py-1 text-[10px] text-[#94a3b8]">
        Drag to orbit · Shift+drag to pan · Scroll to zoom · Hover any element to inspect
      </div>
    </div>
  )
}
