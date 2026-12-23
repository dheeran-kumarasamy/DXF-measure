import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { pageStyles } from "../../layouts/pageStyles";
import TableWrapper from "../../components/TableWrapper";
import { apiUrl } from "../../services/api";
import { useAuth } from "../../auth/AuthContext";

interface Invite {
  id: string;
  email: string;
  role?: "builder" | "architect";
  projectId: string | null;
  projectName?: string;
  projectBlockName?: string | null;
  boqVersionNumber?: number | null;
  status: "open" | "accepted" | "expired" | "canceled" | "pending" | "failed";
  inviteLink?: string;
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

function mergeInvitesForDisplay(items: Invite[]): Invite[] {
  const grouped = new Map<string, Invite>();

  items.forEach((item) => {
    const normalizedStatus = normalizeInviteStatus(item);
    const normalizedInvite: Invite = {
      ...item,
      status: normalizedStatus,
      inviteLink: normalizedStatus === "open" ? item.inviteLink : undefined,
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
  // "" = latest / any version (no pinning); otherwise stringified version_number.
  const [boqVersion, setBoqVersion] = useState<string>(versionFromQuery);
  const [availableVersions, setAvailableVersions] = useState<BoqVersion[]>([]);

  const [projects, setProjects] = useState<Project[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);

  const [statusFilter, setStatusFilter] = useState<"all" | "open" | "accepted" | "expired" | "canceled">("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [emailFilter, setEmailFilter] = useState("");
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [cancellingInviteId, setCancellingInviteId] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState("");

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

  // Load BOQ versions whenever the targeted project changes. The selector below
  // populates from this list so architects can pin an invite to a specific BOQ
  // version (or leave it as "Latest").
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
        // Reset selected version if it no longer exists for this project.
        if (boqVersion && !versions.some((v) => String(v.version) === boqVersion)) {
          setBoqVersion("");
        }
      } catch (err) {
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

  async function sendInvite() {
    if (!email.trim()) return;
    if (!isArchitectHead && inviteRole === "architect") return;
    if (inviteRole === "builder" && !projectId) return;

    const assignedProjectId = inviteRole === "architect" ? assignProject : projectId;
    // Version pinning only makes sense when a specific project is selected.
    const parsedBoqVersion = assignedProjectId && boqVersion ? Number.parseInt(boqVersion, 10) : null;

    const optimisticProject = assignedProjectId
      ? projects.find((p) => p.id === assignedProjectId)
      : inviteRole === "builder"
      ? projects.find((p) => p.id === projectId)
      : undefined;

    const optimisticInvite: Invite = {
      id: `tmp-${Date.now()}`,
      role: inviteRole,
      email,
      projectId: assignedProjectId || null,
      projectName: optimisticProject?.name || (inviteRole === "architect" ? "Architect Team" : undefined),
      projectBlockName: optimisticProject?.block_name ?? null,
      boqVersionNumber: parsedBoqVersion,
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    const temporaryInviteId = optimisticInvite.id;
    setInvites((prev) => [...prev, optimisticInvite]);

    try {
      const payload =
        inviteRole === "builder" || !isArchitectHead
          ? { email, role: "builder" as const, projectId, boqVersionNumber: parsedBoqVersion }
          : {
              email,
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
                inviteLink: isAutoAccepted ? undefined : body.inviteLink,
                emailSent: Boolean(body.emailSent),
              }
            : inv
        )
      );
      if (isAutoAccepted) {
        if (!body.emailSent) {
          alert(
            "Builder already has an account, so the project is now visible on their dashboard. Email notification could not be sent from server."
          );
        }
      } else if (!body.emailSent) {
        alert("Invite created, but email could not be sent from server. Share the invite link manually.");
      }
      setEmail("");
      setInviteError("");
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
                inviteLink: undefined,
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

  const filteredInvites = invites.filter((inv) => {
    if (statusFilter !== "all" && inv.status !== statusFilter) return false;
    if (projectFilter !== "all" && inv.projectId !== projectFilter) return false;
    if (emailFilter.trim() && !inv.email.toLowerCase().includes(emailFilter.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="architect-theme architect-page" style={{ ...pageStyles.page, alignItems: "flex-start", paddingTop: 24 }}>
      <div className="architect-surface" style={{ ...pageStyles.card, width: "min(1200px, 100%)" }}>
        <div style={pageStyles.header}>
          <div>
            <h2 style={pageStyles.title}>{isArchitectHead ? "Invite Team & Builders" : "Invite Builders"}</h2>
            <p style={pageStyles.subtitle}>
              {isArchitectHead
                ? "Invite architect team members and builders. Team invites can be scoped to one project."
                : "Invite builders for projects in your architect organization."}
            </p>
          </div>
          <div style={pageStyles.meta}>Projects: {projects.length}</div>
        </div>

        <div style={pageStyles.formRow}>
          {isArchitectHead ? (
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as "builder" | "architect")}
              style={pageStyles.select}
            >
              <option value="builder">Builder Invite</option>
              <option value="architect">Architect Team Invite</option>
            </select>
          ) : (
            <input
              value="Builder Invite"
              readOnly
              style={{ ...pageStyles.input, maxWidth: "180px", backgroundColor: "#f8fafc" }}
            />
          )}

          {inviteRole === "builder" && (
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} style={pageStyles.select}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectLabel(p)}
                </option>
              ))}
            </select>
          )}

          {inviteRole === "architect" && isArchitectHead && (
            <select value={assignProject} onChange={(e) => setAssignProject(e.target.value)} style={pageStyles.select}>
              <option value="">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {projectLabel(p)}
                </option>
              ))}
            </select>
          )}

          {/* BOQ version selector — only meaningful when a specific project is targeted */}
          {targetedProjectId && (
            <select
              value={boqVersion}
              onChange={(e) => setBoqVersion(e.target.value)}
              style={pageStyles.select}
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
          )}

          <input
            placeholder={inviteRole === "builder" ? "Builder email" : "Architect team member email"}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={pageStyles.input}
          />

          {(() => {
            const targetVersionObj = boqVersion
              ? availableVersions.find((v) => String(v.version) === boqVersion)
              : availableVersions[0];
            const hasValidatedTarget =
              inviteRole !== "builder" ||
              (availableVersions.length > 0 &&
                targetVersionObj?.validationStatus !== "pending_validation");
            return (
              <button
                onClick={sendInvite}
                disabled={!hasValidatedTarget}
                title={
                  hasValidatedTarget
                    ? "Send invitation"
                    : "Validate the BOQ first before sending to a builder"
                }
                style={{
                  ...pageStyles.primaryBtn,
                  ...(hasValidatedTarget ? {} : { opacity: 0.55, cursor: "not-allowed" }),
                }}
              >
                {inviteRole === "builder" ? "Send BOQ to Builder" : "Send Invite"}
              </button>
            );
          })()}
        </div>

        {inviteRole === "builder" &&
          projectId &&
          (availableVersions.length === 0 ||
            (boqVersion
              ? availableVersions.find((v) => String(v.version) === boqVersion)?.validationStatus === "pending_validation"
              : availableVersions[0]?.validationStatus === "pending_validation")) && (
            <div
              style={{
                marginBottom: "1rem",
                padding: "0.75rem 1rem",
                borderRadius: 8,
                border: "1px solid #fcd34d",
                background: "#fffbeb",
                color: "#92400e",
                fontSize: 13,
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span>
                {availableVersions.length === 0
                  ? "This project does not have a BOQ yet. Run DXF Takeoff and validate a BOQ before inviting builders."
                  : "The selected BOQ version has not been validated by the Architect yet. Validate it before sending to builders."}
              </span>
              <button
                type="button"
                style={{ ...pageStyles.secondaryBtn, height: 32, padding: "0 12px", fontSize: 12 }}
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
          )}

        {inviteError && <div style={{ ...pageStyles.error, marginBottom: "0.75rem" }}>{inviteError}</div>}

        <p style={{ ...pageStyles.subtext, marginTop: "-0.5rem" }}>
          Sent invite access cannot be edited. To change architect or builder access, cancel an open invite and send a new one.
        </p>

        <div style={{ ...pageStyles.formRow, marginTop: "1rem" }}>
          <select
            value={statusFilter}
            onChange={(e) => {
              const next = e.target.value;
              if (
                next === "all" ||
                next === "open" ||
                next === "accepted" ||
                next === "expired" ||
                next === "canceled"
              ) {
                setStatusFilter(next);
              }
            }}
            style={pageStyles.select}
          >
            <option value="all">All Statuses</option>
            <option value="open">Open</option>
            <option value="accepted">Accepted</option>
            <option value="expired">Expired</option>
            <option value="canceled">Canceled</option>
          </select>

          <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} style={pageStyles.select}>
            <option value="all">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {projectLabel(p)}
              </option>
            ))}
          </select>

          <input
            placeholder="Filter by email"
            value={emailFilter}
            onChange={(e) => setEmailFilter(e.target.value)}
            style={pageStyles.input}
          />
        </div>

        <TableWrapper>
          <table style={pageStyles.table}>
          <thead>
            <tr>
              <th style={pageStyles.th}>Email</th>
              <th style={pageStyles.th}>Role</th>
              <th style={pageStyles.th}>Project</th>
              <th style={pageStyles.th}>BOQ Version</th>
              <th style={pageStyles.th}>Status</th>
              <th style={pageStyles.th}>Invite Link</th>
              <th style={pageStyles.th}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loadingInvites ? (
              <tr>
                <td colSpan={7} style={pageStyles.empty}>
                  Loading invites...
                </td>
              </tr>
            ) : filteredInvites.length === 0 ? (
              <tr>
                <td colSpan={7} style={pageStyles.empty}>
                  No invites found
                </td>
              </tr>
            ) : (
              filteredInvites.map((inv, idx) => (
                <tr key={inv.id || idx} style={idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}>
                  <td style={pageStyles.td}>{inv.email}</td>
                  <td style={pageStyles.td}>{inv.role || "builder"}</td>
                  <td style={pageStyles.td}>
                    {(() => {
                      const localMatch = projects.find((p) => p.id === inv.projectId);
                      if (localMatch) return projectLabel(localMatch);
                      if (inv.projectName) {
                        return projectLabel({ name: inv.projectName, block_name: inv.projectBlockName ?? null });
                      }
                      return "-";
                    })()}
                  </td>
                  <td style={pageStyles.td}>
                    {inv.boqVersionNumber ? `v${inv.boqVersionNumber}` : "Latest"}
                  </td>
                  <td style={pageStyles.td}>
                    <span
                      style={
                        inv.status === "accepted" || inv.status === "open"
                          ? pageStyles.success
                          : inv.status === "canceled"
                          ? pageStyles.subtext
                          : inv.status === "failed"
                          ? pageStyles.error
                          : pageStyles.subtext
                      }
                    >
                      {inv.status}
                    </span>
                  </td>
                  <td style={pageStyles.td}>
                    {inv.status === "open" && inv.inviteLink ? (
                      <a href={inv.inviteLink} target="_blank" rel="noreferrer" style={pageStyles.link}>
                        Open
                      </a>
                    ) : inv.error ? (
                      <span style={pageStyles.error}>{inv.error}</span>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td style={pageStyles.td}>
                    {inv.status === "open" ? (
                      <button
                        type="button"
                        onClick={() => cancelOpenInvite(inv.id)}
                        disabled={cancellingInviteId === inv.id}
                        style={{
                          ...pageStyles.secondaryBtn,
                          height: "34px",
                          padding: "0 12px",
                          fontSize: "13px",
                        }}
                      >
                        {cancellingInviteId === inv.id ? "Canceling..." : "Cancel Invite"}
                      </button>
                    ) : (
                      "-"
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </TableWrapper>
      </div>
    </div>
  );
}
