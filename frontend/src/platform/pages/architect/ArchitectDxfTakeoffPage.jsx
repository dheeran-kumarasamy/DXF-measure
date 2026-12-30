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
  LayoutGrid,
  Pencil,
  Plus,
  Replace,
  Ruler,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react'
import UploadZone from '../../../components/UploadZone.jsx'
import ResultsPanel from '../../../components/ResultsPanel.jsx'
import PlanView from '../../../components/PlanView.jsx'
import Building3DView from '../../../components/Building3DView.jsx'
import PushToBoqPanel from '../../bridge/PushToBoqPanel.jsx'
import ManualRoomBuilderPanel from '../../components/boq-studio/ManualRoomBuilderPanel.jsx'
import BoqStudioWizard from '../../components/boq-studio/BoqStudioWizard.jsx'
import FinalBoqDashboard from '../../components/boq-studio/FinalBoqDashboard.jsx'
import {
  LayersTabPanel,
  LevelsTabPanel,
} from '../../components/boq-studio/LevelsLayersStructureTabs.jsx'
import { useWorkspacePreferences } from '../../context/WorkspacePreferencesContext.jsx'
import {
  getProjectFloorList,
  loadStoredFloorTakeoffs,
  mergeFloorAnalyses,
  saveStoredFloorTakeoffs,
} from '../../bridge/floorTakeoff.js'
import {
  M_TO_FT,
  MANUAL_ROOM_BUILDER_ENABLED,
  buildPlanFromManualRooms,
  collectAllRooms,
  computeBeamFramingFromColumns,
  computeStudioBoqReport,
  computeStructuralDesign,
  computeTankSizing,
  createDefaultBrands,
  createDefaultFinishCosts,
  createDefaultFloorMeta,
  createDefaultLevels,
  createDefaultSpecs,
  createDefaultStructureConfig,
  createDefaultTankConfig,
  deriveLevelMetrics,
  detectFloorFeatures,
  dimsForLitres,
  extractDiscoveredLayers,
  getActiveBrandCategories,
  getFloorsMissingColumns,
  seedOpeningSchedule,
  summarizeFloorGeometry,
} from '../../bridge/boqStudioEngine.js'
import { api } from '../../../apiClient.js'
import { apiUrl } from '../../services/api'

const STUDIO_STORAGE_PREFIX = 'planohub_boq_studio_v1:'

function loadStudioState(projectId) {
  if (!projectId) return null
  try {
    const raw = localStorage.getItem(`${STUDIO_STORAGE_PREFIX}${projectId}`)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function saveStudioState(projectId, state) {
  if (!projectId) return
  try {
    localStorage.setItem(`${STUDIO_STORAGE_PREFIX}${projectId}`, JSON.stringify(state))
  } catch {
    // ignore storage quota errors
  }
}

function WorkflowStepPill({ number, label, active, done }) {
  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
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
  const { unitSystem, setUnitSystem } = useWorkspacePreferences()

  const initialProjectId = String(routeProjectId || searchParams.get('projectId') || '').trim()
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId)
  const [projects, setProjects] = useState([])
  const [projectDetail, setProjectDetail] = useState(null)
  const [projectsLoading, setProjectsLoading] = useState(true)

  const [floorTakeoffs, setFloorTakeoffs] = useState({})
  const [activeFloorKey, setActiveFloorKey] = useState('')
  const [pendingUpload, setPendingUpload] = useState(null)
  const [uploadResetCounter, setUploadResetCounter] = useState(0)

  const [error, setError] = useState('')
  const [phase, setPhase] = useState('')
  const [generatedBoq, setGeneratedBoq] = useState(null)

  // BOQ Studio state (P0 + P1 + P2)
  const [inputMode, setInputMode] = useState('dxf') // 'dxf' | 'manual'
  const [studioTab, setStudioTab] = useState('plan') // 'plan' | 'levels' | 'layers' | 'structure'
  const [levels, setLevels] = useState(() => createDefaultLevels())
  const [layerRoles, setLayerRoles] = useState({})
  const [highlightedLayer, setHighlightedLayer] = useState('')
  const [structure, setStructure] = useState(() => createDefaultStructureConfig())
  const [customFloors, setCustomFloors] = useState([])
  const [floorLabelOverrides, setFloorLabelOverrides] = useState({})
  const [renamingFloorKey, setRenamingFloorKey] = useState('')
  const [renameDraft, setRenameDraft] = useState('')
  const [floorMetaMap, setFloorMetaMap] = useState({})
  const [manualRoomsMap, setManualRoomsMap] = useState({})
  const [manualColumnsMap, setManualColumnsMap] = useState({})
  const [beamOverridesMap, setBeamOverridesMap] = useState({})
  const [manualMembersMap, setManualMembersMap] = useState({})
  const [viewMode, setViewMode] = useState('workspace') // 'workspace' | 'final_boq'
  const [wizardState, setWizardState] = useState({ open: false, step: 1, singleStep: false })
  const [openings, setOpenings] = useState([])
  const [tanks, setTanks] = useState(null)
  const [specs, setSpecs] = useState(null)
  const [brands, setBrands] = useState(() => createDefaultBrands())
  const [finishCosts, setFinishCosts] = useState(() => createDefaultFinishCosts())
  const [rowOverrides, setRowOverrides] = useState({})
  const [builderDxfAccess, setBuilderDxfAccess] = useState(allowBoqGeneration ? true : null)

  useEffect(() => {
    if (allowBoqGeneration) {
      setBuilderDxfAccess(true)
      return undefined
    }
    let cancelled = false
    async function checkBuilderDxfEntitlement() {
      try {
        const token = localStorage.getItem('token') || ''
        if (!token) {
          if (!cancelled) setBuilderDxfAccess(false)
          return
        }
        const res = await fetch(apiUrl('/auth/platform-me'), {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!res.ok) {
          if (!cancelled) setBuilderDxfAccess(null)
          return
        }
        const data = await res.json()
        if (!cancelled) setBuilderDxfAccess(Boolean(data?.dxfTakeoffEnabled))
      } catch {
        if (!cancelled) setBuilderDxfAccess(null)
      }
    }
    void checkBuilderDxfEntitlement()
    return () => {
      cancelled = true
    }
  }, [allowBoqGeneration])

  useEffect(() => {
    if (initialProjectId) setSelectedProjectId(initialProjectId)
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
        // Handled cleanly in PushToBoqPanel
      } finally {
        if (!cancelled) setProjectsLoading(false)
      }
    }
    void loadProjects()
    return () => {
      cancelled = true
    }
  }, [initialProjectId, allowBoqGeneration])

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
        // fall back to /api/projects entry
      }
    }
    void fetchDetail()
    return () => {
      cancelled = true
    }
  }, [selectedProjectId, allowBoqGeneration])

  // Load saved floor takeoffs & BOQ Studio state on project switch
  useEffect(() => {
    const stored = selectedProjectId ? loadStoredFloorTakeoffs(selectedProjectId) : {}
    setFloorTakeoffs(stored)
    const studio = selectedProjectId ? loadStudioState(selectedProjectId) : null
    if (studio) {
      setCustomFloors(Array.isArray(studio.customFloors) ? studio.customFloors : [])
      setFloorLabelOverrides(studio.floorLabelOverrides || {})
      setFloorMetaMap(studio.floorMetaMap || {})
      setManualRoomsMap(studio.manualRoomsMap || {})
      setManualColumnsMap(studio.manualColumnsMap || {})
      setBeamOverridesMap(studio.beamOverridesMap || {})
      setManualMembersMap(studio.manualMembersMap || {})
      setOpenings(Array.isArray(studio.openings) ? studio.openings : [])
      setTanks(studio.tanks || null)
      setSpecs(studio.specs || null)
      setBrands(studio.brands || createDefaultBrands())
      setFinishCosts(studio.finishCosts || createDefaultFinishCosts())
      setRowOverrides(studio.rowOverrides || {})
      setLevels(studio.levels || createDefaultLevels())
      setLayerRoles(studio.layerRoles || {})
      setStructure(studio.structure || createDefaultStructureConfig())
    } else {
      setCustomFloors([])
      setFloorLabelOverrides({})
      setFloorMetaMap({})
      setManualRoomsMap({})
      setManualColumnsMap({})
      setBeamOverridesMap({})
      setManualMembersMap({})
      setOpenings([])
      setTanks(null)
      setSpecs(null)
      setBrands(createDefaultBrands())
      setFinishCosts(createDefaultFinishCosts())
      setRowOverrides({})
      setLevels(createDefaultLevels())
      setLayerRoles({})
      setStructure(createDefaultStructureConfig())
    }
    setPendingUpload(null)
    setError('')
    setGeneratedBoq(null)
    setViewMode('workspace')
  }, [selectedProjectId])

  useEffect(() => {
    if (!selectedProjectId || !allowBoqGeneration) return
    saveStudioState(selectedProjectId, {
      customFloors,
      floorLabelOverrides,
      floorMetaMap,
      manualRoomsMap,
      manualColumnsMap,
      beamOverridesMap,
      manualMembersMap,
      openings,
      tanks,
      specs,
      brands,
      finishCosts,
      rowOverrides,
      levels,
      layerRoles,
      structure,
    })
  }, [selectedProjectId, allowBoqGeneration, customFloors, floorLabelOverrides, floorMetaMap, manualRoomsMap, manualColumnsMap, beamOverridesMap, manualMembersMap, openings, tanks, specs, brands, finishCosts, rowOverrides, levels, layerRoles, structure])

  const activeProject = useMemo(() => {
    const listMatch = projects.find((p) => p.id === selectedProjectId) || null
    if (projectDetail && projectDetail.id === selectedProjectId) {
      return { ...(listMatch || {}), ...projectDetail }
    }
    return listMatch
  }, [projects, projectDetail, selectedProjectId])

  const floorList = useMemo(() => {
    const base = getProjectFloorList(activeProject)
    const merged = !allowBoqGeneration || customFloors.length === 0 ? base : [...base, ...customFloors]
    return merged.map((f) => ({
      ...f,
      label: floorLabelOverrides[f.key] || f.label,
    }))
  }, [activeProject, allowBoqGeneration, customFloors, floorLabelOverrides])

  useEffect(() => {
    if (!floorList.length) return
    setActiveFloorKey((prev) => (floorList.some((f) => f.key === prev) ? prev : floorList[0].key))
  }, [floorList])

  const activeFloor = useMemo(
    () => floorList.find((f) => f.key === activeFloorKey) || floorList[0] || null,
    [floorList, activeFloorKey],
  )

  const activeFloorMeta = useMemo(() => {
    if (!activeFloor) return createDefaultFloorMeta({ label: 'Ground Floor' }, 0)
    const idx = floorList.findIndex((f) => f.key === activeFloor.key)
    return floorMetaMap[activeFloor.key] || createDefaultFloorMeta(activeFloor, idx)
  }, [activeFloor, floorList, floorMetaMap])

  const activeFloorEntry = activeFloor ? floorTakeoffs[activeFloor.key] || null : null
  const activeRooms = activeFloor ? manualRoomsMap[activeFloor.key] || [] : []
  const activeManualColumns = activeFloor ? manualColumnsMap[activeFloor.key] || [] : []
  const activeBeamOverrides = activeFloor ? beamOverridesMap[activeFloor.key] || {} : {}
  const activeManualMembers = activeFloor ? manualMembersMap[activeFloor.key] || [] : []

  // Build synthetic manual room/column analysis per floor (ZERO autonomous columns!)
  const manualAnalysesByKey = useMemo(() => {
    const out = {}
    floorList.forEach((floor, idx) => {
      const rooms = manualRoomsMap[floor.key] || []
      const cols = manualColumnsMap[floor.key] || []
      if (!rooms.length && !cols.length) return
      const meta = floorMetaMap[floor.key] || createDefaultFloorMeta(floor, idx)
      out[floor.key] = buildPlanFromManualRooms(rooms, meta, floor.label, cols)
    })
    return out
  }, [floorList, manualRoomsMap, manualColumnsMap, floorMetaMap])

  const activeManualPlan = activeFloor ? manualAnalysesByKey[activeFloor.key] || null : null
  const activeResult = activeFloorEntry?.combined || null

  const floorPlansByKey = useMemo(() => {
    const out = {}
    for (const f of floorList) {
      const dxfPlan = floorTakeoffs[f.key]?.combined?.geometry?.plan || floorTakeoffs[f.key]?.combined?.plan
      const manPlan = manualAnalysesByKey[f.key]?.plan
      const basePlan = dxfPlan || manPlan
      if (!basePlan) continue
      const manCols = manualColumnsMap[f.key] || []
      const manMembers = manualMembersMap[f.key] || []
      let nextPlan = basePlan
      if (dxfPlan && manCols.length > 0) {
        const extraCols = manCols.map((c, idx) => ({
          id: c.label || `MC${idx + 1}`,
          x: Number(c.xM) * 1000,
          y: Number(c.yM) * 1000,
          cx: Number(c.xM) * 1000,
          cy: Number(c.yM) * 1000,
          w: Math.max(150, Number(c.widthMm) || 230),
          h: Math.max(150, Number(c.depthMm) || 230),
          layer: 'MANUAL-COLUMN',
          type: 'RC Column',
        }))
        nextPlan = { ...nextPlan, columns: [...(nextPlan.columns || []), ...extraCols] }
      }
      const extraWalls = manMembers
        .filter((m) => m?.wall)
        .map((m) => ({
          id: m.id,
          x1: m.x1,
          y1: m.y1,
          x2: m.x2,
          y2: m.y2,
          kind: m.wallKind === 'internal' ? 'internal' : 'external',
          layer: 'MANUAL-WALL-DRAWN',
          thickness_mm: Number(m.wallThicknessMm) || 230,
          net_length_mm: Math.round(Math.hypot(m.x2 - m.x1, m.y2 - m.y1)),
          isManual: true,
        }))
      if (extraWalls.length > 0) {
        nextPlan = { ...nextPlan, walls: [...(nextPlan.walls || []), ...extraWalls] }
      }
      if (manMembers.length > 0 && nextPlan.bounds) {
        let { minx, miny, maxx, maxy } = nextPlan.bounds
        for (const m of manMembers) {
          minx = Math.min(minx, m.x1, m.x2)
          maxx = Math.max(maxx, m.x1, m.x2)
          miny = Math.min(miny, m.y1, m.y2)
          maxy = Math.max(maxy, m.y1, m.y2)
        }
        nextPlan = { ...nextPlan, bounds: { minx, miny, maxx, maxy } }
      }
      out[f.key] = nextPlan
    }
    return out
  }, [floorList, floorTakeoffs, manualAnalysesByKey, manualColumnsMap, manualMembersMap])

  const displayed2DPlan = activeFloor ? floorPlansByKey[activeFloor.key] || null : null

  const combinedFloorAnalyses = useMemo(() => {
    const merged = { ...floorTakeoffs }
    for (const [fk, planAnalysis] of Object.entries(manualAnalysesByKey)) {
      if (!merged[fk]?.combined) {
        merged[fk] = { files: [planAnalysis.file], combined: planAnalysis, analyses: [planAnalysis] }
      }
    }
    return merged
  }, [floorTakeoffs, manualAnalysesByKey])

  // Compute column-to-column beams, user overrides & manually drawn members per floor
  const floorBeamFramingByKey = useMemo(() => {
    const out = {}
    floorList.forEach((floor, idx) => {
      const analysis = combinedFloorAnalyses[floor.key]?.combined || null
      const rooms = manualRoomsMap[floor.key] || []
      const manCols = manualColumnsMap[floor.key] || []
      const manMembers = manualMembersMap[floor.key] || []
      if (!analysis && rooms.length === 0 && manCols.length === 0 && manMembers.length === 0) return
      const meta = floorMetaMap[floor.key] || createDefaultFloorMeta(floor, idx)
      const geom = summarizeFloorGeometry(analysis, rooms, meta, layerRoles, manCols, manMembers)
      const floorOps = openings.filter((o) => o.floorKey === floor.key)
      out[floor.key] = computeBeamFramingFromColumns({
        columns: geom.resolvedColumns,
        openings: floorOps.length ? floorOps : geom.dxfOpenings,
        extWallMm: geom.extWallMm,
        beamOverrides: beamOverridesMap[floor.key] || {},
        manualMembers: manMembers,
        walls: geom.resolvedWalls,
      })
    })
    return out
  }, [floorList, combinedFloorAnalyses, manualRoomsMap, manualColumnsMap, manualMembersMap, beamOverridesMap, floorMetaMap, layerRoles, openings])

  const activeFloorBeams = activeFloor ? floorBeamFramingByKey[activeFloor.key] || null : null

  const floorsMissingColumns = useMemo(
    () => getFloorsMissingColumns(floorList, floorMetaMap, combinedFloorAnalyses, manualRoomsMap, manualColumnsMap, layerRoles),
    [floorList, floorMetaMap, combinedFloorAnalyses, manualRoomsMap, manualColumnsMap, layerRoles],
  )
  const hasMissingColumns = floorsMissingColumns.length > 0

  const floor3DData = useMemo(() => {
    return floorList
      .map((floor, idx) => {
        const plan = floorPlansByKey[floor.key]
        if (!plan?.bounds) return null
        const meta = floorMetaMap[floor.key] || createDefaultFloorMeta(floor, idx)
        const effHtM = meta.wallHeightOverridden && Number(meta.wallHeightM) > 0
          ? Number(meta.wallHeightM)
          : Number(levels.clearHeightM || meta.wallHeightM || 3.05)
        return {
          key: floor.key,
          label: floor.label,
          bounds: plan.bounds,
          buildingBounds: plan.buildingBounds || plan.bounds,
          columns: plan.columns || [],
          beams: floorBeamFramingByKey[floor.key] || null,
          rooms: plan.rooms || [],
          walls: plan.walls || [],
          segments: plan.segments || [],
          openings: plan.openings || [],
          closedPolylines: plan.closed_polylines || [],
          hasStaircase: Boolean(meta.hasStaircase),
          heightMm: Math.round(effHtM * 1000),
          isTerrace: Boolean(meta.isTerrace),
        }
      })
      .filter(Boolean)
  }, [floorList, floorPlansByKey, floorBeamFramingByKey, floorMetaMap, levels.clearHeightM])

  const allRooms = useMemo(
    () => collectAllRooms(floorList, floorMetaMap, manualRoomsMap),
    [floorList, floorMetaMap, manualRoomsMap],
  )

  // Live TN market rate lookup for concrete (#15) — falls back cleanly to built-in rates
  const [liveConcreteRate, setLiveConcreteRate] = useState(null)
  useEffect(() => {
    let cancelled = false
    async function loadLiveConcreteRate() {
      try {
        const res = await fetch(apiUrl('/api/prices/districts'))
        if (!res.ok) return
        const districts = await res.json()
        const firstDist = Array.isArray(districts) ? districts[0] : null
        if (!firstDist?.id) return
        const pRes = await fetch(apiUrl(`/api/prices/district/${firstDist.id}?category=cement`))
        if (!pRes.ok || cancelled) return
        const pData = await pRes.json()
        const prices = Array.isArray(pData?.prices) ? pData.prices : []
        const bagPrices = prices.map((p) => Number(p.price || p.modal_price || 0)).filter((v) => v >= 250 && v <= 700)
        if (bagPrices.length && !cancelled) {
          const avgBag = bagPrices.reduce((s, v) => s + v, 0) / bagPrices.length
          // Estimate M20 rate shift relative to ~₹390/bag baseline (~7.8 bags/m³)
          const delta = Math.round((avgBag - 390) * 7.8)
          setLiveConcreteRate(Math.max(5500, 6900 + delta))
        }
      } catch {
        // silent fallback to built-in rates
      }
    }
    void loadLiveConcreteRate()
    return () => { cancelled = true }
  }, [])

  const tankSizing = useMemo(
    () => computeTankSizing(floorList, floorMetaMap, combinedFloorAnalyses, manualRoomsMap, layerRoles),
    [floorList, floorMetaMap, combinedFloorAnalyses, manualRoomsMap, layerRoles],
  )

  // Keep Auto-mode tank capacities AND dimensions strictly synced with standard norms (#4, #7)
  useEffect(() => {
    setTanks((prev) => {
      if (!prev || prev.mode !== 'auto') return prev
      const nextSumpDims = dimsForLitres(tankSizing.ugSumpL, 1.8)
      const nextSepticDims = dimsForLitres(tankSizing.septicL, 1.5)
      const nextOhtDims = dimsForLitres(tankSizing.overheadL, 1.2)
      const unchanged =
        prev.ugSumpL === tankSizing.ugSumpL &&
        prev.septicL === tankSizing.septicL &&
        prev.overheadL === tankSizing.overheadL &&
        prev.sumpDims?.lM === nextSumpDims.lM &&
        prev.septicDims?.lM === nextSepticDims.lM &&
        prev.ohtDims?.lM === nextOhtDims.lM
      if (unchanged) return prev
      return {
        ...prev,
        ugSumpL: tankSizing.ugSumpL,
        septicL: tankSizing.septicL,
        overheadL: tankSizing.overheadL,
        sumpDims: nextSumpDims,
        septicDims: nextSepticDims,
        ohtDims: nextOhtDims,
      }
    })
  }, [tankSizing])

  const activeFloorFeatures = useMemo(() => {
    if (!activeFloor) return null
    const analysis = activeResult || activeManualPlan
    if (!analysis && activeRooms.length === 0 && !activeFloorMeta.hasStaircase) return null
    return detectFloorFeatures(analysis, activeRooms, activeFloorMeta, layerRoles)
  }, [activeFloor, activeResult, activeManualPlan, activeRooms, activeFloorMeta, layerRoles])

  const uploadedFloorsCount = floorList.filter(
    (f) => Boolean(floorTakeoffs[f.key]?.combined) || Boolean(manualRoomsMap[f.key]?.length),
  ).length
  const anyFloorReady = uploadedFloorsCount > 0

  const hasExplicitTerrace = useMemo(
    () => floorList.some((f, idx) => Boolean((floorMetaMap[f.key] || createDefaultFloorMeta(f, idx)).isTerrace)),
    [floorList, floorMetaMap],
  )

  const activeBrandCount = useMemo(
    () => getActiveBrandCategories(tanks || createDefaultTankConfig(tankSizing)).length,
    [tanks, tankSizing],
  )

  const lowestNonTerraceFloorKey = useMemo(() => {
    const match = floorList.find((f, idx) => !(floorMetaMap[f.key] || createDefaultFloorMeta(f, idx)).isTerrace)
    return match?.key || floorList[0]?.key || ''
  }, [floorList, floorMetaMap])

  useEffect(() => {
    if (setResult) setResult(activeResult || activeManualPlan)
  }, [activeResult, activeManualPlan, setResult])

  const derivedLevels = useMemo(() => deriveLevelMetrics(levels), [levels])

  const discoveredLayers = useMemo(() => {
    const activeAnalysis = activeResult || activeManualPlan
    return extractDiscoveredLayers(activeAnalysis, layerRoles)
  }, [activeResult, activeManualPlan, layerRoles])

  const liveStructuralDesign = useMemo(() => {
    const occupiedFloors = floorList.filter((f, idx) => {
      const hasGeom = Boolean(floorTakeoffs[f.key]?.combined) || Boolean(manualRoomsMap[f.key]?.length)
      const isTer = Boolean((floorMetaMap[f.key] || createDefaultFloorMeta(f, idx)).isTerrace)
      return hasGeom && !isTer
    })
    const gf = occupiedFloors[0] || floorList[0]
    const gfGeom = gf
      ? summarizeFloorGeometry(combinedFloorAnalyses[gf.key]?.combined, manualRoomsMap[gf.key] || [], floorMetaMap[gf.key], layerRoles, manualColumnsMap[gf.key] || [])
      : summarizeFloorGeometry(null, [], {}, layerRoles, [])
    const baseSd = computeStructuralDesign({
      structure,
      levels: derivedLevels,
      occupiedStoreys: Math.max(1, occupiedFloors.length),
      extWallMm: gfGeom.extWallMm,
      footprintAreaM2: Math.max(20, gfGeom.builtUpAreaM2),
      columnCount: gfGeom.colCount,
    })
    if (liveConcreteRate && structure.concreteGrade === 'M20') {
      return { ...baseSd, concreteRatePerM3: liveConcreteRate }
    }
    return baseSd
  }, [floorList, floorTakeoffs, manualRoomsMap, manualColumnsMap, floorMetaMap, combinedFloorAnalyses, layerRoles, structure, derivedLevels, liveConcreteRate])

  const boqStudioReport = useMemo(() => {
    if (!allowBoqGeneration || !anyFloorReady || hasMissingColumns) return null
    const baseReport = computeStudioBoqReport({
      projectName: activeProject?.name || 'Residential Building Project',
      floorList,
      floorMetaMap,
      floorAnalysesMap: combinedFloorAnalyses,
      manualRoomsMap,
      manualColumnsMap,
      beamOverridesMap,
      manualMembersMap,
      levels: derivedLevels,
      layerRoles,
      structure,
      openings,
      tanks: tanks || createDefaultTankConfig(tankSizing),
      specs: specs || createDefaultSpecs(allRooms),
      brands,
      finishCosts,
      rowOverrides,
    })
    if (liveConcreteRate && structure.concreteGrade === 'M20') {
      baseReport.structuralDesign = { ...baseReport.structuralDesign, concreteRatePerM3: liveConcreteRate }
    }
    return baseReport
  }, [allowBoqGeneration, anyFloorReady, hasMissingColumns, activeProject?.name, floorList, floorMetaMap, combinedFloorAnalyses, manualRoomsMap, manualColumnsMap, beamOverridesMap, manualMembersMap, derivedLevels, layerRoles, structure, openings, tanks, tankSizing, specs, allRooms, brands, finishCosts, rowOverrides, liveConcreteRate])

  function updateFloorMeta(floorKey, patch) {
    const idx = floorList.findIndex((f) => f.key === floorKey)
    const floor = floorList[idx] || { label: floorKey }
    setFloorMetaMap((prev) => ({
      ...prev,
      [floorKey]: {
        ...(prev[floorKey] || createDefaultFloorMeta(floor, idx)),
        ...patch,
      },
    }))
  }

  function handleAddFloor() {
    const nextIdx = floorList.length
    const ordinals = ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth']
    const label = ordinals[nextIdx] ? `${ordinals[nextIdx]} Floor` : `Floor ${nextIdx}`
    const newFloor = {
      key: `custom_${Date.now()}`,
      label,
      sectionCode: `F${nextIdx + 1}`,
      isBasement: false,
      isTopFloor: true,
      order: nextIdx,
      isCustom: true,
    }
    setCustomFloors((prev) => [
      ...prev.map((f) => ({ ...f, isTopFloor: false })),
      newFloor,
    ])
    // New floors explicitly start with hasStaircase=false (no carry-over bug!)
    setFloorMetaMap((prev) => ({
      ...prev,
      [newFloor.key]: createDefaultFloorMeta(newFloor, nextIdx),
    }))
    setActiveFloorKey(newFloor.key)
  }

  function handleRemoveCustomFloor(floorKey) {
    const floorObj = floorList.find((f) => f.key === floorKey)
    const label = floorObj?.label || 'this floor'
    if (typeof window !== 'undefined' && !window.confirm(`Remove "${label}" and all its uploaded drawings and markups?`)) {
      return
    }
    setCustomFloors((prev) => prev.filter((f) => f.key !== floorKey))
    setManualRoomsMap((prev) => {
      const next = { ...prev }
      delete next[floorKey]
      return next
    })
    setManualColumnsMap((prev) => {
      const next = { ...prev }
      delete next[floorKey]
      return next
    })
    setBeamOverridesMap((prev) => {
      const next = { ...prev }
      delete next[floorKey]
      return next
    })
    setManualMembersMap((prev) => {
      const next = { ...prev }
      delete next[floorKey]
      return next
    })
    setFloorTakeoffs((prev) => {
      const next = { ...prev }
      delete next[floorKey]
      saveStoredFloorTakeoffs(selectedProjectId, next)
      return next
    })
  }

  function handleAddRoom(room) {
    if (!activeFloor) return
    setManualRoomsMap((prev) => ({
      ...prev,
      [activeFloor.key]: [...(prev[activeFloor.key] || []), room],
    }))
    // Sync newly added non-terrace room to default flooring/paint group cleanly
    const isTerrace = Boolean(activeFloorMeta.isTerrace)
    if (!isTerrace && specs) {
      const roomUid = `${activeFloor.key}:${room.id}`
      setSpecs((prev) => {
        if (!prev) return prev
        const nextGroups = (prev.flooringGroups || []).map((g, gi) =>
          gi === 0 && !['Kitchen', 'Toilet / Bathroom', 'Balcony / Sitout'].includes(room.type)
            ? { ...g, roomIds: [...g.roomIds, roomUid] }
            : g,
        )
        const nextEmulsion = !['Toilet / Bathroom'].includes(room.type)
          ? [...(prev.emulsionRoomIds || []), roomUid]
          : prev.emulsionRoomIds || []
        return { ...prev, flooringGroups: nextGroups, emulsionRoomIds: nextEmulsion }
      })
    }
  }

  function handleRemoveRoom(roomId) {
    if (!activeFloor) return
    const roomUid = `${activeFloor.key}:${roomId}`
    setManualRoomsMap((prev) => ({
      ...prev,
      [activeFloor.key]: (prev[activeFloor.key] || []).filter((r) => r.id !== roomId),
    }))
    setSpecs((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        flooringGroups: (prev.flooringGroups || []).map((g) => ({
          ...g,
          roomIds: g.roomIds.filter((id) => id !== roomUid),
        })),
        emulsionRoomIds: (prev.emulsionRoomIds || []).filter((id) => id !== roomUid),
        enamelRoomIds: (prev.enamelRoomIds || []).filter((id) => id !== roomUid),
      }
    })
  }

  function handleAddColumn(col) {
    if (!activeFloor) return
    setManualColumnsMap((prev) => ({
      ...prev,
      [activeFloor.key]: [...(prev[activeFloor.key] || []), col],
    }))
  }

  function handleRemoveColumn(colId) {
    if (!activeFloor) return
    setManualColumnsMap((prev) => ({
      ...prev,
      [activeFloor.key]: (prev[activeFloor.key] || []).filter((c) => c.id !== colId),
    }))
  }

  function handleSetBeamOverride(overrideKey, overrideObj) {
    if (!activeFloor || !overrideKey) return
    setBeamOverridesMap((prev) => {
      const cur = { ...(prev[activeFloor.key] || {}) }
      if (!overrideObj) delete cur[overrideKey]
      else cur[overrideKey] = overrideObj
      return { ...prev, [activeFloor.key]: cur }
    })
  }

  function handleAddManualMember(member) {
    if (!activeFloor || !member) return
    setManualMembersMap((prev) => ({
      ...prev,
      [activeFloor.key]: [...(prev[activeFloor.key] || []), member],
    }))
  }

  function handleUpdateManualMember(memberId, patch) {
    if (!activeFloor || !memberId) return
    setManualMembersMap((prev) => ({
      ...prev,
      [activeFloor.key]: (prev[activeFloor.key] || []).map((m) =>
        m.id === memberId ? { ...m, ...patch } : m,
      ),
    }))
  }

  function handleDeleteManualMember(memberId) {
    if (!activeFloor || !memberId) return
    setManualMembersMap((prev) => ({
      ...prev,
      [activeFloor.key]: (prev[activeFloor.key] || []).filter((m) => m.id !== memberId),
    }))
  }

  function handleUndoManualMember() {
    if (!activeFloor) return
    setManualMembersMap((prev) => {
      const list = prev[activeFloor.key] || []
      if (!list.length) return prev
      return { ...prev, [activeFloor.key]: list.slice(0, -1) }
    })
  }

  function handleLaunchWizard(initialStep = 1, singleStep = false) {
    if (hasMissingColumns) {
      setError(`No columns detected on ${floorsMissingColumns.map((f) => f.label).join(', ')}. Upload a DXF file with columns before generating the BOQ.`)
      return
    }
    // Seed openings for any active non-terrace floor missing rows (preserves existing user edits!)
    const seeded = seedOpeningSchedule(floorList, floorMetaMap, combinedFloorAnalyses, manualRoomsMap)
    if (openings.length === 0) {
      setOpenings(seeded)
    } else {
      const coveredKeys = new Set(openings.map((o) => o.floorKey))
      const missingFloorOps = seeded.filter((o) => !coveredKeys.has(o.floorKey))
      if (missingFloorOps.length > 0) setOpenings((prev) => [...prev, ...missingFloorOps])
    }
    if (!tanks) {
      setTanks(createDefaultTankConfig(tankSizing))
    }
    if (!specs) {
      setSpecs(createDefaultSpecs(allRooms))
    }
    setWizardState({ open: true, step: initialStep, singleStep })
  }

  function commitFloorRename(floorKey) {
    const cleaned = renameDraft.trim()
    if (cleaned) {
      setFloorLabelOverrides((prev) => ({ ...prev, [floorKey]: cleaned }))
    }
    setRenamingFloorKey('')
    setRenameDraft('')
  }

  async function runAnalyzeForFloor({ file, wallHeight, profile, unitOverride = '', floorKey, mode }) {
    setError('')
    setGeneratedBoq(null)
    setPendingUpload(null)
    setPhase('grouping')

    const form = new FormData()
    form.append('file', file)
    form.append('wall_height_mm', wallHeight)
    form.append('profile_name', profile)
    if (unitOverride) form.append('unit_override', unitOverride)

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

  function handleAnalyzeRequest({ file, wallHeight, profile, unitOverride = '' }) {
    if (!activeFloor) return
    const existing = floorTakeoffs[activeFloor.key]
    if (existing?.files?.length) {
      setPendingUpload({
        file,
        wallHeight,
        profile,
        unitOverride,
        floorKey: activeFloor.key,
        floorLabel: activeFloor.label,
        existingFiles: existing.files,
      })
      return
    }
    void runAnalyzeForFloor({ file, wallHeight, profile, unitOverride, floorKey: activeFloor.key, mode: 'replace' })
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

  const fallbackCombinedResult = useMemo(() => {
    if (activeResult) return activeResult
    const firstUploaded = floorList.find((f) => Boolean(floorTakeoffs[f.key]?.combined))
    return firstUploaded ? floorTakeoffs[firstUploaded.key].combined : null
  }, [activeResult, floorList, floorTakeoffs])

  const stepStage = generatedBoq ? 3 : viewMode === 'final_boq' ? 3 : anyFloorReady ? 2 : 1
  const wallLenFactor = unitSystem === 'metric' ? 1 : M_TO_FT

  return (
    <div className="space-y-4">
      {/* Compact PlanOHub Header */}
      <section className="panel space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
              <FileUp size={12} className="text-[#f97316]" />{' '}
              {allowBoqGeneration ? 'Architect DXF-to-BOQ Pipeline' : 'Builder DXF Takeoff'}
            </span>
            <h1 className="mt-1.5 text-xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
              {allowBoqGeneration
                ? activeProject
                  ? `DXF Takeoff & BOQ Studio — ${activeProject.name}`
                  : 'DXF Takeoff & BOQ Studio'
                : activeProject
                  ? `DXF Takeoff — ${activeProject.name}`
                  : 'Upload DXF Drawing for Takeoff'}
            </h1>
          </div>

          {allowBoqGeneration ? (
            <div className="flex flex-wrap items-center gap-2">
              {anyFloorReady && viewMode === 'workspace' && (
                <button
                  type="button"
                  disabled={hasMissingColumns}
                  title={hasMissingColumns ? 'Add DXF or manual columns before generating BOQ' : undefined}
                  onClick={() => handleLaunchWizard(1, false)}
                  className="inline-flex min-h-[28px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3 py-1 text-xs font-bold text-white hover:bg-[#ea580c] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Sparkles size={13} /> Analyze Plan &amp; Configure BOQ
                </button>
              )}
              {selectedProjectId && (
                <Link to={`/architect/project/${selectedProjectId}`} className="posh-btn-ghost text-xs" style={{ textDecoration: 'none' }}>
                  <FolderOpen size={13} /> Project Overview
                </Link>
              )}
              <Link to="/architect/create" className="posh-btn-olive text-xs" style={{ textDecoration: 'none' }}>
                <Plus size={13} /> New Project
              </Link>
            </div>
          ) : null}
        </div>

        {allowBoqGeneration ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
            <WorkflowStepPill number="1" label="Floor DXF or Rooms" active={stepStage === 1} done={stepStage > 1} />
            <WorkflowStepPill number="2" label="5-Step Spec Wizard" active={stepStage === 2} done={stepStage > 2} />
            <WorkflowStepPill number="3" label="Final BOQ, BOM & Abstract" active={viewMode === 'final_boq'} done={Boolean(generatedBoq)} />
            <WorkflowStepPill number="4" label="Validate & Send to Builder" active={Boolean(generatedBoq)} done={false} />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
            <WorkflowStepPill number="1" label="Upload Floor DXFs" active={!anyFloorReady} done={anyFloorReady} />
            <WorkflowStepPill number="2" label="Review & Export Takeoff" active={anyFloorReady} done={false} />
          </div>
        )}

        {!routeProjectId && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-2.5 text-xs">
            <label className="font-medium text-ink/75">
              Active Project:
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                disabled={projectsLoading}
                className="ml-2 rounded-md border border-border bg-white px-2.5 py-1 text-xs text-ink"
              >
                {projects.length === 0 ? (
                  <option value="">
                    {projectsLoading ? 'Loading projects…' : 'No projects yet — create one in Projects'}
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

      {allowBoqGeneration && viewMode === 'workspace' && (
        <section className="panel flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
            BOQ Studio Setup
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => handleLaunchWizard(1, true)} className="posh-btn-ghost text-xs">
              1. Openings ({openings.length})
            </button>
            <button type="button" onClick={() => handleLaunchWizard(2, true)} className="posh-btn-ghost text-xs">
              2. Water Tanks &amp; Terrace
            </button>
            <button type="button" onClick={() => handleLaunchWizard(3, true)} className="posh-btn-ghost text-xs">
              3. Map Material Specs (8)
            </button>
            <button type="button" onClick={() => handleLaunchWizard(4, true)} className="posh-btn-ghost text-xs">
              4. Verify Brands ({activeBrandCount})
            </button>
            <button type="button" onClick={() => handleLaunchWizard(5, true)} className="posh-btn-ghost text-xs">
              5. Basic Cost of Finishes
            </button>
          </div>
        </section>
      )}

      {allowBoqGeneration && generatedBoq?.boq && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-5 py-3 text-xs text-emerald-900 shadow-sm">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 size={16} className="shrink-0 text-emerald-700" />
            <span>
              BOQ v{generatedBoq.boq.version_number} saved as <strong>Pending Architect Validation</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              navigate(
                `/architect/project/${generatedBoq.boq.project_id}/validate-boq?version=${generatedBoq.boq.version_number}`,
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            Proceed to Validate BOQ <ArrowRight size={14} />
          </button>
        </section>
      )}

      {/* FINAL BOQ DASHBOARD VIEW (BOM hidden for Architect per policy) */}
      {allowBoqGeneration && viewMode === 'final_boq' && boqStudioReport ? (
        <FinalBoqDashboard
          report={boqStudioReport}
          unitSystem={unitSystem}
          projectId={selectedProjectId}
          floorList={floorList}
          floor3DData={floor3DData}
          floorPlansByKey={floorPlansByKey}
          manualMembersByKey={manualMembersMap}
          rowOverrides={rowOverrides}
          setRowOverrides={setRowOverrides}
          onBackToWorkspace={() => setViewMode('workspace')}
          onOpenStep={(stepNum) => handleLaunchWizard(stepNum, true)}
          layerRoles={layerRoles}
          showBom={false}
          onBoqPublished={(res) => {
            setGeneratedBoq(res)
            if (res?.boq?.project_id) setSelectedProjectId(res.boq.project_id)
          }}
        />
      ) : (
        <>
          {/* Floor-wise Switcher + Add Floor + Per-Floor Structural Controls */}
          <section className="panel space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 size={16} className="text-[#f97316]" />
                <h2 className="text-sm font-bold text-[#1e293b]">Floors &amp; Geometry</h2>
                <span className="rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[11px] font-semibold text-[#475569]">
                  {uploadedFloorsCount} / {floorList.length} ready
                </span>
              </div>
              {allowBoqGeneration && (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={handleAddFloor} className="posh-btn-ghost text-xs">
                    <Plus size={12} /> Add Floor
                  </button>
                  <button
                    type="button"
                    disabled={!anyFloorReady || hasMissingColumns}
                    title={hasMissingColumns ? 'Columns required before generating BOQ' : undefined}
                    onClick={() => handleLaunchWizard(1, false)}
                    className="inline-flex min-h-[28px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3 py-1 text-xs font-bold text-white hover:bg-[#ea580c] disabled:opacity-40"
                  >
                    <Sparkles size={12} /> Analyze Plan
                  </button>
                </div>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {floorList.map((floor, idx) => {
                const entry = floorTakeoffs[floor.key]
                const rooms = manualRoomsMap[floor.key] || []
                const meta = floorMetaMap[floor.key] || createDefaultFloorMeta(floor, idx)
                const isSelected = activeFloor?.key === floor.key
                const fileCount = entry?.files?.length || 0
                const hasGeom = fileCount > 0 || rooms.length > 0

                return (
                  <div
                    key={floor.key}
                    className={`rounded-xl border p-2.5 transition-colors ${
                      isSelected
                        ? 'border-[#f97316] bg-orange-50/40 ring-1 ring-[#f97316]'
                        : hasGeom
                          ? 'border-emerald-200 bg-emerald-50/30'
                          : 'border-border bg-white'
                    }`}
                  >
                    {renamingFloorKey === floor.key ? (
                      <input
                        type="text"
                        autoFocus
                        aria-label={`Rename ${floor.label}`}
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => commitFloorRename(floor.key)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitFloorRename(floor.key)
                          if (e.key === 'Escape') {
                            setRenamingFloorKey('')
                            setRenameDraft('')
                          }
                        }}
                        className="w-full rounded border border-[#f97316] bg-white px-2 py-0.5 text-xs font-bold text-[#1e293b] focus:outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveFloorKey(floor.key)
                          setPendingUpload(null)
                          setError('')
                        }}
                        className="w-full text-left"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1e293b]">
                            <span className={`h-2 w-2 rounded-full ${hasGeom ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                            {floor.label}{meta.isTerrace ? ' (Terrace)' : ''}
                          </span>
                          <span className="rounded-full bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-bold text-[#475569]">
                            {fileCount > 0 ? `${fileCount} DXF` : rooms.length > 0 ? `${rooms.length} rm` : 'Empty'}
                          </span>
                        </div>
                      </button>
                    )}
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {allowBoqGeneration && renamingFloorKey !== floor.key && (
                        <button
                          type="button"
                          aria-label={`Rename ${floor.label}`}
                          onClick={() => {
                            setRenamingFloorKey(floor.key)
                            setRenameDraft(floor.label)
                          }}
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-[#64748b] hover:text-[#1e293b]"
                        >
                          <Pencil size={10} /> Rename
                        </button>
                      )}
                      {fileCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleClearFloor(floor.key)}
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-red-600 hover:underline"
                        >
                          <Trash2 size={10} /> Clear DXF
                        </button>
                      )}
                      {floor.isCustom && (
                        <button
                          type="button"
                          onClick={() => handleRemoveCustomFloor(floor.key)}
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-red-600 hover:underline"
                        >
                          Remove Floor
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Per-Floor Structural Parameters (Architect) */}
            {allowBoqGeneration && activeFloor && (
              <div className="grid gap-3 rounded-lg border border-border bg-[#f8fafc] p-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1e293b] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(activeFloorMeta.isTerrace)}
                    onChange={(e) => updateFloorMeta(activeFloor.key, { isTerrace: e.target.checked })}
                    className="accent-[#f97316]"
                  />
                  Terrace / Roof Floor
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1e293b] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(activeFloorMeta.hasStaircase)}
                    onChange={(e) => updateFloorMeta(activeFloor.key, { hasStaircase: e.target.checked })}
                    className="accent-[#f97316]"
                  />
                  Staircase in Plan
                </label>
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
                    Wall Height ({unitSystem === 'metric' ? 'm' : 'ft'})
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="1.5"
                    value={Number(((activeFloorMeta.wallHeightOverridden ? Number(activeFloorMeta.wallHeightM) : Number(levels.clearHeightM || activeFloorMeta.wallHeightM || 3.05)) * wallLenFactor).toFixed(2))}
                    onChange={(e) => {
                      const nextM = Math.max(1.5, Number(e.target.value) / wallLenFactor)
                      updateFloorMeta(activeFloor.key, {
                        wallHeightM: nextM,
                        wallHeightOverridden: true,
                      })
                    }}
                    className="num w-full rounded border border-border bg-white px-2 py-1 text-xs"
                  />
                </div>
                {activeFloor.key === lowestNonTerraceFloorKey ? (
                  <div>
                    <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
                      Plinth Height ({unitSystem === 'metric' ? 'm' : 'ft'})
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min="0"
                      value={Number(((activeFloorMeta.plinthHeightOverridden ? Number(activeFloorMeta.plinthHeightM) : Number(derivedLevels.plinthHeightM || 0.76)) * wallLenFactor).toFixed(2))}
                      onChange={(e) => {
                        const nextM = Math.max(0, Number(e.target.value) / wallLenFactor)
                        updateFloorMeta(activeFloor.key, {
                          plinthHeightM: nextM,
                          plinthHeightOverridden: true,
                        })
                        setLevels((prev) => ({
                          ...prev,
                          gfFflToFglM: Number(Math.max(0, nextM - Number(prev.fglToEglM || 0)).toFixed(4)),
                        }))
                      }}
                      className="num w-full rounded border border-border bg-white px-2 py-1 text-xs"
                    />
                  </div>
                ) : (
                  <div className="text-[11px] text-[#94a3b8]">Plinth height applies to Ground Floor</div>
                )}
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
                    Ext Wall (mm)
                  </label>
                  <input
                    type="number"
                    placeholder="Auto from DXF"
                    value={activeFloorMeta.extWallMm}
                    onChange={(e) => updateFloorMeta(activeFloor.key, { extWallMm: e.target.value })}
                    className="num w-full rounded border border-border bg-white px-2 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
                    Int Wall (mm)
                  </label>
                  <input
                    type="number"
                    placeholder="Auto from DXF"
                    value={activeFloorMeta.intWallMm}
                    onChange={(e) => updateFloorMeta(activeFloor.key, { intWallMm: e.target.value })}
                    className="num w-full rounded border border-border bg-white px-2 py-1 text-xs"
                  />
                </div>
              </div>
            )}

            {/* Feature Detection Badges */}
            {activeFloorFeatures && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-[#f8fafc] px-3 py-2">
                <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
                  Detected Features ({activeFloor?.label}):
                </span>
                {[
                  ['compound', 'Compound'],
                  ['gate', 'Gate'],
                  ['pool', 'Pool'],
                  ['landscape', 'Landscape'],
                  ['driveway', 'Driveway'],
                  ['counter', 'Counter'],
                  ['planter', 'Planter'],
                  ['staircase', 'Staircase'],
                ].map(([fk, lbl]) => {
                  const on = Boolean(activeFloorFeatures[fk])
                  return (
                    <span
                      key={fk}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        on
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-border bg-white text-[#94a3b8]'
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                      {lbl}
                    </span>
                  )
                })}
              </div>
            )}

            {/* Zero-Column BOQ Gate Notice */}
            {allowBoqGeneration && hasMissingColumns && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <AlertCircle size={15} className="mt-0.5 shrink-0 text-amber-700" />
                  <div>
                    <strong>Columns Required Before Generating BOQ:</strong> No columns detected on{' '}
                    <strong>{floorsMissingColumns.map((f) => f.label).join(', ')}</strong>. Please upload a DXF drawing that includes column entities.
                  </div>
                </div>
                {MANUAL_ROOM_BUILDER_ENABLED && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFloorKey(floorsMissingColumns[0].key)
                      setStudioTab('plan')
                      setInputMode('manual')
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-800"
                  >
                    <Plus size={12} /> Add Columns in Manual Room Builder
                  </button>
                )}
              </div>
            )}

            {/* Studio Workspace Tabs: Plan | Levels | Layers (Structure computed internally) */}
            {allowBoqGeneration && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                <div className="inline-flex flex-wrap rounded-lg border border-border bg-[#f8fafc] p-0.5">
                  {[
                    { id: 'plan', label: 'Plan', icon: LayoutGrid },
                    { id: 'levels', label: 'Levels (19)', icon: Ruler },
                    { id: 'layers', label: `Layers (${discoveredLayers.length})`, icon: Layers },
                  ].map((tab) => {
                    const Icon = tab.icon
                    const active = studioTab === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setStudioTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold ${
                          active ? 'bg-[#1e293b] text-white' : 'text-[#64748b] hover:text-[#1e293b]'
                        }`}
                      >
                        <Icon size={12} /> {tab.label}
                      </button>
                    )
                  })}
                </div>
                {studioTab === 'plan' && MANUAL_ROOM_BUILDER_ENABLED && (
                  <div className="inline-flex rounded-lg border border-border bg-[#f8fafc] p-0.5">
                    <button
                      type="button"
                      onClick={() => setInputMode('dxf')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold ${
                        inputMode === 'dxf' ? 'bg-[#f97316] text-white' : 'text-[#64748b] hover:text-[#1e293b]'
                      }`}
                    >
                      <FileUp size={12} /> CAD DXF Upload
                    </button>
                    <button
                      type="button"
                      onClick={() => setInputMode('manual')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold ${
                        inputMode === 'manual' ? 'bg-[#f97316] text-white' : 'text-[#64748b] hover:text-[#1e293b]'
                      }`}
                    >
                      <LayoutGrid size={12} /> Manual Room Builder
                    </button>
                  </div>
                )}
              </div>
            )}

            {allowBoqGeneration && studioTab === 'levels' && (
              <LevelsTabPanel
                levels={levels}
                onChangeLevels={(updater) => {
                  setLevels((prev) => {
                    const next = typeof updater === 'function' ? updater(prev) : updater
                    if (next.clearHeightM !== prev.clearHeightM) {
                      setFloorMetaMap((fm) => {
                        const copy = { ...fm }
                        for (const k of Object.keys(copy)) {
                          copy[k] = { ...copy[k], wallHeightOverridden: false, wallHeightM: next.clearHeightM }
                        }
                        return copy
                      })
                    }
                    if (next.fglToEglM !== prev.fglToEglM || next.gfFflToFglM !== prev.gfFflToFglM) {
                      setFloorMetaMap((fm) => {
                        const copy = { ...fm }
                        for (const k of Object.keys(copy)) {
                          copy[k] = { ...copy[k], plinthHeightOverridden: false }
                        }
                        return copy
                      })
                    }
                    return next
                  })
                }}
                unitSystem={unitSystem}
                openings={openings}
                structuralDesign={liveStructuralDesign}
              />
            )}
            {allowBoqGeneration && studioTab === 'layers' && (
              <LayersTabPanel
                discoveredLayers={discoveredLayers}
                layerRoles={layerRoles}
                highlightedLayer={highlightedLayer}
                onHighlightLayer={setHighlightedLayer}
                onSetLayerRole={(name, role) => setLayerRoles((p) => ({ ...p, [name]: role }))}
              />
            )}
          </section>

          {/* Add vs Replace Prompt */}
          {pendingUpload && (
            <section
              role="dialog"
              aria-modal="true"
              className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 shadow-md"
            >
              <div className="flex items-start gap-3">
                <AlertCircle size={18} className="mt-0.5 shrink-0 text-amber-700" />
                <div className="min-w-0 flex-1 space-y-2.5">
                  <h2 className="text-sm font-bold text-[#1e293b]">
                    {pendingUpload.floorLabel} already has a DXF plan uploaded
                  </h2>
                  <p className="text-xs text-[#475569]">
                    Existing: <strong>{pendingUpload.existingFiles.join(' + ')}</strong> · New: <strong>{pendingUpload.file.name}</strong>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void runAnalyzeForFloor({ ...pendingUpload, mode: 'add' })}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <Plus size={13} /> Add to Existing Plan
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAnalyzeForFloor({ ...pendingUpload, mode: 'replace' })}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#f97316] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#ea580c]"
                    >
                      <Replace size={13} /> Replace Existing Plan
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingUpload(null)}
                      className="posh-btn-ghost text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Active Input Mode (shown on Plan tab or for Builder) */}
          {(!allowBoqGeneration || studioTab === 'plan') && (
            !allowBoqGeneration && builderDxfAccess === false ? (
              <section className="panel space-y-3 border-2 border-amber-200 bg-amber-50/70 p-6">
                <div className="flex items-start gap-3">
                  <ShieldCheck size={20} className="mt-0.5 shrink-0 text-[#f97316]" />
                  <div className="space-y-1.5">
                    <h2 className="text-base font-extrabold text-[#1e293b]">
                      DXF Takeoff Is a Paid Add-On for Builders
                    </h2>
                    <p className="text-xs leading-relaxed text-[#475569]">
                      Your builder account does not currently have DXF Takeoff &amp; BBS access enabled.
                      Contact PlanOHub Admin to enable DXF Takeoff access for your account for a small fee.
                      Once enabled, refresh this page to start measuring DXF drawings immediately.
                    </p>
                    <div className="pt-1 flex flex-wrap gap-2">
                      <Link to="/builder" className="posh-btn-charcoal text-xs" style={{ textDecoration: 'none' }}>
                        Back to Builder Dashboard
                      </Link>
                    </div>
                  </div>
                </div>
              </section>
            ) : MANUAL_ROOM_BUILDER_ENABLED && inputMode === 'manual' && allowBoqGeneration ? (
              <ManualRoomBuilderPanel
                floorLabel={activeFloor?.label || 'Floor'}
                rooms={activeRooms}
                columns={activeManualColumns}
                unitSystem={unitSystem}
                onAddRoom={handleAddRoom}
                onRemoveRoom={handleRemoveRoom}
                onAddColumn={handleAddColumn}
                onRemoveColumn={handleRemoveColumn}
              />
            ) : (
              <UploadZone
                onAnalyze={handleAnalyzeRequest}
                phase={phase}
                error={error}
                selectedFloorLabel={activeFloor?.label || ''}
                hasExistingFloorPlan={Boolean(activeFloorEntry?.files?.length)}
                existingFileNames={activeFloorEntry?.files || []}
                resetKey={`${activeFloor?.key || ''}:${uploadResetCounter}`}
              />
            )
          )}

          {/* Side-by-Side 2D Plan & 3D Building Preview */}
          {(displayed2DPlan || floor3DData.length > 0) && (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
              <PlanView
                plan={displayed2DPlan}
                fileName={activeFloor?.label || 'floor-plan'}
                layerRoles={layerRoles}
                highlightedLayer={highlightedLayer}
                beams={activeFloorBeams}
                editable={allowBoqGeneration}
                beamOverrides={activeBeamOverrides}
                onSetBeamOverride={allowBoqGeneration ? handleSetBeamOverride : undefined}
                onSetLayerRole={allowBoqGeneration ? (name, role) => setLayerRoles((p) => ({ ...p, [name]: role })) : undefined}
                manualMembers={activeManualMembers}
                onAddManualMember={allowBoqGeneration ? handleAddManualMember : undefined}
                onUpdateManualMember={allowBoqGeneration ? handleUpdateManualMember : undefined}
                onDeleteManualMember={allowBoqGeneration ? handleDeleteManualMember : undefined}
                onUndoManualMember={allowBoqGeneration ? handleUndoManualMember : undefined}
                onLayerClick={(layerName) => {
                  setHighlightedLayer(layerName)
                }}
              />
              <Building3DView
                floors={floor3DData}
                levels={derivedLevels}
                structuralDesign={liveStructuralDesign}
                tanks={tanks || createDefaultTankConfig(tankSizing)}
                layerRoles={layerRoles}
              />
            </div>
          )}

          {/* Existing Full DXF Results Panel (preserved 100% for both Architect & Builder) */}
          {activeResult ? (
            <ResultsPanel
              result={activeResult}
              units={unitSystem}
              onUnitsChange={setUnitSystem}
              onRequirementsSaved={onRequirementsSaved}
              initialProjectId={selectedProjectId}
              activeFloorLabel={activeFloor?.label || ''}
              floorList={floorList}
              floorTakeoffs={floorTakeoffs}
              allowBoqGeneration={allowBoqGeneration}
              onBoqGenerated={(res) => {
                setGeneratedBoq(res)
                if (res?.boq?.project_id) setSelectedProjectId(res.boq.project_id)
              }}
            />
          ) : allowBoqGeneration && anyFloorReady && fallbackCombinedResult ? (
            <PushToBoqPanel
              result={fallbackCombinedResult}
              onRequirementsSaved={onRequirementsSaved}
              initialProjectId={selectedProjectId}
              activeFloorLabel={activeFloor?.label || ''}
              floorList={floorList}
              floorTakeoffs={floorTakeoffs}
              onBoqGenerated={(res) => {
                setGeneratedBoq(res)
                if (res?.boq?.project_id) setSelectedProjectId(res.boq.project_id)
              }}
            />
          ) : null}
        </>
      )}

      {/* 5-Step Guided BOQ Configuration Wizard */}
      {allowBoqGeneration && (
        <BoqStudioWizard
          open={wizardState.open}
          initialStep={wizardState.step}
          singleStepMode={wizardState.singleStep}
          unitSystem={unitSystem}
          allRooms={allRooms}
          floorList={floorList.filter((f) => !(floorMetaMap[f.key]?.isTerrace))}
          tankSizing={tankSizing}
          hasExplicitTerrace={hasExplicitTerrace}
          openings={openings}
          setOpenings={setOpenings}
          tanks={tanks || createDefaultTankConfig(tankSizing)}
          setTanks={(updater) =>
            setTanks((prev) => {
              const base = prev || createDefaultTankConfig(tankSizing)
              return typeof updater === 'function' ? updater(base) : updater
            })
          }
          specs={specs || createDefaultSpecs(allRooms)}
          setSpecs={(updater) =>
            setSpecs((prev) => {
              const base = prev || createDefaultSpecs(allRooms)
              return typeof updater === 'function' ? updater(base) : updater
            })
          }
          brands={brands}
          setBrands={setBrands}
          finishCosts={finishCosts}
          setFinishCosts={setFinishCosts}
          onClose={() => setWizardState((w) => ({ ...w, open: false }))}
          onComplete={() => {
            setWizardState((w) => ({ ...w, open: false }))
            setViewMode('final_boq')
          }}
        />
      )}
    </div>
  )
}
