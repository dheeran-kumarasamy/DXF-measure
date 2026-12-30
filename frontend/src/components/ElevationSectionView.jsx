import React from 'react'
import { deriveLevelMetrics, formatLengthMetricOrFtIn } from '../platform/bridge/boqStudioEngine.js'
import { useWorkspacePreferences } from '../platform/context/WorkspacePreferencesContext.jsx'

/**
 * Interactive live SVG Elevation Cross-Section Diagram showing EGL/NGL, FGL, FFL,
 * Sand Cushion, Footing PCC, Footing, Plinth Beam, Sill, Lintel, Roof Beam, Slab & Parapet.
 */
export default function ElevationSectionView({
  levels,
  unitSystem = 'imperial_ftin',
  openings = [],
  structuralDesign = null,
}) {
  const { theme } = useWorkspacePreferences()
  const isDark = theme === 'dark'
  const lv = deriveLevelMetrics(levels)
  const fmt = (m) => formatLengthMetricOrFtIn(m, unitSystem)
  const fdnType = structuralDesign?.foundationType || 'Isolated Footing'
  const winOp = (Array.isArray(openings) ? openings : []).find((o) => o.type === 'window' && Number(o.heightM) > 0)
  const sillM = winOp && Number.isFinite(Number(winOp.sillM)) ? Number(winOp.sillM) : 0.91
  const lintelM = winOp && Number.isFinite(Number(winOp.lintelM)) ? Number(winOp.lintelM) : Math.min(lv.clearHeightM - 0.15, 2.13)

  // Normalized vertical scale (px per metre)
  const subTotalM = Math.max(1.2, lv.excavationDepthM + lv.plinthHeightM)
  const supTotalM = Math.max(3.5, lv.clearHeightM + lv.slabThicknessM + lv.parapetHeightM)
  const totalM = subTotalM + supTotalM
  const H = 290
  const padTop = 24
  const padBot = 24
  const scale = (H - padTop - padBot) / totalM

  const yParapetTop = padTop
  const yRoofTop = yParapetTop + lv.parapetHeightM * scale
  const ySlabBot = yRoofTop + lv.slabThicknessM * scale
  const yBeamBot = ySlabBot + lv.roofBeamDepthM * scale
  const yFfl = ySlabBot + lv.clearHeightM * scale
  const yFgl = yFfl + lv.gfFflToFglM * scale
  const yEgl = yFgl + lv.fglToEglM * scale
  const yExcBot = yEgl + lv.excavationDepthM * scale
  const ySandTop = yExcBot - lv.sandCushionM * scale
  const yPccTop = ySandTop - lv.footingPccM * scale
  const yFtgTop = yPccTop - lv.footingDepthM * scale
  const yPlinthBeamBot = yFfl + lv.plinthBeamDepthM * scale
  const ySill = yFfl - sillM * scale
  const yLintel = yFfl - lintelM * scale

  return (
    <div className="rounded-lg border border-border bg-[#f8fafc] p-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-[#1e293b]">
        <span>Live Elevation Cross-Section</span>
        <span className="num text-[10px] font-medium text-[#64748b]">
          Col below plinth: {fmt(lv.colBelowPlinthM)}
        </span>
      </div>
      <svg viewBox="0 0 380 290" className={`w-full h-auto block rounded border border-border ${isDark ? 'bg-[#0b1220]' : 'bg-white'}`}>
        {/* Subsoil shading */}
        <rect x={0} y={yEgl} width={380} height={Math.max(0, H - yEgl)} fill="rgba(180, 140, 90, 0.14)" />
        {/* Excavation pit */}
        <rect x={115} y={yEgl} width={110} height={Math.max(4, yExcBot - yEgl)} fill="rgba(249, 115, 22, 0.06)" stroke="#94a3b8" strokeDasharray="3 2" strokeWidth={0.8} />
        {/* Sand cushion */}
        <rect x={118} y={ySandTop} width={104} height={Math.max(2, yExcBot - ySandTop)} fill="#fde68a" stroke="#d97706" strokeWidth={0.6} />
        {/* Footing PCC */}
        <rect x={122} y={yPccTop} width={96} height={Math.max(2, ySandTop - yPccTop)} fill="#cbd5e1" stroke="#64748b" strokeWidth={0.6} />
        {/* Footing — differentiated for Isolated / Raft / Pile (#14) */}
        {fdnType === 'Raft / Mat Foundation' ? (
          <rect x={55} y={yFtgTop} width={230} height={Math.max(5, yPccTop - yFtgTop)} fill="#64748b" stroke="#334155" strokeWidth={0.9} />
        ) : fdnType === 'Pile Foundation' ? (
          <>
            <rect x={126} y={yFtgTop} width={88} height={Math.max(5, yPccTop - yFtgTop)} fill="#64748b" stroke="#334155" strokeWidth={0.9} />
            <rect x={136} y={yExcBot} width={14} height={Math.max(10, H - yExcBot - 4)} fill="#475569" stroke="#1e293b" strokeWidth={0.7} />
            <rect x={190} y={yExcBot} width={14} height={Math.max(10, H - yExcBot - 4)} fill="#475569" stroke="#1e293b" strokeWidth={0.7} />
          </>
        ) : (
          <rect x={130} y={yFtgTop} width={80} height={Math.max(4, yPccTop - yFtgTop)} fill="#94a3b8" stroke="#334155" strokeWidth={0.9} />
        )}
        {/* Column below plinth + superstructure */}
        <rect x={160} y={ySlabBot} width={20} height={Math.max(10, yFtgTop - ySlabBot)} fill="#f97316" fillOpacity={0.85} stroke="#c2410c" strokeWidth={0.8} />
        {/* Floor bed PCC */}
        <rect x={60} y={yFfl} width={220} height={Math.max(2, lv.floorBedPccM * scale)} fill="#cbd5e1" stroke="#64748b" strokeWidth={0.5} />
        {/* Plinth beam */}
        <rect x={60} y={yFfl} width={220} height={Math.max(3, yPlinthBeamBot - yFfl)} fill="#475569" fillOpacity={0.6} stroke="#1e293b" strokeWidth={0.7} />
        {/* Masonry wall & window opening */}
        <rect x={235} y={ySlabBot} width={18} height={Math.max(8, yFfl - ySlabBot)} fill="#e2e8f0" stroke="#475569" strokeWidth={0.8} />
        <rect x={233} y={yLintel} width={22} height={Math.max(3, ySill - yLintel)} fill="#bae6fd" stroke="#0284c7" strokeWidth={0.7} />
        <rect x={232} y={ySill} width={24} height={Math.max(2, lv.sillConcreteM * scale)} fill="#64748b" />
        <rect x={232} y={Math.max(ySlabBot, yLintel - lv.lintelBeamDepthM * scale)} width={24} height={Math.max(2, lv.lintelBeamDepthM * scale)} fill="#475569" />
        {/* Roof beam */}
        <rect x={60} y={ySlabBot} width={220} height={Math.max(3, yBeamBot - ySlabBot)} fill="#475569" fillOpacity={0.45} stroke="#1e293b" strokeWidth={0.6} />
        {/* Roof slab */}
        <rect x={55} y={yRoofTop} width={230} height={Math.max(3, ySlabBot - yRoofTop)} fill="#334155" stroke="#0f172a" strokeWidth={0.8} />
        {/* Parapet */}
        <rect x={55} y={yParapetTop} width={10} height={Math.max(4, yRoofTop - yParapetTop)} fill="#f97316" fillOpacity={0.55} stroke="#c2410c" strokeWidth={0.8} />
        <rect x={275} y={yParapetTop} width={10} height={Math.max(4, yRoofTop - yParapetTop)} fill="#f97316" fillOpacity={0.55} stroke="#c2410c" strokeWidth={0.8} />

        {/* Reference dashed lines */}
        <line x1={12} y1={yEgl} x2={368} y2={yEgl} stroke="#92400e" strokeWidth={1} strokeDasharray="4 2" />
        <line x1={12} y1={yFgl} x2={368} y2={yFgl} stroke="#16a34a" strokeWidth={0.8} strokeDasharray="2 2" />
        <line x1={12} y1={yFfl} x2={368} y2={yFfl} stroke="#2563eb" strokeWidth={1} strokeDasharray="4 2" />

        {/* Labels */}
        <text x={8} y={yParapetTop + 9} fontSize={8} fontWeight={700} fill={isDark ? '#fdba74' : '#c2410c'}>Parapet {fmt(lv.parapetHeightM)}</text>
        <text x={290} y={yRoofTop + 4} fontSize={7.5} fontWeight={700} fill={isDark ? '#f1f5f9' : '#0f172a'}>Slab {fmt(lv.slabThicknessM)}</text>
        <text x={290} y={yBeamBot + 3} fontSize={7} fill={isDark ? '#94a3b8' : '#475569'}>Beam</text>
        <text x={14} y={(yFfl + ySlabBot) / 2} fontSize={7.5} fontWeight={600} fill={isDark ? '#e2e8f0' : '#1e293b'}>Clear {fmt(lv.clearHeightM)}</text>
        <text x={290} y={yFfl - 2} fontSize={7.5} fontWeight={700} fill={isDark ? '#60a5fa' : '#2563eb'}>FFL (+{fmt(lv.plinthHeightM)})</text>
        <text x={290} y={yFgl + 3} fontSize={7} fontWeight={600} fill={isDark ? '#4ade80' : '#15803d'}>FGL (+{fmt(lv.fglToEglM)})</text>
        <text x={290} y={yEgl + 9} fontSize={7.5} fontWeight={700} fill={isDark ? '#fcd34d' : '#92400e'}>EGL (0.00)</text>
        <text x={14} y={yExcBot - 2} fontSize={7} fontWeight={600} fill={isDark ? '#fcd34d' : '#92400e'}>ExD {fmt(lv.excavationDepthM)}</text>
        <text x={228} y={(yFtgTop + yPccTop) / 2 + 2} fontSize={6.8} fill={isDark ? '#cbd5e1' : '#334155'}>
          {fdnType === 'Raft / Mat Foundation' ? 'Raft' : fdnType === 'Pile Foundation' ? 'Pile Cap' : 'Ftg'} {fmt(lv.footingDepthM)}
        </text>
        <text x={228} y={ySandTop + 6} fontSize={6.5} fill={isDark ? '#fbbf24' : '#b45309'}>Sand {fmt(lv.sandCushionM)}</text>
      </svg>
    </div>
  )
}
