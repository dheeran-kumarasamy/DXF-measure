import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FolderKanban,
  Mail,
  RefreshCw,
  RotateCcw,
  Send,
  UserPlus,
  Users,
} from "lucide-react";
import { apiUrl } from "../../services/api";
import { useAuth } from "../../auth/AuthContext";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill, type StatusPillVariant } from "../../components/ui/StatusPill";

interface Invite {
  id: string;
  email: string;
  role?: "builder" | "architect";
  projectId: string | null;
  projectName?: string;
  projectBlockName?: string | null;
  boqVersionNumber?: number | null;
  status: "open" | "accepted" | "expired" | "canceled" | "pending" | "failed";
  emailSent?: boolean;
  error?: string;
  createdAt?: string;
}

interface Project {
  id: string;
  name: string;
  block_name?: string | null;
}

function projectLabel(project: Pick<Project, "name" | "block_name">): string {
  const name = String(project.name || "").trim();
  const blockName = String(project.block_name || "").trim();
  return blockName ? `${name} - ${blockName}` : name;
}

interface BoqVersion {
  version: number;
  id: string;
  fileName: string;
  uploadedAt: string;
  validationStatus?: string;
}

function statusRank(status: Invite["status"]): number {
  if (status === "accepted") return 5;
  if (status === "open") return 4;
  if (status === "pending") return 3;
  if (status === "canceled") return 2;
  if (status === "expired") return 1;
  return 1;
}

function normalizeInviteStatus(invite: Invite): Invite["status"] {
  const raw = String(invite.status || "").toLowerCase();
  if (raw === "accepted" || raw === "open" || raw === "expired" || raw === "canceled" || raw === "pending" || raw === "failed") {
    return raw;
  }
  return "open";
}

function statusPillVariant(status: Invite["status"]): StatusPillVariant {
  if (status === "accepted") return "success";
  if (status === "open") return "accent";
  if (status === "pending") return "warning";
  if (status === "failed") return "danger";
  return "neutral";
}

function mergeInvitesForDisplay(items: Invite[]): Invite[] {
  const grouped = new Map<string, Invite>();

  items.forEach((item) => {
    const normalizedStatus = normalizeInviteStatus(item);
    const normalizedInvite: Invite = {
      ...item,
      status: normalizedStatus,
    };

    const key = `${String(normalizedInvite.email || "").toLowerCase()}|${String(normalizedInvite.role || "builder").toLowerCase()}|${normalizedInvite.projectId || "all"}|${normalizedInvite.boqVersionNumber ?? "any"}`;
    const existing = grouped.get(key);

    if (!existing) {
      grouped.set(key, normalizedInvite);
      return;
    }

    const existingRank = statusRank(existing.status);
    const nextRank = statusRank(normalizedInvite.status);
    if (nextRank > existingRank) {
      grouped.set(key, normalizedInvite);
      return;
    }

    if (nextRank === existingRank) {
      const existingTime = existing.createdAt ? Date.parse(existing.createdAt) : 0;
      const nextTime = normalizedInvite.createdAt ? Date.parse(normalizedInvite.createdAt) : 0;
      if (nextTime > existingTime) {
        grouped.set(key, normalizedInvite);
      }
    }
  });

  return Array.from(grouped.values()).sort((a, b) => {
    const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
    const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
    return bTime - aTime;
  });
}

export default function InviteBuilders() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const projectIdFromQuery = searchParams.get("projectId") || "";
  const roleFromQuery = searchParams.get("role") || "";
  const versionFromQuery = (() => {
    const raw = searchParams.get("version");
    if (!raw) return "";
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? String(n) : "";
  })();
  const isArchitectHead = user?.role === "architect" && user?.orgRole === "head";

  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"builder" | "architect">(
    isArchitectHead && roleFromQuery === "architect" ? "architect" : "builder"
  );
  const [projectId, setProjectId] = useState<string>("");
  const [assignProject, setAssignProject] = useState<string>("");
  const [boqVersion, setBoqVersion] = useState<string>(versionFromQuery);
  const [availableVersions, setAvailableVersions] = useState<BoqVersion[]>([]);

  const [projects, setProjects] = useState<Project[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);

  // Built-in column filters inside the invitations table header
  const [emailFilter, setEmailFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "builder" | "architect">("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [versionFilter, setVersionFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "accepted" | "expired" | "canceled" | "failed">("all");

  const [loadingInvites, setLoadingInvites] = useState(false);
  const [sendingInvite, setSendingInvite] = useState(false);
  const [cancellingInviteId, setCancellingInviteId] = useState<string | null>(null);
  const [resendingInviteId, setResendingInviteId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState("");
  const [inviteSuccess, setInviteSuccess] = useState("");

  const token = localStorage.getItem("token") || "";

  useEffect(() => {
    if (!isArchitectHead) return;
    if (roleFromQuery === "architect") {
      setInviteRole("architect");
      return;
    }
    if (roleFromQuery === "builder") {
      setInviteRole("builder");
    }
  }, [isArchitectHead, roleFromQuery]);

  useEffect(() => {
    if (!token) return;

    (async () => {
      try {
        const res = await fetch(apiUrl("/projects"), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error("Failed to load projects");

        const data = (await res.json()) as Project[];
        setProjects(data);
        if (projectIdFromQuery && data.some((p) => p.id === projectIdFromQuery)) {
          setProjectId(projectIdFromQuery);
        } else if (data.length > 0) {
          setProjectId(data[0].id);
        }
      } catch (err) {
        console.error("Load projects error:", err);
      }
    })();
  }, [projectIdFromQuery, token]);

  const targetedProjectId = inviteRole === "architect" ? assignProject : projectId;
  useEffect(() => {
    if (!token || !targetedProjectId) {
      setAvailableVersions([]);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiUrl(`/api/boq/${targetedProjectId}/versions`), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          if (!cancelled) setAvailableVersions([]);
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        const versions = Array.isArray(data?.versions) ? (data.versions as BoqVersion[]) : [];
        setAvailableVersions(versions);
        if (boqVersion && !versions.some((v) => String(v.version) === boqVersion)) {
          setBoqVersion("");
        }
      } catch {
        if (!cancelled) setAvailableVersions([]);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetedProjectId, token]);

  useEffect(() => {
    if (!token) return;
    void loadInvites();
  }, [token]);

  async function loadInvites() {
    if (!token) return;

    setLoadingInvites(true);
    try {
      const res = await fetch(apiUrl("/auth/invites"), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to load invites");

      const data = (await res.json()) as Invite[];
      setInvites(mergeInvitesForDisplay(data));
    } catch (err) {
      console.error("Load invites error:", err);
    } finally {
      setLoadingInvites(false);
    }
  }

  const targetVersionObj = boqVersion
    ? availableVersions.find((v) => String(v.version) === boqVersion)
    : availableVersions[0];
  const needsBoqValidation =
    inviteRole === "builder" &&
    Boolean(projectId) &&
    (availableVersions.length === 0 || targetVersionObj?.validationStatus === "pending_validation");
  const hasValidatedTarget = inviteRole !== "builder" || !needsBoqValidation;

  async function sendInvite(e?: React.FormEvent) {
    e?.preventDefault();
    if (!email.trim()) return;
    if (!isArchitectHead && inviteRole === "architect") return;
    if (inviteRole === "builder" && !projectId) return;
    if (!hasValidatedTarget) return;

    const assignedProjectId = inviteRole === "architect" ? assignProject : projectId;
    const parsedBoqVersion = assignedProjectId && boqVersion ? Number.parseInt(boqVersion, 10) : null;
    const recipientEmail = email.trim();

    const optimisticProject = assignedProjectId
      ? projects.find((p) => p.id === assignedProjectId)
      : inviteRole === "builder"
      ? projects.find((p) => p.id === projectId)
      : undefined;

    const optimisticInvite: Invite = {
      id: `tmp-${Date.now()}`,
      role: inviteRole,
      email: recipientEmail,
      projectId: assignedProjectId || null,
      projectName: optimisticProject?.name || (inviteRole === "architect" ? "Architect Team" : undefined),
      projectBlockName: optimisticProject?.block_name ?? null,
      boqVersionNumber: parsedBoqVersion,
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    const temporaryInviteId = optimisticInvite.id;
    setSendingInvite(true);
    setInviteError("");
    setInviteSuccess("");
    setInvites((prev) => [optimisticInvite, ...prev]);

    try {
      const payload =
        inviteRole === "builder" || !isArchitectHead
          ? { email: recipientEmail, role: "builder" as const, projectId, boqVersionNumber: parsedBoqVersion }
          : {
              email: recipientEmail,
              role: "architect" as const,
              projectId: assignProject || null,
              boqVersionNumber: assignProject ? parsedBoqVersion : null,
            };
      const res = await fetch(apiUrl("/auth/invite"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const body = await res.json();
      if (!res.ok) {
        throw new Error(body.error || "Invite failed");
      }

      const persistedInviteId = String(body.inviteId || body.id || "").trim();
      const isAutoAccepted = Boolean(body.autoAccepted || body.status === "accepted");
      setInvites((prev) =>
        prev.map((inv) =>
          inv.id === temporaryInviteId
            ? {
                ...inv,
                id: persistedInviteId || inv.id,
                status: isAutoAccepted ? "accepted" : "open",
                emailSent: Boolean(body.emailSent),
              }
            : inv
        )
      );

      if (isAutoAccepted) {
        setInviteSuccess(
          body.emailSent
            ? `Builder already has a PlanOHub account — the project is now visible on their dashboard and notification email was sent to ${recipientEmail}.`
            : `Builder already has a PlanOHub account — the project is now visible on their dashboard. Email notification could not be sent from server.`
        );
      } else if (body.emailSent) {
        setInviteSuccess(`Invitation sent to ${recipientEmail}.`);
      } else {
        setInviteSuccess(
          `Invite created for ${recipientEmail}, but email delivery failed. Click Resend once email service is ready — for security, invite links are only delivered to the recipient's inbox.`
        );
      }
      setEmail("");
    } catch (err: any) {
      const msg = err?.message || "Invite failed";
      setInviteError(msg);
      setInvites((prev) =>
        prev.map((inv) =>
          inv.id === temporaryInviteId
            ? { ...inv, status: "failed", error: msg }
            : inv
        )
      );
    } finally {
      setSendingInvite(false);
    }
  }

  async function cancelOpenInvite(inviteId: string) {
    if (!token || !inviteId) return;

    const confirmed = window.confirm("Cancel this open invite? The invite link will stop working.");
    if (!confirmed) return;

    setCancellingInviteId(inviteId);
    try {
      const res = await fetch(apiUrl(`/auth/invites/${inviteId}`), {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error || "Failed to cancel invite");
      }

      setInvites((prev) =>
        prev.map((inv) =>
          inv.id === inviteId
            ? {
                ...inv,
                status: "canceled",
              }
            : inv
        )
      );
    } catch (err: any) {
      alert(err?.message || "Failed to cancel invite");
    } finally {
      setCancellingInviteId(null);
    }
  }

  async function resendOpenInvite(inviteId: string, recipientEmail: string) {
    if (!token || !inviteId) return;

    setResendingInviteId(inviteId);
    setInviteError("");
    setInviteSuccess("");
    try {
      const res = await fetch(apiUrl(`/auth/invites/${inviteId}/resend`), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error || "Failed to resend invite");
      }

      setInvites((prev) =>
        prev.map((inv) =>
          inv.id === inviteId
            ? {
                ...inv,
                status: "open",
                emailSent: Boolean(body.emailSent),
              }
            : inv
        )
      );

      if (body.emailSent) {
        setInviteSuccess(`A fresh invitation email has been sent to ${recipientEmail}.`);
      } else {
        setInviteError(`Could not deliver the invitation email to ${recipientEmail}. Please check email service settings and try again.`);
      }
    } catch (err: any) {
      setInviteError(err?.message || "Failed to resend invite");
    } finally {
      setResendingInviteId(null);
    }
  }

  function resolveInviteProjectLabel(inv: Invite): string {
    const localMatch = projects.find((p) => p.id === inv.projectId);
    if (localMatch) return projectLabel(localMatch);
    if (inv.projectName) {
      return projectLabel({ name: inv.projectName, block_name: inv.projectBlockName ?? null });
    }
    return "—";
  }

  const versionOptions = useMemo(() => {
    const unique = new Set<string>();
    invites.forEach((inv) => {
      if (inv.boqVersionNumber) unique.add(String(inv.boqVersionNumber));
    });
    return Array.from(unique).sort((a, b) => Number(a) - Number(b));
  }, [invites]);

  const kpis = useMemo(() => {
    const accepted = invites.filter((i) => i.status === "accepted").length;
    const open = invites.filter((i) => i.status === "open").length;
    return {
      total: invites.length,
      accepted,
      open,
      projectsCount: projects.length,
    };
  }, [invites, projects.length]);

  const hasActiveFilters =
    Boolean(emailFilter.trim()) ||
    roleFilter !== "all" ||
    projectFilter !== "all" ||
    versionFilter !== "all" ||
    statusFilter !== "all";

  function clearFilters() {
    setEmailFilter("");
    setRoleFilter("all");
    setProjectFilter("all");
    setVersionFilter("all");
    setStatusFilter("all");
  }

  const filteredInvites = useMemo(
    () =>
      invites.filter((inv) => {
        if (emailFilter.trim() && !inv.email.toLowerCase().includes(emailFilter.trim().toLowerCase())) {
          return false;
        }
        if (roleFilter !== "all" && String(inv.role || "builder").toLowerCase() !== roleFilter) {
          return false;
        }
        if (projectFilter !== "all") {
          if (projectFilter === "__none__") {
            if (inv.projectId) return false;
          } else if (inv.projectId !== projectFilter) {
            return false;
          }
        }
        if (versionFilter !== "all") {
          if (versionFilter === "__latest__") {
            if (inv.boqVersionNumber) return false;
          } else if (String(inv.boqVersionNumber || "") !== versionFilter) {
            return false;
          }
        }
        if (statusFilter !== "all" && inv.status !== statusFilter) {
          return false;
        }
        return true;
      }),
    [invites, emailFilter, roleFilter, projectFilter, versionFilter, statusFilter]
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
            Invitations
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            {isArchitectHead
              ? "Invite architect team members and share validated BOQs with builders. Team invites can be scoped to a single project or all projects."
              : "Share validated BOQs and invite builders for projects in your architect organization."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-ghost"
            onClick={loadInvites}
            disabled={loadingInvites}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <button
            type="button"
            className="posh-btn-charcoal"
            onClick={() => navigate("/architect/builders")}
          >
            <Users size={15} />
            Builder Directory
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Total Invitations" value={kpis.total} accent="default" icon={<Mail size={16} />} />
        <KpiCard label="Accepted" value={kpis.accepted} accent="success" icon={<CheckCircle2 size={16} />} />
        <KpiCard label="Open / Pending" value={kpis.open} accent="orange" icon={<Clock size={16} />} />
        <KpiCard label="Projects" value={kpis.projectsCount} accent="olive" icon={<FolderKanban size={16} />} />
      </div>

      {/* Send Invitation Form */}
      <section className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#1e293b]/10 pb-3.5">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Send Invitation
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Sent invite access cannot be edited. Cancel an open invite and send a new one to update access.
            </p>
          </div>
          {isArchitectHead ? (
            <div className="inline-flex rounded-xl bg-[#f1f5f9] p-1 gap-1 shrink-0">
              <button
                type="button"
                className={inviteRole === "builder" ? "posh-tab-selected !px-3.5 !py-2 text-xs" : "posh-tab-unselected !px-3.5 !py-2 text-xs"}
                onClick={() => setInviteRole("builder")}
              >
                Builder Invite
              </button>
              <button
                type="button"
                className={inviteRole === "architect" ? "posh-tab-selected !px-3.5 !py-2 text-xs" : "posh-tab-unselected !px-3.5 !py-2 text-xs"}
                onClick={() => setInviteRole("architect")}
              >
                Architect Team
              </button>
            </div>
          ) : (
            <StatusPill variant="accent">Builder Invite</StatusPill>
          )}
        </div>

        <form onSubmit={sendInvite} className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
          <div className={targetedProjectId ? "space-y-1.5 md:col-span-3" : "space-y-1.5 md:col-span-5"}>
            <label htmlFor="invite-project" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
              {inviteRole === "builder" ? "Project" : "Project Scope"}
            </label>
            {inviteRole === "builder" ? (
              <select
                id="invite-project"
                className="posh-input"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                {projects.length === 0 ? (
                  <option value="">No projects yet</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {projectLabel(p)}
                    </option>
                  ))
                )}
              </select>
            ) : (
              <select
                id="invite-project"
                className="posh-input"
                value={assignProject}
                onChange={(e) => setAssignProject(e.target.value)}
              >
                <option value="">All Projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {projectLabel(p)}
                  </option>
                ))}
              </select>
            )}
          </div>

          {targetedProjectId ? (
            <div className="space-y-1.5 md:col-span-3">
              <label htmlFor="invite-boq-version" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                BOQ Version
              </label>
              <select
                id="invite-boq-version"
                className="posh-input"
                value={boqVersion}
                onChange={(e) => setBoqVersion(e.target.value)}
                disabled={availableVersions.length === 0}
                title={
                  availableVersions.length === 0
                    ? "No BOQ versions yet for this project"
                    : "Pin this invite to a specific BOQ version"
                }
              >
                <option value="">
                  {availableVersions.length === 0 ? "No BOQ versions yet" : "Latest BOQ version"}
                </option>
                {availableVersions.map((v) => (
                  <option key={v.id} value={String(v.version)}>
                    v{v.version} — {v.fileName} ({v.validationStatus === "pending_validation" ? "Pending Validation" : "Validated"})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className={targetedProjectId ? "space-y-1.5 md:col-span-3" : "space-y-1.5 md:col-span-4"}>
            <label htmlFor="invite-email" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
              {inviteRole === "builder" ? "Builder Email" : "Team Member Email"}
            </label>
            <input
              id="invite-email"
              type="email"
              className="posh-input"
              placeholder={inviteRole === "builder" ? "builder@company.com" : "architect@studio.com"}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={!hasValidatedTarget || sendingInvite || (inviteRole === "builder" && !projectId)}
              title={
                hasValidatedTarget
                  ? "Send invitation"
                  : "Validate the BOQ first before sending to a builder"
              }
              className="posh-btn-olive w-full disabled:opacity-55 disabled:cursor-not-allowed"
            >
              {inviteRole === "builder" ? <Send size={15} /> : <UserPlus size={15} />}
              {sendingInvite
                ? "Sending..."
                : inviteRole === "builder"
                  ? "Send BOQ to Builder"
                  : "Send Invite"}
            </button>
          </div>
        </form>

        {needsBoqValidation ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-sm font-medium text-amber-900">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
              <span>
                {availableVersions.length === 0
                  ? "This project does not have a BOQ yet. Run DXF Takeoff and validate a BOQ before inviting builders."
                  : "The selected BOQ version has not been validated yet. Validate it before sending to builders."}
              </span>
            </div>
            <button
              type="button"
              className="posh-btn-ghost !min-h-[36px] text-xs shrink-0"
              onClick={() =>
                navigate(
                  availableVersions.length === 0
                    ? `/architect/project/${projectId}/takeoff`
                    : `/architect/project/${projectId}/validate-boq${boqVersion ? `?version=${boqVersion}` : ""}`
                )
              }
            >
              {availableVersions.length === 0 ? "Upload DXF & Generate BOQ →" : "Validate BOQ →"}
            </button>
          </div>
        ) : null}

        {inviteError ? (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
            {inviteError}
          </div>
        ) : null}

        {inviteSuccess ? (
          <div role="status" className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            <span>{inviteSuccess}</span>
          </div>
        ) : null}
      </section>

      {/* Invitations List with Built-in Column Filters */}
      <section className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Invitation History
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Showing <strong className="text-[#1e293b] tabular-mono">{filteredInvites.length}</strong> of{" "}
              <strong className="text-[#1e293b] tabular-mono">{invites.length}</strong> invitations. Filter directly inside the table columns below.
            </p>
          </div>
          {hasActiveFilters ? (
            <button
              type="button"
              className="posh-btn-ghost !min-h-[36px] text-xs"
              onClick={clearFilters}
            >
              <RotateCcw size={13} />
              Clear Filters
            </button>
          ) : null}
        </div>

        <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
          <table className="w-full min-w-[820px] border-collapse text-left">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Email
                </th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Role
                </th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Project
                </th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  BOQ Version
                </th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Status
                </th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Invite Link
                </th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                  Actions
                </th>
              </tr>

              {/* Built-in table column filters */}
              <tr className="bg-white border-b border-[#1e293b]/10">
                <th className="px-3 py-2 font-normal">
                  <input
                    type="text"
                    aria-label="Filter by email"
                    placeholder="Filter email..."
                    value={emailFilter}
                    onChange={(e) => setEmailFilter(e.target.value)}
                    className="posh-input !min-h-[34px] !py-1 !px-2.5 text-xs"
                  />
                </th>
                <th className="px-3 py-2 font-normal">
                  <select
                    aria-label="Filter by role"
                    value={roleFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (next === "all" || next === "builder" || next === "architect") {
                        setRoleFilter(next);
                      }
                    }}
                    className="posh-input !min-h-[34px] !py-1 !px-2 text-xs"
                  >
                    <option value="all">All Roles</option>
                    <option value="builder">Builder</option>
                    <option value="architect">Architect</option>
                  </select>
                </th>
                <th className="px-3 py-2 font-normal">
                  <select
                    aria-label="Filter by project"
                    value={projectFilter}
                    onChange={(e) => setProjectFilter(e.target.value)}
                    className="posh-input !min-h-[34px] !py-1 !px-2 text-xs"
                  >
                    <option value="all">All Projects</option>
                    <option value="__none__">All Projects Scope</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {projectLabel(p)}
                      </option>
                    ))}
                  </select>
                </th>
                <th className="px-3 py-2 font-normal">
                  <select
                    aria-label="Filter by BOQ version"
                    value={versionFilter}
                    onChange={(e) => setVersionFilter(e.target.value)}
                    className="posh-input !min-h-[34px] !py-1 !px-2 text-xs"
                  >
                    <option value="all">All</option>
                    <option value="__latest__">Latest</option>
                    {versionOptions.map((ver) => (
                      <option key={ver} value={ver}>
                        v{ver}
                      </option>
                    ))}
                  </select>
                </th>
                <th className="px-3 py-2 font-normal">
                  <select
                    aria-label="Filter by status"
                    value={statusFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (
                        next === "all" ||
                        next === "open" ||
                        next === "accepted" ||
                        next === "expired" ||
                        next === "canceled" ||
                        next === "failed"
                      ) {
                        setStatusFilter(next);
                      }
                    }}
                    className="posh-input !min-h-[34px] !py-1 !px-2 text-xs"
                  >
                    <option value="all">All Statuses</option>
                    <option value="open">Open</option>
                    <option value="accepted">Accepted</option>
                    <option value="expired">Expired</option>
                    <option value="canceled">Canceled</option>
                    <option value="failed">Failed</option>
                  </select>
                </th>
                <th className="px-3 py-2" />
                <th className="px-3 py-2 text-right font-normal">
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="text-xs font-semibold text-[#788054] hover:text-[#1e293b] underline underline-offset-2 whitespace-nowrap"
                    >
                      Reset
                    </button>
                  ) : null}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e293b]/10">
              {loadingInvites ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm font-medium text-[#64748b]">
                    Loading invitations...
                  </td>
                </tr>
              ) : filteredInvites.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm font-medium text-[#64748b]">
                    No invitations found{hasActiveFilters ? " matching these column filters." : " yet."}
                  </td>
                </tr>
              ) : (
                filteredInvites.map((inv, idx) => (
                  <tr
                    key={inv.id || idx}
                    className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}
                  >
                    <td className="px-4 py-3 text-sm font-semibold text-[#1e293b] break-all">
                      {inv.email}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill variant={inv.role === "architect" ? "neutral" : "accent"}>
                        {inv.role || "builder"}
                      </StatusPill>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-[#334155] break-words">
                      {resolveInviteProjectLabel(inv)}
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-[#475569] tabular-mono">
                      {inv.boqVersionNumber ? `v${inv.boqVersionNumber}` : "Latest"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill variant={statusPillVariant(inv.status)}>
                        {inv.status}
                      </StatusPill>
                    </td>
                    <td className="px-4 py-3 text-sm">
                      {inv.status === "open" ? (
                        <span className="text-xs font-medium text-[#64748b]">
                          Sent to recipient inbox only
                        </span>
                      ) : inv.error ? (
                        <span className="text-xs font-semibold text-red-700 break-words">
                          {inv.error}
                        </span>
                      ) : (
                        <span className="text-[#94a3b8]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {inv.status === "open" || inv.status === "expired" ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => resendOpenInvite(inv.id, inv.email)}
                            disabled={resendingInviteId === inv.id}
                            className="posh-btn-olive whitespace-nowrap"
                          >
                            {resendingInviteId === inv.id ? "Sending..." : "Resend"}
                          </button>
                          {inv.status === "open" ? (
                            <button
                              type="button"
                              onClick={() => cancelOpenInvite(inv.id)}
                              disabled={cancellingInviteId === inv.id}
                              className="posh-btn-ghost whitespace-nowrap"
                            >
                              {cancellingInviteId === inv.id ? "Canceling..." : "Cancel"}
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-sm text-[#94a3b8]">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
