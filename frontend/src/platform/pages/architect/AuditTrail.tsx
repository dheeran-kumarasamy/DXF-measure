import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  FolderKanban,
  Lock,
  MessageSquare,
  Phone,
  RefreshCw,
} from "lucide-react";
import { apiUrl } from "../../services/api";
import { safeReadJson } from "../../services/platformApi.js";
import { formatDateTime } from "../../services/dateTime";
import { useAuth } from "../../auth/AuthContext";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill } from "../../components/ui/StatusPill";

interface TeamApprovalLogEntry {
  id: string;
  project_id: string;
  project_name: string;
  estimate_id: string | null;
  comment: string | null;
  reviewer_user_id: string;
  reviewer_email: string;
  reviewer_org_role: "head" | "member" | null;
  approved_at: string;
  head_sms_sent: boolean;
  head_sms_reason: string | null;
}

interface ProjectOption {
  id: string;
  name: string;
  block_name?: string | null;
}

function projectLabel(project: ProjectOption): string {
  const name = String(project.name || "").trim();
  const blockName = String(project.block_name || "").trim();
  return blockName ? `${name} - ${blockName}` : name;
}

export default function AuditTrail() {
  const { user } = useAuth();
  const token = localStorage.getItem("token");
  const [entries, setEntries] = useState<TeamApprovalLogEntry[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [savePhoneLoading, setSavePhoneLoading] = useState(false);
  const [savePhoneMessage, setSavePhoneMessage] = useState("");
  const [savePhoneIsError, setSavePhoneIsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const isArchitectHead = user?.role === "architect" && user?.orgRole === "head";

  useEffect(() => {
    if (!isArchitectHead || !token) {
      setLoading(false);
      return;
    }

    async function loadMyProfile() {
      try {
        const res = await fetch(apiUrl("/auth/platform-me"), {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        const data = await safeReadJson(res);
        if (res.ok) {
          setPhoneNumber(String(data?.phoneNumber || ""));
        }
      } catch {
        // Non-blocking for team approval view.
      }
    }

    async function loadProjects() {
      try {
        const res = await fetch(apiUrl("/projects"), {
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        const data = await res.json();
        if (res.ok && Array.isArray(data)) {
          setProjects(
            data.map((row: any) => ({
              id: String(row.id),
              name: String(row.name || "Project"),
              block_name: row.block_name ?? null,
            }))
          );
        }
      } catch {
        // Non-blocking for logs table.
      }
    }

    void loadMyProfile();
    void loadProjects();
  }, [isArchitectHead, token]);

  const loadApprovalLogs = useCallback(async () => {
    if (!isArchitectHead || !token) return;
    try {
      setLoading(true);
      setError("");
      const query =
        projectFilter !== "all" ? `?projectId=${encodeURIComponent(projectFilter)}` : "";
      const res = await fetch(apiUrl(`/architect/team-approvals${query}`), {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to fetch team approval logs");
      }
      setEntries(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch team approval logs");
    } finally {
      setLoading(false);
    }
  }, [isArchitectHead, projectFilter, token]);

  useEffect(() => {
    void loadApprovalLogs();
  }, [loadApprovalLogs]);

  async function savePhoneNumber(e?: React.FormEvent) {
    e?.preventDefault();
    if (!token) return;

    try {
      setSavePhoneLoading(true);
      setSavePhoneMessage("");
      setSavePhoneIsError(false);

      const res = await fetch(apiUrl("/auth/me/phone"), {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ phoneNumber }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Failed to save phone number");
      }

      setPhoneNumber(String(data?.phoneNumber || phoneNumber));
      setSavePhoneIsError(false);
      setSavePhoneMessage("Phone number saved for SMS notifications.");
    } catch (err) {
      setSavePhoneIsError(true);
      setSavePhoneMessage(err instanceof Error ? err.message : "Failed to save phone number");
    } finally {
      setSavePhoneLoading(false);
    }
  }

  const kpis = useMemo(() => {
    const smsSent = entries.filter((e) => e.head_sms_sent).length;
    const smsPending = entries.length - smsSent;
    return {
      total: entries.length,
      smsSent,
      smsPending,
      projectsCount: projects.length,
    };
  }, [entries, projects.length]);

  return (
    <div className="architect-theme space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Architect Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Team Approval
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Track builder estimate approvals made by your architect team members and manage SMS notifications to the Architect Head.
          </p>
        </div>
        {isArchitectHead ? (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
              onClick={loadApprovalLogs}
              disabled={loading}
            >
              <RefreshCw size={15} />
              Refresh
            </button>
          </div>
        ) : null}
      </div>

      {!isArchitectHead ? (
        <div className="panel p-8 text-center space-y-2.5">
          <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f1f5f9] text-[#475569]">
            <Lock size={20} />
          </span>
          <h2 className="text-lg font-bold text-[#1e293b]">Architect Head Access Only</h2>
          <p className="mx-auto max-w-md text-sm font-medium leading-relaxed text-[#64748b]">
            Only the organization&rsquo;s Architect Head can view team approval tracking and configure SMS alerts.
          </p>
        </div>
      ) : (
        <>
          {/* KPI Row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard label="Total Approvals" value={kpis.total} accent="default" icon={<ClipboardCheck size={16} />} />
            <KpiCard label="SMS Sent" value={kpis.smsSent} accent="success" icon={<CheckCircle2 size={16} />} />
            <KpiCard label="SMS Pending / Skipped" value={kpis.smsPending} accent="orange" icon={<MessageSquare size={16} />} />
            <KpiCard label="Projects" value={kpis.projectsCount} accent="olive" icon={<FolderKanban size={16} />} />
          </div>

          {/* Head SMS Settings */}
          <section className="panel p-5 sm:p-6 space-y-3.5">
            <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3">
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
                <Phone size={17} />
              </span>
              <div>
                <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                  Head SMS Notification Number
                </h2>
                <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                  Receive an SMS alert whenever a team member approves a builder estimate.
                </p>
              </div>
            </div>

            <form
              onSubmit={savePhoneNumber}
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <div className="w-full sm:max-w-xs space-y-1.5">
                <label
                  htmlFor="head-sms-phone"
                  className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
                >
                  Phone Number
                </label>
                <input
                  id="head-sms-phone"
                  type="tel"
                  value={phoneNumber}
                  onChange={(event) => setPhoneNumber(event.target.value)}
                  placeholder="+919876543210"
                  className="posh-input tabular-mono"
                />
              </div>
              <button
                type="submit"
                disabled={savePhoneLoading}
                className="posh-btn-olive !min-h-[42px] !px-5 text-sm shrink-0"
              >
                {savePhoneLoading ? "Saving..." : "Save Phone"}
              </button>
            </form>

            {savePhoneMessage ? (
              <div
                role={savePhoneIsError ? "alert" : "status"}
                className={`rounded-xl border px-3.5 py-2.5 text-sm font-semibold ${
                  savePhoneIsError
                    ? "border-red-200 bg-red-50 text-red-700"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800"
                }`}
              >
                {savePhoneMessage}
              </div>
            ) : null}
          </section>

          {/* Approval Log Table */}
          <section className="panel p-5 sm:p-6 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                  Approval History
                </h2>
                <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                  Showing <strong className="text-[#1e293b] tabular-mono">{entries.length}</strong> approval record{entries.length === 1 ? "" : "s"} by team members.
                </p>
              </div>
              <div className="w-full sm:w-64 space-y-1.5">
                <label
                  htmlFor="approval-project-filter"
                  className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
                >
                  Filter by Project
                </label>
                <select
                  id="approval-project-filter"
                  value={projectFilter}
                  onChange={(event) => setProjectFilter(event.target.value)}
                  className="posh-input !min-h-[38px] text-sm"
                >
                  <option value="all">All Projects</option>
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {projectLabel(project)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {error ? (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                {error}
              </div>
            ) : null}

            <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
              <table className="w-full min-w-[780px] border-collapse text-left">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                    <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Project</th>
                    <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Estimate</th>
                    <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Team Member</th>
                    <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Comment</th>
                    <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Approved At</th>
                    <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Head SMS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1e293b]/10">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm font-medium text-[#64748b]">
                        Loading team approval logs...
                      </td>
                    </tr>
                  ) : entries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm font-medium text-[#64748b]">
                        No team approval records found.
                      </td>
                    </tr>
                  ) : (
                    entries.map((entry, idx) => (
                      <tr
                        key={entry.id}
                        className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}
                      >
                        <td className="px-4 py-3 text-sm font-semibold text-[#1e293b] break-words">
                          {entry.project_name || entry.project_id}
                        </td>
                        <td className="px-4 py-3 text-xs font-medium tabular-mono text-[#475569] break-all">
                          {entry.estimate_id || "—"}
                        </td>
                        <td className="px-4 py-3 text-sm font-medium text-[#334155] break-all">
                          {entry.reviewer_email}
                        </td>
                        <td className="px-4 py-3 text-sm font-medium text-[#334155] break-words">
                          {entry.comment || "—"}
                        </td>
                        <td className="px-4 py-3 text-sm font-medium tabular-mono text-[#475569] whitespace-nowrap">
                          {entry.approved_at ? formatDateTime(entry.approved_at) : "—"}
                        </td>
                        <td className="px-4 py-3">
                          {entry.head_sms_sent ? (
                            <StatusPill variant="success">Sent</StatusPill>
                          ) : (
                            <StatusPill variant="warning">
                              {entry.head_sms_reason || "Pending"}
                            </StatusPill>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
