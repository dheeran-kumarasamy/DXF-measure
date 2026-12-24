import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, ChevronRight, Clock, FolderKanban, Plus, Ruler } from "lucide-react";
import { apiUrl } from "../../services/api";
import { safeReadJson } from "../../services/platformApi.js";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill, type StatusPillVariant } from "../../components/ui/StatusPill";

interface ProjectRow {
  id: string; // UUID
  name: string;
  block_name?: string | null;
  building_type?: string | null;
  description?: string | null;
  site_address?: string | null;
  tentative_start_date?: string | null;
  duration_months?: number | null;
  created_at: string;
  notes?: string | null;
  source_project_id?: string | null;
  resolved_source_project_id?: string | null;
  boq_id?: string | null; // UUID
  latest_boq_version?: number | null;
  boq_validation_status?: string | null;
}

function renderBoqStageBadge(row: ProjectRow): { label: string; variant: StatusPillVariant } {
  const status = String(row.boq_validation_status || "").toLowerCase();
  const ver = row.latest_boq_version ? ` v${row.latest_boq_version}` : "";
  if (!row.boq_id && !row.latest_boq_version) {
    return { label: "1. Needs DXF Takeoff", variant: "neutral" };
  }
  if (status === "pending_validation") {
    return { label: `2. Pending Validation${ver}`, variant: "warning" };
  }
  return { label: `3. BOQ Validated${ver}`, variant: "success" };
}

function formatProjectType(value?: string | null): string {
  if (!value) return "-";
  return value
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export default function ProjectsList() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filterText, setFilterText] = useState("");


  useEffect(() => {
    async function load() {
      try {
        setLoading(true);
  // Removed unused previewLoadingId state
        const token = localStorage.getItem("token");
        const res = await fetch(apiUrl("/api/projects"), {
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        });
        const data = await safeReadJson(res);
        if (!res.ok) {
          throw new Error(data.error || "Failed to load projects");
        }
        setProjects(data);
      } catch (err: any) {
        setError(err.message || "Something went wrong");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);



  // Removed uploadRoute - BOQ upload is no longer supported



  const stats = useMemo(() => {
    let needsTakeoff = 0;
    let pendingVal = 0;
    let validated = 0;
    for (const p of projects) {
      if (!p.boq_id && !p.latest_boq_version) needsTakeoff += 1;
      else if (String(p.boq_validation_status || "").toLowerCase() === "pending_validation") pendingVal += 1;
      else validated += 1;
    }
    return { total: projects.length, needsTakeoff, pendingVal, validated };
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) =>
      [p.name, p.block_name, p.building_type, p.site_address]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)),
    );
  }, [filterText, projects]);

  return (
    <div className="architect-theme space-y-4">
      {/* Workspace Hero Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Architect Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.1] text-[#1e293b]">
            Projects
          </h1>
          <p className="mt-1.5 text-sm font-medium text-[#64748b]">
            Workflow: Create Project → Upload DXF for Takeoff &amp; BOQ → Validate BOQ → Send to Builder → Review Estimates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-charcoal text-xs"
            onClick={() => navigate("/architect/takeoff")}
          >
            <Ruler size={15} />
            Upload DXF &amp; Takeoff
          </button>
          <button
            type="button"
            className="posh-btn-olive text-xs"
            onClick={() => navigate("/architect/create")}
          >
            <Plus size={15} />
            New Project
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Projects" value={stats.total} icon={<FolderKanban size={16} />} />
        <KpiCard label="Needs DXF Takeoff" value={stats.needsTakeoff} accent="orange" icon={<Ruler size={16} />} />
        <KpiCard label="Pending Validation" value={stats.pendingVal} accent="warning" icon={<Clock size={16} />} />
        <KpiCard label="Validated & Tender Ready" value={stats.validated} accent="success" icon={<CheckCircle2 size={16} />} />
      </div>

      {/* Projects Data Card */}
      <div className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Active Projects ({filteredProjects.length})
            </h2>
            <p className="text-xs font-medium text-[#64748b]">
              Select any project to run DXF takeoff, validate draft BOQ items, or invite builders.
            </p>
          </div>
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter projects..."
            aria-label="Filter projects"
            className="posh-input sm:max-w-[240px]"
          />
        </div>

        {loading && <div className="text-sm font-medium text-[#64748b]">Loading projects...</div>}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
            {error}
          </div>
        )}

        {!loading && !error && filteredProjects.length === 0 && (
          <div className="rounded-2xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] p-8 text-center">
            <p className="text-sm font-medium text-[#64748b] mb-4">
              {projects.length === 0 ? "No projects yet." : "No projects match your filter."}
            </p>
            {projects.length === 0 && (
              <button
                type="button"
                className="posh-btn-olive text-xs"
                onClick={() => navigate("/architect/create")}
              >
                + Create Your First Project
              </button>
            )}
          </div>
        )}

        {!loading && !error && filteredProjects.length > 0 && (
          <div className="max-h-[calc(100vh-340px)] overflow-auto rounded-2xl border border-[#1e293b]/10 bg-white">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-[#f8fafc] border-b border-[#1e293b]/10">
                <tr>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Project Name</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Block Name</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Project Type</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">BOQ Workflow Status</th>
                  <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Next Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/10">
                {filteredProjects.map((p, idx) => {
                  const badge = renderBoqStageBadge(p);
                  const needsTakeoff = !p.boq_id && !p.latest_boq_version;
                  const needsValidation =
                    String(p.boq_validation_status || "").toLowerCase() === "pending_validation";
                  return (
                    <tr key={p.id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                      <td className="px-4 py-3 text-sm break-words">
                        <a
                          href="#"
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 -mx-1.5 font-semibold text-[#1e293b] transition-colors hover:bg-[#A8AE8A]/15 hover:text-[#f97316] cursor-pointer"
                          onClick={(e) => {
                            e.preventDefault();
                            navigate(`/architect/project/${p.id}`);
                          }}
                        >
                          <span>{p.name}</span>
                          <ChevronRight size={14} className="text-[#788054] shrink-0" />
                        </a>
                      </td>
                      <td className="px-4 py-3 text-sm font-medium text-[#475569] break-words">
                        {p.block_name || "—"}
                      </td>
                      <td className="px-4 py-3 text-sm font-medium text-[#475569]">
                        {formatProjectType(p.building_type)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill variant={badge.variant}>{badge.label}</StatusPill>
                      </td>
                      <td className="px-4 py-3">
                        {needsTakeoff ? (
                          <button
                            type="button"
                            className="posh-btn-olive !min-h-[34px] !px-3 text-xs whitespace-nowrap"
                            onClick={() => navigate(`/architect/project/${p.id}/takeoff`)}
                          >
                            Upload DXF &amp; Takeoff
                          </button>
                        ) : needsValidation ? (
                          <button
                            type="button"
                            className="rounded-lg bg-[#f97316] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#ea580c] whitespace-nowrap"
                            onClick={() => navigate(`/architect/project/${p.id}/validate-boq`)}
                          >
                            Validate BOQ
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="posh-btn-charcoal !min-h-[34px] !px-3 text-xs whitespace-nowrap"
                            onClick={() => navigate(`/architect/project/${p.id}`)}
                          >
                            Send / Review Bids
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}