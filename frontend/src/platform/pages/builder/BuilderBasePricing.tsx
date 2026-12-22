import { Fragment, useEffect, useMemo, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  Layers,
  Package,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  type BasePriceItem,
  getBasePricing,
  addBasePrice,
  clearBasePricing,
  saveBasePricing,
} from "../../services/basePricingStore";
import TableWrapper from "../../components/TableWrapper";
import { apiUrl } from "../../services/api";
import { formatINR } from "../../services/currency";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill } from "../../components/ui/StatusPill";

const RESIDENTIAL_BOQ_URL = new URL("../../data/boq-residential.json", import.meta.url).href;
const COMMERCIAL_BOQ_URL = new URL("../../data/boq-commercial-updated.json", import.meta.url).href;
const INDUSTRIAL_BOQ_URL = new URL("../../data/boq-Industrial.json", import.meta.url).href;

const BOQ_SOURCES: Array<{ url: string; boqType: string }> = [
  { url: RESIDENTIAL_BOQ_URL, boqType: "Residential" },
  { url: COMMERCIAL_BOQ_URL, boqType: "Commercial" },
  { url: INDUSTRIAL_BOQ_URL, boqType: "Industrial" },
];

interface ColumnMapping {
  item: string;
  rate: string;
  uom?: string;
  category: string;
}

interface ParseDiagnostics {
  detectedHeaderRow?: number;
  totalRows?: number;
  missingItemRows?: number;
  missingRateRows?: number;
  zeroOrNegativeRateRows?: number;
}

interface UploadDiagnostics {
  totalRows?: number;
  nonEmptyRows?: number;
  importedRows?: number;
  invalidRows?: number;
  missingItemRows?: number;
  missingRateRows?: number;
  zeroOrNegativeRateRows?: number;
  duplicateMerged?: number;
}

interface StarterTemplateRow extends BasePriceItem {
  sourceKey?: string;
}

function inferBoqCategory(description: string): BasePriceItem["category"] {
  const text = description.toLowerCase();

  if (
    /(nmr|labou?r|mason|carpenter|helper|bar ?bender|painter|plumber|electrician|manpower|per day|shift of 8 hrs|lifting|loading|shifting|unloading|cleaning|\bwm\b|\bmm\b)/.test(
      text
    )
  ) {
    return "Labor";
  }

  if (/(machine|machinery|equipment|excavator|crane|roller|drilling|vibrator|compressor|batching)/.test(text)) {
    return "Machinery";
  }

  if (/(tax|gst|transport|freight|overhead|misc)/.test(text)) {
    return "Other";
  }

  return "Material";
}

export default function BuilderBasePricing() {
  const [items, setItems] = useState<BasePriceItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  const [form, setForm] = useState<BasePriceItem>({
    item: "",
    rate: 0,
    uom: "",
    category: "Material",
    boqType: "Manual",
  });

  // File upload states
  const [uploadMode, setUploadMode] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [previewData, setPreviewData] = useState<any[]>([]);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({
    item: "",
    rate: "",
    uom: "",
    category: "",
  });
  const [availableColumns, setAvailableColumns] = useState<string[]>([]);
  const [parseDiagnostics, setParseDiagnostics] = useState<ParseDiagnostics | null>(null);
  const [lastUploadDiagnostics, setLastUploadDiagnostics] = useState<UploadDiagnostics | null>(null);
  const [templateRows, setTemplateRows] = useState<StarterTemplateRow[]>([]);
  const [templateCsv, setTemplateCsv] = useState<string>("");
  const [templateLoading, setTemplateLoading] = useState(false);
  const [editingKey, setEditingKey] = useState<{ item: string; uom: string } | null>(null);
  const [editRate, setEditRate] = useState<number>(0);
  const [boqItems, setBoqItems] = useState<BasePriceItem[]>([]);
  const [boqLoading, setBoqLoading] = useState(false);

  useEffect(() => {
    setItems(getBasePricing());
    loadStarterTemplate();
    loadBoqItems();
  }, []);

  async function loadStarterTemplate() {
    setTemplateLoading(true);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(apiUrl("/api/base-pricing/template"), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) throw new Error("Failed to load starter template");

      const data = await response.json();
      setTemplateRows(Array.isArray(data.rows) ? data.rows : []);
      setTemplateCsv(String(data.csv || ""));
    } catch (err) {
      console.error("Load starter template error:", err);
    } finally {
      setTemplateLoading(false);
    }
  }

  async function loadBoqItems() {
    setBoqLoading(true);
    try {
      const boqData = await Promise.all(
        BOQ_SOURCES.map(async (source) => ({
          ...source,
          data: await fetch(source.url).then((r) => r.json()),
        }))
      );

      const extractedItems: BasePriceItem[] = [];

      for (const source of boqData) {
        if (Array.isArray(source.data.rows)) {
          for (const row of source.data.rows) {
            if (row.type === "line_item" && row.description && row.unit) {
              extractedItems.push({
                item: String(row.description).trim(),
                rate: 0,
                uom: String(row.unit).trim(),
                category: inferBoqCategory(String(row.description)),
                boqType: source.boqType,
              });
            }
          }
        }
      }

      if (extractedItems.length > 0) {
        const token = localStorage.getItem("token");
        try {
          const response = await fetch(apiUrl("/api/base-pricing/bulk-lookup"), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ items: extractedItems }),
          });

          if (response.ok) {
            const pricedItems = await response.json();

            // Preserve BOQ type from source file even if backend lookup response omits it.
            const sourceTypeByKey = new Map<string, string>();
            extractedItems.forEach((item) => {
              const key = `${String(item.item || "").trim().toLowerCase()}|${String(item.uom || "").trim().toLowerCase()}`;
              if (item.boqType) {
                sourceTypeByKey.set(key, item.boqType);
              }
            });

            const normalizedPricedItems: BasePriceItem[] = Array.isArray(pricedItems)
              ? pricedItems.map((item: any) => {
                  const key = `${String(item?.item || "").trim().toLowerCase()}|${String(item?.uom || "").trim().toLowerCase()}`;
                  return {
                    item: String(item?.item || "").trim(),
                    rate: Number(item?.rate || 0),
                    uom: String(item?.uom || "").trim(),
                    category: (item?.category || "Material") as BasePriceItem["category"],
                    boqType: String(item?.boqType || sourceTypeByKey.get(key) || "").trim() || undefined,
                  };
                })
              : extractedItems;

            setBoqItems(normalizedPricedItems);
          } else {
            setBoqItems(extractedItems);
          }
        } catch {
          setBoqItems(extractedItems);
        }
      }
    } catch (err) {
      console.error("Load BOQ items error:", err);
    } finally {
      setBoqLoading(false);
    }
  }

  function mergeUniqueItems(base: BasePriceItem[], incoming: BasePriceItem[]) {
    const merged = new Map<string, BasePriceItem>();
    [...base, ...incoming].forEach((item) => {
      const key = `${String(item.item || "").trim().toLowerCase()}|${String(item.uom || "").trim().toLowerCase()}`;
      merged.set(key, {
        item: String(item.item || "").trim(),
        rate: Number(item.rate || 0),
        uom: String(item.uom || "").trim(),
        category: (item.category || "Material") as BasePriceItem["category"],
        boqType: String(item.boqType || "").trim() || undefined,
      });
    });
    return Array.from(merged.values());
  }

  function handleLoadStarterTemplate() {
    if (!templateRows.length) {
      alert("Starter template is not available yet");
      return;
    }

    const allItemsToMerge = [...templateRows];
    if (boqItems.length > 0) {
      allItemsToMerge.push(...boqItems);
    }

    const merged = mergeUniqueItems(getBasePricing(), allItemsToMerge);
    saveBasePricing(merged);
    setItems(merged);
    const boqCount = boqItems.filter((item) => allItemsToMerge.includes(item)).length;
    alert(
      `Starter template loaded with ${templateRows.length} rows${boqCount > 0 ? ` + ${boqCount} BOQ items` : ""}. You can now edit or upload.`
    );
  }

  function handleDownloadTemplateCsv() {
    if (!templateCsv) {
      alert("Template CSV is not available");
      return;
    }

    const blob = new Blob([templateCsv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "builder-base-pricing-starter-template.csv";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  function handleAdd() {
    if (!form.item || form.rate <= 0) return;

    const normFormItem = form.item.trim().toLowerCase();
    const current = getBasePricing();
    const existingIdx = current.findIndex(
      (it) => it.item.trim().toLowerCase() === normFormItem
    );

    if (existingIdx !== -1) {
      // Update existing item's rate (and uom/category from form)
      current[existingIdx] = {
        ...current[existingIdx],
        rate: form.rate,
        uom: form.uom || current[existingIdx].uom,
        category: form.category || current[existingIdx].category,
      };
      saveBasePricing(current);
    } else {
      addBasePrice(form);
    }

    setItems(getBasePricing());
    setForm({ item: "", rate: 0, uom: "", category: "Material", boqType: "Manual" });
  }

  function handleClear() {
    clearBasePricing();
    setItems([]);
  }

  // File upload handlers
  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    setFile(selectedFile);

    const formData = new FormData();
    formData.append("file", selectedFile);

    try {
      const token = localStorage.getItem("token");
      const response = await fetch(apiUrl("/api/base-pricing/parse"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      if (!response.ok) throw new Error("Failed to parse file");

      const data = await response.json();
      setPreviewData(data.preview || []);
      setAvailableColumns(data.columns || []);
      setParseDiagnostics(data.diagnostics || null);

      // Auto-detect columns
      if (data.suggestedMapping) {
        setColumnMapping(data.suggestedMapping);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to upload file");
    }
  }

  async function handleConfirmUpload() {
    if (!file) return;

    const formData = new FormData();
    formData.append("file", file);
    formData.append("columnMapping", JSON.stringify(columnMapping));

    try {
      const token = localStorage.getItem("token");
      const response = await fetch(apiUrl("/api/base-pricing/upload"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      if (!response.ok) throw new Error("Failed to upload base pricing");

      const result = await response.json();

      // Add imported items to local storage
      if (result.items) {
        const merged = mergeUniqueItems(getBasePricing(), result.items);
        saveBasePricing(merged);
        setItems(merged);
      }

      setLastUploadDiagnostics(result.diagnostics || null);

      // Reset upload state
      setUploadMode(false);
      setFile(null);
      setPreviewData([]);
      setColumnMapping({ item: "", rate: "", uom: "", category: "" });
      setAvailableColumns([]);
      setParseDiagnostics(null);

      const mergedCount = Number(result?.diagnostics?.duplicateMerged || 0);
      alert(
        `Successfully imported ${result.count} pricing items${mergedCount > 0 ? ` (${mergedCount} duplicate rows merged)` : ""}`
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to upload");
    }
  }

  function resetUpload() {
    setUploadMode(false);
    setFile(null);
    setPreviewData([]);
    setColumnMapping({ item: "", rate: "", uom: "", category: "" });
    setAvailableColumns([]);
    setParseDiagnostics(null);
  }

  function handleStartEdit(it: BasePriceItem) {
    setEditingKey({ item: it.item, uom: it.uom });
    setEditRate(it.rate);
  }

  function handleSaveEdit() {
    if (!editingKey) return;

    const current = getBasePricing();
    const idx = current.findIndex(
      (it) =>
        it.item.trim().toLowerCase() === editingKey.item.trim().toLowerCase() &&
        it.uom.trim().toLowerCase() === editingKey.uom.trim().toLowerCase()
    );

    if (idx !== -1) {
      current[idx] = { ...current[idx], rate: editRate };
      saveBasePricing(current);
      setItems([...current]);
    }

    setEditingKey(null);
  }

  function handleCancelEdit() {
    setEditingKey(null);
  }

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) =>
      [item.item, item.uom, item.category, item.boqType]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(q))
    );
  }, [items, searchQuery]);

  const groupedItems = useMemo(() => {
    const categoryOrder: BasePriceItem["category"][] = ["Material", "Labor", "Machinery", "Other"];

    const grouped = filteredItems.reduce<Record<string, BasePriceItem[]>>((acc, item) => {
      const category = item.category || "Other";
      if (!acc[category]) {
        acc[category] = [];
      }
      acc[category].push(item);
      return acc;
    }, {});

    const orderedCategories = [
      ...categoryOrder.filter((category) => grouped[category]?.length),
      ...Object.keys(grouped)
        .filter((category) => !categoryOrder.includes(category as BasePriceItem["category"]))
        .sort((a, b) => a.localeCompare(b)),
    ];

    return orderedCategories.map((category) => ({
      category,
      items: [...grouped[category]].sort((a, b) => a.item.localeCompare(b.item)),
    }));
  }, [filteredItems]);

  const categoryCount = useMemo(
    () => new Set(items.map((it) => it.category || "Other")).size,
    [items]
  );

  const parseTotalRows = Number(parseDiagnostics?.totalRows || 0);
  const parseWarnings =
    Number(parseDiagnostics?.missingItemRows || 0) +
    Number(parseDiagnostics?.missingRateRows || 0) +
    Number(parseDiagnostics?.zeroOrNegativeRateRows || 0);
  const parseValidated = Math.max(0, parseTotalRows - parseWarnings);

  const isManualMode = !uploadMode;
  const isUploadMode = uploadMode;

  return (
    <div className="builder-theme space-y-4">
      {/* Workspace Hero Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Builder Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Base Pricing Management
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Maintain your company rate sheet for materials, labour, and machinery. Overheads and profit margins are applied separately during project estimation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-charcoal !min-h-[40px] !px-4 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            onClick={handleDownloadTemplateCsv}
            disabled={templateLoading || !templateCsv}
          >
            <Download size={15} />
            Download CSV Template
          </button>
          <button
            type="button"
            className="posh-btn-olive !min-h-[40px] !px-4 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            onClick={handleLoadStarterTemplate}
            disabled={templateLoading || boqLoading || templateRows.length === 0}
          >
            <Sparkles size={15} />
            {templateLoading || boqLoading ? "Loading Rates..." : "Load Expert Pricing"}
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Saved Rate Items"
          value={items.length}
          hint="Stored in your rate card"
          icon={<Package size={16} />}
        />
        <KpiCard
          label="Starter Template"
          value={templateRows.length}
          hint="PWD-aligned baseline items"
          accent="olive"
          icon={<Sparkles size={16} />}
        />
        <KpiCard
          label="BOQ Catalog Items"
          value={boqItems.length}
          hint="Residential, commercial & industrial"
          accent="orange"
          icon={<FileSpreadsheet size={16} />}
        />
        <KpiCard
          label="Active Categories"
          value={categoryCount}
          hint="Material, labour, machinery & other"
          accent="success"
          icon={<Layers size={16} />}
        />
      </div>

      {/* Input Mode Selector + Forms */}
      <div className="panel p-5 sm:p-6 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#1e293b]/10 pb-4">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Add or Import Base Rates
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Switch between entering a single line item or bulk importing an Excel/CSV rate sheet.
            </p>
          </div>
          <div className="inline-flex flex-wrap gap-1.5 rounded-xl bg-[#f1f5f9] p-1.5 w-fit">
            <button
              type="button"
              onClick={() => setUploadMode(false)}
              className={!uploadMode ? "posh-tab-selected" : "posh-tab-unselected"}
            >
              Manual Entry
            </button>
            <button
              type="button"
              onClick={() => setUploadMode(true)}
              className={uploadMode ? "posh-tab-selected" : "posh-tab-unselected"}
            >
              File Upload
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {/* Manual Entry Card */}
          <div
            className={`rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-5 space-y-4 transition-opacity ${
              isManualMode ? "opacity-100" : "opacity-60"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#1e293b]">Manual Entry Form</h3>
              <StatusPill variant={isManualMode ? "success" : "neutral"}>
                {isManualMode ? "Active" : "Inactive"}
              </StatusPill>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="bp-item-name" className="block text-[13px] font-semibold text-[#1e293b]">
                  Item Name
                </label>
                <input
                  id="bp-item-name"
                  className="posh-input"
                  placeholder="e.g. OPC 53 Grade Cement"
                  value={form.item}
                  onChange={(e) => setForm({ ...form, item: e.target.value })}
                  disabled={!isManualMode}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="bp-item-rate" className="block text-[13px] font-semibold text-[#1e293b]">
                  Base Rate (₹)
                </label>
                <input
                  id="bp-item-rate"
                  className="posh-input tabular-mono"
                  type="number"
                  min={0}
                  step="any"
                  placeholder="0.00"
                  value={form.rate}
                  onChange={(e) => setForm({ ...form, rate: Number(e.target.value) })}
                  disabled={!isManualMode}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="bp-item-uom" className="block text-[13px] font-semibold text-[#1e293b]">
                  Unit of Measure (UOM)
                </label>
                <input
                  id="bp-item-uom"
                  className="posh-input"
                  placeholder="e.g. bag, cum, sqm"
                  value={form.uom}
                  onChange={(e) => setForm({ ...form, uom: e.target.value })}
                  disabled={!isManualMode}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label htmlFor="bp-item-category" className="block text-[13px] font-semibold text-[#1e293b]">
                  Category
                </label>
                <select
                  id="bp-item-category"
                  className="posh-input"
                  value={form.category}
                  onChange={(e) =>
                    setForm({ ...form, category: e.target.value as BasePriceItem["category"] })
                  }
                  disabled={!isManualMode}
                >
                  <option>Material</option>
                  <option>Labor</option>
                  <option>Machinery</option>
                  <option>Other</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={handleAdd}
                disabled={!isManualMode}
                className="posh-btn-olive !min-h-[42px] !px-5 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Plus size={16} />
                Add Item
              </button>
            </div>
          </div>

          {/* File Upload Card */}
          <div
            className={`rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-5 space-y-4 transition-opacity ${
              isUploadMode ? "opacity-100" : "opacity-60"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[#1e293b]">Bulk File Upload</h3>
              <StatusPill variant={isUploadMode ? "success" : "neutral"}>
                {isUploadMode ? "Active" : "Inactive"}
              </StatusPill>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="bp-upload-file" className="block text-[13px] font-semibold text-[#1e293b]">
                Select Excel or CSV file (.xlsx, .xls, .csv)
              </label>
              <div className="rounded-xl border border-dashed border-[#1e293b]/20 bg-white p-3.5 flex items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
                  <Upload size={18} />
                </span>
                <input
                  id="bp-upload-file"
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileUpload}
                  disabled={!isUploadMode}
                  className="w-full text-sm text-[#1e293b] file:mr-3 file:rounded-lg file:border-0 file:bg-[#1e293b] file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-[#A8AE8A] file:cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
              </div>
            </div>

            {file && (
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                  Column Mapping
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <select
                    aria-label="Item column"
                    value={columnMapping.item}
                    onChange={(e) => setColumnMapping({ ...columnMapping, item: e.target.value })}
                    className="posh-input"
                    disabled={!isUploadMode}
                  >
                    <option value="">Item Column</option>
                    {availableColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Rate column"
                    value={columnMapping.rate}
                    onChange={(e) => setColumnMapping({ ...columnMapping, rate: e.target.value })}
                    className="posh-input"
                    disabled={!isUploadMode}
                  >
                    <option value="">Rate Column</option>
                    {availableColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="UOM column"
                    value={columnMapping.uom}
                    onChange={(e) => setColumnMapping({ ...columnMapping, uom: e.target.value })}
                    className="posh-input"
                    disabled={!isUploadMode}
                  >
                    <option value="">UOM Column</option>
                    {availableColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Category override column"
                    value={columnMapping.category}
                    onChange={(e) => setColumnMapping({ ...columnMapping, category: e.target.value })}
                    className="posh-input"
                    disabled={!isUploadMode}
                  >
                    <option value="">Category Column (optional)</option>
                    {availableColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-[#1e293b]/10 bg-white p-3 text-center">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">
                  Total Rows
                </div>
                <div className="mt-1 text-2xl font-extrabold tabular-mono text-[#1e293b]">
                  {parseTotalRows}
                </div>
              </div>
              <div className="rounded-xl border border-[#1e293b]/10 bg-white p-3 text-center">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">
                  Validated
                </div>
                <div className="mt-1 text-2xl font-extrabold tabular-mono text-[#16a34a]">
                  {parseValidated}
                </div>
              </div>
              <div className="rounded-xl border border-[#1e293b]/10 bg-white p-3 text-center">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">
                  Warnings
                </div>
                <div className="mt-1 text-2xl font-extrabold tabular-mono text-[#d97706]">
                  {parseWarnings}
                </div>
              </div>
            </div>

            {file && (
              <div className="flex flex-wrap justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={resetUpload}
                  disabled={!isUploadMode}
                  className="posh-btn-ghost !min-h-[40px] !px-4 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmUpload}
                  disabled={!isUploadMode || !columnMapping.item || !columnMapping.rate}
                  className="posh-btn-olive !min-h-[40px] !px-5 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Confirm &amp; Upload
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* File Preview */}
      {file && previewData.length > 0 && (
        <div className="panel p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Upload Preview (First 15 Rows)
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Verify column mapping and row values before confirming import.
            </p>
          </div>

          <TableWrapper freezeHeader freezeFirstColumn={false} stickyHeaderTop={0}>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  {availableColumns.map((col) => (
                    <th key={col} className="px-3.5 py-3">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {previewData.slice(0, 15).map((row, idx) => (
                  <tr key={idx} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}>
                    {availableColumns.map((col) => (
                      <td key={col} className="px-3.5 py-3 text-[13.5px] leading-relaxed text-[#1e293b]">
                        {row[col]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrapper>

          {parseDiagnostics && (
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 sm:grid-cols-2 lg:grid-cols-5 text-[13px] text-[#1e293b]">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">Header Row</div>
                <div className="mt-0.5 font-bold tabular-mono">{parseDiagnostics.detectedHeaderRow || "-"}</div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">Parsed Rows</div>
                <div className="mt-0.5 font-bold tabular-mono">{parseDiagnostics.totalRows || 0}</div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">Missing Item</div>
                <div className="mt-0.5 font-bold tabular-mono">{parseDiagnostics.missingItemRows || 0}</div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">Missing Rate</div>
                <div className="mt-0.5 font-bold tabular-mono">{parseDiagnostics.missingRateRows || 0}</div>
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">Zero/Neg Rate</div>
                <div className="mt-0.5 font-bold tabular-mono">{parseDiagnostics.zeroOrNegativeRateRows || 0}</div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Last Upload Summary */}
      {lastUploadDiagnostics && (
        <div className="panel p-5 sm:p-6 space-y-3">
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
            Last Import Summary
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7 text-[13px]">
            {[
              ["Scanned", lastUploadDiagnostics.totalRows || 0],
              ["Imported", lastUploadDiagnostics.importedRows || 0],
              ["Invalid Skipped", lastUploadDiagnostics.invalidRows || 0],
              ["Missing Item", lastUploadDiagnostics.missingItemRows || 0],
              ["Missing Rate", lastUploadDiagnostics.missingRateRows || 0],
              ["Zero/Neg Rate", lastUploadDiagnostics.zeroOrNegativeRateRows || 0],
              ["Duplicates Merged", lastUploadDiagnostics.duplicateMerged || 0],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-3">
                <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#64748b]">
                  {label}
                </div>
                <div className="mt-1 text-lg font-extrabold tabular-mono text-[#1e293b]">{val}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Current Base Pricing Table */}
      <div className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Current Base Pricing ({filteredItems.length})
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Enter only base material and labour rates here. Overheads and profit margins are applied later during estimation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1 sm:flex-initial">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter rate items..."
                aria-label="Filter base pricing items"
                className="posh-input !pl-9"
              />
            </div>
            {items.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="posh-btn-charcoal !min-h-[42px] !px-4 text-sm shrink-0"
              >
                <Trash2 size={15} />
                Clear All
              </button>
            )}
          </div>
        </div>

        {items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] p-8 text-center space-y-3">
            <p className="text-sm font-medium text-[#64748b]">
              No base pricing items saved yet. Add items manually, upload an Excel/CSV sheet, or load expert pricing to get started.
            </p>
            <button
              type="button"
              className="posh-btn-olive text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              onClick={handleLoadStarterTemplate}
              disabled={templateLoading || boqLoading || templateRows.length === 0}
            >
              <Sparkles size={15} />
              Load Expert Pricing
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] p-8 text-center text-sm font-medium text-[#64748b]">
            No items match "{searchQuery}".
          </div>
        ) : (
          <TableWrapper
            className="bp-pricing-table-wrap"
            freezeHeader
            freezeFirstColumn={false}
            stickyHeaderTop={0}
            style={{
              maxHeight: "620px",
              overflowY: "auto",
              overscrollBehavior: "contain",
              marginBottom: 0,
            }}
          >
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-3 min-w-[280px]">Item Name</th>
                  <th className="px-4 py-3 min-w-[90px]">UOM</th>
                  <th className="amount-header px-4 py-3 min-w-[130px]">Base Rate</th>
                  <th className="amount-header px-4 py-3 min-w-[150px]">Override Rate</th>
                  <th className="px-4 py-3 min-w-[120px]">Type</th>
                  <th className="px-4 py-3 min-w-[150px]">Actions</th>
                </tr>
              </thead>
              <tbody>
                {groupedItems.map((group) => (
                  <Fragment key={`${group.category}-group`}>
                    <tr>
                      <td
                        className="bp-category-sticky bg-[#f1f5f9] border-l-4 border-l-[#A8AE8A] px-4 py-2.5 text-xs font-bold uppercase tracking-[0.14em] text-[#1e293b]"
                        colSpan={6}
                      >
                        {group.category} ({group.items.length})
                      </td>
                    </tr>
                    {group.items.map((it, idx) => {
                      const isEditing =
                        editingKey?.item === it.item && editingKey?.uom === it.uom;
                      return (
                        <tr
                          key={`${group.category}-${it.item}-${it.uom}-${idx}`}
                          className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}
                        >
                          <td className="px-4 py-3 text-[13.5px] font-medium leading-relaxed text-[#1e293b]">
                            {it.item}
                          </td>
                          <td className="px-4 py-3 text-[13.5px] text-[#64748b]">
                            {it.uom || "-"}
                          </td>
                          <td className="amount-cell px-4 py-3 text-[13.5px] font-medium text-[#1e293b] whitespace-nowrap">
                            {formatINR(it.rate, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                          </td>
                          <td className="amount-cell px-4 py-3 text-[13.5px] font-semibold text-[#1e293b] whitespace-nowrap">
                            {isEditing ? (
                              <input
                                type="number"
                                min={0}
                                step="any"
                                value={editRate}
                                onChange={(e) => setEditRate(Number(e.target.value))}
                                className="posh-input !min-h-[36px] !py-1 w-[124px] ml-auto text-right tabular-mono"
                                autoFocus
                              />
                            ) : (
                              formatINR(it.rate, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {it.boqType ? (
                              <StatusPill variant="neutral">{it.boqType}</StatusPill>
                            ) : (
                              <span className="text-[#64748b]">-</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {isEditing ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={handleSaveEdit}
                                  className="posh-btn-olive !min-h-[34px] !px-3 text-xs"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={handleCancelEdit}
                                  className="posh-btn-ghost !min-h-[34px] !px-3 text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleStartEdit(it)}
                                className="posh-btn-charcoal !min-h-[34px] !px-3 text-xs"
                              >
                                <Pencil size={13} />
                                Edit
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </TableWrapper>
        )}
      </div>
    </div>
  );
}
