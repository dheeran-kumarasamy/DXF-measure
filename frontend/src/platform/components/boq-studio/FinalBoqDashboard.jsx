import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  Box,
  Calculator,
  CheckCircle2,
  Download,
  Droplets,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Layers,
  Loader2,
  RotateCcw,
  Send,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react'
import { KpiCard } from '../ui/KpiCard'
import TableWrapper from '../TableWrapper'
import PlanView from '../../../components/PlanView.jsx'
import Building3DView from '../../../components/Building3DView.jsx'
import {
  convertQtyFromDisplayToMetric,
  convertQtyToDisplay,
  convertRateFromDisplayToMetric,
  formatGuidanceFromWizard,
  toPlanohubBoqItems,
  M2_TO_FT2,
  M3_TO_FT3,
  M_TO_FT,
} from '../../bridge/boqStudioEngine.js'
import { platformFetchJson, platformApiUrl } from '../../services/platformApi.js'

function fmtINR(value) {
  return `₹${Math.round(Number(value || 0)).toLocaleString('en-IN')}`
}

function convertRateToDisplay(ratePerMetric, metricUnit, unitSystem) {
  const r = Number(ratePerMetric || 0)
  if (unitSystem === 'metric') return r
  if (metricUnit === 'cum') return r / M3_TO_FT3
  if (metricUnit === 'sqm') return r / M2_TO_FT2
  if (metricUnit === 'rm') return r / M_TO_FT
  return r
}

export default function FinalBoqDashboard({
  report,
  unitSystem,
  projectId,
  floorList = [],
  floor3DData = [],
  floorPlansByKey = {},
  manualMembersByKey = {},
  rowOverrides,
  setRowOverrides,
  onBackToWorkspace,
  onOpenStep,
  layerRoles = {},
  showBom = false,
  onBoqPublished,
}) {
  const [activeTab, setActiveTab] = useState('boq') // 'boq' | 'detailed' | 'bom' | 'abstract'
  const [showPlanModal, setShowPlanModal] = useState(false)
  const [previewFloorKey, setPreviewFloorKey] = useState(floorList[0]?.key || '')
  const [exporting, setExporting] = useState('') // 'excel' | 'pdf' | ''
  const [exportError, setExportError] = useState('')
  const [pushBusy, setPushBusy] = useState(false)
  const [pushError, setPushError] = useState('')
  const [pushSuccess, setPushSuccess] = useState(null)

  const gstPctLabel = `GST (${Number(((report?.gstRate ?? 0.18) * 100).toFixed(2))}%)`

  useEffect(() => {
    const available = floorList.filter((f) => Boolean(floorPlansByKey[f.key]))
    if (available.length > 0 && !available.some((f) => f.key === previewFloorKey)) {
      setPreviewFloorKey(available[0].key)
    }
  }, [floorList, floorPlansByKey, previewFloorKey])

  useEffect(() => {
    if (!showBom && activeTab === 'bom') setActiveTab('boq')
  }, [showBom, activeTab])

  const groupedSections = useMemo(() => {
    const map = new Map()
    for (const row of report?.items || []) {
      if (!map.has(row.section)) map.set(row.section, [])
      map.get(row.section).push(row)
    }
    return [...map.entries()]
  }, [report])

  function buildExportPayload() {
    const guidance = formatGuidanceFromWizard(report)
    return {
      projectName: report.projectName,
      unitSystem,
      builtUpAreaM2: report.builtUpAreaM2,
      builtUpAreaSft: report.builtUpAreaSft,
      floorCount: report.floorCount,
      subTotal: report.subTotal,
      gstRate: report.gstRate,
      gstAmount: report.gstAmount,
      grandTotal: report.grandTotal,
      includeBom: Boolean(showBom),
      items: (report.items || []).map((row) => {
        const qConv = convertQtyToDisplay(row.qtyMetric, row.metricUnit, unitSystem)
        const rateDisp = convertRateToDisplay(row.ratePerMetric, row.metricUnit, unitSystem)
        return {
          slNo: row.slNo,
          section: row.section,
          floorLabel: row.floorLabel,
          heading: row.heading,
          description: row.description,
          unit: qConv.unit,
          qty: Number(qConv.qty.toFixed(2)),
          rate: Number(rateDisp.toFixed(2)),
          amount: row.amount,
          isEstimatedRebar: Boolean(row.isEstimatedRebar),
          formulaTrace: row.formulaTrace || '',
        }
      }),
      bom: (report.bom || []).map((m) => {
        const qConv = convertQtyToDisplay(m.qtyMetric, m.metricUnit, unitSystem)
        return {
          category: m.category,
          material: m.material,
          brand: m.brand,
          unit: qConv.unit,
          qty: Number(qConv.qty.toFixed(2)),
        }
      }),
      abstract: report.abstract || [],
      openings: report.openings || [],
      levels: report.levels || null,
      structuralDesign: report.structuralDesign || null,
      structuralSchedules: report.structuralSchedules || null,
      materialSpecification: guidance.materialSpecification,
      brandGuidance: guidance.brandGuidance,
    }
  }

  async function handleExport(format) {
    setExporting(format)
    setExportError('')
    try {
      const token = localStorage.getItem('token') || ''
      const res = await fetch(platformApiUrl(`/api/boq/export/${format}`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(buildExportPayload()),
      })
      if (!res.ok) {
        const text = await res.text()
        throw new Error(text || `Export failed (${res.status})`)
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const safeName = String(report.projectName || 'planohub-boq').replace(/[^a-zA-Z0-9_-]+/g, '_')
      a.href = url
      a.download = `${safeName}.${format === 'excel' ? 'xlsx' : 'pdf'}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      setExportError(err?.message || `Failed to export ${format.toUpperCase()}.`)
    } finally {
      setExporting('')
    }
  }

  async function handlePublishToProject() {
    if (!projectId) {
      setPushError('Select an active PlanOHub project at the top of the page before saving to BOQ.')
      return
    }
    setPushBusy(true)
    setPushError('')
    setPushSuccess(null)
    try {
      const guidance = formatGuidanceFromWizard(report)
      const payload = {
        items: toPlanohubBoqItems(report, unitSystem),
        validationStatus: 'pending_validation',
        sourceType: 'dxf_takeoff',
        fileName: `${report.projectName || 'Residential Building'} (BOQ Studio)`,
        materialSpecification: guidance.materialSpecification,
        brandGuidance: guidance.brandGuidance,
      }
      const res = await platformFetchJson(`/projects/${projectId}/items`, {
        method: 'POST',
        body: payload,
      })
      setPushSuccess(res)
      onBoqPublished?.(res)
    } catch (err) {
      setPushError(err?.message || 'Failed to publish BOQ version to project.')
    } finally {
      setPushBusy(false)
    }
  }

  function updateQty(row, rawValue) {
    const num = Math.max(0, Number(rawValue))
    if (!Number.isFinite(num)) return
    const qtyMetric = convertQtyFromDisplayToMetric(num, row.metricUnit, unitSystem)
    setRowOverrides((prev) => ({
      ...prev,
      [row.id]: { ...(prev[row.id] || {}), qtyMetric },
    }))
  }

  function updateRate(row, rawValue) {
    const num = Math.max(0, Number(rawValue))
    if (!Number.isFinite(num)) return
    const ratePerMetric = convertRateFromDisplayToMetric(num, row.metricUnit, unitSystem)
    setRowOverrides((prev) => ({
      ...prev,
      [row.id]: { ...(prev[row.id] || {}), ratePerMetric },
    }))
  }

  function updateDescription(row, text) {
    setRowOverrides((prev) => ({
      ...prev,
      [row.id]: { ...(prev[row.id] || {}), description: text },
    }))
  }

  function resetRow(rowId) {
    setRowOverrides((prev) => {
      const next = { ...prev }
      delete next[rowId]
      return next
    })
  }

  const areaValue =
    unitSystem === 'metric'
      ? `${report.builtUpAreaM2.toFixed(2)} sqm`
      : `${Math.round(report.builtUpAreaSft).toLocaleString('en-IN')} sft`

  const previewPlan = floorPlansByKey[previewFloorKey] || floorPlansByKey[Object.keys(floorPlansByKey)[0]] || null

  return (
    <div className="space-y-4">
      {/* Header & Quick Reopen Toolbar */}
      <section className="panel space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#f97316]">
              Final BOQ &amp; Consolidated BOM
            </div>
            <h2 className="text-lg font-extrabold text-[#1e293b]">
              {report.projectName}
            </h2>
            <p className="text-[11px] font-medium text-[#64748b]">
              {areaValue} · {report.floorCount} Floor(s) · Stored canonically in Metric — toggling ft-in ↔ m-mm preserves exact totals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={onBackToWorkspace} className="posh-btn-ghost text-xs">
              <ArrowLeft size={13} /> Edit Rooms / DXF
            </button>
            <button
              type="button"
              onClick={() => handleExport('excel')}
              disabled={exporting !== ''}
              className="posh-btn-ghost text-xs disabled:opacity-50"
            >
              {exporting === 'excel' ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
              Export Excel
            </button>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              disabled={exporting !== ''}
              className="posh-btn-charcoal text-xs disabled:opacity-50"
            >
              {exporting === 'pdf' ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />}
              Export PDF
            </button>
            <button
              type="button"
              onClick={handlePublishToProject}
              disabled={pushBusy || !projectId}
              title={!projectId ? 'Select a project first' : 'Save this BOQ version to your project for validation & bidding'}
              className="inline-flex min-h-[28px] items-center gap-1.5 rounded-lg bg-[#f97316] px-3 py-1 text-xs font-bold text-white hover:bg-[#ea580c] disabled:opacity-45"
            >
              {pushBusy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              Save to Project BOQ
            </button>
          </div>
        </div>

        {/* Report Tabs + Quick Modal Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
          <div className="inline-flex flex-wrap gap-1 rounded-lg border border-border bg-[#f8fafc] p-0.5">
            {[
              { id: 'boq', label: 'Final BOQ', icon: FileSpreadsheet },
              { id: 'detailed', label: 'Detailed Estimate', icon: Calculator },
              ...(showBom ? [{ id: 'bom', label: `Bill of Materials (${report.bom.length})`, icon: Layers }] : []),
              { id: 'abstract', label: 'Floor-wise Abstract', icon: IndianRupee },
            ].map((tab) => {
              const Icon = tab.icon
              const active = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                    active ? 'bg-[#1e293b] text-white' : 'text-[#475569] hover:text-[#1e293b]'
                  }`}
                >
                  <Icon size={12} /> {tab.label}
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => setShowPlanModal(true)} className="posh-btn-ghost text-xs">
              <Box size={12} /> Plan &amp; 3D
            </button>
            <button type="button" onClick={() => onOpenStep(1)} className="posh-btn-ghost text-xs">
              <Layers size={12} /> Openings
            </button>
            <button type="button" onClick={() => onOpenStep(2)} className="posh-btn-ghost text-xs">
              <Droplets size={12} /> Tanks
            </button>
            <button type="button" onClick={() => onOpenStep(3)} className="posh-btn-ghost text-xs">
              <ShieldCheck size={12} /> Specs
            </button>
            <button type="button" onClick={() => onOpenStep(4)} className="posh-btn-ghost text-xs">
              <Tag size={12} /> Brands
            </button>
            <button type="button" onClick={() => onOpenStep(5)} className="posh-btn-ghost text-xs">
              <IndianRupee size={12} /> Basic Costs
            </button>
          </div>
        </div>

        {exportError ? (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertCircle size={14} className="shrink-0" /> {exportError}
          </div>
        ) : null}
        {pushError ? (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            <AlertCircle size={14} className="shrink-0" /> {pushError}
          </div>
        ) : null}
        {pushSuccess?.boq ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            <CheckCircle2 size={14} className="shrink-0 text-emerald-700" />
            Saved as <strong>BOQ v{pushSuccess.boq.version_number}</strong> (Pending Architect Validation) with full material specs &amp; brand guidance.
          </div>
        ) : null}
      </section>

      {/* 4 Compact KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Total Built-Up Area" value={areaValue} hint={`${report.floorCount} active floor(s)`} compact />
        <KpiCard label="Sub Total (Excl. GST)" value={fmtINR(report.subTotal)} hint={`${report.items.length} BOQ line items`} compact />
        <KpiCard label={gstPctLabel} value={fmtINR(report.gstAmount)} hint="Indicative tax allowance" compact />
        <KpiCard
          label="Grand Total (Incl. GST)"
          value={fmtINR(report.grandTotal)}
          hint="All-inclusive composite estimate"
          accent="orange"
          compact
          className="border-l-4 border-l-[#f97316]"
        />
      </div>

      {/* Tab A: Final BOQ */}
      {activeTab === 'boq' && (
        <section className="panel overflow-hidden">
          <TableWrapper freezeFirstColumn={false}>
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="sticky top-0 z-10 bg-[#1e293b] text-[10px] font-bold uppercase tracking-wider text-white">
                <tr>
                  <th className="px-3 py-2.5">Sl.No</th>
                  <th className="px-3 py-2.5">Description &amp; Specification</th>
                  <th className="px-3 py-2.5">Floor</th>
                  <th className="px-3 py-2.5">Unit</th>
                  <th className="px-3 py-2.5 text-right">Quantity</th>
                  <th className="px-3 py-2.5 text-right">Rate (₹)</th>
                  <th className="px-3 py-2.5 text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {groupedSections.map(([sectionName, sectionRows]) => (
                  <React.Fragment key={sectionName}>
                    <tr className="bg-[#f1f5f9]">
                      <td colSpan={7} className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#1e293b]">
                        {sectionName}
                      </td>
                    </tr>
                    {sectionRows.map((row) => {
                      const qConv = convertQtyToDisplay(row.qtyMetric, row.metricUnit, unitSystem)
                      const rateDisp = convertRateToDisplay(row.ratePerMetric, row.metricUnit, unitSystem)
                      return (
                        <tr key={row.id} className="hover:bg-[#f8fafc]">
                          <td className="num px-3 py-2 font-semibold text-[#475569] whitespace-nowrap">
                            {row.slNo}
                            {row.isOverridden && (
                              <button
                                type="button"
                                onClick={() => resetRow(row.id)}
                                title="Reset to calculated value"
                                className="ml-1.5 inline-flex text-[#f97316] hover:text-[#ea580c]"
                              >
                                <RotateCcw size={11} />
                              </button>
                            )}
                          </td>
                          <td className="px-3 py-2 text-[#1e293b]">
                            <input
                              type="text"
                              aria-label={`${row.slNo} description`}
                              value={row.description}
                              onChange={(e) => updateDescription(row, e.target.value)}
                              className="w-full min-w-[260px] rounded border border-transparent bg-transparent px-1 py-0.5 text-xs hover:border-border focus:border-[#f97316] focus:bg-white focus:outline-none"
                            />
                            {row.isEstimatedRebar && (
                              <span className="mt-0.5 inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                Estimated (not BBS) — use BBS Schedule (DXF) for actual bar cutting
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-[#64748b] whitespace-nowrap">{row.floorLabel}</td>
                          <td className="num px-3 py-2 font-medium text-[#475569] whitespace-nowrap">{qConv.unit}</td>
                          <td className="px-3 py-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              aria-label={`${row.slNo} quantity`}
                              value={Number(qConv.qty.toFixed(2))}
                              onChange={(e) => updateQty(row, e.target.value)}
                              className="num w-24 rounded border border-border bg-white px-1.5 py-1 text-right text-xs focus:border-[#f97316] focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-2 text-right">
                            <input
                              type="number"
                              step="1"
                              min="0"
                              aria-label={`${row.slNo} rate`}
                              value={Number(rateDisp.toFixed(2))}
                              onChange={(e) => updateRate(row, e.target.value)}
                              className="num w-24 rounded border border-border bg-white px-1.5 py-1 text-right text-xs focus:border-[#f97316] focus:outline-none"
                            />
                          </td>
                          <td className="num px-3 py-2 text-right font-bold text-[#1e293b] whitespace-nowrap">
                            {fmtINR(row.amount)}
                          </td>
                        </tr>
                      )
                    })}
                  </React.Fragment>
                ))}
              </tbody>
              <tfoot className="bg-[#f8fafc] text-xs font-bold">
                <tr>
                  <td colSpan={6} className="px-3 py-2 text-right text-[#475569]">Sub Total (Excluding GST)</td>
                  <td className="num px-3 py-2 text-right text-[#1e293b]">{fmtINR(report.subTotal)}</td>
                </tr>
                <tr>
                  <td colSpan={6} className="px-3 py-2 text-right text-[#475569]">{gstPctLabel}</td>
                  <td className="num px-3 py-2 text-right text-[#1e293b]">{fmtINR(report.gstAmount)}</td>
                </tr>
                <tr className="bg-[#1e293b] text-white">
                  <td colSpan={6} className="px-3 py-2.5 text-right uppercase tracking-wider">Grand Total (Including GST)</td>
                  <td className="num px-3 py-2.5 text-right text-sm text-[#fdba74]">{fmtINR(report.grandTotal)}</td>
                </tr>
              </tfoot>
            </table>
          </TableWrapper>
        </section>
      )}

      {/* Tab: Detailed Estimate (Formula Trace) */}
      {activeTab === 'detailed' && (
        <section className="panel overflow-hidden">
          <div className="border-b border-border px-4 py-2.5 text-xs text-[#64748b]">
            Formula-trace measurement sheet across all active floors ({report.items.length} items). Stored canonically in Metric.
          </div>
          <TableWrapper freezeFirstColumn={false}>
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-[#1e293b] text-[10px] font-bold uppercase tracking-wider text-white">
                <tr>
                  <th className="px-3 py-2">Sl.No</th>
                  <th className="px-3 py-2">Section</th>
                  <th className="px-3 py-2">Item</th>
                  <th className="px-3 py-2">Formula / Calculation Basis</th>
                  <th className="px-3 py-2 text-right">Qty</th>
                  <th className="px-3 py-2">Unit</th>
                  <th className="px-3 py-2 text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {report.items.map((row) => {
                  const qConv = convertQtyToDisplay(row.qtyMetric, row.metricUnit, unitSystem)
                  return (
                    <tr key={`det-${row.id}`} className="hover:bg-[#f8fafc]">
                      <td className="num px-3 py-1.5 font-semibold text-[#475569]">{row.slNo}</td>
                      <td className="px-3 py-1.5 text-[#64748b] whitespace-nowrap">{row.section}</td>
                      <td className="px-3 py-1.5 text-[#1e293b]">
                        <div>{row.description}</div>
                        {row.isEstimatedRebar && (
                          <span className="mt-0.5 inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            Estimated (not BBS) — use BBS Schedule (DXF) for actual bar cutting
                          </span>
                        )}
                      </td>
                      <td className="num px-3 py-1.5 text-[11px] text-[#0284c7]">{row.formulaTrace || '—'}</td>
                      <td className="num px-3 py-1.5 text-right font-bold">{qConv.qty.toFixed(2)}</td>
                      <td className="num px-3 py-1.5 text-[#475569]">{qConv.unit}</td>
                      <td className="num px-3 py-1.5 text-right font-bold">{fmtINR(row.amount)}</td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot className="bg-[#f8fafc] text-xs font-bold">
                <tr>
                  <td colSpan={6} className="px-3 py-2 text-right text-[#475569]">Sub Total (Excluding GST)</td>
                  <td className="num px-3 py-2 text-right text-[#1e293b]">{fmtINR(report.subTotal)}</td>
                </tr>
                <tr>
                  <td colSpan={6} className="px-3 py-2 text-right text-[#475569]">{gstPctLabel}</td>
                  <td className="num px-3 py-2 text-right text-[#1e293b]">{fmtINR(report.gstAmount)}</td>
                </tr>
                <tr className="bg-[#1e293b] text-white">
                  <td colSpan={6} className="px-3 py-2.5 text-right uppercase tracking-wider">Grand Total (Including GST)</td>
                  <td className="num px-3 py-2.5 text-right text-sm text-[#fdba74]">{fmtINR(report.grandTotal)}</td>
                </tr>
              </tfoot>
            </table>
          </TableWrapper>
        </section>
      )}

      {/* Tab B: Complete Consolidated BOM (Builder only) */}
      {showBom && activeTab === 'bom' && (
        <section className="panel overflow-hidden">
          <div className="border-b border-border px-4 py-2.5 text-xs text-[#64748b]">
            Consolidated material procurement breakdown across all active floors ({report.bom.length} materials).
          </div>
          <TableWrapper>
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="bg-[#1e293b] text-[10px] font-bold uppercase tracking-wider text-white">
                <tr>
                  <th className="px-3 py-2.5">#</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Material</th>
                  <th className="px-3 py-2.5">Preferred Brand / Spec</th>
                  <th className="px-3 py-2.5 text-right">Estimated Quantity</th>
                  <th className="px-3 py-2.5">Unit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {report.bom.map((m, idx) => {
                  const qConv = convertQtyToDisplay(m.qtyMetric, m.metricUnit, unitSystem)
                  return (
                    <tr key={`${m.category}-${m.material}`} className="hover:bg-[#f8fafc]">
                      <td className="num px-3 py-2 text-[#64748b]">{idx + 1}</td>
                      <td className="px-3 py-2 font-semibold text-[#475569]">{m.category}</td>
                      <td className="px-3 py-2 font-medium text-[#1e293b]">{m.material}</td>
                      <td className="px-3 py-2 text-[#64748b]">{m.brand}</td>
                      <td className="num px-3 py-2 text-right font-bold text-[#1e293b]">
                        {qConv.qty.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </td>
                      <td className="num px-3 py-2 text-[#475569]">{qConv.unit}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrapper>
        </section>
      )}

      {/* Tab C: Floor-wise Abstract Summary */}
      {activeTab === 'abstract' && (
        <section className="panel overflow-hidden">
          <TableWrapper freezeFirstColumn={false}>
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-[#1e293b] text-[10px] font-bold uppercase tracking-wider text-white">
                <tr>
                  <th className="px-3 py-2.5">Section / Floor</th>
                  <th className="px-3 py-2.5 text-right">Amount (₹)</th>
                  <th className="px-3 py-2.5 text-right">Share (%)</th>
                  <th className="px-3 py-2.5 w-44">Visual Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {report.abstract.map((row) => (
                  <tr key={row.section} className="hover:bg-[#f8fafc]">
                    <td className="px-3 py-2 font-semibold text-[#1e293b]">{row.section}</td>
                    <td className="num px-3 py-2 text-right font-bold text-[#1e293b]">{fmtINR(row.amount)}</td>
                    <td className="num px-3 py-2 text-right text-[#475569]">{row.sharePct.toFixed(1)}%</td>
                    <td className="px-3 py-2">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                        <div className="h-full rounded-full bg-[#f97316]" style={{ width: `${Math.min(100, row.sharePct)}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-[#f8fafc] text-xs font-bold">
                <tr>
                  <td className="px-3 py-2 text-[#475569]">Sub Total (Excluding GST)</td>
                  <td className="num px-3 py-2 text-right text-[#1e293b]">{fmtINR(report.subTotal)}</td>
                  <td className="num px-3 py-2 text-right text-[#475569]">100.0%</td>
                  <td />
                </tr>
                <tr>
                  <td className="px-3 py-2 text-[#475569]">{gstPctLabel}</td>
                  <td className="num px-3 py-2 text-right text-[#1e293b]">{fmtINR(report.gstAmount)}</td>
                  <td colSpan={2} />
                </tr>
                <tr className="bg-[#1e293b] text-white">
                  <td className="px-3 py-2.5 uppercase tracking-wider">Grand Total (Including GST)</td>
                  <td className="num px-3 py-2.5 text-right text-sm text-[#fdba74]">{fmtINR(report.grandTotal)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </TableWrapper>
        </section>
      )}

      {/* Full Plan & 3D Preview Modal (retains ALL layer toggles & Explode Floors!) */}
      {showPlanModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Floor Plan and 3D Model Preview"
        >
          <div className="panel flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden bg-white shadow-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-extrabold text-[#1e293b]">Floor Plan &amp; 3D Model Preview</span>
                {floorList.filter((f) => Boolean(floorPlansByKey[f.key])).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setPreviewFloorKey(f.key)}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      previewFloorKey === f.key
                        ? 'bg-[#f97316] text-white'
                        : 'bg-[#f1f5f9] text-[#475569] hover:text-[#1e293b]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowPlanModal(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-[#475569] hover:text-[#1e293b]"
              >
                <X size={14} /> Close Preview
              </button>
            </div>
            <div className="grid flex-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
              <PlanView
                plan={previewPlan}
                fileName={report.projectName}
                layerRoles={layerRoles}
                beams={report.beamFramingByFloor?.[previewFloorKey] || null}
                manualMembers={manualMembersByKey[previewFloorKey] || []}
              />
              <Building3DView
                floors={floor3DData}
                levels={report.levels}
                structuralDesign={report.structuralDesign}
                tanks={report.tanks}
                layerRoles={layerRoles}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
