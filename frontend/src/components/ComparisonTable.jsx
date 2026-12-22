import React, { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { api } from '../apiClient.js'

// ── constants ────────────────────────────────────────────────────────────────

const STATUS_META = {
  match:            { label: '✓ Match',               bg: 'bg-green-50',  badge: 'bg-green-100 text-green-700',  pill: 'bg-green-100 text-green-800'  },
  warning:          { label: '⚠ Warning',              bg: 'bg-amber-50',  badge: 'bg-amber-100 text-amber-700',  pill: 'bg-amber-100 text-amber-800'  },
  missing_geometry: { label: '✗ Missing in Geometry',  bg: 'bg-red-50',    badge: 'bg-red-100 text-red-700',      pill: 'bg-red-100 text-red-800'      },
  missing_schedule: { label: '✗ Missing in Schedule',  bg: 'bg-sky-50',    badge: 'bg-sky-100 text-sky-700',      pill: 'bg-sky-100 text-sky-800'      },
}

const CATEGORY_ICON = { wall: '🧱', opening: '🪟', column: '🏛' }

const FILTERS = ['all', 'match', 'warning', 'missing_geometry', 'missing_schedule']

// ── sub-components ───────────────────────────────────────────────────────────

function SummaryBar({ summary }) {
  return (
    <div className="flex flex-wrap gap-2 text-xs mb-4">
      {[
        { label: 'Total',                 val: summary.total,               cls: 'bg-gray-100 text-gray-700'   },
        { label: 'Matched',               val: summary.matched,             cls: 'bg-green-100 text-green-700' },
        { label: 'Warnings',              val: summary.warnings,            cls: 'bg-amber-100 text-amber-700' },
        { label: 'Missing in Geometry',   val: summary.missing_in_geometry, cls: 'bg-red-100 text-red-700'    },
        { label: 'Missing in Schedule',   val: summary.missing_in_schedule, cls: 'bg-sky-100 text-sky-700'    },
      ].map(({ label, val, cls }) => (
        <span key={label} className={`px-3 py-1 rounded-full font-medium ${cls}`}>
          {label}: <b>{val}</b>
        </span>
      ))}
    </div>
  )
}

function FilterBar({ active, onChange }) {
  return (
    <div className="flex flex-wrap gap-2 mb-3 text-xs">
      {FILTERS.map(f => {
        const meta = STATUS_META[f]
        const isActive = active === f
        return (
          <button
            key={f}
            onClick={() => onChange(f)}
            className={`px-3 py-1 rounded-full border transition-colors
              ${isActive
                ? 'bg-blueprint text-white border-blueprint'
                : `border-border ${meta ? meta.badge : 'bg-white text-ink/60'} hover:border-blueprint/60`
              }`}
          >
            {f === 'all' ? 'All' : meta?.label ?? f}
          </button>
        )
      })}
    </div>
  )
}

// ── diagram ──────────────────────────────────────────────────────────────────

function ComparisonDiagram({ rows }) {
  if (!rows || rows.length === 0) return null

  const COLORS = {
    match:            '#22c55e',
    warning:          '#f59e0b',
    missing_geometry: '#ef4444',
    missing_schedule: '#38bdf8',
  }

  const byCategory = { wall: [], opening: [], column: [] }
  rows.forEach(r => { (byCategory[r.category] ?? (byCategory.wall)).push(r) })

  const categories = Object.entries(byCategory).filter(([, items]) => items.length > 0)
  const W = 600
  const colW = W / categories.length
  const rowH = 36
  const headerH = 40
  const padding = 14
  const maxRows = Math.max(...categories.map(([, items]) => items.length))
  const H = headerH + maxRows * rowH + padding * 2

  return (
    <div className="mt-4 rounded-xl border border-border bg-white p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-ink">Comparison Diagram</h3>
        <div className="flex flex-wrap gap-2 text-[11px]">
          {Object.entries(COLORS).map(([k, col]) => (
            <span key={k} className="flex items-center gap-1 text-ink/60">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: col }} />
              {STATUS_META[k]?.label ?? k}
            </span>
          ))}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full overflow-visible"
        style={{ maxHeight: 480 }}
        aria-label="Comparison diagram"
      >
        {categories.map(([cat, items], ci) => {
          const x = ci * colW
          return (
            <g key={cat}>
              {/* column header */}
              <rect x={x + 4} y={4} width={colW - 8} height={headerH - 10} rx={4}
                fill="#e0e7ef" />
              <text x={x + colW / 2} y={headerH - 8} textAnchor="middle"
                fontSize={12} fontWeight="600" fill="#1e3a5f">
                {CATEGORY_ICON[cat]} {cat}
              </text>

              {/* item rows */}
              {items.map((row, ri) => {
                const y = headerH + ri * rowH + padding
                const col = COLORS[row.status] ?? '#94a3b8'
                const valText = row.geometry_value != null
                  ? `G: ${row.geometry_value} ${row.unit}`
                  : row.schedule_value != null
                    ? `S: ${row.schedule_value} ${row.unit}`
                    : ''
                const discText = row.discrepancy_pct != null
                  ? ` (${row.discrepancy_pct.toFixed(1)}%)`
                  : ''
                return (
                  <g key={row.id ?? ri}>
                    <rect x={x + 4} y={y} width={colW - 8} height={rowH - 6}
                      rx={4} fill={col} opacity={0.15} stroke={col} strokeWidth={1.2} />
                    {/* status dot */}
                    <circle cx={x + 14} cy={y + (rowH - 6) / 2}
                      r={5} fill={col} />
                    {/* id */}
                    <text x={x + 24} y={y + 11} fontSize={9} fontWeight="700"
                      fill={col}>
                      {row.id}
                    </text>
                    {/* description */}
                    <text x={x + 24} y={y + 22} fontSize={9} fill="#374151">
                      {(row.description ?? '').slice(0, 22)}
                    </text>
                    {/* value + diff */}
                    {valText && (
                      <text x={x + colW - 10} y={y + 17} textAnchor="end"
                        fontSize={8.5} fill="#6b7280">
                        {valText}{discText}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

// ── main component ───────────────────────────────────────────────────────────

export default function ComparisonTable({ analysisResult }) {
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)
  const [result, setResult]     = useState(null)
  const [filter, setFilter]     = useState('all')
  const [showDiagram, setShowDiagram] = useState(true)
  const [expanded, setExpanded] = useState(false)

  async function runComparison() {
    setExpanded(true)
    setLoading(true)
    setError(null)
    setResult(null)

    try {
      const { data } = await api.post('/compare', {
        analyze_result: analysisResult,
      })
      setResult(data)
    } catch (e) {
      const msg = e?.response?.data?.detail || e?.message || 'Comparison failed.'
      setError(typeof msg === 'string' ? msg : JSON.stringify(msg))
    } finally {
      setLoading(false)
    }
  }

  const rows     = result?.comparison_rows ?? []
  const filtered = filter === 'all' ? rows : rows.filter(r => r.status === filter)

  return (
    <div className={`rounded-xl border border-border bg-white shadow-sm ${expanded ? 'p-5' : 'px-5 py-3.5'}`}>
      {/* header */}
      <div className={`flex flex-wrap items-center justify-between gap-3 ${expanded ? 'mb-4' : ''}`}>
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          aria-expanded={expanded}
          className="flex min-w-0 items-center gap-2 text-left transition-colors hover:text-blueprint"
        >
          {expanded
            ? <ChevronDown size={16} className="shrink-0 text-ink/50" />
            : <ChevronRight size={16} className="shrink-0 text-ink/50" />}
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink">
              Geometry vs Schedule Comparison
              {!expanded && <span className="ml-2 text-xs font-normal text-ink/45">· Minimised</span>}
            </h2>
            {expanded && (
              <p className="text-xs text-ink/50 mt-0.5">AI-powered item-by-item comparison of geometry measurements and drawing schedule</p>
            )}
          </div>
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setExpanded(v => !v)}
            className="rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
          >
            {expanded ? 'Hide' : 'Show'}
          </button>
          <button
            onClick={runComparison}
            disabled={loading || !analysisResult}
            className="px-4 py-2 rounded-lg bg-blueprint text-white text-sm font-medium
                       hover:bg-blueprint/90 disabled:opacity-40 disabled:cursor-not-allowed
                       transition-colors whitespace-nowrap"
          >
            {loading ? (
              <span className="flex items-center gap-2">
                <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
                Comparing…
              </span>
            ) : 'Run Comparison'}
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {/* error */}
          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          {/* empty state */}
          {!result && !loading && (
            <div className="py-14 text-center text-sm text-ink/40">
              Click <b className="text-ink/60">Run Comparison</b> to compare geometry vs schedule via AI.
            </div>
          )}

          {/* results */}
          {result && (
            <>
              <SummaryBar summary={result.summary} />
              <FilterBar active={filter} onChange={setFilter} />

              {/* table */}
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-xs text-ink/60 text-left">
                      <th className="px-3 py-2.5 font-semibold">ID</th>
                      <th className="px-3 py-2.5 font-semibold">Category</th>
                      <th className="px-3 py-2.5 font-semibold">Description</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Geometry</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Schedule</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Diff&nbsp;%</th>
                      <th className="px-3 py-2.5 font-semibold">Status</th>
                      <th className="px-3 py-2.5 font-semibold">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-3 py-8 text-center text-ink/40 text-sm">
                          No rows match this filter.
                        </td>
                      </tr>
                    )}
                    {filtered.map((row, i) => {
                      const meta = STATUS_META[row.status] ?? {}
                      return (
                        <tr key={row.id ?? i} className={`border-t border-border/60 ${meta.bg ?? ''}`}>
                          <td className="px-3 py-2 font-mono font-bold text-xs text-ink/80">{row.id}</td>
                          <td className="px-3 py-2 text-xs capitalize">
                            {CATEGORY_ICON[row.category] ?? ''} {row.category}
                          </td>
                          <td className="px-3 py-2 text-xs">{row.description}</td>
                          <td className="px-3 py-2 font-mono text-xs text-right">
                            {row.geometry_value != null
                              ? <span>{row.geometry_value} <span className="text-ink/40">{row.unit}</span></span>
                              : <span className="text-red-400 font-bold">—</span>}
                          </td>
                          <td className="px-3 py-2 font-mono text-xs text-right">
                            {row.schedule_value != null
                              ? <span>{row.schedule_value} <span className="text-ink/40">{row.unit}</span></span>
                              : <span className="text-sky-400 font-bold">—</span>}
                          </td>
                          <td className="px-3 py-2 font-mono text-xs text-right">
                            {row.discrepancy_pct != null
                              ? <span className={row.discrepancy_pct > 5 ? 'text-amber-600 font-semibold' : ''}>
                                  {row.discrepancy_pct.toFixed(1)}%
                                </span>
                              : <span className="text-ink/30">—</span>}
                          </td>
                          <td className="px-3 py-2">
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${meta.pill ?? 'bg-gray-100 text-gray-700'}`}>
                              {meta.label ?? row.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-xs text-ink/50">{row.note ?? ''}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px] text-ink/40">
                <span>Showing {filtered.length} of {rows.length} rows</span>
                <button
                  onClick={() => setShowDiagram(v => !v)}
                  className="text-blueprint hover:underline"
                >
                  {showDiagram ? 'Hide diagram' : 'Show diagram'}
                </button>
              </div>

              {showDiagram && <ComparisonDiagram rows={rows} />}
            </>
          )}
        </>
      )}
    </div>
  )
}
