import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Download,
  Edit3,
  FileUp,
  History,
  Loader2,
  Plus,
  RotateCcw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react'
import { KpiCard } from '../../components/ui/KpiCard'
import { StatusPill } from '../../components/ui/StatusPill'
import BbsDrawingViewer from './BbsDrawingViewer.jsx'
import {
  analyzeBbsDxf,
  calculateBbs,
  downloadBbsExcel,
  downloadBbsPdf,
  getBbsOptimization,
  getBbsProject,
  getBbsSchedule,
  listBbsProjects,
  optimizeBbsStock,
  updateBbsProject,
} from './bbsApi.js'

const STATUS_PILL_VARIANT = {
  confirmed: 'success',
  inferred: 'warning',
  missing: 'danger',
  approved: 'success',
  review_required: 'warning',
  inventory_ready: 'neutral',
}

const ELEMENT_TYPES = [
  'footing',
  'column',
  'beam',
  'plinth_beam',
  'slab',
  'staircase',
  'retaining_wall',
  'other',
]

const BAR_ROLES = [
  'main',
  'distribution',
  'stirrup',
  'tie',
  'crosstie',
  'chair',
  'temperature',
  'extra',
  'unknown',
]

const BAR_ZONES = [
  'top',
  'bottom',
  'extra_top',
  'extra_bottom',
  'side_face',
  'mid_span',
  'support',
  'both_faces',
  'both_ways',
  'corners',
  'unknown',
]

const BAR_SHAPES = [
  'straight',
  'l_bar',
  'u_bar',
  'rectangular_stirrup',
  'circular_stirrup',
  'cranked',
  'dot_section',
  'custom',
  'unknown',
]

function fmtDims(dims = {}) {
  const entries = Object.entries(dims || {})
  if (!entries.length) return '—'
  return entries.map(([k, v]) => `${k.replace(/_mm$/, '')}: ${v} mm`).join(' · ')
}

function CandidateEditForm({ candidate, elements, onSave, onCancel, saving }) {
  const [diameter, setDiameter] = useState(candidate.diameter_mm ?? '')
  const [quantity, setQuantity] = useState(candidate.quantity ?? '')
  const [spacing, setSpacing] = useState(candidate.spacing_mm ?? '')
  const [legs, setLegs] = useState(candidate.stirrup_legs ?? '')
  const [role, setRole] = useState(candidate.role || 'unknown')
  const [zone, setZone] = useState(candidate.placement_zone || 'unknown')
  const [shape, setShape] = useState(candidate.shape_hint || 'unknown')
  const [totalLen, setTotalLen] = useState(candidate.dimensions_mm?.total_length_mm ?? '')
  const [widthMm, setWidthMm] = useState(candidate.dimensions_mm?.width_mm ?? '')
  const [depthMm, setDepthMm] = useState(candidate.dimensions_mm?.depth_mm ?? '')
  const [elementId, setElementId] = useState('')
  const [note, setNote] = useState('')

  function submit(e) {
    e.preventDefault()
    const dims = { ...(candidate.dimensions_mm || {}) }
    if (totalLen !== '') dims.total_length_mm = Number(totalLen)
    if (widthMm !== '') dims.width_mm = Number(widthMm)
    if (depthMm !== '') dims.depth_mm = Number(depthMm)

    const patch = {
      id: candidate.id,
      role,
      placement_zone: zone,
      shape_hint: shape,
      dimensions_mm: dims,
      note: note.trim() || 'Edited via BBS Verification UI',
    }
    if (diameter !== '') patch.diameter_mm = Number(diameter)
    if (quantity !== '') patch.quantity = Number(quantity)
    if (spacing !== '') patch.spacing_mm = Number(spacing)
    if (legs !== '') patch.stirrup_legs = Number(legs)
    if (elementId) patch.element_id = elementId
    onSave(patch)
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2.5 rounded-xl border border-[#f97316]/30 bg-orange-50/40 p-3 text-xs">
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Dia (mm)</span>
          <input type="number" step="any" value={diameter} onChange={(e) => setDiameter(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Qty (nos)</span>
          <input type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Spacing (mm)</span>
          <input type="number" step="any" value={spacing} onChange={(e) => setSpacing(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Stirrup Legs</span>
          <input type="number" value={legs} onChange={(e) => setLegs(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1">
            {BAR_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Zone</span>
          <select value={zone} onChange={(e) => setZone(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1">
            {BAR_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Shape</span>
          <select value={shape} onChange={(e) => setShape(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1">
            {BAR_SHAPES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Total L (mm)</span>
          <input type="number" step="any" value={totalLen} onChange={(e) => setTotalLen(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Width (mm)</span>
          <input type="number" step="any" value={widthMm} onChange={(e) => setWidthMm(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Depth (mm)</span>
          <input type="number" step="any" value={depthMm} onChange={(e) => setDepthMm(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
      </div>
      <label className="block space-y-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Reassign Element (optional)</span>
        <select value={elementId} onChange={(e) => setElementId(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1">
          <option value="">Keep current</option>
          {elements.map((el) => (
            <option key={el.id} value={el.id}>
              {el.mark || el.id} — {el.element_type} ({el.floor_level})
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-[#64748b]">Audit Note</span>
        <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason for edit" className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
      </label>
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700">
          Cancel
        </button>
        <button type="submit" disabled={saving} className="rounded-lg bg-[#1e293b] px-3 py-1 font-semibold text-white hover:bg-[#A8AE8A] disabled:opacity-50">
          Save Changes
        </button>
      </div>
    </form>
  )
}

function ManualAddForm({ element, onAdd, onCancel, saving }) {
  const [barMark, setBarMark] = useState('')
  const [diameter, setDiameter] = useState('12')
  const [quantity, setQuantity] = useState('4')
  const [spacing, setSpacing] = useState('')
  const [legs, setLegs] = useState('')
  const [role, setRole] = useState('main')
  const [zone, setZone] = useState('bottom')
  const [shape, setShape] = useState('straight')
  const [totalLen, setTotalLen] = useState('')
  const [note, setNote] = useState('')

  function submit(e) {
    e.preventDefault()
    const dims = {}
    if (totalLen !== '') dims.total_length_mm = Number(totalLen)
    onAdd({
      element_id: element?.id || null,
      element_ref: element?.mark || null,
      bar_mark: barMark.trim() || null,
      diameter_mm: Number(diameter),
      quantity: quantity !== '' ? Number(quantity) : null,
      spacing_mm: spacing !== '' ? Number(spacing) : null,
      stirrup_legs: legs !== '' ? Number(legs) : null,
      role,
      placement_zone: zone,
      shape_hint: shape,
      dimensions_mm: dims,
      note: note.trim() || 'Manually added missing reinforcement',
    })
  }

  return (
    <form onSubmit={submit} className="space-y-2.5 rounded-xl border border-[#A8AE8A] bg-[#A8AE8A]/10 p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-bold text-[#1e293b]">Add Manual Reinforcement</span>
        <button type="button" onClick={onCancel} className="text-slate-500 hover:text-slate-800"><X size={14} /></button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Bar Mark</span>
          <input value={barMark} onChange={(e) => setBarMark(e.target.value)} placeholder="BM-01" className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Dia (mm) *</span>
          <input type="number" step="any" required value={diameter} onChange={(e) => setDiameter(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Qty (nos)</span>
          <input type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Spacing (mm)</span>
          <input type="number" step="any" value={spacing} onChange={(e) => setSpacing(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1">
            {BAR_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Zone</span>
          <select value={zone} onChange={(e) => setZone(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1">
            {BAR_ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Shape</span>
          <select value={shape} onChange={(e) => setShape(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1">
            {BAR_SHAPES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Total L (mm)</span>
          <input type="number" step="any" value={totalLen} onChange={(e) => setTotalLen(e.target.value)} placeholder="e.g. 3200" className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
        <label className="space-y-1">
          <span className="text-[10px] font-bold uppercase text-[#64748b]">Stirrup Legs</span>
          <input type="number" value={legs} onChange={(e) => setLegs(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
        </label>
      </div>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Source / engineering note" className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1" />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold">Cancel</button>
        <button type="submit" disabled={saving} className="posh-btn-olive !min-h-[30px] !px-3 text-xs">Add Entry</button>
      </div>
    </form>
  )
}

export default function BbsVerificationPage() {
  const { projectId: routeProjectId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const bbsBasePath = location.pathname.startsWith('/builder/bbs') ? '/builder/bbs' : '/architect/bbs'

  const [projects, setProjects] = useState([])
  const [bundle, setBundle] = useState(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [statusMessage, setStatusMessage] = useState('')

  const [uploadOpen, setUploadOpen] = useState(false)
  const [uploadFile, setUploadFile] = useState(null)
  const [uploadName, setUploadName] = useState('')
  const [uploadUnit, setUploadUnit] = useState('')
  const [uploadScale, setUploadScale] = useState('1')

  const [selectedElementId, setSelectedElementId] = useState(null)
  const [statusFilter, setStatusFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [editingCandidateId, setEditingCandidateId] = useState(null)
  const [showManualAdd, setShowManualAdd] = useState(false)
  const [expandedHistoryId, setExpandedHistoryId] = useState(null)
  const [bottomTab, setBottomTab] = useState('conflicts')
  const [unitEdit, setUnitEdit] = useState('')
  const [floorDraft, setFloorDraft] = useState('')
  const [schedule, setSchedule] = useState(null)
  const [optimization, setOptimization] = useState(null)
  const [stockLengthM, setStockLengthM] = useState('12')
  const [kerfMm, setKerfMm] = useState('0')

  const refreshList = useCallback(async () => {
    try {
      const list = await listBbsProjects()
      setProjects(list)
      return list
    } catch {
      return []
    }
  }, [])

  const loadProject = useCallback(async (pid) => {
    if (!pid) return
    setLoading(true)
    setError('')
    try {
      const data = await getBbsProject(pid, { includeEntities: true })
      setBundle(data)
      setUnitEdit(data?.project?.unit_override || '')
      const els = data?.classification?.elements || []
      setSelectedElementId((prev) => (prev && els.some((e) => e.id === prev) ? prev : els[0]?.id || null))
      if (data?.project?.schedule_summary) {
        try {
          const sch = await getBbsSchedule(pid)
          setSchedule(sch)
          if (data?.project?.optimization_summary) {
            try {
              const opt = await getBbsOptimization(pid)
              setOptimization(opt)
            } catch {
              setOptimization(null)
            }
          } else {
            setOptimization(null)
          }
        } catch {
          setSchedule(null)
          setOptimization(null)
        }
      } else {
        setSchedule(null)
        setOptimization(null)
      }
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || 'Failed to load BBS project.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      const list = await refreshList()
      if (!active) return
      const target = routeProjectId || list[0]?.id
      if (target) await loadProject(target)
    })()
    return () => { active = false }
  }, [routeProjectId, refreshList, loadProject])

  const elements = bundle?.classification?.elements || []
  const candidates = bundle?.extraction?.candidates || []
  const conflicts = bundle?.extraction?.conflicts || []
  const ambiguous = bundle?.extraction?.ambiguous_annotations || []
  const generalNotes = bundle?.extraction?.drawing_notes || []
  const unassocIds = useMemo(() => new Set(bundle?.classification?.unassociated_candidate_ids || []), [bundle])
  const readiness = bundle?.approval_readiness

  const selectedElement = useMemo(
    () => elements.find((e) => e.id === selectedElementId) || null,
    [elements, selectedElementId]
  )

  useEffect(() => {
    setFloorDraft(selectedElement?.floor_level || '')
    setEditingCandidateId(null)
    setShowManualAdd(false)
  }, [selectedElement?.id, selectedElement?.floor_level])

  const candMap = useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates])

  const filteredElements = useMemo(() => {
    return elements.filter((el) => {
      if (statusFilter !== 'all' && el.status !== statusFilter) return false
      if (typeFilter !== 'all' && el.element_type !== typeFilter) return false
      return true
    })
  }, [elements, statusFilter, typeFilter])

  const selectedElementCandidates = useMemo(() => {
    if (!selectedElement) return []
    const ids = new Set(selectedElement.associated_candidate_ids || [])
    return candidates.filter((c) => ids.has(c.id))
  }, [selectedElement, candidates])

  const highlightedSourceUids = useMemo(() => {
    if (!selectedElement) return []
    const uids = new Set()
    for (const ref of selectedElement.source_refs || []) uids.add(ref.uid)
    for (const c of selectedElementCandidates) {
      for (const ref of c.source_refs || []) uids.add(ref.uid)
    }
    return Array.from(uids)
  }, [selectedElement, selectedElementCandidates])

  async function applyPatch(patch, okMsg) {
    if (!bundle?.project?.id) return
    setSaving(true)
    setError('')
    setStatusMessage('')
    try {
      const updated = await updateBbsProject(bundle.project.id, patch)
      setBundle(updated)
      setStatusMessage(okMsg || 'Saved.')
      await refreshList()
    } catch (err) {
      const msg =
        err?.response?.data?.detail ||
        err?.response?.data?.error?.message ||
        err?.message ||
        'Update failed.'
      setError(msg)
    } finally {
      setSaving(false)
    }
  }

  async function handleCalculate({ allowPreliminary = false } = {}) {
    if (!bundle?.project?.id) return
    setSaving(true)
    setError('')
    setStatusMessage('')
    try {
      const sch = await calculateBbs(bundle.project.id, {
        use_is_code_preset: true,
        allow_preliminary: allowPreliminary,
      })
      setSchedule(sch)
      setStatusMessage(
        sch.is_preliminary
          ? 'Preliminary BBS calculated (IS 2502/456 preset).'
          : 'Final BBS calculated (IS 2502/456 preset).'
      )
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || 'BBS calculation failed.')
    } finally {
      setSaving(false)
    }
  }

  async function handleOptimize() {
    if (!bundle?.project?.id) return
    setSaving(true)
    setError('')
    setStatusMessage('')
    try {
      const opt = await optimizeBbsStock(bundle.project.id, {
        stock_length_m: Number(stockLengthM || 12),
        kerf_mm: Number(kerfMm || 0),
      })
      setOptimization(opt)
      setStatusMessage('Stock-length cutting optimisation completed (separate from installed weight).')
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || 'Optimisation failed.')
    } finally {
      setSaving(false)
    }
  }

  async function handleUpload(e) {
    e.preventDefault()
    if (!uploadFile) return
    setSaving(true)
    setError('')
    setStatusMessage('')
    try {
      const data = await analyzeBbsDxf({
        file: uploadFile,
        projectName: uploadName,
        unitOverride: uploadUnit,
        scaleOverride: Number(uploadScale || 1),
      })
      setBundle(data)
      setUploadOpen(false)
      setUploadFile(null)
      setUploadName('')
      setUploadUnit('')
      setUploadScale('1')
      const firstEl = data?.classification?.elements?.[0]?.id || null
      setSelectedElementId(firstEl)
      setStatusMessage('DXF analyzed and stored for verification.')
      await refreshList()
      if (data?.project?.id) navigate(`${bbsBasePath}/${data.project.id}`, { replace: true })
    } catch (err) {
      setError(err?.response?.data?.detail || err?.message || 'DXF analysis failed.')
    } finally {
      setSaving(false)
    }
  }

  const activeCandidates = candidates.filter((c) => !c.rejected)
  const confirmedCount = activeCandidates.filter((c) => c.status === 'confirmed').length
  const inferredCount = activeCandidates.filter((c) => c.status === 'inferred').length
  const missingCount = activeCandidates.filter((c) => c.status === 'missing').length
  const openConflictCount = conflicts.filter((c) => !c.resolved && c.severity !== 'info').length

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <section className="panel p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#64748b]">
              Bar Bending Schedule · Phase 4 Verification
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
                {bundle?.project?.name || 'BBS Structural Review'}
              </h1>
              {bundle?.project?.status && (
                <StatusPill variant={STATUS_PILL_VARIANT[bundle.project.status] || 'neutral'}>
                  {bundle.project.status.replace('_', ' ')}
                </StatusPill>
              )}
            </div>
            <p className="text-xs font-medium text-[#64748b]">
              Review source DXF geometry, verify inferred reinforcement, resolve conflicts, and satisfy all mandatory details before final approval. Phase 5 will run deterministic IS 2502 / IS 456 cutting length and steel weight calculations on approved entries.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {projects.length > 0 && (
              <select
                value={bundle?.project?.id || ''}
                onChange={(e) => {
                  const pid = e.target.value
                  if (pid) navigate(`${bbsBasePath}/${pid}`)
                }}
                className="rounded-xl border border-[#1e293b]/15 bg-white px-3 py-2 text-xs font-semibold text-[#1e293b]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.file_name})</option>
                ))}
              </select>
            )}
            <button type="button" onClick={() => setUploadOpen((v) => !v)} className="posh-btn-charcoal !min-h-[38px] !px-3.5 text-xs">
              <FileUp size={14} /> Upload Structural DXF
            </button>
            <button
              type="button"
              disabled={!bundle || saving || !readiness?.can_approve || bundle?.project?.status === 'approved'}
              onClick={() => applyPatch({ status: 'approved' }, 'BBS approved! Ready for Phase 5 calculation.')}
              className="posh-btn-olive !min-h-[38px] !px-3.5 text-xs disabled:opacity-45"
              title={readiness?.can_approve ? 'Approve BBS' : 'Resolve all blockers first'}
            >
              <ShieldCheck size={14} />
              {bundle?.project?.status === 'approved' ? 'Approved' : 'Approve BBS'}
            </button>
          </div>
        </div>

        {/* Upload Drawer */}
        {uploadOpen && (
          <form onSubmit={handleUpload} className="mt-4 grid gap-3 rounded-2xl border border-slate-200 bg-[#f8fafc] p-4 sm:grid-cols-5">
            <label className="sm:col-span-2 space-y-1 text-xs">
              <span className="font-bold text-[#1e293b]">Structural DXF File *</span>
              <input
                type="file"
                accept=".dxf"
                required
                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                className="block w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-bold text-[#1e293b]">Project Name</span>
              <input value={uploadName} onChange={(e) => setUploadName(e.target.value)} placeholder="e.g. Tower A Structural" className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs" />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-bold text-[#1e293b]">Unit Override</span>
              <select value={uploadUnit} onChange={(e) => setUploadUnit(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs">
                <option value="">Auto from DXF</option>
                <option value="mm">mm</option>
                <option value="cm">cm</option>
                <option value="m">m</option>
                <option value="in">inches</option>
                <option value="ft">feet</option>
              </select>
            </label>
            <div className="flex items-end gap-2">
              <input type="number" step="any" min="0.001" value={uploadScale} onChange={(e) => setUploadScale(e.target.value)} placeholder="Scale" className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs" />
              <button type="submit" disabled={saving || !uploadFile} className="posh-btn-olive flex-1 !min-h-[34px] text-xs">
                {saving ? 'Analyzing…' : 'Analyze'}
              </button>
            </div>
          </form>
        )}

        {/* Unit Confirmation Helper */}
        {bundle && bundle.inventory_summary?.units?.status !== 'confirmed' && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <span className="font-semibold">
              Drawing units are <strong>{bundle.inventory_summary.units.status}</strong> ({bundle.inventory_summary.units.unit_name}). Confirm units to re-normalize geometry and re-run extraction:
            </span>
            <div className="flex items-center gap-2">
              <select value={unitEdit} onChange={(e) => setUnitEdit(e.target.value)} className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs">
                <option value="">Select unit…</option>
                <option value="mm">mm</option>
                <option value="cm">cm</option>
                <option value="m">m</option>
                <option value="in">inches</option>
                <option value="ft">feet</option>
              </select>
              <button
                type="button"
                disabled={!unitEdit || saving}
                onClick={() => applyPatch({ unit_override: unitEdit }, `Units confirmed as ${unitEdit}.`)}
                className="rounded-lg bg-amber-700 px-3 py-1 font-bold text-white disabled:opacity-40"
              >
                Confirm Unit
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700">
            {error}
          </div>
        )}
        {statusMessage && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700">
            {statusMessage}
          </div>
        )}
      </section>

      {loading && (
        <div className="panel flex items-center justify-center p-12 text-sm text-[#64748b]">
          <Loader2 className="mr-2 animate-spin text-[#f97316]" size={18} /> Loading BBS project…
        </div>
      )}

      {!loading && !bundle && (
        <div className="panel p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-[#1e293b]">No BBS project selected yet.</p>
          <p className="text-xs text-[#64748b]">Upload a combined structural `.dxf` drawing to inspect entities, reinforcement extraction, and structural classification.</p>
          <button type="button" onClick={() => setUploadOpen(true)} className="posh-btn-olive !min-h-[40px] px-5 text-xs">
            <FileUp size={14} /> Upload Structural DXF
          </button>
        </div>
      )}

      {!loading && bundle && (
        <>
          {/* KPI Row */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Confirmed Bars" value={confirmedCount} accent="success" hint={`${activeCandidates.length} active entries`} />
            <KpiCard label="Inferred Bars" value={inferredCount} accent="warning" hint="Need approve or reject" />
            <KpiCard label="Missing Details" value={missingCount} accent="orange" hint="Mandatory fields incomplete" />
            <KpiCard
              label="Conflicts / Unassigned"
              value={`${openConflictCount} / ${unassocIds.size}`}
              hint={`${ambiguous.filter((a) => !a.resolved).length} ambiguous note(s)`}
            />
          </div>

          {/* Approval Blockers Banner */}
          {readiness && !readiness.can_approve && (
            <section className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-900">
              <div className="mb-2 flex items-center gap-2 font-bold">
                <AlertTriangle size={15} /> Final BBS Approval Blocked ({readiness.blocker_count} unresolved issue{readiness.blocker_count === 1 ? '' : 's'})
              </div>
              <ul className="list-disc space-y-1 pl-5 font-medium">
                {readiness.blockers.map((b) => (
                  <li key={b.code}>{b.message}</li>
                ))}
              </ul>
            </section>
          )}

          {/* Split Workspace */}
          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_460px]">
            {/* Left: Drawing Canvas + Queues */}
            <div className="space-y-4">
              <BbsDrawingViewer
                inventorySummary={bundle.inventory_summary}
                entities={bundle.entities || []}
                elements={elements}
                selectedElementId={selectedElementId}
                highlightedSourceUids={highlightedSourceUids}
                onSelectElement={setSelectedElementId}
                fileName={bundle.project.file_name}
              />

              {/* Bottom Tabbed Queue */}
              <div className="panel overflow-hidden">
                <div className="flex flex-wrap gap-1 border-b border-slate-100 px-3 py-2.5">
                  {[
                    { id: 'conflicts', label: `Conflicts (${openConflictCount})` },
                    { id: 'unassociated', label: `Unassociated (${unassocIds.size})` },
                    { id: 'ambiguous', label: `Ambiguous Notes (${ambiguous.filter((a) => !a.resolved).length})` },
                    { id: 'notes', label: `General Notes (${generalNotes.length})` },
                    { id: 'audit', label: `Audit History (${(bundle.project.audit_history || []).length})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setBottomTab(tab.id)}
                      className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                        bottomTab === tab.id ? 'bg-[#1e293b] text-white' : 'text-[#64748b] hover:bg-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className="max-h-72 overflow-y-auto p-4 text-xs space-y-2">
                  {bottomTab === 'conflicts' && (
                    conflicts.length === 0 ? <p className="text-[#64748b]">No reconciliation conflicts detected.</p> : (
                      conflicts.map((cf) => (
                        <div key={cf.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <StatusPill variant={cf.resolved ? 'success' : cf.severity === 'error' ? 'danger' : cf.severity === 'warning' ? 'warning' : 'neutral'}>
                                {cf.resolved ? 'resolved' : cf.conflict_type}
                              </StatusPill>
                              <span className="font-semibold text-[#1e293b]">{cf.message}</span>
                            </div>
                            {cf.resolution_note && <p className="text-[11px] text-[#64748b]">Note: {cf.resolution_note}</p>}
                          </div>
                          {!cf.resolved && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => applyPatch({ conflict_resolutions: [{ id: cf.id, resolved: true, resolution_note: 'Reviewed and resolved in UI' }] }, 'Conflict resolved.')}
                              className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-bold text-emerald-700 hover:bg-emerald-100"
                            >
                              Mark Resolved
                            </button>
                          )}
                        </div>
                      ))
                    )
                  )}

                  {bottomTab === 'unassociated' && (
                    Array.from(unassocIds).length === 0 ? <p className="text-[#64748b]">All active reinforcement candidates are linked to structural elements.</p> : (
                      Array.from(unassocIds).map((cid) => {
                        const c = candMap.get(cid)
                        if (!c) return null
                        return (
                          <div key={cid} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
                            <div>
                              <div className="font-bold text-[#1e293b]">
                                {c.quantity ? `${c.quantity}-` : ''}{c.diameter_mm ? `Ø${c.diameter_mm}` : 'Ø?'} {c.spacing_mm ? `@${c.spacing_mm}` : ''} — {c.raw_text || c.shape_hint}
                              </div>
                              <div className="text-[11px] text-[#64748b]">Layer: {c.layer} · {c.representation}</div>
                            </div>
                            <div className="flex items-center gap-2">
                              {selectedElement && (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => applyPatch({ candidate_updates: [{ id: cid, element_id: selectedElement.id, note: `Assigned to ${selectedElement.mark || selectedElement.element_type}` }] }, `Assigned to ${selectedElement.mark || selectedElement.element_type}.`)}
                                  className="rounded-lg bg-[#1e293b] px-2.5 py-1 font-bold text-white"
                                >
                                  Assign to {selectedElement.mark || selectedElement.element_type}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => applyPatch({ candidate_actions: [{ id: cid, action: 'reject', note: 'Rejected unassociated item' }] }, 'Candidate rejected.')}
                                className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 font-bold text-red-700"
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        )
                      })
                    )
                  )}

                  {bottomTab === 'ambiguous' && (
                    ambiguous.length === 0 ? <p className="text-[#64748b]">No ambiguous annotations queued.</p> : (
                      ambiguous.map((a) => (
                        <div key={a.uid} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-slate-200 p-3">
                          <div>
                            <div className="font-bold text-[#1e293b]">{a.raw_text}</div>
                            <div className="text-[11px] text-[#64748b]">{a.reason} · Layer: {a.layer}</div>
                          </div>
                          {a.resolved ? (
                            <StatusPill variant="success">reviewed</StatusPill>
                          ) : (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => applyPatch({ ambiguous_resolutions: [{ uid: a.uid, resolved: true, resolution_note: 'Acknowledged during review' }] }, 'Ambiguous note marked reviewed.')}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-bold text-slate-700"
                            >
                              Acknowledge
                            </button>
                          )}
                        </div>
                      ))
                    )
                  )}

                  {bottomTab === 'notes' && (
                    generalNotes.length === 0 ? <p className="text-[#64748b]">No drawing-level general notes extracted.</p> : (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {generalNotes.map((n, i) => (
                          <div key={`${n.key}-${i}`} className="rounded-xl border border-slate-200 p-2.5">
                            <div className="text-[10px] font-bold uppercase text-[#64748b]">{n.key}</div>
                            <div className="font-bold text-[#1e293b]">{String(n.value)} {n.unit || ''}</div>
                            <div className="text-[10px] text-[#64748b] truncate">{n.raw_text}</div>
                          </div>
                        ))}
                      </div>
                    )
                  )}

                  {bottomTab === 'audit' && (
                    <div className="space-y-1.5">
                      {[...(bundle.project.audit_history || [])].reverse().map((entry, idx) => (
                        <div key={idx} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-1.5">
                          <div>
                            <span className="font-bold text-[#1e293b]">{entry.action}</span>
                            {entry.field && <span className="ml-1 text-[#64748b]">({entry.field})</span>}
                            {entry.note && <span className="ml-1 text-[#64748b]">— {entry.note}</span>}
                          </div>
                          <span className="text-[10px] tabular-mono text-[#94a3b8]">
                            {entry.actor} · {String(entry.timestamp || '').slice(0, 19).replace('T', ' ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Structural Elements & Reinforcement Panel */}
            <div className="space-y-4">
              <div className="panel p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-[#1e293b]">Structural Elements ({filteredElements.length})</h3>
                  <div className="flex gap-1.5">
                    <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1 text-[11px]">
                      <option value="all">All Status</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="inferred">Inferred</option>
                      <option value="missing">Missing</option>
                    </select>
                    <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1 text-[11px]">
                      <option value="all">All Types</option>
                      {ELEMENT_TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
                    </select>
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                  {filteredElements.length === 0 ? (
                    <p className="text-xs text-[#64748b]">No elements match the current filter.</p>
                  ) : (
                    filteredElements.map((el) => {
                      const active = el.id === selectedElementId
                      return (
                        <button
                          key={el.id}
                          type="button"
                          onClick={() => setSelectedElementId(el.id)}
                          className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                            active
                              ? 'border-[#f97316] bg-orange-50/70'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-[#1e293b] truncate">
                              {el.mark || 'Unmarked'} · {el.element_type.replace('_', ' ')}
                            </div>
                            <div className="text-[11px] text-[#64748b]">
                              Floor: {el.floor_level} · {(el.associated_candidate_ids || []).length} bar group(s)
                            </div>
                          </div>
                          <StatusPill variant={STATUS_PILL_VARIANT[el.status] || 'neutral'}>{el.status}</StatusPill>
                        </button>
                      )
                    })
                  )}
                </div>
              </div>

              {/* Selected Element Verification Details */}
              {selectedElement && (
                <div className="panel p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                        {selectedElement.element_type.replace('_', ' ')} · {selectedElement.classification_method}
                      </div>
                      <h3 className="text-lg font-extrabold text-[#1e293b]">
                        {selectedElement.mark || selectedElement.id}
                      </h3>
                      <p className="text-[11px] text-[#64748b]">{fmtDims(selectedElement.dimensions_mm)}</p>
                    </div>
                    <StatusPill variant={STATUS_PILL_VARIANT[selectedElement.status] || 'neutral'}>
                      {selectedElement.status}
                    </StatusPill>
                  </div>

                  {/* Quick Floor & Element Confirm */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-[#64748b]">Floor:</span>
                    <input
                      value={floorDraft}
                      onChange={(e) => setFloorDraft(e.target.value)}
                      placeholder="GF / FF / FOUNDATION"
                      className="w-32 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                    />
                    <button
                      type="button"
                      disabled={saving || !floorDraft.trim()}
                      onClick={() => applyPatch({ element_updates: [{ id: selectedElement.id, floor_level: floorDraft.trim(), status: 'confirmed', note: 'Floor & element confirmed' }] }, 'Element updated.')}
                      className="rounded-lg bg-[#1e293b] px-2.5 py-1 text-[11px] font-bold text-white"
                    >
                      Save Floor & Confirm
                    </button>
                  </div>

                  {/* Add Manual Bar Entry */}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs font-bold text-[#1e293b]">
                      Reinforcement Entries ({selectedElementCandidates.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowManualAdd((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#A8AE8A] bg-[#A8AE8A]/10 px-2.5 py-1 text-[11px] font-bold text-[#1e293b]"
                    >
                      <Plus size={12} /> Add Missing
                    </button>
                  </div>

                  {showManualAdd && (
                    <ManualAddForm
                      element={selectedElement}
                      saving={saving}
                      onCancel={() => setShowManualAdd(false)}
                      onAdd={async (entry) => {
                        await applyPatch({ manual_candidates: [entry] }, 'Manual reinforcement added.')
                        setShowManualAdd(false)
                      }}
                    />
                  )}

                  <div className="max-h-[460px] overflow-y-auto space-y-2.5 pr-1">
                    {selectedElementCandidates.length === 0 ? (
                      <p className="text-xs text-[#64748b]">No reinforcement entries associated with this element yet.</p>
                    ) : (
                      selectedElementCandidates.map((c) => (
                        <div key={c.id} className={`rounded-xl border p-3 text-xs ${c.rejected ? 'border-slate-200 bg-slate-50 opacity-70' : 'border-slate-200 bg-white'}`}>
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-extrabold text-[#1e293b] tabular-mono">
                                  {c.quantity ? `${c.quantity}-` : ''}{c.stirrup_legs ? `${c.stirrup_legs}L-` : ''}
                                  {c.diameter_mm ? `Ø${c.diameter_mm}` : 'Ø?'}
                                  {c.spacing_mm ? ` @${c.spacing_mm}` : ''}
                                </span>
                                <StatusPill variant={c.rejected ? 'neutral' : STATUS_PILL_VARIANT[c.status] || 'neutral'}>
                                  {c.rejected ? 'rejected' : c.status}
                                </StatusPill>
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                  {c.representation}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#64748b]">
                                {c.role} · {c.placement_zone} · {c.shape_hint}
                              </div>
                              <div className="text-[11px] text-[#475569] tabular-mono">
                                {fmtDims(c.dimensions_mm)}
                              </div>
                              {c.raw_text && (
                                <div className="text-[10px] text-[#64748b] truncate">Source: “{c.raw_text}”</div>
                              )}
                              {c.missing_mandatory_fields?.length > 0 && !c.rejected && (
                                <div className="text-[10px] font-semibold text-red-600">
                                  Missing: {c.missing_mandatory_fields.join(', ')}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Action Buttons */}
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            {!c.rejected && (
                              <>
                                <button
                                  type="button"
                                  disabled={saving || c.missing_mandatory_fields?.length > 0}
                                  onClick={() => applyPatch({ candidate_actions: [{ id: c.id, action: 'approve', note: 'Approved during review' }] }, 'Entry approved.')}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white disabled:opacity-40"
                                  title={c.missing_mandatory_fields?.length > 0 ? 'Fill missing fields first' : 'Approve entry'}
                                >
                                  <CheckCircle2 size={12} /> Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingCandidateId((prev) => (prev === c.id ? null : c.id))}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700"
                                >
                                  <Edit3 size={12} /> Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => applyPatch({ candidate_actions: [{ id: c.id, action: 'reject', note: 'Rejected during review' }] }, 'Entry rejected.')}
                                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700"
                                >
                                  <XCircle size={12} /> Reject
                                </button>
                              </>
                            )}
                            {c.rejected && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => applyPatch({ candidate_actions: [{ id: c.id, action: 'restore', note: 'Restored entry' }] }, 'Entry restored.')}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700"
                              >
                                <RotateCcw size={12} /> Restore
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setExpandedHistoryId((prev) => (prev === c.id ? null : c.id))}
                              className="ml-auto inline-flex items-center gap-1 text-[10px] font-semibold text-[#64748b] hover:text-[#1e293b]"
                            >
                              <History size={11} /> Refs & History ({(c.source_refs || []).length}/{(c.verification_history || []).length})
                            </button>
                          </div>

                          {editingCandidateId === c.id && (
                            <CandidateEditForm
                              candidate={c}
                              elements={elements}
                              saving={saving}
                              onCancel={() => setEditingCandidateId(null)}
                              onSave={async (patch) => {
                                await applyPatch({ candidate_updates: [patch] }, 'Reinforcement entry updated.')
                                setEditingCandidateId(null)
                              }}
                            />
                          )}

                          {expandedHistoryId === c.id && (
                            <div className="mt-2 space-y-1 rounded-lg bg-slate-50 p-2 text-[10px] text-[#475569]">
                              <div className="font-bold text-[#1e293b]">Source References</div>
                              {(c.source_refs || []).map((r) => (
                                <div key={r.uid} className="tabular-mono truncate">
                                  {r.entity_type} · {r.layer} · {r.uid}
                                </div>
                              ))}
                              {c.verification_history?.length > 0 && (
                                <>
                                  <div className="pt-1 font-bold text-[#1e293b]">Verification History</div>
                                  {c.verification_history.map((h, i) => (
                                    <div key={i}>
                                      <strong>{h.action}</strong> {h.field ? `(${h.field})` : ''} — {h.actor} {h.note ? `· ${h.note}` : ''}
                                    </div>
                                  ))}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* BBS Schedule & Multi-Sheet Excel / PDF Exports */}
          <section className="panel p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#64748b]">
                  IS 2502:1961 / IS 456:2000 · Deterministic Calculation & Exports
                </span>
                <h2 className="text-lg font-extrabold text-[#1e293b]">
                  BBS Schedule & Reports
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {bundle.project.status === 'approved' ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleCalculate({ allowPreliminary: false })}
                    className="posh-btn-olive !min-h-[36px] !px-3.5 text-xs"
                  >
                    <Calculator size={14} /> Calculate Final BBS
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleCalculate({ allowPreliminary: true })}
                    className="posh-btn-ghost !min-h-[36px] !px-3.5 text-xs"
                  >
                    <Calculator size={14} className="text-[#f97316]" /> Calculate Preliminary BBS
                  </button>
                )}
                <button
                  type="button"
                  disabled={!schedule || saving}
                  onClick={() => downloadBbsExcel(bundle.project.id, bundle.project.name)}
                  className="posh-btn-charcoal !min-h-[36px] !px-3.5 text-xs disabled:opacity-40"
                >
                  <Download size={14} /> Export Excel
                </button>
                <button
                  type="button"
                  disabled={!schedule || saving}
                  onClick={() => downloadBbsPdf(bundle.project.id, bundle.project.name)}
                  className="posh-btn-charcoal !min-h-[36px] !px-3.5 text-xs disabled:opacity-40"
                >
                  <Download size={14} /> Export PDF
                </button>
              </div>
            </div>

            {!schedule ? (
              <p className="text-xs text-[#64748b]">
                No BBS schedule calculated yet. Click <strong>Calculate {bundle.project.status === 'approved' ? 'Final' : 'Preliminary'} BBS</strong> to compute cutting lengths, weights (d²/162), and enable Excel & PDF exports.
              </p>
            ) : (
              <div className="space-y-3">
                {schedule.is_preliminary && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                    PRELIMINARY schedule calculated on an unapproved project — do not use for final procurement.
                  </div>
                )}
                <div className="flex flex-wrap gap-6 text-xs">
                  <div>
                    <div className="text-[10px] font-bold uppercase text-[#64748b]">Total Weight</div>
                    <div className="text-xl font-extrabold text-[#1e293b] tabular-mono">
                      {schedule.complete_building_bbs.total_weight_kg.toFixed(3)} kg
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-[#64748b]">Total Length</div>
                    <div className="text-xl font-extrabold text-[#1e293b] tabular-mono">
                      {schedule.complete_building_bbs.total_length_m.toFixed(3)} m
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase text-[#64748b]">Bar Marks / Skipped</div>
                    <div className="text-xl font-extrabold text-[#1e293b] tabular-mono">
                      {schedule.complete_building_bbs.bar_mark_count} / {schedule.complete_building_bbs.skipped_candidate_count}
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                        <th className="py-2 pr-4 text-left">Dia (mm)</th>
                        <th className="py-2 pr-4 text-right">Marks</th>
                        <th className="py-2 pr-4 text-right">Qty</th>
                        <th className="py-2 pr-4 text-right">Total Len (m)</th>
                        <th className="py-2 pr-4 text-right">Unit Wt (kg/m)</th>
                        <th className="py-2 pr-4 text-right">Total Wt (kg)</th>
                        <th className="py-2 text-right">Share (%)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(schedule.diameter_wise_summary || []).map((row) => (
                        <tr key={row.diameter_mm} className="border-b border-slate-100 tabular-mono">
                          <td className="py-2 pr-4 font-bold text-[#1e293b]">Ø{row.diameter_mm}</td>
                          <td className="py-2 pr-4 text-right">{row.bar_mark_count}</td>
                          <td className="py-2 pr-4 text-right">{row.total_quantity}</td>
                          <td className="py-2 pr-4 text-right">{row.total_length_m.toFixed(3)}</td>
                          <td className="py-2 pr-4 text-right">{row.unit_weight_kg_per_m.toFixed(4)}</td>
                          <td className="py-2 pr-4 text-right font-bold">{row.total_weight_kg.toFixed(3)}</td>
                          <td className="py-2 text-right">{row.weight_share_pct.toFixed(2)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* Optional Phase 7: Stock-Length Cutting Optimisation (Separate from Installed Weight) */}
          <section className="panel p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#64748b]">
                  Optional Procurement · Theoretical Cutting-Stock Plan
                </span>
                <h2 className="text-lg font-extrabold text-[#1e293b]">
                  Stock-Length Cutting Optimisation
                </h2>
                <p className="text-xs text-[#64748b]">
                  Calculates theoretical stock bars, leftovers, and wastage separately — never mixes procurement wastage with installed BBS weight.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2 text-xs">
                <label className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-[#64748b]">Stock Len (m)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="1"
                    value={stockLengthM}
                    onChange={(e) => setStockLengthM(e.target.value)}
                    className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase text-[#64748b]">Kerf (mm)</span>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={kerfMm}
                    onChange={(e) => setKerfMm(e.target.value)}
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-mono"
                  />
                </label>
                <button
                  type="button"
                  disabled={!schedule || saving}
                  onClick={handleOptimize}
                  className="posh-btn-olive !min-h-[34px] !px-3.5 text-xs disabled:opacity-40"
                >
                  Run Optimisation
                </button>
              </div>
            </div>

            {optimization && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                  <div className="rounded-xl border border-slate-200 bg-[#f8fafc] p-3">
                    <div className="text-[10px] font-bold uppercase text-[#64748b]">Stock Bars Required</div>
                    <div className="text-xl font-extrabold text-[#1e293b] tabular-mono">{optimization.total_stock_bars_required}</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#f8fafc] p-3">
                    <div className="text-[10px] font-bold uppercase text-[#64748b]">Installed Weight</div>
                    <div className="text-xl font-extrabold text-[#1e293b] tabular-mono">{optimization.total_installed_weight_kg.toFixed(3)} kg</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#f8fafc] p-3">
                    <div className="text-[10px] font-bold uppercase text-[#64748b]">Purchased Weight (Theo.)</div>
                    <div className="text-xl font-extrabold text-[#f97316] tabular-mono">{optimization.total_purchased_weight_kg.toFixed(3)} kg</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#f8fafc] p-3">
                    <div className="text-[10px] font-bold uppercase text-[#64748b]">Theoretical Wastage</div>
                    <div className="text-xl font-extrabold text-amber-700 tabular-mono">
                      {optimization.total_wastage_weight_kg.toFixed(3)} kg ({optimization.overall_wastage_pct.toFixed(2)}%)
                    </div>
                  </div>
                </div>
                {optimization.oversized_bars?.length > 0 && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <strong>Oversized bar(s) excluded from packing:</strong>{' '}
                    {optimization.oversized_bars.map((o) => `${o.bar_mark} (${o.cutting_length_m.toFixed(3)}m > ${o.stock_length_m}m)`).join(', ')}
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="min-w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                        <th className="py-2 pr-4 text-left">Dia</th>
                        <th className="py-2 pr-4 text-right">Stock (m)</th>
                        <th className="py-2 pr-4 text-right">Bars Req.</th>
                        <th className="py-2 pr-4 text-right">Installed (m)</th>
                        <th className="py-2 pr-4 text-right">Purchased (m)</th>
                        <th className="py-2 pr-4 text-right">Leftover (m)</th>
                        <th className="py-2 text-right">Wastage (%)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(optimization.by_diameter || []).map((row) => (
                        <tr key={row.diameter_mm} className="border-b border-slate-100 tabular-mono">
                          <td className="py-2 pr-4 font-bold text-[#1e293b]">Ø{row.diameter_mm}</td>
                          <td className="py-2 pr-4 text-right">{row.stock_length_m.toFixed(1)}</td>
                          <td className="py-2 pr-4 text-right font-bold">{row.stock_bars_required}</td>
                          <td className="py-2 pr-4 text-right">{row.total_installed_length_m.toFixed(3)}</td>
                          <td className="py-2 pr-4 text-right">{row.total_purchased_length_m.toFixed(3)}</td>
                          <td className="py-2 pr-4 text-right">{row.total_leftover_length_m.toFixed(3)}</td>
                          <td className="py-2 text-right">{row.theoretical_wastage_pct.toFixed(2)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
