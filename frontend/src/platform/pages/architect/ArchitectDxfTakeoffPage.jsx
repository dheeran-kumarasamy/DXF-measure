import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileUp,
  FolderOpen,
  Layers,
  Plus,
  Replace,
  Trash2,
} from 'lucide-react'
import UploadZone from '../../../components/UploadZone.jsx'
import ResultsPanel from '../../../components/ResultsPanel.jsx'
import PushToBoqPanel from '../../bridge/PushToBoqPanel.jsx'
import {
  getProjectFloorList,
  loadStoredFloorTakeoffs,
  mergeFloorAnalyses,
  saveStoredFloorTakeoffs,
} from '../../bridge/floorTakeoff.js'
import { DEFAULT_SYSTEM } from '../../../units.js'
import { api } from '../../../apiClient.js'
import { apiUrl } from '../../services/api'

function WorkflowStepPill({ number, label, active, done }) {
  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
        active
          ? 'border-[#f97316] bg-[#f97316] text-white'
          : done
            ? 'border-[#A8AE8A] bg-[#A8AE8A]/15 text-[#1e293b]'
            : 'border-[#1e293b]/10 bg-[#f8fafc] text-[#64748b]'
      }`}
    >
      <span className="font-bold">{done && !active ? '✓' : number}.</span>
      <span>{label}</span>
    </div>
  )
}

export default function ArchitectDxfTakeoffPage({
  result,
  setResult,
  onRequirementsSaved,
  allowBoqGeneration = true,
}) {
  const { id: routeProjectId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  const initialProjectId = String(routeProjectId || searchParams.get('projectId') || '').trim()
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId)
  const [projects, setProjects] = useState([])
  const [projectDetail, setProjectDetail] = useState(null)
  const [projectsLoading, setProjectsLoading] = useState(true)

  const [floorTakeoffs, setFloorTakeoffs] = useState({})
  const [activeFloorKey, setActiveFloorKey] = useState('')
  const [pendingUpload, setPendingUpload] = useState(null) // { file, wallHeight, profile, floorKey, floorLabel, existingFiles }
  const [uploadResetCounter, setUploadResetCounter] = useState(0)

  const [error, setError] = useState('')
  const [phase, setPhase] = useState('')
  const [units, setUnits] = useState(DEFAULT_SYSTEM)
  const [generatedBoq, setGeneratedBoq] = useState(null)

  useEffect(() => {
    if (initialProjectId) {
      setSelectedProjectId(initialProjectId)
    }
  }, [initialProjectId])

  useEffect(() => {
    let cancelled = false
    async function loadProjects() {
      setProjectsLoading(true)
      try {
        const token = localStorage.getItem('token') || ''
        const projectsEndpoint = allowBoqGeneration ? '/api/projects' : '/api/builder/available-projects'
        const res = await fetch(apiUrl(projectsEndpoint), {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!res.ok) return
        const rows = await res.json()
        if (cancelled) return
        const list = Array.isArray(rows) ? rows : rows?.projects || []
        setProjects(list)
        if (!initialProjectId && list.length > 0) {
          setSelectedProjectId((prev) => prev || list[0].id)
        }
      } catch {
        // Handled cleanly inside PushToBoqPanel as well
      } finally {
        if (!cancelled) setProjectsLoading(false)
      }
    }
    void loadProjects()
    return () => {
      cancelled = true
    }
  }, [initialProjectId, allowBoqGeneration])

  // Ensure exact floor metadata (floors_above_ground / floors_below_ground) for the active project
  useEffect(() => {
    if (!selectedProjectId || !allowBoqGeneration) {
      setProjectDetail(null)
      return undefined
    }
    let cancelled = false
    async function fetchDetail() {
      try {
        const token = localStorage.getItem('token') || ''
        const res = await fetch(apiUrl(`/api/projects/${selectedProjectId}`), {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!res.ok || cancelled) return
        const data = await res.json()
        if (!cancelled) setProjectDetail(data)
      } catch {
        // Fall back to project entry from /api/projects
      }
    }
    void fetchDetail()
    return () => {
      cancelled = true
    }
  }, [selectedProjectId])

  // Load saved per-floor takeoffs when switching projects
  useEffect(() => {
    const stored = selectedProjectId ? loadStoredFloorTakeoffs(selectedProjectId) : {}
    setFloorTakeoffs(stored)
    setPendingUpload(null)
    setError('')
    setGeneratedBoq(null)
  }, [selectedProjectId])

  const activeProject = useMemo(() => {
    const listMatch = projects.find((p) => p.id === selectedProjectId) || null
    if (projectDetail && projectDetail.id === selectedProjectId) {
      return { ...(listMatch || {}), ...projectDetail }
    }
    return listMatch
  }, [projects, projectDetail, selectedProjectId])

  const floorList = useMemo(() => getProjectFloorList(activeProject), [activeProject])

  // Keep activeFloorKey valid whenever project / floor list changes
  useEffect(() => {
    if (!floorList.length) return
    setActiveFloorKey((prev) => (floorList.some((f) => f.key === prev) ? prev : floorList[0].key))
  }, [floorList])

  const activeFloor = useMemo(
    () => floorList.find((f) => f.key === activeFloorKey) || floorList[0] || null,
    [floorList, activeFloorKey],
  )

  const activeFloorEntry = activeFloor ? floorTakeoffs[activeFloor.key] || null : null
  const activeResult = activeFloorEntry?.combined || null
  const uploadedFloorsCount = floorList.filter((f) => Boolean(floorTakeoffs[f.key]?.combined)).length

  // Sync parent state so any sibling views stay aligned
  useEffect(() => {
    if (setResult) setResult(activeResult)
  }, [activeResult, setResult])

  async function runAnalyzeForFloor({ file, wallHeight, profile, floorKey, mode }) {
    setError('')
    setGeneratedBoq(null)
    setPendingUpload(null)
    setPhase('grouping')

    const form = new FormData()
    form.append('file', file)
    form.append('wall_height_mm', wallHeight)
    form.append('profile_name', profile)

    const phaseTimer = setTimeout(() => setPhase('classifying'), 1200)

    try {
      const { data } = await api.post('/analyze', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setFloorTakeoffs((prev) => {
        const nextEntry = mergeFloorAnalyses(prev[floorKey], data, mode)
        const next = { ...prev, [floorKey]: nextEntry }
        saveStoredFloorTakeoffs(selectedProjectId, next)
        return next
      })
      setActiveFloorKey(floorKey)
      setUploadResetCounter((c) => c + 1)
      setPhase('done')
    } catch (err) {
      const msg =
        err?.response?.data?.detail ||
        err?.response?.data?.error?.message ||
        err?.message ||
        'Analysis failed. Check that the DXF backend is running.'
      setError(typeof msg === 'string' ? msg : JSON.stringify(msg))
      setPhase('')
    } finally {
      clearTimeout(phaseTimer)
    }
  }

  function handleAnalyzeRequest({ file, wallHeight, profile }) {
    if (!activeFloor) return
    const existing = floorTakeoffs[activeFloor.key]
    if (existing?.files?.length) {
      // Floor already has a DXF plan — ask whether to Add to or Replace the existing plan
      setPendingUpload({
        file,
        wallHeight,
        profile,
        floorKey: activeFloor.key,
        floorLabel: activeFloor.label,
        existingFiles: existing.files,
      })
      return
    }
    void runAnalyzeForFloor({
      file,
      wallHeight,
      profile,
      floorKey: activeFloor.key,
      mode: 'replace',
    })
  }

  function handleClearFloor(floorKey) {
    setFloorTakeoffs((prev) => {
      const next = { ...prev }
      delete next[floorKey]
      saveStoredFloorTakeoffs(selectedProjectId, next)
      return next
    })
    setGeneratedBoq(null)
    setUploadResetCounter((c) => c + 1)
  }

  const anyFloorUploaded = uploadedFloorsCount > 0
  const fallbackCombinedResult = useMemo(() => {
    if (activeResult) return activeResult
    const firstUploaded = floorList.find((f) => Boolean(floorTakeoffs[f.key]?.combined))
    return firstUploaded ? floorTakeoffs[firstUploaded.key].combined : null
  }, [activeResult, floorList, floorTakeoffs])

  const stepStage = generatedBoq ? 3 : anyFloorUploaded ? 2 : 1

  return (
    <div className="space-y-4">
      {/* Guided Architect Flow Header */}
      <section className="panel space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
              <FileUp size={12} className="text-[#f97316]" />{' '}
              {allowBoqGeneration ? 'Architect DXF-to-BOQ Pipeline' : 'Builder DXF Takeoff'}
            </span>
            <h1 className="mt-2 text-2xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
              {allowBoqGeneration
                ? activeProject
                  ? `DXF Takeoff & BOQ Generation — ${activeProject.name}`
                  : 'Upload DXF Drawing & Generate BOQ'
                : activeProject
                  ? `DXF Takeoff — ${activeProject.name}`
                  : 'Upload DXF Drawing for Takeoff'}
            </h1>
            <p className="mt-1 text-sm font-medium text-[#64748b]">
              {allowBoqGeneration
                ? 'Upload a CAD floor plan (.dxf) for each floor of the project to extract authoritative measurements, add or replace floor drawings, and generate a combined BOQ for validation.'
                : 'Upload a CAD floor plan (.dxf) for each floor to extract authoritative geometry measurements, inspect plan views, and export measurement takeoffs.'}
            </p>
          </div>

          {allowBoqGeneration ? (
            <div className="flex flex-wrap items-center gap-2">
              {selectedProjectId && (
                <Link
                  to={`/architect/project/${selectedProjectId}`}
                  className="posh-btn-ghost !min-h-[36px] !px-3 text-xs"
                  style={{ textDecoration: 'none' }}
                >
                  <FolderOpen size={13} /> Project Overview
                </Link>
              )}
              <Link
                to="/architect/create"
                className="posh-btn-olive !min-h-[36px] !px-3 text-xs"
                style={{ textDecoration: 'none' }}
              >
                <Plus size={13} /> New Project
              </Link>
            </div>
          ) : null}
        </div>

        {allowBoqGeneration ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <WorkflowStepPill number="1" label="Architect Login" active={false} done={true} />
            <WorkflowStepPill number="2" label="Upload Floor DXFs" active={stepStage === 1} done={stepStage > 1} />
            <WorkflowStepPill number="3" label="Generate Draft BOQ" active={stepStage === 2} done={stepStage > 2} />
            <WorkflowStepPill number="4" label="Architect Validates BOQ" active={stepStage === 3} done={false} />
            <WorkflowStepPill number="5" label="Send to Builder" active={false} done={false} />
            <WorkflowStepPill number="6" label="Architect Review" active={false} done={false} />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <WorkflowStepPill number="1" label="Upload Floor DXFs" active={!anyFloorUploaded} done={anyFloorUploaded} />
            <WorkflowStepPill number="2" label="Review & Export Takeoff" active={anyFloorUploaded} done={false} />
          </div>
        )}

        {!routeProjectId && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 text-xs">
            <label className="font-medium text-ink/75">
              Active Project:
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                disabled={projectsLoading}
                className="ml-2 rounded-md border border-border bg-white px-2.5 py-1.5 text-xs text-ink"
              >
                {projects.length === 0 ? (
                  <option value="">
                    {projectsLoading ? 'Loading projects…' : 'No projects yet — create one below or in Projects'}
                  </option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}{p.block_name ? ` (${p.block_name})` : ''}
                    </option>
                  ))
                )}
              </select>
            </label>
            {allowBoqGeneration && activeProject?.boq_validation_status === 'pending_validation' && (
              <button
                type="button"
                onClick={() => navigate(`/architect/project/${activeProject.id}/validate-boq`)}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
              >
                <Layers size={12} /> Existing BOQ v{activeProject.latest_boq_version || 1} awaits validation →
              </button>
            )}
          </div>
        )}
      </section>

      {/* Floor-by-Floor Upload Selector */}
      <section className="panel space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Building2 size={16} className="text-[#f97316]" />
            <h2 className="text-sm font-bold text-[#1e293b]">
              Floor-wise DXF Upload
            </h2>
            <span className="rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[11px] font-semibold text-[#475569]">
              {uploadedFloorsCount} / {floorList.length} floor{floorList.length === 1 ? '' : 's'} uploaded
            </span>
          </div>
          <span className="text-xs text-[#64748b]">
            {Number(activeProject?.floors_below_ground || 0) > 0
              ? `${activeProject.floors_below_ground} below ground · `
              : ''}
            {Math.max(1, Number(activeProject?.floors_above_ground || 1))} above ground
          </span>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {floorList.map((floor) => {
            const entry = floorTakeoffs[floor.key]
            const isSelected = activeFloor?.key === floor.key
            const fileCount = entry?.files?.length || 0
            const netM3 = Number(entry?.combined?.volume?.net_m3 ?? entry?.combined?.geometry?.volume?.net_m3 ?? 0)
            const netFt3 = Number(entry?.combined?.volume?.net_ft3 ?? entry?.combined?.geometry?.volume?.net_ft3 ?? 0)

            return (
              <div
                key={floor.key}
                className={`relative rounded-xl border p-3 transition-colors ${
                  isSelected
                    ? 'border-[#f97316] bg-orange-50/40 ring-1 ring-[#f97316]'
                    : fileCount > 0
                      ? 'border-emerald-200 bg-emerald-50/30 hover:border-emerald-400'
                      : 'border-border bg-white hover:border-[#1e293b]/30'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveFloorKey(floor.key)
                    setPendingUpload(null)
                    setError('')
                  }}
                  className="w-full text-left"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-bold text-[#1e293b]">{floor.label}</span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                        fileCount > 1
                          ? 'bg-amber-100 text-amber-800'
                          : fileCount === 1
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {fileCount > 1 ? `${fileCount} DXFs` : fileCount === 1 ? 'Uploaded' : 'Pending'}
                    </span>
                  </div>
                  {fileCount > 0 ? (
                    <div className="mt-1.5 space-y-0.5">
                      <p className="truncate text-[11px] font-medium text-[#334155]" title={entry.files.join(' + ')}>
                        {entry.files.join(' + ')}
                      </p>
                      <p className="num text-[11px] text-[#64748b]">
                        Net wall: {netM3.toFixed(2)} m³ ({netFt3.toFixed(1)} ft³)
                      </p>
                    </div>
                  ) : (
                    <p className="mt-1.5 text-[11px] text-[#94a3b8]">
                      Click to upload DXF for {floor.label}
                    </p>
                  )}
                </button>
                {fileCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleClearFloor(floor.key)}
                    title={`Remove uploaded DXF(s) for ${floor.label}`}
                    className="mt-2 inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-0.5 text-[10px] font-medium text-red-600 hover:bg-red-50"
                  >
                    <Trash2 size={11} /> Clear floor
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {/* Add vs Replace Prompt Modal / Card */}
      {pendingUpload && (
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="dxf-upload-mode-title"
          className="rounded-xl border-2 border-amber-400 bg-amber-50 p-5 shadow-md"
        >
          <div className="flex items-start gap-3">
            <AlertCircle size={20} className="mt-0.5 shrink-0 text-amber-700" />
            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h2 id="dxf-upload-mode-title" className="text-sm font-bold text-[#1e293b]">
                  {pendingUpload.floorLabel} already has a DXF plan uploaded
                </h2>
                <p className="mt-1 text-xs text-[#475569]">
                  Existing: <strong>{pendingUpload.existingFiles.join(' + ')}</strong>
                  <br />
                  New file: <strong>{pendingUpload.file.name}</strong>
                  <br />
                  Do you want to <strong>add</strong> this drawing to the existing plan or <strong>replace</strong> the existing plan? BOQ quantities will update accordingly.
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    void runAnalyzeForFloor({
                      file: pendingUpload.file,
                      wallHeight: pendingUpload.wallHeight,
                      profile: pendingUpload.profile,
                      floorKey: pendingUpload.floorKey,
                      mode: 'add',
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Plus size={14} /> Add to Existing Plan
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void runAnalyzeForFloor({
                      file: pendingUpload.file,
                      wallHeight: pendingUpload.wallHeight,
                      profile: pendingUpload.profile,
                      floorKey: pendingUpload.floorKey,
                      mode: 'replace',
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#f97316] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#ea580c]"
                >
                  <Replace size={14} /> Replace Existing Plan
                </button>
                <button
                  type="button"
                  onClick={() => setPendingUpload(null)}
                  className="rounded-md border border-border bg-white px-3.5 py-2 text-xs font-medium text-ink/75 hover:text-ink"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {allowBoqGeneration && generatedBoq?.boq && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-5 py-4 text-xs text-emerald-900 shadow-sm">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 size={16} className="shrink-0 text-emerald-700" />
            <span>
              BOQ v{generatedBoq.boq.version_number} generated from DXF takeoff and saved as{' '}
              <strong>Pending Architect Validation</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              navigate(
                `/architect/project/${generatedBoq.boq.project_id}/validate-boq?version=${generatedBoq.boq.version_number}`,
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Proceed to Validate BOQ <ArrowRight size={14} />
          </button>
        </section>
      )}

      <UploadZone
        onAnalyze={handleAnalyzeRequest}
        phase={phase}
        error={error}
        selectedFloorLabel={activeFloor?.label || ''}
        hasExistingFloorPlan={Boolean(activeFloorEntry?.files?.length)}
        existingFileNames={activeFloorEntry?.files || []}
        resetKey={`${activeFloor?.key || ''}:${uploadResetCounter}`}
      />

      {activeResult ? (
        <ResultsPanel
          result={activeResult}
          units={units}
          onUnitsChange={setUnits}
          onRequirementsSaved={onRequirementsSaved}
          initialProjectId={selectedProjectId}
          activeFloorLabel={activeFloor?.label || ''}
          floorList={floorList}
          floorTakeoffs={floorTakeoffs}
          allowBoqGeneration={allowBoqGeneration}
          onBoqGenerated={(res) => {
            setGeneratedBoq(res)
            if (res?.boq?.project_id) {
              setSelectedProjectId(res.boq.project_id)
            }
          }}
        />
      ) : allowBoqGeneration && anyFloorUploaded && fallbackCombinedResult ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-white px-5 py-4 text-xs text-[#64748b] shadow-sm">
            No DXF uploaded yet for <strong>{activeFloor?.label}</strong>. Upload a drawing above for this floor, or generate a combined BOQ below from the {uploadedFloorsCount} uploaded floor{uploadedFloorsCount === 1 ? '' : 's'}.
          </div>
          <PushToBoqPanel
            result={fallbackCombinedResult}
            onRequirementsSaved={onRequirementsSaved}
            initialProjectId={selectedProjectId}
            activeFloorLabel={activeFloor?.label || ''}
            floorList={floorList}
            floorTakeoffs={floorTakeoffs}
            onBoqGenerated={(res) => {
              setGeneratedBoq(res)
              if (res?.boq?.project_id) {
                setSelectedProjectId(res.boq.project_id)
              }
            }}
          />
        </div>
      ) : null}
    </div>
  )
}
