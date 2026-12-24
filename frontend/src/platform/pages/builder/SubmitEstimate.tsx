import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  History,
  RefreshCw,
  X,
} from "lucide-react";
import { apiUrl } from "../../services/api";
import { formatINR } from "../../services/currency";
import { formatDate, formatTime } from "../../services/dateTime";
import TableWrapper from "../../components/TableWrapper";
import { boqSourceLegend, getBoqSourceTone } from "../../styles/boqSourceColors";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill, type StatusPillVariant } from "../../components/ui/StatusPill";

interface Estimate {
  estimate_id: string;
  project_id: string;
  boq_version_number?: number | null;
  project_name: string;
  project_block_name?: string | null;
  architect_designer_org_name?: string | null;
  revision_id: string;
  revision_number: number;
  revision_count?: number;
  grand_total: number;
  submitted_at: string;
  notes?: string | null;
  margin_percent?: number;
  latest_review_status?: "commented" | "changes_requested" | "approved" | null;
  latest_review_comment?: string | null;
}

function estimateProjectLabel(
  estimate: Pick<Estimate, "project_name" | "project_block_name" | "boq_version_number">
): string {
  const projectName = String(estimate.project_name || "").trim();
  const blockName = String(estimate.project_block_name || "").trim();
  const baseLabel = blockName ? `${projectName} - ${blockName}` : projectName;
  const rawVersion = Number(estimate.boq_version_number);
  const hasVersion = Number.isFinite(rawVersion) && rawVersion > 0;
  return hasVersion ? `${baseLabel} (BOQ v${rawVersion})` : baseLabel;
}

function reviewStatusVariant(status?: string | null): StatusPillVariant {
  if (status === "approved") return "success";
  if (status === "changes_requested") return "warning";
  if (status === "commented") return "accent";
  return "neutral";
}

function formatReviewStatus(status?: string | null) {
  if (!status) return "Awaiting review";
  if (status === "changes_requested") return "Changes requested";
  if (status === "approved") return "Approved";
  if (status === "commented") return "Commented";
  return status;
}

export default function SubmitEstimate({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate();
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState<any | null>(null);
  const [selectedEstimateId, setSelectedEstimateId] = useState<string>("");
  const [selectedRevision, setSelectedRevision] = useState<any | null>(null);
  const [selectedNoteOverlay, setSelectedNoteOverlay] = useState<{ title: string; note: string } | null>(null);

  useEffect(() => {
    fetchSubmittedEstimates();
  }, []);

  useEffect(() => {
    if (!selectedRevision) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedRevision(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedRevision]);

  useEffect(() => {
    if (!selectedNoteOverlay) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedNoteOverlay(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedNoteOverlay]);

  async function fetchSubmittedEstimates() {
    setLoading(true);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(apiUrl("/api/builder/submitted-estimates"), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) throw new Error("Failed to fetch submitted estimates");

      const data = await response.json();
      setEstimates(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error("Fetch submitted estimates error:", error);
      setEstimates([]);
    } finally {
      setLoading(false);
    }
  }

  async function fetchEstimateHistory(estimateId: string) {
    setHistoryLoading(true);
    setSelectedEstimateId(estimateId);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(
        apiUrl(`/api/builder/submitted-estimates/${estimateId}/history`),
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (!response.ok) throw new Error("Failed to fetch estimate history");
      const data = await response.json();
      setSelectedHistory(data);
    } catch (error) {
      console.error("Fetch estimate history error:", error);
      setSelectedHistory(null);
    } finally {
      setHistoryLoading(false);
    }
  }

  function parseSnapshot(snapshot: any) {
    if (!snapshot) return [];
    if (Array.isArray(snapshot)) return snapshot;
    if (typeof snapshot === "string") {
      try {
        const parsed = JSON.parse(snapshot);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  function renderDateTime(value?: string | null) {
    if (!value) return "-";
    const datePart = formatDate(value);
    const timePart = formatTime(value);
    if (datePart === "-" || timePart === "-") return "-";
    return (
      <div className="leading-snug whitespace-nowrap">
        <div className="font-semibold text-[#1e293b]">{datePart}</div>
        <div className="text-xs text-[#64748b]">{timePart}</div>
      </div>
    );
  }

  function renderNotesCell(note: string | null | undefined, title: string) {
    const text = String(note || "").trim();
    if (!text) {
      return <span className="text-[#64748b]">-</span>;
    }

    return (
      <div className="space-y-1.5 min-w-[200px]">
        <p className="text-[13.5px] leading-relaxed text-[#1e293b] whitespace-pre-wrap break-words">
          {text}
        </p>
        {text.length > 140 ? (
          <button
            type="button"
            onClick={() => setSelectedNoteOverlay({ title, note: text })}
            className="text-xs font-semibold text-[#1e293b] underline decoration-[#A8AE8A] underline-offset-2 hover:text-[#788054]"
          >
            Open in reader view
          </button>
        ) : null}
      </div>
    );
  }

  const totalEstimates = estimates.length;
  const pendingCount = estimates.filter((estimate) => !estimate.latest_review_status).length;
  const changeRequestedCount = estimates.filter(
    (estimate) => estimate.latest_review_status === "changes_requested"
  ).length;
  const approvedCount = estimates.filter(
    (estimate) => estimate.latest_review_status === "approved"
  ).length;
  const selectedEstimate =
    estimates.find((estimate) => estimate.estimate_id === selectedEstimateId) || null;

  return (
    <div className={`builder-theme space-y-4 ${embedded ? "" : "w-full"}`}>
      {/* Workspace Hero Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Builder Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Submitted Estimates
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Track architect feedback, compare revision history, and reopen any project to submit an updated tender.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-charcoal"
            onClick={fetchSubmittedEstimates}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <button
            type="button"
            className="posh-btn-olive"
            onClick={() => navigate("/builder/apply-pricing")}
          >
            <ClipboardCheck size={15} />
            Estimate Project
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Total Submissions"
          value={totalEstimates}
          icon={<FileSpreadsheet size={16} />}
        />
        <KpiCard
          label="Awaiting Review"
          value={pendingCount}
          accent="orange"
          icon={<Clock size={16} />}
        />
        <KpiCard
          label="Changes Requested"
          value={changeRequestedCount}
          accent="warning"
          icon={<AlertCircle size={16} />}
        />
        <KpiCard
          label="Approved"
          value={approvedCount}
          accent="success"
          icon={<CheckCircle2 size={16} />}
        />
      </div>

      {/* Submissions Table Panel */}
      <div className="panel p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
            Tender Submission Log ({estimates.length})
          </h2>
          <p className="mt-0.5 text-sm font-medium text-[#64748b]">
            Full project names, architect comments, and builder notes are shown without truncation.
          </p>
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm font-medium text-[#64748b]">
            Loading submitted estimates...
          </div>
        ) : estimates.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] p-8 text-center space-y-3">
            <p className="text-sm font-medium text-[#64748b]">
              No submitted estimates found yet.
            </p>
            <button
              type="button"
              className="posh-btn-olive"
              onClick={() => navigate("/builder/apply-pricing")}
            >
              <ClipboardCheck size={15} />
              Estimate Project
            </button>
          </div>
        ) : (
          <TableWrapper freezeHeader freezeFirstColumn={false} stickyHeaderTop={0} style={{ marginBottom: 0 }}>
            <table className="w-full min-w-[1160px] text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-3 min-w-[200px]">Project</th>
                  <th className="px-4 py-3 min-w-[160px]">Architect / Org</th>
                  <th className="px-4 py-3 min-w-[150px]">Review Status</th>
                  <th className="px-4 py-3 min-w-[200px]">Latest Architect Comment</th>
                  <th className="num-header px-4 py-3 min-w-[96px]">Margin %</th>
                  <th className="amount-header px-4 py-3 min-w-[140px]">Grand Total</th>
                  <th className="px-4 py-3 min-w-[130px]">Submitted At</th>
                  <th className="px-4 py-3 min-w-[210px]">Notes</th>
                  <th className="px-4 py-3 min-w-[190px]">Actions</th>
                </tr>
              </thead>
              <tbody>
                {estimates.map((estimate, idx) => (
                  <tr
                    key={estimate.revision_id || estimate.estimate_id}
                    className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}
                  >
                    <td className="px-4 py-3 text-[13.5px] font-semibold leading-relaxed text-[#1e293b]">
                      {estimateProjectLabel(estimate)}
                    </td>
                    <td className="px-4 py-3 text-[13.5px] leading-relaxed text-[#1e293b]">
                      {estimate.architect_designer_org_name || "-"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill variant={reviewStatusVariant(estimate.latest_review_status)}>
                        {formatReviewStatus(estimate.latest_review_status)}
                      </StatusPill>
                    </td>
                    <td className="px-4 py-3 text-[13.5px] leading-relaxed text-[#1e293b]">
                      {estimate.latest_review_comment || "-"}
                    </td>
                    <td className="num-cell px-4 py-3 text-[13.5px] text-[#1e293b] whitespace-nowrap">
                      {Number(estimate.margin_percent || 0)}%
                    </td>
                    <td className="amount-cell px-4 py-3 text-[13.5px] font-bold text-[#1e293b] whitespace-nowrap">
                      {formatINR(estimate.grand_total || 0, {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 2,
                      })}
                    </td>
                    <td className="px-4 py-3 text-[13.5px]">
                      {renderDateTime(estimate.submitted_at)}
                    </td>
                    <td className="px-4 py-3">
                      {renderNotesCell(
                        estimate.notes,
                        `${estimateProjectLabel(estimate)} - Notes`
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="posh-btn-olive !min-h-[34px] !px-3 text-xs"
                          onClick={() =>
                            navigate(
                              `/builder/apply-pricing?projectId=${encodeURIComponent(estimate.project_id)}${
                                estimate.boq_version_number
                                  ? `&version=${estimate.boq_version_number}`
                                  : ""
                              }`
                            )
                          }
                        >
                          View
                        </button>
                        <button
                          type="button"
                          className="posh-btn-charcoal !min-h-[34px] !px-3 text-xs"
                          onClick={() => fetchEstimateHistory(estimate.estimate_id)}
                        >
                          <History size={13} />
                          History
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrapper>
        )}
      </div>

      {/* Resubmission History Panel */}
      {selectedEstimateId && (
        <div className="panel border-l-4 border-l-[#A8AE8A] p-5 sm:p-6 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between border-b border-[#1e293b]/10 pb-3.5">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                Revision Audit Trail
              </div>
              <h2 className="mt-1 text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                Resubmission History
                {selectedEstimate ? ` — ${estimateProjectLabel(selectedEstimate)}` : ""}
              </h2>
              {selectedEstimate?.architect_designer_org_name ? (
                <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                  Architect / Designer Org: {selectedEstimate.architect_designer_org_name}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedEstimateId("");
                setSelectedHistory(null);
              }}
              className="posh-btn-ghost !min-h-[36px] !px-3 text-xs w-fit"
            >
              <X size={14} />
              Close History
            </button>
          </div>

          {historyLoading ? (
            <p className="text-sm font-medium text-[#64748b]">Loading history...</p>
          ) : !selectedHistory ? (
            <p className="text-sm font-medium text-[#64748b]">No history available.</p>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill variant="neutral">
                  Total revisions: {selectedHistory.revisionCount || 0}
                </StatusPill>
              </div>

              <TableWrapper freezeHeader freezeFirstColumn={false} stickyHeaderTop={0} style={{ marginBottom: 0 }}>
                <table className="w-full min-w-[680px] text-sm">
                  <thead>
                    <tr>
                      <th className="px-4 py-3">Revision</th>
                      <th className="amount-header px-4 py-3">Grand Total</th>
                      <th className="px-4 py-3">Submitted At</th>
                      <th className="px-4 py-3">Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selectedHistory.revisions || []).map((revision: any, idx: number) => (
                      <tr key={revision.revision_id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setSelectedRevision(revision)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 -mx-1.5 font-semibold text-[#1e293b] transition-colors hover:bg-[#A8AE8A]/15 hover:text-[#f97316] cursor-pointer"
                          >
                            Rev {revision.revision_number}
                          </button>
                        </td>
                        <td className="amount-cell px-4 py-3 font-semibold text-[#1e293b] whitespace-nowrap">
                          {formatINR(revision.grand_total || 0, {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                        <td className="px-4 py-3">{renderDateTime(revision.submitted_at)}</td>
                        <td className="px-4 py-3 text-[13.5px] leading-relaxed text-[#1e293b] whitespace-pre-wrap break-words">
                          {revision.notes || "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrapper>

              {(selectedHistory.reviews || []).length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-base font-bold text-[#1e293b]">Architect Feedback Trail</h3>
                  <TableWrapper freezeHeader freezeFirstColumn={false} stickyHeaderTop={0} style={{ marginBottom: 0 }}>
                    <table className="w-full min-w-[680px] text-sm">
                      <thead>
                        <tr>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">Comment</th>
                          <th className="px-4 py-3">Revision Ref</th>
                          <th className="px-4 py-3">At</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedHistory.reviews.map((review: any, idx: number) => (
                          <tr key={review.id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}>
                            <td className="px-4 py-3">
                              <StatusPill variant={reviewStatusVariant(review.status)}>
                                {formatReviewStatus(review.status)}
                              </StatusPill>
                            </td>
                            <td className="px-4 py-3 text-[13.5px] leading-relaxed text-[#1e293b]">
                              {review.comment || "-"}
                            </td>
                            <td className="px-4 py-3 text-[13px] font-mono text-[#64748b] break-all">
                              {review.revision_id || "-"}
                            </td>
                            <td className="px-4 py-3">{renderDateTime(review.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrapper>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Revision Details Modal */}
      {selectedRevision && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedRevision(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="panel max-h-[90vh] w-full max-w-6xl overflow-auto p-5 sm:p-6 shadow-elevated space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#1e293b]/10 pb-3.5">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                  Submitted Snapshot
                </div>
                <h3 className="mt-1 text-xl font-bold text-[#1e293b]">
                  Revision Details — Rev {selectedRevision.revision_number}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close revision details"
                onClick={() => setSelectedRevision(null)}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 sm:grid-cols-3 text-sm">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">Grand Total</div>
                <div className="mt-1 text-lg font-extrabold tabular-mono text-[#1e293b]">
                  {formatINR(selectedRevision.grand_total || 0, {
                    minimumFractionDigits: 0,
                    maximumFractionDigits: 2,
                  })}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">Submitted At</div>
                <div className="mt-1">{renderDateTime(selectedRevision.submitted_at)}</div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">Notes</div>
                <div className="mt-1 text-[13.5px] leading-relaxed text-[#1e293b] whitespace-pre-wrap break-words">
                  {selectedRevision.notes || "-"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#64748b]">
                BOQ Source:
              </span>
              <span
                className="rounded-full px-2.5 py-1 text-xs font-semibold"
                style={{
                  background: boqSourceLegend.architectAdditional.badgeBg,
                  color: boqSourceLegend.architectAdditional.badgeText,
                }}
              >
                {boqSourceLegend.architectAdditional.label}
              </span>
              <span
                className="rounded-full px-2.5 py-1 text-xs font-semibold"
                style={{
                  background: boqSourceLegend.builderAdditional.badgeBg,
                  color: boqSourceLegend.builderAdditional.badgeText,
                }}
              >
                {boqSourceLegend.builderAdditional.label}
              </span>
            </div>

            <TableWrapper
              freezeHeader
              freezeFirstColumn={false}
              stickyHeaderTop={0}
              style={{
                maxHeight: "calc(100vh - 340px)",
                overflowY: "auto",
                overscrollBehavior: "contain",
                marginBottom: 0,
              }}
            >
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr>
                    <th className="num-header px-4 py-3 w-[64px]">#</th>
                    <th className="px-4 py-3 min-w-[300px]">Item Description</th>
                    <th className="num-header px-4 py-3">Qty</th>
                    <th className="px-4 py-3">UOM</th>
                    <th className="amount-header px-4 py-3">Rate</th>
                    <th className="amount-header px-4 py-3">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {parseSnapshot(selectedRevision.pricing_snapshot).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-sm text-[#64748b]">
                        No line-item snapshot found for this revision.
                      </td>
                    </tr>
                  ) : (
                    parseSnapshot(selectedRevision.pricing_snapshot).map((item: any, idx: number) => {
                      const qty = Number(item.qty ?? item.Qty ?? 0);
                      const rate = Number(item.rate ?? item.Rate ?? 0);
                      const total = Number(item.total ?? qty * rate);
                      const name = item.item ?? item.Item ?? item.description ?? "-";
                      const uom = item.uom ?? item.UOM ?? item.unit ?? "-";
                      const source = String(
                        item.lineItemOrigin ?? item.line_item_origin ?? item.source ?? ""
                      )
                        .trim()
                        .toLowerCase();
                      const sourceTone = getBoqSourceTone(source);

                      return (
                        <tr
                          key={`${name}-${idx}`}
                          style={sourceTone ? { backgroundColor: sourceTone.rowBg } : undefined}
                          className={!sourceTone ? (idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]") : undefined}
                        >
                          <td className="num-cell px-4 py-3 text-[13.5px] text-[#64748b]">{idx + 1}</td>
                          <td className="px-4 py-3 text-[13.5px] leading-relaxed text-[#1e293b]">
                            <span>{name}</span>
                            {sourceTone ? (
                              <span
                                className="ml-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                style={{
                                  background: sourceTone.badgeBg,
                                  color: sourceTone.badgeText,
                                }}
                              >
                                {sourceTone.label}
                              </span>
                            ) : null}
                          </td>
                          <td className="num-cell px-4 py-3 text-[13.5px] text-[#1e293b] whitespace-nowrap">
                            {qty}
                          </td>
                          <td className="px-4 py-3 text-[13.5px] text-[#64748b]">{uom}</td>
                          <td className="amount-cell px-4 py-3 text-[13.5px] text-[#1e293b] whitespace-nowrap">
                            {formatINR(rate, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                          </td>
                          <td className="amount-cell px-4 py-3 text-[13.5px] font-semibold text-[#1e293b] whitespace-nowrap">
                            {formatINR(total, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </TableWrapper>
          </div>
        </div>
      )}

      {/* Full Notes Modal */}
      {selectedNoteOverlay && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedNoteOverlay(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="panel max-h-[85vh] w-full max-w-2xl overflow-auto p-5 sm:p-6 shadow-elevated space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#1e293b]/10 pb-3">
              <h3 className="text-lg font-bold text-[#1e293b]">{selectedNoteOverlay.title}</h3>
              <button
                type="button"
                aria-label="Close notes overlay"
                onClick={() => setSelectedNoteOverlay(null)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
              >
                <X size={16} />
              </button>
            </div>
            <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 text-sm leading-relaxed text-[#1e293b] whitespace-pre-wrap break-words">
              {selectedNoteOverlay.note}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
