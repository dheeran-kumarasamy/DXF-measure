import React from 'react'

export default function LegendCard({ legend, legendStatus = null }) {
  if (!legend?.length) {
    if (legendStatus?.message) {
      return (
        <div className="rounded-xl border border-[#1e293b]/10 bg-white px-5 py-3 text-xs text-[#64748b] shadow-sm">
          <span className="font-semibold text-[#1e293b]">Legend:</span> {legendStatus.message}
        </div>
      )
    }
    return null
  }
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      <div className="border-b border-border px-5 py-3">
        <h2 className="text-sm font-semibold">
          Legend <span className="text-xs font-normal text-ink/40">(learned from drawing)</span>
        </h2>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-ink/50">
            <th className="px-5 py-2 font-semibold">Material</th>
            <th className="px-5 py-2 font-semibold">Pattern</th>
            <th className="px-5 py-2 text-right font-semibold">Angle</th>
            <th className="px-5 py-2 font-semibold">Role</th>
          </tr>
        </thead>
        <tbody>
          {legend.map((e, i) => (
            <tr key={i} className="border-b border-border/60 last:border-0">
              <td className="px-5 py-2.5">{e.material}</td>
              <td className="num px-5 py-2.5 text-ink/70">{e.pattern}</td>
              <td className="num px-5 py-2.5 text-right text-ink/70">
                {e.angle}&deg; <span className="text-xs text-ink/40">{e.region}</span>
              </td>
              <td className="px-5 py-2.5">
                <span
                  className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                    e.role === 'column'
                      ? 'bg-amber/10 text-amber'
                      : 'bg-blueprint/10 text-blueprint'
                  }`}
                >
                  {e.role}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
