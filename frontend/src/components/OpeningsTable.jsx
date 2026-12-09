import React from 'react'
import { dim } from '../units.js'

const TYPE_ICON = {
  door: '🚪',
  window: '🪟',
  gate: '🚧',
  opening: '⬚',
  vent: '○',
  unknown: '?',
}

export default function OpeningsTable({
  openings,
  units = 'metric',
  selectedOpeningId = null,
  onSelectOpening,
}) {
  if (!openings?.length) {
    return (
      <div className="rounded-xl border border-border bg-white p-5 text-sm text-ink/50 shadow-sm">
        No openings detected.
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">Openings</h2>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-ink/50">
            <th className="px-5 py-2 text-right font-semibold">Run #</th>
            <th className="px-5 py-2 font-semibold">Type</th>
            <th className="px-5 py-2 text-right font-semibold">Width (nominal)</th>
            <th className="px-5 py-2 text-right font-semibold">Width (measured)</th>
            <th className="px-5 py-2 text-right font-semibold">Height</th>
            <th className="px-5 py-2 font-semibold">Calculation</th>
            <th className="px-5 py-2 font-semibold">Source</th>
          </tr>
        </thead>
        <tbody>
          {openings.map((o, i) => {
            const openingId = `O${i + 1}`
            const isSelected = selectedOpeningId === openingId
            const nominal = o.nominal_width_mm != null ? dim(o.nominal_width_mm, units) : null
            const measured = o.measured_width_mm != null ? dim(o.measured_width_mm, units) : null
            const h = dim(o.height_mm ?? o.assumed_height_mm, units)
            const hasLevels = o.sill_level_mm != null && o.lintel_level_mm != null
            const sill = hasLevels && dim(o.sill_level_mm, units)
            const lintel = hasLevels && dim(o.lintel_level_mm, units)
            const fromSchedule = o.height_source === 'schedule'
            const widthForCalc = measured || nominal
            return (
              <tr key={i} className={`border-b border-border/60 last:border-0 align-top ${isSelected ? 'bg-blueprint/5' : ''}`}>
                <td className="num px-5 py-2.5 text-right text-ink/50">
                  <button
                    type="button"
                    onClick={() => onSelectOpening?.(openingId)}
                    className={`rounded px-1.5 py-0.5 transition-colors ${isSelected ? 'bg-blueprint text-white' : 'hover:bg-blueprint/10 hover:text-blueprint'}`}
                    title={`Highlight ${openingId} in drawing`}
                  >
                    {i + 1}
                  </button>
                </td>
                <td className="px-5 py-2.5 capitalize">
                  <span className="mr-2">{TYPE_ICON[o.type] || '?'}</span>
                  {o.type}
                  {o.name && <span className="num ml-2 text-xs text-ink/40">{o.name}</span>}
                  {o.leaf_count > 1 && (
                    <span className="ml-2 text-xs text-ink/40">({o.leaf_count}-leaf)</span>
                  )}
                  {o.mirrored && <span className="ml-1 text-xs text-ink/30">⇆</span>}
                </td>
                <td className="num px-5 py-2.5 text-right">
                  {nominal ? (
                    <>{nominal.value} <span className="text-xs text-ink/40">{nominal.unit}</span></>
                  ) : (
                    <span className="text-ink/30">—</span>
                  )}
                </td>
                <td className="num px-5 py-2.5 text-right">
                  {measured ? (
                    <>{measured.value} <span className="text-xs text-ink/40">{measured.unit}</span></>
                  ) : (
                    <span className="text-ink/30">—</span>
                  )}
                </td>
                <td className="num px-5 py-2.5 text-right">
                  {h.value} <span className="text-xs text-ink/40">{h.unit}</span>
                  {hasLevels && (
                    <div className="text-xs text-ink/40">
                      sill {sill.value} → lintel {lintel.value} {lintel.unit}
                    </div>
                  )}
                </td>
                <td className="px-5 py-2.5 text-xs text-ink/60">
                  {widthForCalc ? (
                    <>
                      {widthForCalc.value} {widthForCalc.unit} × {h.value} {h.unit}
                    </>
                  ) : (
                    <span className="text-ink/30">—</span>
                  )}
                </td>
                <td className="px-5 py-2.5 text-xs text-ink/60">
                  <span className={fromSchedule ? 'text-blueprint' : 'text-ink/50'}>
                    {fromSchedule ? 'Schedule' : 'Geometry'}
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
