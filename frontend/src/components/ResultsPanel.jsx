import React, { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Download, Eye, EyeOff, Maximize2, Minimize2, ShieldCheck, X } from 'lucide-react'
import LegendCard from './LegendCard.jsx'
import WallTable from './WallTable.jsx'
import ColumnsTable from './ColumnsTable.jsx'
import OpeningsTable from './OpeningsTable.jsx'
import VolumeCard from './VolumeCard.jsx'
import ReconciliationCard from './ReconciliationCard.jsx'
import PlanView from './PlanView.jsx'
import UnitToggle from './UnitToggle.jsx'
import ComparisonTable from './ComparisonTable.jsx'
import PushToBoqPanel from '../platform/bridge/PushToBoqPanel.jsx'
import { downloadMeasurementExcel } from '../excelExport.js'

export default function ResultsPanel({
  result,
  units,
  onUnitsChange,
  onRequirementsSaved,
  initialProjectId = '',
  onBoqGenerated,
  activeFloorLabel = '',
  floorList = [],
  floorTakeoffs = null,
  allowBoqGeneration = true,
}) {
  // One authoritative geometry report (flat schema). Defensive fallback for the
  // older nested {geometry} shape.
  const r = result.geometry || result
  const fileName = result.file || r.file
  const scheduleSource = r.schedule?.source
  const [selectedEntityId, setSelectedEntityId] = useState(null)
  const [showDrawing, setShowDrawing] = useState(false)
  const [showWalls, setShowWalls] = useState(false)
  const [showColumns, setShowColumns] = useState(false)
  const [fullPageSection, setFullPageSection] = useState(null) // 'drawing' | 'walls' | 'columns' | null

  useEffect(() => {
    if (!fullPageSection) return undefined
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setFullPageSection(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [fullPageSection])

  function handleSelectEntity(id) {
    setSelectedEntityId(id)
    if (id) setShowDrawing(true)
  }

  function downloadJson() {
    const blob = new Blob([JSON.stringify(result, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${(fileName || 'measurement').replace(/\.dxf$/i, '')}.measurement.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  function downloadExcel() {
    downloadMeasurementExcel(result)
  }

  return (
    <section className="mt-8 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="num text-sm text-ink/70">
            {activeFloorLabel ? <strong className="mr-2 text-ink">{activeFloorLabel} ·</strong> : null}
            {fileName}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink/40">
            <span className="inline-flex items-center gap-1 rounded-full bg-blueprint/10 px-2 py-0.5 font-medium text-blueprint">
              <ShieldCheck size={12} /> Geometry-driven (authoritative)
            </span>
            {r.combined_count > 1 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                Combined from {r.combined_count} DXF plans
              </span>
            )}
            <span>source units: {r.source_units}</span>
            {scheduleSource && <span>· schedule: {scheduleSource}</span>}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <UnitToggle value={units} onChange={onUnitsChange} />
          <button
            onClick={downloadExcel}
            className="flex items-center gap-2 rounded-md border border-border bg-white px-3 py-1.5 text-sm font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
          >
            <Download size={15} /> Download Excel
          </button>
          <button
            onClick={downloadJson}
            className="flex items-center gap-2 rounded-md border border-border bg-white px-3 py-1.5 text-sm font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
          >
            <Download size={15} /> Download JSON
          </button>
        </div>
      </div>

      <ReconciliationCard
        warnings={r.reconciliation_warnings || []}
        schedule={r.schedule_reconciliation}
        vision={r.reconciliation}
        units={units}
      />

      {!showDrawing && (
        <div className="flex items-center justify-between rounded-xl border border-border bg-white px-5 py-3 shadow-sm">
          <button
            type="button"
            onClick={() => setShowDrawing(true)}
            className="flex items-center gap-2 text-left text-sm font-semibold text-ink transition-colors hover:text-blueprint"
            aria-expanded={false}
          >
            <ChevronRight size={16} className="text-ink/50" />
            <span>SVG Floor Plan Drawing</span>
            <span className="text-xs font-normal text-ink/45">· Minimised</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFullPageSection('drawing')}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
              title="Open SVG Floor Plan Drawing in full page"
            >
              <Maximize2 size={13} /> Full Page
            </button>
            <button
              type="button"
              onClick={() => setShowDrawing(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
            >
              <Eye size={14} /> Show Drawing
            </button>
          </div>
        </div>
      )}

      <div className={showDrawing ? 'grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_420px]' : ''}>
        <div className={showDrawing ? 'space-y-5 lg:order-1' : 'space-y-5'}>
          <LegendCard legend={r.legend || []} legendStatus={r.legend_status} />
          {!showWalls ? (
            <div className="flex items-center justify-between rounded-xl border border-border bg-white px-5 py-3 shadow-sm">
              <button
                type="button"
                onClick={() => setShowWalls(true)}
                className="flex items-center gap-2 text-left text-sm font-semibold text-ink transition-colors hover:text-blueprint"
                aria-expanded={false}
              >
                <ChevronRight size={16} className="text-ink/50" />
                <span>Walls by material</span>
                <span className="text-xs font-normal text-ink/45">· {(r.walls || []).length} runs · Minimised</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFullPageSection('walls')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                  title="Open Walls by material in full page"
                >
                  <Maximize2 size={13} /> Full Page
                </button>
                <button
                  type="button"
                  onClick={() => setShowWalls(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                >
                  <Eye size={14} /> Show Walls
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
                <button
                  type="button"
                  onClick={() => setShowWalls(false)}
                  className="flex items-center gap-1.5 text-sm font-semibold text-ink transition-colors hover:text-blueprint"
                  aria-expanded={true}
                >
                  <ChevronDown size={16} className="text-ink/50" />
                  <span>Walls by material</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFullPageSection('walls')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                  >
                    <Maximize2 size={13} /> Full Page
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWalls(false)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                  >
                    <EyeOff size={13} /> Hide Walls
                  </button>
                </div>
              </div>
              <WallTable
                walls={r.walls || []}
                units={units}
                selectedRunId={selectedEntityId?.startsWith('R') ? selectedEntityId : null}
                onSelectRun={handleSelectEntity}
              />
            </div>
          )}

          {!showColumns ? (
            <div className="flex items-center justify-between rounded-xl border border-border bg-white px-5 py-3 shadow-sm">
              <button
                type="button"
                onClick={() => setShowColumns(true)}
                className="flex items-center gap-2 text-left text-sm font-semibold text-ink transition-colors hover:text-blueprint"
                aria-expanded={false}
              >
                <ChevronRight size={16} className="text-ink/50" />
                <span>Columns</span>
                <span className="text-xs font-normal text-ink/45">· {(r.columns || []).length} columns · Minimised</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFullPageSection('columns')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                  title="Open Columns in full page"
                >
                  <Maximize2 size={13} /> Full Page
                </button>
                <button
                  type="button"
                  onClick={() => setShowColumns(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                >
                  <Eye size={14} /> Show Columns
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
                <button
                  type="button"
                  onClick={() => setShowColumns(false)}
                  className="flex items-center gap-1.5 text-sm font-semibold text-ink transition-colors hover:text-blueprint"
                  aria-expanded={true}
                >
                  <ChevronDown size={16} className="text-ink/50" />
                  <span>Columns</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFullPageSection('columns')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                  >
                    <Maximize2 size={13} /> Full Page
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowColumns(false)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                  >
                    <EyeOff size={13} /> Hide Columns
                  </button>
                </div>
              </div>
              <ColumnsTable
                columns={r.columns || []}
                units={units}
                selectedColumnId={selectedEntityId?.startsWith('C') ? selectedEntityId : null}
                onSelectColumn={handleSelectEntity}
              />
            </div>
          )}
          <OpeningsTable
            openings={r.openings || []}
            units={units}
            selectedOpeningId={selectedEntityId?.startsWith('O') ? selectedEntityId : null}
            onSelectOpening={handleSelectEntity}
          />
          <VolumeCard
            volume={r.volume || {}}
            api={r.api || {}}
            wallHeightDisplay={r.wall_height_display}
            units={units}
          />
          <ComparisonTable analysisResult={result} />
          {allowBoqGeneration ? (
            <PushToBoqPanel
              result={result}
              onRequirementsSaved={onRequirementsSaved}
              initialProjectId={initialProjectId}
              onBoqGenerated={onBoqGenerated}
              activeFloorLabel={activeFloorLabel}
              floorList={floorList}
              floorTakeoffs={floorTakeoffs}
            />
          ) : null}
        </div>
        {showDrawing && (
          <div className="space-y-2 lg:sticky lg:top-4 lg:order-2">
            <div className="flex items-center justify-between rounded-xl border border-border bg-white px-4 py-2.5 shadow-sm">
              <button
                type="button"
                onClick={() => setShowDrawing(false)}
                className="flex items-center gap-1.5 text-sm font-semibold text-ink transition-colors hover:text-blueprint"
                aria-expanded={true}
              >
                <ChevronDown size={16} className="text-ink/50" />
                <span>SVG Floor Plan Drawing</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFullPageSection('drawing')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                >
                  <Maximize2 size={13} /> Full Page
                </button>
                <button
                  type="button"
                  onClick={() => setShowDrawing(false)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                >
                  <EyeOff size={13} /> Hide Drawing
                </button>
              </div>
            </div>
            <PlanView
              plan={r.plan}
              fileName={fileName}
              selectedEntityId={selectedEntityId}
              onClearSelection={() => setSelectedEntityId(null)}
            />
          </div>
        )}
      </div>

      {fullPageSection ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex flex-col bg-slate-900/60 p-3 sm:p-5 backdrop-blur-[1px]"
          onClick={() => setFullPageSection(null)}
        >
          <div
            className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border bg-[#f8fafc] px-4 py-3">
              <h3 className="text-base font-bold text-[#1e293b]">
                {fullPageSection === 'drawing'
                  ? 'SVG Floor Plan Drawing'
                  : fullPageSection === 'walls'
                    ? 'Walls by material'
                    : 'Columns'}
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFullPageSection(null)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-blueprint hover:text-blueprint"
                >
                  <Minimize2 size={14} /> Exit Full Page
                </button>
                <button
                  type="button"
                  aria-label="Close full page view"
                  onClick={() => setFullPageSection(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-white text-ink/70 hover:text-ink"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4 sm:p-5">
              {fullPageSection === 'drawing' ? (
                <PlanView
                  plan={r.plan}
                  fileName={fileName}
                  selectedEntityId={selectedEntityId}
                  onClearSelection={() => setSelectedEntityId(null)}
                />
              ) : fullPageSection === 'walls' ? (
                <WallTable
                  walls={r.walls || []}
                  units={units}
                  selectedRunId={selectedEntityId?.startsWith('R') ? selectedEntityId : null}
                  onSelectRun={handleSelectEntity}
                />
              ) : (
                <ColumnsTable
                  columns={r.columns || []}
                  units={units}
                  selectedColumnId={selectedEntityId?.startsWith('C') ? selectedEntityId : null}
                  onSelectColumn={handleSelectEntity}
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
