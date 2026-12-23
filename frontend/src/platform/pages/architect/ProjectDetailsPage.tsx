import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  FolderKanban,
  Ruler,
  Scale,
  Send,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { apiUrl } from "../../services/api";
import { formatDate, formatDateTime } from "../../services/dateTime";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill, type StatusPillVariant } from "../../components/ui/StatusPill";

interface ProjectDetails {
  id: string;
  name: string;
  block_name?: string | null;
  building_type?: string | null;
  buildingType?: string | null;
  description?: string | null;
  site_address?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  tentative_start_date?: string | null;
  duration_months?: number | null;
  floors_above_ground?: number | null;
  floors_below_ground?: number | null;
  currency_code?: string | null;
  created_at: string;
  client_name?: string | null;
  project_location?: string | null;
  status?: string | null;
  boq_id?: string | null;
  latest_boq_version?: number | null;
  boq_validation_status?: string | null;
  latest_boq_source_type?: string | null;
  notes?: string | null;
  source_project_id?: string | null;
  resolved_source_project_id?: string | null;
}

interface TeamMember {
  id: string;
  email: string;
  name: string;
  org_role?: string;
  access_type: string;
}

interface BOQVersion {
  version: number;
  id: string;
  fileName: string;
  uploadedAt: string;
  fileSize: number;
  uploadedBy: string;
  uploadedByEmail?: string;
  validationStatus?: string;
  sourceType?: string;
}

function formatProjectType(value: string | null | undefined) {
  const normalized = String(value || "").trim();
  if (!normalized) return "—";
  return normalized
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase())
    .join(" ");
}

function formatCoordinate(value: number | string | null | undefined) {
  if (value == null || value === "") return "—";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toFixed(6) : String(value);
}

function formatStatus(value: string | null | undefined) {
  const normalized = String(value || "").trim();
  if (!normalized) return "—";
  return normalized
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase())
    .join(" ");
}

function formatCurrency(value: string | null | undefined) {
  const normalized = String(value || "").trim().toUpperCase();
  if (!normalized) return "—";
  if (normalized === "INR") return "INR (₹)";
  if (normalized === "USD") return "USD ($)";
  return normalized;
}

function resolveProjectRef(project: ProjectDetails): string {
  if (project.resolved_source_project_id) return project.resolved_source_project_id;
  if (project.source_project_id) return project.source_project_id;

  const notes = String(project.notes || "");
  const marker = "source_project_id:";
  const idx = notes.indexOf(marker);
  if (idx >= 0) {
    const raw = notes.slice(idx + marker.length).trim();
    if (raw) return raw;
  }

  return project.id;
}

function getBoqEntryPath(project: ProjectDetails) {
  const projectRef = resolveProjectRef(project);
  const isResidential = String(project.building_type || "").toLowerCase() === "residential";
  return isResidential ? `/estimation/${projectRef}?template=residential` : `/estimation/${projectRef}`;
}

export default function ProjectDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [boqVersions, setBoqVersions] = useState<BOQVersion[]>([]);
  const [boqLoading, setBoqLoading] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviting, setInviting] = useState(false);
  const [inviteMessage, setInviteMessage] = useState("");
  const [inviteIsError, setInviteIsError] = useState(false);
  const token = localStorage.getItem("token");
  const normalizedProjectId = project ? resolveProjectRef(project) : id;

  useEffect(() => {
    async function load() {
      try {
        setLoading(true);
        setError("");
        const res = await fetch(apiUrl(`/api/projects/${id}`), {
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        });
        if (res.ok) {
          const data = await res.json();
          setProject(data);
          return;
        }

        const fallbackRes = await fetch(apiUrl(`/api/estimation/projects/${id}`), {
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        });
        const fallbackData = await fallbackRes.json();
        if (!fallbackRes.ok) {
          throw new Error(fallbackData.error || "Failed to load project");
        }
        setProject(fallbackData);
      } catch (err: any) {
        setError(err.message || "Something went wrong");
      } finally {
        setLoading(false);
      }
    }
    if (id) load();
  }, [id, token]);

  useEffect(() => {
    async function loadTeamMembers() {
      if (!normalizedProjectId || !token) return;
      try {
        setTeamLoading(true);
        const res = await fetch(apiUrl(`/projects/${normalizedProjectId}/team-members`), {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        if (res.ok) {
          const data = await res.json();
          setTeamMembers(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        console.error("Failed to load team members:", err);
      } finally {
        setTeamLoading(false);
      }
    }
    loadTeamMembers();
  }, [project, normalizedProjectId, token]);

  useEffect(() => {
    async function loadBoqVersions() {
      if (!normalizedProjectId || !token) return;
      try {
        setBoqLoading(true);
        const res = await fetch(apiUrl(`/api/boq/${normalizedProjectId}/versions`), {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        if (res.ok) {
          const data = await res.json();
          setBoqVersions(Array.isArray(data.versions) ? data.versions : []);
        }
      } catch (err) {
        console.error("Failed to load BOQ versions:", err);
      } finally {
        setBoqLoading(false);
      }
    }
    loadBoqVersions();
  }, [project, normalizedProjectId, token]);

  async function handleInviteTeamMember(e?: React.FormEvent) {
    e?.preventDefault();
    if (!normalizedProjectId) {
      setInviteIsError(true);
      setInviteMessage("Project ID is missing.");
      return;
    }

    if (!inviteEmail.trim()) {
      setInviteIsError(true);
      setInviteMessage("Please enter an email address.");
      return;
    }

    try {
      setInviting(true);
      setInviteMessage("");
      setInviteIsError(false);
      const res = await fetch(apiUrl(`/api/projects/${normalizedProjectId}/invite-team-member`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ email: inviteEmail.trim() }),
      });
      const data = await res.json();
      if (res.ok) {
        setInviteIsError(false);
        setInviteMessage(data.message || "Invitation sent successfully.");
        setInviteEmail("");
        const membersRes = await fetch(apiUrl(`/api/projects/${normalizedProjectId}/team-members`), {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        if (membersRes.ok) {
          const membersData = await membersRes.json();
          setTeamMembers(Array.isArray(membersData) ? membersData : []);
        }
        setTimeout(() => {
          setShowInviteModal(false);
          setInviteMessage("");
        }, 1600);
      } else {
        setInviteIsError(true);
        setInviteMessage(data.error || "Failed to send invitation.");
      }
    } catch (err: any) {
      setInviteIsError(true);
      setInviteMessage(err.message || "Failed to send invitation.");
    } finally {
      setInviting(false);
    }
  }

  const projectRef = project ? resolveProjectRef(project) : "";
  const hasAnyBoq = Boolean(project?.boq_id || boqVersions.length > 0);
  const latestVersionNum = boqVersions[0]?.version ?? project?.latest_boq_version ?? null;
  const latestStatus = String(
    boqVersions[0]?.validationStatus ?? project?.boq_validation_status ?? (hasAnyBoq ? "validated" : "")
  ).toLowerCase();
  const isBoqValidated = hasAnyBoq && latestStatus === "validated";
  const isPendingValidation = hasAnyBoq && latestStatus === "pending_validation";

  const statusPill: { label: string; variant: StatusPillVariant } = !hasAnyBoq
    ? { label: "Needs DXF Takeoff", variant: "neutral" }
    : isPendingValidation
      ? { label: `Pending Validation${latestVersionNum ? ` · v${latestVersionNum}` : ""}`, variant: "warning" }
      : { label: `Validated${latestVersionNum ? ` · v${latestVersionNum}` : ""}`, variant: "success" };

  const projectTypeValue = project?.building_type || project?.buildingType;
  const detailFields = project
    ? [
        { label: "Project Name", value: project.name, mono: false },
        { label: "Block Name", value: project.block_name || "—", mono: false },
        { label: "Client", value: project.client_name || "—", mono: false },
        { label: "Project Type", value: formatProjectType(projectTypeValue), mono: false },
        { label: "Status", value: formatStatus(project.status), mono: false },
        { label: "Location", value: project.project_location || "—", mono: false },
        { label: "Site Address", value: project.site_address || "—", mono: false },
        { label: "Currency", value: formatCurrency(project.currency_code), mono: false },
        { label: "Latitude", value: formatCoordinate(project.latitude), mono: true },
        { label: "Longitude", value: formatCoordinate(project.longitude), mono: true },
        {
          label: "Start Date",
          value: project.tentative_start_date ? formatDate(project.tentative_start_date) : "—",
          mono: true,
        },
        { label: "Duration (Months)", value: project.duration_months ?? "—", mono: true },
        { label: "Floors Above Ground", value: project.floors_above_ground ?? "—", mono: true },
        { label: "Floors Below Ground", value: project.floors_below_ground ?? "—", mono: true },
        { label: "Created At", value: formatDate(project.created_at), mono: true },
      ]
    : [];

  return (
    <div className="architect-theme space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Architect Workspace
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b] break-words">
              {project?.name || "Project Details"}
            </h1>
            {project ? <StatusPill variant={statusPill.variant}>{statusPill.label}</StatusPill> : null}
          </div>
          {project?.block_name ? (
            <p className="text-sm font-semibold text-[#64748b] break-words">
              Block: <span className="text-[#1e293b]">{project.block_name}</span>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
            onClick={() => navigate("/architect")}
          >
            <ArrowLeft size={15} />
            All Projects
          </button>
          {project && !loading && !error ? (
            !hasAnyBoq ? (
              <button
                type="button"
                className="posh-btn-olive !min-h-[40px] !px-4 text-sm"
                onClick={() => navigate(`/architect/project/${encodeURIComponent(projectRef)}/takeoff`)}
              >
                <Ruler size={15} />
                Upload DXF &amp; Takeoff
              </button>
            ) : isPendingValidation ? (
              <button
                type="button"
                className="posh-btn-olive !min-h-[40px] !px-4 text-sm"
                onClick={() => navigate(`/architect/project/${encodeURIComponent(projectRef)}/validate-boq`)}
              >
                <ClipboardCheck size={15} />
                Validate BOQ
              </button>
            ) : (
              <button
                type="button"
                className="posh-btn-olive !min-h-[40px] !px-4 text-sm"
                onClick={() =>
                  navigate(
                    `/architect/invite?projectId=${encodeURIComponent(projectRef)}${latestVersionNum ? `&version=${latestVersionNum}` : ""}`
                  )
                }
              >
                <Send size={15} />
                Send to Builder
              </button>
            )
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="panel p-8 text-center text-sm font-medium text-[#64748b]">
          Loading project details...
        </div>
      ) : error ? (
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm font-semibold text-red-700">
          {error}
        </div>
      ) : project ? (
        <>
          {/* KPI Row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              label="BOQ Stage"
              value={isBoqValidated ? "Validated" : isPendingValidation ? "Pending" : "Needs DXF"}
              accent={isBoqValidated ? "success" : isPendingValidation ? "warning" : "default"}
              icon={isBoqValidated ? <CheckCircle2 size={16} /> : <Clock size={16} />}
            />
            <KpiCard
              label="BOQ Versions"
              value={boqVersions.length}
              accent="olive"
              icon={<FileSpreadsheet size={16} />}
            />
            <KpiCard
              label="Team Members"
              value={teamMembers.length}
              accent="default"
              icon={<Users size={16} />}
            />
            <KpiCard
              label="Duration"
              value={project.duration_months != null ? `${project.duration_months} mo` : "—"}
              hint={
                project.floors_above_ground != null
                  ? `Floors: ${project.floors_above_ground} above${project.floors_below_ground ? ` / ${project.floors_below_ground} below` : ""}`
                  : undefined
              }
              accent="orange"
              icon={<FolderKanban size={16} />}
            />
          </div>

          {/* Pipeline Banner & Workflow Actions */}
          <section className="panel p-5 sm:p-6 space-y-4">
            <div
              className={`rounded-2xl border px-4 py-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${
                isPendingValidation
                  ? "border-amber-200 bg-amber-50"
                  : isBoqValidated
                    ? "border-emerald-200 bg-emerald-50"
                    : "border-[#1e293b]/10 bg-[#f8fafc]"
              }`}
            >
              <div className="flex items-start gap-2.5 text-sm font-medium text-[#1e293b]">
                {isPendingValidation ? (
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                ) : isBoqValidated ? (
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-700" />
                ) : (
                  <Ruler size={16} className="mt-0.5 shrink-0 text-[#788054]" />
                )}
                <span>
                  <strong className="font-bold">Architect Pipeline:</strong>{" "}
                  {!hasAnyBoq
                    ? "Step 2 — Upload a DXF floor plan to run takeoff and generate your BOQ."
                    : isPendingValidation
                      ? `Step 3 — BOQ v${latestVersionNum || 1} was generated and awaits your validation before sending to builders.`
                      : `Step 4–5 — BOQ v${latestVersionNum || 1} is validated. Send to builders for estimates and review submissions.`}
                </span>
              </div>
              <StatusPill variant={statusPill.variant} className="self-start sm:self-center shrink-0">
                {!hasAnyBoq ? "Needs DXF Takeoff" : isPendingValidation ? "Pending Validation" : "Validated"}
              </StatusPill>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                className={!hasAnyBoq ? "posh-btn-olive !min-h-[40px] !px-4 text-sm" : "posh-btn-ghost !min-h-[40px] !px-4 text-sm"}
                onClick={() => navigate(`/architect/project/${encodeURIComponent(projectRef)}/takeoff`)}
              >
                <Ruler size={15} />
                Upload DXF &amp; Run Takeoff
              </button>

              {hasAnyBoq ? (
                <button
                  type="button"
                  className={
                    isPendingValidation
                      ? "posh-btn-olive !min-h-[40px] !px-4 text-sm"
                      : "posh-btn-ghost !min-h-[40px] !px-4 text-sm"
                  }
                  onClick={() => navigate(`/architect/project/${encodeURIComponent(projectRef)}/validate-boq`)}
                >
                  <ClipboardCheck size={15} />
                  {isPendingValidation ? "Validate BOQ (Required)" : "Inspect / Re-Validate BOQ"}
                </button>
              ) : null}

              <button
                type="button"
                className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
                onClick={() => navigate(getBoqEntryPath(project))}
              >
                <FileSpreadsheet size={15} />
                Manual / SOR BOQ Editor
              </button>

              {hasAnyBoq ? (
                <>
                  <button
                    type="button"
                    disabled={!isBoqValidated}
                    title={
                      isBoqValidated
                        ? "Send validated BOQ to builder for estimates"
                        : "Validate BOQ first before sending to builders"
                    }
                    className="posh-btn-olive !min-h-[40px] !px-4 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    onClick={() =>
                      navigate(
                        `/architect/invite?projectId=${encodeURIComponent(projectRef)}${latestVersionNum ? `&version=${latestVersionNum}` : ""}`
                      )
                    }
                  >
                    <Send size={15} />
                    Send to Builder
                  </button>

                  <button
                    type="button"
                    className="posh-btn-charcoal !min-h-[40px] !px-4 text-sm"
                    onClick={() => navigate(`/architect/received?projectId=${encodeURIComponent(projectRef)}`)}
                  >
                    <ClipboardCheck size={15} />
                    Review Builder Estimates
                  </button>

                  <button
                    type="button"
                    className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
                    onClick={() => navigate(`/architect/comparison?projectId=${encodeURIComponent(projectRef)}`)}
                  >
                    <Scale size={15} />
                    Compare &amp; Award
                  </button>
                </>
              ) : null}
            </div>
          </section>

          {/* Project Details Grid */}
          <section className="panel p-5 sm:p-6 space-y-4">
            <div className="border-b border-[#1e293b]/10 pb-3">
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                Project Specifications
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Site, schedule, and building configuration details for this project.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {detailFields.map((field) => (
                <div
                  key={field.label}
                  className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-3.5 py-3 min-w-0"
                >
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                    {field.label}
                  </div>
                  <div
                    className={`mt-1 text-sm font-semibold leading-snug text-[#1e293b] break-words ${
                      field.mono ? "tabular-mono" : ""
                    }`}
                  >
                    {String(field.value ?? "—")}
                  </div>
                </div>
              ))}
            </div>

            {project.description ? (
              <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 py-3.5">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                  Description
                </div>
                <p className="mt-1 whitespace-pre-line text-sm font-medium leading-relaxed text-[#334155]">
                  {project.description}
                </p>
              </div>
            ) : null}
          </section>

          {/* BOQ Versions */}
          <section className="panel p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                  BOQ Versions
                </h2>
                <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                  Validate generated BOQs before inviting builders to submit estimates.
                </p>
              </div>
              <StatusPill variant={boqVersions.length > 0 ? "neutral" : "warning"}>
                {boqVersions.length} Version{boqVersions.length === 1 ? "" : "s"}
              </StatusPill>
            </div>

            {boqLoading ? (
              <div className="py-6 text-center text-sm font-medium text-[#64748b]">
                Loading BOQ versions...
              </div>
            ) : boqVersions.length > 0 ? (
              <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
                <table className="w-full min-w-[740px] border-collapse text-left">
                  <thead>
                    <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Version</th>
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Name</th>
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Status</th>
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Uploaded By</th>
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Date</th>
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e293b]/10">
                    {boqVersions.map((version, idx) => {
                      const validateHref = `/architect/project/${projectRef}/validate-boq?version=${version.version}`;
                      const inviteHref = `/architect/invite?projectId=${encodeURIComponent(projectRef)}&version=${version.version}`;
                      const vStatus = String(version.validationStatus || "validated").toLowerCase();
                      const isVal = vStatus === "validated";
                      return (
                        <tr key={version.id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => navigate(validateHref)}
                              className="text-sm font-bold tabular-mono text-[#1e293b] underline underline-offset-2 hover:text-[#788054]"
                            >
                              v{version.version}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-sm font-medium text-[#1e293b] break-words">
                            {version.fileName}
                          </td>
                          <td className="px-4 py-3">
                            <StatusPill variant={isVal ? "success" : "warning"}>
                              {isVal ? "Validated" : "Pending Validation"}
                            </StatusPill>
                          </td>
                          <td className="px-4 py-3 text-sm font-medium text-[#475569] break-all">
                            {version.uploadedBy}
                          </td>
                          <td className="px-4 py-3 text-sm font-medium text-[#475569] tabular-mono whitespace-nowrap">
                            {formatDateTime(version.uploadedAt)}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                className={
                                  isVal
                                    ? "posh-btn-ghost !min-h-[34px] !px-3 text-xs whitespace-nowrap"
                                    : "posh-btn-olive !min-h-[34px] !px-3 text-xs whitespace-nowrap"
                                }
                                onClick={() => navigate(validateHref)}
                              >
                                {isVal ? "Inspect BOQ" : "Validate BOQ"}
                              </button>
                              {isVal ? (
                                <button
                                  type="button"
                                  className="posh-btn-charcoal !min-h-[34px] !px-3 text-xs whitespace-nowrap"
                                  onClick={() => navigate(inviteHref)}
                                >
                                  Send to Builder
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] px-4 py-6 text-center text-sm font-medium text-[#64748b]">
                No BOQ versions yet. Click &ldquo;Upload DXF &amp; Run Takeoff&rdquo; to generate one.
              </div>
            )}
          </section>

          {/* Architect Team Access */}
          <section className="panel p-5 sm:p-6 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                  Architect Team Access
                </h2>
                <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                  Architects who can view, validate, and review estimates for this project.
                </p>
              </div>
              <button
                type="button"
                className="posh-btn-olive !min-h-[40px] !px-4 text-sm shrink-0"
                onClick={() => {
                  setInviteMessage("");
                  setInviteIsError(false);
                  setShowInviteModal(true);
                }}
              >
                <UserPlus size={15} />
                Add Team Member
              </button>
            </div>

            {teamLoading ? (
              <div className="py-6 text-center text-sm font-medium text-[#64748b]">
                Loading team members...
              </div>
            ) : teamMembers.length > 0 ? (
              <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
                <table className="w-full min-w-[600px] border-collapse text-left">
                  <thead>
                    <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Name</th>
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Email</th>
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Role</th>
                      <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Access Type</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e293b]/10">
                    {teamMembers.map((member, idx) => (
                      <tr key={member.id} className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                        <td className="px-4 py-3 text-sm font-semibold text-[#1e293b] break-words">
                          {member.name.trim() || "—"}
                        </td>
                        <td className="px-4 py-3 text-sm font-medium text-[#334155] break-all">
                          {member.email}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill variant={String(member.org_role || "").toLowerCase() === "head" ? "accent" : "neutral"}>
                            {formatStatus(member.org_role)}
                          </StatusPill>
                        </td>
                        <td className="px-4 py-3 text-sm font-medium text-[#475569]">
                          {member.access_type}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] px-4 py-6 text-center text-sm font-medium text-[#64748b]">
                No team members assigned to this project yet.
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* Invite Team Member Modal */}
      {showInviteModal ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          onClick={() => !inviting && setShowInviteModal(false)}
        >
          <form
            onSubmit={handleInviteTeamMember}
            onClick={(e) => e.stopPropagation()}
            className="panel w-full max-w-md space-y-4 p-5 sm:p-6 shadow-elevated"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#1e293b]/10 pb-3.5">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
                  Project Team Access
                </div>
                <h2 className="mt-1 text-xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
                  Add Team Member
                </h2>
                <p className="mt-1 text-sm font-medium leading-relaxed text-[#64748b]">
                  Invite an architect team member to collaborate on this project.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                disabled={inviting}
                onClick={() => setShowInviteModal(false)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="team-member-email"
                className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
              >
                Email Address
              </label>
              <input
                id="team-member-email"
                type="email"
                placeholder="architect@studio.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                disabled={inviting}
                className="posh-input"
                required
              />
            </div>

            {inviteMessage ? (
              <div
                role={inviteIsError ? "alert" : "status"}
                className={`rounded-xl border px-3.5 py-2.5 text-sm font-semibold ${
                  inviteIsError
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800"
                }`}
              >
                {inviteMessage}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
                onClick={() => setShowInviteModal(false)}
                disabled={inviting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="posh-btn-olive !min-h-[40px] !px-5 text-sm"
                disabled={inviting}
              >
                {inviting ? "Sending..." : "Send Invitation"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
