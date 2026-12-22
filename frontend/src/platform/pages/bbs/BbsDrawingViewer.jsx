import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Maximize2, Target, ZoomIn, ZoomOut } from 'lucide-react'

const STATUS_COLOR = {
  confirmed: '#16a34a',
  inferred: '#d97706',
  missing: '#dc2626',
}

function ToggleChip({ on, onClick, color, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
        on
          ? 'border-[#1e293b]/15 bg-white text-[#1e293b]'
          : 'border-[#1e293b]/10 bg-[#f8fafc] text-[#94a3b8]'
      }`}
    >
      <span
        className="inline-block h-2 w-2 rounded-full"
        style={{ background: on ? color : '#cbd5e1' }}
      />
      {children}
    </button>
  )
}

function buildPolylinePath(vertices = [], isClosed = false, offsetX = 0, offsetY = 0) {
  if (!vertices.length) return ''
  const parts = vertices.map((v, i) => {
    const x = v[0] - offsetX
    const y = -(v[1] - offsetY)
    return `${i === 0 ? 'M' : 'L'} ${x} ${y}`
  })
  if (isClosed) parts.push('Z')
  return parts.join(' ')
}

function buildArcPath(geom, offsetX = 0, offsetY = 0) {
  const cx = geom.cx_mm - offsetX
  const cy = -(geom.cy_mm - offsetY)
  const r = geom.radius_mm
  const sa = (geom.start_angle_deg * Math.PI) / 180
  const ea = (geom.end_angle_deg * Math.PI) / 180
  const sweep = geom.sweep_angle_deg || 0
  if (sweep >= 359.9) {
    return null
  }
  const x1 = cx + r * Math.cos(sa)
  const y1 = cy - r * Math.sin(sa)
  const x2 = cx + r * Math.cos(ea)
  const y2 = cy - r * Math.sin(ea)
  const largeArc = sweep > 180 ? 1 : 0
  return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 0 ${x2} ${y2}`
}

/**
 * Interactive source-DXF + structural element / reinforcement highlighter.
 * Mirrors PlanView's pan/zoom/SVG-download ergonomics using normalized mm coords.
 */
export default function BbsDrawingViewer({
  inventorySummary,
  entities = [],
  elements = [],
  selectedElementId = null,
  highlightedSourceUids = [],
  onSelectElement,
  fileName = 'bbs-drawing',
}) {
  const coordNorm = inventorySummary?.coordinate_normalization
  const offsetX = coordNorm?.origin_offset_mm?.[0] || 0
  const offsetY = coordNorm?.origin_offset_mm?.[1] || 0

  const bounds = useMemo(() => {
    const nb = coordNorm?.normalized_bounds_mm
    if (nb && nb.length === 4 && nb[2] > nb[0] && nb[3] > nb[1]) {
      return { minx: nb[0], miny: nb[1], maxx: nb[2], maxy: nb[3] }
    }
    const xs = []
    const ys = []
    for (const el of elements) {
      if (el.bbox_mm && el.bbox_mm.length === 4) {
        xs.push(el.bbox_mm[0] - offsetX, el.bbox_mm[2] - offsetX)
        ys.push(el.bbox_mm[1] - offsetY, el.bbox_mm[3] - offsetY)
      }
    }
    if (!xs.length) return null
    return {
      minx: Math.min(...xs),
      miny: Math.min(...ys),
      maxx: Math.max(...xs),
      maxy: Math.max(...ys),
    }
  }, [coordNorm, elements, offsetX, offsetY])

  const initVb = useMemo(() => {
    if (!bounds) return { x: -500, y: -500, w: 1000, h: 1000 }
    const span = Math.max(bounds.maxx - bounds.minx, bounds.maxy - bounds.miny, 400)
    const pad = span * 0.08 + 100
    return {
      x: bounds.minx - pad,
      y: -bounds.maxy - pad,
      w: Math.max(bounds.maxx - bounds.minx, 200) + 2 * pad,
      h: Math.max(bounds.maxy - bounds.miny, 200) + 2 * pad,
    }
  }, [bounds])

  const [vb, setVb] = useState(initVb)
  const [show, setShow] = useState({
    geometry: true,
    elements: true,
    text: true,
    leaders: true,
    labels: true,
  })
  const svgRef = useRef(null)
  const drag = useRef(null)

  useEffect(() => {
    setVb(initVb)
  }, [initVb])

  const highlightSet = useMemo(
    () => new Set(highlightedSourceUids || []),
    [highlightedSourceUids]
  )
  const activeElement = useMemo(
    () => elements.find((e) => e.id === selectedElementId) || null,
    [elements, selectedElementId]
  )

  const renderableEntities = useMemo(
    () =>
      (entities || [])
        .filter((e) => e.space === 'model' || e.space === 'block_instance')
        .slice(0, 6000),
    [entities]
  )

  useEffect(() => {
    const el = svgRef.current
    if (!el) return undefined
    function handleWheel(e) {
      e.preventDefault()
      const box = el.getBoundingClientRect()
      if (!box.width || !box.height) return
      const f = e.deltaY < 0 ? 0.85 : 1 / 0.85
      setVb((v) => {
        const px = v.x + ((e.clientX - box.left) / box.width) * v.w
        const py = v.y + ((e.clientY - box.top) / box.height) * v.h
        return {
          x: px - (px - v.x) * f,
          y: py - (py - v.y) * f,
          w: v.w * f,
          h: v.h * f,
        }
      })
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [bounds, renderableEntities.length])

  function onDown(e) {
    drag.current = { cx: e.clientX, cy: e.clientY, vb }
  }

  function onMove(e) {
    if (!drag.current || !svgRef.current) return
    const box = svgRef.current.getBoundingClientRect()
    const dx = ((e.clientX - drag.current.cx) / box.width) * drag.current.vb.w
    const dy = ((e.clientY - drag.current.cy) / box.height) * drag.current.vb.h
    setVb({
      ...drag.current.vb,
      x: drag.current.vb.x - dx,
      y: drag.current.vb.y - dy,
    })
  }

  function onUp() {
    drag.current = null
  }

  function zoom(factor) {
    setVb((v) => ({
      x: v.x + (v.w * (1 - factor)) / 2,
      y: v.y + (v.h * (1 - factor)) / 2,
      w: v.w * factor,
      h: v.h * factor,
    }))
  }

  function focusSelected() {
    if (!activeElement?.bbox_mm) return
    const [x0, y0, x1, y1] = activeElement.bbox_mm
    const nx0 = x0 - offsetX
    const ny0 = y0 - offsetY
    const nx1 = x1 - offsetX
    const ny1 = y1 - offsetY
    const pad = Math.max(nx1 - nx0, ny1 - ny0, 800) * 0.6
    setVb({
      x: nx0 - pad,
      y: -ny1 - pad,
      w: Math.max(nx1 - nx0, 400) + 2 * pad,
      h: Math.max(ny1 - ny0, 400) + 2 * pad,
    })
  }

  function downloadSvg() {
    const svg = svgRef.current
    if (!svg) return
    const clone = svg.cloneNode(true)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${clone.outerHTML}`], {
      type: 'image/svg+xml;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${String(fileName).replace(/\.dxf$/i, '')}.bbs-review.svg`
    a.click()
    URL.revokeObjectURL(url)
  }

  const fs = Math.max(vb.w / 55, 8)

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div>
          <h3 className="text-sm font-bold text-[#1e293b]">Source DXF Review Canvas</h3>
          <p className="text-[11px] font-medium text-[#64748b]">
            Click any element boundary or list item to highlight its source DXF geometry
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <ToggleChip on={show.geometry} onClick={() => setShow((s) => ({ ...s, geometry: !s.geometry }))} color="#64748b">
            DXF
          </ToggleChip>
          <ToggleChip on={show.elements} onClick={() => setShow((s) => ({ ...s, elements: !s.elements }))} color="#f97316">
            Elements
          </ToggleChip>
          <ToggleChip on={show.text} onClick={() => setShow((s) => ({ ...s, text: !s.text }))} color="#1e293b">
            Text
          </ToggleChip>
          <ToggleChip on={show.leaders} onClick={() => setShow((s) => ({ ...s, leaders: !s.leaders }))} color="#A8AE8A">
            Leaders
          </ToggleChip>
          <ToggleChip on={show.labels} onClick={() => setShow((s) => ({ ...s, labels: !s.labels }))} color="#16a34a">
            Labels
          </ToggleChip>
          <button
            type="button"
            onClick={focusSelected}
            disabled={!activeElement?.bbox_mm}
            title="Focus selected element"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#1e293b] hover:border-[#f97316] disabled:opacity-40"
          >
            <Target size={14} />
          </button>
          <button
            type="button"
            onClick={() => zoom(1 / 0.8)}
            title="Zoom out"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#1e293b] hover:border-[#f97316]"
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            onClick={() => zoom(0.8)}
            title="Zoom in"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#1e293b] hover:border-[#f97316]"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            onClick={() => setVb(initVb)}
            title="Fit drawing"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-[#1e293b] hover:border-[#f97316]"
          >
            <Maximize2 size={14} />
          </button>
          <button
            type="button"
            onClick={downloadSvg}
            title="Download SVG"
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-[#1e293b] hover:border-[#f97316]"
          >
            <Download size={13} /> SVG
          </button>
        </div>
      </div>

      {!bounds && renderableEntities.length === 0 ? (
        <div className="flex h-[420px] items-center justify-center bg-[#f8fafc] text-sm font-medium text-[#64748b]">
          No geometry available to display. Upload a DXF drawing to inspect it here.
        </div>
      ) : (
        <svg
          ref={svgRef}
          viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
          className="block h-[460px] w-full cursor-grab bg-[#f8fafc] active:cursor-grabbing"
          preserveAspectRatio="xMidYMid meet"
          onMouseDown={onDown}
          onMouseMove={onMove}
          onMouseUp={onUp}
          onMouseLeave={onUp}
        >
          {/* Raw DXF entities */}
          {show.geometry &&
            renderableEntities.map((ent) => {
              const g = ent.geometry || {}
              const isHighlighted = highlightSet.has(ent.uid)
              const stroke = isHighlighted ? '#f97316' : '#94a3b8'
              const sw = isHighlighted ? 3.2 : 1.0
              const opacity = highlightSet.size > 0 ? (isHighlighted ? 1 : 0.3) : 0.85

              if (ent.entity_type === 'LINE') {
                return (
                  <line
                    key={ent.uid}
                    x1={g.x1_mm - offsetX}
                    y1={-(g.y1_mm - offsetY)}
                    x2={g.x2_mm - offsetX}
                    y2={-(g.y2_mm - offsetY)}
                    stroke={stroke}
                    strokeWidth={sw}
                    vectorEffect="non-scaling-stroke"
                    opacity={opacity}
                  />
                )
              }
              if (ent.entity_type === 'LWPOLYLINE' || ent.entity_type === 'POLYLINE') {
                const d = buildPolylinePath(g.vertices_mm || [], Boolean(ent.is_closed), offsetX, offsetY)
                if (!d) return null
                return (
                  <path
                    key={ent.uid}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={sw}
                    vectorEffect="non-scaling-stroke"
                    opacity={opacity}
                  />
                )
              }
              if (ent.entity_type === 'CIRCLE') {
                return (
                  <circle
                    key={ent.uid}
                    cx={g.cx_mm - offsetX}
                    cy={-(g.cy_mm - offsetY)}
                    r={g.radius_mm}
                    fill={isHighlighted ? 'rgba(249,115,22,0.18)' : 'none'}
                    stroke={stroke}
                    strokeWidth={sw}
                    vectorEffect="non-scaling-stroke"
                    opacity={opacity}
                  />
                )
              }
              if (ent.entity_type === 'ARC') {
                const d = buildArcPath(g, offsetX, offsetY)
                if (!d) {
                  return (
                    <circle
                      key={ent.uid}
                      cx={g.cx_mm - offsetX}
                      cy={-(g.cy_mm - offsetY)}
                      r={g.radius_mm}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={sw}
                      vectorEffect="non-scaling-stroke"
                      opacity={opacity}
                    />
                  )
                }
                return (
                  <path
                    key={ent.uid}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={sw}
                    vectorEffect="non-scaling-stroke"
                    opacity={opacity}
                  />
                )
              }
              if (ent.entity_type === 'LEADER' && show.leaders) {
                const d = buildPolylinePath(g.points_mm || [], false, offsetX, offsetY)
                if (!d) return null
                return (
                  <path
                    key={ent.uid}
                    d={d}
                    fill="none"
                    stroke={isHighlighted ? '#f97316' : '#A8AE8A'}
                    strokeWidth={isHighlighted ? 2.5 : 1}
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                    opacity={opacity}
                  />
                )
              }
              if ((ent.entity_type === 'TEXT' || ent.entity_type === 'MTEXT') && show.text) {
                const textVal = String(g.text || '').trim()
                if (!textVal) return null
                return (
                  <text
                    key={ent.uid}
                    x={g.x_mm - offsetX}
                    y={-(g.y_mm - offsetY)}
                    fontSize={fs * 0.72}
                    fill={isHighlighted ? '#ea580c' : '#475569'}
                    fontWeight={isHighlighted ? '700' : '500'}
                    opacity={highlightSet.size > 0 ? (isHighlighted ? 1 : 0.35) : 0.8}
                    style={{ pointerEvents: 'none' }}
                  >
                    {textVal.slice(0, 42)}
                  </text>
                )
              }
              return null
            })}

          {/* Structural element overlays */}
          {show.elements &&
            elements.map((el) => {
              if (!el.bbox_mm || el.bbox_mm.length !== 4) return null
              const [x0, y0, x1, y1] = el.bbox_mm
              const rx = x0 - offsetX
              const ry = -(y1 - offsetY)
              const rw = Math.max(x1 - x0, fs * 0.8)
              const rh = Math.max(y1 - y0, fs * 0.8)
              const isSelected = el.id === selectedElementId
              const color = isSelected ? '#f97316' : STATUS_COLOR[el.status] || '#64748b'
              return (
                <g
                  key={el.id}
                  onClick={(e) => {
                    e.stopPropagation()
                    onSelectElement?.(el.id)
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <rect
                    x={rx}
                    y={ry}
                    width={rw}
                    height={rh}
                    fill={color}
                    fillOpacity={isSelected ? 0.16 : 0.06}
                    stroke={color}
                    strokeWidth={isSelected ? 3.2 : 1.6}
                    strokeDasharray={el.status === 'missing' ? '6 4' : undefined}
                    vectorEffect="non-scaling-stroke"
                  />
                  {show.labels && (
                    <text
                      x={rx + rw / 2}
                      y={ry - fs * 0.35}
                      fontSize={fs * 0.85}
                      fontWeight="700"
                      textAnchor="middle"
                      fill={color}
                      stroke="#ffffff"
                      strokeWidth={fs * 0.22}
                      paintOrder="stroke"
                      style={{ pointerEvents: 'none' }}
                    >
                      {el.mark || el.element_type}
                    </text>
                  )}
                </g>
              )
            })}
        </svg>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-white px-4 py-2 text-[11px] font-medium text-[#64748b]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#16a34a]" /> Confirmed
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#d97706]" /> Inferred
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#dc2626]" /> Missing
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#f97316]" /> Selected Source Geometry
          </span>
        </div>
        <span className="tabular-mono">
          {renderableEntities.length} entities rendered · units: {inventorySummary?.units?.unit_name || '—'}
        </span>
      </div>
    </div>
  )
}
