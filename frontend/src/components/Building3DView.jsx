import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Box, Layers, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { useWorkspacePreferences } from '../platform/context/WorkspacePreferencesContext.jsx'

function projectPoint([x, y, z], yaw, pitch, scale, cx, cy) {
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  const cosP = Math.cos(pitch)
  const sinP = Math.sin(pitch)
  const rx = x * cosY - y * sinY
  const ry = x * sinY + y * cosY
  const py = ry * cosP - z * sinP
  const depth = ry * sinP + z * cosP
  return { sx: cx + rx * scale, sy: cy + py * scale, depth }
}

/**
 * Lightweight zero-dependency 3D wireframe + translucent slab building model viewer.
 * Synchronizes live with all floors that have DXF bounds or Manual Room Builder geometry.
 */
export default function Building3DView({ floors = [], className = '' }) {
  const { theme } = useWorkspacePreferences()
  const isDark = theme === 'dark'

  const [yaw, setYaw] = useState(0.68)
  const [pitch, setPitch] = useState(0.56)
  const [zoom, setZoom] = useState(1)
  const [explode, setExplode] = useState(false)
  const containerRef = useRef(null)
  const dragRef = useRef(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.12 : 0.89
      setZoom((prev) => Math.max(0.45, Math.min(3.5, prev * factor)))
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
    const span = Math.max(maxX - minX, maxY - minY, 1000)

    let zCursor = 0
    const gapMm = explode ? span * 0.42 : 0
    const built = valid.map((floor, idx) => {
      const hMm = Math.max(2400, Number(floor.heightMm || 3050))
      const z0 = zCursor
      const z1 = z0 + hMm
      zCursor = z1 + gapMm
      return {
        ...floor,
        z0,
        z1,
        cx,
        cy,
        idx,
      }
    })
    const totalZ = Math.max(zCursor - gapMm, 3000)
    const maxDim = Math.max(span, totalZ)
    return { floors: built, cx, cy, midZ: totalZ / 2, maxDim }
  }, [floors, explode])

  function onPointerDown(e) {
    dragRef.current = { x: e.clientX, y: e.clientY, yaw, pitch }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }

  function onPointerMove(e) {
    if (!dragRef.current) return
    const dx = e.clientX - dragRef.current.x
    const dy = e.clientY - dragRef.current.y
    setYaw(dragRef.current.yaw + dx * 0.0085)
    setPitch(Math.max(0.08, Math.min(1.48, dragRef.current.pitch + dy * 0.0075)))
  }

  function onPointerUp() {
    dragRef.current = null
  }

  function resetView() {
    setYaw(0.68)
    setPitch(0.56)
    setZoom(1)
  }

  const width = 460
  const height = 340
  const centerX = width / 2
  const centerY = height / 2 + 12

  return (
    <div className={`rounded-xl border border-border bg-white shadow-sm overflow-hidden ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-[#1e293b]">
          <Box size={14} className="text-[#f97316]" />
          <span>3D Building Model</span>
          {scene ? (
            <span className="rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[10px] font-semibold text-[#64748b]">
              {scene.floors.length} floor{scene.floors.length === 1 ? '' : 's'}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setExplode((v) => !v)}
            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
              explode
                ? 'border-[#f97316] bg-[#f97316] text-white'
                : 'border-border bg-white text-[#475569] hover:border-[#f97316]'
            }`}
          >
            <Layers size={11} /> Explode Floors
          </button>
          <button
            type="button"
            onClick={() => {
              setYaw(0.68)
              setPitch(0.56)
            }}
            className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-[#475569] hover:border-[#f97316]"
          >
            Iso
          </button>
          <button
            type="button"
            onClick={() => {
              setYaw(0)
              setPitch(0.05)
            }}
            className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-[#475569] hover:border-[#f97316]"
          >
            Top
          </button>
          <button
            type="button"
            aria-label="Zoom in 3D view"
            onClick={() => setZoom((z) => Math.min(3.5, z * 1.18))}
            className="rounded border border-border p-1 text-[#475569] hover:border-[#f97316]"
          >
            <ZoomIn size={12} />
          </button>
          <button
            type="button"
            aria-label="Zoom out 3D view"
            onClick={() => setZoom((z) => Math.max(0.45, z * 0.85))}
            className="rounded border border-border p-1 text-[#475569] hover:border-[#f97316]"
          >
            <ZoomOut size={12} />
          </button>
          <button
            type="button"
            aria-label="Reset 3D view"
            onClick={resetView}
            className="rounded border border-border p-1 text-[#475569] hover:border-[#f97316]"
          >
            <RotateCcw size={12} />
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        style={{ touchAction: 'none' }}
        className={`relative select-none ${scene ? 'cursor-grab active:cursor-grabbing' : ''} ${
          isDark ? 'bg-[#0b1220]' : 'bg-[#f8fafc]'
        }`}
      >
        {!scene ? (
          <div className="flex h-[260px] flex-col items-center justify-center px-4 text-center">
            <Box size={28} className="mb-2 text-[#94a3b8]" />
            <p className="text-xs font-semibold text-[#475569]">3D Building Preview</p>
            <p className="mt-1 text-[11px] text-[#94a3b8]">
              Upload a DXF or add rooms in Manual Room Builder. Drag to orbit, scroll to zoom.
            </p>
          </div>
        ) : (
          <svg viewBox={`0 0 ${width} ${height}`} className="h-[300px] w-full block">
            {scene.floors.map((floor) => {
              const scale = (Math.min(width, height) * 0.62 * zoom) / scene.maxDim
              const P = (x, y, z) => projectPoint([x - scene.cx, y - scene.cy, z - scene.midZ], yaw, pitch, scale, centerX, centerY)
              const b = floor.bounds
              const corners0 = [
                P(b.minx, b.miny, floor.z0),
                P(b.maxx, b.miny, floor.z0),
                P(b.maxx, b.maxy, floor.z0),
                P(b.minx, b.maxy, floor.z0),
              ]
              const corners1 = [
                P(b.minx, b.miny, floor.z1),
                P(b.maxx, b.miny, floor.z1),
                P(b.maxx, b.maxy, floor.z1),
                P(b.minx, b.maxy, floor.z1),
              ]
              const polyPts = (arr) => arr.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(' ')
              const isTerrace = Boolean(floor.isTerrace)
              const slabFill = isTerrace
                ? 'rgba(249, 115, 22, 0.24)'
                : isDark
                  ? 'rgba(148, 163, 184, 0.16)'
                  : 'rgba(30, 41, 59, 0.08)'
              const slabStroke = isTerrace ? '#f97316' : isDark ? '#94a3b8' : '#475569'
              const cols = Array.isArray(floor.columns) && floor.columns.length > 0
                ? floor.columns.slice(0, 24)
                : [
                    { cx: b.minx, cy: b.miny },
                    { cx: b.maxx, cy: b.miny },
                    { cx: b.maxx, cy: b.maxy },
                    { cx: b.minx, cy: b.maxy },
                  ]
              const labelPos = P(b.maxx, b.miny, (floor.z0 + floor.z1) / 2)

              return (
                <g key={floor.key}>
                  {/* Floor slab base */}
                  <polygon points={polyPts(corners0)} fill={slabFill} stroke={slabStroke} strokeWidth={1.1} />
                  {/* Room footprint lines if present */}
                  {(floor.rooms || []).map((rm) => {
                    const rp = [
                      P(rm.x, rm.y, floor.z0),
                      P(rm.x + rm.w, rm.y, floor.z0),
                      P(rm.x + rm.w, rm.y + rm.h, floor.z0),
                      P(rm.x, rm.y + rm.h, floor.z0),
                    ]
                    const isKitchen = rm.type === 'Kitchen'
                    return (
                      <polygon
                        key={rm.id || rm.name}
                        points={polyPts(rp)}
                        fill={isKitchen ? 'rgba(56, 189, 248, 0.16)' : 'transparent'}
                        stroke={isDark ? 'rgba(148,163,184,0.35)' : 'rgba(30,41,59,0.22)'}
                        strokeWidth={0.7}
                      />
                    )
                  })}
                  {/* Vertical columns */}
                  {cols.map((c, ci) => {
                    const x = c.cx ?? c.x ?? b.minx
                    const y = c.cy ?? c.y ?? b.miny
                    const p0 = P(x, y, floor.z0)
                    const p1 = P(x, y, floor.z1)
                    return (
                      <line
                        key={`${floor.key}-c-${ci}`}
                        x1={p0.sx}
                        y1={p0.sy}
                        x2={p1.sx}
                        y2={p1.sy}
                        stroke="#f97316"
                        strokeWidth={2.2}
                        strokeLinecap="round"
                        opacity={0.9}
                      />
                    )
                  })}
                  {/* Top slab wireframe */}
                  <polygon points={polyPts(corners1)} fill={isTerrace ? 'rgba(249,115,22,0.14)' : 'transparent'} stroke={slabStroke} strokeWidth={1.1} strokeDasharray={isTerrace ? 'none' : '3 2'} />
                  {/* Vertical corner edges */}
                  {[0, 1, 2, 3].map((idx) => (
                    <line
                      key={`${floor.key}-e-${idx}`}
                      x1={corners0[idx].sx}
                      y1={corners0[idx].sy}
                      x2={corners1[idx].sx}
                      y2={corners1[idx].sy}
                      stroke={slabStroke}
                      strokeWidth={0.8}
                      opacity={0.55}
                    />
                  ))}
                  <text
                    x={labelPos.sx + 6}
                    y={labelPos.sy}
                    fontSize={9}
                    fontWeight={700}
                    fill={isTerrace ? '#f97316' : isDark ? '#cbd5e1' : '#334155'}
                  >
                    {floor.label}{isTerrace ? ' (T)' : ''}
                  </text>
                </g>
              )
            })}
          </svg>
        )}
        {scene ? (
          <div className="pointer-events-none absolute bottom-1.5 right-2 text-[10px] font-medium text-[#94a3b8]">
            Drag to orbit · Scroll to zoom
          </div>
        ) : null}
      </div>
    </div>
  )
}
