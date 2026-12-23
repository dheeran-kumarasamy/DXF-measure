import { useState, useEffect, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Plus, Search, Trash2, X } from "lucide-react";
import { StatusPill } from "../../components/ui/StatusPill";
import * as api from "./estimation.api";
import type { RateTemplate, Resource } from "./types";
import { useAuth } from "../../auth/AuthContext";

const CATEGORIES = [
  "Earthwork", "Concrete", "Brickwork", "Plastering", "Flooring",
  "Painting", "Steelwork", "Formwork", "Woodwork", "Waterproofing",
  "Plumbing", "Roofing", "Demolition", "Other",
];

function categoryMatches(resourceCategory: string, selectedCategory: string) {
  return resourceCategory.trim().toLowerCase() === selectedCategory.trim().toLowerCase();
}

export default function TemplateEditorPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const isCustomLineItemMode = searchParams.get("mode") === "custom-line-item";
  const projectId = searchParams.get("projectId") || "";
  const [templates, setTemplates] = useState<RateTemplate[]>([]);
  const [selected, setSelected] = useState<RateTemplate | null>(null);
  const [resources, setResources] = useState<Resource[]>([]);
  const [loading, setLoading] = useState(true);

  // Filter state
  const [filterCat, setFilterCat] = useState("");
  const [search, setSearch] = useState("");

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [newTemplate, setNewTemplate] = useState({
    code: "", name: "", category: "Concrete", unit: "cum",
    overhead_percent: 15, profit_percent: 15, gst_percent: 18,
  });

  // Line item form
  const [showAddLine, setShowAddLine] = useState(false);
  const [newLine, setNewLine] = useState({
    resource_id: "", coefficient: 1, wastage_percent: 0, remarks: "",
  });
  const [resourceSearch, setResourceSearch] = useState("");
  const [requestSaving, setRequestSaving] = useState(false);
  const [customLineItemRequest, setCustomLineItemRequest] = useState({
    code: "",
    name: "",
    category: "Concrete",
    sub_category: "",
    unit: "cum",
    overhead_percent: 15,
    profit_percent: 15,
    gst_percent: 18,
    resource_id: "",
    coefficient: 1,
    wastage_percent: 0,
    remarks: "",
  });

  const loadTemplates = useCallback(async () => {
    try {
      const data = await api.fetchTemplates({ category: filterCat || undefined, search: search || undefined });
      setTemplates(data);
    } catch (err) {
      console.error("Failed to load templates:", err);
    }
  }, [filterCat, search]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      await loadTemplates();
      const res = await api.fetchResources();
      setResources(res);
      setLoading(false);
    })();
  }, [loadTemplates]);

  useEffect(() => {
    if (!isCustomLineItemMode) return;

    const matchingResources = resources.filter((resource) => categoryMatches(resource.category, customLineItemRequest.category));
    const selectedResourceExists = matchingResources.some(
      (resource) => resource.id === customLineItemRequest.resource_id
    );

    if (selectedResourceExists) return;

    setCustomLineItemRequest((prev) => ({
      ...prev,
      resource_id: matchingResources[0]?.id || "",
    }));
  }, [customLineItemRequest.category, customLineItemRequest.resource_id, isCustomLineItemMode, resources]);

  useEffect(() => {
    if (!showCreate && !showAddLine) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (showAddLine) {
        setShowAddLine(false);
        setResourceSearch("");
        return;
      }
      if (showCreate) {
        setShowCreate(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showCreate, showAddLine]);

  async function handleSelect(t: RateTemplate) {
    try {
      const detail = await api.fetchTemplateDetail(t.id);
      setSelected(detail);
    } catch (err) {
      console.error("Failed to load template:", err);
    }
  }

  async function handleCreate() {
    try {
      const created = await api.createTemplate(newTemplate);
      setShowCreate(false);
      setNewTemplate({ code: "", name: "", category: "Concrete", unit: "cum", overhead_percent: 15, profit_percent: 15, gst_percent: 18 });
      await loadTemplates();
      handleSelect(created);
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handleUpdateField(field: string, value: any) {
    if (!selected) return;
    try {
      await api.updateTemplate(selected.id, { [field]: value });
      setSelected({ ...selected, [field]: value });
      loadTemplates();
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handleDelete() {
    if (!selected || !confirm(`Delete template "${selected.name}"?`)) return;
    try {
      await api.deleteTemplate(selected.id);
      setSelected(null);
      loadTemplates();
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handleAddLineItem() {
    if (!selected || !newLine.resource_id) return;
    try {
      await api.addLineItem(selected.id, {
        resource_id: newLine.resource_id,
        coefficient: newLine.coefficient,
        wastage_percent: newLine.wastage_percent,
        remarks: newLine.remarks || undefined,
      });
      setShowAddLine(false);
      setNewLine({ resource_id: "", coefficient: 1, wastage_percent: 0, remarks: "" });
      setResourceSearch("");
      const detail = await api.fetchTemplateDetail(selected.id);
      setSelected(detail);
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handleUpdateLineItem(lineId: string, field: string, value: any) {
    if (!selected) return;
    try {
      await api.updateLineItem(lineId, { [field]: value });
      const detail = await api.fetchTemplateDetail(selected.id);
      setSelected(detail);
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handleDeleteLineItem(lineId: string) {
    if (!selected) return;
    try {
      await api.deleteLineItem(lineId);
      const detail = await api.fetchTemplateDetail(selected.id);
      setSelected(detail);
    } catch (err: any) {
      alert(err.message);
    }
  }

  async function handleSubmitCustomLineItemRequest() {
    if (!isCustomLineItemMode) return;
    if (!customLineItemRequest.name.trim()) {
      alert("Template name is required");
      return;
    }
    if (!customLineItemRequest.unit.trim()) {
      alert("Unit is required");
      return;
    }
    if (!customLineItemRequest.resource_id) {
      alert("Please select a resource");
      return;
    }

    try {
      setRequestSaving(true);
      await api.createCustomLineItemTemplateRequest({
        name: customLineItemRequest.name.trim(),
        category: customLineItemRequest.category,
        sub_category: customLineItemRequest.sub_category || undefined,
        unit: customLineItemRequest.unit.trim(),
        overhead_percent: Number(customLineItemRequest.overhead_percent || 0),
        profit_percent: Number(customLineItemRequest.profit_percent || 0),
        gst_percent: Number(customLineItemRequest.gst_percent || 0),
        resource_id: customLineItemRequest.resource_id,
        coefficient: Number(customLineItemRequest.coefficient || 0),
        wastage_percent: Number(customLineItemRequest.wastage_percent || 0),
        remarks: customLineItemRequest.remarks || undefined,
      });

      alert("Custom line item submitted successfully.");
      if (projectId) {
        navigate(`/architect/estimation/${projectId}`);
      } else {
        navigate("/architect");
      }
    } catch (err: any) {
      alert(err?.message || "Failed to submit custom line item request");
    } finally {
      setRequestSaving(false);
    }
  }

  const filteredResources = resources.filter((r) => {
    if (!resourceSearch) return true;
    const q = resourceSearch.toLowerCase();
    return r.name.toLowerCase().includes(q) || r.unique_code.toLowerCase().includes(q);
  });

  const customLineItemResources = resources.filter((resource) => categoryMatches(resource.category, customLineItemRequest.category));

  const fmt = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(n);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="panel p-10 text-center text-sm font-medium text-[#64748b]">
          Loading templates...
        </div>
      </div>
    );
  }

  if (isCustomLineItemMode) {
    if (user?.role !== "architect") {
      return (
        <div className="space-y-4">
          <div className="panel p-6 sm:p-8 max-w-2xl space-y-3">
            <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
              PlanOHub.in · PWD SOR Estimation
            </div>
            <h1 className="text-2xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
              Custom Line Item Request
            </h1>
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              Only architects can submit custom line item requests.
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-4 max-w-4xl">
        <div className="panel p-5 sm:p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
              PlanOHub.in · PWD SOR Estimation
            </div>
            <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
              Custom Line Item
            </h1>
            <p className="mt-1 text-sm text-[#64748b]">
              Submit a custom template line item for rate analysis.
            </p>
          </div>
          <button
            type="button"
            className="posh-btn-ghost shrink-0"
            onClick={() => navigate(projectId ? `/architect/estimation/${projectId}` : "/architect")}
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>
        </div>

        <div className="panel p-5 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Template Name *
              </label>
              <input
                className="posh-input w-full"
                value={customLineItemRequest.name}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, name: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Category *
              </label>
              <select
                className="posh-input w-full"
                value={customLineItemRequest.category}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, category: e.target.value }))}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Sub Category
              </label>
              <input
                className="posh-input w-full"
                value={customLineItemRequest.sub_category}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, sub_category: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Unit *
              </label>
              <input
                className="posh-input w-full"
                value={customLineItemRequest.unit}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, unit: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Resource *
              </label>
              <select
                className="posh-input w-full"
                value={customLineItemRequest.resource_id}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, resource_id: e.target.value }))}
              >
                <option value="">
                  {customLineItemResources.length ? "Select Resource" : "No resources available"}
                </option>
                {customLineItemResources.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.unique_code} - {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Coefficient
              </label>
              <input
                type="number"
                step="0.001"
                className="posh-input w-full tabular-mono"
                value={customLineItemRequest.coefficient}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, coefficient: Number(e.target.value) }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Wastage %
              </label>
              <input
                type="number"
                step="0.1"
                className="posh-input w-full tabular-mono"
                value={customLineItemRequest.wastage_percent}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, wastage_percent: Number(e.target.value) }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Overhead %
              </label>
              <input
                type="number"
                className="posh-input w-full tabular-mono"
                value={customLineItemRequest.overhead_percent}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, overhead_percent: Number(e.target.value) }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Profit %
              </label>
              <input
                type="number"
                className="posh-input w-full tabular-mono"
                value={customLineItemRequest.profit_percent}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, profit_percent: Number(e.target.value) }))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                GST %
              </label>
              <input
                type="number"
                className="posh-input w-full tabular-mono"
                value={customLineItemRequest.gst_percent}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, gst_percent: Number(e.target.value) }))}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
              <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Remarks
              </label>
              <input
                className="posh-input w-full"
                value={customLineItemRequest.remarks}
                onChange={(e) => setCustomLineItemRequest((prev) => ({ ...prev, remarks: e.target.value }))}
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 pt-2 border-t border-[#1e293b]/10">
            <button
              type="button"
              className="posh-btn-ghost"
              onClick={() => navigate(projectId ? `/architect/estimation/${projectId}` : "/architect")}
            >
              Cancel
            </button>
            <button
              type="button"
              className="posh-btn-olive"
              onClick={handleSubmitCustomLineItemRequest}
              disabled={
                requestSaving ||
                !customLineItemRequest.name.trim() ||
                !customLineItemRequest.unit.trim() ||
                !customLineItemRequest.resource_id
              }
            >
              {requestSaving ? "Submitting..." : "Submit"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · PWD SOR Estimation
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Template Editor
          </h1>
          <p className="mt-1 text-sm text-[#64748b]">
            Manage rate analysis templates and resource line items.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button type="button" className="posh-btn-olive" onClick={() => setShowCreate(true)}>
            <Plus className="h-4 w-4" />
            <span>New Template</span>
          </button>
          <button type="button" className="posh-btn-ghost" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>
        </div>
      </div>

      {/* Split Pane Editor */}
      <div className="flex flex-col lg:flex-row gap-4 lg:h-[calc(100vh-220px)] min-h-[520px]">
        {/* Left: Template list */}
        <div className="panel w-full lg:w-[360px] lg:shrink-0 flex flex-col overflow-hidden max-h-[420px] lg:max-h-none">
          <div className="p-4 border-b border-[#1e293b]/10 space-y-3 bg-[#f8fafc]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748b]" />
              <input
                className="posh-input w-full pl-9"
                placeholder="Search templates..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setFilterCat("")}
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                  filterCat === ""
                    ? "bg-[#1e293b] text-white"
                    : "bg-white border border-[#1e293b]/15 text-[#475569] hover:bg-slate-50"
                }`}
              >
                All
              </button>
              {CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setFilterCat(c)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                    filterCat === c
                      ? "bg-[#1e293b] text-white"
                      : "bg-white border border-[#1e293b]/15 text-[#475569] hover:bg-slate-50"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#1e293b]/10">
            {templates.map((t) => {
              const active = selected?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelect(t)}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer border-l-[3px] ${
                    active
                      ? "bg-[#1e293b] text-white border-l-[#A8AE8A]"
                      : "bg-white text-[#1e293b] border-l-transparent hover:bg-[#f8fafc]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold tabular-mono break-words">{t.code}</span>
                    {t.is_system ? (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em] ${
                          active ? "bg-white/20 text-white" : "bg-[#A8AE8A]/20 text-[#475569]"
                        }`}
                      >
                        System
                      </span>
                    ) : null}
                  </div>
                  <div className={`mt-0.5 text-[13.5px] leading-snug break-words ${active ? "text-white/95" : "text-[#1e293b]"}`}>
                    {t.name}
                  </div>
                  <div className={`mt-1 text-[11px] font-medium ${active ? "text-white/70" : "text-[#64748b]"}`}>
                    {t.category} · {t.unit}
                  </div>
                </button>
              );
            })}
            {templates.length === 0 ? (
              <p className="p-6 text-center text-sm text-[#64748b]">No templates found.</p>
            ) : null}
          </div>
        </div>

        {/* Right: Template detail/editor */}
        <div className="panel flex-1 overflow-y-auto p-5 sm:p-6">
          {!selected ? (
            <div className="h-full min-h-[240px] flex items-center justify-center text-center text-sm text-[#64748b]">
              Select a template from the list to view and edit its line items.
            </div>
          ) : (
            <div className="space-y-5">
              {/* Template header */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between pb-4 border-b border-[#1e293b]/10">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b] tabular-mono">
                      {selected.code}
                    </span>
                    {selected.is_system ? <StatusPill variant="neutral">System</StatusPill> : null}
                  </div>
                  <h2 className="mt-1 text-xl font-extrabold tracking-[-0.01em] text-[#1e293b] break-words">
                    {selected.name}
                  </h2>
                  <p className="mt-1 text-[13.5px] text-[#64748b]">
                    {selected.category} · Unit: <span className="font-semibold text-[#1e293b]">{selected.unit}</span>
                  </p>
                </div>
                {!selected.is_system ? (
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-[13px] font-semibold text-red-700 hover:bg-red-100 cursor-pointer shrink-0"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>Delete</span>
                  </button>
                ) : null}
              </div>

              {/* Editable fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-4">
                <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
                  <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    Name
                  </label>
                  <input
                    className="posh-input w-full"
                    value={selected.name}
                    onChange={(e) => setSelected({ ...selected, name: e.target.value })}
                    onBlur={(e) => handleUpdateField("name", e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    Overhead %
                  </label>
                  <input
                    type="number"
                    className="posh-input w-full tabular-mono"
                    value={selected.overhead_percent}
                    onChange={(e) => setSelected({ ...selected, overhead_percent: Number(e.target.value) })}
                    onBlur={(e) => handleUpdateField("overhead_percent", Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    Profit %
                  </label>
                  <input
                    type="number"
                    className="posh-input w-full tabular-mono"
                    value={selected.profit_percent}
                    onChange={(e) => setSelected({ ...selected, profit_percent: Number(e.target.value) })}
                    onBlur={(e) => handleUpdateField("profit_percent", Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    GST %
                  </label>
                  <input
                    type="number"
                    className="posh-input w-full tabular-mono"
                    value={selected.gst_percent}
                    onChange={(e) => setSelected({ ...selected, gst_percent: Number(e.target.value) })}
                    onBlur={(e) => handleUpdateField("gst_percent", Number(e.target.value))}
                  />
                </div>
              </div>

              {/* Line items */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#1e293b]">
                  Line Items ({selected.line_items?.length || 0})
                </h3>
                <button
                  type="button"
                  className="posh-btn-olive"
                  onClick={() => setShowAddLine(true)}
                >
                  <Plus className="h-4 w-4" />
                  <span>Add Resource</span>
                </button>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
                <table className="w-full border-collapse text-[13.5px]">
                  <thead className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                    <tr>
                      <th className="px-3 py-3 text-center text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] w-10">#</th>
                      <th className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Code</th>
                      <th className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Resource</th>
                      <th className="px-3 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Type</th>
                      <th className="px-3 py-3 text-right text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Coeff</th>
                      <th className="px-3 py-3 text-right text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Wastage %</th>
                      <th className="px-3 py-3 text-right text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Rate</th>
                      <th className="px-3 py-3 text-right text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Amount</th>
                      <th className="px-3 py-3 text-center text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] w-12" aria-label="Actions"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e293b]/5">
                    {(selected.line_items || []).length === 0 ? (
                      <tr>
                        <td colSpan={9} className="px-6 py-8 text-center text-sm text-[#64748b]">
                          No resource line items yet. Click “Add Resource” to begin.
                        </td>
                      </tr>
                    ) : (
                      (selected.line_items || []).map((li, idx) => (
                        <tr key={li.id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                          <td className="px-3 py-2.5 text-center text-xs text-[#64748b] tabular-mono">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2.5 text-[13px] font-medium text-[#475569] tabular-mono whitespace-nowrap">
                            {li.resource?.unique_code || "—"}
                          </td>
                          <td className="px-3 py-2.5 text-[#1e293b] break-words">
                            {li.resource?.name || li.description || "Sub-template"}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <StatusPill
                              variant={
                                li.resource?.type === "material"
                                  ? "neutral"
                                  : li.resource?.type === "labour"
                                  ? "success"
                                  : "warning"
                              }
                            >
                              {li.resource?.type || "ref"}
                            </StatusPill>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <input
                              type="number"
                              step="0.001"
                              className="w-20 rounded-lg border border-[#1e293b]/15 bg-white px-2 py-1.5 text-right text-[13px] tabular-mono text-[#1e293b]"
                              value={li.coefficient}
                              onChange={(e) => {
                                const updated = {
                                  ...selected,
                                  line_items: selected.line_items?.map((l) =>
                                    l.id === li.id ? { ...l, coefficient: Number(e.target.value) } : l
                                  ),
                                };
                                setSelected(updated);
                              }}
                              onBlur={(e) => handleUpdateLineItem(li.id, "coefficient", Number(e.target.value))}
                            />
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <input
                              type="number"
                              step="0.1"
                              className="w-[72px] rounded-lg border border-[#1e293b]/15 bg-white px-2 py-1.5 text-right text-[13px] tabular-mono text-[#1e293b]"
                              value={li.wastage_override ?? 0}
                              onChange={(e) => {
                                const updated = {
                                  ...selected,
                                  line_items: selected.line_items?.map((l) =>
                                    l.id === li.id ? { ...l, wastage_override: Number(e.target.value) } : l
                                  ),
                                };
                                setSelected(updated);
                              }}
                              onBlur={(e) => handleUpdateLineItem(li.id, "wastage_percent", Number(e.target.value))}
                            />
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-mono text-[#475569] whitespace-nowrap">
                            {li.resource ? fmt(li.resource.basic_rate) : "—"}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                            {li.resource
                              ? fmt(li.coefficient * li.resource.basic_rate * (1 + (li.wastage_override || 0) / 100))
                              : "—"}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              title="Remove"
                              aria-label="Remove line item"
                              onClick={() => handleDeleteLineItem(li.id)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {(selected.line_items || []).length > 0 ? (
                <div className="flex justify-end">
                  <div className="rounded-xl bg-[#1e293b] px-5 py-3 text-white flex items-center gap-3">
                    <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/70">
                      Estimated Direct Cost
                    </span>
                    <span className="text-lg font-extrabold tabular-mono">
                      {fmt(
                        (selected.line_items || []).reduce((sum, li) => {
                          if (!li.resource) return sum;
                          return sum + li.coefficient * li.resource.basic_rate * (1 + (li.wastage_override || 0) / 100);
                        }, 0)
                      )}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* Create Template Modal */}
      {showCreate ? (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
          onClick={() => setShowCreate(false)}
        >
          <div
            className="panel w-full max-w-lg p-6 space-y-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                  Rate Analysis
                </div>
                <h3 className="mt-1 text-xl font-extrabold text-[#1e293b]">New Template</h3>
              </div>
              <button
                type="button"
                aria-label="Close new template modal"
                onClick={() => setShowCreate(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1e293b]/15 bg-white text-[#475569] hover:bg-[#f8fafc] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
              <div className="space-y-1.5 sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Code
                </label>
                <input
                  className="posh-input w-full tabular-mono"
                  value={newTemplate.code}
                  onChange={(e) => setNewTemplate({ ...newTemplate, code: e.target.value })}
                  placeholder="RA-XX-001"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-4">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Name
                </label>
                <input
                  className="posh-input w-full"
                  value={newTemplate.name}
                  onChange={(e) => setNewTemplate({ ...newTemplate, name: e.target.value })}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-4">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Category
                </label>
                <select
                  className="posh-input w-full"
                  value={newTemplate.category}
                  onChange={(e) => setNewTemplate({ ...newTemplate, category: e.target.value })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Unit
                </label>
                <input
                  className="posh-input w-full"
                  value={newTemplate.unit}
                  onChange={(e) => setNewTemplate({ ...newTemplate, unit: e.target.value })}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Overhead %
                </label>
                <input
                  type="number"
                  className="posh-input w-full tabular-mono"
                  value={newTemplate.overhead_percent}
                  onChange={(e) => setNewTemplate({ ...newTemplate, overhead_percent: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Profit %
                </label>
                <input
                  type="number"
                  className="posh-input w-full tabular-mono"
                  value={newTemplate.profit_percent}
                  onChange={(e) => setNewTemplate({ ...newTemplate, profit_percent: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  GST %
                </label>
                <input
                  type="number"
                  className="posh-input w-full tabular-mono"
                  value={newTemplate.gst_percent}
                  onChange={(e) => setNewTemplate({ ...newTemplate, gst_percent: Number(e.target.value) })}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2 border-t border-[#1e293b]/10">
              <button type="button" className="posh-btn-ghost" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="posh-btn-olive"
                onClick={handleCreate}
                disabled={!newTemplate.code || !newTemplate.name}
              >
                Create Template
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Add Line Item Modal */}
      {showAddLine && selected ? (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
          onClick={() => {
            setShowAddLine(false);
            setResourceSearch("");
          }}
        >
          <div
            className="panel w-full max-w-xl p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                  Resource Selection
                </div>
                <h3 className="mt-1 text-xl font-extrabold text-[#1e293b] break-words">
                  Add Resource to {selected.code}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close add line item modal"
                onClick={() => {
                  setShowAddLine(false);
                  setResourceSearch("");
                }}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#1e293b]/15 bg-white text-[#475569] hover:bg-[#f8fafc] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748b]" />
              <input
                className="posh-input w-full pl-9"
                placeholder="Search resources..."
                value={resourceSearch}
                onChange={(e) => setResourceSearch(e.target.value)}
              />
            </div>

            <div className="max-h-60 overflow-y-auto rounded-xl border border-[#1e293b]/15 divide-y divide-[#1e293b]/10 bg-white">
              {filteredResources.slice(0, 50).map((r) => {
                const isActive = newLine.resource_id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setNewLine({ ...newLine, resource_id: r.id })}
                    className={`w-full text-left px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isActive ? "bg-[#1e293b] text-white" : "bg-white text-[#1e293b] hover:bg-[#f8fafc]"
                    }`}
                  >
                    <span className="text-[13px] break-words">
                      <strong className="tabular-mono">{r.unique_code}</strong> — {r.name}
                    </span>
                    <span className={`text-[11px] tabular-mono whitespace-nowrap ${isActive ? "text-white/75" : "text-[#64748b]"}`}>
                      {r.type} · {r.unit} · {fmt(r.basic_rate)}
                    </span>
                  </button>
                );
              })}
              {filteredResources.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-[#64748b]">No matching resources.</p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Coefficient
                </label>
                <input
                  type="number"
                  step="0.001"
                  className="posh-input w-full tabular-mono"
                  value={newLine.coefficient}
                  onChange={(e) => setNewLine({ ...newLine, coefficient: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Wastage %
                </label>
                <input
                  type="number"
                  step="0.1"
                  className="posh-input w-full tabular-mono"
                  value={newLine.wastage_percent}
                  onChange={(e) => setNewLine({ ...newLine, wastage_percent: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Remarks
                </label>
                <input
                  className="posh-input w-full"
                  value={newLine.remarks}
                  onChange={(e) => setNewLine({ ...newLine, remarks: e.target.value })}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2 border-t border-[#1e293b]/10">
              <button
                type="button"
                className="posh-btn-ghost"
                onClick={() => {
                  setShowAddLine(false);
                  setResourceSearch("");
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="posh-btn-olive"
                onClick={handleAddLineItem}
                disabled={!newLine.resource_id}
              >
                Add Line Item
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
