import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, FileSpreadsheet, FolderKanban, Layers, Plus, Trash2, Wrench } from "lucide-react";
import { formatINR } from "../../services/currency";
import { formatDate } from "../../services/dateTime";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill, type StatusPillVariant } from "../../components/ui/StatusPill";
import * as api from "./estimation.api";
import type { BOQProject } from "./types";

function toStatusLabel(status: string) {
  if (status === "in_progress") return "WIP";
  return status.replace("_", " ");
}

function statusPillVariant(status: string): StatusPillVariant {
  if (status === "completed") return "success";
  if (status === "submitted" || status === "estimated") return "accent";
  if (status === "in_progress" || status === "WIP") return "warning";
  return "neutral";
}

interface ProjectWithType extends BOQProject {
  project_type?: "own" | "invited";
  invitation_status?: string;
}

export default function EstimationProjectsPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectWithType[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", client_name: "", project_location: "", terrain: "plains" as const });

  useEffect(() => {
    loadProjects();
  }, []);

  async function loadProjects() {
    try {
      setLoading(true);
      const ownProjects = await api.fetchProjects();
      let invitedProjects: BOQProject[] = [];
      try {
        invitedProjects = await api.fetchInvitedProjects();
      } catch (err) {
        console.error("Failed to load invited projects:", err);
      }

      const marked = ownProjects.map((p) => ({ ...p, project_type: "own" as const }));
      const invitedMarked = invitedProjects.map((p) => ({ ...p, project_type: "invited" as const }));
      const combined = [...marked, ...invitedMarked].sort(
        (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
      );
      setProjects(combined);
    } catch (err) {
      console.error("Failed to load projects:", err);
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    try {
      const project = await api.createProject(form);
      navigate(`/estimation/${project.id}`);
    } catch (err) {
      console.error("Failed to create project:", err);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this project and all its items?")) return;
    try {
      await api.deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      console.error("Failed to delete:", err);
    }
  }

  const fmt = (n?: number) =>
    n != null ? formatINR(n, { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : "—";

  const totalItems = projects.reduce((sum, p) => sum + Number(p.item_count || 0), 0);
  const invitedCount = projects.filter((p) => p.project_type === "invited").length;
  const completedCount = projects.filter((p) => p.status === "completed").length;

  return (
    <div className="space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · PWD SOR Estimation
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Rate Analysis &amp; BOQ Estimation
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            TN PWD Schedule of Rates 2025–2026 workspace for building itemised BOQs and detailed rate analysis.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-charcoal"
            onClick={() => navigate("templates")}
          >
            <Wrench size={15} />
            Template Editor
          </button>
          <button
            type="button"
            className="posh-btn-olive"
            onClick={() => setShowCreate((v) => !v)}
          >
            <Plus size={15} />
            {showCreate ? "Close Form" : "New Project"}
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Estimation Projects" value={projects.length} accent="default" icon={<FolderKanban size={16} />} />
        <KpiCard label="BOQ Line Items" value={totalItems} accent="olive" icon={<Layers size={16} />} />
        <KpiCard label="From Architect" value={invitedCount} accent="orange" icon={<FileSpreadsheet size={16} />} />
        <KpiCard label="Completed" value={completedCount} accent="success" icon={<FolderKanban size={16} />} />
      </div>

      {/* Create Form */}
      {showCreate && (
        <form onSubmit={handleCreate} className="panel p-5 sm:p-6 space-y-4">
          <div className="border-b border-[#1e293b]/10 pb-3">
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              New Estimation Project
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Create a blank TN PWD SOR estimation workspace.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <label htmlFor="est-name" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Project Name <span className="text-red-600">*</span>
              </label>
              <input
                id="est-name"
                className="posh-input"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. G+2 Residential Building"
                required
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="est-client" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Client Name
              </label>
              <input
                id="est-client"
                className="posh-input"
                value={form.client_name}
                onChange={(e) => setForm({ ...form, client_name: e.target.value })}
                placeholder="Client name"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="est-location" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Location
              </label>
              <input
                id="est-location"
                className="posh-input"
                value={form.project_location}
                onChange={(e) => setForm({ ...form, project_location: e.target.value })}
                placeholder="City / District"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="est-terrain" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Terrain
              </label>
              <select
                id="est-terrain"
                className="posh-input"
                value={form.terrain}
                onChange={(e) => setForm({ ...form, terrain: e.target.value as any })}
              >
                <option value="plains">Plains</option>
                <option value="hills">Hills</option>
              </select>
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2.5 pt-1">
            <button
              type="button"
              className="posh-btn-ghost"
              onClick={() => setShowCreate(false)}
            >
              Cancel
            </button>
            <button type="submit" className="posh-btn-olive">
              Create Project
            </button>
          </div>
        </form>
      )}

      {/* Projects Table */}
      <section className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Projects ({projects.length})
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Open any project to manage BOQ items, run rate analysis, and validate plinth area benchmarks.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm font-medium text-[#64748b]">
            Loading projects...
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] px-6 py-12 text-center space-y-2">
            <p className="text-base font-bold text-[#1e293b]">No estimation projects yet</p>
            <p className="text-sm font-medium text-[#64748b]">
              Create your first project to start building a BOQ with TN PWD rates.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Project</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Location</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Status</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-center">Items</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Total</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Updated</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/10">
                {projects.map((p, i) => (
                  <tr key={p.id} className={i % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => navigate(`/estimation/${p.id}`)}
                        className="text-left group"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 -mx-1.5 text-sm font-bold text-[#1e293b] transition-colors group-hover:bg-[#A8AE8A]/15 group-hover:text-[#f97316] break-words">
                            <span>{p.name}</span>
                            <ChevronRight size={14} className="text-[#788054] shrink-0" />
                          </span>
                          {p.project_type === "invited" && !!p.invitation_status && (
                            <StatusPill variant="accent">From Architect</StatusPill>
                          )}
                        </div>
                        {p.client_name ? (
                          <div className="mt-0.5 text-xs font-medium text-[#64748b] break-words">
                            {p.client_name}
                          </div>
                        ) : null}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-[#475569] break-words">
                      {p.project_location || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill variant={statusPillVariant(p.status)}>
                        {toStatusLabel(p.status)}
                      </StatusPill>
                    </td>
                    <td className="px-4 py-3 text-center text-sm font-semibold tabular-mono text-[#1e293b]">
                      {p.item_count ?? 0}
                    </td>
                    <td className="px-4 py-3 text-right text-sm font-bold tabular-mono text-[#1e293b]">
                      {fmt(p.total_amount)}
                    </td>
                    <td className="px-4 py-3 text-sm font-medium tabular-mono text-[#64748b] whitespace-nowrap">
                      {formatDate(p.updated_at)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="posh-btn-olive !min-h-[34px] text-xs whitespace-nowrap"
                          onClick={() => navigate(`/estimation/${p.id}`)}
                        >
                          Open
                        </button>
                        {p.project_type === "own" && (
                          <button
                            type="button"
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap"
                            onClick={() => handleDelete(p.id)}
                          >
                            <Trash2 size={12} />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
