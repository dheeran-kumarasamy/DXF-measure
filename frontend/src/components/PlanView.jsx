import React, { useState, useRef, useMemo, useEffect } from 'react'
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Download,
  RotateCcw,
  RotateCw,
  FlipHorizontal2,
  FlipVertical2,
  MousePointer2,
  PenTool,
  Undo2,
  Trash2,
  Pencil,
  X,
  Check,
  Magnet,
} from 'lucide-react'
import { LAYER_ROLES, classifyLayerName, getLayerRoleMeta } from '../platform/bridge/boqStudioStandards.js'

const COL = {
  segment: '#cbd5e1',
  wall: '#2563EB',
  wall_int: '#64748b',
  compound_wall: '#92400e',
  'RC Column': '#f97316',
  'MS Column': '#D97706',
  window: '#16a34a',
  door: '#ea580c',
  gate: '#9333ea',
  opening: '#64748b',
}

function Toggle({ on, set, color, children }) {
  return (
    <button
      type="button"
      onClick={() => set(!on)}
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
        on ? 'border-border bg-white text-ink/80' : 'border-border bg-paper/60 text-ink/30'
      }`}
    >
      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: on ? color : '#cbd5e1' }} />
      {children}
    </button>
  )
}

function parseOptionalMm(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  const n = Number(s)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : ''
}

function formatBeamOverrideLabel(b) {
  if (b.hasDepthOverride && b.hasWidthOverride) return `${b.id} ${b.widthMm}×${b.depthMm}`
  if (b.hasDepthOverride) return `${b.id} · ${b.depthMm} mm`
  if (b.hasWidthOverride) return `${b.id} · W${b.widthMm}`
  return b.id
}

function formatMemberTags(m) {
  const tags = []
  if (m.roofBeam) tags.push(m.roofDepthMm ? `Roof ${m.roofDepthMm}mm` : 'Roof Beam')
  if (m.plinthBeam) tags.push(m.plinthDepthMm ? `Plinth ${m.plinthDepthMm}mm` : 'Plinth Beam')
  if (m.lintelBeam) tags.push(m.lintelDepthMm ? `Lintel ${m.lintelDepthMm}mm` : 'Lintel Beam')
  if (m.wall) {
    const kind = m.wallKind === 'internal' ? 'Int Wall' : 'Ext Wall'
    tags.push(m.wallThicknessMm ? `${kind} ${m.wallThicknessMm}mm` : kind)
  }
  return tags
}

/**
 * Schematic plan: drawing line work with measured entities (walls R#, columns C#,
 * beams RB#/PB#, openings). Supports:
 * - Pan / zoom (non-passive wheel), rotate, mirror
 * - Clicking any wall run or beam to open an inline Wall & Beam Inspector
 *   (depth/width overrides + layer role reassignment — stays on Plan tab!)
 * - Draw mode (click-and-drag) with checkboxes to create Roof Beam, Plinth Beam,
 *   Lintel Beam, and/or Wall along one line (orthogonal + column-center snapping ON by default).
 * Never displays auto-calculated beam depths — only user-entered override values.
 */
export default function PlanView({
  plan,
  fileName = 'drawing',
  selectedEntityId = null,
  onClearSelection,
  layerRoles = {},
  highlightedLayer = '',
  onLayerClick,
  onSetLayerRole,
  beams = null,
  beamOverrides = {},
  onSetBeamOverride,
  manualMembers = [],
  onAddManualMember,
  onUpdateManualMember,
  onDeleteManualMember,
  onUndoManualMember,
  editable = false,
}) {
  const bounds = plan?.bounds
  const init = useMemo(() => {
    if (!bounds) return null
    const span = Math.max(bounds.maxx - bounds.minx, bounds.maxy - bounds.miny)
    const pad = span * 0.04 + 100
    return {
      x: bounds.minx - pad,
      y: -bounds.maxy - pad, // flip Y: screen y = -world y
      w: bounds.maxx - bounds.minx + 2 * pad,
      h: bounds.maxy - bounds.miny + 2 * pad,
    }
  }, [bounds])

  const [vb, setVb] = useState(init)
  const [show, setShow] = useState({ drawing: true, walls: true, columns: true, beams: true, openings: true, site: true, labels: true })
  const [query, setQuery] = useState('')
  const [rotDeg, setRotDeg] = useState(0)
  const [flipX, setFlipX] = useState(false)
  const [flipY, setFlipY] = useState(false)

  // Interactive editing state (strictly above early return!)
  const [mode, setMode] = useState('select') // 'select' | 'draw'
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [drawOpts, setDrawOpts] = useState({
    roofBeam: true,
    plinthBeam: false,
    lintelBeam: false,
    wall: false,
    roofDepthMm: '',
    plinthDepthMm: '',
    lintelDepthMm: '',
    beamWidthMm: '',
    wallThicknessMm: '',
    wallKind: 'external',
  })
  const [drawDraft, setDrawDraft] = useState(null)
  const [snapIndicator, setSnapIndicator] = useState(null)
  const [inspectorTarget, setInspectorTarget] = useState(null)
  const [inspectorForm, setInspectorForm] = useState({
    roofDepthMm: '',
    plinthDepthMm: '',
    lintelDepthMm: '',
    widthMm: '',
  })
  const [editingMemberId, setEditingMemberId] = useState(null)
  const [memberDraft, setMemberDraft] = useState(null)

  const svgRef = useRef(null)
  const worldGroupRef = useRef(null)
  const drag = useRef(null)

  useEffect(() => { setVb(init) }, [init])

  useEffect(() => {
    setInspectorTarget(null)
    setDrawDraft(null)
    setEditingMemberId(null)
    setMemberDraft(null)
  }, [fileName])

  useEffect(() => {
    if (mode !== 'draw') {
      setDrawDraft(null)
      setSnapIndicator(null)
    }
  }, [mode])

  const hasRenderablePlan = Boolean(plan && bounds && vb)

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return undefined

    const handleNativeWheel = (e) => {
      e.preventDefault()
      e.stopPropagation()
      const f = e.deltaY < 0 ? 0.85 : 1 / 0.85
      const box = svg.getBoundingClientRect()
      if (!box.width || !box.height) return
      const rx = (e.clientX - box.left) / box.width
      const ry = (e.clientY - box.top) / box.height
      setVb((v) => {
        if (!v) return v
        const px = v.x + rx * v.w
        const py = v.y + ry * v.h
        return {
          x: px - (px - v.x) * f,
          y: py - (py - v.y) * f,
          w: v.w * f,
          h: v.h * f,
        }
      })
    }

    svg.addEventListener('wheel', handleNativeWheel, { passive: false })
    return () => {
      svg.removeEventListener('wheel', handleNativeWheel)
    }
  }, [hasRenderablePlan])

  if (!hasRenderablePlan) {
    return (
      <div className="rounded-xl border border-border bg-white p-5 text-sm text-ink/50 shadow-sm">
        No drawing geometry to display.
      </div>
    )
  }

  const { segments = [], walls = [], columns = [], openings = [], rooms = [] } = plan
  const activeId = (selectedEntityId || query || '').trim().toUpperCase()
  const highlightedWall = walls.find((w) => String(w.id).toUpperCase() === activeId) || null
  const highlightedColumn = columns.find((c) => String(c.id).toUpperCase() === activeId) || null
  const highlightedOpening = openings.find((o) => String(o.id).toUpperCase() === activeId) || null
  const fs = vb.w / 46
  const r = vb.w / 110
  const Y = (y) => -y

  const canDraw = Boolean(editable && onAddManualMember)
  const canInspect = Boolean(editable && (onSetBeamOverride || onSetLayerRole))
  const hasAnyDrawType = Boolean(drawOpts.roofBeam || drawOpts.plinthBeam || drawOpts.lintelBeam || drawOpts.wall)

  function clientToWorld(clientX, clientY) {
    const svg = svgRef.current
    const grp = worldGroupRef.current
    if (!svg || !grp) return null
    const ctm = grp.getScreenCTM()
    if (!ctm) return null
    const pt = svg.createSVGPoint()
    pt.x = clientX
    pt.y = clientY
    const svgPt = pt.matrixTransform(ctm.inverse())
    return { x: svgPt.x, y: -svgPt.y }
  }

  function snapWorldPoint(raw, anchor = null) {
    if (!raw) return null
    if (!snapEnabled) return { x: raw.x, y: raw.y, snappedCol: false }
    const colTol = Math.min(800, Math.max(350, (vb?.w || 5000) * 0.025))
    let bestCol = null
    let bestDist = colTol
    for (const c of columns) {
      if (c.x == null || c.y == null) continue
      const d = Math.hypot(raw.x - c.x, raw.y - c.y)
      if (d <= bestDist) {
        bestDist = d
        bestCol = c
      }
    }
    if (bestCol) {
      return { x: bestCol.x, y: bestCol.y, snappedCol: true, colId: bestCol.id }
    }
    if (anchor) {
      const dx = Math.abs(raw.x - anchor.x)
      const dy = Math.abs(raw.y - anchor.y)
      return dx >= dy
        ? { x: raw.x, y: anchor.y, snappedCol: false }
        : { x: anchor.x, y: raw.y, snappedCol: false }
    }
    return { x: raw.x, y: raw.y, snappedCol: false }
  }

  function openWallInspector(w) {
    const layerName = w.layer || (w.kind === 'internal' ? 'MANUAL-WALL-INT' : 'MANUAL-WALL-EXT')
    onLayerClick?.(layerName)
    if (!canInspect) return
    const overrideKey = `wall:${w.id}`
    const existing = beamOverrides?.[overrideKey] || {}
    const lenMm = Number(w.net_length_mm ?? Math.hypot((w.x2 || 0) - (w.x1 || 0), (w.y2 || 0) - (w.y1 || 0)))
    setInspectorTarget({
      kind: 'wall',
      id: w.id,
      overrideKey,
      layerName,
      lengthM: Number((lenMm / 1000).toFixed(2)),
    })
    setInspectorForm({
      roofDepthMm: existing.roofDepthMm ? String(existing.roofDepthMm) : '',
      plinthDepthMm: existing.plinthDepthMm ? String(existing.plinthDepthMm) : '',
      lintelDepthMm: existing.lintelDepthMm ? String(existing.lintelDepthMm) : '',
      widthMm: existing.widthMm ? String(existing.widthMm) : '',
    })
  }

  function openBeamInspector(b, beamKind = 'roof') {
    if (!canInspect) return
    const overrideKey = b.spanKey || b.id
    const existing = beamOverrides?.[overrideKey] || {}
    setInspectorTarget({
      kind: beamKind === 'plinth' ? 'plinth_beam' : 'roof_beam',
      id: b.id,
      overrideKey,
      layerName: '',
      lengthM: b.spanM,
    })
    setInspectorForm({
      roofDepthMm: existing.roofDepthMm ? String(existing.roofDepthMm) : '',
      plinthDepthMm: existing.plinthDepthMm ? String(existing.plinthDepthMm) : '',
      lintelDepthMm: existing.lintelDepthMm ? String(existing.lintelDepthMm) : '',
      widthMm: existing.widthMm ? String(existing.widthMm) : '',
    })
  }

  function saveInspectorOverride() {
    if (!inspectorTarget || !onSetBeamOverride) return
    const patch = {
      roofDepthMm: parseOptionalMm(inspectorForm.roofDepthMm),
      plinthDepthMm: parseOptionalMm(inspectorForm.plinthDepthMm),
      lintelDepthMm: parseOptionalMm(inspectorForm.lintelDepthMm),
      widthMm: parseOptionalMm(inspectorForm.widthMm),
    }
    const hasAny = Object.values(patch).some((v) => v !== '')
    onSetBeamOverride(inspectorTarget.overrideKey, hasAny ? patch : null)
    setInspectorTarget(null)
  }

  function clearInspectorOverride() {
    if (!inspectorTarget || !onSetBeamOverride) return
    onSetBeamOverride(inspectorTarget.overrideKey, null)
    setInspectorForm({ roofDepthMm: '', plinthDepthMm: '', lintelDepthMm: '', widthMm: '' })
  }

  function onDown(e) {
    if (e.button !== 0) return
    if (mode === 'draw' && canDraw) {
      if (!hasAnyDrawType) return
      const raw = clientToWorld(e.clientX, e.clientY)
      const snapped = snapWorldPoint(raw, null)
      if (!snapped) return
      setDrawDraft({ start: snapped, end: snapped })
      setSnapIndicator(snapped.snappedCol ? snapped : null)
      return
    }
    drag.current = { cx: e.clientX, cy: e.clientY, vb, moved: false }
  }

  function onMove(e) {
    if (mode === 'draw' && canDraw) {
      const raw = clientToWorld(e.clientX, e.clientY)
      if (!raw) return
      const snapped = snapWorldPoint(raw, drawDraft?.start || null)
      if (!snapped) return
      setSnapIndicator(snapped.snappedCol ? snapped : null)
      if (drawDraft) {
        setDrawDraft((d) => (d ? { ...d, end: snapped } : d))
      }
      return
    }
    if (!drag.current) return
    const rawScreenDx = e.clientX - drag.current.cx
    const rawScreenDy = e.clientY - drag.current.cy
    if (Math.hypot(rawScreenDx, rawScreenDy) > 3) drag.current.moved = true
    const box = svgRef.current.getBoundingClientRect()
    const rawDx = (rawScreenDx / box.width) * drag.current.vb.w
    const rawDy = (rawScreenDy / box.height) * drag.current.vb.h
    const rad = (-rotDeg * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const rdx = rawDx * cos - rawDy * sin
    const rdy = rawDx * sin + rawDy * cos
    const dx = flipX ? -rdx : rdx
    const dy = flipY ? -rdy : rdy
    setVb({ ...drag.current.vb, x: drag.current.vb.x - dx, y: drag.current.vb.y - dy })
  }

  function onUp() {
    if (mode === 'draw' && canDraw && drawDraft) {
      const { start, end } = drawDraft
      const lenM = Math.hypot(end.x - start.x, end.y - start.y) / 1000
      if (lenM >= 0.25 && hasAnyDrawType) {
        onAddManualMember({
          id: `MM-${Date.now().toString(36).toUpperCase().slice(-4)}`,
          x1: Math.round(start.x),
          y1: Math.round(start.y),
          x2: Math.round(end.x),
          y2: Math.round(end.y),
          roofBeam: Boolean(drawOpts.roofBeam),
          plinthBeam: Boolean(drawOpts.plinthBeam),
          lintelBeam: Boolean(drawOpts.lintelBeam),
          wall: Boolean(drawOpts.wall),
          roofDepthMm: parseOptionalMm(drawOpts.roofDepthMm),
          plinthDepthMm: parseOptionalMm(drawOpts.plinthDepthMm),
          lintelDepthMm: parseOptionalMm(drawOpts.lintelDepthMm),
          beamWidthMm: parseOptionalMm(drawOpts.beamWidthMm),
          wallThicknessMm: parseOptionalMm(drawOpts.wallThicknessMm),
          wallKind: drawOpts.wallKind || 'external',
        })
      }
      setDrawDraft(null)
      return
    }
    drag.current = null
  }

  function zoom(f) {
    setVb((v) => ({ x: v.x + (v.w * (1 - f)) / 2, y: v.y + (v.h * (1 - f)) / 2, w: v.w * f, h: v.h * f }))
  }

  function focusRun() {
    if (highlightedWall) {
      const minx = Math.min(highlightedWall.x1, highlightedWall.x2)
      const maxx = Math.max(highlightedWall.x1, highlightedWall.x2)
      const miny = Math.min(highlightedWall.y1, highlightedWall.y2)
      const maxy = Math.max(highlightedWall.y1, highlightedWall.y2)
      const pad = Math.max(maxx - minx, maxy - miny, 600) * 0.9
      setVb({
        x: minx - pad,
        y: -maxy - pad,
        w: maxx - minx + 2 * pad,
        h: maxy - miny + 2 * pad,
      })
      return
    }
    if (highlightedColumn && highlightedColumn.x != null && highlightedColumn.y != null) {
      const pad = Math.max(highlightedColumn.w || 0, highlightedColumn.h || 0, 600) * 1.2
      setVb({
        x: highlightedColumn.x - pad,
        y: Y(highlightedColumn.y) - pad,
        w: 2 * pad,
        h: 2 * pad,
      })
      return
    }
    if (highlightedOpening && highlightedOpening.x != null && highlightedOpening.y != null) {
      const pad = Math.max(highlightedOpening.width_mm || 0, 600) * 1.2
      setVb({
        x: highlightedOpening.x - pad,
        y: Y(highlightedOpening.y) - pad,
        w: 2 * pad,
        h: 2 * pad,
      })
    }
  }

  function downloadSvg() {
    const svg = svgRef.current
    if (!svg) return
    const clone = svg.cloneNode(true)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')
    // Expand viewBox corners when rotated so angled drawings never clip on export (#14)
    if (rotDeg % 360 !== 0 && bounds) {
      const cx = (bounds.minx + bounds.maxx) / 2
      const cy = Y((bounds.miny + bounds.maxy) / 2)
      const rad = (rotDeg * Math.PI) / 180
      const cos = Math.cos(rad)
      const sin = Math.sin(rad)
      const corners = [
        [vb.x, vb.y],
        [vb.x + vb.w, vb.y],
        [vb.x, vb.y + vb.h],
        [vb.x + vb.w, vb.y + vb.h],
      ].map(([x, y]) => {
        const dx = x - cx
        const dy = y - cy
        return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]
      })
      const minX = Math.min(...corners.map((c) => c[0]))
      const maxX = Math.max(...corners.map((c) => c[0]))
      const minY = Math.min(...corners.map((c) => c[1]))
      const maxY = Math.max(...corners.map((c) => c[1]))
      clone.setAttribute('viewBox', `${minX} ${minY} ${maxX - minX} ${maxY - minY}`)
    }
    const svgText = `<?xml version="1.0" encoding="UTF-8"?>\n${clone.outerHTML}`
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${String(fileName || 'drawing').replace(/\.dxf$/i, '')}.drawing.svg`
    a.click()
    URL.revokeObjectURL(url)
  }

  const label = (x, y, text, color) => (
    <text
      x={x} y={y} fontSize={fs} fill={color} textAnchor="middle" dominantBaseline="central"
      stroke="#fff" strokeWidth={fs / 7} paintOrder="stroke" style={{ pointerEvents: 'none' }}
    >
      {text}
    </text>
  )

  const draftLenM = drawDraft ? Math.hypot(drawDraft.end.x - drawDraft.start.x, drawDraft.end.y - drawDraft.start.y) / 1000 : 0
  const roofBeams = Array.isArray(beams?.roofBeams) ? beams.roofBeams : []
  const manualPlinthBeams = Array.isArray(beams?.plinthBeams) ? beams.plinthBeams.filter((b) => b.isManual) : []
  const manualLintelBeams = Array.isArray(beams?.lintelBeams) ? beams.lintelBeams.filter((b) => b.isManual) : []
  const manualWalls = (Array.isArray(manualMembers) ? manualMembers : []).filter((m) => m.wall)

  const currentInspectorRole = inspectorTarget?.layerName
    ? (layerRoles[inspectorTarget.layerName] || classifyLayerName(inspectorTarget.layerName))
    : ''

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">Drawing</h2>
          {canDraw && (
            <div className="inline-flex rounded-md border border-border bg-[#f8fafc] p-0.5">
              <button
                type="button"
                onClick={() => setMode('select')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                  mode === 'select' ? 'bg-[#1e293b] text-white' : 'text-[#64748b] hover:text-[#1e293b]'
                }`}
              >
                <MousePointer2 size={11} /> Pan / Select
              </button>
              <button
                type="button"
                onClick={() => setMode('draw')}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                  mode === 'draw' ? 'bg-[#f97316] text-white' : 'text-[#64748b] hover:text-[#1e293b]'
                }`}
              >
                <PenTool size={11} /> Draw
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value.toUpperCase())}
            placeholder="Find (R13, C2, O4)"
            className="num w-32 rounded-md border border-border bg-white px-2 py-1 text-xs outline-none focus:border-blueprint"
          />
          <button
            type="button"
            onClick={focusRun}
            className="rounded-md border border-border bg-white px-2 py-1 text-xs font-medium text-ink/70 hover:text-blueprint disabled:opacity-40"
            title="Focus selected entity"
            disabled={!highlightedWall && !highlightedColumn && !highlightedOpening}
          >
            Focus
          </button>
          <button
            type="button"
            onClick={() => {
              setQuery('')
              onClearSelection?.()
            }}
            className="rounded-md border border-border bg-white px-2 py-1 text-xs font-medium text-ink/70 hover:text-blueprint"
            title="Clear selected run"
          >
            Clear
          </button>
          <Toggle on={show.drawing} set={(v) => setShow({ ...show, drawing: v })} color={COL.segment}>Plan</Toggle>
          <Toggle on={show.walls} set={(v) => setShow({ ...show, walls: v })} color={COL.wall}>Walls</Toggle>
          <Toggle on={show.columns} set={(v) => setShow({ ...show, columns: v })} color={COL['RC Column']}>Cols</Toggle>
          <Toggle on={show.beams} set={(v) => setShow({ ...show, beams: v })} color="#dc2626">Beams</Toggle>
          <Toggle on={show.openings} set={(v) => setShow({ ...show, openings: v })} color={COL.window}>Openings</Toggle>
          <Toggle on={show.site} set={(v) => setShow({ ...show, site: v })} color="#0ea5e9">Site</Toggle>
          <Toggle on={show.labels} set={(v) => setShow({ ...show, labels: v })} color="#14181F">Labels</Toggle>
          <span className="mx-0.5 h-4 w-px bg-border" />
          <button type="button" onClick={() => setRotDeg((d) => (d + 270) % 360)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Rotate -90°"><RotateCcw size={13} /></button>
          <input type="range" min={0} max={359} value={rotDeg} onChange={(e) => setRotDeg(Number(e.target.value))} aria-label="Rotate plan angle" className="w-14 accent-[#f97316]" />
          <button type="button" onClick={() => setRotDeg((d) => (d + 90) % 360)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Rotate +90°"><RotateCw size={13} /></button>
          <button type="button" onClick={() => setFlipX((v) => !v)} className={`rounded-md border p-1 ${flipX ? 'border-[#f97316] bg-orange-50 text-[#f97316]' : 'border-border bg-white text-ink/60'}`} title="Mirror Horizontal"><FlipHorizontal2 size={13} /></button>
          <button type="button" onClick={() => setFlipY((v) => !v)} className={`rounded-md border p-1 ${flipY ? 'border-[#f97316] bg-orange-50 text-[#f97316]' : 'border-border bg-white text-ink/60'}`} title="Mirror Vertical"><FlipVertical2 size={13} /></button>
          <span className="mx-0.5 h-4 w-px bg-border" />
          <button type="button" onClick={downloadSvg} className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium text-ink/70 hover:text-blueprint" title="Download drawing (SVG)">
            <Download size={14} /> SVG
          </button>
          <button type="button" onClick={() => zoom(1 / 0.8)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Zoom out"><ZoomOut size={15} /></button>
          <button type="button" onClick={() => zoom(0.8)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Zoom in"><ZoomIn size={15} /></button>
          <button type="button" onClick={() => setVb(init)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Fit"><Maximize2 size={15} /></button>
        </div>
      </div>

      {/* Draw Mode Controls Strip */}
      {canDraw && mode === 'draw' && (
        <div className="space-y-2 border-b border-orange-200 bg-orange-50/70 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#c2410c]">
              Add on Drag:
            </span>
            <label className="inline-flex items-center gap-1.5 font-semibold text-[#1e293b] cursor-pointer">
              <input type="checkbox" checked={drawOpts.roofBeam} onChange={(e) => setDrawOpts((p) => ({ ...p, roofBeam: e.target.checked }))} className="accent-[#dc2626]" />
              Roof Beam
              {drawOpts.roofBeam && (
                <input
                  type="number"
                  min={150}
                  max={1200}
                  placeholder="Depth mm"
                  aria-label="Draw roof beam depth override mm"
                  value={drawOpts.roofDepthMm}
                  onChange={(e) => setDrawOpts((p) => ({ ...p, roofDepthMm: e.target.value }))}
                  className="num w-20 rounded border border-border bg-white px-1.5 py-0.5 text-[11px]"
                />
              )}
            </label>
            <label className="inline-flex items-center gap-1.5 font-semibold text-[#1e293b] cursor-pointer">
              <input type="checkbox" checked={drawOpts.plinthBeam} onChange={(e) => setDrawOpts((p) => ({ ...p, plinthBeam: e.target.checked }))} className="accent-[#334155]" />
              Plinth Beam
              {drawOpts.plinthBeam && (
                <input
                  type="number"
                  min={150}
                  max={1200}
                  placeholder="Depth mm"
                  aria-label="Draw plinth beam depth override mm"
                  value={drawOpts.plinthDepthMm}
                  onChange={(e) => setDrawOpts((p) => ({ ...p, plinthDepthMm: e.target.value }))}
                  className="num w-20 rounded border border-border bg-white px-1.5 py-0.5 text-[11px]"
                />
              )}
            </label>
            <label className="inline-flex items-center gap-1.5 font-semibold text-[#1e293b] cursor-pointer">
              <input type="checkbox" checked={drawOpts.lintelBeam} onChange={(e) => setDrawOpts((p) => ({ ...p, lintelBeam: e.target.checked }))} className="accent-[#0d9488]" />
              Lintel Beam
              {drawOpts.lintelBeam && (
                <input
                  type="number"
                  min={100}
                  max={600}
                  placeholder="Depth mm"
                  aria-label="Draw lintel beam depth override mm"
                  value={drawOpts.lintelDepthMm}
                  onChange={(e) => setDrawOpts((p) => ({ ...p, lintelDepthMm: e.target.value }))}
                  className="num w-20 rounded border border-border bg-white px-1.5 py-0.5 text-[11px]"
                />
              )}
            </label>
            <label className="inline-flex items-center gap-1.5 font-semibold text-[#1e293b] cursor-pointer">
              <input type="checkbox" checked={drawOpts.wall} onChange={(e) => setDrawOpts((p) => ({ ...p, wall: e.target.checked }))} className="accent-[#2563eb]" />
              Wall
              {drawOpts.wall && (
                <>
                  <input
                    type="number"
                    min={75}
                    max={450}
                    placeholder="Thk mm"
                    aria-label="Draw wall thickness mm"
                    value={drawOpts.wallThicknessMm}
                    onChange={(e) => setDrawOpts((p) => ({ ...p, wallThicknessMm: e.target.value }))}
                    className="num w-16 rounded border border-border bg-white px-1.5 py-0.5 text-[11px]"
                  />
                  <select
                    aria-label="Draw wall type"
                    value={drawOpts.wallKind}
                    onChange={(e) => setDrawOpts((p) => ({ ...p, wallKind: e.target.value }))}
                    className="rounded border border-border bg-white px-1 py-0.5 text-[11px]"
                  >
                    <option value="external">Ext</option>
                    <option value="internal">Int</option>
                  </select>
                </>
              )}
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1 text-[#475569]">
                Beam Width (optional):
                <input
                  type="number"
                  min={115}
                  max={600}
                  placeholder="mm"
                  aria-label="Draw beam width override mm"
                  value={drawOpts.beamWidthMm}
                  onChange={(e) => setDrawOpts((p) => ({ ...p, beamWidthMm: e.target.value }))}
                  className="num w-16 rounded border border-border bg-white px-1.5 py-0.5 text-[11px]"
                />
              </label>
              <button
                type="button"
                onClick={() => setSnapEnabled((s) => !s)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                  snapEnabled ? 'border-[#f97316] bg-[#f97316] text-white' : 'border-border bg-white text-[#475569]'
                }`}
                title="Toggle orthogonal (H/V) and column-center snapping"
              >
                <Magnet size={11} /> Snap (H/V &amp; Cols): {snapEnabled ? 'ON' : 'OFF'}
              </button>
              {!hasAnyDrawType && (
                <span className="font-semibold text-red-600">Tick at least one checkbox to draw.</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[#9a3412]">Click and drag on the plan to place line (drawn walls include masonry + plastering).</span>
              {manualMembers.length > 0 && onUndoManualMember && (
                <button
                  type="button"
                  onClick={onUndoManualMember}
                  className="inline-flex items-center gap-1 rounded border border-border bg-white px-2 py-0.5 font-semibold text-[#1e293b] hover:border-[#f97316]"
                >
                  <Undo2 size={11} /> Undo Last
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Color-coded Role Legend */}
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-[#f8fafc] px-4 py-1 text-[10px] font-medium text-[#64748b]">
        {[
          ['Main Wall', '#2563eb'],
          ['Int Wall', '#64748b'],
          ['Compound', '#92400e'],
          ['Column/Door', '#f97316'],
          ['Beam', '#dc2626'],
          ['Win', '#16a34a'],
          ['Pool', '#0ea5e9'],
          ['Landscape', '#22c55e'],
        ].map(([lbl, hex]) => (
          <span key={lbl} className="inline-flex items-center gap-1">
            <span className="inline-block h-2 w-2 rounded-sm" style={{ background: hex }} />
            {lbl}
          </span>
        ))}
        {highlightedLayer ? (
          <span className="ml-auto rounded bg-orange-100 px-2 py-0.5 font-bold text-[#c2410c]">
            Selected layer: {highlightedLayer}
          </span>
        ) : canInspect && mode === 'select' ? (
          <span className="ml-auto text-[10px] text-[#94a3b8]">Click any wall or beam to override depth or layer role</span>
        ) : null}
      </div>

      {/* Inline Wall & Beam Inspector (NO auto-depth displayed, NO forced tab switch!) */}
      {inspectorTarget && (
        <div className="border-b border-blue-200 bg-blue-50/60 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-[#1e293b] px-2 py-0.5 font-bold text-white">
                {inspectorTarget.kind === 'wall' ? `Wall ${inspectorTarget.id}` : `Beam ${inspectorTarget.id}`}
              </span>
              <span className="num font-semibold text-[#475569]">
                Length / Span: {inspectorTarget.lengthM} m
              </span>
              {inspectorTarget.layerName && (
                <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-[#475569] border border-border">
                  Layer: {inspectorTarget.layerName}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setInspectorTarget(null)}
              className="rounded p-0.5 text-[#64748b] hover:text-[#1e293b]"
              aria-label="Close inspector"
            >
              <X size={14} />
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5 items-end">
            {inspectorTarget.kind === 'wall' && onSetLayerRole && inspectorTarget.layerName && (
              <div>
                <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                  Layer Role
                </label>
                <select
                  aria-label="Wall layer role"
                  value={currentInspectorRole}
                  onChange={(e) => onSetLayerRole(inspectorTarget.layerName, e.target.value)}
                  className="w-full rounded border border-border bg-white px-2 py-1 text-xs"
                >
                  {LAYER_ROLES.map((role) => (
                    <option key={role.id} value={role.id}>{role.label}</option>
                  ))}
                </select>
              </div>
            )}
            {(inspectorTarget.kind === 'wall' || inspectorTarget.kind === 'roof_beam') && (
              <div>
                <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                  Roof Beam Depth (mm)
                </label>
                <input
                  type="number"
                  min={150}
                  max={1200}
                  placeholder="Override mm"
                  aria-label="Override roof beam depth mm"
                  value={inspectorForm.roofDepthMm}
                  onChange={(e) => setInspectorForm((p) => ({ ...p, roofDepthMm: e.target.value }))}
                  className="num w-full rounded border border-border bg-white px-2 py-1 text-xs"
                />
              </div>
            )}
            {(inspectorTarget.kind === 'wall' || inspectorTarget.kind === 'plinth_beam') && (
              <div>
                <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                  Plinth Beam Depth (mm)
                </label>
                <input
                  type="number"
                  min={150}
                  max={1200}
                  placeholder="Override mm"
                  aria-label="Override plinth beam depth mm"
                  value={inspectorForm.plinthDepthMm}
                  onChange={(e) => setInspectorForm((p) => ({ ...p, plinthDepthMm: e.target.value }))}
                  className="num w-full rounded border border-border bg-white px-2 py-1 text-xs"
                />
              </div>
            )}
            {inspectorTarget.kind === 'wall' && (
              <div>
                <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                  Lintel Depth (mm)
                </label>
                <input
                  type="number"
                  min={100}
                  max={600}
                  placeholder="Override mm"
                  aria-label="Override lintel beam depth mm"
                  value={inspectorForm.lintelDepthMm}
                  onChange={(e) => setInspectorForm((p) => ({ ...p, lintelDepthMm: e.target.value }))}
                  className="num w-full rounded border border-border bg-white px-2 py-1 text-xs"
                />
              </div>
            )}
            <div>
              <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#475569]">
                Beam Width (mm)
              </label>
              <input
                type="number"
                min={115}
                max={600}
                placeholder="Optional mm"
                aria-label="Override beam width mm"
                value={inspectorForm.widthMm}
                onChange={(e) => setInspectorForm((p) => ({ ...p, widthMm: e.target.value }))}
                className="num w-full rounded border border-border bg-white px-2 py-1 text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={saveInspectorOverride}
                className="inline-flex items-center gap-1 rounded bg-[#f97316] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#ea580c]"
              >
                <Check size={12} /> Save
              </button>
              <button
                type="button"
                onClick={clearInspectorOverride}
                className="rounded border border-border bg-white px-2.5 py-1 text-xs font-semibold text-[#475569] hover:text-[#1e293b]"
              >
                Reset
              </button>
            </div>
          </div>
        </div>
      )}

      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        className={`block h-[420px] w-full bg-paper/40 ${
          mode === 'draw' && canDraw ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
        style={{ touchAction: 'none', overscrollBehavior: 'contain' }}
        preserveAspectRatio="xMidYMid meet"
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={() => {
          if (mode !== 'draw') drag.current = null
          setSnapIndicator(null)
        }}
      >
        <g
          ref={worldGroupRef}
          transform={`translate(${(bounds.minx + bounds.maxx) / 2} ${Y((bounds.miny + bounds.maxy) / 2)}) rotate(${rotDeg}) scale(${flipX ? -1 : 1} ${flipY ? -1 : 1}) translate(${-(bounds.minx + bounds.maxx) / 2} ${-Y((bounds.miny + bounds.maxy) / 2)})`}
        >
          {/* room fills & labels */}
          {rooms.length > 0 && rooms.map((rm) => {
            const isSite = Boolean(rm.isSiteElement || ['Swimming Pool', 'Landscape / Garden', 'Driveway / Parking', 'Planter Box'].includes(rm.type))
            if (isSite && !show.site) return null
            const isKitchen = rm.type === 'Kitchen'
            const isToilet = rm.type === 'Toilet / Bathroom'
            const isPool = rm.type === 'Swimming Pool'
            const isLand = rm.type === 'Landscape / Garden' || rm.type === 'Planter Box'
            const fill = isPool ? 'rgba(14, 165, 233, 0.22)' : isLand ? 'rgba(34, 197, 94, 0.18)' : isSite ? 'rgba(100, 116, 139, 0.16)' : isKitchen ? 'rgba(56, 189, 248, 0.14)' : isToilet ? 'rgba(16, 185, 129, 0.10)' : 'rgba(249, 115, 22, 0.04)'
            const minDim = Math.min(rm.w || 1000, rm.h || 1000)
            const dynFs = Math.min(fs * 0.85, Math.max(fs * 0.42, minDim * 0.14))
            return (
              <g key={rm.id || rm.name}>
                <rect
                  x={rm.x}
                  y={Y(rm.y + rm.h)}
                  width={rm.w}
                  height={rm.h}
                  fill={fill}
                  stroke="rgba(30, 41, 59, 0.25)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
                {show.labels && (
                  <>
                    <text
                      x={rm.x + rm.w / 2}
                      y={Y(rm.y + rm.h / 2) - dynFs * 0.52}
                      fontSize={dynFs}
                      fontWeight={700}
                      fill="#1e293b"
                      textAnchor="middle"
                      dominantBaseline="central"
                      style={{ pointerEvents: 'none' }}
                    >
                      {rm.name}
                    </text>
                    <text
                      x={rm.x + rm.w / 2}
                      y={Y(rm.y + rm.h / 2) + dynFs * 0.62}
                      fontSize={dynFs * 0.78}
                      fill="#64748b"
                      textAnchor="middle"
                      dominantBaseline="central"
                      style={{ pointerEvents: 'none' }}
                    >
                      {`${Number(rm.widthM || 0).toFixed(2)}m × ${Number(rm.lengthM || 0).toFixed(2)}m`}
                    </text>
                  </>
                )}
              </g>
            )
          })}

          {/* drawing line work */}
          {show.drawing && segments.map((s, i) => {
            const role = s.layer ? (layerRoles[s.layer] || classifyLayerName(s.layer)) : null
            const isHl = Boolean(highlightedLayer && s.layer === highlightedLayer)
            const segStroke = isHl ? '#f97316' : (role ? getLayerRoleMeta(role).color : COL.segment)
            return (
              <line
                key={`s${i}`}
                x1={s.x1} y1={Y(s.y1)} x2={s.x2} y2={Y(s.y2)}
                stroke={segStroke}
                strokeWidth={isHl ? 3.5 : 1}
                vectorEffect="non-scaling-stroke"
                style={mode === 'select' && onLayerClick && s.layer ? { cursor: 'pointer' } : { pointerEvents: mode === 'draw' ? 'none' : undefined }}
                onClick={mode === 'select' && onLayerClick && s.layer ? (e) => { e.stopPropagation(); onLayerClick(s.layer) } : undefined}
              />
            )
          })}

          {/* measured wall runs */}
          {show.walls && walls.map((w) => {
            if (w.isManual) return null
            const layerName = w.layer || (w.kind === 'internal' ? 'MANUAL-WALL-INT' : 'MANUAL-WALL-EXT')
            const role = layerRoles[layerName] || (w.kind === 'internal' ? 'wall_int' : classifyLayerName(layerName))
            if (role === 'ignore') return null
            const isHl = Boolean(highlightedLayer && layerName === highlightedLayer)
            const isSelected = inspectorTarget?.kind === 'wall' && inspectorTarget?.id === w.id
            const hasOv = Boolean(beamOverrides?.[`wall:${w.id}`])
            const wColor = isSelected ? '#f97316' : isHl ? '#f97316' : getLayerRoleMeta(role).color
            return (
              <g key={w.id}>
                <line
                  x1={w.x1} y1={Y(w.y1)} x2={w.x2} y2={Y(w.y2)}
                  stroke={wColor}
                  strokeWidth={isSelected ? 5 : isHl ? 4.5 : role === 'wall_int' ? 2 : 2.8}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  opacity={hasOv ? 1 : 0.9}
                  style={{ pointerEvents: 'none' }}
                />
                {mode === 'select' && (canInspect || onLayerClick) && (
                  <line
                    x1={w.x1} y1={Y(w.y1)} x2={w.x2} y2={Y(w.y2)}
                    stroke="transparent"
                    strokeWidth={12}
                    vectorEffect="non-scaling-stroke"
                    style={{ cursor: 'pointer' }}
                    onClick={(e) => {
                      e.stopPropagation()
                      openWallInspector(w)
                    }}
                  />
                )}
              </g>
            )
          })}

          {/* manually drawn walls (click-and-drag) */}
          {show.walls && manualWalls.map((m) => (
            <g key={`mw-${m.id}`}>
              <line
                x1={m.x1} y1={Y(m.y1)} x2={m.x2} y2={Y(m.y2)}
                stroke={m.wallKind === 'internal' ? '#475569' : '#1d4ed8'}
                strokeWidth={4}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                style={{ pointerEvents: 'none' }}
              />
              {show.labels && label(
                (m.x1 + m.x2) / 2,
                Y((m.y1 + m.y2) / 2) - fs * 0.85,
                m.wallThicknessMm ? `${m.id} · ${m.wallThicknessMm}mm` : `${m.id} (Wall)`,
                '#1d4ed8',
              )}
            </g>
          ))}

          {show.walls && highlightedWall && (
            <line
              x1={highlightedWall.x1}
              y1={Y(highlightedWall.y1)}
              x2={highlightedWall.x2}
              y2={Y(highlightedWall.y2)}
              stroke="#ef4444"
              strokeWidth={5}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              opacity={0.95}
              style={{ pointerEvents: 'none' }}
            />
          )}
          {show.walls && show.labels && walls.filter((w) => {
            if (w.isManual) return false
            const layerName = w.layer || (w.kind === 'internal' ? 'MANUAL-WALL-INT' : 'MANUAL-WALL-EXT')
            const role = layerRoles[layerName] || (w.kind === 'internal' ? 'wall_int' : classifyLayerName(layerName))
            return role !== 'ignore'
          }).map((w) => (
            <g key={`${w.id}l`}>{label((w.x1 + w.x2) / 2, Y((w.y1 + w.y2) / 2), w.id, COL.wall)}</g>
          ))}
          {show.walls && show.labels && highlightedWall && (
            <g>
              {label(
                (highlightedWall.x1 + highlightedWall.x2) / 2,
                Y((highlightedWall.y1 + highlightedWall.y2) / 2) - fs * 1.3,
                `${highlightedWall.id} · ${Math.round(highlightedWall.net_length_mm || 0)} mm`,
                '#ef4444',
              )}
            </g>
          )}

          {/* columns */}
          {show.columns && columns.map((c) => {
            if (c.x == null || c.y == null) return null
            const cx = c.x; const cy = Y(c.y)
            const cw = c.w ?? c.width_mm ?? 230
            const ch = c.h ?? c.height_mm ?? 230
            const fill = COL[c.type] || COL.opening
            return (
              <g key={c.id} transform={`rotate(${-(c.rot || 0)} ${cx} ${cy})`} style={{ pointerEvents: 'none' }}>
                <rect x={cx - cw / 2} y={cy - ch / 2} width={cw} height={ch}
                  fill={fill} fillOpacity={0.25} stroke={fill} strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke" />
              </g>
            )
          })}
          {show.columns && highlightedColumn && highlightedColumn.x != null && (
            <g style={{ pointerEvents: 'none' }}>
              <rect
                x={highlightedColumn.x - (highlightedColumn.w || 0) / 2}
                y={Y(highlightedColumn.y) - (highlightedColumn.h || 0) / 2}
                width={highlightedColumn.w || 0}
                height={highlightedColumn.h || 0}
                fill="none"
                stroke="#ef4444"
                strokeWidth={3.5}
                vectorEffect="non-scaling-stroke"
              />
              {show.labels && label(
                highlightedColumn.x,
                Y(highlightedColumn.y) - (highlightedColumn.h || 0) / 2 - fs * 1.2,
                `${highlightedColumn.id} · ${Math.round(highlightedColumn.w || 0)}×${Math.round(highlightedColumn.h || 0)} mm`,
                '#ef4444',
              )}
            </g>
          )}
          {show.columns && show.labels && columns.map((c) =>
            c.x == null ? null : <g key={`${c.id}l`}>{label(c.x, Y(c.y), c.id, COL[c.type] || COL.opening)}</g>,
          )}

          {/* derived & manual roof beams (NEVER displays auto-calculated depth!) */}
          {show.beams && roofBeams.map((b) => {
            const isSel = inspectorTarget?.kind === 'roof_beam' && inspectorTarget?.id === b.id
            return (
              <g key={`rb-${b.id}`}>
                <line
                  x1={b.x1}
                  y1={Y(b.y1)}
                  x2={b.x2}
                  y2={Y(b.y2)}
                  stroke={isSel ? '#f97316' : '#dc2626'}
                  strokeWidth={isSel ? 4 : b.hasDepthOverride || b.isManual ? 3 : 2.2}
                  strokeDasharray="6 3"
                  vectorEffect="non-scaling-stroke"
                  opacity={0.9}
                  style={{ pointerEvents: 'none' }}
                />
                {mode === 'select' && canInspect && (
                  <line
                    x1={b.x1} y1={Y(b.y1)} x2={b.x2} y2={Y(b.y2)}
                    stroke="transparent"
                    strokeWidth={11}
                    vectorEffect="non-scaling-stroke"
                    style={{ cursor: 'pointer' }}
                    onClick={(e) => {
                      e.stopPropagation()
                      openBeamInspector(b, 'roof')
                    }}
                  />
                )}
                {show.labels && label(
                  (b.x1 + b.x2) / 2,
                  Y((b.y1 + b.y2) / 2) + fs * 0.9,
                  formatBeamOverrideLabel(b),
                  b.hasDepthOverride ? '#9a3412' : '#b91c1c',
                )}
              </g>
            )
          })}

          {/* manually drawn plinth & lintel beams */}
          {show.beams && manualPlinthBeams.map((b) => (
            <g key={`mpb-${b.id}`} style={{ pointerEvents: 'none' }}>
              <line
                x1={b.x1} y1={Y(b.y1)} x2={b.x2} y2={Y(b.y2)}
                stroke="#334155"
                strokeWidth={2.4}
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
              {show.labels && label(
                (b.x1 + b.x2) / 2,
                Y((b.y1 + b.y2) / 2) + fs * 1.75,
                formatBeamOverrideLabel(b),
                '#334155',
              )}
            </g>
          ))}
          {show.beams && manualLintelBeams.map((b) => (
            <g key={`mlb-${b.id}`} style={{ pointerEvents: 'none' }}>
              <line
                x1={b.x1} y1={Y(b.y1)} x2={b.x2} y2={Y(b.y2)}
                stroke="#0d9488"
                strokeWidth={2.4}
                strokeDasharray="2 3"
                vectorEffect="non-scaling-stroke"
              />
              {show.labels && label(
                (b.x1 + b.x2) / 2,
                Y((b.y1 + b.y2) / 2) - fs * 1.75,
                formatBeamOverrideLabel(b),
                '#0f766e',
              )}
            </g>
          ))}

          {/* openings (windows / doors / gates) */}
          {show.openings && openings.filter((o) => o.in_view && o.x != null).map((o) => {
            const color = COL[o.type] || COL.opening
            return <circle key={o.id} cx={o.x} cy={Y(o.y)} r={r} fill={color} fillOpacity={0.9}
              stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }} />
          })}
          {show.openings && highlightedOpening && highlightedOpening.x != null && (
            <g style={{ pointerEvents: 'none' }}>
              <circle
                cx={highlightedOpening.x}
                cy={Y(highlightedOpening.y)}
                r={r * 1.5}
                fill="none"
                stroke="#ef4444"
                strokeWidth={3}
                vectorEffect="non-scaling-stroke"
              />
              {show.labels && label(
                highlightedOpening.x,
                Y(highlightedOpening.y) - r * 3.4,
                `${highlightedOpening.id} · ${Math.round(highlightedOpening.width_mm || 0)} mm`,
                '#ef4444',
              )}
            </g>
          )}
          {show.openings && show.labels && openings.filter((o) => o.in_view && o.x != null).map((o) => (
            <g key={`${o.id}l`}>{label(o.x, Y(o.y) - r * 1.8, o.name, COL[o.type] || COL.opening)}</g>
          ))}

          {/* snap ring indicator & rubber-band draw preview */}
          {mode === 'draw' && snapIndicator && (
            <circle
              cx={snapIndicator.x}
              cy={Y(snapIndicator.y)}
              r={r * 1.9}
              fill="rgba(249, 115, 22, 0.16)"
              stroke="#f97316"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              style={{ pointerEvents: 'none' }}
            />
          )}
          {mode === 'draw' && drawDraft && (
            <g style={{ pointerEvents: 'none' }}>
              <line
                x1={drawDraft.start.x}
                y1={Y(drawDraft.start.y)}
                x2={drawDraft.end.x}
                y2={Y(drawDraft.end.y)}
                stroke="#f97316"
                strokeWidth={3.5}
                strokeDasharray="8 4"
                vectorEffect="non-scaling-stroke"
              />
              <circle cx={drawDraft.start.x} cy={Y(drawDraft.start.y)} r={r * 1.2} fill="#f97316" />
              <circle cx={drawDraft.end.x} cy={Y(drawDraft.end.y)} r={r * 1.2} fill="#f97316" />
              {draftLenM >= 0.05 && label(
                (drawDraft.start.x + drawDraft.end.x) / 2,
                Y((drawDraft.start.y + drawDraft.end.y) / 2) - fs * 1.25,
                `${draftLenM.toFixed(2)} m`,
                '#c2410c',
              )}
            </g>
          )}
        </g>
      </svg>

      {/* Manually Drawn Members Compact List */}
      {canDraw && manualMembers.length > 0 && (
        <div className="border-t border-border bg-[#f8fafc] px-4 py-2.5 text-xs">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#475569]">
              Drawn Members ({manualMembers.length})
            </span>
            {onUndoManualMember && (
              <button
                type="button"
                onClick={onUndoManualMember}
                className="inline-flex items-center gap-1 rounded border border-border bg-white px-2 py-0.5 text-[11px] font-semibold text-[#475569] hover:text-[#1e293b]"
              >
                <Undo2 size={11} /> Undo Last
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {manualMembers.map((m) => {
              const lenM = (Math.hypot(m.x2 - m.x1, m.y2 - m.y1) / 1000).toFixed(2)
              const isEditing = editingMemberId === m.id && memberDraft
              return (
                <div key={m.id} className="rounded-md border border-border bg-white px-2.5 py-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="num font-bold text-[#1e293b]">{m.id}</span>
                      <span className="num text-[#64748b]">{lenM} m</span>
                      {formatMemberTags(m).map((t) => (
                        <span key={t} className="rounded bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-semibold text-[#334155]">
                          {t}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-1">
                      {onUpdateManualMember && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditing) {
                              setEditingMemberId(null)
                              setMemberDraft(null)
                            } else {
                              setEditingMemberId(m.id)
                              setMemberDraft({ ...m })
                            }
                          }}
                          className="rounded border border-border p-1 text-[#475569] hover:text-[#1e293b]"
                          title="Edit member"
                        >
                          <Pencil size={11} />
                        </button>
                      )}
                      {onDeleteManualMember && (
                        <button
                          type="button"
                          onClick={() => onDeleteManualMember(m.id)}
                          className="rounded border border-border p-1 text-red-600 hover:bg-red-50"
                          title="Delete member"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                  {isEditing && (
                    <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-border pt-2 text-[11px]">
                      {m.roofBeam && (
                        <label className="text-[#475569]">
                          Roof Depth (mm)
                          <input type="number" placeholder="mm" value={memberDraft.roofDepthMm ?? ''} onChange={(e) => setMemberDraft((d) => ({ ...d, roofDepthMm: e.target.value }))} className="num ml-1 w-16 rounded border border-border px-1 py-0.5" />
                        </label>
                      )}
                      {m.plinthBeam && (
                        <label className="text-[#475569]">
                          Plinth Depth (mm)
                          <input type="number" placeholder="mm" value={memberDraft.plinthDepthMm ?? ''} onChange={(e) => setMemberDraft((d) => ({ ...d, plinthDepthMm: e.target.value }))} className="num ml-1 w-16 rounded border border-border px-1 py-0.5" />
                        </label>
                      )}
                      {m.lintelBeam && (
                        <label className="text-[#475569]">
                          Lintel Depth (mm)
                          <input type="number" placeholder="mm" value={memberDraft.lintelDepthMm ?? ''} onChange={(e) => setMemberDraft((d) => ({ ...d, lintelDepthMm: e.target.value }))} className="num ml-1 w-16 rounded border border-border px-1 py-0.5" />
                        </label>
                      )}
                      {(m.roofBeam || m.plinthBeam || m.lintelBeam) && (
                        <label className="text-[#475569]">
                          Beam W (mm)
                          <input type="number" placeholder="mm" value={memberDraft.beamWidthMm ?? ''} onChange={(e) => setMemberDraft((d) => ({ ...d, beamWidthMm: e.target.value }))} className="num ml-1 w-16 rounded border border-border px-1 py-0.5" />
                        </label>
                      )}
                      {m.wall && (
                        <label className="text-[#475569]">
                          Wall Thk (mm)
                          <input type="number" placeholder="mm" value={memberDraft.wallThicknessMm ?? ''} onChange={(e) => setMemberDraft((d) => ({ ...d, wallThicknessMm: e.target.value }))} className="num ml-1 w-16 rounded border border-border px-1 py-0.5" />
                        </label>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateManualMember(m.id, {
                            roofDepthMm: parseOptionalMm(memberDraft.roofDepthMm),
                            plinthDepthMm: parseOptionalMm(memberDraft.plinthDepthMm),
                            lintelDepthMm: parseOptionalMm(memberDraft.lintelDepthMm),
                            beamWidthMm: parseOptionalMm(memberDraft.beamWidthMm),
                            wallThicknessMm: parseOptionalMm(memberDraft.wallThicknessMm),
                          })
                          setEditingMemberId(null)
                          setMemberDraft(null)
                        }}
                        className="rounded bg-[#f97316] px-2 py-0.5 font-bold text-white hover:bg-[#ea580c]"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => { setEditingMemberId(null); setMemberDraft(null) }}
                        className="rounded border border-border px-2 py-0.5 text-[#475569]"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-5 py-2 text-xs text-ink/60">
        <span><b className="text-blueprint">R#</b> wall run</span>
        <span><span className="inline-block h-2 w-2 rounded-sm" style={{ background: COL['RC Column'] }} /> RC column</span>
        <span><span className="inline-block h-2 w-2 rounded-sm" style={{ background: COL['MS Column'] }} /> MS column</span>
        <span><span className="inline-block h-2 w-2 rounded-full" style={{ background: COL.window }} /> window</span>
        <span><span className="inline-block h-2 w-2 rounded-full" style={{ background: COL.door }} /> door</span>
        <span><span className="inline-block h-2 w-2 rounded-full" style={{ background: COL.gate }} /> gate</span>
        <span className="text-ink/40">· drag to pan · scroll to zoom · click wall/beam to override</span>
      </div>
    </div>
  )
}
