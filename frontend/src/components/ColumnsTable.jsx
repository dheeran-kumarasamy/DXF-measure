import React from 'react'
import { dim } from '../units.js'

function TypeBadge({ type }) {
  const isRC = type === 'RC Column'
  const label = isRC ? 'RC' : 'MS'
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
        isRC ? 'bg-blueprint/10 text-blueprint' : 'bg-amber/10 text-amber'
      }`}
    >
      {label}
    </span>
  )
}

export default function ColumnsTable({
  columns,
  units = 'metric',
  selectedColumnId = null,
  onSelectColumn,
}) {
  if (!columns?.length) {
    return (
      <div className="rounded-xl border border-border bg-white p-5 text-sm text-ink/50 shadow-sm">
        No columns detected.
      </div>
    )
  }

  const totalCount = columns.reduce((s, c) => s + (c.count || 0), 0)
  const instanceRows = (columns || [])
    .flatMap((group) => (group.instances || []).map((inst) => ({ group, inst })))
    .sort((a, b) => (b.inst?.y_mm || 0) - (a.inst?.y_mm || 0) || (a.inst?.x_mm || 0) - (b.inst?.x_mm || 0))

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">Columns</h2>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-ink/50">
            <th className="px-5 py-2 text-right font-semibold">Run #</th>
            <th className="px-5 py-2 font-semibold">Type</th>
            <th className="px-5 py-2 font-semibold">Block</th>
            <th className="px-5 py-2 text-right font-semibold">Size</th>
            <th className="px-5 py-2 text-right font-semibold">Count</th>
            <th className="px-5 py-2 font-semibold">Calculation</th>
          </tr>
        </thead>
        <tbody>
          {instanceRows.map(({ group: c, inst }, i) => {
            const columnId = `C${i + 1}`
            const isSelected = selectedColumnId === columnId
            const w = dim(c.width_mm, units)
            const h = dim(c.height_mm, units)
            const embedded = inst?.embedded === true || c.embedded === true
            return (
              <tr key={columnId} className={`border-b border-border/60 last:border-0 align-top ${isSelected ? 'bg-blueprint/5' : ''}`}>
                <td className="num px-5 py-2.5 text-right text-ink/50">
                  <button
                    type="button"
                    onClick={() => onSelectColumn?.(columnId)}
                    className={`rounded px-1.5 py-0.5 transition-colors ${isSelected ? 'bg-blueprint text-white' : 'hover:bg-blueprint/10 hover:text-blueprint'}`}
                    title={`Highlight ${columnId} in drawing`}
                  >
                    {i + 1}
                  </button>
                </td>
                <td className="px-5 py-2.5">
                  <TypeBadge type={c.type} />
                </td>
                <td className="px-5 py-2.5">
                  <span className="num text-xs text-ink/70">{c.block_name}</span>
                  <div className="text-xs text-ink/40">
                    {c.pattern} @ {c.angle_deg}&deg;
                  </div>
                  {inst?.x_mm != null && inst?.y_mm != null && (
                    <div className="num text-xs text-ink/40">
                      x {Math.round(inst.x_mm)}, y {Math.round(inst.y_mm)} mm
                    </div>
                  )}
                  {c.type === 'RC Column' && (
                    <div className="text-xs text-ink/40">
                      {embedded ? 'embedded in wall' : 'free-standing'}
                    </div>
                  )}
                </td>
                <td className="num px-5 py-2.5 text-right">
                  {w.value} &times; {h.value}{' '}
                  <span className="text-xs text-ink/40">{w.unit}</span>
                </td>
                <td className="num px-5 py-2.5 text-right">1</td>
                <td className="px-5 py-2.5 text-xs text-ink/60">
                  {w.value}×{h.value} {w.unit} × 1 no.
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-border font-semibold">
            <td className="px-5 py-3"></td>
            <td className="px-5 py-3">TOTAL</td>
            <td className="px-5 py-3"></td>
            <td className="px-5 py-3"></td>
            <td className="num px-5 py-3 text-right">{totalCount}</td>
            <td className="px-5 py-3"></td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
