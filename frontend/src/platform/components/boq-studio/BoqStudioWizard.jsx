import React, { useEffect, useId, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Droplets,
  IndianRupee,
  Layers,
  Plus,
  ShieldCheck,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import {
  FINISH_COST_FIELDS,
  M2_TO_FT2,
  M_TO_FT,
  SPEC_OPTIONS,
  SPEC_SECTIONS,
  computeActiveFinishKeys,
  formatLengthMetricOrFtIn,
  formatTileSize,
  getActiveBrandCategories,
  getCompositeRatePreview,
} from '../../bridge/boqStudioEngine.js'

const STEP_META = [
  { num: 1, key: 'openings', label: 'Openings', icon: Layers },
  { num: 2, key: 'tanks', label: 'Tanks & Terrace', icon: Droplets },
  { num: 3, key: 'specs', label: 'Specifications', icon: ShieldCheck },
  { num: 4, key: 'brands', label: 'Brands', icon: Tag },
  { num: 5, key: 'costs', label: 'Basic Costs', icon: IndianRupee },
]

function SelectWithOther({ label, value, otherValue, options, onChange, onOtherChange, idPrefix, optionFormatter }) {
  const selectId = `${idPrefix}-sel`
  const otherId = `${idPrefix}-other`
  const hasCustom = Boolean(String(otherValue || '').trim())
  return (
    <div className="space-y-1">
      <label htmlFor={selectId} className="block text-[11px] font-semibold text-[#475569]">
        {label}
      </label>
      <div className="grid gap-1.5 sm:grid-cols-2">
        <select
          id={selectId}
          value={value}
          disabled={hasCustom}
          onChange={(e) => onChange(e.target.value)}
          className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs text-[#1e293b] outline-none focus:border-[#f97316] disabled:cursor-not-allowed disabled:bg-[#f1f5f9] disabled:text-[#94a3b8]"
        >
          {options.map((opt) => (
            <option key={opt} value={opt}>
              {optionFormatter ? optionFormatter(opt) : opt}
            </option>
          ))}
        </select>
        <div>
          <input
            id={otherId}
            type="text"
            value={otherValue || ''}
            onChange={(e) => onOtherChange(e.target.value)}
            placeholder="Specify Other Material"
            aria-label={`${label} custom override`}
            className="w-full rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs text-[#1e293b] outline-none focus:border-[#f97316]"
          />
          {hasCustom ? (
            <p className="mt-0.5 text-[10px] font-medium text-[#f97316]">
              Using custom entry (dropdown disabled)
            </p>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export default function BoqStudioWizard({
  open,
  initialStep = 1,
  singleStepMode = false,
  unitSystem = 'imperial_ftin',
  allRooms = [],
  floorList = [],
  tankSizing,
  hasExplicitTerrace = false,
  openings,
  setOpenings,
  tanks,
  setTanks,
  specs,
  setSpecs,
  brands,
  setBrands,
  finishCosts,
  setFinishCosts,
  onClose,
  onComplete,
}) {
  const uid = useId()
  const [step, setStep] = useState(initialStep)
  const [activeSpecId, setActiveSpecId] = useState('masonry')
  const [reviewedSpecIds, setReviewedSpecIds] = useState(() => new Set(['masonry']))
  const [costDrafts, setCostDrafts] = useState({})

  useEffect(() => {
    if (!open) return
    setStep(initialStep)
    if (singleStepMode) {
      setReviewedSpecIds(new Set(SPEC_SECTIONS.map((s) => s.id)))
    }
  }, [open, initialStep, singleStepMode])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  useEffect(() => {
    if (open && step === 3) {
      setReviewedSpecIds((prev) => {
        if (prev.has(activeSpecId)) return prev
        const next = new Set(prev)
        next.add(activeSpecId)
        return next
      })
    }
  }, [open, step, activeSpecId])

  const activeFinishKeys = useMemo(
    () => computeActiveFinishKeys({ allRooms, openings, tanks, specs }),
    [allRooms, openings, tanks, specs],
  )

  if (!open) return null

  const allSpecsReviewed = reviewedSpecIds.size >= SPEC_SECTIONS.length
  const specIdx = SPEC_SECTIONS.findIndex((s) => s.id === activeSpecId)

  function updateOpening(id, patch) {
    setOpenings((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o)))
  }

  function addOpeningRow() {
    const firstNonTerrace = floorList[0] || { key: 'floor_0', label: 'Ground Floor' }
    setOpenings((prev) => [
      ...prev,
      {
        id: `op-custom-${Date.now()}`,
        floorKey: firstNonTerrace.key,
        floorLabel: firstNonTerrace.label,
        type: 'window',
        label: 'Custom Opening',
        widthM: 1.2,
        heightM: 1.2,
        sillM: 0.9,
        lintelM: 2.1,
        count: 1,
      },
    ])
  }

  function removeOpeningRow(id) {
    setOpenings((prev) => prev.filter((o) => o.id !== id))
  }

  function toggleFlooringRoom(groupId, roomUid) {
    setSpecs((prev) => ({
      ...prev,
      flooringGroups: (prev.flooringGroups || []).map((g) => {
        if (g.id === groupId) {
          const exists = g.roomIds.includes(roomUid)
          return {
            ...g,
            roomIds: exists ? g.roomIds.filter((id) => id !== roomUid) : [...g.roomIds, roomUid],
          }
        }
        return { ...g, roomIds: g.roomIds.filter((id) => id !== roomUid) }
      }),
    }))
  }

  function addFlooringGroup() {
    const nextNum = (specs.flooringGroups?.length || 1) + 1
    setSpecs((prev) => ({
      ...prev,
      flooringGroups: [
        ...(prev.flooringGroups || []),
        {
          id: `fg-${Date.now()}`,
          name: `Group ${nextNum}`,
          material: 'Granite',
          materialOther: '',
          tileSizeMm: '600 × 600 mm',
          graniteFinish: 'Polished',
          roomIds: [],
        },
      ],
    }))
  }

  function removeFlooringGroup(groupId) {
    setSpecs((prev) => ({
      ...prev,
      flooringGroups: (prev.flooringGroups || []).filter((g) => g.id !== groupId),
    }))
  }

  function togglePaintRoom(bucket, roomUid) {
    setSpecs((prev) => {
      const otherBucket = bucket === 'emulsionRoomIds' ? 'enamelRoomIds' : 'emulsionRoomIds'
      const cur = prev[bucket] || []
      const exists = cur.includes(roomUid)
      return {
        ...prev,
        [bucket]: exists ? cur.filter((id) => id !== roomUid) : [...cur, roomUid],
        [otherBucket]: (prev[otherBucket] || []).filter((id) => id !== roomUid),
      }
    })
  }

  const lenFactor = unitSystem === 'metric' ? 1 : M_TO_FT
  const lenUnitLabel = unitSystem === 'metric' ? 'm' : 'ft'

  function renderStep1() {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[#64748b]">
            Confirm doors, windows, and ventilators detected from DXF or seeded for non-terrace floors. Edit sill, lintel, or count inline.
          </p>
          <button type="button" onClick={addOpeningRow} className="posh-btn-ghost text-xs">
            <Plus size={12} /> Add Opening
          </button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#f8fafc] text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
              <tr>
                <th className="px-2.5 py-2">Opening</th>
                <th className="px-2.5 py-2">Floor</th>
                <th className="px-2.5 py-2">W × H</th>
                <th className="px-2.5 py-2">Sill ({lenUnitLabel})</th>
                <th className="px-2.5 py-2">Lintel ({lenUnitLabel})</th>
                <th className="px-2.5 py-2">Count</th>
                <th className="px-2.5 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {openings.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-[#94a3b8]">
                    No openings scheduled yet. Click &ldquo;Add Opening&rdquo; to add one.
                  </td>
                </tr>
              ) : (
                openings.map((op) => (
                  <tr key={op.id}>
                    <td className="px-2.5 py-2">
                      <input
                        type="text"
                        aria-label={`Opening name ${op.label}`}
                        value={op.label}
                        onChange={(e) => updateOpening(op.id, { label: e.target.value })}
                        className="w-28 rounded border border-border bg-white px-1.5 py-1 text-xs"
                      />
                    </td>
                    <td className="px-2.5 py-2 text-[#475569]">{op.floorLabel}</td>
                    <td className="num px-2.5 py-2 whitespace-nowrap">
                      {formatLengthMetricOrFtIn(op.widthM, unitSystem)} × {formatLengthMetricOrFtIn(op.heightM, unitSystem)}
                    </td>
                    <td className="px-2.5 py-2">
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        aria-label={`${op.label} sill height`}
                        value={Number((Number(op.sillM || 0) * lenFactor).toFixed(2))}
                        onChange={(e) => updateOpening(op.id, { sillM: Math.max(0, Number(e.target.value) / lenFactor) })}
                        className="num w-20 rounded border border-border bg-white px-1.5 py-1 text-xs"
                      />
                    </td>
                    <td className="px-2.5 py-2">
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        aria-label={`${op.label} lintel height`}
                        value={Number((Number(op.lintelM || 0) * lenFactor).toFixed(2))}
                        onChange={(e) => updateOpening(op.id, { lintelM: Math.max(0, Number(e.target.value) / lenFactor) })}
                        className="num w-20 rounded border border-border bg-white px-1.5 py-1 text-xs"
                      />
                    </td>
                    <td className="px-2.5 py-2">
                      <input
                        type="number"
                        step="1"
                        min="0"
                        aria-label={`${op.label} count`}
                        value={op.count}
                        onChange={(e) => updateOpening(op.id, { count: Math.max(0, Math.round(Number(e.target.value))) })}
                        className="num w-16 rounded border border-border bg-white px-1.5 py-1 text-xs"
                      />
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => removeOpeningRow(op.id)}
                        aria-label={`Remove ${op.label}`}
                        className="rounded p-1 text-red-600 hover:bg-red-50"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  function renderStep2() {
    const areaDisplay =
      unitSystem === 'metric'
        ? `${tankSizing.occupiedAreaM2.toFixed(2)} sqm`
        : `${Math.round(tankSizing.occupiedAreaSft).toLocaleString('en-IN')} sft`
    const isManual = tanks.mode === 'manual'

    const updateTankDim = (dimsKey, litreKey, field, val) => {
      const num = Math.max(0.5, Number(val) || 0.5)
      setTanks((p) => {
        const nextDims = { ...(p[dimsKey] || { lM: 1.5, wM: 1.2, hM: 1.2 }), [field]: num }
        const litres = Math.round(nextDims.lM * nextDims.wM * nextDims.hM * 1000)
        return { ...p, [dimsKey]: nextDims, [litreKey]: litres }
      })
    }

    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900 space-y-0.5">
          <div>
            Space Analysis Basis: <strong>{tankSizing.bedrooms || 0} Bedroom(s)</strong> · <strong>{tankSizing.toilets || 0} Toilet(s)</strong> · <strong>{tankSizing.kitchens || 0} Kitchen(s)</strong> · <strong>{tankSizing.livingDining || 0} Living/Dining</strong>
          </div>
          {(tankSizing.poolAreaM2 > 0 || tankSizing.landscapeAreaM2 > 0 || tankSizing.drivewayAreaM2 > 0 || tankSizing.planterLenM > 0 || tankSizing.gateLenM > 0) && (
            <div>
              Site Elements Detected:{' '}
              {[
                tankSizing.poolAreaM2 > 0 && `Pool ${unitSystem === 'metric' ? `${tankSizing.poolAreaM2.toFixed(1)} sqm` : `${Math.round(tankSizing.poolAreaM2 * M2_TO_FT2)} sft`}`,
                tankSizing.landscapeAreaM2 > 0 && `Landscape ${unitSystem === 'metric' ? `${tankSizing.landscapeAreaM2.toFixed(1)} sqm` : `${Math.round(tankSizing.landscapeAreaM2 * M2_TO_FT2)} sft`}`,
                tankSizing.drivewayAreaM2 > 0 && `Driveway ${unitSystem === 'metric' ? `${tankSizing.drivewayAreaM2.toFixed(1)} sqm` : `${Math.round(tankSizing.drivewayAreaM2 * M2_TO_FT2)} sft`}`,
                tankSizing.planterLenM > 0 && `Planter ${unitSystem === 'metric' ? `${tankSizing.planterLenM.toFixed(1)} m` : `${(tankSizing.planterLenM * M_TO_FT).toFixed(1)} ft`}`,
                tankSizing.gateLenM > 0 && `Gate ${unitSystem === 'metric' ? `${tankSizing.gateLenM.toFixed(1)} m` : `${(tankSizing.gateLenM * M_TO_FT).toFixed(1)} ft`}`,
              ].filter(Boolean).join(' · ')}
            </div>
          )}
          <div>
            Built-Up Area (excl. Terrace): <strong>{areaDisplay}</strong> · Estimated Occupancy:{' '}
            <strong>{tankSizing.occupancy} persons</strong> (IS 1172 / NBC 2016: 135 LPCD · IS 2470 Part 1)
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-border bg-[#f8fafc] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setTanks((p) => ({ ...p, mode: 'auto' }))}
            className={`rounded-md px-3 py-1 font-semibold ${!isManual ? 'bg-[#1e293b] text-white' : 'text-[#64748b]'}`}
          >
            Auto-Size (IS 1172 / IS 2470)
          </button>
          <button
            type="button"
            onClick={() => setTanks((p) => ({ ...p, mode: 'manual' }))}
            className={`rounded-md px-3 py-1 font-semibold ${isManual ? 'bg-[#1e293b] text-white' : 'text-[#64748b]'}`}
          >
            Enter Manual Dimensions (L × W × H)
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-white p-3 text-xs">
            <input
              id={`${uid}-sump-chk`}
              type="checkbox"
              checked={Boolean(tanks.includeUgSump)}
              onChange={(e) => setTanks((p) => ({ ...p, includeUgSump: e.target.checked }))}
              className="mt-0.5 accent-[#f97316]"
            />
            <div className="flex-1 space-y-1.5">
              <label htmlFor={`${uid}-sump-chk`} className="font-bold text-[#1e293b] cursor-pointer block">
                Underground Sump — {Math.round(tanks.ugSumpL || 0).toLocaleString('en-IN')} L
              </label>
              {tanks.includeUgSump && (isManual ? (
                <div className="grid grid-cols-3 gap-1">
                  {[['lM', 'L (m)'], ['wM', 'W (m)'], ['hM', 'H (m)']].map(([fk, fl]) => (
                    <label key={fk} className="text-[10px] text-[#64748b]">
                      {fl}
                      <input type="number" step="0.05" min="0.5" value={tanks.sumpDims?.[fk] ?? 1.8} onChange={(e) => updateTankDim('sumpDims', 'ugSumpL', fk, e.target.value)} className="num mt-0.5 w-full rounded border border-border px-1.5 py-0.5 text-xs text-[#1e293b]" />
                    </label>
                  ))}
                </div>
              ) : (
                <div className="space-y-0.5 text-[#64748b]">
                  <div className="font-semibold text-[#1e293b]">Auto (IS 1172): {tankSizing.ugSumpL.toLocaleString('en-IN')} L</div>
                  {tanks.sumpDims && (
                    <div className="num text-[10px]">Size: {tanks.sumpDims.lM} × {tanks.sumpDims.wM} × {tanks.sumpDims.hM} m (switch to Manual to edit)</div>
                  )}
                </div>
              ))}
              <div className="text-[11px] text-[#94a3b8]">Suggested: {tankSizing.ugSumpL.toLocaleString('en-IN')} L</div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-white p-3 text-xs">
            <input
              id={`${uid}-sep-chk`}
              type="checkbox"
              checked={Boolean(tanks.includeSepticTank)}
              onChange={(e) => setTanks((p) => ({ ...p, includeSepticTank: e.target.checked }))}
              className="mt-0.5 accent-[#f97316]"
            />
            <div className="flex-1 space-y-1.5">
              <label htmlFor={`${uid}-sep-chk`} className="font-bold text-[#1e293b] cursor-pointer block">
                Septic Tank — {Math.round(tanks.septicL || 0).toLocaleString('en-IN')} L
              </label>
              {tanks.includeSepticTank && (isManual ? (
                <div className="grid grid-cols-3 gap-1">
                  {[['lM', 'L (m)'], ['wM', 'W (m)'], ['hM', 'H (m)']].map(([fk, fl]) => (
                    <label key={fk} className="text-[10px] text-[#64748b]">
                      {fl}
                      <input type="number" step="0.05" min="0.5" value={tanks.septicDims?.[fk] ?? 1.5} onChange={(e) => updateTankDim('septicDims', 'septicL', fk, e.target.value)} className="num mt-0.5 w-full rounded border border-border px-1.5 py-0.5 text-xs text-[#1e293b]" />
                    </label>
                  ))}
                </div>
              ) : (
                <div className="space-y-0.5 text-[#64748b]">
                  <div className="font-semibold text-[#1e293b]">Auto (IS 2470): {tankSizing.septicL.toLocaleString('en-IN')} L</div>
                  {tanks.septicDims && (
                    <div className="num text-[10px]">Size: {tanks.septicDims.lM} × {tanks.septicDims.wM} × {tanks.septicDims.hM} m (switch to Manual to edit)</div>
                  )}
                </div>
              ))}
              <div className="text-[11px] text-[#94a3b8]">Suggested: {tankSizing.septicL.toLocaleString('en-IN')} L</div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg border border-border bg-white p-3 text-xs sm:col-span-2">
            <input
              id={`${uid}-oht-chk`}
              type="checkbox"
              checked={Boolean(tanks.includeOverheadTank)}
              onChange={(e) => setTanks((p) => ({ ...p, includeOverheadTank: e.target.checked }))}
              className="mt-0.5 accent-[#f97316]"
            />
            <div className="flex-1 space-y-2">
              <label htmlFor={`${uid}-oht-chk`} className="block font-bold text-[#1e293b] cursor-pointer">
                Overhead Tank — {Math.round(tanks.overheadL || 0).toLocaleString('en-IN')} L (Suggested: {tankSizing.overheadL.toLocaleString('en-IN')} L)
              </label>
              {tanks.includeOverheadTank ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {isManual ? (
                    <div className="grid grid-cols-3 gap-1">
                      {[['lM', 'L (m)'], ['wM', 'W (m)'], ['hM', 'H (m)']].map(([fk, fl]) => (
                        <label key={fk} className="text-[10px] text-[#64748b]">
                          {fl}
                          <input type="number" step="0.05" min="0.5" value={tanks.ohtDims?.[fk] ?? 1.2} onChange={(e) => updateTankDim('ohtDims', 'overheadL', fk, e.target.value)} className="num mt-0.5 w-full rounded border border-border px-1.5 py-0.5 text-xs text-[#1e293b]" />
                        </label>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-0.5 text-[#64748b]">
                      <div className="font-semibold text-[#1e293b]">Auto (IS 1172): {tankSizing.overheadL.toLocaleString('en-IN')} L</div>
                      {tanks.ohtDims && (
                        <div className="num text-[10px]">Size: {tanks.ohtDims.lM} × {tanks.ohtDims.wM} × {tanks.ohtDims.hM} m</div>
                      )}
                    </div>
                  )}
                  <select
                    aria-label="Overhead tank type"
                    value={tanks.ohtType}
                    onChange={(e) => {
                      const nextType = e.target.value
                      setTanks((p) => ({ ...p, ohtType: nextType }))
                      const nextDefault = /steel/i.test(nextType) ? 'Purever' : 'Sintex'
                      setBrands((b) => ({ ...b, overheadTank: [nextDefault], overheadTankOther: '' }))
                    }}
                    className="rounded border border-border bg-white px-2 py-1 text-xs"
                  >
                    {SPEC_OPTIONS.ohtType.map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-border bg-[#f8fafc] p-3">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748b]">
            {hasExplicitTerrace ? 'Terrace' : 'Terrace (Assumed above highest floor)'}
          </div>
          <div className="flex flex-wrap gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={tanks.includeTerraceParapet !== false}
                onChange={(e) => setTanks((p) => ({ ...p, includeTerraceParapet: e.target.checked }))}
                className="accent-[#f97316]"
              />
              <span className="font-medium text-[#1e293b]">Parapet &amp; Coping Required</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(tanks.includeTerraceWaterproofing)}
                onChange={(e) => setTanks((p) => ({ ...p, includeTerraceWaterproofing: e.target.checked }))}
                className="accent-[#f97316]"
              />
              <span className="font-medium text-[#1e293b]">Terrace Waterproofing Required</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(tanks.includeCoolRoofTile)}
                onChange={(e) => setTanks((p) => ({ ...p, includeCoolRoofTile: e.target.checked }))}
                className="accent-[#f97316]"
              />
              <span className="font-medium text-[#1e293b]">Cool Roof Tile Required</span>
            </label>
          </div>
        </div>
      </div>
    )
  }

  function renderSpecSectionBody() {
    const assignableRooms = allRooms.filter((r) => !r.isTerrace)

    switch (activeSpecId) {
      case 'masonry':
        return (
          <div className="space-y-3">
            <SelectWithOther
              idPrefix={`${uid}-wall-mat`}
              label="Wall Material"
              value={specs.wallMaterial}
              otherValue={specs.wallMaterialOther}
              options={SPEC_OPTIONS.wallMaterial}
              onChange={(v) => setSpecs((p) => ({ ...p, wallMaterial: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, wallMaterialOther: v }))}
            />
            <SelectWithOther
              idPrefix={`${uid}-mortar`}
              label="Mortar / Adhesive Mix"
              value={specs.mortarMix}
              otherValue={specs.mortarMixOther}
              options={SPEC_OPTIONS.mortarMix}
              onChange={(v) => setSpecs((p) => ({ ...p, mortarMix: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, mortarMixOther: v }))}
            />
          </div>
        )
      case 'doors':
        return (
          <div className="space-y-3">
            <SelectWithOther
              idPrefix={`${uid}-dframe`}
              label="Door Frame Material"
              value={specs.doorFrameMaterial}
              otherValue={specs.doorFrameMaterialOther}
              options={SPEC_OPTIONS.doorFrameMaterial}
              onChange={(v) => setSpecs((p) => ({ ...p, doorFrameMaterial: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, doorFrameMaterialOther: v }))}
            />
            <SelectWithOther
              idPrefix={`${uid}-dfsize`}
              label="Frame Section Size"
              value={specs.doorFrameSizeMm}
              otherValue={specs.doorFrameSizeOther}
              options={SPEC_OPTIONS.doorFrameSizeMm}
              onChange={(v) => setSpecs((p) => ({ ...p, doorFrameSizeMm: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, doorFrameSizeOther: v }))}
            />
            <SelectWithOther
              idPrefix={`${uid}-dshutter`}
              label="Flush Door Shutter Thickness"
              value={specs.doorShutterMm}
              otherValue={specs.doorShutterOther}
              options={SPEC_OPTIONS.doorShutterMm}
              onChange={(v) => setSpecs((p) => ({ ...p, doorShutterMm: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, doorShutterOther: v }))}
            />
            <SelectWithOther
              idPrefix={`${uid}-dfin`}
              label="Flush Door Finish"
              value={specs.doorFinish}
              otherValue={specs.doorFinishOther}
              options={SPEC_OPTIONS.doorFinish}
              onChange={(v) => setSpecs((p) => ({ ...p, doorFinish: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, doorFinishOther: v }))}
            />
          </div>
        )
      case 'windows':
        return (
          <div className="space-y-3">
            <SelectWithOther
              idPrefix={`${uid}-wtype`}
              label="Type of Window"
              value={specs.windowType}
              otherValue={specs.windowTypeOther}
              options={SPEC_OPTIONS.windowType}
              onChange={(v) => setSpecs((p) => ({ ...p, windowType: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, windowTypeOther: v }))}
            />
            <SelectWithOther
              idPrefix={`${uid}-gthick`}
              label="Glass Thickness"
              value={specs.glassThicknessMm}
              otherValue={specs.glassThicknessOther}
              options={SPEC_OPTIONS.glassThicknessMm}
              onChange={(v) => setSpecs((p) => ({ ...p, glassThicknessMm: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, glassThicknessOther: v }))}
            />
            <SelectWithOther
              idPrefix={`${uid}-gtype`}
              label="Type of Glass"
              value={specs.glassType}
              otherValue={specs.glassTypeOther}
              options={SPEC_OPTIONS.glassType}
              onChange={(v) => setSpecs((p) => ({ ...p, glassType: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, glassTypeOther: v }))}
            />
          </div>
        )
      case 'flooring':
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[#64748b]">Assign non-terrace rooms to flooring groups.</span>
              <button type="button" onClick={addFlooringGroup} className="posh-btn-ghost text-xs">
                <Plus size={12} /> Add Flooring Group
              </button>
            </div>
            {(specs.flooringGroups || []).map((grp) => (
              <div key={grp.id} className="space-y-2.5 rounded-lg border border-border bg-[#f8fafc] p-3">
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    aria-label="Flooring group name"
                    value={grp.name}
                    onChange={(e) =>
                      setSpecs((p) => ({
                        ...p,
                        flooringGroups: p.flooringGroups.map((g) => (g.id === grp.id ? { ...g, name: e.target.value } : g)),
                      }))
                    }
                    className="rounded border border-border bg-white px-2 py-1 text-xs font-bold text-[#1e293b]"
                  />
                  {(specs.flooringGroups?.length || 0) > 1 && (
                    <button
                      type="button"
                      onClick={() => removeFlooringGroup(grp.id)}
                      className="text-[11px] font-medium text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <SelectWithOther
                  idPrefix={`${uid}-fg-${grp.id}`}
                  label="Material"
                  value={grp.material}
                  otherValue={grp.materialOther}
                  options={SPEC_OPTIONS.flooringMaterial}
                  onChange={(v) =>
                    setSpecs((p) => ({
                      ...p,
                      flooringGroups: p.flooringGroups.map((g) => (g.id === grp.id ? { ...g, material: v } : g)),
                    }))
                  }
                  onOtherChange={(v) =>
                    setSpecs((p) => ({
                      ...p,
                      flooringGroups: p.flooringGroups.map((g) => (g.id === grp.id ? { ...g, materialOther: v } : g)),
                    }))
                  }
                />
                {grp.material === 'Tile' ? (
                  <div>
                    <label htmlFor={`${uid}-ts-${grp.id}`} className="block text-[11px] font-semibold text-[#475569] mb-1">
                      Tile Size
                    </label>
                    <select
                      id={`${uid}-ts-${grp.id}`}
                      value={grp.tileSizeMm}
                      onChange={(e) =>
                        setSpecs((p) => ({
                          ...p,
                          flooringGroups: p.flooringGroups.map((g) => (g.id === grp.id ? { ...g, tileSizeMm: e.target.value } : g)),
                        }))
                      }
                      className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs"
                    >
                      {SPEC_OPTIONS.tileSizeMm.map((opt) => (
                        <option key={opt} value={opt}>
                          {formatTileSize(opt, unitSystem)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : /granite|marble/i.test(grp.material) ? (
                  <div>
                    <label htmlFor={`${uid}-gf-${grp.id}`} className="block text-[11px] font-semibold text-[#475569] mb-1">
                      Surface Finish
                    </label>
                    <select
                      id={`${uid}-gf-${grp.id}`}
                      value={grp.graniteFinish}
                      onChange={(e) =>
                        setSpecs((p) => ({
                          ...p,
                          flooringGroups: p.flooringGroups.map((g) => (g.id === grp.id ? { ...g, graniteFinish: e.target.value } : g)),
                        }))
                      }
                      className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs"
                    >
                      {SPEC_OPTIONS.graniteFinish.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {assignableRooms.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {assignableRooms.map((rm) => {
                      const active = grp.roomIds.includes(rm.uid)
                      return (
                        <button
                          key={rm.uid}
                          type="button"
                          onClick={() => toggleFlooringRoom(grp.id, rm.uid)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                            active
                              ? 'border-[#f97316] bg-[#f97316] text-white'
                              : 'border-border bg-white text-[#475569] hover:border-[#f97316]'
                          }`}
                        >
                          {rm.floorLabel}: {rm.name}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 font-semibold text-[#1e293b] cursor-pointer">
                <input
                  type="checkbox"
                  checked={specs.skirtingSameAsFloor !== false}
                  onChange={(e) => setSpecs((p) => ({ ...p, skirtingSameAsFloor: e.target.checked }))}
                  className="accent-[#f97316]"
                />
                Skirting Same as Primary Flooring
              </label>
              <div className="flex items-center gap-2">
                <label htmlFor={`${uid}-skirt`} className="font-semibold text-[#475569]">
                  Skirting Height ({unitSystem === 'metric' ? 'mm' : 'in'}):
                </label>
              <input
                id={`${uid}-skirt`}
                type="number"
                min={unitSystem === 'metric' ? 50 : 2}
                max={unitSystem === 'metric' ? 300 : 12}
                value={unitSystem === 'metric' ? Math.round(specs.skirtingHeightMm || 100) : Math.round((specs.skirtingHeightMm || 100) / 25.4)}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  setSpecs((p) => ({
                    ...p,
                    skirtingHeightMm: unitSystem === 'metric' ? val : Math.round(val * 25.4),
                  }))
                }}
                className="num w-20 rounded-lg border border-border bg-white px-2 py-1 text-xs"
              />
              </div>
            </div>
          </div>
        )
      case 'wallTiles':
        return (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-3 rounded-lg border border-border p-3">
              <div className="text-xs font-bold text-[#1e293b]">Kitchen Wall Tile</div>
              <SelectWithOther
                idPrefix={`${uid}-kt-size`}
                label="Tile Size"
                value={specs.kitchenTileSizeMm}
                otherValue={specs.kitchenTileSizeOther}
                options={SPEC_OPTIONS.wallTileSizeMm}
                optionFormatter={(opt) => formatTileSize(opt, unitSystem)}
                onChange={(v) => setSpecs((p) => ({ ...p, kitchenTileSizeMm: v }))}
                onOtherChange={(v) => setSpecs((p) => ({ ...p, kitchenTileSizeOther: v }))}
              />
              <SelectWithOther
                idPrefix={`${uid}-kt-ht`}
                label="Wall Tile Height"
                value={specs.kitchenTileHeight}
                otherValue={specs.kitchenTileHeightOther}
                options={SPEC_OPTIONS.wallTileHeightOptions}
                onChange={(v) => setSpecs((p) => ({ ...p, kitchenTileHeight: v }))}
                onOtherChange={(v) => setSpecs((p) => ({ ...p, kitchenTileHeightOther: v }))}
              />
            </div>
            <div className="space-y-3 rounded-lg border border-border p-3">
              <div className="text-xs font-bold text-[#1e293b]">Toilet Wall Tile</div>
              <SelectWithOther
                idPrefix={`${uid}-tt-size`}
                label="Tile Size"
                value={specs.toiletTileSizeMm}
                otherValue={specs.toiletTileSizeOther}
                options={SPEC_OPTIONS.wallTileSizeMm}
                optionFormatter={(opt) => formatTileSize(opt, unitSystem)}
                onChange={(v) => setSpecs((p) => ({ ...p, toiletTileSizeMm: v }))}
                onOtherChange={(v) => setSpecs((p) => ({ ...p, toiletTileSizeOther: v }))}
              />
              <SelectWithOther
                idPrefix={`${uid}-tt-ht`}
                label="Wall Tile Height"
                value={specs.toiletTileHeight}
                otherValue={specs.toiletTileHeightOther}
                options={SPEC_OPTIONS.wallTileHeightOptions}
                onChange={(v) => setSpecs((p) => ({ ...p, toiletTileHeight: v }))}
                onOtherChange={(v) => setSpecs((p) => ({ ...p, toiletTileHeightOther: v }))}
              />
            </div>
          </div>
        )
      case 'kitchenPlatform':
        return (
          <div className="space-y-3">
            <SelectWithOther
              idPrefix={`${uid}-kp-mat`}
              label="Platform Slab Material"
              value={specs.platformMaterial}
              otherValue={specs.platformMaterialOther}
              options={SPEC_OPTIONS.platformMaterial}
              onChange={(v) => setSpecs((p) => ({ ...p, platformMaterial: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, platformMaterialOther: v }))}
            />
            <SelectWithOther
              idPrefix={`${uid}-kp-fin`}
              label="Surface Finish"
              value={specs.platformFinish}
              otherValue={specs.platformFinishOther}
              options={SPEC_OPTIONS.platformFinish}
              onChange={(v) => setSpecs((p) => ({ ...p, platformFinish: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, platformFinishOther: v }))}
            />
          </div>
        )
      case 'painting':
        return (
          <div className="space-y-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1e293b] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(specs.interiorPutty)}
                onChange={(e) => setSpecs((p) => ({ ...p, interiorPutty: e.target.checked }))}
                className="accent-[#f97316]"
              />
              Interior Putty Required (2 Coats)
            </label>
            {assignableRooms.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border p-2.5 space-y-1.5">
                  <div className="text-[11px] font-bold text-[#1e293b]">Emulsion Rooms</div>
                  <div className="flex flex-wrap gap-1.5">
                    {assignableRooms.map((rm) => {
                      const on = (specs.emulsionRoomIds || []).includes(rm.uid)
                      return (
                        <button
                          key={rm.uid}
                          type="button"
                          onClick={() => togglePaintRoom('emulsionRoomIds', rm.uid)}
                          className={`rounded-full border px-2 py-0.5 text-[11px] ${
                            on ? 'border-[#f97316] bg-[#f97316] text-white' : 'border-border bg-white text-[#475569]'
                          }`}
                        >
                          {rm.name}
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="rounded-lg border border-border p-2.5 space-y-1.5">
                  <div className="text-[11px] font-bold text-[#1e293b]">Enamel Rooms</div>
                  <div className="flex flex-wrap gap-1.5">
                    {assignableRooms.map((rm) => {
                      const on = (specs.enamelRoomIds || []).includes(rm.uid)
                      return (
                        <button
                          key={rm.uid}
                          type="button"
                          onClick={() => togglePaintRoom('enamelRoomIds', rm.uid)}
                          className={`rounded-full border px-2 py-0.5 text-[11px] ${
                            on ? 'border-[#1e293b] bg-[#1e293b] text-white' : 'border-border bg-white text-[#475569]'
                          }`}
                        >
                          {rm.name}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
            <div className="space-y-3">
              <SelectWithOther
                idPrefix={`${uid}-ext-fin`}
                label="Exterior Surface Finish"
                value={specs.exteriorFinish}
                otherValue={specs.exteriorFinishOther}
                options={SPEC_OPTIONS.exteriorFinish}
                onChange={(v) => setSpecs((p) => ({ ...p, exteriorFinish: v }))}
                onOtherChange={(v) => setSpecs((p) => ({ ...p, exteriorFinishOther: v }))}
              />
              <SelectWithOther
                idPrefix={`${uid}-ext-paint`}
                label="Exterior Paint"
                value={specs.exteriorPaint}
                otherValue={specs.exteriorPaintOther}
                options={SPEC_OPTIONS.exteriorPaint}
                onChange={(v) => setSpecs((p) => ({ ...p, exteriorPaint: v }))}
                onOtherChange={(v) => setSpecs((p) => ({ ...p, exteriorPaintOther: v }))}
              />
            </div>
          </div>
        )
      case 'staircase': {
        const rHt = Math.max(750, Math.min(1250, Number(specs.railingHeightMm || 950)))
        const rStyle = specs.railingStyle || 'Vertical Balusters'
        const rSpace = Math.max(80, Math.min(300, Number(specs.railingSpacingMm || 120)))
        const rPost = Math.max(25, Math.min(80, Number(specs.railingPostSizeMm || 40)))
        const svgH = 120
        const topY = 20
        const botY = 98
        const postCnt = 4
        const railColor = /stainless/i.test(specs.staircaseRailing) ? '#64748b' : /wood/i.test(specs.staircaseRailing) ? '#92400e' : /glass/i.test(specs.staircaseRailing) ? '#0284c7' : '#334155'
        return (
          <div className="space-y-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1e293b] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(specs.staircaseSameAsFlooring)}
                onChange={(e) => setSpecs((p) => ({ ...p, staircaseSameAsFlooring: e.target.checked }))}
                className="accent-[#f97316]"
              />
              Staircase Finish Same as Primary Flooring
            </label>
            {!specs.staircaseSameAsFlooring && (
              <SelectWithOther
                idPrefix={`${uid}-st-mat`}
                label="Staircase Finish Material"
                value={specs.staircaseMaterial}
                otherValue={specs.staircaseMaterialOther}
                options={SPEC_OPTIONS.staircaseMaterial}
                onChange={(v) => setSpecs((p) => ({ ...p, staircaseMaterial: v }))}
                onOtherChange={(v) => setSpecs((p) => ({ ...p, staircaseMaterialOther: v }))}
              />
            )}
            <SelectWithOther
              idPrefix={`${uid}-st-rail`}
              label="Staircase Railing"
              value={specs.staircaseRailing}
              otherValue={specs.staircaseRailingOther}
              options={SPEC_OPTIONS.staircaseRailing}
              onChange={(v) => setSpecs((p) => ({ ...p, staircaseRailing: v }))}
              onOtherChange={(v) => setSpecs((p) => ({ ...p, staircaseRailingOther: v }))}
            />
            <div className="grid gap-2.5 sm:grid-cols-4 text-xs">
              <div>
                <label htmlFor={`${uid}-rstyle`} className="mb-0.5 block text-[11px] font-semibold text-[#475569]">Railing Style</label>
                <select id={`${uid}-rstyle`} value={rStyle} onChange={(e) => setSpecs((p) => ({ ...p, railingStyle: e.target.value }))} className="w-full rounded border border-border bg-white px-2 py-1 text-xs">
                  {SPEC_OPTIONS.railingStyle.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={`${uid}-rht`} className="mb-0.5 block text-[11px] font-semibold text-[#475569]">Height (mm)</label>
                <input id={`${uid}-rht`} type="number" min={750} max={1250} value={rHt} onChange={(e) => setSpecs((p) => ({ ...p, railingHeightMm: Number(e.target.value) || 950 }))} className="num w-full rounded border border-border bg-white px-2 py-1 text-xs" />
              </div>
              <div>
                <label htmlFor={`${uid}-rpost`} className="mb-0.5 block text-[11px] font-semibold text-[#475569]">Post Size (mm)</label>
                <input id={`${uid}-rpost`} type="number" min={25} max={80} value={rPost} onChange={(e) => setSpecs((p) => ({ ...p, railingPostSizeMm: Number(e.target.value) || 40 }))} className="num w-full rounded border border-border bg-white px-2 py-1 text-xs" />
              </div>
              <div>
                <label htmlFor={`${uid}-rsp`} className="mb-0.5 block text-[11px] font-semibold text-[#475569]">Spacing (mm)</label>
                <input id={`${uid}-rsp`} type="number" min={80} max={300} value={rSpace} onChange={(e) => setSpecs((p) => ({ ...p, railingSpacingMm: Number(e.target.value) || 120 }))} className="num w-full rounded border border-border bg-white px-2 py-1 text-xs" />
              </div>
            </div>
            {/* Live Railing Elevation SVG Diagram */}
            <div className="rounded-lg border border-border bg-[#f8fafc] p-2.5">
              <div className="mb-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
                <span>Live Railing Elevation Preview</span>
                <span className="num">{rStyle} · H={rHt}mm · Post {rPost}mm · @{rSpace}mm</span>
              </div>
              <svg viewBox={`0 0 360 ${svgH}`} className="h-[110px] w-full rounded border border-border bg-white">
                {/* Base slab */}
                <rect x={20} y={botY} width={320} height={14} fill="#cbd5e1" stroke="#64748b" strokeWidth={0.8} />
                {/* Top handrail */}
                <rect x={30} y={topY} width={300} height={6} rx={2} fill={railColor} />
                {/* Main posts */}
                {Array.from({ length: postCnt }).map((_, pi) => {
                  const px = 40 + pi * 92
                  return <rect key={pi} x={px} y={topY + 4} width={Math.max(4, rPost / 8)} height={botY - topY - 4} fill={railColor} />
                })}
                {/* Infill by style */}
                {rStyle === 'Toughened Glass Panels' && (
                  <rect x={44} y={topY + 10} width={272} height={botY - topY - 14} fill="rgba(56,189,248,0.22)" stroke="#0284c7" strokeWidth={0.7} />
                )}
                {rStyle === 'Horizontal Rails' && [0.28, 0.52, 0.76].map((f) => (
                  <line key={f} x1={40} y1={topY + (botY - topY) * f} x2={316} y2={topY + (botY - topY) * f} stroke={railColor} strokeWidth={2} />
                ))}
                {rStyle === 'Vertical Balusters' && (() => {
                  const previewRunMm = Math.max(1200, Math.min(3600, Math.round(rSpace * 20)))
                  const cnt = Math.max(4, Math.min(28, Math.floor(previewRunMm / rSpace)))
                  return Array.from({ length: cnt }).map((_, bi) => {
                    const bx = 46 + (bi * 270) / cnt
                    return <line key={bi} x1={bx} y1={topY + 6} x2={bx} y2={botY} stroke={railColor} strokeWidth={1.2} />
                  })
                })()}
                <text x={180} y={13} textAnchor="middle" fontSize={8} fontWeight={700} fill="#f97316">
                  H = {rHt} mm ({(rHt / 304.8).toFixed(2)} ft)
                </text>
              </svg>
            </div>
          </div>
        )
      }
      default:
        return null
    }
  }

  function renderStep3() {
    return (
      <div className="space-y-3">
        {!allSpecsReviewed && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <AlertTriangle size={14} className="shrink-0" />
              Please review all 8 specification sections before continuing.
            </span>
            <span className="num font-bold">
              {reviewedSpecIds.size} / {SPEC_SECTIONS.length} reviewed
            </span>
          </div>
        )}
        <div className="grid gap-3 md:grid-cols-[210px_1fr]">
          <div className="space-y-1 rounded-lg border border-border bg-[#f8fafc] p-2">
            {SPEC_SECTIONS.map((sec) => {
              const active = sec.id === activeSpecId
              const done = reviewedSpecIds.has(sec.id)
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSpecId(sec.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                    active ? 'bg-[#1e293b] text-white font-semibold' : 'text-[#334155] hover:bg-white'
                  }`}
                >
                  <span className="truncate">{sec.title}</span>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                      done
                        ? active
                          ? 'bg-emerald-500/25 text-emerald-200'
                          : 'bg-emerald-100 text-emerald-700'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {done ? 'Reviewed' : 'Pending'}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="space-y-4 rounded-lg border border-border bg-white p-4">
            <h3 className="text-sm font-bold text-[#1e293b]">
              {SPEC_SECTIONS.find((s) => s.id === activeSpecId)?.title}
            </h3>
            {renderSpecSectionBody()}
            <div className="flex items-center justify-between border-t border-border pt-3">
              <button
                type="button"
                disabled={specIdx <= 0}
                onClick={() => setActiveSpecId(SPEC_SECTIONS[specIdx - 1].id)}
                className="posh-btn-ghost text-xs disabled:opacity-40"
              >
                <ChevronLeft size={13} /> Previous Section
              </button>
              <button
                type="button"
                disabled={specIdx >= SPEC_SECTIONS.length - 1}
                onClick={() => setActiveSpecId(SPEC_SECTIONS[specIdx + 1].id)}
                className="posh-btn-charcoal text-xs disabled:opacity-40"
              >
                Next Section <ChevronRight size={13} />
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  function renderStep4() {
    const categories = getActiveBrandCategories(tanks)
    const groups = [...new Set(categories.map((c) => c.group))]
    const toggleBrandChip = (key, opt, fallbackDefault) => {
      setBrands((p) => {
        const curRaw = p[key]
        const cur = Array.isArray(curRaw) ? curRaw : (curRaw ? [String(curRaw)] : [fallbackDefault])
        const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt]
        return { ...p, [key]: next.length ? next : [opt] }
      })
    }
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748b]">
          <span>Multi-select approved brands for tender specs &amp; BOM, or add comma-separated custom brands.</span>
          <span className="rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1e293b]">
            {categories.length} Brand Categories
          </span>
        </div>
        {groups.map((grp) => (
          <div key={grp} className="space-y-2.5 rounded-lg border border-border bg-[#f8fafc] p-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748b]">{grp}</div>
            <div className="grid gap-3 md:grid-cols-2">
              {categories.filter((c) => c.group === grp).map((cat) => {
                const raw = brands[cat.key]
                const selected = Array.isArray(raw) ? raw : (raw ? [String(raw)] : [cat.default])
                return (
                  <div key={cat.key} className="space-y-1.5 rounded-lg border border-border bg-white p-2.5">
                    <div className="text-[11px] font-bold text-[#1e293b]">{cat.label}</div>
                    <div className="flex flex-wrap gap-1">
                      {cat.options.map((opt) => {
                        const on = selected.includes(opt)
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => toggleBrandChip(cat.key, opt, cat.default)}
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                              on ? 'border-[#f97316] bg-[#f97316] text-white' : 'border-border bg-[#f8fafc] text-[#475569] hover:border-[#f97316]'
                            }`}
                          >
                            {opt}
                          </button>
                        )
                      })}
                    </div>
                    <input
                      type="text"
                      value={brands[`${cat.key}Other`] || ''}
                      onChange={(e) => setBrands((p) => ({ ...p, [`${cat.key}Other`]: e.target.value }))}
                      placeholder="Add custom brand(s), comma-separated"
                      aria-label={`${cat.label} custom brands`}
                      className="w-full rounded border border-border bg-white px-2 py-1 text-[11px] focus:border-[#f97316] focus:outline-none"
                    />
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    )
  }

  function renderStep5() {
    const groups = [...new Set(FINISH_COST_FIELDS.map((f) => f.group))]
    return (
      <div className="space-y-4">
        <p className="text-xs text-[#64748b]">
          Base finish material allowances drive flooring, wall tiling, granite, locks &amp; glazing rates in the BOQ. Items marked <strong>Standby Rate</strong> are saved for future edits without affecting the current total.
        </p>
        {groups.map((group) => (
          <div key={group} className="space-y-2 rounded-lg border border-border bg-[#f8fafc] p-3">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748b]">{group}</div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {FINISH_COST_FIELDS.filter((f) => f.group === group).map((field) => {
                const isActive = activeFinishKeys.has(field.key)
                const factor = unitSystem === 'metric' && !field.isUnitEach ? M2_TO_FT2 : 1
                const unitLabel = unitSystem === 'metric' ? field.unitMetric : field.unitImperial
                const displayVal = costDrafts[field.key] !== undefined
                  ? costDrafts[field.key]
                  : Number((Number(finishCosts[field.key] ?? field.defaultRateSft) * factor).toFixed(2))
                const boqRatePreview = isActive ? getCompositeRatePreview(field.key, finishCosts, specs, unitSystem) : ''
                return (
                  <div key={field.key} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-white px-3 py-2">
                    <div className="min-w-0">
                      <label htmlFor={`${uid}-fc-${field.key}`} className="block truncate text-xs font-semibold text-[#1e293b]">
                        {field.label}
                      </label>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                            isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {isActive ? 'Active in BOQ' : 'Standby Rate'}
                        </span>
                        {boqRatePreview ? (
                          <span className="num text-[10px] font-medium text-[#64748b]">
                            BOQ: {boqRatePreview}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <input
                        id={`${uid}-fc-${field.key}`}
                        type="number"
                        step="any"
                        min="0"
                        value={displayVal}
                        onChange={(e) => {
                          const s = e.target.value
                          setCostDrafts((d) => ({ ...d, [field.key]: s }))
                          if (s === '') return
                          const raw = Number(s)
                          if (!Number.isFinite(raw) || raw < 0) return
                          setFinishCosts((p) => ({
                            ...p,
                            [field.key]: raw / factor,
                          }))
                        }}
                        onBlur={() => {
                          setCostDrafts((d) => {
                            const next = { ...d }
                            delete next[field.key]
                            return next
                          })
                        }}
                        className="num w-20 rounded border border-border bg-white px-2 py-1 text-right text-xs"
                      />
                      <span className="text-[11px] text-[#64748b] whitespace-nowrap">{unitLabel}</span>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    )
  }

  function handleNext() {
    if (singleStepMode || step === 5) {
      onComplete()
      return
    }
    setStep((s) => Math.min(5, s + 1))
  }

  const nextLabel = singleStepMode
    ? 'Save & Update BOQ'
    : step === 1
      ? 'Confirm Schedule & Continue'
      : step === 2
        ? 'Continue to Specifications'
        : step === 3
          ? 'Apply Specifications'
          : step === 4
            ? 'Confirm Brands & Continue'
            : 'Generate Final BOQ'

  const nextDisabled = step === 3 && !allSpecsReviewed

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${uid}-title`}
    >
      <div className="panel flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#f97316]">
              PlanOHub Guided BOQ Configuration
            </div>
            <h2 id={`${uid}-title`} className="text-base font-extrabold text-[#1e293b]">
              Step {step} of 5 · {STEP_META.find((m) => m.num === step)?.label}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close wizard"
            className="rounded-lg border border-border p-1.5 text-[#64748b] hover:text-[#1e293b]"
          >
            <X size={16} />
          </button>
        </div>

        {/* Stepper Pills */}
        <div className="flex flex-wrap gap-1.5 border-b border-border bg-[#f8fafc] px-5 py-2">
          {STEP_META.map((m) => {
            const Icon = m.icon
            const active = m.num === step
            const done = !singleStepMode && m.num < step
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => {
                  if (singleStepMode || m.num <= step || (step === 3 && allSpecsReviewed)) {
                    setStep(m.num)
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'border-[#f97316] bg-[#f97316] text-white'
                    : done
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-border bg-white text-[#64748b]'
                }`}
              >
                {done ? <CheckCircle2 size={12} /> : <Icon size={12} />}
                <span>
                  {m.num}. {m.label}
                </span>
              </button>
            )
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {step === 1 && renderStep1()}
          {step === 2 && renderStep2()}
          {step === 3 && renderStep3()}
          {step === 4 && renderStep4()}
          {step === 5 && renderStep5()}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-[#f8fafc] px-5 py-3">
          <button
            type="button"
            onClick={() => {
              if (singleStepMode || step === 1) onClose()
              else setStep((s) => s - 1)
            }}
            className="posh-btn-ghost text-xs"
          >
            <ChevronLeft size={13} />
            {singleStepMode || step === 1 ? 'Back' : 'Previous'}
          </button>
          <button
            type="button"
            disabled={nextDisabled}
            onClick={handleNext}
            className="rounded-lg bg-[#f97316] px-4 py-1.5 text-xs font-bold text-white transition-colors hover:bg-[#ea580c] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {nextLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
