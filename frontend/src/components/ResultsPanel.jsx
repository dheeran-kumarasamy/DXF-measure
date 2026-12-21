import React, { useState } from 'react'
import { Download, ShieldCheck } from 'lucide-react'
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
}) {
  // One authoritative geometry report (flat schema). Defensive fallback for the
  // older nested {geometry} shape.
  const r = result.geometry || result
  const fileName = result.file || r.file
  const scheduleSource = r.schedule?.source
  const [selectedEntityId, setSelectedEntityId] = useState(null)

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
          <h2 className="num text-sm text-ink/70">{fileName}</h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink/40">
            <span className="inline-flex items-center gap-1 rounded-full bg-blueprint/10 px-2 py-0.5 font-medium text-blueprint">
              <ShieldCheck size={12} /> Geometry-driven (authoritative)
            </span>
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

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-5 lg:order-1">
          <LegendCard legend={r.legend || []} legendStatus={r.legend_status} />
          <WallTable
            walls={r.walls || []}
            units={units}
            selectedRunId={selectedEntityId?.startsWith('R') ? selectedEntityId : null}
            onSelectRun={setSelectedEntityId}
          />
          <ColumnsTable
            columns={r.columns || []}
            units={units}
            selectedColumnId={selectedEntityId?.startsWith('C') ? selectedEntityId : null}
            onSelectColumn={setSelectedEntityId}
          />
          <OpeningsTable
            openings={r.openings || []}
            units={units}
            selectedOpeningId={selectedEntityId?.startsWith('O') ? selectedEntityId : null}
            onSelectOpening={setSelectedEntityId}
          />
          <VolumeCard
            volume={r.volume || {}}
            api={r.api || {}}
            wallHeightDisplay={r.wall_height_display}
            units={units}
          />
          <ComparisonTable analysisResult={result} />
          <PushToBoqPanel
            result={result}
            onRequirementsSaved={onRequirementsSaved}
            initialProjectId={initialProjectId}
            onBoqGenerated={onBoqGenerated}
          />
        </div>
        <div className="lg:sticky lg:top-4 lg:order-2">
          <PlanView
            plan={r.plan}
            fileName={fileName}
            selectedEntityId={selectedEntityId}
            onClearSelection={() => setSelectedEntityId(null)}
          />
        </div>
      </div>
    </section>
  )
}
