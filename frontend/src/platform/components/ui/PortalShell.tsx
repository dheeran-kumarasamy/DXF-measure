import React, { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Calculator,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  Sun,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import BrandLogo from "../../../components/BrandLogo.jsx";
import { useAuth } from "../../auth/AuthContext";
import { useWorkspacePreferences } from "../../context/WorkspacePreferencesContext.jsx";
import { apiUrl } from "../../services/api";
import { safeReadJson } from "../../services/platformApi.js";
import { HeaderSearchForm } from "./HeaderSearchForm";
import { BuildOHubOrderLink } from "./BuildOHubOrderLink";

export interface PortalNavItem {
  label: string;
  path: string;
  icon?: React.ReactNode;
  matchPrefixes?: string[];
}

export interface PortalNavGroup {
  id: string;
  label?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  items: PortalNavItem[];
}

export type PortalVariant = "architect" | "builder" | "dealer" | "client" | "admin" | "estimation";

interface PortalShellProps {
  portal: PortalVariant;
  title?: string;
  subtitle?: string;
  searchPlaceholder?: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  onSearchSubmit?: (query: string) => void;
  headerActions?: React.ReactNode;
  navGroups?: PortalNavGroup[];
  children: React.ReactNode;
}

const DEFAULT_NAV_GROUPS: Record<PortalVariant, PortalNavGroup[]> = {
  architect: [
    {
      id: "arch-workflow",
      label: "Architect Workflow",
      collapsible: true,
      items: [
        { label: "Projects", path: "/architect", icon: <FolderKanban size={16} />, matchPrefixes: ["/architect/projects", "/architect/project/", "/architect/create", "/architect/takeoff"] },
        { label: "Invitations", path: "/architect/invite", icon: <UserPlus size={16} /> },
        { label: "Received Estimates", path: "/architect/received", icon: <FileSpreadsheet size={16} />, matchPrefixes: ["/architect/comparison"] },
      ],
    },
    {
      id: "arch-tools",
      label: "Rates & Governance",
      collapsible: true,
      items: [
        { label: "TN Material Prices", path: "/architect/prices", icon: <TrendingUp size={16} /> },
        { label: "Builder Directory", path: "/architect/builders", icon: <Users size={16} /> },
        { label: "Team Approval", path: "/architect/audit", icon: <ClipboardCheck size={16} /> },
        { label: "PWD SOR Estimation", path: "/architect/estimation", icon: <Calculator size={16} /> },
        { label: "BBS Schedule (DXF)", path: "/architect/bbs", icon: <FileSpreadsheet size={16} />, matchPrefixes: ["/architect/bbs/"] },
      ],
    },
  ],
  builder: [
    {
      id: "builder-core",
      label: "Builder Operations",
      collapsible: true,
      items: [
        { label: "Dashboard", path: "/builder", icon: <LayoutDashboard size={16} /> },
        { label: "Apply Base Rates", path: "/builder/apply-pricing", icon: <ClipboardCheck size={16} /> },
        { label: "Margin Engine", path: "/builder/margins", icon: <TrendingUp size={16} /> },
        { label: "Submit Estimate", path: "/builder/submit", icon: <FileSpreadsheet size={16} /> },
        { label: "BBS Schedule (DXF)", path: "/builder/bbs", icon: <FileSpreadsheet size={16} />, matchPrefixes: ["/builder/bbs/"] },
      ],
    },
    {
      id: "builder-tools",
      label: "Reference & Tools",
      collapsible: true,
      items: [
        { label: "TN Material Prices", path: "/builder/prices", icon: <TrendingUp size={16} /> },
        { label: "PWD SOR Estimation", path: "/builder/estimation", icon: <Calculator size={16} /> },
      ],
    },
  ],
  dealer: [
    {
      id: "dealer-core",
      label: "Supplier Hub",
      items: [
        { label: "Market Prices & Quotes", path: "/prices", icon: <TrendingUp size={16} /> },
        { label: "Supplier Profile", path: "/dealer/profile", icon: <UserCheck size={16} /> },
        { label: "Public Price Board", path: "/market-prices", icon: <Package size={16} /> },
      ],
    },
  ],
  client: [
    {
      id: "client-core",
      label: "Client Workspace",
      items: [
        { label: "Project Updates", path: "/client", icon: <LayoutDashboard size={16} /> },
        { label: "TN Material Prices", path: "/market-prices", icon: <TrendingUp size={16} /> },
      ],
    },
  ],
  estimation: [
    {
      id: "est-core",
      label: "Estimation Studio",
      items: [
        { label: "SOR Projects", path: "/estimation", icon: <Calculator size={16} /> },
        { label: "Templates", path: "/estimation/templates", icon: <FileSpreadsheet size={16} /> },
        { label: "TN Material Prices", path: "/market-prices", icon: <TrendingUp size={16} /> },
      ],
    },
  ],
  admin: [
    {
      id: "admin-core",
      label: "Platform Overview",
      items: [{ label: "Overview", path: "/admin", icon: <ShieldCheck size={16} /> }],
    },
  ],
};

const PORTAL_META: Record<
  PortalVariant,
  { badge: string; surfaceClass: string; drawerSide: "top" | "left"; navStyle: "rail" | "slate" | "supplier" }
> = {
  architect: {
    badge: "Architect",
    surfaceClass: "portal-ops",
    drawerSide: "top",
    navStyle: "rail",
  },
  builder: {
    badge: "Builder",
    surfaceClass: "portal-ops",
    drawerSide: "left",
    navStyle: "rail",
  },
  dealer: {
    badge: "Supplier",
    surfaceClass: "portal-ops",
    drawerSide: "left",
    navStyle: "supplier",
  },
  client: {
    badge: "Client",
    surfaceClass: "portal-public",
    drawerSide: "top",
    navStyle: "rail",
  },
  estimation: {
    badge: "SOR Studio",
    surfaceClass: "portal-ops",
    drawerSide: "top",
    navStyle: "rail",
  },
  admin: {
    badge: "Admin",
    surfaceClass: "portal-admin-grid",
    drawerSide: "left",
    navStyle: "slate",
  },
};

export function PortalShell({
  portal,
  title,
  subtitle,
  searchPlaceholder,
  searchValue,
  onSearchChange,
  onSearchSubmit,
  headerActions,
  navGroups,
  children,
}: PortalShellProps) {
  const { user, dxfAuth, logout } = useAuth();
  const { unitSystem, setUnitSystem, theme, toggleTheme } = useWorkspacePreferences();
  const location = useLocation();
  const navigate = useNavigate();
  const drawerId = useId();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileDisplayName, setProfileDisplayName] = useState("");

  const meta = PORTAL_META[portal];
  const groups = navGroups || DEFAULT_NAV_GROUPS[portal];
  const canCollapseSidebar = portal === "architect" || portal === "builder" || portal === "admin";
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("planohub:sidebar-collapsed") === "1";
  });

  useEffect(() => {
    if (!canCollapseSidebar) return;
    try {
      localStorage.setItem("planohub:sidebar-collapsed", sidebarCollapsed ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [canCollapseSidebar, sidebarCollapsed]);

  const isSidebarCollapsed = canCollapseSidebar && sidebarCollapsed;
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const isFullWidthMain = isSidebarCollapsed;

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const email = String(user?.email || "").trim().toLowerCase();
    const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    const googleName = String(dxfAuth?.user?.name || "").trim();
    const directName = String(user?.companyName || user?.name || user?.organizationName || googleName || "").trim();
    if (directName && directName.toLowerCase() !== email) {
      setProfileDisplayName(directName);
    } else {
      setProfileDisplayName("");
    }
    if (!email || !token) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(apiUrl("/auth/platform-me"), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data = (await safeReadJson(res)) as {
          companyName?: string | null;
          organizationName?: string | null;
          name?: string | null;
        } | null;
        if (!data || cancelled) return;
        const emailPrefix = email.split("@")[0].replace(/[^a-z0-9]+/g, " ").trim().toLowerCase();
        const orgRaw = String(data.organizationName || "").trim();
        const isSyntheticBuilderOrg =
          Boolean(orgRaw) &&
          Boolean(emailPrefix) &&
          orgRaw.toLowerCase() === `${emailPrefix} builder`;
        const resolved = [
          data.companyName,
          data.name,
          isSyntheticBuilderOrg ? "" : orgRaw,
          googleName,
        ]
          .map((v) => String(v || "").trim())
          .find((v) => v && v.toLowerCase() !== email);
        if (!cancelled) {
          setProfileDisplayName(resolved || "");
        }
      } catch {
        // Keep existing resolved name or fall back to email quietly
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.email, user?.companyName, user?.name, user?.organizationName, dxfAuth?.user?.name]);

  const userDisplayLabel = useMemo(() => {
    const email = String(user?.email || "").trim();
    const name = profileDisplayName.trim();
    if (name && name.toLowerCase() !== email.toLowerCase()) return name;
    return email;
  }, [profileDisplayName, user?.email]);

  const userAvatarInitials = useMemo(() => {
    const src = (userDisplayLabel || "U").trim();
    const parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return src.slice(0, 2).toUpperCase();
  }, [userDisplayLabel]);

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    if (meta.drawerSide === "left") {
      document.body.style.overflow = "hidden";
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen, meta.drawerSide]);

  const profilePath = useMemo(() => {
    const role = String(user?.role || portal).toLowerCase();
    if (role === "builder") return "/builder/profile";
    if (role === "dealer") return "/dealer/profile";
    return "/profile";
  }, [portal, user?.role]);

  function isPathActive(item: PortalNavItem): boolean {
    if (location.pathname === item.path) return true;
    if (item.matchPrefixes?.some((prefix) => location.pathname.startsWith(prefix))) {
      return true;
    }
    return false;
  }

  function handleDefaultSearch(query: string) {
    if (onSearchSubmit) {
      onSearchSubmit(query);
      return;
    }
    if (!query) return;
    const target = portal === "architect" ? "/architect/prices" : "/market-prices";
    navigate(`${target}?q=${encodeURIComponent(query)}`);
  }

  function handleSignOut() {
    logout();
    navigate("/login");
  }

  function renderSidebarContent(inDrawer = false) {
    return (
      <div className="flex h-full flex-col justify-between">
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#1e293b]/10 px-4 py-3.5">
            <div className="flex min-w-0 flex-1 items-center overflow-hidden">
              <BrandLogo to={portal === "admin" ? "/admin" : "/"} sizeClass="text-[26px]" />
            </div>
            {inDrawer ? (
              <button
                type="button"
                aria-label="Close navigation drawer"
                onClick={() => setMobileOpen(false)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#1e293b]/10 bg-white text-[#1e293b]"
              >
                <X size={18} />
              </button>
            ) : canCollapseSidebar ? (
              <button
                type="button"
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                onClick={() => setSidebarCollapsed(true)}
                className="hidden lg:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1e293b]/10 bg-white text-[#475569] transition-colors hover:border-[#A8AE8A] hover:text-[#1e293b] cursor-pointer"
              >
                <PanelLeftClose size={16} />
              </button>
            ) : null}
          </div>

          {user ? (
            <button
              type="button"
              onClick={() => navigate(profilePath)}
              className="mx-3 flex w-[calc(100%-1.5rem)] items-center gap-2.5 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-3 py-2 text-left transition-colors hover:border-[#A8AE8A]"
            >
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#A8AE8A]/20 text-xs font-bold uppercase text-[#1e293b]">
                {userAvatarInitials}
              </span>
              <div className="min-w-0 flex-1">
                <div className="break-words text-xs font-semibold leading-snug text-[#1e293b]">
                  {userDisplayLabel}
                </div>
                <div className="mt-0.5 text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">
                  {user.orgRole ? `${user.role} · ${user.orgRole}` : user.role}
                </div>
              </div>
            </button>
          ) : null}

          <nav className="space-y-3 px-2.5" aria-label={`${meta.badge} navigation`}>
            {groups.map((group) => {
              const isCollapsed = Boolean(collapsedGroups[group.id]);
              return (
                <div key={group.id} className="space-y-1">
                  {group.label ? (
                    group.collapsible ? (
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [group.id]: !prev[group.id],
                          }))
                        }
                        className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b] hover:text-[#1e293b]"
                      >
                        <span>{group.label}</span>
                        {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                      </button>
                    ) : (
                      <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                        {group.label}
                      </div>
                    )
                  ) : null}

                  {!isCollapsed && (
                    <div className="space-y-1">
                      {group.items.map((item) => {
                        const active = isPathActive(item);
                        let itemClasses =
                          "text-[#1e293b]/80 hover:bg-[#1e293b]/[0.04] hover:text-[#1e293b]";

                        if (active) {
                          if (meta.navStyle === "slate") {
                            itemClasses = "bg-slate-900 text-white shadow-sm";
                          } else if (meta.navStyle === "supplier") {
                            itemClasses = "bg-blue-50 text-blue-700 border border-blue-200/70";
                          } else {
                            itemClasses =
                              "bg-[#1e293b]/[0.08] border border-[#1e293b]/10 text-[#1e293b]";
                          }
                        }

                        return (
                          <Link
                            key={item.path}
                            to={item.path}
                            className={`relative flex min-h-[34px] items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors ${itemClasses}`}
                            style={{ textDecoration: "none" }}
                          >
                            {active && meta.navStyle === "rail" ? (
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-[#f97316]"
                              />
                            ) : null}
                            {item.icon ? (
                              <span className="shrink-0 opacity-85">{item.icon}</span>
                            ) : null}
                            <span className="leading-snug">{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {!user || (portal !== "architect" && portal !== "builder") ? (
          <div className="border-t border-[#1e293b]/10 p-3 mt-4">
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-3 text-xs font-semibold text-[#1e293b] transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700"
              >
                <LogOut size={15} />
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate("/login")}
                className="posh-btn-olive w-full text-xs"
              >
                Sign In
              </button>
            )}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className={`${meta.surfaceClass} min-h-screen text-[#1e293b]`}>
      <div
        className={`mx-auto grid grid-cols-1 gap-4 p-4 ${
          isFullWidthMain ? "max-w-[1600px]" : "max-w-7xl lg:grid-cols-[260px_1fr]"
        }`}
      >
        {!isSidebarCollapsed ? (
          <aside className="hidden lg:flex panel sticky top-4 max-h-[calc(100vh-2rem)] flex-col overflow-y-auto">
            {renderSidebarContent(false)}
          </aside>
        ) : null}

        <div className="min-w-0 space-y-4">
          <div className="sticky top-0 z-40 -mt-4 pt-4 bg-[#f8fafc]/95 backdrop-blur-sm pb-0.5">
            <header className="panel px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {isSidebarCollapsed ? (
                <div className="hidden lg:flex shrink-0 items-center gap-2 border-r border-[#1e293b]/10 pr-3">
                  <button
                    type="button"
                    onClick={() => setSidebarCollapsed(false)}
                    aria-label="Expand sidebar"
                    title="Expand sidebar"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#1e293b]/15 bg-white text-[#1e293b] transition-colors hover:border-[#A8AE8A] hover:bg-[#f8fafc] cursor-pointer"
                  >
                    <PanelLeftOpen size={17} />
                  </button>
                  <BrandLogo to={portal === "admin" ? "/admin" : "/"} sizeClass="text-[22px]" />
                  {user ? (
                    <button
                      type="button"
                      onClick={() => navigate(profilePath)}
                      title={userDisplayLabel}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1e293b]/10 bg-[#f8fafc] px-2 py-1 text-xs font-semibold text-[#1e293b] hover:border-[#A8AE8A]"
                    >
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#A8AE8A]/25 text-[10px] font-bold uppercase text-[#1e293b]">
                        {userAvatarInitials}
                      </span>
                      <span className="max-w-[160px] truncate">{userDisplayLabel}</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
              <div className="flex items-center gap-2.5 lg:hidden">
                <button
                  type="button"
                  onClick={() => setMobileOpen((prev) => !prev)}
                  aria-label={mobileOpen ? "Close menu" : "Open menu"}
                  aria-expanded={mobileOpen}
                  aria-controls={drawerId}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b]"
                >
                  {mobileOpen ? <X size={20} /> : <Menu size={20} />}
                </button>
                <BrandLogo to="/" sizeClass="text-lg" />
              </div>

              <div className="order-3 w-full min-w-0 lg:order-1 lg:w-auto lg:flex-1 lg:max-w-md">
                <HeaderSearchForm
                  placeholder={searchPlaceholder}
                  value={searchValue}
                  onChange={onSearchChange}
                  onSubmit={handleDefaultSearch}
                />
              </div>

              <div className="order-2 flex flex-wrap items-center gap-2 lg:order-2">
                <div
                  className="inline-flex items-center rounded-lg border border-[#1e293b]/15 bg-[#f8fafc] p-0.5 text-[11px] font-semibold"
                  role="group"
                  aria-label="Global measurement unit system"
                >
                  <button
                    type="button"
                    onClick={() => setUnitSystem("imperial_ftin")}
                    className={`rounded-md px-2 py-1 transition-colors ${
                      unitSystem === "imperial_ftin"
                        ? "bg-[#1e293b] text-white"
                        : "text-[#64748b] hover:text-[#1e293b]"
                    }`}
                    title="Architectural Feet-Inches (ft-in, cft, sft)"
                  >
                    ft-in
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnitSystem("metric")}
                    className={`rounded-md px-2 py-1 transition-colors ${
                      unitSystem === "metric"
                        ? "bg-[#1e293b] text-white"
                        : "text-[#64748b] hover:text-[#1e293b]"
                    }`}
                    title="Metric (m, mm, cum, sqm)"
                  >
                    m-mm
                  </button>
                </div>
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                  title={theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#1e293b]/15 bg-[#f8fafc] text-[#1e293b] transition-colors hover:border-[#f97316] hover:text-[#f97316]"
                >
                  {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
                </button>
                <BuildOHubOrderLink compactOnMobile />
                {headerActions}
              </div>
            </div>

            {mobileOpen && meta.drawerSide === "top" ? (
              <div
                id={drawerId}
                className="mt-3 border-t border-[#1e293b]/10 pt-3 lg:hidden"
              >
                {renderSidebarContent(true)}
              </div>
            ) : null}
            </header>
          </div>

          {title || subtitle ? (
            <div className="panel p-5 sm:p-6">
              <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                PlanOHub.in · {meta.badge} Portal
              </div>
              {title ? (
                <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.1] text-[#1e293b]">
                  {title}
                </h1>
              ) : null}
              {subtitle ? (
                <p className="mt-2 max-w-3xl text-sm font-medium text-[#64748b]">{subtitle}</p>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-4">{children}</div>
        </div>
      </div>

      {mobileOpen && meta.drawerSide === "left" && typeof document !== "undefined"
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex lg:hidden"
              role="dialog"
              aria-modal="true"
              id={drawerId}
            >
              <div
                className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
                onClick={() => setMobileOpen(false)}
              />
              <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto bg-white shadow-elevated">
                {renderSidebarContent(true)}
              </aside>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
