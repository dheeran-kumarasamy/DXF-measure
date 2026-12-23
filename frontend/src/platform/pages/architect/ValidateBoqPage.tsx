import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { apiUrl } from "../../services/api";
import { BASIC_MATERIAL_RATES } from "../../bridge/abstractEstimateTemplate.js";
import { StatusPill } from "../../components/ui/StatusPill";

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
  const [showOnlyFilled, setShowOnlyFilled] = useState(false);
  const [activeGroupIdx, setActiveGroupIdx] = useState(0);
  const [hoveredInsertKey, setHoveredInsertKey] = useState<string | null>(null);
  const [recentlyInsertedIdx, setRecentlyInsertedIdx] = useState<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const groupRowRefs = useRef<Record<number, HTMLTableSectionElement | null>>({});

  const filledCount = useMemo(
    () =>
      items.filter(
        (row) => String(row.qty ?? "").trim() !== "" || String(row.rate ?? "").trim() !== ""
      ).length,
    [items]
  );

  // Group BOQ items consecutively by Stage + Heading while preserving original `items` indices.
  const boqGroups = useMemo(() => {
    const groups: Array<{
      stageName: string;
      heading1: string;
      heading2: string;
      displayHeading: string;
      entries: Array<{ row: BoqLineItem; idx: number }>;
    }> = [];

    items.forEach((row, idx) => {
      if (showOnlyFilled) {
        const hasQty = String(row.qty ?? "").trim() !== "";
        const hasRate = String(row.rate ?? "").trim() !== "";
        if (!hasQty && !hasRate && recentlyInsertedIdx !== idx) {
          return;
        }
      }
      const stageName = String(row.stageName || "").trim();
      const heading1 = String(row.heading1 || "").trim();
      const heading2 = String(row.heading2 || "").trim();
      const prev = groups[groups.length - 1];
      if (
        prev &&
        prev.stageName === stageName &&
        prev.heading1 === heading1 &&
        prev.heading2 === heading2
      ) {
        prev.entries.push({ row, idx });
      } else {
        const displayHeading =
          heading1 && heading2 && heading1 !== heading2 && heading1 !== stageName
            ? `${heading1} · ${heading2}`
            : heading2 || heading1 || "General";
        groups.push({
          stageName,
          heading1,
          heading2,
          displayHeading,
          entries: [{ row, idx }],
        });
      }
    });
    return groups;
  }, [items, showOnlyFilled, recentlyInsertedIdx]);

  const distinctStages = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ stage: string; firstGroupIdx: number }> = [];
    boqGroups.forEach((g, gIdx) => {
      const label = g.stageName || "General";
      if (!seen.has(label)) {
        seen.add(label);
        out.push({ stage: label, firstGroupIdx: gIdx });
      }
    });
    return out;
  }, [boqGroups]);

  useEffect(() => {
    if (activeGroupIdx >= boqGroups.length) {
      setActiveGroupIdx(Math.max(0, boqGroups.length - 1));
    }
  }, [boqGroups.length, activeGroupIdx]);

  function handleTableScroll() {
    const container = scrollContainerRef.current;
    if (!container || boqGroups.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    // Account for sticky <thead> height (~32px) inside the scroll box
    const threshold = containerTop + 42;
    let current = 0;
    for (let i = 0; i < boqGroups.length; i += 1) {
      const el = groupRowRefs.current[i];
      if (!el) continue;
      if (el.getBoundingClientRect().top <= threshold) {
        current = i;
      } else {
        break;
      }
    }
    setActiveGroupIdx((prev) => (prev === current ? prev : current));
  }

  function jumpToGroup(groupIdx: number) {
    const container = scrollContainerRef.current;
    const target = groupRowRefs.current[groupIdx];
    if (!container || !target) return;
    const containerTop = container.getBoundingClientRect().top;
    const targetTop = target.getBoundingClientRect().top;
    const delta = targetTop - containerTop - 32; // leave room for sticky <thead>
    container.scrollTo({ top: Math.max(0, container.scrollTop + delta), behavior: "smooth" });
    setActiveGroupIdx(groupIdx);
  }

  function updateGroupMeta(
    indices: number[],
    patch: Partial<Pick<BoqLineItem, "stageName" | "heading1" | "heading2">>
  ) {
    const idxSet = new Set(indices);
    setItems((prev) => prev.map((row, idx) => (idxSet.has(idx) ? { ...row, ...patch } : row)));
    setSuccessMsg("");
  }

  function insertItemRowAt(
    insertIdx: number,
    template: { stageName: string; heading1: string; heading2: string }
  ) {
    setItems((prev) => {
      const safeIdx = Math.max(0, Math.min(insertIdx, prev.length));
      const nextRow: BoqLineItem = {
        item: "",
        qty: "",
        uom: "cft",
        source: "architect_additional",
        stageName: template.stageName || "Ground Floor",
        heading1: template.heading1 || "Additional Work",
        heading2: template.heading2 || "",
      };
      const copy = [...prev];
      copy.splice(safeIdx, 0, nextRow);
      return copy;
    });
    setHoveredInsertKey(null);
    setRecentlyInsertedIdx(insertIdx);
    setSuccessMsg("");
  }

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
      let rawItems: any = boqData.items ?? boqData.parsed_data ?? [];
      if (typeof rawItems === "string") {
        try {
          rawItems = JSON.parse(rawItems);
        } catch {
          rawItems = [];
        }
      }
      if (rawItems && !Array.isArray(rawItems) && Array.isArray(rawItems.items)) {
        rawItems = rawItems.items;
      }
      if (!Array.isArray(rawItems)) {
        rawItems = [];
      }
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

  const urlVersion = searchParams.get("version") || "";
  useEffect(() => {
    void loadAll(urlVersion || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, urlVersion]);

  useEffect(() => {
    if (recentlyInsertedIdx === null) return;
    const timer = window.setTimeout(() => setRecentlyInsertedIdx(null), 1800);
    return () => window.clearTimeout(timer);
  }, [recentlyInsertedIdx]);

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
    setRecentlyInsertedIdx(items.length);
    setSuccessMsg("");
  }

  function removeItemRow(index: number) {
    setItems((prev) => prev.filter((_, idx) => idx !== index));
    setHoveredInsertKey(null);
    setRecentlyInsertedIdx(null);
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
    <div className="architect-theme space-y-4">
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1e293b]/10 bg-[#f8fafc] p-5 sm:p-6">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
              PlanOHub.in · Architect Workspace
            </div>
            <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b] break-words">
              Validate BOQ{project?.name ? ` — ${project.name}` : ""}
            </h1>
            <p className="mt-1.5 text-sm font-medium leading-relaxed text-[#64748b]">
              Review quantities generated from DXF takeoff, refine material specifications, and validate before sending to builders.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              className="posh-btn-charcoal !min-h-[40px] !px-4 text-sm"
              onClick={() => navigate(`/architect/project/${projectId}/takeoff`)}
            >
              Upload New DXF / Takeoff
            </button>
            <button
              type="button"
              className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
              onClick={() => navigate(`/architect/project/${projectId}`)}
            >
              Back to Project
            </button>
          </div>
        </div>

        <div className="grid gap-4 p-5 sm:p-6">
          {loading ? (
            <div className="py-6 text-sm font-medium text-[#64748b]">Loading BOQ for validation…</div>
          ) : !boqRecord ? (
            <div className="grid gap-3 rounded-2xl border border-dashed border-[#1e293b]/20 bg-[#f8fafc] p-6">
              {error && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                  {error}
                </div>
              )}
              <strong className="text-base font-bold text-[#1e293b]">
                No BOQ has been generated for this project yet.
              </strong>
              <span className="text-sm font-medium text-[#64748b]">
                Upload a DXF floor plan first so the application can run geometry takeoff and generate the BOQ.
              </span>
              <div>
                <button
                  type="button"
                  className="posh-btn-olive !min-h-[40px] !px-5 text-sm"
                  onClick={() => navigate(`/architect/project/${projectId}/takeoff`)}
                >
                  Upload DXF &amp; Generate BOQ
                </button>
              </div>
            </div>
          ) : (
            <>
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                  isValidated
                    ? "border-emerald-200 bg-emerald-50"
                    : "border-amber-200 bg-amber-50"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <StatusPill variant={isValidated ? "success" : "warning"}>
                    {isValidated ? "Validated by Architect" : "Pending Architect Validation"}
                  </StatusPill>
                  <span className="text-sm font-medium text-[#1e293b]">
                    Version <strong className="tabular-mono">v{resolvedVersion}</strong> · Source:{" "}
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
                    className="posh-input !w-auto max-w-[260px] !min-h-[38px] text-sm"
                  >
                    {versions.map((v) => (
                      <option key={v.id} value={String(v.version)}>
                        v{v.version} — {v.validationStatus === "pending_validation" ? "Pending" : "Validated"}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {error && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                  {error}
                </div>
              )}
              {successMsg && (
                <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
                  {successMsg}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <strong className="text-sm font-bold text-[#1e293b]">
                    BOQ Line Items ({showOnlyFilled ? `${filledCount} of ${items.length}` : items.length})
                  </strong>
                  <div
                    role="group"
                    aria-label="Filter BOQ line items"
                    className="inline-flex items-center gap-1 rounded-full border border-[#1e293b]/10 bg-[#f1f5f9] p-1"
                  >
                    <button
                      type="button"
                      onClick={() => setShowOnlyFilled(false)}
                      className={`rounded-full px-3 py-1 text-xs font-bold transition-colors ${
                        !showOnlyFilled ? "bg-[#1e293b] text-white" : "text-[#475569] hover:text-[#1e293b]"
                      }`}
                    >
                      All Items ({items.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowOnlyFilled(true)}
                      className={`rounded-full px-3 py-1 text-xs font-bold transition-colors ${
                        showOnlyFilled ? "bg-[#A8AE8A] text-white" : "text-[#475569] hover:text-[#1e293b]"
                      }`}
                    >
                      Non-blank Only ({filledCount})
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {distinctStages.length > 1 &&
                    distinctStages.map((st) => {
                      const activeStageLabel = boqGroups[activeGroupIdx]?.stageName || "General";
                      const isActive = activeStageLabel === st.stage;
                      return (
                        <button
                          key={st.stage}
                          type="button"
                          onClick={() => jumpToGroup(st.firstGroupIdx)}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            isActive
                              ? "border-[#f97316] bg-[#fff7ed] text-[#c2410c]"
                              : "border-[#1e293b]/15 bg-white text-[#475569] hover:border-[#A8AE8A]"
                          }`}
                        >
                          {st.stage}
                        </button>
                      );
                    })}
                  {items.length === 0 && (
                    <button type="button" className="posh-btn-ghost !min-h-[32px] !px-3 text-xs" onClick={addItemRow}>
                      + Add Line Item
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable BOQ Container with Pinned Active Stage / Heading Banner */}
              <div
                style={{
                  border: "1px solid var(--border, #e2e8f0)",
                  borderRadius: 10,
                  overflow: "hidden",
                  background: "#ffffff",
                }}
              >
                {boqGroups.length > 0 && (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "7px 12px",
                      background: "#1e293b",
                      color: "#f8fafc",
                      fontSize: 11.5,
                      borderBottom: "2px solid #f97316",
                    }}
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 700,
                          textTransform: "uppercase",
                          letterSpacing: "0.1em",
                          color: "#fdba74",
                        }}
                      >
                        Current Stage
                      </span>
                      <strong style={{ fontSize: 12, color: "#ffffff" }}>
                        {boqGroups[activeGroupIdx]?.stageName || "General"}
                      </strong>
                      <span style={{ color: "rgba(248, 250, 252, 0.35)" }}>•</span>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 700,
                          textTransform: "uppercase",
                          letterSpacing: "0.1em",
                          color: "#cbd5e1",
                        }}
                      >
                        Heading
                      </span>
                      <strong style={{ fontSize: 11.5, color: "#e2e8f0" }}>
                        {boqGroups[activeGroupIdx]?.displayHeading || "General"}
                      </strong>
                    </div>
                    <span style={{ fontSize: 10.5, color: "#cbd5e1" }}>
                      Section {activeGroupIdx + 1} of {boqGroups.length} ·{" "}
                      {boqGroups[activeGroupIdx]?.entries.length || 0} item(s)
                    </span>
                  </div>
                )}

                <div
                  ref={scrollContainerRef}
                  onScroll={handleTableScroll}
                  style={{
                    width: "100%",
                    maxHeight: "65vh",
                    overflowY: "auto",
                    overflowX: "hidden",
                    WebkitOverflowScrolling: "touch",
                    paddingBottom: 14,
                  }}
                >
                  <table
                    style={{
                      width: "100%",
                      minWidth: 0,
                      tableLayout: "fixed",
                      borderCollapse: "separate",
                      borderSpacing: 0,
                      fontSize: 11.5,
                    }}
                  >
                    <thead>
                      <tr>
                        {[
                          { label: "Sl.No", width: "12%", align: "left" as const },
                          { label: "Item Description", width: "44%", align: "left" as const },
                          { label: "Qty", width: "11%", align: "right" as const },
                          { label: "UOM", width: "9%", align: "left" as const },
                          { label: "Rate", width: "11%", align: "right" as const },
                          { label: "Amount", width: "13%", align: "right" as const },
                        ].map((col) => (
                          <th
                            key={col.label}
                            style={{
                              position: "sticky",
                              top: 0,
                              zIndex: 6,
                              background: "#f1f5f9",
                              color: "#475569",
                              fontWeight: 700,
                              textTransform: "uppercase",
                              fontSize: 10.5,
                              letterSpacing: "0.08em",
                              padding: "8px 8px",
                              width: col.width,
                              textAlign: col.align,
                              whiteSpace: "normal",
                              wordBreak: "normal",
                              borderBottom: "1px solid #cbd5e1",
                            }}
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    {boqGroups.length === 0 && showOnlyFilled && (
                      <tbody>
                        <tr>
                          <td
                            colSpan={6}
                            className="bg-[#f8fafc] px-4 py-6 text-center text-sm font-medium text-[#64748b]"
                          >
                            <div className="mb-3">
                              No non-blank items yet. Enter a Qty or Rate on any row, or switch back to all items.
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowOnlyFilled(false)}
                              className="posh-btn-ghost !min-h-[34px] !px-3.5 text-xs"
                            >
                              Show All Items ({items.length})
                            </button>
                          </td>
                        </tr>
                      </tbody>
                    )}
                    {boqGroups.map((group, gIdx) => {
                      const groupIndices = group.entries.map((e) => e.idx);
                      const compactInput: React.CSSProperties = {
                        width: "100%",
                        minWidth: 0,
                        boxSizing: "border-box",
                        fontSize: 11.5,
                        lineHeight: 1.35,
                        padding: "4px 7px",
                        height: 28,
                        border: "1px solid rgba(30, 41, 59, 0.16)",
                        borderRadius: 6,
                        background: "#ffffff",
                        color: "#1e293b",
                      };
                      const groupInput: React.CSSProperties = {
                        background: "#ffffff",
                        border: "1px solid rgba(30, 41, 59, 0.18)",
                        borderRadius: 5,
                        padding: "2px 6px",
                        fontSize: 11,
                        fontWeight: 600,
                        color: "#1e293b",
                        height: 24,
                        boxSizing: "border-box",
                      };
                      return (
                        <tbody
                          key={gIdx}
                          ref={(el) => {
                            groupRowRefs.current[gIdx] = el;
                          }}
                          data-group-idx={gIdx}
                        >
                          <tr>
                            <td
                              colSpan={6}
                              style={{
                                background: "#f8fafc",
                                borderTop: gIdx === 0 ? "none" : "2px solid #cbd5e1",
                                borderBottom: "1px solid #e2e8f0",
                                borderLeft: "4px solid #f97316",
                                padding: "6px 10px",
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  flexWrap: "wrap",
                                  alignItems: "center",
                                  gap: 8,
                                }}
                              >
                                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: "#64748b", letterSpacing: "0.06em", flex: "1 1 180px", minWidth: 0 }}>
                                  Stage
                                  <input
                                    type="text"
                                    value={group.stageName}
                                    onChange={(e) => updateGroupMeta(groupIndices, { stageName: e.target.value })}
                                    placeholder="Ground Floor"
                                    style={{ ...groupInput, width: "100%", minWidth: 0 }}
                                  />
                                </label>
                                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: "#64748b", letterSpacing: "0.06em", flex: "1 1 180px", minWidth: 0 }}>
                                  Heading
                                  <input
                                    type="text"
                                    value={group.heading1}
                                    onChange={(e) => updateGroupMeta(groupIndices, { heading1: e.target.value })}
                                    placeholder="Masonry / RCC"
                                    style={{ ...groupInput, width: "100%", minWidth: 0 }}
                                  />
                                </label>
                                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, fontWeight: 700, textTransform: "uppercase", color: "#64748b", letterSpacing: "0.06em", flex: "1 1 180px", minWidth: 0 }}>
                                  Sub-heading
                                  <input
                                    type="text"
                                    value={group.heading2}
                                    onChange={(e) => updateGroupMeta(groupIndices, { heading2: e.target.value })}
                                    placeholder="Section"
                                    style={{ ...groupInput, width: "100%", minWidth: 0 }}
                                  />
                                </label>
                                <span style={{ fontSize: 10, color: "#64748b", fontWeight: 600 }}>
                                  ({group.entries.length} item{group.entries.length === 1 ? "" : "s"})
                                </span>
                              </div>
                            </td>
                          </tr>
                          {group.entries.map(({ row, idx }, localIdx) => {
                            const qNum = Number(row.qty);
                            const rNum = Number(row.rate);
                            const amt =
                              row.qty !== "" && row.rate !== "" && Number.isFinite(qNum) && Number.isFinite(rNum)
                                ? (qNum * rNum).toFixed(2)
                                : "—";
                            const descRows = Math.max(1, Math.min(6, Math.ceil((row.item || "").length / 46)));
                            const topInsertKey = `${gIdx}-before-${idx}`;
                            const bottomInsertKey = `${gIdx}-after-${idx}`;
                            const showTopLine = hoveredInsertKey === topInsertKey;
                            const showBottomLine = hoveredInsertKey === bottomInsertKey;
                            const isJustInserted = recentlyInsertedIdx === idx;
                            const rowBaseBg = isJustInserted
                              ? "rgba(168, 174, 138, 0.16)"
                              : localIdx % 2 === 0
                                ? "#ffffff"
                                : "#f8fafc";
                            const lineHighlightShadow = [
                              showTopLine ? "inset 0 2px 0 #A8AE8A" : "",
                              showBottomLine ? "inset 0 -2px 0 #A8AE8A" : "",
                            ]
                              .filter(Boolean)
                              .join(", ") || undefined;
                            const sharedCellStyle: React.CSSProperties = {
                              background: rowBaseBg,
                              boxShadow: lineHighlightShadow,
                              padding: "8px 8px",
                              verticalAlign: "middle",
                              borderBottom: "1px solid rgba(30, 41, 59, 0.08)",
                              color: "#1e293b",
                              transition: "background-color 180ms ease",
                            };
                            const seamBtnStyle = (active: boolean, edge: "top" | "bottom"): React.CSSProperties => ({
                              position: "absolute",
                              [edge]: -9,
                              left: 8,
                              zIndex: active ? 5 : 4,
                              width: 17,
                              height: 17,
                              borderRadius: 999,
                              border: `1.5px solid ${active ? "#1e293b" : "#A8AE8A"}`,
                              background: active ? "#A8AE8A" : "#ffffff",
                              color: active ? "#ffffff" : "#5f6640",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              padding: 0,
                              cursor: "pointer",
                              boxShadow: active
                                ? "0 0 0 2px rgba(168, 174, 138, 0.28)"
                                : "0 1px 2px rgba(15, 23, 42, 0.12)",
                              transform: active ? "scale(1.12)" : "scale(1)",
                              transition: "all 120ms ease",
                            });
                            return (
                              <tr key={idx}>
                                <td
                                  style={{
                                    ...sharedCellStyle,
                                    position: "relative",
                                    overflow: "visible",
                                    fontSize: 11,
                                    color: "#475569",
                                    whiteSpace: "normal",
                                    wordBreak: "break-word",
                                  }}
                                >
                                  {localIdx === 0 && (
                                    <button
                                      type="button"
                                      title={`Insert row above ${row.slNo || idx + 1}`}
                                      aria-label={`Insert row above ${row.slNo || idx + 1}`}
                                      onMouseEnter={() => setHoveredInsertKey(topInsertKey)}
                                      onMouseLeave={() => setHoveredInsertKey((k) => (k === topInsertKey ? null : k))}
                                      onFocus={() => setHoveredInsertKey(topInsertKey)}
                                      onBlur={() => setHoveredInsertKey((k) => (k === topInsertKey ? null : k))}
                                      onClick={() => insertItemRowAt(idx, group)}
                                      style={seamBtnStyle(showTopLine, "top")}
                                    >
                                      <Plus size={10} strokeWidth={2.75} />
                                    </button>
                                  )}

                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "space-between",
                                      gap: 6,
                                      minHeight: 28,
                                    }}
                                  >
                                    <div style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 4, minWidth: 0 }}>
                                      <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                                        {row.slNo || idx + 1}
                                      </span>
                                      {row.populatedFromDxf ? (
                                        <span
                                          style={{
                                            padding: "1px 5px",
                                            borderRadius: 999,
                                            fontSize: 9,
                                            fontWeight: 700,
                                            background: "#dcfce7",
                                            color: "#166534",
                                          }}
                                        >
                                          DXF
                                        </span>
                                      ) : null}
                                    </div>
                                    <button
                                      type="button"
                                      title={`Delete row ${row.slNo || idx + 1}`}
                                      aria-label={`Delete row ${row.slNo || idx + 1}`}
                                      onClick={() => removeItemRow(idx)}
                                      onMouseEnter={(e) => {
                                        e.currentTarget.style.background = "#fef2f2";
                                        e.currentTarget.style.borderColor = "#dc2626";
                                        e.currentTarget.style.color = "#b91c1c";
                                      }}
                                      onMouseLeave={(e) => {
                                        e.currentTarget.style.background = "#ffffff";
                                        e.currentTarget.style.borderColor = "rgba(220, 38, 38, 0.30)";
                                        e.currentTarget.style.color = "#dc2626";
                                      }}
                                      style={{
                                        width: 22,
                                        height: 22,
                                        borderRadius: 5,
                                        border: "1px solid rgba(220, 38, 38, 0.30)",
                                        background: "#ffffff",
                                        color: "#dc2626",
                                        display: "inline-flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        padding: 0,
                                        cursor: "pointer",
                                        flexShrink: 0,
                                        transition: "all 120ms ease",
                                      }}
                                    >
                                      <Trash2 size={11} strokeWidth={2.2} />
                                    </button>
                                  </div>

                                  <button
                                    type="button"
                                    title={`Insert row below ${row.slNo || idx + 1}`}
                                    aria-label={`Insert row below ${row.slNo || idx + 1}`}
                                    onMouseEnter={() => setHoveredInsertKey(bottomInsertKey)}
                                    onMouseLeave={() => setHoveredInsertKey((k) => (k === bottomInsertKey ? null : k))}
                                    onFocus={() => setHoveredInsertKey(bottomInsertKey)}
                                    onBlur={() => setHoveredInsertKey((k) => (k === bottomInsertKey ? null : k))}
                                    onClick={() => insertItemRowAt(idx + 1, group)}
                                    style={seamBtnStyle(showBottomLine, "bottom")}
                                  >
                                    <Plus size={10} strokeWidth={2.75} />
                                  </button>
                                </td>
                                <td style={{ ...sharedCellStyle, overflowWrap: "anywhere", wordBreak: "break-word" }}>
                                  <textarea
                                    rows={descRows}
                                    value={row.item}
                                    onChange={(e) => updateItem(idx, { item: e.target.value })}
                                    style={{
                                      ...compactInput,
                                      height: "auto",
                                      minHeight: 28,
                                      resize: "vertical",
                                      fontFamily: "inherit",
                                      whiteSpace: "pre-wrap",
                                      wordBreak: "break-word",
                                      overflowWrap: "anywhere",
                                    }}
                                    placeholder="BOQ work item"
                                  />
                                </td>
                                <td style={{ ...sharedCellStyle }}>
                                  <input
                                    type="number"
                                    step="any"
                                    min={0}
                                    value={row.qty}
                                    onChange={(e) => updateItem(idx, { qty: e.target.value })}
                                    style={{ ...compactInput, textAlign: "right", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", padding: "4px 5px" }}
                                    placeholder="blank"
                                  />
                                </td>
                                <td style={{ ...sharedCellStyle }}>
                                  <input
                                    type="text"
                                    value={row.uom}
                                    onChange={(e) => updateItem(idx, { uom: e.target.value })}
                                    style={{ ...compactInput, padding: "4px 5px" }}
                                    placeholder="cft/sft"
                                  />
                                </td>
                                <td style={{ ...sharedCellStyle }}>
                                  <input
                                    type="number"
                                    step="any"
                                    min={0}
                                    value={row.rate ?? ""}
                                    onChange={(e) => updateItem(idx, { rate: e.target.value })}
                                    style={{ ...compactInput, textAlign: "right", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", padding: "4px 5px" }}
                                    placeholder="blank"
                                  />
                                </td>
                                <td
                                  style={{
                                    ...sharedCellStyle,
                                    fontSize: 11,
                                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                                    textAlign: "right",
                                    color: "#334155",
                                    whiteSpace: "normal",
                                    wordBreak: "break-word",
                                  }}
                                >
                                  {amt}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      );
                    })}
                  </table>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-[#1e293b]/10">
                <button
                  type="button"
                  onClick={() => setShowMaterialRates((v) => !v)}
                  className="flex w-full items-center justify-between bg-[#f8fafc] px-4 py-3 text-left text-sm font-bold text-[#1e293b] hover:bg-[#f1f5f9]"
                >
                  <span>List of Rates of Basic Materials (18 items — blank for tenderer)</span>
                  <span className="text-xs font-semibold text-[#64748b]">
                    {showMaterialRates ? "Hide" : "Show"}
                  </span>
                </button>
                {showMaterialRates && (
                  <div className="overflow-x-auto bg-white">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr className="border-y border-[#1e293b]/10 bg-[#f8fafc]">
                          <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">S.No</th>
                          <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Description of Materials</th>
                          <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Unit</th>
                          <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Rate Rs.</th>
                          <th className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Source / Brand</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1e293b]/10">
                        {BASIC_MATERIAL_RATES.map((mat, idx) => (
                          <tr key={mat.slNo} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                            <td className="px-4 py-2.5 text-sm font-medium tabular-mono text-[#475569]">{mat.slNo}</td>
                            <td className="px-4 py-2.5 text-sm font-medium text-[#1e293b]">{mat.description}</td>
                            <td className="px-4 py-2.5 text-sm font-medium text-[#475569]">{mat.uom}</td>
                            <td className="px-4 py-2.5 text-sm text-[#94a3b8]">—</td>
                            <td className="px-4 py-2.5 text-sm text-[#94a3b8]">—</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="space-y-1.5">
                  <label htmlFor="val-mat-spec" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    Material Specification
                  </label>
                  <input
                    id="val-mat-spec"
                    type="text"
                    value={materialSpecification}
                    onChange={(e) => setMaterialSpecification(e.target.value)}
                    className="posh-input"
                    placeholder="e.g. AAC Blocks 600x200x200 / M25 RMC"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="val-brand" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    Brand Guidance
                  </label>
                  <input
                    id="val-brand"
                    type="text"
                    value={brandGuidance}
                    onChange={(e) => setBrandGuidance(e.target.value)}
                    className="posh-input"
                    placeholder="e.g. UltraTech / Tata Tiscon / Fenesta"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="val-notes" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    Architect Validation Notes
                  </label>
                  <input
                    id="val-notes"
                    type="text"
                    value={validationNotes}
                    onChange={(e) => setValidationNotes(e.target.value)}
                    className="posh-input"
                    placeholder="Verified against structural & CAD schedule"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1e293b]/10 pt-4">
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    disabled={savingDraft || validating}
                    onClick={handleSaveDraft}
                    className="posh-btn-ghost !min-h-[42px] !px-4 text-sm disabled:opacity-50"
                  >
                    {savingDraft ? "Saving Draft…" : "Save Changes (Draft)"}
                  </button>
                  <button
                    type="button"
                    disabled={savingDraft || validating}
                    onClick={handleValidateBoq}
                    className="posh-btn-charcoal !min-h-[42px] !px-5 text-sm disabled:opacity-50"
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
                  className="posh-btn-olive !min-h-[42px] !px-5 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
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
