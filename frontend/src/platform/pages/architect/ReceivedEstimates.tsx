import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  MessageSquare,
  Scale,
  TrendingDown,
} from "lucide-react";
import { apiUrl } from "../../services/api";
import { formatINR } from "../../services/currency";
import { formatDate, formatTime } from "../../services/dateTime";
import { boqSourceLegend, getBoqSourceTone } from "../../styles/boqSourceColors";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill, type StatusPillVariant } from "../../components/ui/StatusPill";

interface Estimate {
  estimate_id: string;
  boq_version_number?: number | null;
  status?: string | null;
  revision_id?: string | null;
  revision_number?: number | null;
  revision_count?: number;
  builder_name: string;
  basic_material_cost?: number | null;
  grand_total: number | null;
  submitted_at: string;
  pricing_snapshot?: any;
  notes?: string | null;
  latest_review_status?: "commented" | "changes_requested" | "approved" | null;
  latest_review_comment?: string | null;
}

interface Project {
  id: string;
  name: string;
  block_name?: string | null;
}

interface BoqVersion {
  version: number;
  id: string;
}

function projectLabel(project: Project): string {
  const name = String(project.name || "").trim();
  const blockName = String(project.block_name || "").trim();
  return blockName ? `${name} - ${blockName}` : name;
}

function reviewStatusPillVariant(status?: string | null, estimateStatus?: string | null): StatusPillVariant {
  if (estimateStatus === "awarded" || status === "approved") return "success";
  if (status === "changes_requested") return "warning";
  if (status === "commented") return "accent";
  return "neutral";
}

export default function ReceivedEstimates() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [projects, setProjects] = useState<Project[]>([]);
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [selectedForCompare, setSelectedForCompare] = useState<string[]>([]);
  const [selectedEstimate, setSelectedEstimate] = useState<Estimate | null>(null);
  const [historyData, setHistoryData] = useState<any | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [boqVersions, setBoqVersions] = useState<BoqVersion[]>([]);
  const [boqLoading, setBoqLoading] = useState(false);
  const [selectedBoqVersion, setSelectedBoqVersion] = useState<string>("");
  const [reviewComment, setReviewComment] = useState("");
  const [reviewLoading, setReviewLoading] = useState(false);
  const [awardLoading, setAwardLoading] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const token = localStorage.getItem("token") || "";

  useEffect(() => {
    if (!token) return;
    fetchProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedProjectId || !token) return;
    fetchBoqVersions(selectedProjectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId || !token) return;
    fetchEstimates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProjectId, selectedBoqVersion]);

  async function fetchProjects() {
    try {
      const res = await fetch(apiUrl("/projects"), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to load projects");
      const data = await res.json();
      setProjects(data);
      const requestedProjectId = searchParams.get("projectId") || "";
      const matchedProject = data.find((project: Project) => project.id === requestedProjectId);
      if (matchedProject) {
        setSelectedProjectId(matchedProject.id);
      } else if (data.length > 0) {
        setSelectedProjectId(data[0].id);
      }
      setLoading(false);
    } catch (err) {
      console.error("Load projects error:", err);
      setLoading(false);
    }
  }

  async function fetchEstimates() {
    if (!selectedProjectId) return;
    try {
      const qs = new URLSearchParams();
      if (selectedBoqVersion) {
        qs.set("boqVersion", selectedBoqVersion);
      }
      const path = qs.toString()
        ? `/projects/${selectedProjectId}/estimates?${qs.toString()}`
        : `/projects/${selectedProjectId}/estimates`;

      const res = await fetch(apiUrl(path), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to load estimates");
      const data = await res.json();
      setEstimates(Array.isArray(data) ? data : []);
      setSelectedForCompare([]);
      setSelectedEstimate(null);
    } catch (err) {
      console.error("Load estimates error:", err);
    }
  }

  async function fetchBoqVersions(projectId: string) {
    try {
      setBoqLoading(true);
      const res = await fetch(apiUrl(`/api/boq/${projectId}/versions`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to load BOQ versions");

      const data = await res.json();
      const versions = Array.isArray(data?.versions) ? (data.versions as BoqVersion[]) : [];
      setBoqVersions(versions);

      const queryVersion = String(searchParams.get("boqVersion") || searchParams.get("version") || "").trim();
      if (queryVersion && versions.some((v) => String(v.version) === queryVersion)) {
        setSelectedBoqVersion(queryVersion);
        return;
      }

      // Default to All BOQ Versions so submitted estimates (including legacy unversioned ones) always show.
      setSelectedBoqVersion("");
    } catch (err) {
      console.error("Load BOQ versions error:", err);
      setBoqVersions([]);
      setSelectedBoqVersion("");
    } finally {
      setBoqLoading(false);
    }
  }

  function toggleCompareSelection(estimateId: string) {
    setSelectedForCompare((prev) =>
      prev.includes(estimateId) ? prev.filter((id) => id !== estimateId) : [...prev, estimateId]
    );
  }

  function toggleEstimateReview(estimate: Estimate) {
    if (selectedEstimate?.estimate_id === estimate.estimate_id) {
      setSelectedEstimate(null);
      setHistoryData(null);
      setReviewComment("");
      return;
    }

    setSelectedEstimate(estimate);
    setReviewComment(estimate.latest_review_comment || "");
    fetchEstimateHistory(estimate.estimate_id);
  }

  async function fetchEstimateHistory(estimateId: string) {
    if (!selectedProjectId) return;
    setHistoryLoading(true);
    try {
      const res = await fetch(
        apiUrl(`/projects/${selectedProjectId}/estimates/${estimateId}/history`),
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error("Failed to load estimate history");
      const data = await res.json();
      setHistoryData(data);
    } catch (err) {
      console.error("Load estimate history error:", err);
      setHistoryData(null);
    } finally {
      setHistoryLoading(false);
    }
  }

  async function submitReview(status: "commented" | "changes_requested" | "approved") {
    if (!selectedEstimate || !selectedProjectId) return;
    if ((status === "commented" || status === "changes_requested") && !reviewComment.trim()) {
      alert("Please enter a comment");
      return;
    }

    setReviewLoading(true);
    try {
      const res = await fetch(
        apiUrl(`/projects/${selectedProjectId}/estimates/${selectedEstimate.estimate_id}/review`),
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            status,
            comment: reviewComment,
            revisionId: selectedEstimate.revision_id || null,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to submit review");

      setReviewComment("");
      await fetchEstimates();
      await fetchEstimateHistory(selectedEstimate.estimate_id);
      alert(status === "approved" ? "Estimate approved" : "Review feedback sent to builder");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to submit review");
    } finally {
      setReviewLoading(false);
    }
  }

  async function awardProjectToEstimate() {
    if (!selectedEstimate || !selectedProjectId || !selectedEstimate.revision_id) {
      alert("This estimate does not have a valid submitted revision to award");
      return;
    }

    const confirmed = window.confirm("Award this project to the selected builder submission?");
    if (!confirmed) return;

    setAwardLoading(true);
    try {
      const res = await fetch(apiUrl(`/projects/${selectedProjectId}/award`), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ estimateRevisionId: selectedEstimate.revision_id }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Failed to award project");

      await fetchEstimates();
      await fetchEstimateHistory(selectedEstimate.estimate_id);
      alert("Project awarded successfully");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to award project");
    } finally {
      setAwardLoading(false);
    }
  }

  function formatReviewStatus(status?: string | null) {
    if (!status) return "Awaiting review";
    if (status === "changes_requested") return "Changes requested";
    if (status === "approved") return "Approved";
    if (status === "commented") return "Commented";
    return status;
  }

  function parseJson(value: any) {
    if (!value) return null;
    if (typeof value === "object") return value;
    if (typeof value === "string") {
      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    }
    return null;
  }

  function getPricingItems(estimate: Estimate) {
    const snapshot = parseJson(estimate.pricing_snapshot);
    return Array.isArray(snapshot) ? snapshot : [];
  }

  function getGrandTotal(estimate: Estimate) {
    return Number(estimate.grand_total ?? 0);
  }

  function renderDateTime(value?: string | null) {
    if (!value) return "—";
    const datePart = formatDate(value);
    const timePart = formatTime(value);
    if (datePart === "-" || timePart === "-") return "—";
    return (
      <span className="inline-flex flex-col leading-snug tabular-mono">
        <span className="text-[13px] font-medium text-[#1e293b]">{datePart}</span>
        <span className="text-[11px] font-medium text-[#64748b]">{timePart}</span>
      </span>
    );
  }

  const lowest =
    estimates.length > 0 ? Math.min(...estimates.map((e) => getGrandTotal(e))) : null;

  const awardedCount = useMemo(
    () => estimates.filter((e) => e.status === "awarded").length,
    [estimates]
  );

  const selectedComparisonEstimates = estimates.filter((estimate) =>
    selectedForCompare.includes(estimate.estimate_id)
  );

  const builderHeaders = selectedComparisonEstimates.map(
    (estimate) => `${estimate.builder_name} (Rev ${estimate.revision_number || 1})`
  );

  const comparisonItemsByName = selectedComparisonEstimates.reduce(
    (acc, estimate) => {
      const builderKey = `${estimate.builder_name} (Rev ${estimate.revision_number || 1})`;
      const items = getPricingItems(estimate);

      for (const item of items) {
        const name = String(item.item ?? item.Item ?? item.description ?? "Unnamed item").trim() || "Unnamed item";
        const qty = Number(item.qty ?? item.Qty ?? 0);
        const rate = Number(item.rate ?? item.Rate ?? 0);
        const total = Number(item.total ?? qty * rate);

        if (!acc[name]) acc[name] = {};
        acc[name][builderKey] = total;
      }

      return acc;
    },
    {} as Record<string, Record<string, number>>
  );

  return (
    <div className="architect-theme space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Architect Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Received Builder Estimates
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Review line-item pricing snapshots, compare multiple submissions side by side, request revisions, and approve or award bids.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-charcoal !min-h-[40px] !px-4 text-sm"
            onClick={() =>
              navigate(
                selectedProjectId
                  ? `/architect/comparison?projectId=${encodeURIComponent(selectedProjectId)}`
                  : "/architect/comparison"
              )
            }
          >
            <Scale size={15} />
            Bid Ranking &amp; Award
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Received Bids" value={estimates.length} accent="default" icon={<FileSpreadsheet size={16} />} />
        <KpiCard label="Selected to Compare" value={selectedForCompare.length} accent="olive" icon={<Scale size={16} />} />
        <KpiCard
          label="Lowest Grand Total"
          value={
            lowest != null
              ? formatINR(lowest, { minimumFractionDigits: 0, maximumFractionDigits: 0 })
              : "—"
          }
          accent="success"
          icon={<TrendingDown size={16} />}
        />
        <KpiCard label="Awarded Bids" value={awardedCount} accent="orange" icon={<Award size={16} />} />
      </div>

      {/* Project & BOQ Version Selection */}
      <section className="panel p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="received-project-select"
              className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
            >
              Select Project
            </label>
            <select
              id="received-project-select"
              value={selectedProjectId}
              onChange={(e) => {
                setSelectedProjectId(e.target.value);
                setBoqVersions([]);
                setSelectedBoqVersion("");
                setSelectedEstimate(null);
              }}
              className="posh-input"
            >
              <option value="">-- Select a Project --</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectLabel(p)}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="received-version-select"
              className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
            >
              BOQ Version Filter
            </label>
            <select
              id="received-version-select"
              value={selectedBoqVersion}
              disabled={!selectedProjectId || boqLoading || boqVersions.length === 0}
              onChange={(e) => {
                setSelectedBoqVersion(e.target.value);
                setSelectedEstimate(null);
              }}
              className="posh-input"
            >
              <option value="">All BOQ Versions</option>
              {boqVersions
                .slice()
                .sort((a, b) => Number(b.version) - Number(a.version))
                .map((v) => (
                  <option key={v.id} value={String(v.version)}>
                    BOQ v{v.version}
                  </option>
                ))}
            </select>
          </div>
        </div>
      </section>

      {/* Submissions Table */}
      <section className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Builder Submissions
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Select two or more estimates to compare them line item by line item below.
            </p>
          </div>
          <StatusPill variant={estimates.length > 0 ? "accent" : "neutral"}>
            {estimates.length} Submission{estimates.length === 1 ? "" : "s"}
          </StatusPill>
        </div>

        {loading ? (
          <div className="py-8 text-center text-sm font-medium text-[#64748b]">
            Loading projects...
          </div>
        ) : estimates.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] px-4 py-8 text-center text-sm font-medium text-[#64748b]">
            {selectedBoqVersion
              ? `No estimates submitted yet for BOQ v${selectedBoqVersion}.`
              : "No estimates submitted yet for this project."}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] w-20">Compare</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Builder</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">BOQ</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Basic Material Cost</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Grand Total</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Status</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Submitted At</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/10">
                {estimates.map((e, index) => {
                  const isLowest = getGrandTotal(e) === lowest;
                  const isSelected = selectedEstimate?.estimate_id === e.estimate_id;
                  return (
                    <tr
                      key={e.estimate_id || `${e.builder_name}-${e.submitted_at}-${index}`}
                      className={
                        isSelected
                          ? "bg-[#f1f5f9]"
                          : index % 2 === 0
                            ? "bg-white"
                            : "bg-[#f8fafc]/60"
                      }
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 cursor-pointer"
                          checked={selectedForCompare.includes(e.estimate_id)}
                          onChange={() => toggleCompareSelection(e.estimate_id)}
                        />
                      </td>
                      <td className="px-4 py-3 text-sm font-semibold text-[#1e293b] break-words">
                        {e.builder_name}
                      </td>
                      <td className="px-4 py-3 text-sm font-medium tabular-mono text-[#475569]">
                        {e.boq_version_number ? `v${e.boq_version_number}` : "Latest"}
                      </td>
                      <td className="px-4 py-3 text-sm font-medium tabular-mono text-[#475569] text-right">
                        {e.basic_material_cost != null
                          ? formatINR(e.basic_material_cost, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                          : "—"}
                      </td>
                      <td
                        className={`px-4 py-3 text-sm tabular-mono text-right ${
                          isLowest ? "font-extrabold text-[#16a34a]" : "font-semibold text-[#1e293b]"
                        }`}
                      >
                        {formatINR(getGrandTotal(e), { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill variant={reviewStatusPillVariant(e.latest_review_status, e.status)}>
                          {e.status === "awarded" ? "Awarded" : formatReviewStatus(e.latest_review_status)}
                        </StatusPill>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{renderDateTime(e.submitted_at)}</td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          className={
                            isSelected
                              ? "posh-btn-charcoal !min-h-[34px] !px-3.5 text-xs whitespace-nowrap"
                              : "posh-btn-olive !min-h-[34px] !px-3.5 text-xs whitespace-nowrap"
                          }
                          onClick={() => toggleEstimateReview(e)}
                        >
                          {isSelected ? "Close Review" : "Review"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Side-by-Side Line-Item Comparison */}
      {selectedComparisonEstimates.length >= 2 && (
        <section className="panel p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                Side-by-Side Comparison ({selectedComparisonEstimates.length} Selected)
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Compare builder totals and line-item pricing directly across selected submissions.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
            <table className="w-full min-w-[520px] border-collapse text-left">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Builder</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Grand Total</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Submitted At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/10">
                {selectedComparisonEstimates.map((estimate, idx) => (
                  <tr key={estimate.estimate_id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                    <td className="px-4 py-3 text-sm font-semibold text-[#1e293b]">{estimate.builder_name}</td>
                    <td className="px-4 py-3 text-sm font-bold tabular-mono text-[#1e293b] text-right">
                      {formatINR(getGrandTotal(estimate), { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{renderDateTime(estimate.submitted_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
            <table className="w-full min-w-[640px] border-collapse text-left">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">BOQ Item</th>
                  {builderHeaders.map((header) => (
                    <th key={header} className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/10">
                {Object.keys(comparisonItemsByName).map((itemName, idx) => (
                  <tr key={itemName} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                    <td className="px-4 py-3 text-sm font-medium text-[#1e293b] break-words">{itemName}</td>
                    {builderHeaders.map((header) => {
                      const value = comparisonItemsByName[itemName]?.[header];
                      return (
                        <td key={`${itemName}-${header}`} className="px-4 py-3 text-sm font-medium tabular-mono text-[#334155] text-right">
                          {value != null
                            ? formatINR(value, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                            : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Selected Estimate Review Panel */}
      {selectedEstimate && (
        <section className="panel p-5 sm:p-6 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#1e293b]/10 pb-3.5">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
                Detailed Estimate Review
              </div>
              <h2 className="mt-1 text-xl font-extrabold tracking-[-0.015em] text-[#1e293b]">
                {selectedEstimate.builder_name} · Rev {selectedEstimate.revision_number || 1}
              </h2>
            </div>
            <StatusPill variant={reviewStatusPillVariant(selectedEstimate.latest_review_status, selectedEstimate.status)}>
              {selectedEstimate.status === "awarded"
                ? "Awarded"
                : formatReviewStatus(selectedEstimate.latest_review_status)}
            </StatusPill>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: "Revision", value: `Rev ${selectedEstimate.revision_number || 1}`, mono: true },
              {
                label: "Submissions",
                value: String(selectedEstimate.revision_count || selectedEstimate.revision_number || 1),
                mono: true,
              },
              {
                label: "Grand Total",
                value: formatINR(getGrandTotal(selectedEstimate), { minimumFractionDigits: 0, maximumFractionDigits: 2 }),
                mono: true,
              },
              {
                label: "Basic Material Cost",
                value:
                  selectedEstimate.basic_material_cost != null
                    ? formatINR(selectedEstimate.basic_material_cost, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                    : "—",
                mono: true,
              },
              {
                label: "Submitted",
                value: formatDate(selectedEstimate.submitted_at),
                mono: true,
              },
            ].map((meta) => (
              <div key={meta.label} className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-3.5 py-3">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                  {meta.label}
                </div>
                <div className={`mt-1 text-sm font-bold text-[#1e293b] ${meta.mono ? "tabular-mono" : ""}`}>
                  {meta.value}
                </div>
              </div>
            ))}
          </div>

          {selectedEstimate.notes ? (
            <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 py-3 text-sm font-medium text-[#334155]">
              <strong className="font-bold text-[#1e293b]">Builder Notes:</strong> {selectedEstimate.notes}
            </div>
          ) : null}

          {/* Review Feedback Box */}
          <div className="rounded-2xl border border-[#A8AE8A]/40 bg-[#f8fafc] p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#1e293b]">
              <MessageSquare size={15} className="text-[#788054]" />
              Review Feedback &amp; Decision
            </div>
            <textarea
              value={reviewComment}
              onChange={(e) => setReviewComment(e.target.value)}
              rows={3}
              placeholder="Write feedback for builder..."
              className="posh-input min-h-[88px] py-2.5 resize-y"
            />
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                className="posh-btn-ghost !min-h-[38px] !px-4 text-sm"
                disabled={reviewLoading}
                onClick={() => submitReview("commented")}
              >
                {reviewLoading ? "Saving..." : "Send Comment"}
              </button>
              <button
                type="button"
                className="posh-btn-charcoal !min-h-[38px] !px-4 text-sm"
                disabled={reviewLoading}
                onClick={() => submitReview("changes_requested")}
              >
                {reviewLoading ? "Saving..." : "Request Changes"}
              </button>
              <button
                type="button"
                className="posh-btn-olive !min-h-[38px] !px-4 text-sm"
                disabled={reviewLoading}
                onClick={() => submitReview("approved")}
              >
                <CheckCircle2 size={15} />
                {reviewLoading ? "Saving..." : "Approve"}
              </button>
              <button
                type="button"
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-[#f97316] px-4 text-sm font-bold text-white transition-colors hover:bg-[#ea580c] disabled:opacity-50"
                disabled={awardLoading || !selectedEstimate.revision_id}
                onClick={awardProjectToEstimate}
              >
                <Award size={15} />
                {awardLoading ? "Awarding..." : "Award Project"}
              </button>
            </div>
          </div>

          {/* BOQ source legend */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#64748b]">
            <span>BOQ source:</span>
            <span
              className="rounded-full px-2.5 py-1 text-[11px] font-bold"
              style={{
                background: boqSourceLegend.architectAdditional.badgeBg,
                color: boqSourceLegend.architectAdditional.badgeText,
              }}
            >
              {boqSourceLegend.architectAdditional.label}
            </span>
            <span
              className="rounded-full px-2.5 py-1 text-[11px] font-bold"
              style={{
                background: boqSourceLegend.builderAdditional.badgeBg,
                color: boqSourceLegend.builderAdditional.badgeText,
              }}
            >
              {boqSourceLegend.builderAdditional.label}
            </span>
          </div>

          {/* Line items table */}
          <div className="max-h-[calc(100vh-300px)] overflow-auto rounded-2xl border border-[#1e293b]/10 bg-white">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#f8fafc] border-b border-[#1e293b]/10">
                <tr>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] w-14">#</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Item</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Qty</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">UOM</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Rate</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/10">
                {(() => {
                  type RowEntry =
                    | { type: "stage"; label: string; key: string }
                    | { type: "heading1"; label: string; key: string }
                    | { type: "heading2"; label: string; key: string }
                    | {
                        type: "item";
                        key: string;
                        idx: number;
                        serial: number;
                        name: string;
                        qty: number;
                        uom: string;
                        rate: number;
                        total: number;
                        source: string;
                      };

                  const entries: RowEntry[] = [];
                  let serial = 0;
                  let lastStage = "";
                  let lastHeading1 = "";
                  let lastHeading2 = "";

                  getPricingItems(selectedEstimate).forEach((item: any, idx: number) => {
                    const stageName = String(item.stageName ?? item.stage_name ?? "").trim();
                    const heading1 = String(item.heading1 ?? "").trim();
                    const heading2 = String(item.heading2 ?? "").trim();

                    if (stageName && stageName !== lastStage) {
                      entries.push({ type: "stage", label: stageName, key: `stage-${stageName}-${idx}` });
                      lastStage = stageName;
                      lastHeading1 = "";
                      lastHeading2 = "";
                    }
                    if (heading1 && heading1 !== lastHeading1) {
                      entries.push({ type: "heading1", label: heading1, key: `h1-${heading1}-${idx}` });
                      lastHeading1 = heading1;
                      lastHeading2 = "";
                    }
                    if (heading2 && heading2 !== lastHeading2) {
                      entries.push({ type: "heading2", label: heading2, key: `h2-${heading2}-${idx}` });
                      lastHeading2 = heading2;
                    }

                    const qty = Number(item.qty ?? item.Qty ?? 0);
                    const rate = Number(item.rate ?? item.Rate ?? 0);
                    const total = Number(item.total ?? qty * rate);
                    const name = String(item.item ?? item.Item ?? item.description ?? "-");
                    const uom = String(item.uom ?? item.UOM ?? item.unit ?? "-");
                    const source = String(item.lineItemOrigin ?? item.line_item_origin ?? item.source ?? "").trim().toLowerCase();

                    serial += 1;
                    entries.push({
                      type: "item",
                      key: `item-${name}-${idx}`,
                      idx,
                      serial,
                      name,
                      qty,
                      uom,
                      rate,
                      total,
                      source,
                    });
                  });

                  return entries.map((entry) => {
                    if (entry.type === "stage") {
                      return (
                        <tr key={entry.key} className="bg-[#f1f5f9] border-l-4 border-[#1e293b]">
                          <td colSpan={6} className="px-4 py-2.5 text-sm font-extrabold text-[#1e293b]">
                            {entry.label}
                          </td>
                        </tr>
                      );
                    }
                    if (entry.type === "heading1") {
                      return (
                        <tr key={entry.key} className="bg-[#f8fafc] border-l-4 border-[#A8AE8A]">
                          <td colSpan={6} className="px-5 py-2 text-sm font-bold text-[#1e293b]">
                            {entry.label}
                          </td>
                        </tr>
                      );
                    }
                    if (entry.type === "heading2") {
                      return (
                        <tr key={entry.key} className="bg-[#f8fafc] border-l-4 border-[#cbd5e1]">
                          <td colSpan={6} className="px-7 py-2 text-xs font-semibold italic text-[#475569]">
                            {entry.label}
                          </td>
                        </tr>
                      );
                    }

                    const sourceTone = getBoqSourceTone(entry.source);
                    return (
                      <tr
                        key={entry.key}
                        className={entry.idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/50"}
                        style={sourceTone ? { backgroundColor: sourceTone.rowBg } : undefined}
                      >
                        <td className="px-4 py-2.5 text-sm font-medium tabular-mono text-[#64748b]">{entry.serial}</td>
                        <td className="px-4 py-2.5 text-sm font-medium text-[#1e293b] break-words">
                          <span>{entry.name}</span>
                          {sourceTone ? (
                            <span
                              className="ml-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold"
                              style={{ background: sourceTone.badgeBg, color: sourceTone.badgeText }}
                            >
                              {sourceTone.label}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 text-sm font-medium tabular-mono text-[#334155] text-right">{entry.qty}</td>
                        <td className="px-4 py-2.5 text-sm font-medium text-[#475569]">{entry.uom}</td>
                        <td className="px-4 py-2.5 text-sm font-medium tabular-mono text-[#334155] text-right">
                          {formatINR(entry.rate, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-2.5 text-sm font-semibold tabular-mono text-[#1e293b] text-right">
                          {formatINR(entry.total, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                        </td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>

          {/* Resubmission History & Review Trail */}
          <div className="space-y-4 pt-2 border-t border-[#1e293b]/10">
            <div className="flex items-center gap-2">
              <ClipboardCheck size={16} className="text-[#788054]" />
              <h3 className="text-base font-bold text-[#1e293b]">Resubmission History</h3>
            </div>

            {historyLoading ? (
              <p className="text-sm font-medium text-[#64748b]">Loading history...</p>
            ) : historyData ? (
              <div className="space-y-4">
                <p className="text-sm font-medium text-[#64748b]">
                  Total revisions submitted:{" "}
                  <strong className="text-[#1e293b] tabular-mono">{historyData.revisionCount || 0}</strong>
                </p>

                <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
                  <table className="w-full min-w-[600px] border-collapse text-left">
                    <thead>
                      <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                        <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Revision</th>
                        <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Grand Total</th>
                        <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Submitted At</th>
                        <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1e293b]/10">
                      {(historyData.revisions || []).map((revision: any, idx: number) => (
                        <tr key={revision.revision_id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                          <td className="px-4 py-3 text-sm font-bold tabular-mono text-[#1e293b]">
                            Rev {revision.revision_number}
                          </td>
                          <td className="px-4 py-3 text-sm font-semibold tabular-mono text-[#1e293b] text-right">
                            {formatINR(revision.grand_total || 0, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">{renderDateTime(revision.submitted_at)}</td>
                          <td className="px-4 py-3 text-sm font-medium text-[#475569] break-words">
                            {revision.notes || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(historyData.reviews || []).length > 0 && (
                  <div className="space-y-2.5">
                    <h4 className="text-sm font-bold uppercase tracking-[0.12em] text-[#1e293b]">
                      Review Trail
                    </h4>
                    <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
                      <table className="w-full min-w-[600px] border-collapse text-left">
                        <thead>
                          <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                            <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Status</th>
                            <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Comment</th>
                            <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Revision Ref</th>
                            <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">At</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1e293b]/10">
                          {historyData.reviews.map((review: any, idx: number) => (
                            <tr key={review.id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                              <td className="px-4 py-3">
                                <StatusPill variant={reviewStatusPillVariant(review.status)}>
                                  {formatReviewStatus(review.status)}
                                </StatusPill>
                              </td>
                              <td className="px-4 py-3 text-sm font-medium text-[#334155] break-words">
                                {review.comment || "—"}
                              </td>
                              <td className="px-4 py-3 text-xs font-medium tabular-mono text-[#64748b] break-all">
                                {review.revision_id || "—"}
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">{renderDateTime(review.created_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-sm font-medium text-[#64748b]">No history available.</p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
