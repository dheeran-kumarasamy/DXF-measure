import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckCircle2, ClipboardCheck, Layers, LogIn, Plus, Send, AlertCircle } from 'lucide-react'
import { useAuth } from '../auth/AuthContext.jsx'
import { loadGsiScript } from '../auth/gsiClient.js'
import { platformFetchJson } from '../services/platformApi.js'
import {
  mapDxfAnalysisToBoq,
  mapDxfAnalysisToPlanRequirements,
  savePlanRequirementsRecord,
} from './dxfToBoqMapper.js'
import { buildAbstractEstimateBoqItems } from './abstractEstimateTemplate.js'
import { buildMultiFloorBoq } from './floorTakeoff.js'

const STAGE_OPTIONS = [
  'Ground Floor',
  'First Floor',
  'Second Floor',
  'Third Floor',
  'Basement',
  'Terrace',
]

export default function PushToBoqPanel({
  result,
  onRequirementsSaved,
  initialProjectId = '',
  onBoqGenerated,
  activeFloorLabel = '',
  floorList = [],
  floorTakeoffs = null,
}) {
  const {
    platformUser,
    platformToken,
    googleClientId,
    loginPlatformWithPassword,
    loginPlatformWithGoogle,
    logoutPlatform,
  } = useAuth()

  const [targetSystem, setTargetSystem] = useState('abstract_estimate')
  const [stageName, setStageName] = useState('Ground Floor')
  const [includeColumns, setIncludeColumns] = useState(true)
  const [includeOpenings, setIncludeOpenings] = useState(true)
  const [projectNameInput, setProjectNameInput] = useState('')
  const [reqSavedMsg, setReqSavedMsg] = useState('')

  // Platform login & project push state
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const gsiBtnRef = useRef(null)

  const [projects, setProjects] = useState([])
  const [projectsLoading, setProjectsLoading] = useState(false)
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [showNewProject, setShowNewProject] = useState(false)
  const [newProjName, setNewProjName] = useState('')
  const [newBlockName, setNewBlockName] = useState('Main')
  const [newSiteAddress, setNewSiteAddress] = useState('Chennai, Tamil Nadu')
  const [newBuildingType, setNewBuildingType] = useState('Residential')

  const [materialSpecification, setMaterialSpecification] = useState('')
  const [brandGuidance, setBrandGuidance] = useState('')
  const [pushBusy, setPushBusy] = useState(false)
  const [pushError, setPushError] = useState('')
  const [pushResult, setPushResult] = useState(null)

  const hasMultiFloorContext = Boolean(
    floorTakeoffs &&
      Array.isArray(floorList) &&
      floorList.length > 0 &&
      floorList.some((f) => Boolean(floorTakeoffs[f.key]?.combined)),
  )

  useEffect(() => {
    if (activeFloorLabel && STAGE_OPTIONS.includes(activeFloorLabel)) {
      setStageName(activeFloorLabel)
    } else if (activeFloorLabel) {
      setStageName(activeFloorLabel)
    }
  }, [activeFloorLabel])

  const mapped = useMemo(() => {
    if (hasMultiFloorContext) {
      return buildMultiFloorBoq(floorTakeoffs, floorList, {
        targetSystem,
        includeColumns,
        includeOpenings,
      })
    }
    if (targetSystem === 'abstract_estimate') {
      return buildAbstractEstimateBoqItems(result, {
        stageName,
        includeColumns,
        includeOpenings,
      })
    }
    return mapDxfAnalysisToBoq(result, {
      targetSystem,
      stageName,
      includeColumns,
      includeOpenings,
    })
  }, [hasMultiFloorContext, floorTakeoffs, floorList, result, targetSystem, stageName, includeColumns, includeOpenings])

  useEffect(() => {
    const defaultTitle = String(mapped.file || 'DXF Plan').replace(/\.dxf$/i, '')
    setProjectNameInput(defaultTitle)
    setNewProjName(defaultTitle)
    setReqSavedMsg('')
    setPushResult(null)
    setPushError('')
  }, [mapped.file])

  useEffect(() => {
    if (initialProjectId) {
      setSelectedProjectId(initialProjectId)
    }
  }, [initialProjectId])

  const loadProjects = useCallback(async () => {
    if (!platformToken) {
      setProjects([])
      return
    }
    setProjectsLoading(true)
    try {
      const data = await platformFetchJson('/projects', { token: platformToken })
      const rows = Array.isArray(data) ? data : data?.projects || []
      setProjects(rows)
      if (rows.length > 0) {
        setSelectedProjectId((prev) => {
          if (initialProjectId && rows.some((p) => p.id === initialProjectId)) {
            return initialProjectId
          }
          return rows.some((p) => p.id === prev) ? prev : rows[0].id
        })
      }
    } catch (err) {
      setPushError(err?.message || 'Unable to load platform projects')
    } finally {
      setProjectsLoading(false)
    }
  }, [platformToken, initialProjectId])

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  useEffect(() => {
    if (platformToken || !googleClientId || !gsiBtnRef.current) return undefined
    let cancelled = false

    async function mountGsi() {
      try {
        await loadGsiScript()
        if (cancelled || !window.google?.accounts?.id || !gsiBtnRef.current) return
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: async (response) => {
            if (!response?.credential) return
            setAuthBusy(true)
            setAuthError('')
            try {
              await loginPlatformWithGoogle(response.credential, 'architect')
            } catch (err) {
              if (!cancelled) setAuthError(err?.message || 'Google sign-in to platform failed')
            } finally {
              if (!cancelled) setAuthBusy(false)
            }
          },
        })
        gsiBtnRef.current.innerHTML = ''
        window.google.accounts.id.renderButton(gsiBtnRef.current, {
          theme: 'outline',
          size: 'medium',
          text: 'signin_with',
          width: 240,
        })
      } catch {
        // Silent: email/password remains usable even if GSI script fails offline
      }
    }

    void mountGsi()
    return () => {
      cancelled = true
    }
  }, [platformToken, googleClientId, loginPlatformWithGoogle])

  function handleSaveToRequirements() {
    const record = mapDxfAnalysisToPlanRequirements(result, projectNameInput)
    savePlanRequirementsRecord(record)
    setReqSavedMsg(`Saved "${record.projectName}" to Plan Requirements (${record.windowsCount} windows, ${record.doorsCount} doors).`)
    onRequirementsSaved?.(record)
  }

  async function handlePlatformPasswordLogin(e) {
    e.preventDefault()
    setAuthBusy(true)
    setAuthError('')
    try {
      await loginPlatformWithPassword(loginEmail, loginPassword)
      setLoginPassword('')
    } catch (err) {
      setAuthError(err?.message || 'Login failed')
    } finally {
      setAuthBusy(false)
    }
  }

  async function handleCreateProject(e) {
    e.preventDefault()
    if (!newProjName.trim()) return
    setPushBusy(true)
    setPushError('')
    try {
      const today = new Date().toISOString().slice(0, 10)
      const created = await platformFetchJson('/projects', {
        method: 'POST',
        body: {
          name: newProjName.trim(),
          blockName: newBlockName.trim() || 'Main',
          siteAddress: newSiteAddress.trim() || 'Chennai, Tamil Nadu',
          latitude: 13.0827,
          longitude: 80.2707,
          startDate: today,
          durationMonths: 12,
          buildingType: newBuildingType,
          floorsAboveGround: 1,
          floorsBelowGround: 0,
          currencyCode: 'INR',
        },
      })
      const createdProject = created?.project || created
      setShowNewProject(false)
      await loadProjects()
      if (createdProject?.id) {
        setSelectedProjectId(createdProject.id)
      }
    } catch (err) {
      setPushError(err?.message || 'Failed to create project')
    } finally {
      setPushBusy(false)
    }
  }

  async function handlePushBoq() {
    if (!selectedProjectId || mapped.items.length === 0) return
    setPushBusy(true)
    setPushError('')
    setPushResult(null)
    try {
      const baseLabel = String(projectNameInput || mapped.file || 'DXF Takeoff').trim()
      const payload = {
        items: mapped.items,
        validationStatus: 'pending_validation',
        sourceType: 'dxf_takeoff',
        fileName: `${baseLabel} (DXF Takeoff)`,
        ...(materialSpecification.trim() ? { materialSpecification: materialSpecification.trim() } : {}),
        ...(brandGuidance.trim() ? { brandGuidance: brandGuidance.trim() } : {}),
      }
      const res = await platformFetchJson(`/projects/${selectedProjectId}/items`, {
        method: 'POST',
        body: payload,
      })
      setPushResult(res)
      onBoqGenerated?.(res)
    } catch (err) {
      setPushError(err?.message || 'Failed to push BOQ items to project')
    } finally {
      setPushBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Layers size={16} className="text-blueprint" />
            Architect BOQ &amp; Plan Requirements Bridge
          </h2>
          <p className="mt-0.5 text-xs text-ink/55">
            Converts authoritative DXF measurements into converted BOQ quantities (`cft`/`sft`/`nos` or metric `cum`/`sqm`).
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-md border border-border bg-paper p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setTargetSystem('abstract_estimate')}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
              targetSystem === 'abstract_estimate' ? 'bg-blueprint text-white' : 'text-ink/70 hover:text-ink'
            }`}
          >
            Abstract Estimate Format
          </button>
          <button
            type="button"
            onClick={() => setTargetSystem('imperial_builder')}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
              targetSystem === 'imperial_builder' ? 'bg-blueprint text-white' : 'text-ink/70 hover:text-ink'
            }`}
          >
            Builder BOQ (cft · sft)
          </button>
          <button
            type="button"
            onClick={() => setTargetSystem('metric_sor')}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
              targetSystem === 'metric_sor' ? 'bg-blueprint text-white' : 'text-ink/70 hover:text-ink'
            }`}
          >
            PWD SOR Metric (cum · sqm)
          </button>
        </div>
      </div>

      {hasMultiFloorContext && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-paper/60 px-3 py-2 text-xs">
          <span className="font-semibold text-ink/70">Included Floors in BOQ:</span>
          {floorList.map((fl) => {
            const entry = floorTakeoffs?.[fl.key]
            const cnt = entry?.files?.length || 0
            return cnt > 0 ? (
              <span
                key={fl.key}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-medium text-emerald-800"
              >
                {fl.label} ({cnt} DXF{cnt > 1 ? 's combined' : ''})
              </span>
            ) : (
              <span
                key={fl.key}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-500"
              >
                {fl.label} (not uploaded)
              </span>
            )
          })}
        </div>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <label className="text-xs font-medium text-ink/70 sm:col-span-2">
          Project / Requirement Label
          <input
            type="text"
            value={projectNameInput}
            onChange={(e) => setProjectNameInput(e.target.value)}
            className="mt-1 w-full rounded-md border border-border px-2.5 py-1.5 text-xs text-ink focus:border-blueprint focus:outline-none"
          />
        </label>
        <label className="text-xs font-medium text-ink/70">
          {hasMultiFloorContext ? 'BOQ Floors Scope' : 'BOQ Stage'}
          {hasMultiFloorContext ? (
            <div className="mt-1 rounded-md border border-border bg-paper px-2.5 py-1.5 text-xs font-medium text-ink/70">
              {mapped.floorsIncluded?.length || 0} / {floorList.length} floors uploaded
            </div>
          ) : (
            <select
              value={stageName}
              onChange={(e) => setStageName(e.target.value)}
              className="mt-1 w-full rounded-md border border-border bg-white px-2.5 py-1.5 text-xs text-ink focus:border-blueprint focus:outline-none"
            >
              {[...new Set([...STAGE_OPTIONS, ...(activeFloorLabel ? [activeFloorLabel] : [])])].map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
          )}
        </label>
        <div className="flex flex-col justify-end gap-1.5 text-xs text-ink/75">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={includeColumns}
              onChange={(e) => setIncludeColumns(e.target.checked)}
            />
            Include RC Columns
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={includeOpenings}
              onChange={(e) => setIncludeOpenings(e.target.checked)}
            />
            Include Doors &amp; Windows
          </label>
        </div>
      </div>

      {mapped.previewRows.length === 0 ? (
        <div className="mt-4 rounded-lg border border-border bg-paper/50 px-4 py-3 text-xs text-ink/55">
          No wall, column, or opening quantities available to map into BOQ rows.
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {targetSystem === 'abstract_estimate' && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink/70">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                {mapped.populatedCount} populated from DXF
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-600">
                {mapped.blankCount} blank template fields (for architect)
              </span>
            </div>
          )}
          <div className="max-h-96 overflow-auto rounded-lg border border-border">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-paper">
                <tr className="border-b border-border bg-paper/95 uppercase tracking-wide text-ink/50">
                  {targetSystem === 'abstract_estimate' && <th className="px-3 py-2">Sl.No</th>}
                  {hasMultiFloorContext && <th className="px-3 py-2">Floor</th>}
                  <th className="px-3 py-2">BOQ Item</th>
                  <th className="px-3 py-2">Heading</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2">UOM</th>
                  {targetSystem === 'abstract_estimate' ? (
                    <th className="px-3 py-2">Source</th>
                  ) : (
                    <>
                      <th className="px-3 py-2">Metric Ref</th>
                      <th className="px-3 py-2">Imperial Ref</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {mapped.previewRows.map((row, idx) => (
                  <tr
                    key={`${row.slNo || row.item}-${idx}`}
                    className={`border-b border-border/60 last:border-0 ${
                      targetSystem === 'abstract_estimate' && !row.populatedFromDxf ? 'bg-slate-50/40' : ''
                    }`}
                  >
                    {targetSystem === 'abstract_estimate' && (
                      <td className="num px-3 py-2 font-mono text-[11px] text-ink/55">{row.slNo || idx + 1}</td>
                    )}
                    {hasMultiFloorContext && (
                      <td className="whitespace-nowrap px-3 py-2 text-[11px] font-medium text-ink/70">{row.stageName}</td>
                    )}
                    <td className="px-3 py-2 font-medium text-ink">{row.item}</td>
                    <td className="px-3 py-2 text-ink/60">
                      {row.heading1} · {row.heading2}
                    </td>
                    <td className="num px-3 py-2 text-right font-semibold text-blueprint">
                      {row.qty === '' || row.qty == null ? (
                        <span className="font-normal text-ink/30">—</span>
                      ) : (
                        row.qty
                      )}
                    </td>
                    <td className="num px-3 py-2 uppercase text-ink/70">{row.uom}</td>
                    {targetSystem === 'abstract_estimate' ? (
                      <td className="px-3 py-2">
                        {row.populatedFromDxf ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            DXF
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                            Blank
                          </span>
                        )}
                      </td>
                    ) : (
                      <>
                        <td className="num px-3 py-2 text-ink/55">{row.metricReference}</td>
                        <td className="num px-3 py-2 text-ink/55">{row.imperialReference}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <button
          type="button"
          onClick={handleSaveToRequirements}
          className="inline-flex items-center gap-2 rounded-md border border-border bg-white px-3 py-2 text-xs font-medium text-ink/80 hover:border-blueprint hover:text-blueprint"
        >
          <ClipboardCheck size={14} /> Save to Plan Requirements
        </button>

        {reqSavedMsg && (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blueprint">
            <CheckCircle2 size={14} /> {reqSavedMsg}
          </span>
        )}
      </div>

      {/* Platform Project Push Section */}
      <div className="mt-4 rounded-lg border border-border bg-paper/50 p-4">
        {!platformToken ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <LogIn size={14} className="text-blueprint" />
                Sign in to PlanoHub Platform to push BOQ to a Project
              </div>
              {googleClientId && <div ref={gsiBtnRef} className="min-h-[32px]" />}
            </div>

            <form onSubmit={handlePlatformPasswordLogin} className="flex flex-wrap items-center gap-2">
              <input
                type="email"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="Architect email"
                className="rounded-md border border-border bg-white px-2.5 py-1.5 text-xs text-ink"
              />
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Password"
                className="rounded-md border border-border bg-white px-2.5 py-1.5 text-xs text-ink"
              />
              <button
                type="submit"
                disabled={authBusy}
                className="rounded-md bg-blueprint px-3 py-1.5 text-xs font-medium text-white hover:bg-blueprint/90 disabled:opacity-50"
              >
                {authBusy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>

            {authError && (
              <div className="flex items-center gap-1.5 text-xs text-red-700">
                <AlertCircle size={14} /> {authError}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-ink/75">
                Platform session: <strong>{platformUser?.email}</strong> ({platformUser?.role})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewProject((v) => !v)}
                  className="inline-flex items-center gap-1 rounded border border-border bg-white px-2 py-1 font-medium text-ink/75 hover:border-blueprint"
                >
                  <Plus size={12} /> {showNewProject ? 'Cancel New Project' : 'New Project'}
                </button>
                <button
                  type="button"
                  onClick={logoutPlatform}
                  className="rounded border border-border bg-white px-2 py-1 text-ink/60 hover:text-ink"
                >
                  Disconnect Platform
                </button>
              </div>
            </div>

            {showNewProject && (
              <form
                onSubmit={handleCreateProject}
                className="grid gap-2 rounded-md border border-border bg-white p-3 sm:grid-cols-5"
              >
                <input
                  type="text"
                  required
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder="Project Name"
                  className="rounded border border-border px-2 py-1 text-xs sm:col-span-2"
                />
                <input
                  type="text"
                  required
                  value={newBlockName}
                  onChange={(e) => setNewBlockName(e.target.value)}
                  placeholder="Block (e.g. Main)"
                  className="rounded border border-border px-2 py-1 text-xs"
                />
                <select
                  value={newBuildingType}
                  onChange={(e) => setNewBuildingType(e.target.value)}
                  className="rounded border border-border bg-white px-2 py-1 text-xs"
                >
                  <option value="Residential">Residential</option>
                  <option value="Commercial">Commercial</option>
                  <option value="Industrial">Industrial</option>
                  <option value="Multistory">Multistory</option>
                </select>
                <button
                  type="submit"
                  disabled={pushBusy}
                  className="rounded bg-blueprint px-2.5 py-1 text-xs font-medium text-white hover:bg-blueprint/90"
                >
                  Create
                </button>
                <input
                  type="text"
                  required
                  value={newSiteAddress}
                  onChange={(e) => setNewSiteAddress(e.target.value)}
                  placeholder="Site address"
                  className="rounded border border-border px-2 py-1 text-xs sm:col-span-5"
                />
              </form>
            )}

            <div className="grid gap-2 sm:grid-cols-3">
              <label className="text-xs font-medium text-ink/70">
                Target Project
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  disabled={projectsLoading || projects.length === 0}
                  className="mt-1 w-full rounded-md border border-border bg-white px-2.5 py-1.5 text-xs text-ink"
                >
                  {projects.length === 0 ? (
                    <option value="">{projectsLoading ? 'Loading…' : 'No projects found — create one'}</option>
                  ) : (
                    projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.block_name ? `(${p.block_name})` : ''}
                      </option>
                    ))
                  )}
                </select>
              </label>

              <label className="text-xs font-medium text-ink/70">
                Material Specification (optional)
                <input
                  type="text"
                  value={materialSpecification}
                  onChange={(e) => setMaterialSpecification(e.target.value)}
                  placeholder="e.g. AAC Blocks / First-class brick CM 1:6"
                  className="mt-1 w-full rounded-md border border-border bg-white px-2.5 py-1.5 text-xs text-ink"
                />
              </label>

              <label className="text-xs font-medium text-ink/70">
                Brand Guidance (optional)
                <input
                  type="text"
                  value={brandGuidance}
                  onChange={(e) => setBrandGuidance(e.target.value)}
                  placeholder="e.g. Ultratech / Fenesta UPVC"
                  className="mt-1 w-full rounded-md border border-border bg-white px-2.5 py-1.5 text-xs text-ink"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={
                  pushBusy ||
                  !selectedProjectId ||
                  mapped.items.length === 0 ||
                  ((result?.geometry?.columns || result?.columns || []).reduce(
                    (s, c) => s + Number(c?.count || c?.instances?.length || 0),
                    0,
                  ) <= 0 &&
                    !Object.values(floorTakeoffs || {}).some((entry) =>
                      (entry?.combined?.geometry?.columns || entry?.combined?.columns || []).some(
                        (c) => Number(c?.count || c?.instances?.length || 0) > 0,
                      ),
                    ))
                }
                onClick={handlePushBoq}
                className="inline-flex items-center gap-2 rounded-md bg-blueprint px-3.5 py-2 text-xs font-semibold text-white hover:bg-blueprint/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send size={13} />
                {pushBusy ? 'Generating Draft BOQ…' : 'Generate Draft BOQ (For Validation)'}
              </button>

              {pushError && (
                <span className="flex items-center gap-1.5 text-xs text-red-700">
                  <AlertCircle size={14} /> {pushError}
                </span>
              )}

              {pushResult?.boq && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-amber-700">
                    <CheckCircle2 size={14} />
                    Generated Draft BOQ v{pushResult.boq.version_number} ({mapped.items.length} items
                    {hasMultiFloorContext ? ` across ${mapped.floorsIncluded?.length || 1} floor(s)` : ''} — Pending Validation)
                  </span>
                  <Link
                    to={`/architect/project/${pushResult.boq.project_id}/validate-boq?version=${pushResult.boq.version_number}`}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                  >
                    Validate BOQ <ArrowRight size={12} />
                  </Link>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
