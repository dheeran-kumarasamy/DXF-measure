import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { pageStyles } from "../../layouts/pageStyles";
import TableWrapper from "../../components/TableWrapper";
import { apiUrl } from "../../services/api";
import { BASIC_MATERIAL_RATES } from "../../bridge/abstractEstimateTemplate.js";

interface BoqLineItem {
  slNo?: string;
  item: string;
  qty: number | string;
  uom: string;
  rate?: number | string;
  source: "architect_standard" | "architect_additional" | "builder_additional";
  stageName?: string | null;
  heading1?: string | null;
  heading2?: string | null;
  populatedFromDxf?: boolean;
}

interface BoqVersionSummary {
  version: number;
  id: string;
  fileName: string;
  validationStatus?: string;
  sourceType?: string;
  validatedAt?: string | null;
  validatedByEmail?: string | null;
}

export default function ValidateBoqPage() {
  const { id: projectId = "" } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = localStorage.getItem("token") || "";

  const [project, setProject] = useState<any>(null);
  const [versions, setVersions] = useState<BoqVersionSummary[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<string>(searchParams.get("version") || "");
  const [boqRecord, setBoqRecord] = useState<any>(null);
  const [items, setItems] = useState<BoqLineItem[]>([]);
  const [materialSpecification, setMaterialSpecification] = useState("");
  const [brandGuidance, setBrandGuidance] = useState("");
  const [validationNotes, setValidationNotes] = useState("");

  const [loading, setLoading] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [showMaterialRates, setShowMaterialRates] = useState(false);

  async function loadAll(targetVersion?: string) {
    if (!projectId) return;
    setLoading(true);
    setError("");
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const [projRes, verRes] = await Promise.all([
        fetch(apiUrl(`/api/projects/${projectId}`), { headers }),
        fetch(apiUrl(`/api/boq/${projectId}/versions`), { headers }),
      ]);

      if (projRes.ok) {
        setProject(await projRes.json());
      }

      const verData = verRes.ok ? await verRes.json() : { versions: [] };
      const verList = Array.isArray(verData?.versions) ? (verData.versions as BoqVersionSummary[]) : [];
      setVersions(verList);

      const desiredVersion =
        targetVersion ||
        searchParams.get("version") ||
        (verList.length > 0 ? String(verList[0].version) : "");

      if (!desiredVersion) {
        setBoqRecord(null);
        setItems([]);
        setSelectedVersion("");
        return;
      }

      setSelectedVersion(desiredVersion);
      const boqRes = await fetch(
        apiUrl(`/api/boq/${projectId}?version=${encodeURIComponent(desiredVersion)}`),
        { headers }
      );
      if (!boqRes.ok) {
        const errBody = await boqRes.json().catch(() => ({}));
        throw new Error(errBody.error || "Failed to load BOQ version");
      }
      const boqData = await boqRes.json();
      setBoqRecord(boqData);
      const rawItems = Array.isArray(boqData.items) ? boqData.items : [];
      setItems(
        rawItems.map((row: any) => ({
          slNo: row.slNo || row.sl_no || "",
          item: String(row.item || ""),
          qty: row.qty ?? "",
          uom: String(row.uom || ""),
          rate: row.rate ?? "",
          source:
            row.source === "architect_additional" || row.source === "builder_additional"
              ? row.source
              : "architect_standard",
          stageName: row.stageName || row.stage_name || "Ground Floor",
          heading1: row.heading1 || row.heading_1 || "",
          heading2: row.heading2 || row.heading_2 || "",
          populatedFromDxf: Boolean(row.populatedFromDxf),
        }))
      );
      setMaterialSpecification(String(boqData.material_specification || ""));
      setBrandGuidance(String(boqData.brand_guidance || ""));
      setValidationNotes(String(boqData.validation_notes || ""));
    } catch (err: any) {
      setError(err?.message || "Failed to load BOQ details");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll(searchParams.get("version") || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  function updateItem(index: number, patch: Partial<BoqLineItem>) {
    setItems((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
    setSuccessMsg("");
  }

  function addItemRow() {
    setItems((prev) => [
      ...prev,
      {
        item: "",
        qty: "",
        uom: "cft",
        source: "architect_additional",
        stageName: "Ground Floor",
        heading1: "Additional Work",
        heading2: "",
      },
    ]);
    setSuccessMsg("");
  }

  function removeItemRow(index: number) {
    setItems((prev) => prev.filter((_, idx) => idx !== index));
    setSuccessMsg("");
  }

  function cleanValidItems() {
    return items
      .map((row) => {
        const rawQty = row.qty;
        const qtyStr = String(rawQty ?? "").trim();
        const parsedQty = qtyStr === "" ? "" : Number(qtyStr);
        const rawRate = row.rate;
        const rateStr = String(rawRate ?? "").trim();
        const parsedRate = rateStr === "" ? "" : Number(rateStr);
        return {
          ...row,
          slNo: String(row.slNo || "").trim(),
          item: row.item.trim(),
          uom: row.uom.trim(),
          qty: parsedQty === "" ? "" : Number.isFinite(parsedQty) && parsedQty >= 0 ? parsedQty : "",
          rate: parsedRate === "" ? "" : Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : "",
        };
      })
      .filter((row) => row.item && row.uom);
  }

  async function handleSaveDraft() {
    const validItems = cleanValidItems();
    if (validItems.length === 0) {
      setError("Add at least one valid BOQ item with quantity > 0 and UOM.");
      return;
    }
    setSavingDraft(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch(apiUrl(`/api/boq/${projectId}/items`), {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          boqVersionNumber: selectedVersion ? Number(selectedVersion) : undefined,
          items: validItems,
          materialSpecification,
          brandGuidance,
          validationStatus: "pending_validation",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save BOQ draft");
      await loadAll(selectedVersion);
      setSuccessMsg("BOQ edits saved as Pending Architect Validation.");
    } catch (err: any) {
      setError(err?.message || "Failed to save BOQ edits");
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleValidateBoq() {
    const validItems = cleanValidItems();
    if (validItems.length === 0) {
      setError("Cannot validate an empty BOQ. Add at least one BOQ row.");
      return;
    }
    setValidating(true);
    setError("");
    setSuccessMsg("");
    try {
      const res = await fetch(apiUrl(`/api/boq/${projectId}/validate`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          boqVersionNumber: selectedVersion ? Number(selectedVersion) : undefined,
          items: validItems,
          materialSpecification,
          brandGuidance,
          validationNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "BOQ validation failed");
      await loadAll(selectedVersion);
      setSuccessMsg(
        `BOQ v${data.boq?.version_number || selectedVersion} validated! You can now send it to builders for estimates.`
      );
    } catch (err: any) {
      setError(err?.message || "Failed to validate BOQ");
    } finally {
      setValidating(false);
    }
  }

  const isValidated =
    String(boqRecord?.validation_status || "validated").toLowerCase() === "validated";
  const resolvedVersion = boqRecord?.version_number || selectedVersion || "1";

  return (
    <div className="architect-theme architect-page" style={pageStyles.page}>
      <div className="architect-surface" style={{ ...pageStyles.card, padding: 0, borderRadius: 14, overflow: "hidden" }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "1rem",
            padding: "1.1rem 1.35rem",
            background: "#f8fafc",
            borderBottom: "1px solid rgba(30, 41, 59, 0.10)",
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: "clamp(20px, 2.5vw, 26px)", fontWeight: 800, color: "#1e293b", letterSpacing: "-0.02em" }}>
              Validate BOQ {project?.name ? `— ${project.name}` : ""}
            </h2>
            <p style={{ margin: "0.3rem 0 0", color: "#64748b", fontSize: 13 }}>
              Review quantities generated from DXF takeoff, refine material specifications, and validate before sending to builders.
            </p>
          </div>
          <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
            <button
              type="button"
              style={pageStyles.secondaryBtn}
              onClick={() => navigate(`/architect/project/${projectId}/takeoff`)}
            >
              Upload New DXF / Takeoff
            </button>
            <button
              type="button"
              style={pageStyles.secondaryBtn}
              onClick={() => navigate(`/architect/project/${projectId}`)}
            >
              Back to Project
            </button>
          </div>
        </div>

        <div style={{ padding: "1.1rem 1.35rem 1.5rem", display: "grid", gap: "1rem" }}>
          {loading ? (
            <div style={{ color: "#64748b" }}>Loading BOQ for validation…</div>
          ) : !boqRecord ? (
            <div style={{ padding: "1.5rem", border: "1px dashed rgba(30, 41, 59, 0.2)", borderRadius: 12, background: "#f8fafc", display: "grid", gap: 10 }}>
              <strong>No BOQ has been generated for this project yet.</strong>
              <span style={{ color: "#64748b", fontSize: 13 }}>
                Upload a DXF floor plan first so the application can run geometry takeoff and generate the BOQ.
              </span>
              <div>
                <button
                  type="button"
                  style={pageStyles.primaryBtn}
                  onClick={() => navigate(`/architect/project/${projectId}/takeoff`)}
                >
                  Upload DXF &amp; Generate BOQ
                </button>
              </div>
            </div>
          ) : (
            <>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "0.85rem 1rem",
                  borderRadius: 10,
                  border: `1px solid ${isValidated ? "#99f6e4" : "#fcd34d"}`,
                  background: isValidated ? "#f0fdfa" : "#fffbeb",
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                  <span
                    style={{
                      padding: "0.25rem 0.65rem",
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 700,
                      background: isValidated ? "#16a34a" : "#d97706",
                      color: "#ffffff",
                    }}
                  >
                    {isValidated ? "VALIDATED BY ARCHITECT" : "PENDING ARCHITECT VALIDATION"}
                  </span>
                  <span style={{ fontSize: 13, color: "#1e293b" }}>
                    Version <strong>v{resolvedVersion}</strong> · Source:{" "}
                    <strong>{boqRecord.source_type === "dxf_takeoff" ? "DXF Takeoff" : boqRecord.file_name || "BOQ"}</strong>
                    {isValidated && boqRecord.validated_by_email ? ` · Approved by ${boqRecord.validated_by_email}` : ""}
                  </span>
                </div>

                {versions.length > 1 && (
                  <select
                    value={selectedVersion}
                    onChange={(e) => {
                      const next = e.target.value;
                      setSearchParams(next ? { version: next } : {});
                      void loadAll(next);
                    }}
                    style={{ ...pageStyles.select, maxWidth: 260 }}
                  >
                    {versions.map((v) => (
                      <option key={v.id} value={String(v.version)}>
                        v{v.version} — {v.validationStatus === "pending_validation" ? "Pending" : "Validated"}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {error && <div style={pageStyles.error}>{error}</div>}
              {successMsg && (
                <div style={{ padding: "0.75rem 1rem", borderRadius: 8, background: "#ecfdf5", border: "1px solid #6ee7b7", color: "#065f46", fontWeight: 600, fontSize: 13 }}>
                  {successMsg}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ color: "#1e293b", fontSize: 14 }}>
                  BOQ Line Items ({items.length})
                </strong>
                <button type="button" style={pageStyles.secondaryBtn} onClick={addItemRow}>
                  + Add Line Item
                </button>
              </div>

              <TableWrapper>
                <table style={{ ...pageStyles.table, width: "100%" }}>
                  <thead>
                    <tr>
                      <th style={pageStyles.th}>Sl.No</th>
                      <th style={pageStyles.th}>Item Description</th>
                      <th style={pageStyles.th}>Stage</th>
                      <th style={pageStyles.th}>Heading</th>
                      <th style={pageStyles.th}>Qty</th>
                      <th style={pageStyles.th}>UOM</th>
                      <th style={pageStyles.th}>Rate</th>
                      <th style={pageStyles.th}>Amount</th>
                      <th style={pageStyles.th}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((row, idx) => {
                      const qNum = Number(row.qty);
                      const rNum = Number(row.rate);
                      const amt =
                        row.qty !== "" && row.rate !== "" && Number.isFinite(qNum) && Number.isFinite(rNum)
                          ? (qNum * rNum).toFixed(2)
                          : "—";
                      return (
                        <tr key={idx} style={idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}>
                          <td style={{ ...pageStyles.td, fontSize: 12, color: "#64748b", whiteSpace: "nowrap" }}>
                            {row.slNo || idx + 1}
                            {row.populatedFromDxf ? (
                              <span
                                style={{
                                  marginLeft: 6,
                                  padding: "1px 6px",
                                  borderRadius: 999,
                                  fontSize: 10,
                                  fontWeight: 700,
                                  background: "#dcfce7",
                                  color: "#166534",
                                }}
                              >
                                DXF
                              </span>
                            ) : null}
                          </td>
                          <td style={{ ...pageStyles.td, minWidth: 260 }}>
                            <input
                              type="text"
                              value={row.item}
                              onChange={(e) => updateItem(idx, { item: e.target.value })}
                              style={pageStyles.input}
                              placeholder="BOQ work item"
                            />
                          </td>
                          <td style={{ ...pageStyles.td, minWidth: 130 }}>
                            <input
                              type="text"
                              value={row.stageName || ""}
                              onChange={(e) => updateItem(idx, { stageName: e.target.value })}
                              style={pageStyles.input}
                              placeholder="Ground Floor"
                            />
                          </td>
                          <td style={{ ...pageStyles.td, minWidth: 140 }}>
                            <input
                              type="text"
                              value={row.heading1 || ""}
                              onChange={(e) => updateItem(idx, { heading1: e.target.value })}
                              style={pageStyles.input}
                              placeholder="Masonry / RCC"
                            />
                          </td>
                          <td style={{ ...pageStyles.td, width: 105 }}>
                            <input
                              type="number"
                              step="any"
                              min={0}
                              value={row.qty}
                              onChange={(e) => updateItem(idx, { qty: e.target.value })}
                              style={pageStyles.input}
                              placeholder="blank"
                            />
                          </td>
                          <td style={{ ...pageStyles.td, width: 85 }}>
                            <input
                              type="text"
                              value={row.uom}
                              onChange={(e) => updateItem(idx, { uom: e.target.value })}
                              style={pageStyles.input}
                              placeholder="cft/sft"
                            />
                          </td>
                          <td style={{ ...pageStyles.td, width: 100 }}>
                            <input
                              type="number"
                              step="any"
                              min={0}
                              value={row.rate ?? ""}
                              onChange={(e) => updateItem(idx, { rate: e.target.value })}
                              style={pageStyles.input}
                              placeholder="blank"
                            />
                          </td>
                          <td style={{ ...pageStyles.td, fontSize: 12, textAlign: "right", color: "#475569", whiteSpace: "nowrap" }}>
                            {amt}
                          </td>
                          <td style={pageStyles.td}>
                            <button
                              type="button"
                              onClick={() => removeItemRow(idx)}
                              style={{ ...pageStyles.secondaryBtn, padding: "0 10px", height: 32, fontSize: 12 }}
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrapper>

              <div style={{ border: "1px solid rgba(30, 41, 59, 0.12)", borderRadius: 10, overflow: "hidden" }}>
                <button
                  type="button"
                  onClick={() => setShowMaterialRates((v) => !v)}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "0.65rem 1rem",
                    background: "#f8fafc",
                    border: "none",
                    cursor: "pointer",
                    fontSize: 13,
                    fontWeight: 700,
                    color: "#1e293b",
                    textAlign: "left",
                  }}
                >
                  <span>List of Rates of Basic Materials (18 items — blank for tenderer)</span>
                  <span style={{ fontSize: 12, fontWeight: 500, color: "#64748b" }}>
                    {showMaterialRates ? "Hide" : "Show"}
                  </span>
                </button>
                {showMaterialRates && (
                  <TableWrapper>
                    <table style={{ ...pageStyles.table, width: "100%" }}>
                      <thead>
                        <tr>
                          <th style={pageStyles.th}>S.No</th>
                          <th style={pageStyles.th}>Description of Materials</th>
                          <th style={pageStyles.th}>Unit</th>
                          <th style={pageStyles.th}>Rate Rs.</th>
                          <th style={pageStyles.th}>Source / Brand</th>
                        </tr>
                      </thead>
                      <tbody>
                        {BASIC_MATERIAL_RATES.map((mat, idx) => (
                          <tr key={mat.slNo} style={idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}>
                            <td style={pageStyles.td}>{mat.slNo}</td>
                            <td style={pageStyles.td}>{mat.description}</td>
                            <td style={pageStyles.td}>{mat.uom}</td>
                            <td style={{ ...pageStyles.td, color: "#94a3b8" }}>—</td>
                            <td style={{ ...pageStyles.td, color: "#94a3b8" }}>—</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrapper>
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
                <label style={pageStyles.field}>
                  Material Specification
                  <input
                    type="text"
                    value={materialSpecification}
                    onChange={(e) => setMaterialSpecification(e.target.value)}
                    style={pageStyles.input}
                    placeholder="e.g. AAC Blocks 600x200x200 / M25 RMC"
                  />
                </label>
                <label style={pageStyles.field}>
                  Brand Guidance
                  <input
                    type="text"
                    value={brandGuidance}
                    onChange={(e) => setBrandGuidance(e.target.value)}
                    style={pageStyles.input}
                    placeholder="e.g. UltraTech / Tata Tiscon / Fenesta"
                  />
                </label>
                <label style={pageStyles.field}>
                  Architect Validation Notes
                  <input
                    type="text"
                    value={validationNotes}
                    onChange={(e) => setValidationNotes(e.target.value)}
                    style={pageStyles.input}
                    placeholder="Verified against structural & CAD schedule"
                  />
                </label>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", paddingTop: 12, borderTop: "1px solid #e5d7f7" }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                  <button
                    type="button"
                    disabled={savingDraft || validating}
                    onClick={handleSaveDraft}
                    style={pageStyles.secondaryBtn}
                  >
                    {savingDraft ? "Saving Draft…" : "Save Changes (Draft)"}
                  </button>
                  <button
                    type="button"
                    disabled={savingDraft || validating}
                    onClick={handleValidateBoq}
                    style={pageStyles.primaryBtn}
                  >
                    {validating
                      ? "Validating BOQ…"
                      : isValidated
                        ? "Re-Validate BOQ"
                        : "Validate & Approve BOQ"}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!isValidated}
                  title={
                    isValidated
                      ? "Send this validated BOQ to a builder for estimation"
                      : "Validate BOQ first before sending to builders"
                  }
                  onClick={() =>
                    navigate(
                      `/architect/invite?projectId=${encodeURIComponent(projectId)}&version=${encodeURIComponent(String(resolvedVersion))}`
                    )
                  }
                  style={{
                    ...pageStyles.primaryBtn,
                    background: isValidated ? "#A8AE8A" : "#94a3b8",
                    cursor: isValidated ? "pointer" : "not-allowed",
                  }}
                >
                  Send Validated BOQ to Builder →
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
