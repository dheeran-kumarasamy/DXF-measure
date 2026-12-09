import React from 'react'
import { vol } from '../units.js'

function Stat({ label, value, unit, tone = 'ink', big = false }) {
  const toneCls = {
    ink: 'text-ink',
    amber: 'text-amber',
    blueprint: 'text-blueprint',
  }[tone]
  return (
    <div className="flex-1 rounded-lg border border-border bg-paper/60 px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-ink/50">{label}</div>
      <div className={`num mt-1 font-bold ${big ? 'text-3xl' : 'text-2xl'} ${toneCls}`}>
        {value}
        <span className="ml-1 text-sm font-medium text-ink/40">{unit}</span>
      </div>
    </div>
  )
}

export default function VolumeCard({ volume, api, wallHeightDisplay, units = 'metric' }) {
  const cost = api?.total_cost_usd ?? 0

  const gross = vol(volume.gross_m3, units)
  const deduction = vol(volume.deduction_m3 ?? 0, units)
  const colDeduction = vol(volume.column_deduction_m3 ?? 0, units)
  const hasColDeduction = (volume.column_deduction_m3 ?? 0) > 0
  const net = vol(volume.net_m3, units)
  // Sub-line shows the same net volume in the OTHER system, for reference.
  const netAlt = vol(volume.net_m3, units === 'metric' ? 'imperial_ftin' : 'metric')

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-sm font-semibold">Net wall volume</h2>
          {wallHeightDisplay && (
            <span className="num text-xs text-ink/50">height {wallHeightDisplay}</span>
          )}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <Stat label="Gross" value={gross.value} unit={gross.unit} />
          <Stat
            label="Openings"
            value={`−${deduction.value}`}
            unit={deduction.unit}
            tone="amber"
          />
          {hasColDeduction && (
            <Stat
              label="RC columns"
              value={`−${colDeduction.value}`}
              unit={colDeduction.unit}
              tone="amber"
            />
          )}
          <Stat
            label="Net volume"
            value={net.value}
            unit={net.unit}
            tone="blueprint"
            big
          />
        </div>

        <div className="mt-3 flex items-end justify-between">
          <p className="num text-xs text-ink/50">
            {netAlt.value} {netAlt.unit} · {volume.opening_count} opening
            {volume.opening_count === 1 ? '' : 's'} deducted
          </p>
          <p className="num text-xs text-ink/40">
            {cost > 0 ? `~$${cost.toFixed(4)} / this call` : '$0 · geometry'}
          </p>
        </div>
      </div>
    </div>
  )
}
