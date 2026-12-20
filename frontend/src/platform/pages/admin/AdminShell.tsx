import React from "react";
import {
  Activity,
  AlertTriangle,
  Building2,
  Calculator,
  ClipboardList,
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  Shield,
  Store,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import { useAuth } from "../../auth/AuthContext";
import { adminFetch } from "./adminApi";
import { PortalShell, type PortalNavGroup } from "../../components/ui/PortalShell";
import { StatusPill as UiStatusPill } from "../../components/ui/StatusPill";

type PermissionsResponse = { adminRole: string; modules: string[] };

const GROUPED_NAV_DEFS: Array<{
  id: string;
  label: string;
  collapsible?: boolean;
  items: Array<{ label: string; path: string; moduleKey: string; icon: React.ReactNode }>;
}> = [
  {
    id: "admin-overview",
    label: "Platform & Access",
    collapsible: true,
    items: [
      { label: "Overview", path: "/admin", moduleKey: "overview", icon: <LayoutDashboard size={16} /> },
      { label: "Users", path: "/admin/users", moduleKey: "users", icon: <Users size={16} /> },
      { label: "Organizations", path: "/admin/organizations", moduleKey: "organizations", icon: <Building2 size={16} /> },
      { label: "Invites", path: "/admin/invites", moduleKey: "invites", icon: <UserPlus size={16} /> },
    ],
  },
  {
    id: "admin-tendering",
    label: "Projects & Tenders",
    collapsible: true,
    items: [
      { label: "Projects", path: "/admin/projects", moduleKey: "projects", icon: <FolderKanban size={16} /> },
      { label: "BOQs", path: "/admin/boqs", moduleKey: "boqs", icon: <FileSpreadsheet size={16} /> },
      { label: "Est. Projects", path: "/admin/estimation-projects", moduleKey: "estimation-projects", icon: <Calculator size={16} /> },
      { label: "Estimates", path: "/admin/estimates", moduleKey: "estimates", icon: <ClipboardList size={16} /> },
    ],
  },
  {
    id: "admin-rates",
    label: "Suppliers & Rates",
    collapsible: true,
    items: [
      { label: "Dealers", path: "/admin/dealers", moduleKey: "dealers", icon: <Store size={16} /> },
      { label: "Deviation Alerts", path: "/admin/deviations", moduleKey: "deviations", icon: <AlertTriangle size={16} /> },
      { label: "Rates & Analysis", path: "/admin/rates-analysis", moduleKey: "rates-analysis", icon: <Calculator size={16} /> },
      { label: "Prices", path: "/admin/prices", moduleKey: "prices", icon: <TrendingUp size={16} /> },
    ],
  },
  {
    id: "admin-governance",
    label: "Governance",
    collapsible: true,
    items: [
      { label: "Audit", path: "/admin/audit", moduleKey: "audit", icon: <Activity size={16} /> },
    ],
  },
];

const ALL_MODULE_KEYS = GROUPED_NAV_DEFS.flatMap((g) => g.items.map((i) => i.moduleKey));

export function AdminShell({
  title,
  subtitle,
  children,
  actions,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const { user } = useAuth();
  const isSuperAdmin = !user?.adminRole || user.adminRole === "super_admin";

  const [allowedModules, setAllowedModules] = React.useState<string[] | null>(null);

  React.useEffect(() => {
    if (isSuperAdmin) {
      setAllowedModules(ALL_MODULE_KEYS);
      return;
    }
    adminFetch<PermissionsResponse>("/api/admin/my-permissions")
      .then((data) => setAllowedModules(data.modules))
      .catch(() => setAllowedModules([]));
  }, [isSuperAdmin]);

  const navGroups: PortalNavGroup[] = React.useMemo(() => {
    if (allowedModules === null) return [];
    const groups: PortalNavGroup[] = GROUPED_NAV_DEFS.map((group) => {
      const items = group.items
        .filter((item) => allowedModules.includes(item.moduleKey))
        .map(({ label, path, icon }) => ({ label, path, icon }));

      if (group.id === "admin-governance" && isSuperAdmin) {
        items.push({ label: "Admin Team", path: "/admin/team", icon: <Shield size={16} /> });
      }

      return {
        id: group.id,
        label: group.label,
        collapsible: group.collapsible,
        items,
      };
    }).filter((g) => g.items.length > 0);

    return groups;
  }, [allowedModules, isSuperAdmin]);

  const roleBadge = user?.adminRole ? (
    <span className="inline-flex items-center rounded-full bg-slate-900 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white">
      {user.adminRole === "super_admin" ? "Super Admin" : "Admin Team"}
    </span>
  ) : null;

  const combinedActions =
    roleBadge || actions ? (
      <div className="flex flex-wrap items-center gap-2">
        {roleBadge}
        {actions}
      </div>
    ) : undefined;

  return (
    <div className="admin-theme">
      <PortalShell
        portal="admin"
        title={title}
        subtitle={subtitle}
        searchPlaceholder="Search TN prices or navigate modules..."
        headerActions={combinedActions}
        navGroups={navGroups}
      >
        <div className="admin-content">{children}</div>
      </PortalShell>
    </div>
  );
}

export function AdminCard({ children }: { children: React.ReactNode }) {
  return <div className="panel p-5 sm:p-6">{children}</div>;
}

export function AdminTable({ children }: { children: React.ReactNode }) {
  return <div className="table-wrapper admin-table text-[#1e293b]">{children}</div>;
}

export function StatusPill({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: "neutral" | "success" | "danger" | "warning";
}) {
  return <UiStatusPill variant={tone}>{label}</UiStatusPill>;
}
