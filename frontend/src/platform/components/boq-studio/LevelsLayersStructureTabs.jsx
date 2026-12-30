import React, { useMemo, useState } from 'react'
import { Layers, Ruler, Search, ShieldCheck } from 'lucide-react'
import ElevationSectionView from '../../../components/ElevationSectionView.jsx'
import {
  BUILDING_USAGES,
  COLUMN_STRATEGIES,
  CONCRETE_GRADES,
  FOUNDATION_TYPES,
  LAYER_ROLES,
  LEVEL_FIELDS,
  M_TO_FT,
  SEISMIC_ZONES,
  STEEL_GRADES,
  deriveLevelMetrics,
  getLayerRoleMeta,
} from '../../bridge/boqStudioEngine.js'

export function LevelsTabPanel({
  levels,
  onChangeLevels,
  unitSystem = 'imperial_ftin',
  openings = [],
  structuralDesign = null,
}) {
  const lv = useMemo(() => deriveLevelMetrics(levels), [levels])
  const factor = unitSystem === 'metric' ? 1 : M_TO_FT
  const uLabel = unitSystem === 'metric' ? 'm' : 'ft'
  const groups = ['Substructure & Foundation', 'Superstructure & Floor', 'Superstructure & Site Levels']
  const [drafts, setDrafts] = useState({})

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <div className="space-y-3">
        {groups.map((grp) => (
          <div key={grp} className="rounded-lg border border-border bg-[#f8fafc] p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#64748b]">
              <Ruler size={12} className="text-[#f97316]" /> {grp}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {LEVEL_FIELDS.filter((f) => f.group === grp && !f.autoComputed).map((field) => {
                const isReadOnly = Boolean(field.derived)
                const rawM = field.derived
                  ? lv.plinthHeightM
                  : Number(lv[field.key] ?? field.defaultM)
                const dispVal = drafts[field.key] !== undefined
                  ? drafts[field.key]
                  : Number((rawM * factor).toFixed(2))
                const minDisp = field.minM != null ? Number((field.minM * factor).toFixed(2)) : 0
                const maxDisp = field.maxM != null ? Number((field.maxM * factor).toFixed(2)) : undefined
                return (
                  <div key={field.key}>
                    <label
                      htmlFor={`lvl-${field.key}`}
                      className="mb-0.5 block text-[11px] font-semibold text-[#475569] leading-tight"
                    >
                      {field.label} ({uLabel})
                      {field.perFloor ? <span className="ml-1 text-[9px] font-normal text-[#94a3b8]">(default)</span> : null}
                    </label>
                    <input
                      id={`lvl-${field.key}`}
                      type="number"
                      step="any"
                      min={minDisp}
                      max={maxDisp}
                      disabled={isReadOnly}
                      value={dispVal}
                      onChange={(e) => {
                        if (isReadOnly) return
                        const s = e.target.value
                        setDrafts((d) => ({ ...d, [field.key]: s }))
                        if (s === '') return
                        const v = Number(s)
                        if (!Number.isFinite(v)) return
                        const metricVal = v / factor
                        if (field.minM != null && metricVal < field.minM) return
                        if (field.maxM != null && metricVal > field.maxM) return
                        onChangeLevels((prev) => ({
                          ...prev,
                          [field.key]: Number(metricVal.toFixed(4)),
                        }))
                      }}
                      onBlur={() => {
                        if (isReadOnly) return
                        const rawStr = drafts[field.key]
                        setDrafts((d) => {
                          const next = { ...d }
                          delete next[field.key]
                          return next
                        })
                        if (rawStr === undefined || rawStr === '') return
                        const v = Number(rawStr)
                        if (!Number.isFinite(v)) return
                        let metricVal = v / factor
                        if (field.minM != null) metricVal = Math.max(field.minM, metricVal)
                        if (field.maxM != null) metricVal = Math.min(field.maxM, metricVal)
                        onChangeLevels((prev) => ({
                          ...prev,
                          [field.key]: Number(metricVal.toFixed(4)),
                        }))
                      }}
                      className="num w-full rounded-md border border-border bg-white px-2 py-1 text-xs focus:border-[#f97316] focus:outline-none disabled:bg-[#f1f5f9] disabled:text-[#64748b]"
                    />
                    {field.derived ? (
                      <span className="text-[9px] text-[#94a3b8]">Auto: FGL→EGL + GF FFL→FGL</span>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </div>
        ))}
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900">
          <strong>Cascade Check:</strong> Column below plinth = ExD ({lv.excavationDepthM.toFixed(2)}m) + Plinth ({lv.plinthHeightM.toFixed(2)}m) − Sand ({lv.sandCushionM.toFixed(2)}m) − PCC ({lv.footingPccM.toFixed(2)}m) − Ftg ({lv.footingDepthM.toFixed(2)}m) = <strong>{lv.colBelowPlinthM.toFixed(2)} m</strong>
          <span className="block mt-1 text-[11px] text-blue-800/80">
            Beam depths &amp; widths can be overridden individually by clicking any wall or beam on the 2D Floor Plan.
          </span>
        </div>
      </div>

      <ElevationSectionView
        levels={lv}
        unitSystem={unitSystem}
        openings={openings}
        structuralDesign={structuralDesign}
      />
    </div>
  )
}

export function LayersTabPanel({
  discoveredLayers = [],
  layerRoles = {},
  onSetLayerRole,
  highlightedLayer = '',
  onHighlightLayer,
}) {
  const [filter, setFilter] = useState('')
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return q ? discoveredLayers.filter((l) => l.name.toLowerCase().includes(q)) : discoveredLayers
  }, [discoveredLayers, filter])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#64748b]">
          Click any line directly in the 2D Floor Plan to highlight &amp; reassign its role, or adjust layers below. Unknown custom layers default to <strong>Ignore</strong> to avoid overcounting.
        </p>
        <div className="relative">
          <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#94a3b8]" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter layers..."
            aria-label="Filter layers"
            className="w-48 rounded-lg border border-border bg-white py-1 pl-7 pr-2 text-xs focus:border-[#f97316] focus:outline-none"
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#f8fafc] text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
            <tr>
              <th className="px-3 py-2">Layer</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2">Architectural Role (18)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-3 py-5 text-center text-[#94a3b8]">
                  <Layers size={16} className="mx-auto mb-1 opacity-50" />
                  Add rooms or upload a DXF to inspect and map layers.
                </td>
              </tr>
            ) : (
              filtered.map((layer) => {
                const roleId = layerRoles[layer.name] || layer.role
                const meta = getLayerRoleMeta(roleId)
                const isHl = highlightedLayer === layer.name
                return (
                  <tr
                    key={layer.name}
                    onClick={() => onHighlightLayer?.(isHl ? '' : layer.name)}
                    className={`cursor-pointer ${isHl ? 'bg-orange-50' : 'hover:bg-[#f8fafc]'}`}
                  >
                    <td className="px-3 py-2 font-semibold text-[#1e293b]">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-sm shrink-0" style={{ background: meta.color }} />
                        <span className="num">{layer.name}</span>
                      </span>
                    </td>
                    <td className="num px-3 py-2 text-right text-[#64748b]">{layer.qty}</td>
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <select
                        aria-label={`Role for layer ${layer.name}`}
                        value={roleId}
                        onChange={(e) => onSetLayerRole?.(layer.name, e.target.value)}
                        className="rounded-md border border-border bg-white px-2 py-1 text-xs text-[#1e293b] focus:border-[#f97316] focus:outline-none"
                      >
                        {LAYER_ROLES.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export function StructureTabPanel({
  structure,
  onChangeStructure,
  structuralDesign,
  structuralSchedules,
}) {
  const s = structure
  const disabled = !s.autoEnabled
  const d = structuralDesign
  const sched = structuralSchedules || { footings: [], columns: [], beams: [], slabs: [] }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-[#f8fafc] px-3 py-2.5">
        <label className="inline-flex items-center gap-2 text-xs font-bold text-[#1e293b] cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(s.autoEnabled)}
            onChange={(e) => onChangeStructure((p) => ({ ...p, autoEnabled: e.target.checked }))}
            className="accent-[#f97316]"
          />
          Enable Auto Structural Details
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${disabled ? 'bg-slate-200 text-slate-600' : 'bg-emerald-100 text-emerald-700'}`}>
            {disabled
              ? 'Mode: Auto Structural Disabled — Footings, Columns, Beams & RCC Excluded'
              : `Mode: ${d.strategyLabel}`}
          </span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="st-usage" className="mb-1 block text-[11px] font-semibold text-[#475569]">Building Usage (IS 875 Pt 2)</label>
          <select id="st-usage" disabled={disabled} value={s.buildingUsage} onChange={(e) => onChangeStructure((p) => ({ ...p, buildingUsage: e.target.value }))} className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs disabled:opacity-50">
            {BUILDING_USAGES.map((u) => <option key={u.id} value={u.id}>{u.label} ({u.liveLoadKnM2} kN/m²)</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="st-zone" className="mb-1 block text-[11px] font-semibold text-[#475569]">Seismic Zone (IS 1893)</label>
          <select id="st-zone" disabled={disabled} value={s.seismicZone} onChange={(e) => onChangeStructure((p) => ({ ...p, seismicZone: e.target.value }))} className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs disabled:opacity-50">
            {SEISMIC_ZONES.map((z) => <option key={z.id} value={z.id}>{z.id} (Z={z.zFactor})</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="st-fdn" className="mb-1 block text-[11px] font-semibold text-[#475569]">Foundation Type</label>
          <select id="st-fdn" disabled={disabled} value={s.foundationType} onChange={(e) => onChangeStructure((p) => ({ ...p, foundationType: e.target.value }))} className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs disabled:opacity-50">
            {FOUNDATION_TYPES.map((ft) => <option key={ft} value={ft}>{ft}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="st-sbc" className="mb-1 block text-[11px] font-semibold text-[#475569]">Soil SBC (kN/m², IS 6403)</label>
          <input id="st-sbc" type="number" min={60} max={500} step="5" disabled={disabled} value={s.soilSbcKnM2} onChange={(e) => onChangeStructure((p) => ({ ...p, soilSbcKnM2: Math.max(60, Math.min(500, Number(e.target.value) || 60)) }))} className="num w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs disabled:opacity-50" />
        </div>
        <div>
          <label htmlFor="st-conc" className="mb-1 block text-[11px] font-semibold text-[#475569]">Concrete Grade (IS 456)</label>
          <select id="st-conc" disabled={disabled} value={s.concreteGrade} onChange={(e) => onChangeStructure((p) => ({ ...p, concreteGrade: e.target.value }))} className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs disabled:opacity-50">
            {CONCRETE_GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="st-steel" className="mb-1 block text-[11px] font-semibold text-[#475569]">Steel Grade (IS 1786/13920)</label>
          <select id="st-steel" disabled={disabled} value={s.steelGrade} onChange={(e) => onChangeStructure((p) => ({ ...p, steelGrade: e.target.value }))} className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs disabled:opacity-50">
            {STEEL_GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="st-colstrat" className="mb-1 block text-[11px] font-semibold text-[#475569]">Column Size Strategy</label>
          <select id="st-colstrat" disabled={disabled} value={s.columnStrategy} onChange={(e) => onChangeStructure((p) => ({ ...p, columnStrategy: e.target.value }))} className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs disabled:opacity-50">
            {COLUMN_STRATEGIES.map((cs) => <option key={cs.id} value={cs.id}>{cs.label}</option>)}
          </select>
        </div>
        {s.columnStrategy === 'manual' && !disabled && (
          <>
            <div>
              <label htmlFor="st-cw" className="mb-1 block text-[11px] font-semibold text-[#475569]">Column Width (mm)</label>
              <input id="st-cw" type="number" min={200} max={900} value={s.manualColWidthMm} onChange={(e) => onChangeStructure((p) => ({ ...p, manualColWidthMm: Number(e.target.value) || 230 }))} className="num w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs" />
            </div>
            <div>
              <label htmlFor="st-cd" className="mb-1 block text-[11px] font-semibold text-[#475569]">Column Depth (mm)</label>
              <input id="st-cd" type="number" min={200} max={1200} value={s.manualColDepthMm} onChange={(e) => onChangeStructure((p) => ({ ...p, manualColDepthMm: Number(e.target.value) || 300 }))} className="num w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs" />
            </div>
          </>
        )}
      </div>

      {!disabled && (
        <>
          <div className="rounded-lg border border-orange-200 bg-orange-50/50 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#c2410c]">
              <ShieldCheck size={13} /> Computed Preliminary Design Output (SP 16 / SP 34 / IS 456)
            </div>
            <div className="grid gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded border border-border bg-white p-2"><div className="text-[10px] text-[#64748b]">Storeys / LL</div><div className="num font-bold text-[#1e293b]">{d.storeys} / {d.liveLoadKnM2} kN/m²</div></div>
              <div className="rounded border border-border bg-white p-2"><div className="text-[10px] text-[#64748b]">Column Size</div><div className="num font-bold text-[#1e293b]">{d.colWidthMm}×{d.colDepthMm} mm</div></div>
              <div className="rounded border border-border bg-white p-2"><div className="text-[10px] text-[#64748b]">{d.foundationType.split(' ')[0]}</div><div className="num font-bold text-[#1e293b]">{d.foundationSummary}</div></div>
              <div className="rounded border border-border bg-white p-2"><div className="text-[10px] text-[#64748b]">Slab / Beam</div><div className="num font-bold text-[#1e293b]">{d.slabThicknessMm} / {d.beamWidthMm}×{d.beamDepthMm}</div></div>
              <div className="rounded border border-border bg-white p-2"><div className="text-[10px] text-[#64748b]">Steel Factor</div><div className="num font-bold text-[#f97316]">{d.steelKgPerM3} kg/m³</div></div>
              <div className="rounded border border-border bg-white p-2"><div className="text-[10px] text-[#64748b]">Seismic Z</div><div className="num font-bold text-[#1e293b]">{d.zFactor}</div></div>
            </div>
            <p className="mt-2 text-[10px] text-[#64748b]">
              Preliminary estimate only. Actual bar bending &amp; cutting lengths must come from <strong>BBS Schedule (DXF)</strong> (IS 2502) and certified structural drawings.
            </p>
          </div>

          {/* Lightweight Auto Structural Schedules */}
          {(sched.footings.length > 0 || sched.columns.length > 0 || sched.beams.length > 0 || sched.slabs.length > 0) && (
            <div className="overflow-x-auto rounded-lg border border-border">
              <div className="bg-[#f1f5f9] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#1e293b]">
                Preliminary Structural Member Schedule (Excl. Bar Bending)
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f8fafc] text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
                  <tr>
                    <th className="px-3 py-1.5">Category</th>
                    <th className="px-3 py-1.5">Mark</th>
                    <th className="px-3 py-1.5">Size / Thickness</th>
                    <th className="px-3 py-1.5 text-right">Count / Len</th>
                    <th className="px-3 py-1.5 text-right">Est. Concrete (m³)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sched.footings.map((f) => <tr key={f.mark}><td className="px-3 py-1.5 font-semibold">{f.type}</td><td className="num px-3 py-1.5">{f.mark}</td><td className="num px-3 py-1.5">{f.size}</td><td className="num px-3 py-1.5 text-right">{f.count} nos</td><td className="num px-3 py-1.5 text-right font-bold">{f.rccM3}</td></tr>)}
                  {sched.columns.map((c) => <tr key={c.mark}><td className="px-3 py-1.5 font-semibold">Column</td><td className="num px-3 py-1.5">{c.mark}</td><td className="num px-3 py-1.5">{c.size} (H={c.heightM}m)</td><td className="num px-3 py-1.5 text-right">{c.count} nos</td><td className="num px-3 py-1.5 text-right font-bold">{c.rccM3}</td></tr>)}
                  {sched.beams.map((b) => <tr key={b.mark}><td className="px-3 py-1.5 font-semibold">Beam</td><td className="num px-3 py-1.5">{b.mark}</td><td className="num px-3 py-1.5">{b.size}</td><td className="num px-3 py-1.5 text-right">{b.lengthM} m</td><td className="num px-3 py-1.5 text-right font-bold">{b.rccM3}</td></tr>)}
                  {sched.slabs.map((sl) => <tr key={sl.mark}><td className="px-3 py-1.5 font-semibold">Slab</td><td className="num px-3 py-1.5">{sl.mark}</td><td className="num px-3 py-1.5">{sl.thicknessMm} mm</td><td className="num px-3 py-1.5 text-right">{sl.areaM2} m²</td><td className="num px-3 py-1.5 text-right font-bold">{sl.rccM3}</td></tr>)}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
