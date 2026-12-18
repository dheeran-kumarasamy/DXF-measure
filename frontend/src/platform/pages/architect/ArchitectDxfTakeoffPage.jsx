import React, { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowRight, CheckCircle2, FileUp, FolderOpen, Layers, Plus } from 'lucide-react'
import UploadZone from '../../../components/UploadZone.jsx'
import ResultsPanel from '../../../components/ResultsPanel.jsx'
import { DEFAULT_SYSTEM } from '../../../units.js'
import { api } from '../../../apiClient.js'
import { apiUrl } from '../../services/api'

function WorkflowStepPill({ number, label, active, done }) {
  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
        active
          ? 'border-blueprint bg-blueprint text-white'
          : done
            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
            : 'border-border bg-white text-ink/60'
      }`}
    >
      <span className="font-semibold">{done && !active ? '✓' : number}.</span>
      <span>{label}</span>
    </div>
  )
}

export default function ArchitectDxfTakeoffPage({
  result,
  setResult,
  onRequirementsSaved,
}) {
  const { id: routeProjectId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  const initialProjectId = String(routeProjectId || searchParams.get('projectId') || '').trim()
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId)
  const [projects, setProjects] = useState([])
  const [projectsLoading, setProjectsLoading] = useState(true)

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
        const res = await fetch(apiUrl('/api/projects'), {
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
  }, [initialProjectId])

  async function analyze({ file, wallHeight, profile }) {
    setError('')
    setResult(null)
    setGeneratedBoq(null)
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
      setResult(data)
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

  const activeProject = projects.find((p) => p.id === selectedProjectId) || null
  const stepStage = generatedBoq ? 3 : result ? 2 : 1

  return (
    <div className="min-h-screen blueprint-grid">
      <main className="mx-auto max-w-5xl px-6 py-6 space-y-5">
        {/* Guided Architect Flow Header */}
        <section className="rounded-xl border border-border bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-blueprint/25 bg-blueprint/5 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-blueprint">
                <FileUp size={12} /> Architect DXF-to-BOQ Pipeline
              </span>
              <h1 className="mt-2 text-xl font-bold text-ink">
                {activeProject
                  ? `DXF Takeoff & BOQ Generation — ${activeProject.name}`
                  : 'Upload DXF Drawing & Generate BOQ'}
              </h1>
              <p className="mt-1 text-xs text-ink/60">
                Upload a CAD floor plan (.dxf) to extract authoritative measurements, generate a draft BOQ, and send it to Architect Validation before builder bidding.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedProjectId && (
                <Link
                  to={`/architect/project/${selectedProjectId}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-paper px-3 py-1.5 text-xs font-medium text-ink/80 hover:border-blueprint hover:text-blueprint"
                >
                  <FolderOpen size={13} /> Project Overview
                </Link>
              )}
              <Link
                to="/architect/create"
                className="inline-flex items-center gap-1.5 rounded-md border border-blueprint/30 bg-blueprint/5 px-3 py-1.5 text-xs font-medium text-blueprint hover:bg-blueprint hover:text-white"
              >
                <Plus size={13} /> New Project
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <WorkflowStepPill number="1" label="Architect Login" active={false} done={true} />
            <WorkflowStepPill number="2" label="Upload DXF & Takeoff" active={stepStage === 1} done={stepStage > 1} />
            <WorkflowStepPill number="3" label="Generate Draft BOQ" active={stepStage === 2} done={stepStage > 2} />
            <WorkflowStepPill number="4" label="Architect Validates BOQ" active={stepStage === 3} done={false} />
            <WorkflowStepPill number="5" label="Send to Builder" active={false} done={false} />
            <WorkflowStepPill number="6" label="Architect Review" active={false} done={false} />
          </div>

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
              {activeProject?.boq_validation_status === 'pending_validation' && (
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

        {generatedBoq?.boq && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-5 py-4 text-xs text-emerald-900 shadow-sm">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 size={16} className="text-emerald-700 shrink-0" />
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

        <UploadZone onAnalyze={analyze} phase={phase} error={error} />

        {result && (
          <ResultsPanel
            result={result}
            units={units}
            onUnitsChange={setUnits}
            onRequirementsSaved={onRequirementsSaved}
            initialProjectId={selectedProjectId}
            onBoqGenerated={(res) => {
              setGeneratedBoq(res)
              if (res?.boq?.project_id) {
                setSelectedProjectId(res.boq.project_id)
              }
            }}
          />
        )}
      </main>
    </div>
  )
}
