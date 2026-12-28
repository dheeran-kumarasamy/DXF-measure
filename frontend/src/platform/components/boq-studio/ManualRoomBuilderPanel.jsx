import React, { useId, useState } from 'react'
import { Plus, X } from 'lucide-react'
import {
  M_TO_FT,
  M_TO_IN,
  ROOM_TYPES,
  formatLengthMetricOrFtIn,
} from '../../bridge/boqStudioEngine.js'

export default function ManualRoomBuilderPanel({
  floorLabel,
  rooms = [],
  columns = [],
  unitSystem = 'imperial_ftin',
  onAddRoom,
  onRemoveRoom,
  onAddColumn,
  onRemoveColumn,
}) {
  const uid = useId()
  const [name, setName] = useState('')
  const [roomType, setRoomType] = useState('Living / Hall')
  const [lenFt, setLenFt] = useState(12)
  const [lenIn, setLenIn] = useState(0)
  const [widFt, setWidFt] = useState(10)
  const [widIn, setWidIn] = useState(0)
  const [lenM, setLenM] = useState(3.66)
  const [widM, setWidM] = useState(3.05)
  const [error, setError] = useState('')

  // Explicit Column Input State (no autonomous placement!)
  const [colLabel, setColLabel] = useState('')
  const [colXM, setColXM] = useState('0')
  const [colYM, setColYM] = useState('0')
  const [colWidthMm, setColWidthMm] = useState(230)
  const [colDepthMm, setColDepthMm] = useState(230)
  const [colError, setColError] = useState('')

  function handleAddColumn(e) {
    e.preventDefault()
    const rawX = Number(colXM)
    const rawY = Number(colYM)
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      setColError('Enter valid numeric X and Y column coordinates.')
      return
    }
    const xM = unitSystem === 'metric' ? rawX : rawX / M_TO_FT
    const yM = unitSystem === 'metric' ? rawY : rawY / M_TO_FT
    const wMm = Math.max(150, Math.round(Number(colWidthMm) || 230))
    const dMm = Math.max(150, Math.round(Number(colDepthMm) || 230))
    setColError('')
    onAddColumn?.({
      id: `col-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: colLabel.trim() || `C${columns.length + 1}`,
      xM: Number(xM.toFixed(4)),
      yM: Number(yM.toFixed(4)),
      widthMm: wMm,
      depthMm: dMm,
    })
    setColLabel('')
  }

  function handleAdd(e) {
    e.preventDefault()
    let lengthM
    let widthM
    if (unitSystem === 'metric') {
      lengthM = Number(lenM)
      widthM = Number(widM)
    } else {
      const totalLenIn = Number(lenFt || 0) * 12 + Math.min(11, Math.max(0, Number(lenIn || 0)))
      const totalWidIn = Number(widFt || 0) * 12 + Math.min(11, Math.max(0, Number(widIn || 0)))
      lengthM = totalLenIn / M_TO_IN
      widthM = totalWidIn / M_TO_IN
    }
    if (!Number.isFinite(lengthM) || lengthM <= 0.3 || !Number.isFinite(widthM) || widthM <= 0.3) {
      setError('Enter valid positive room length and width.')
      return
    }
    setError('')
    onAddRoom({
      id: `rm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || roomType,
      type: roomType,
      lengthM: Number(lengthM.toFixed(4)),
      widthM: Number(widthM.toFixed(4)),
    })
    setName('') // Retain type & dimensions for fast consecutive entry
  }

  return (
    <div className="panel space-y-3 p-4">
      <div>
        <h3 className="text-sm font-bold text-[#1e293b]">
          Manual Room Builder — {floorLabel}
        </h3>
        <p className="text-xs text-[#64748b]">
          Enter room dimensions to update the 2D floor plan, 3D building model, columns &amp; BOQ immediately — no DXF required.
        </p>
      </div>

      <form onSubmit={handleAdd} className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_1fr_auto] lg:items-end">
        <div>
          <label htmlFor={`${uid}-name`} className="mb-1 block text-[11px] font-semibold text-[#475569]">
            Room Name
          </label>
          <input
            id={`${uid}-name`}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Living Room, Master Bedroom"
            className="w-full rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs focus:border-[#f97316] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor={`${uid}-type`} className="mb-1 block text-[11px] font-semibold text-[#475569]">
            Room Type
          </label>
          <select
            id={`${uid}-type`}
            value={roomType}
            onChange={(e) => setRoomType(e.target.value)}
            className="w-full rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs focus:border-[#f97316] focus:outline-none"
          >
            {ROOM_TYPES.map((rt) => (
              <option key={rt} value={rt}>
                {rt}
              </option>
            ))}
          </select>
        </div>

        {unitSystem === 'metric' ? (
          <>
            <div>
              <label htmlFor={`${uid}-lm`} className="mb-1 block text-[11px] font-semibold text-[#475569]">
                Length (m)
              </label>
              <input
                id={`${uid}-lm`}
                type="number"
                step="0.05"
                min="0.5"
                value={lenM}
                onChange={(e) => {
                  const v = e.target.value
                  setLenM(v)
                  const totalIn = Math.round(Number(v || 0) * M_TO_IN)
                  setLenFt(Math.floor(totalIn / 12))
                  setLenIn(totalIn % 12)
                }}
                className="num w-full rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor={`${uid}-wm`} className="mb-1 block text-[11px] font-semibold text-[#475569]">
                Width (m)
              </label>
              <input
                id={`${uid}-wm`}
                type="number"
                step="0.05"
                min="0.5"
                value={widM}
                onChange={(e) => {
                  const v = e.target.value
                  setWidM(v)
                  const totalIn = Math.round(Number(v || 0) * M_TO_IN)
                  setWidFt(Math.floor(totalIn / 12))
                  setWidIn(totalIn % 12)
                }}
                className="num w-full rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
          </>
        ) : (
          <>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-[#475569]">Length (ft / in)</span>
              <div className="flex gap-1">
                <input
                  type="number"
                  min="1"
                  aria-label="Room length feet"
                  value={lenFt}
                  onChange={(e) => {
                    const ft = Number(e.target.value)
                    setLenFt(ft)
                    setLenM(Number(((ft * 12 + Number(lenIn || 0)) / M_TO_IN).toFixed(2)))
                  }}
                  className="num w-full rounded-lg border border-border bg-white px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  max="11"
                  aria-label="Room length inches"
                  value={lenIn}
                  onChange={(e) => {
                    const inch = Math.min(11, Math.max(0, Number(e.target.value)))
                    setLenIn(inch)
                    setLenM(Number(((Number(lenFt || 0) * 12 + inch) / M_TO_IN).toFixed(2)))
                  }}
                  className="num w-14 rounded-lg border border-border bg-white px-2 py-1.5 text-xs"
                />
              </div>
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-[#475569]">Width (ft / in)</span>
              <div className="flex gap-1">
                <input
                  type="number"
                  min="1"
                  aria-label="Room width feet"
                  value={widFt}
                  onChange={(e) => {
                    const ft = Number(e.target.value)
                    setWidFt(ft)
                    setWidM(Number(((ft * 12 + Number(widIn || 0)) / M_TO_IN).toFixed(2)))
                  }}
                  className="num w-full rounded-lg border border-border bg-white px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  max="11"
                  aria-label="Room width inches"
                  value={widIn}
                  onChange={(e) => {
                    const inch = Math.min(11, Math.max(0, Number(e.target.value)))
                    setWidIn(inch)
                    setWidM(Number(((Number(widFt || 0) * 12 + inch) / M_TO_IN).toFixed(2)))
                  }}
                  className="num w-14 rounded-lg border border-border bg-white px-2 py-1.5 text-xs"
                />
              </div>
            </div>
          </>
        )}

        <button
          type="submit"
          className="inline-flex min-h-[30px] items-center justify-center gap-1 rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#ea580c] whitespace-nowrap"
        >
          <Plus size={13} /> Add Room
        </button>
      </form>

      {error ? <p className="text-xs font-medium text-red-600">{error}</p> : null}

      {rooms.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {rooms.map((r) => (
            <span
              key={r.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-[#f8fafc] px-2.5 py-1 text-[11px] font-medium text-[#1e293b]"
            >
              <span>
                <strong>{r.name}</strong> ({formatLengthMetricOrFtIn(r.lengthM, unitSystem)} × {formatLengthMetricOrFtIn(r.widthM, unitSystem)})
              </span>
              <button
                type="button"
                aria-label={`Remove ${r.name}`}
                onClick={() => onRemoveRoom(r.id)}
                className="rounded-full p-0.5 text-[#64748b] hover:bg-red-50 hover:text-red-600"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-[#94a3b8]">
          No rooms added on {floorLabel} yet. Add your first room above (length ≈ {(Number(lenM || 0) * M_TO_FT).toFixed(1)} ft).
        </p>
      )}

      {/* Explicit Column Placement (zero autonomous columns!) */}
      {onAddColumn && (
        <div className="space-y-2.5 border-t border-border pt-3">
          <div>
            <h4 className="text-xs font-bold text-[#1e293b]">
              Explicit Columns — {floorLabel} ({columns.length})
            </h4>
            <p className="text-[11px] text-[#64748b]">
              Columns are never placed automatically. Add exact column positions ({unitSystem === 'metric' ? 'm' : 'ft'}) to derive plinth beams, roof beams, footings &amp; BOQ.
            </p>
          </div>
          <form onSubmit={handleAddColumn} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_0.9fr_0.9fr_0.8fr_0.8fr_auto] lg:items-end">
            <div>
              <label htmlFor={`${uid}-clbl`} className="mb-0.5 block text-[10px] font-semibold text-[#475569]">Label</label>
              <input id={`${uid}-clbl`} type="text" value={colLabel} onChange={(e) => setColLabel(e.target.value)} placeholder={`C${columns.length + 1}`} className="w-full rounded-lg border border-border bg-white px-2 py-1 text-xs" />
            </div>
            <div>
              <label htmlFor={`${uid}-cx`} className="mb-0.5 block text-[10px] font-semibold text-[#475569]">X ({unitSystem === 'metric' ? 'm' : 'ft'})</label>
              <input id={`${uid}-cx`} type="number" step="any" value={colXM} onChange={(e) => setColXM(e.target.value)} className="num w-full rounded-lg border border-border bg-white px-2 py-1 text-xs" />
            </div>
            <div>
              <label htmlFor={`${uid}-cy`} className="mb-0.5 block text-[10px] font-semibold text-[#475569]">Y ({unitSystem === 'metric' ? 'm' : 'ft'})</label>
              <input id={`${uid}-cy`} type="number" step="any" value={colYM} onChange={(e) => setColYM(e.target.value)} className="num w-full rounded-lg border border-border bg-white px-2 py-1 text-xs" />
            </div>
            <div>
              <label htmlFor={`${uid}-cw`} className="mb-0.5 block text-[10px] font-semibold text-[#475569]">Width (mm)</label>
              <input id={`${uid}-cw`} type="number" min="150" step="25" value={colWidthMm} onChange={(e) => setColWidthMm(e.target.value)} className="num w-full rounded-lg border border-border bg-white px-2 py-1 text-xs" />
            </div>
            <div>
              <label htmlFor={`${uid}-cd`} className="mb-0.5 block text-[10px] font-semibold text-[#475569]">Depth (mm)</label>
              <input id={`${uid}-cd`} type="number" min="150" step="25" value={colDepthMm} onChange={(e) => setColDepthMm(e.target.value)} className="num w-full rounded-lg border border-border bg-white px-2 py-1 text-xs" />
            </div>
            <button type="submit" className="inline-flex min-h-[28px] items-center justify-center gap-1 rounded-lg bg-[#1e293b] px-3 py-1 text-xs font-bold text-white hover:bg-[#334155] whitespace-nowrap">
              <Plus size={12} /> Add Column
            </button>
          </form>
          {colError ? <p className="text-xs font-medium text-red-600">{colError}</p> : null}
          {columns.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {columns.map((c) => (
                <span key={c.id} className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-2.5 py-0.5 text-[11px] font-medium text-[#1e293b]">
                  <span>
                    <strong>{c.label}</strong> ({formatLengthMetricOrFtIn(c.xM, unitSystem)}, {formatLengthMetricOrFtIn(c.yM, unitSystem)}) · {c.widthMm}×{c.depthMm} mm
                  </span>
                  <button type="button" aria-label={`Remove ${c.label}`} onClick={() => onRemoveColumn?.(c.id)} className="rounded-full p-0.5 text-[#64748b] hover:bg-red-50 hover:text-red-600">
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-amber-700 font-medium">
              No explicit columns added yet — BOQ generation requires DXF columns or explicit columns added above.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
