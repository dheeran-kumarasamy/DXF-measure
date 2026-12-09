import React from 'react'
import { SYSTEMS } from '../units.js'

export default function UnitToggle({ value, onChange }) {
  return (
    <div className="inline-flex items-center gap-2">
      <span className="text-xs uppercase tracking-wide text-ink/40">Units</span>
      <div className="inline-flex rounded-md border border-border bg-white p-0.5">
        {SYSTEMS.map((s) => {
          const active = s.id === value
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onChange(s.id)}
              title={s.hint}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                active
                  ? 'bg-blueprint text-white'
                  : 'text-ink/60 hover:text-blueprint'
              }`}
            >
              {s.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
