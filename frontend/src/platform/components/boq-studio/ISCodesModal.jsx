import React, { useEffect, useMemo, useState } from 'react'
import { BookOpen, Search, X } from 'lucide-react'
import {
  CALCULATION_BASIS_ITEMS,
  IS_CODE_CATALOG,
} from '../../bridge/boqStudioStandards.js'

export default function ISCodesModal({ open, onClose }) {
  const [tab, setTab] = useState('codes') // 'codes' | 'basis'
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const groupedCodes = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = q
      ? IS_CODE_CATALOG.filter(
          (item) =>
            item.code.toLowerCase().includes(q) ||
            item.title.toLowerCase().includes(q) ||
            item.cat.toLowerCase().includes(q),
        )
      : IS_CODE_CATALOG
    const map = new Map()
    for (const item of filtered) {
      if (!map.has(item.cat)) map.set(item.cat, [])
      map.get(item.cat).push(item)
    }
    return [...map.entries()]
  }, [query])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="IS Code and BIS Handbook Structural Design Basis"
    >
      <div className="panel flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div className="flex items-center gap-2">
            <BookOpen size={18} className="text-[#f97316]" />
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#f97316]">
                Reference Standards
              </div>
              <h2 className="text-base font-extrabold text-[#1e293b]">
                IS Code &amp; BIS Handbook Structural Design Basis
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close IS Codes modal"
            className="rounded-lg border border-border p-1.5 text-[#64748b] hover:text-[#1e293b]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-[#f8fafc] px-5 py-2">
          <div className="inline-flex rounded-lg border border-border bg-white p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab('codes')}
              className={`rounded-md px-3 py-1 font-semibold ${
                tab === 'codes' ? 'bg-[#1e293b] text-white' : 'text-[#64748b] hover:text-[#1e293b]'
              }`}
            >
              IS Code Catalog ({IS_CODE_CATALOG.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('basis')}
              className={`rounded-md px-3 py-1 font-semibold ${
                tab === 'basis' ? 'bg-[#1e293b] text-white' : 'text-[#64748b] hover:text-[#1e293b]'
              }`}
            >
              Calculation Basis &amp; Assumptions
            </button>
          </div>
          {tab === 'codes' && (
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#94a3b8]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter IS code or topic..."
                aria-label="Filter IS codes"
                className="w-56 rounded-lg border border-border bg-white py-1 pl-8 pr-2.5 text-xs focus:border-[#f97316] focus:outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {tab === 'codes' ? (
            groupedCodes.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#94a3b8]">No matching IS codes found.</p>
            ) : (
              groupedCodes.map(([category, rows]) => (
                <div key={category} className="overflow-hidden rounded-lg border border-border">
                  <div className="bg-[#f1f5f9] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#1e293b]">
                    {category}
                  </div>
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-border">
                      {rows.map((row) => (
                        <tr key={`${category}-${row.code}`} className="hover:bg-[#f8fafc]">
                          <td className="num w-48 px-3 py-2 font-bold text-[#f97316] whitespace-nowrap">{row.code}</td>
                          <td className="px-3 py-2 text-[#1e293b]">{row.title}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))
            )
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#1e293b] text-[10px] font-bold uppercase tracking-wider text-white">
                  <tr>
                    <th className="px-3 py-2 w-56">Parameter / Topic</th>
                    <th className="px-3 py-2">Formula, Rule or Engineering Basis</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {CALCULATION_BASIS_ITEMS.map((item) => (
                    <tr key={item.topic} className="hover:bg-[#f8fafc]">
                      <td className="px-3 py-2.5 font-bold text-[#1e293b] align-top">{item.topic}</td>
                      <td className="px-3 py-2.5 text-[#475569] leading-relaxed">{item.rule}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
