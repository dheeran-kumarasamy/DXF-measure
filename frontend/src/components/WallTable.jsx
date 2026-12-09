import React from 'react'
import { dim, run } from '../units.js'

function SourceBadge({ source }) {
  const map = {
    legend: ['Legend', 'bg-blueprint/10 text-blueprint'],
    profile: ['Profile', 'bg-blueprint/10 text-blueprint'],
    thickness_only: ['Thickness only', 'bg-amber/10 text-amber'],
    'thickness+position(advisory)': ['Advisory', 'bg-amber/10 text-amber'],
  }
  const [label, cls] = map[source] || ['Thickness only', 'bg-amber/10 text-amber']
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>
      {label}
    </span>
  )
}

const KIND_LABEL = {
  'double-line': 'double-line',
  'single-line': 'single-line',
  'short-pier': 'short pier',
  hatch: 'hatch',
}

/** One row per wall RUN, carrying gross / net / column-deduction (v10). */
function buildRows(walls) {
  const rows = []
  let wallRunNo = 1
  for (const w of walls) {
    const src = w.classification_source
    const runs = w.runs ?? []
    if (runs.length > 0) {
      for (const r of runs) {
        const grossMm = r.gross_length_mm ?? r.length_mm ?? r.total_length_mm ?? 0
        rows.push({
          runNo: wallRunNo,
          runId: `R${wallRunNo}`,
          material: w.material,
          thickness_mm: r.thickness_mm ?? w.thickness_mm,
          grossMm,
          netMm: r.net_length_mm ?? grossMm,
          dedMm: r.column_deduction_mm ?? 0,
          kind: r.kind,
          lengthDef: r.length_definition,
          source: src,
        })
        wallRunNo += 1
      }
      continue
    }
    const grossMm = w.gross_length_mm ?? w.total_length_mm ?? 0
    rows.push({
      runNo: null,
      runId: null,
      material: w.material,
      thickness_mm: w.thickness_mm,
      grossMm,
      netMm: w.net_length_mm ?? grossMm,
      dedMm: w.column_deduction_mm ?? 0,
      source: src,
    })
  }
  return rows
}

export default function WallTable({ walls, units = 'metric', selectedRunId = null, onSelectRun }) {
  const rows = buildRows(walls)
  const totalNetMm = rows.reduce((s, r) => s + (r.netMm || 0), 0)
  const totalNet = run(totalNetMm / 1000, units)

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      <div className="flex items-baseline justify-between border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">Walls by material</h2>
        <span className="text-xs text-ink/40">
          {rows.length} run{rows.length === 1 ? '' : 's'} · net of embedded columns
        </span>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-ink/50">
            <th className="px-5 py-2 text-right font-semibold">Run #</th>
            <th className="px-5 py-2 font-semibold">Material</th>
            <th className="px-5 py-2 text-right font-semibold">Thickness</th>
            <th className="px-5 py-2 text-right font-semibold">Net length</th>
            <th className="px-5 py-2 font-semibold">Calculation</th>
            <th className="px-5 py-2 font-semibold">Source</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const t = dim(r.thickness_mm, units)
            const net = run((r.netMm || 0) / 1000, units)
            const gross = run((r.grossMm || 0) / 1000, units)
            const ded = run((r.dedMm || 0) / 1000, units)
            const hasDed = (r.dedMm || 0) > 0.5
            const isSelected = r.runId && selectedRunId === r.runId
            return (
              <tr
                key={i}
                className={`border-b border-border/60 last:border-0 align-top ${isSelected ? 'bg-blueprint/5' : ''}`}
              >
                <td className="num px-5 py-2.5 text-right text-ink/50">
                  {r.runId ? (
                    <button
                      type="button"
                      onClick={() => onSelectRun?.(r.runId)}
                      className={`rounded px-1.5 py-0.5 transition-colors ${isSelected ? 'bg-blueprint text-white' : 'hover:bg-blueprint/10 hover:text-blueprint'}`}
                      title={`Highlight ${r.runId} in drawing`}
                    >
                      {r.runNo}
                    </button>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-5 py-2.5">
                  {r.material}
                  {r.kind && (
                    <span className="ml-2 text-xs text-ink/40">{KIND_LABEL[r.kind] || r.kind}</span>
                  )}
                </td>
                <td className="num px-5 py-2.5 text-right">
                  {t.value} <span className="text-xs text-ink/40">{t.unit}</span>
                </td>
                <td className="num px-5 py-2.5 text-right">
                  {net.value} <span className="text-xs text-ink/40">{net.unit}</span>
                  {hasDed && (
                    <div className="text-xs text-ink/40">
                      gross {gross.value} − cols {ded.value} {ded.unit}
                    </div>
                  )}
                </td>
                <td className="px-5 py-2.5 text-xs text-ink/60">
                  {hasDed
                    ? `${gross.value} ${gross.unit} - ${ded.value} ${ded.unit} = ${net.value} ${net.unit}`
                    : `${gross.value} ${gross.unit} = ${net.value} ${net.unit}`}
                </td>
                <td className="px-5 py-2.5">
                  <SourceBadge source={r.source} />
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-border font-semibold">
            <td className="px-5 py-3"></td>
            <td className="px-5 py-3">TOTAL (net)</td>
            <td className="px-5 py-3"></td>
            <td className="num px-5 py-3 text-right">
              {totalNet.value} <span className="text-xs text-ink/40">{totalNet.unit}</span>
            </td>
            <td className="px-5 py-3"></td>
            <td className="px-5 py-3"></td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
