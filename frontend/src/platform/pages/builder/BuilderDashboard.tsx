import { useEffect, useMemo, useState } from "react";
import { Building2, CheckCircle2, Clock, FileSpreadsheet, FolderKanban, Package, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { apiUrl } from "../../services/api";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill } from "../../components/ui/StatusPill";

interface BuilderProject {
  id: string;
  name: string;
  block_name?: string | null;
  description?: string;
  site_address?: string;
  estimate_status?: string | null;
  boq_version_number?: number | null;
}

function projectLabel(project: Pick<BuilderProject, "name" | "block_name" | "boq_version_number">): string {
  const name = String(project.name || "").trim();
  const blockName = String(project.block_name || "").trim();
  const base = blockName ? `${name} - ${blockName}` : name;
  return project.boq_version_number ? `${base} · BOQ v${project.boq_version_number}` : base;
}

function projectVersionKey(project: Pick<BuilderProject, "id" | "boq_version_number">): string {
  return `${project.id}::${project.boq_version_number ?? ""}`;
}

interface SubmittedEstimate {
  project_id: string;
  project_name: string;
  boq_version_number?: number | null;
}

export default function BuilderDashboard() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<BuilderProject[]>([]);
  const [submitted, setSubmitted] = useState<SubmittedEstimate[]>([]);

  useEffect(() => {
    loadPipeline();
  }, []);

  async function loadPipeline() {
    const token = localStorage.getItem("token");
    const requestOptions = token
      ? ({ headers: { Authorization: `Bearer ${token}` } } as const)
      : undefined;

    const [projectsRes, submittedRes] = await Promise.all([
      fetch(apiUrl("/api/builder/available-projects"), requestOptions),
      fetch(apiUrl("/api/builder/submitted-estimates"), requestOptions),
    ]);

    const projectsData = projectsRes.ok ? await projectsRes.json() : [];
    const submittedData = submittedRes.ok ? await submittedRes.json() : [];

    setProjects(Array.isArray(projectsData) ? projectsData : []);
    setSubmitted(Array.isArray(submittedData) ? submittedData : []);
  }

  function normalizeEstimateStatus(value: string | null | undefined) {
    return String(value || "").trim().toLowerCase();
  }

  // Dedupe by (project, version) so a builder invited to multiple BOQ versions
  // of the same project sees each one as its own pipeline entry.
  const submittedKeys = useMemo(
    () =>
      new Set([
        ...submitted.map((item) =>
          projectVersionKey({ id: item.project_id, boq_version_number: item.boq_version_number ?? null })
        ),
        ...projects
          .filter((project) => {
            const status = normalizeEstimateStatus(project.estimate_status);
            return status === "submitted" || status === "approved" || status === "awarded";
          })
          .map((project) => projectVersionKey(project)),
      ]),
    [submitted, projects]
  );

  const invitedProjects = useMemo(
    () =>
      projects.filter((project) => {
        const status = normalizeEstimateStatus(project.estimate_status);
        return !submittedKeys.has(projectVersionKey(project)) && (!status || status === "invited");
      }),
    [projects, submittedKeys]
  );

  const inProgressProjects = useMemo(
    () =>
      projects.filter((project) => {
        const status = normalizeEstimateStatus(project.estimate_status);
        if (submittedKeys.has(projectVersionKey(project))) {
          return false;
        }

        return status === "draft" || status === "in_progress";
      }),
    [projects, submittedKeys]
  );

  const submittedProjects = useMemo(
    () => projects.filter((project) => submittedKeys.has(projectVersionKey(project))),
    [projects, submittedKeys]
  );

  function renderProjectBlock(title: string, rows: BuilderProject[], tone: "invited" | "progress" | "submitted") {
    const pillVariant = tone === "invited" ? "accent" : tone === "progress" ? "warning" : "success";

    return (
      <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-[#1e293b]/10 pb-2.5">
          <strong className="text-sm font-bold text-[#1e293b]">{title}</strong>
          <StatusPill variant={pillVariant}>{rows.length}</StatusPill>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#1e293b]/15 bg-white px-3 py-6 text-center text-sm font-medium text-[#64748b]">
            No projects in this stage.
          </div>
        ) : (
          <div className="space-y-2.5">
            {rows.map((project) => {
              const versionQuery = project.boq_version_number
                ? `&version=${project.boq_version_number}`
                : "";
              return (
                <div
                  key={projectVersionKey(project)}
                  className="panel p-4 flex flex-col gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-bold leading-snug text-[#1e293b] break-words">
                      {projectLabel(project)}
                    </div>
                    <div className="text-[13px] font-medium leading-relaxed text-[#64748b] break-words">
                      {project.site_address || "No site address provided"}
                    </div>
                  </div>
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      className="posh-btn-olive !min-h-[38px] !px-4 text-sm w-full sm:w-auto"
                      onClick={() =>
                        navigate(`/builder/apply-pricing?projectId=${encodeURIComponent(project.id)}${versionQuery}`)
                      }
                    >
                      Apply Pricing
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="builder-theme space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Builder Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Builder Pipeline Dashboard
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Track architect-invited BOQs, apply base pricing and margins, and submit competitive tenders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
            onClick={loadPipeline}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <button
            type="button"
            className="posh-btn-charcoal !min-h-[40px] !px-4 text-sm"
            onClick={() => navigate("/builder/base-pricing")}
          >
            <Package size={15} />
            Base Pricing
          </button>
          <button
            type="button"
            className="posh-btn-olive !min-h-[40px] !px-4 text-sm"
            onClick={() => navigate("/builder/submit")}
          >
            <FileSpreadsheet size={15} />
            View Submissions
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label="Invited Tenders" value={invitedProjects.length} accent="orange" icon={<FolderKanban size={16} />} />
        <KpiCard label="Pricing In Progress" value={inProgressProjects.length} accent="warning" icon={<Clock size={16} />} />
        <KpiCard label="Submitted Estimates" value={submittedProjects.length} accent="success" icon={<CheckCircle2 size={16} />} />
      </div>

      {/* Pipeline Columns */}
      <div className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">Project Pipeline</h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Open an invited validated BOQ to apply your rate sheet and submit a quote.
            </p>
          </div>
          <button
            type="button"
            className="posh-btn-ghost !min-h-[38px] !px-4 text-sm w-fit"
            onClick={() => navigate("/builder/profile")}
          >
            <Building2 size={15} />
            Company Profile
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {renderProjectBlock("Invited", invitedProjects, "invited")}
          {renderProjectBlock("In Progress", inProgressProjects, "progress")}
          {renderProjectBlock("Submitted", submittedProjects, "submitted")}
        </div>
      </div>
    </div>
  );
}
