import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { pageStyles } from "../../layouts/pageStyles";
import { ConstructionIllustration } from "../../components/ConstructionIllustration";
import TableWrapper from "../../components/TableWrapper";
import { apiUrl } from "../../services/api";
import { formatINR } from "../../services/currency";
import { formatDate, formatTime } from "../../services/dateTime";
import { boqSourceLegend, getBoqSourceTone } from "../../styles/boqSourceColors";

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

export default function ReceivedEstimates() {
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
  }, []);

  useEffect(() => {
    if (!selectedProjectId || !token) return;
    fetchBoqVersions(selectedProjectId);
  }, [selectedProjectId]);

  useEffect(() => {
    if (!selectedProjectId || !token) return;
    fetchEstimates();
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

      const res = await fetch(
        apiUrl(path),
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!res.ok) throw new Error("Failed to load estimates");
      const data = await res.json();
      setEstimates(data);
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
    setSelectedForCompare((prev) => {
      if (prev.includes(estimateId)) {
        return prev.filter((id) => id !== estimateId);
      }
      return [...prev, estimateId];
    });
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
    if (!confirmed) {
      return;
    }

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
      if (!res.ok) {
        throw new Error(data?.error || "Failed to award project");
      }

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
    if (!value) return "-";
    const datePart = formatDate(value);
    const timePart = formatTime(value);
    if (datePart === "-" || timePart === "-") return "-";
    return (
      <span>
        <span style={pageStyles.dateLine}>{datePart}</span>
        <span style={pageStyles.timeLine}>{timePart}</span>
      </span>
    );
  }

  const lowest =
    estimates.length > 0
      ? Math.min(...estimates.map((e) => getGrandTotal(e)))
      : null;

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

        if (!acc[name]) {
          acc[name] = {};
        }

        acc[name][builderKey] = total;
      }

      return acc;
    },
    {} as Record<string, Record<string, number>>
  );

  const outerStyle = pageStyles.page;
  const shellStyle = {
    ...pageStyles.card,
    padding: 0,
    borderRadius: 14,
    overflow: "hidden" as const,
  };
  const heroStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "1rem",
    padding: "1.1rem 1.35rem",
    background: "#f8fafc",
    borderBottom: "1px solid rgba(30, 41, 59, 0.10)",
  };
  const contentPadStyle = { padding: "0.85rem 1.35rem 1.15rem" };

  return (
    <div className="architect-theme architect-page" style={outerStyle}>
      <div className="architect-surface" style={shellStyle}>
        <div style={heroStyle}>
          <h2 style={{ margin: 0, fontSize: "clamp(24px, 3vw, 32px)", fontWeight: 800, color: "#1e293b", letterSpacing: "-0.02em" }}>
            Received Builder Estimates
          </h2>
          <div style={{ width: "260px", maxWidth: "100%", opacity: 0.34, filter: "grayscale(100%)", marginRight: "0.2rem" }}>
            <ConstructionIllustration type="blueprint" />
          </div>
        </div>

        <div style={contentPadStyle}>
          <label
            style={{
              display: "block",
              marginBottom: "0.5rem",
              color: "#64748b",
              fontWeight: 700,
              fontSize: 12,
              textTransform: "uppercase",
              letterSpacing: "0.14em",
            }}
          >
            Select Project
          </label>
          <select
            value={selectedProjectId}
            onChange={(e) => {
              setSelectedProjectId(e.target.value);
              setBoqVersions([]);
              setSelectedBoqVersion("");
              setSelectedEstimate(null);
            }}
            style={{ ...pageStyles.select, width: "100%" }}
          >
            <option value="">-- Select a Project --</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {projectLabel(p)}
              </option>
            ))}
          </select>

          <label
            style={{
              display: "block",
              marginTop: "0.75rem",
              marginBottom: "0.5rem",
              color: "#0f766e",
              fontWeight: 500,
            }}
          >
            Select BOQ Version
          </label>
          <select
            value={selectedBoqVersion}
            disabled={!selectedProjectId || boqLoading || boqVersions.length === 0}
            onChange={(e) => {
              setSelectedBoqVersion(e.target.value);
              setSelectedEstimate(null);
            }}
            style={{ ...pageStyles.select, width: "100%" }}
          >
            <option value="">
              {boqVersions.length === 0 ? "All BOQ Versions" : "All BOQ Versions"}
            </option>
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

        {loading ? (
          <p>Loading projects...</p>
        ) : estimates.length === 0 ? (
          <p>
            {selectedBoqVersion
              ? `No estimates submitted yet for BOQ v${selectedBoqVersion}.`
              : "No estimates submitted yet."}
          </p>
        ) : (
          <>
            <div style={{ marginBottom: "0.75rem", color: "#0f766e", fontWeight: 500 }}>
              Select two or more estimates to compare them side by side.
            </div>

            <table style={pageStyles.table}>
              <thead>
                <tr>
                  <th style={pageStyles.th}>Compare</th>
                  <th style={pageStyles.th}>Builder</th>
                  <th style={pageStyles.th}>BOQ</th>
                  <th className="amount-header" style={pageStyles.th}>Basic Material Cost</th>
                  <th className="amount-header" style={pageStyles.th}>Grand Total</th>
                  <th style={pageStyles.th}>Status</th>
                  <th style={pageStyles.th}>Submitted At</th>
                  <th style={pageStyles.th}>Approve</th>
                </tr>
              </thead>
              <tbody>
                {estimates.map((e, index) => (
                  <tr
                    key={e.estimate_id || `${e.builder_name}-${e.submitted_at}-${index}`}
                    style={index % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}
                  >
                    <td style={pageStyles.td}>
                      <input
                        type="checkbox"
                        checked={selectedForCompare.includes(e.estimate_id)}
                        onChange={() => toggleCompareSelection(e.estimate_id)}
                      />
                    </td>
                    <td style={pageStyles.td}>{e.builder_name}</td>

                    <td style={pageStyles.td}>
                      {e.boq_version_number ? `v${e.boq_version_number}` : "Latest"}
                    </td>

                    <td className="amount-cell" style={pageStyles.td}>
                      {e.basic_material_cost != null
                        ? formatINR(e.basic_material_cost, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                        : "-"}
                    </td>

                    <td
                      className="amount-cell"
                      style={{
                        ...pageStyles.td,
                        fontWeight: getGrandTotal(e) === lowest ? "bold" : "normal",
                        color: getGrandTotal(e) === lowest ? "#16A34A" : "inherit",
                      }}
                    >
                      {formatINR(getGrandTotal(e), { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </td>

                    <td style={pageStyles.td}>
                      {e.status === "awarded" ? "Awarded" : formatReviewStatus(e.latest_review_status)}
                    </td>

                    <td style={{ ...pageStyles.td, ...pageStyles.tdDateTime }}>{renderDateTime(e.submitted_at)}</td>

                    <td style={{ ...pageStyles.td, ...pageStyles.tdCenter }}>
                      <button
                        style={pageStyles.primaryBtn}
                        onClick={() => toggleEstimateReview(e)}
                      >
                        {selectedEstimate?.estimate_id === e.estimate_id ? "Close Review" : "Review"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {selectedComparisonEstimates.length >= 2 && (
              <div
                style={{
                  marginTop: "1.25rem",
                  padding: "1rem",
                  border: "1px solid #bfdbfe",
                  borderRadius: "10px",
                  background: "#f8fafc",
                }}
              >
                <h3 style={{ ...pageStyles.subtitle, marginTop: 0, marginBottom: "0.5rem" }}>
                  Estimate Comparison ({selectedComparisonEstimates.length} selected)
                </h3>

                <div style={{ overflowX: "auto" }}>
                  <table style={pageStyles.table}>
                    <thead>
                      <tr>
                        <th style={pageStyles.th}>Builder</th>
                        <th className="amount-header" style={pageStyles.th}>Grand Total</th>
                        <th style={pageStyles.th}>Submitted At</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedComparisonEstimates.map((estimate, idx) => (
                        <tr key={estimate.estimate_id} style={idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}>
                          <td style={pageStyles.td}>{estimate.builder_name}</td>
                          <td className="amount-cell" style={pageStyles.td}>{formatINR(getGrandTotal(estimate), { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                          <td style={{ ...pageStyles.td, ...pageStyles.tdDateTime }}>{renderDateTime(estimate.submitted_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div style={{ overflowX: "auto", marginTop: "0.75rem" }}>
                  <table style={pageStyles.table}>
                    <thead>
                      <tr>
                        <th style={pageStyles.th}>BOQ Item</th>
                        {builderHeaders.map((header) => (
                          <th key={header} className="amount-header" style={pageStyles.th}>{header}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Object.keys(comparisonItemsByName).map((itemName, idx) => (
                        <tr key={itemName} style={idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}>
                          <td style={pageStyles.td}>{itemName}</td>
                          {builderHeaders.map((header) => {
                            const value = comparisonItemsByName[itemName]?.[header];
                            return (
                              <td key={`${itemName}-${header}`} className="amount-cell" style={pageStyles.td}>
                                {value != null ? formatINR(value, { minimumFractionDigits: 0, maximumFractionDigits: 2 }) : "-"}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {selectedEstimate && (
          <div
            style={{
              marginTop: "2rem",
              padding: "1rem",
              border: "1px solid #ccfbf1",
              borderRadius: "10px",
              background: "#f0fdfa",
            }}
          >
            <h3 style={{ ...pageStyles.subtitle, marginTop: 0 }}>Estimate Review</h3>
            <p>
              <strong>Builder:</strong> {selectedEstimate.builder_name}
            </p>
            <p>
              <strong>Revision:</strong> {selectedEstimate.revision_number || 1}
            </p>
            <p>
              <strong>Submission Count:</strong> {selectedEstimate.revision_count || selectedEstimate.revision_number || 1}
            </p>
            <p>
              <strong>Submitted:</strong>{" "}
              {renderDateTime(selectedEstimate.submitted_at)}
            </p>
            <p>
              <strong>Grand Total:</strong> {formatINR(getGrandTotal(selectedEstimate), { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
            </p>
            <p>
              <strong>Basic Material Cost:</strong>{" "}
              {selectedEstimate.basic_material_cost != null
                ? formatINR(selectedEstimate.basic_material_cost, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                : "-"}
            </p>
            {selectedEstimate.notes && (
              <p>
                <strong>Notes:</strong> {selectedEstimate.notes}
              </p>
            )}

            <div style={{ marginTop: "1rem", border: "1px solid #99f6e4", borderRadius: "8px", padding: "0.75rem", background: "#ffffff" }}>
              <p style={{ marginTop: 0 }}>
                <strong>Review Status:</strong> {formatReviewStatus(selectedEstimate.latest_review_status)}
              </p>
              <textarea
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                rows={3}
                placeholder="Write feedback for builder..."
                style={{ ...pageStyles.input, width: "100%", resize: "vertical" }}
              />
              <div style={{ display: "flex", gap: "0.75rem", marginTop: "0.75rem", flexWrap: "wrap" }}>
                <button
                  style={pageStyles.secondaryBtn}
                  disabled={reviewLoading}
                  onClick={() => submitReview("commented")}
                >
                  {reviewLoading ? "Saving..." : "Send Comment"}
                </button>
                <button
                  style={pageStyles.primaryBtn}
                  disabled={reviewLoading}
                  onClick={() => submitReview("changes_requested")}
                >
                  {reviewLoading ? "Saving..." : "Request Changes"}
                </button>
                <button
                  style={pageStyles.primaryBtn}
                  disabled={reviewLoading}
                  onClick={() => submitReview("approved")}
                >
                  {reviewLoading ? "Saving..." : "Approve"}
                </button>
                <button
                  style={pageStyles.primaryBtn}
                  disabled={awardLoading || !selectedEstimate.revision_id}
                  onClick={awardProjectToEstimate}
                >
                  {awardLoading ? "Awarding..." : "Award Project"}
                </button>
              </div>
            </div>

            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", marginTop: "0.75rem" }}>
              <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>BOQ source:</span>
              <span
                style={{
                  fontSize: 12,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: boqSourceLegend.architectAdditional.badgeBg,
                  color: boqSourceLegend.architectAdditional.badgeText,
                  fontWeight: 600,
                }}
              >
                {boqSourceLegend.architectAdditional.label}
              </span>
              <span
                style={{
                  fontSize: 12,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: boqSourceLegend.builderAdditional.badgeBg,
                  color: boqSourceLegend.builderAdditional.badgeText,
                  fontWeight: 600,
                }}
              >
                {boqSourceLegend.builderAdditional.label}
              </span>
            </div>

            <TableWrapper
              stickyHeaderTop={0}
              style={{
                maxHeight: "calc(100vh - 320px)",
                overflowY: "auto",
                overscrollBehavior: "contain",
                marginTop: "1rem",
              }}
            >
              <table style={pageStyles.table}>
                <thead>
                  <tr>
                    <th style={pageStyles.th}>#</th>
                    <th style={pageStyles.th}>Item</th>
                    <th className="num-header" style={pageStyles.th}>Qty</th>
                    <th style={pageStyles.th}>UOM</th>
                    <th className="amount-header" style={pageStyles.th}>Rate</th>
                    <th className="amount-header" style={pageStyles.th}>Total</th>
                  </tr>
                </thead>
                <tbody>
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
                          <tr key={entry.key}>
                            <td colSpan={6} style={{ ...pageStyles.td, background: "#f0fdfa", fontWeight: 700, color: "#0f766e", borderLeft: "3px solid #5eead4" }}>
                              {entry.label}
                            </td>
                          </tr>
                        );
                      }

                      if (entry.type === "heading1") {
                        return (
                          <tr key={entry.key}>
                            <td colSpan={6} style={{ ...pageStyles.td, background: "#f8fafc", fontWeight: 700, color: "#0f172a", paddingLeft: 16, borderLeft: "3px solid #cbd5e1" }}>
                              {entry.label}
                            </td>
                          </tr>
                        );
                      }

                      if (entry.type === "heading2") {
                        return (
                          <tr key={entry.key}>
                            <td colSpan={6} style={{ ...pageStyles.td, background: "#f8fafc", fontWeight: 600, color: "#334155", paddingLeft: 24, borderLeft: "3px solid #e2e8f0", fontStyle: "italic" }}>
                              {entry.label}
                            </td>
                          </tr>
                        );
                      }

                      const sourceTone = getBoqSourceTone(entry.source);
                      return (
                        <tr
                          key={entry.key}
                          style={sourceTone ? { backgroundColor: sourceTone.rowBg } : (entry.idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd)}
                        >
                          <td className="num-cell" style={pageStyles.td}>{entry.serial}</td>
                          <td style={pageStyles.td}>
                            <span>{entry.name}</span>
                            {sourceTone ? (
                              <span
                                style={{
                                  display: "inline-block",
                                  marginLeft: 8,
                                  fontSize: 11,
                                  fontWeight: 600,
                                  borderRadius: 999,
                                  padding: "1px 8px",
                                  background: sourceTone.badgeBg,
                                  color: sourceTone.badgeText,
                                }}
                              >
                                {sourceTone.label}
                              </span>
                            ) : null}
                          </td>
                          <td className="num-cell" style={pageStyles.td}>{entry.qty}</td>
                          <td style={pageStyles.td}>{entry.uom}</td>
                          <td className="amount-cell" style={pageStyles.td}>{formatINR(entry.rate, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                          <td className="amount-cell" style={pageStyles.td}>{formatINR(entry.total, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </TableWrapper>

            <div style={{ marginTop: "1rem" }}>
              <h4 style={{ marginBottom: "0.5rem" }}>Resubmission History</h4>
              {historyLoading ? (
                <p>Loading history...</p>
              ) : historyData ? (
                <>
                  <p style={{ marginTop: 0 }}>Total revisions submitted: {historyData.revisionCount || 0}</p>
                  <table style={pageStyles.table}>
                    <thead>
                      <tr>
                        <th style={pageStyles.th}>Revision</th>
                        <th className="amount-header" style={pageStyles.th}>Grand Total</th>
                        <th style={pageStyles.th}>Submitted At</th>
                        <th style={pageStyles.th}>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(historyData.revisions || []).map((revision: any, idx: number) => (
                        <tr key={revision.revision_id} style={idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}>
                          <td style={pageStyles.td}>Rev {revision.revision_number}</td>
                          <td className="amount-cell" style={pageStyles.td}>{formatINR(revision.grand_total || 0, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
                          <td style={{ ...pageStyles.td, ...pageStyles.tdDateTime }}>{renderDateTime(revision.submitted_at)}</td>
                          <td style={pageStyles.td}>{revision.notes || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {(historyData.reviews || []).length > 0 && (
                    <div style={{ marginTop: "0.75rem" }}>
                      <h4 style={{ marginBottom: "0.5rem" }}>Review Trail</h4>
                      <table style={pageStyles.table}>
                        <thead>
                          <tr>
                            <th style={pageStyles.th}>Status</th>
                            <th style={pageStyles.th}>Comment</th>
                            <th style={pageStyles.th}>Revision Ref</th>
                            <th style={pageStyles.th}>At</th>
                          </tr>
                        </thead>
                        <tbody>
                          {historyData.reviews.map((review: any, idx: number) => (
                            <tr key={review.id} style={idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}>
                              <td style={pageStyles.td}>{formatReviewStatus(review.status)}</td>
                              <td style={pageStyles.td}>{review.comment || "-"}</td>
                              <td style={pageStyles.td}>{review.revision_id || "-"}</td>
                              <td style={{ ...pageStyles.td, ...pageStyles.tdDateTime }}>{renderDateTime(review.created_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              ) : (
                <p>No history available.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
