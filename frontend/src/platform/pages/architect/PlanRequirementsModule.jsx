import React, { useEffect, useMemo, useState } from 'react'
import { Download, FileCheck2, Trash2 } from 'lucide-react'
import {
  PLAN_REQUIREMENTS_STORAGE_KEY,
  mapDxfAnalysisToPlanRequirements,
} from '../../bridge/dxfToBoqMapper.js'

const EMPTY_ADDITIONAL_DETAILS = {
  excavationVolume: '',
  backfillingVolume: '',
  antiTermiteTreatment: '',
  solingPcc: '',
  concreteVolume: '',
  reinforcementWeight: '',
  formworkArea: '',
  wallAreaVolume: '',
  doorCountDetails: '',
  windowCountDetails: '',
  lintelsSills: '',
  plasteringArea: '',
  flooringArea: '',
  skirtingLength: '',
  paintingArea: '',
  ceilingArea: '',
  plumbingPoints: '',
  pipeLengths: '',
  electricalPoints: '',
  wiringConduitLength: '',
  switchgear: '',
  waterproofingArea: '',
  railingLength: '',
  sitePreliminaries: '',
}

const DETAIL_SECTIONS = [
  {
    title: '1. Earthwork & Foundation',
    fields: [
      { key: 'excavationVolume', label: 'Excavation volume', placeholder: 'Total cubic area for footings and trenches' },
      { key: 'backfillingVolume', label: 'Backfilling volume', placeholder: 'Soil needed to fill around foundations' },
      { key: 'antiTermiteTreatment', label: 'Anti-termite treatment', placeholder: 'Ground floor / foundation treatment area' },
      { key: 'solingPcc', label: 'Soling / PCC', placeholder: 'Thickness and area of lean concrete base' },
    ],
  },
  {
    title: '2. Concrete & Steel (RCC)',
    fields: [
      { key: 'concreteVolume', label: 'Concrete volume', placeholder: 'Footings, columns, beams, and slabs volume' },
      { key: 'reinforcementWeight', label: 'Reinforcement weight', placeholder: 'Tonnage of steel bars by diameter' },
      { key: 'formworkArea', label: 'Formwork area', placeholder: 'Shuttering / centering area' },
    ],
  },
  {
    title: '3. Masonry & Openings',
    fields: [
      { key: 'wallAreaVolume', label: 'Wall area / volume', placeholder: 'Net brick/block masonry volume or area' },
      { key: 'doorCountDetails', label: 'Door count', placeholder: 'Units by size and frame material' },
      { key: 'windowCountDetails', label: 'Window count', placeholder: 'Units and glazed area' },
      { key: 'lintelsSills', label: 'Lintels & sills', placeholder: 'Linear length above and below openings' },
    ],
  },
  {
    title: '4. Finishes',
    fields: [
      { key: 'plasteringArea', label: 'Plastering area', placeholder: 'Internal and external wall plaster area' },
      { key: 'flooringArea', label: 'Flooring area', placeholder: 'Total area by finish type' },
      { key: 'skirtingLength', label: 'Skirting length', placeholder: 'Perimeter skirting length' },
      { key: 'paintingArea', label: 'Painting area', placeholder: 'Primer, putty, and coat surface area' },
      { key: 'ceilingArea', label: 'Ceiling area', placeholder: 'Ceiling plaster / false ceiling area' },
    ],
  },
  {
    title: '5. MEP (Mechanical, Electrical, Plumbing)',
    fields: [
      { key: 'plumbingPoints', label: 'Plumbing points', placeholder: 'Taps, showers, WCs, and floor drains' },
      { key: 'pipeLengths', label: 'Pipe lengths', placeholder: 'Supply and drainage pipe runs' },
      { key: 'electricalPoints', label: 'Electrical points', placeholder: 'Light, fan, and power points' },
      { key: 'wiringConduitLength', label: 'Wiring / conduit length', placeholder: 'Wires and PVC conduit length' },
      { key: 'switchgear', label: 'Switchgear', placeholder: 'DBs and circuit breakers' },
    ],
  },
  {
    title: '6. External & Miscellaneous',
    fields: [
      { key: 'waterproofingArea', label: 'Waterproofing area', placeholder: 'Toilets, balconies, and terrace' },
      { key: 'railingLength', label: 'Railing length', placeholder: 'Stairs and balcony railing runs' },
      { key: 'sitePreliminaries', label: 'Site preliminaries', placeholder: 'Site office, water, and electricity' },
    ],
  },
]

function normalizeAdditionalDetails(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...EMPTY_ADDITIONAL_DETAILS }
  }
  const next = { ...EMPTY_ADDITIONAL_DETAILS }
  for (const key of Object.keys(EMPTY_ADDITIONAL_DETAILS)) {
    next[key] = String(value[key] || '')
  }
  return next
}

function loadRecords() {
  try {
    const raw = localStorage.getItem(PLAN_REQUIREMENTS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((record) => ({
      id: String(record?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`),
      projectName: String(record?.projectName || ''),
      windowsCount: Number(record?.windowsCount || 0),
      doorsCount: Number(record?.doorsCount || 0),
      floorCount: Number(record?.floorCount || 1),
      additionalDetails: normalizeAdditionalDetails(record?.additionalDetails),
      planFileName: String(record?.planFileName || ''),
      createdAt: String(record?.createdAt || new Date().toISOString()),
    }))
  } catch {
    return []
  }
}

function summarizeDetails(details) {
  const filled = DETAIL_SECTIONS.flatMap((section) =>
    section.fields
      .filter((f) => String(details[f.key] || '').trim())
      .map((f) => `${f.label}: ${String(details[f.key]).trim().split('\n')[0]}`),
  )
  if (!filled.length) return '–'
  return `${filled.slice(0, 2).join(' · ')}${filled.length > 2 ? ` (+${filled.length - 2} more)` : ''}`
}

export default function PlanRequirementsModule({ latestAnalysis = null, refreshKey = 0 }) {
  const [projectName, setProjectName] = useState('')
  const [windowsCount, setWindowsCount] = useState(0)
  const [doorsCount, setDoorsCount] = useState(0)
  const [floorCount, setFloorCount] = useState(1)
  const [planFileName, setPlanFileName] = useState('')
  const [additionalDetails, setAdditionalDetails] = useState({ ...EMPTY_ADDITIONAL_DETAILS })
  const [records, setRecords] = useState(() => loadRecords())
  const [selectedRecord, setSelectedRecord] = useState(null)

  useEffect(() => {
    setRecords(loadRecords())
  }, [refreshKey])

  useEffect(() => {
    if (!selectedRecord) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') setSelectedRecord(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedRecord])

  const canSave = useMemo(() => {
    return projectName.trim().length > 0 && planFileName.trim().length > 0
  }, [projectName, planFileName])

  function handleImportLatestDxf() {
    if (!latestAnalysis) return
    const prefilled = mapDxfAnalysisToPlanRequirements(latestAnalysis, projectName)
    setProjectName(prefilled.projectName)
    setWindowsCount(prefilled.windowsCount)
    setDoorsCount(prefilled.doorsCount)
    setFloorCount(prefilled.floorCount)
    setPlanFileName(prefilled.planFileName)
    setAdditionalDetails(prefilled.additionalDetails)
  }

  function handleSave() {
    if (!canSave) return
    const next = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      projectName: projectName.trim(),
      windowsCount: Number.isFinite(windowsCount) ? windowsCount : 0,
      doorsCount: Number.isFinite(doorsCount) ? doorsCount : 0,
      floorCount: Number.isFinite(floorCount) ? floorCount : 1,
      additionalDetails: { ...additionalDetails },
      planFileName: planFileName.trim(),
      createdAt: new Date().toISOString(),
    }
    const updated = [next, ...records]
    setRecords(updated)
    localStorage.setItem(PLAN_REQUIREMENTS_STORAGE_KEY, JSON.stringify(updated))

    setProjectName('')
    setWindowsCount(0)
    setDoorsCount(0)
    setFloorCount(1)
    setPlanFileName('')
    setAdditionalDetails({ ...EMPTY_ADDITIONAL_DETAILS })
  }

  function handleClearHistory() {
    setRecords([])
    localStorage.removeItem(PLAN_REQUIREMENTS_STORAGE_KEY)
    setSelectedRecord(null)
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">2D Plan &amp; Project Requirements</h2>
            <p className="text-xs text-ink/60">
              Capture architectural takeoff details manually or populate directly from DXF-Measure results.
            </p>
          </div>
          {latestAnalysis && (
            <button
              type="button"
              onClick={handleImportLatestDxf}
              className="inline-flex items-center gap-2 rounded-md bg-blueprint px-3 py-2 text-xs font-medium text-white shadow-sm hover:bg-blueprint/90"
            >
              <Download size={14} /> Populate from Latest DXF Analysis
            </button>
          )}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-xs font-medium text-ink/70 lg:col-span-2">
            Project Name
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="e.g. Villa Ground Floor"
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm text-ink focus:border-blueprint focus:outline-none"
            />
          </label>
          <label className="text-xs font-medium text-ink/70">
            Windows (nos)
            <input
              type="number"
              min={0}
              value={windowsCount}
              onChange={(e) => setWindowsCount(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm text-ink focus:border-blueprint focus:outline-none"
            />
          </label>
          <label className="text-xs font-medium text-ink/70">
            Doors (nos)
            <input
              type="number"
              min={0}
              value={doorsCount}
              onChange={(e) => setDoorsCount(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm text-ink focus:border-blueprint focus:outline-none"
            />
          </label>
          <label className="text-xs font-medium text-ink/70">
            Floors
            <input
              type="number"
              min={1}
              value={floorCount}
              onChange={(e) => setFloorCount(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-border px-3 py-2 text-sm text-ink focus:border-blueprint focus:outline-none"
            />
          </label>
        </div>

        <div className="mt-3">
          <label className="text-xs font-medium text-ink/70">
            2D Plan File (PDF, DWG, DXF, Image)
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept=".pdf,.dwg,.dxf,image/*"
                onChange={(e) => setPlanFileName(e.target.files?.[0]?.name || '')}
                className="text-xs text-ink/70"
              />
              {planFileName && (
                <span className="inline-flex items-center gap-1 rounded-full bg-blueprint/10 px-2.5 py-0.5 text-xs font-medium text-blueprint">
                  <FileCheck2 size={12} /> {planFileName}
                </span>
              )}
            </div>
          </label>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {DETAIL_SECTIONS.map((section) => (
            <div key={section.title} className="rounded-lg border border-border bg-paper/40 p-4">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-blueprint">
                {section.title}
              </h3>
              <div className="space-y-3">
                {section.fields.map((field) => (
                  <label key={field.key} className="block text-xs font-medium text-ink/75">
                    {field.label}
                    <textarea
                      rows={2}
                      value={additionalDetails[field.key]}
                      onChange={(e) =>
                        setAdditionalDetails((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }))
                      }
                      placeholder={field.placeholder}
                      className="mt-1 w-full rounded-md border border-border bg-white px-2.5 py-1.5 text-xs text-ink focus:border-blueprint focus:outline-none"
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!canSave}
            onClick={handleSave}
            className="rounded-md bg-blueprint px-4 py-2 text-xs font-semibold text-white transition-opacity hover:bg-blueprint/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Save Requirements
          </button>
          <button
            type="button"
            onClick={handleClearHistory}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-2 text-xs font-medium text-ink/70 hover:border-red-300 hover:text-red-700"
          >
            <Trash2 size={13} /> Clear Saved Records
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
        <div className="border-b border-border px-5 py-3">
          <h3 className="text-sm font-semibold text-ink">Saved Requirement Records ({records.length})</h3>
        </div>
        {records.length === 0 ? (
          <div className="px-5 py-6 text-xs text-ink/50">
            No saved records yet. Analyze a DXF drawing or fill out the form above to save a record.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-paper/60 uppercase tracking-wide text-ink/50">
                  <th className="px-4 py-2.5">Project</th>
                  <th className="px-4 py-2.5 text-right">Windows</th>
                  <th className="px-4 py-2.5 text-right">Doors</th>
                  <th className="px-4 py-2.5 text-right">Floors</th>
                  <th className="px-4 py-2.5">2D Plan</th>
                  <th className="px-4 py-2.5">Summary</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec) => (
                  <tr key={rec.id} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-2.5 font-medium text-ink">{rec.projectName}</td>
                    <td className="num px-4 py-2.5 text-right">{rec.windowsCount}</td>
                    <td className="num px-4 py-2.5 text-right">{rec.doorsCount}</td>
                    <td className="num px-4 py-2.5 text-right">{rec.floorCount}</td>
                    <td className="px-4 py-2.5 text-ink/70">{rec.planFileName}</td>
                    <td className="px-4 py-2.5 text-ink/60">{summarizeDetails(rec.additionalDetails)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedRecord(rec)}
                        className="rounded border border-border px-2.5 py-1 font-medium text-blueprint hover:border-blueprint"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          onClick={() => setSelectedRecord(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-border bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-border pb-3">
              <div>
                <h3 className="text-base font-semibold text-ink">{selectedRecord.projectName}</h3>
                <p className="text-xs text-ink/60">
                  Plan: {selectedRecord.planFileName} · Windows: {selectedRecord.windowsCount} · Doors:{' '}
                  {selectedRecord.doorsCount} · Floors: {selectedRecord.floorCount}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="rounded-md border border-border px-3 py-1 text-xs font-medium text-ink/70 hover:border-blueprint"
              >
                Close
              </button>
            </div>
            <div className="mt-4 space-y-4">
              {DETAIL_SECTIONS.map((sec) => (
                <div key={sec.title} className="rounded-lg border border-border p-3">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-blueprint">
                    {sec.title}
                  </h4>
                  <div className="space-y-1.5 text-xs">
                    {sec.fields.map((f) => (
                      <div key={f.key} className="grid grid-cols-[180px_1fr] gap-2">
                        <span className="font-medium text-ink/70">{f.label}</span>
                        <span className="whitespace-pre-wrap text-ink">
                          {selectedRecord.additionalDetails?.[f.key] || '–'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
