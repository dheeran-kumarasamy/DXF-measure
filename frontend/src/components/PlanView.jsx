import React, { useState, useRef, useMemo, useEffect } from 'react'
import { ZoomIn, ZoomOut, Maximize2, Download, RotateCcw, RotateCw, FlipHorizontal2, FlipVertical2 } from 'lucide-react'
import { classifyLayerName, getLayerRoleMeta } from '../platform/bridge/boqStudioStandards.js'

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

/**
 * Schematic plan: the drawing's line work with the measured entities identified
 * and numbered — walls R#, columns C#, windows/doors/gates by schedule name.
 * Pan (drag), zoom (wheel / buttons), and per-layer toggles.
 */
export default function PlanView({
  plan,
  fileName = 'drawing',
  selectedEntityId = null,
  onClearSelection,
  layerRoles = {},
  highlightedLayer = '',
  onLayerClick,
}) {
  const bounds = plan?.bounds
  const init = useMemo(() => {
    if (!bounds) return null
    const span = Math.max(bounds.maxx - bounds.minx, bounds.maxy - bounds.miny)
    const pad = span * 0.04 + 100
    return {
      x: bounds.minx - pad,
      y: -bounds.maxy - pad,             // flip Y: screen y = −world y
      w: bounds.maxx - bounds.minx + 2 * pad,
      h: bounds.maxy - bounds.miny + 2 * pad,
    }
  }, [bounds])

  const [vb, setVb] = useState(init)
  const [show, setShow] = useState({ drawing: true, walls: true, columns: true, openings: true, site: true, labels: true })
  const [query, setQuery] = useState('')
  const [rotDeg, setRotDeg] = useState(0)
  const [flipX, setFlipX] = useState(false)
  const [flipY, setFlipY] = useState(false)
  const svgRef = useRef(null)
  const drag = useRef(null)
  useEffect(() => { setVb(init) }, [init])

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
  const fs = vb.w / 46                  // label size scales with the view
  const r = vb.w / 110                  // opening marker radius
  const Y = (y) => -y

  function onDown(e) { drag.current = { cx: e.clientX, cy: e.clientY, vb } }
  function onMove(e) {
    if (!drag.current) return
    const box = svgRef.current.getBoundingClientRect()
    const rawDx = ((e.clientX - drag.current.cx) / box.width) * drag.current.vb.w
    const rawDy = ((e.clientY - drag.current.cy) / box.height) * drag.current.vb.h
    // Inverse transform screen drag into rotated/mirrored drawing axes
    const rad = (-rotDeg * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    const rdx = rawDx * cos - rawDy * sin
    const rdy = rawDx * sin + rawDy * cos
    const dx = flipX ? -rdx : rdx
    const dy = flipY ? -rdy : rdy
    setVb({ ...drag.current.vb, x: drag.current.vb.x - dx, y: drag.current.vb.y - dy })
  }
  function onUp() { drag.current = null }
  function zoom(f) {
    setVb((v) => ({ x: v.x + (v.w * (1 - f)) / 2, y: v.y + (v.h * (1 - f)) / 2, w: v.w * f, h: v.h * f }))
  }

  function focusRun() {
    if (highlightedWall) {
      const minx = Math.min(highlightedWall.x1, highlightedWall.x2)
      const maxx = Math.max(highlightedWall.x1, highlightedWall.x2)
      const miny = Math.min(highlightedWall.y1, highlightedWall.y2)
      const maxy = Math.max(highlightedWall.y1, highlightedWall.y2)
      const pad = Math.max((maxx - minx), (maxy - miny), 600) * 0.9
      setVb({
        x: minx - pad,
        y: -maxy - pad,
        w: (maxx - minx) + 2 * pad,
        h: (maxy - miny) + 2 * pad,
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
      const pad = Math.max((highlightedOpening.width_mm || 0), 600) * 1.2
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

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">Drawing</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value.toUpperCase())}
            placeholder="Find entity (R13, C2, O4)"
            className="num w-36 rounded-md border border-border bg-white px-2 py-1 text-xs outline-none focus:border-blueprint"
          />
          <button
            type="button"
            onClick={focusRun}
            className="rounded-md border border-border bg-white px-2 py-1 text-xs font-medium text-ink/70 hover:text-blueprint"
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
          <Toggle on={show.openings} set={(v) => setShow({ ...show, openings: v })} color={COL.window}>Openings</Toggle>
          <Toggle on={show.site} set={(v) => setShow({ ...show, site: v })} color="#0ea5e9">Site</Toggle>
          <Toggle on={show.labels} set={(v) => setShow({ ...show, labels: v })} color="#14181F">Labels</Toggle>
          <span className="mx-1 h-4 w-px bg-border" />
          <button type="button" onClick={() => setRotDeg((d) => (d + 270) % 360)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Rotate −90°"><RotateCcw size={13} /></button>
          <input type="range" min={0} max={359} value={rotDeg} onChange={(e) => setRotDeg(Number(e.target.value))} aria-label="Rotate plan angle" className="w-16 accent-[#f97316]" />
          <button type="button" onClick={() => setRotDeg((d) => (d + 90) % 360)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Rotate +90°"><RotateCw size={13} /></button>
          <button type="button" onClick={() => setFlipX((v) => !v)} className={`rounded-md border p-1 ${flipX ? 'border-[#f97316] bg-orange-50 text-[#f97316]' : 'border-border bg-white text-ink/60'}`} title="Mirror Horizontal"><FlipHorizontal2 size={13} /></button>
          <button type="button" onClick={() => setFlipY((v) => !v)} className={`rounded-md border p-1 ${flipY ? 'border-[#f97316] bg-orange-50 text-[#f97316]' : 'border-border bg-white text-ink/60'}`} title="Mirror Vertical"><FlipVertical2 size={13} /></button>
          <span className="mx-1 h-4 w-px bg-border" />
          <button type="button" onClick={downloadSvg} className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs font-medium text-ink/70 hover:text-blueprint" title="Download drawing (SVG)">
            <Download size={14} /> SVG
          </button>
          <button type="button" onClick={() => zoom(1 / 0.8)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Zoom out"><ZoomOut size={15} /></button>
          <button type="button" onClick={() => zoom(0.8)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Zoom in"><ZoomIn size={15} /></button>
          <button type="button" onClick={() => setVb(init)} className="rounded-md border border-border bg-white p-1 text-ink/60 hover:text-blueprint" title="Fit"><Maximize2 size={15} /></button>
        </div>
      </div>

      {/* Color-coded Role Legend */}
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-[#f8fafc] px-4 py-1 text-[10px] font-medium text-[#64748b]">
        {[
          ['Main Wall', '#2563eb'],
          ['Int Wall', '#64748b'],
          ['Compound', '#92400e'],
          ['Column/Door', '#f97316'],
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
        ) : onLayerClick ? (
          <span className="ml-auto text-[10px] text-[#94a3b8]">Click any wall line to reassign its layer role</span>
        ) : null}
      </div>

      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        className="block h-[420px] w-full cursor-grab bg-paper/40 active:cursor-grabbing"
        style={{ touchAction: 'none', overscrollBehavior: 'contain' }}
        preserveAspectRatio="xMidYMid meet"
        onMouseDown={onDown} onMouseMove={onMove}
        onMouseUp={onUp} onMouseLeave={onUp}
      >
        <g transform={`translate(${(bounds.minx + bounds.maxx) / 2} ${Y((bounds.miny + bounds.maxy) / 2)}) rotate(${rotDeg}) scale(${flipX ? -1 : 1} ${flipY ? -1 : 1}) translate(${-(bounds.minx + bounds.maxx) / 2} ${-Y((bounds.miny + bounds.maxy) / 2)})`}>
        {/* room fills & labels (Manual Room Builder + Site Elements) */}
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
              style={onLayerClick && s.layer ? { cursor: 'pointer' } : undefined}
              onClick={onLayerClick && s.layer ? (e) => { e.stopPropagation(); onLayerClick(s.layer) } : undefined}
            />
          )
        })}

        {/* measured wall runs */}
        {show.walls && walls.map((w) => {
          const layerName = w.layer || (w.kind === 'internal' ? 'MANUAL-WALL-INT' : 'MANUAL-WALL-EXT')
          const role = layerRoles[layerName] || (w.kind === 'internal' ? 'wall_int' : classifyLayerName(layerName))
          if (role === 'ignore') return null
          const isHl = Boolean(highlightedLayer && layerName === highlightedLayer)
          const wColor = isHl ? '#f97316' : getLayerRoleMeta(role).color
          return (
            <line
              key={w.id}
              x1={w.x1} y1={Y(w.y1)} x2={w.x2} y2={Y(w.y2)}
              stroke={wColor}
              strokeWidth={isHl ? 4.5 : role === 'wall_int' ? 2 : 2.8}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              opacity={0.9}
              style={onLayerClick ? { cursor: 'pointer' } : undefined}
              onClick={onLayerClick ? (e) => { e.stopPropagation(); onLayerClick(layerName) } : undefined}
            />
          )
        })}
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
          />
        )}
        {show.walls && show.labels && walls.map((w) => (
          <g key={`${w.id}l`}>{label((w.x1 + w.x2) / 2, Y((w.y1 + w.y2) / 2), w.id, COL.wall)}</g>
        ))}
        {show.walls && show.labels && highlightedWall && (
          <g>
            {label(
              (highlightedWall.x1 + highlightedWall.x2) / 2,
              Y((highlightedWall.y1 + highlightedWall.y2) / 2) - (fs * 1.3),
              `${highlightedWall.id} · ${Math.round(highlightedWall.net_length_mm || 0)} mm`,
              '#ef4444'
            )}
          </g>
        )}

        {/* columns */}
        {show.columns && columns.map((c) => {
          if (c.x == null || c.y == null) return null
          const cx = c.x, cy = Y(c.y)
          const cw = c.w ?? c.width_mm ?? 230
          const ch = c.h ?? c.height_mm ?? 230
          const fill = COL[c.type] || COL.opening
          return (
            <g key={c.id} transform={`rotate(${-(c.rot || 0)} ${cx} ${cy})`}>
              <rect x={cx - cw / 2} y={cy - ch / 2} width={cw} height={ch}
                fill={fill} fillOpacity={0.25} stroke={fill} strokeWidth={1.5}
                vectorEffect="non-scaling-stroke" />
            </g>
          )
        })}
        {show.columns && highlightedColumn && highlightedColumn.x != null && (
          <g>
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
              '#ef4444'
            )}
          </g>
        )}
        {show.columns && show.labels && columns.map((c) =>
          c.x == null ? null : <g key={`${c.id}l`}>{label(c.x, Y(c.y), c.id, COL[c.type] || COL.opening)}</g>
        )}

        {/* openings (windows / doors / gates) */}
        {show.openings && openings.filter((o) => o.in_view && o.x != null).map((o) => {
          const color = COL[o.type] || COL.opening
          return <circle key={o.id} cx={o.x} cy={Y(o.y)} r={r} fill={color} fillOpacity={0.9}
            stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        })}
        {show.openings && highlightedOpening && highlightedOpening.x != null && (
          <g>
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
              '#ef4444'
            )}
          </g>
        )}
        {show.openings && show.labels && openings.filter((o) => o.in_view && o.x != null).map((o) => (
          <g key={`${o.id}l`}>{label(o.x, Y(o.y) - r * 1.8, o.name, COL[o.type] || COL.opening)}</g>
        ))}
        {/* close transform group before </svg> */}
        </g>
      </svg>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-5 py-2 text-xs text-ink/60">
        <span><b className="text-blueprint">R#</b> wall run</span>
        <span><span className="inline-block h-2 w-2 rounded-sm" style={{ background: COL['RC Column'] }} /> RC column</span>
        <span><span className="inline-block h-2 w-2 rounded-sm" style={{ background: COL['MS Column'] }} /> MS column</span>
        <span><span className="inline-block h-2 w-2 rounded-full" style={{ background: COL.window }} /> window</span>
        <span><span className="inline-block h-2 w-2 rounded-full" style={{ background: COL.door }} /> door</span>
        <span><span className="inline-block h-2 w-2 rounded-full" style={{ background: COL.gate }} /> gate</span>
        <span className="text-ink/40">· drag to pan · scroll to zoom</span>
      </div>
    </div>
  )
}
