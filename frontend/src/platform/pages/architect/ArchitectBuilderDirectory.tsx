import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Award,
  Building2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Images,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  Star,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { apiUrl } from "../../services/api";
import { formatINR } from "../../services/currency";
import { formatDate } from "../../services/dateTime";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill } from "../../components/ui/StatusPill";
import {
  BuilderRatingModal,
  type BuilderRatingRecord,
} from "../../components/BuilderRatingModal";

interface RatingSummary {
  averageRating: number | null;
  ratingCount: number;
  avgQuality: number | null;
  avgTimeliness: number | null;
  avgBudget: number | null;
  avgCommunication: number | null;
  breakdown: Record<string, number>;
}

interface AwardedProjectItem {
  awardId: string;
  projectId: string;
  projectName: string | null;
  blockName: string | null;
  estimateId: string;
  revisionId: string;
  revisionNumber: number | null;
  grandTotal: number | null;
  awardedAt: string | null;
  rating: BuilderRatingRecord | null;
}

interface BuilderProfile {
  id: string;
  userId: string;
  organizationId?: string | null;
  organizationName?: string | null;
  email?: string | null;
  companyName: string | null;
  contactPhone: string | null;
  serviceLocations: string | null;
  specialties: string | null;
  pastProjects: string | null;
  portfolioLinks: string | null;
  portfolioPhotos: string[];
  teamSize: number | null;
  minProjectBudget: number | null;
  isVisibleToArchitects?: boolean;
  hasProfile?: boolean;
  profileComplete?: boolean;
  relationshipTags?: string[];
  invitedProjectsCount?: number;
  submittedEstimatesCount?: number;
  orgAwardedProjectsCount?: number;
  platformAwardedProjectsCount?: number;
  ratingSummary?: RatingSummary;
  reviews?: BuilderRatingRecord[];
  awardedProjects?: AwardedProjectItem[];
  updatedAt?: string | null;
}

type DirectoryFilter = "all" | "awarded" | "portfolio" | "rated";
type DirectorySort = "rating" | "awarded" | "updated" | "name";

function safeExternalUrl(raw: string): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function projectLabel(name?: string | null, blockName?: string | null): string {
  const cleanName = String(name || "").trim() || "Project";
  const cleanBlock = String(blockName || "").trim();
  return cleanBlock ? `${cleanName} - ${cleanBlock}` : cleanName;
}

function splitCsv(value: string | null | undefined): string[] {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function StarRow({ score, size = 14 }: { score: number; size?: number }) {
  const rounded = Math.round(score);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${score.toFixed(1)} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={size}
          className={n <= rounded ? "fill-[#f97316] text-[#f97316]" : "text-slate-300"}
        />
      ))}
    </span>
  );
}

export default function ArchitectBuilderDirectory() {
  const navigate = useNavigate();
  const [builders, setBuilders] = useState<BuilderProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [filterSpecialty, setFilterSpecialty] = useState("");
  const [filterLocation, setFilterLocation] = useState("");
  const [quickFilter, setQuickFilter] = useState<DirectoryFilter>("all");
  const [sortBy, setSortBy] = useState<DirectorySort>("rating");
  const [expandedBuilderId, setExpandedBuilderId] = useState<string | null>(null);
  const [ratingTarget, setRatingTarget] = useState<{
    projectId: string;
    projectLabel: string;
    builderName: string;
    existingRating: BuilderRatingRecord | null;
  } | null>(null);

  useEffect(() => {
    void loadBuilders();
  }, []);

  async function loadBuilders() {
    setLoading(true);
    setError("");
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(apiUrl("/api/builder/directory"), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const data: BuilderProfile[] = await res.json();
      setBuilders(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err.message || "Failed to load builders");
    } finally {
      setLoading(false);
    }
  }

  const kpis = useMemo(() => {
    const awardedBuilders = builders.filter((b) => (b.platformAwardedProjectsCount || 0) > 0).length;
    const totalPhotos = builders.reduce(
      (sum, b) => sum + (Array.isArray(b.portfolioPhotos) ? b.portfolioPhotos.length : 0),
      0
    );
    const ratedTotal = builders.reduce((sum, b) => sum + (b.ratingSummary?.ratingCount || 0), 0);
    const weightedSum = builders.reduce(
      (sum, b) => sum + (b.ratingSummary?.averageRating || 0) * (b.ratingSummary?.ratingCount || 0),
      0
    );
    const avgPlatformRating = ratedTotal > 0 ? `${(weightedSum / ratedTotal).toFixed(1)} ★` : "—";
    return {
      totalBuilders: builders.length,
      awardedBuilders,
      totalPhotos,
      avgPlatformRating,
    };
  }, [builders]);

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const spec = filterSpecialty.trim().toLowerCase();
    const loc = filterLocation.trim().toLowerCase();

    const rows = builders.filter((b) => {
      if (quickFilter === "awarded" && (b.platformAwardedProjectsCount || 0) <= 0) return false;
      if (
        quickFilter === "portfolio" &&
        !b.pastProjects &&
        !b.portfolioLinks &&
        !(Array.isArray(b.portfolioPhotos) && b.portfolioPhotos.length > 0)
      ) {
        return false;
      }
      if (quickFilter === "rated" && (b.ratingSummary?.ratingCount || 0) <= 0) return false;

      if (spec && !String(b.specialties || "").toLowerCase().includes(spec)) return false;
      if (loc && !String(b.serviceLocations || "").toLowerCase().includes(loc)) return false;
      if (q) {
        const haystack = [
          b.companyName,
          b.organizationName,
          b.email,
          b.specialties,
          b.serviceLocations,
          b.pastProjects,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    rows.sort((a, b) => {
      if (sortBy === "awarded") {
        return (
          (b.platformAwardedProjectsCount || 0) - (a.platformAwardedProjectsCount || 0) ||
          (b.ratingSummary?.averageRating || 0) - (a.ratingSummary?.averageRating || 0)
        );
      }
      if (sortBy === "updated") {
        const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
        const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
        return tb - ta;
      }
      if (sortBy === "name") {
        return String(a.companyName || "").localeCompare(String(b.companyName || ""));
      }
      return (
        (b.ratingSummary?.averageRating || 0) - (a.ratingSummary?.averageRating || 0) ||
        (b.platformAwardedProjectsCount || 0) - (a.platformAwardedProjectsCount || 0) ||
        String(a.companyName || "").localeCompare(String(b.companyName || ""))
      );
    });

    return rows;
  }, [builders, searchText, filterSpecialty, filterLocation, quickFilter, sortBy]);

  return (
    <div className="architect-theme space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Architect Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Builder Directory
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Review builder credentials, service capabilities, completed portfolios, and ratings from awarded projects across PlanOHub.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-ghost"
            onClick={loadBuilders}
            disabled={loading}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <button
            type="button"
            className="posh-btn-olive"
            onClick={() => navigate("/architect/invite?role=builder")}
          >
            <UserPlus size={15} />
            Invite Builder
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Builders" value={kpis.totalBuilders} accent="default" icon={<Users size={16} />} />
        <KpiCard label="Awarded Builders" value={kpis.awardedBuilders} accent="success" icon={<Award size={16} />} />
        <KpiCard label="Portfolio Photos" value={kpis.totalPhotos} accent="olive" icon={<Images size={16} />} />
        <KpiCard label="Avg Platform Rating" value={kpis.avgPlatformRating} accent="orange" icon={<Star size={16} />} />
      </div>

      {/* Search, Filters & Sort */}
      <div className="panel p-4 sm:p-5 space-y-3.5">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" />
            <input
              className="posh-input !pl-9"
              type="text"
              placeholder="Search company, email, specialty, location..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>
          <input
            className="posh-input"
            type="text"
            placeholder="Filter by specialty..."
            value={filterSpecialty}
            onChange={(e) => setFilterSpecialty(e.target.value)}
          />
          <input
            className="posh-input"
            type="text"
            placeholder="Filter by location..."
            value={filterLocation}
            onChange={(e) => setFilterLocation(e.target.value)}
          />
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {([
              { id: "all", label: "All Builders" },
              { id: "awarded", label: "Awarded" },
              { id: "portfolio", label: "With Portfolio" },
              { id: "rated", label: "Rated" },
            ] as Array<{ id: DirectoryFilter; label: string }>).map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={quickFilter === tab.id ? "posh-tab-selected !px-3.5 !py-2 text-xs" : "posh-tab-unselected !px-3.5 !py-2 text-xs"}
                onClick={() => setQuickFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="builder-sort" className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b] whitespace-nowrap">
              Sort By
            </label>
            <select
              id="builder-sort"
              className="posh-input !w-auto !min-h-[38px] !py-1.5 text-sm"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as DirectorySort)}
            >
              <option value="rating">Highest Rated</option>
              <option value="awarded">Most Awarded</option>
              <option value="updated">Recently Updated</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="panel p-8 text-center text-sm font-medium text-[#64748b]">
          Loading builder directory...
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm font-semibold text-red-700">
          {error}
        </div>
      ) : filtered.length === 0 ? (
        <div className="panel p-8 text-center space-y-3">
          <div className="text-base font-bold text-[#1e293b]">
            No builders found
          </div>
          <p className="mx-auto max-w-md text-sm font-medium leading-relaxed text-[#64748b]">
            {builders.length === 0
              ? "Invite a builder to a validated BOQ to see their company details, portfolio, and awarded project ratings here."
              : "No builders match your current search or filter criteria."}
          </p>
          {builders.length === 0 ? (
            <button
              type="button"
              className="posh-btn-olive"
              onClick={() => navigate("/architect/invite?role=builder")}
            >
              <UserPlus size={15} />
              Invite Builder
            </button>
          ) : (
            <button
              type="button"
              className="posh-btn-ghost"
              onClick={() => {
                setSearchText("");
                setFilterSpecialty("");
                setFilterLocation("");
                setQuickFilter("all");
              }}
            >
              Clear Filters
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((b) => (
            <BuilderCard
              key={b.id}
              builder={b}
              expanded={expandedBuilderId === b.id}
              onToggle={() =>
                setExpandedBuilderId((prev) => (prev === b.id ? null : b.id))
              }
              onRateProject={(awarded) =>
                setRatingTarget({
                  projectId: awarded.projectId,
                  projectLabel: projectLabel(awarded.projectName, awarded.blockName),
                  builderName: b.companyName || b.organizationName || b.email || "Builder",
                  existingRating: awarded.rating || null,
                })
              }
            />
          ))}
        </div>
      )}

      <BuilderRatingModal
        open={Boolean(ratingTarget)}
        projectId={ratingTarget?.projectId || ""}
        projectLabel={ratingTarget?.projectLabel || ""}
        builderName={ratingTarget?.builderName || ""}
        existingRating={ratingTarget?.existingRating || null}
        onClose={() => setRatingTarget(null)}
        onSaved={() => {
          void loadBuilders();
        }}
      />
    </div>
  );
}

function BuilderCard({
  builder: b,
  expanded,
  onToggle,
  onRateProject,
}: {
  builder: BuilderProfile;
  expanded: boolean;
  onToggle: () => void;
  onRateProject: (awarded: AwardedProjectItem) => void;
}) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [brokenPhotos, setBrokenPhotos] = useState<Record<string, boolean>>({});
  const specialties = splitCsv(b.specialties);
  const locations = splitCsv(b.serviceLocations);
  const portfolioLinks = splitCsv(b.portfolioLinks)
    .map((raw) => ({ raw, href: safeExternalUrl(raw) }))
    .filter((entry): entry is { raw: string; href: string } => Boolean(entry.href));
  const photos = Array.isArray(b.portfolioPhotos) ? b.portfolioPhotos : [];
  const ratingSummary = b.ratingSummary || {
    averageRating: null,
    ratingCount: 0,
    avgQuality: null,
    avgTimeliness: null,
    avgBudget: null,
    avgCommunication: null,
    breakdown: { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 },
  };
  const awardedProjects = Array.isArray(b.awardedProjects) ? b.awardedProjects : [];
  const reviews = Array.isArray(b.reviews) ? b.reviews : [];
  const displayName = b.companyName || b.organizationName || b.email || "Unnamed Builder";

  if (!expanded) {
    return (
      <article
        onClick={onToggle}
        className="panel px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between cursor-pointer transition-colors hover:border-[#A8AE8A]"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-extrabold tracking-[-0.01em] text-[#1e293b] break-words">
              {displayName}
            </h2>
            {(b.relationshipTags || []).map((tag) => (
              <StatusPill
                key={tag}
                variant={tag === "Awarded" ? "success" : tag === "Submitted Bid" ? "accent" : "neutral"}
              >
                {tag}
              </StatusPill>
            ))}
            {!b.profileComplete ? (
              <StatusPill variant="warning">Profile Incomplete</StatusPill>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-[#475569]">
            {b.contactPhone ? (
              <span className="inline-flex items-center gap-1 tabular-mono">
                <Phone size={12} className="shrink-0 text-[#64748b]" />
                {b.contactPhone}
              </span>
            ) : null}
            {b.email ? (
              <span className="inline-flex items-center gap-1 break-all">
                <Mail size={12} className="shrink-0 text-[#64748b]" />
                {b.email}
              </span>
            ) : null}
            {locations.length > 0 ? (
              <span className="inline-flex items-center gap-1 break-words">
                <MapPin size={12} className="shrink-0 text-[#64748b]" />
                {locations.slice(0, 2).join(", ")}
                {locations.length > 2 ? ` +${locations.length - 2}` : ""}
              </span>
            ) : null}
            {specialties.length > 0 ? (
              <span className="text-[#64748b] break-words">
                {specialties.slice(0, 2).join(" · ")}
                {specialties.length > 2 ? ` +${specialties.length - 2}` : ""}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-2.5 py-1.5 flex items-center gap-2 text-xs">
            <Star size={13} className="text-[#f97316] fill-[#f97316]" />
            <span className="font-extrabold tabular-mono text-[#1e293b]">
              {ratingSummary.averageRating != null ? ratingSummary.averageRating.toFixed(1) : "—"}
            </span>
            <span className="text-[#64748b] whitespace-nowrap">
              ({ratingSummary.ratingCount}) · {b.platformAwardedProjectsCount || 0} awarded
            </span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
            className="posh-btn-ghost"
            aria-expanded={false}
          >
            <span>Details</span>
            <ChevronDown size={14} />
          </button>
        </div>
      </article>
    );
  }

  return (
    <article className="panel p-5 sm:p-6 space-y-5">
      {/* Header Row */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between border-b border-[#1e293b]/10 pb-4">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-extrabold tracking-[-0.015em] text-[#1e293b] break-words">
              {displayName}
            </h2>
            {(b.relationshipTags || []).map((tag) => (
              <StatusPill
                key={tag}
                variant={tag === "Awarded" ? "success" : tag === "Submitted Bid" ? "accent" : "neutral"}
              >
                {tag}
              </StatusPill>
            ))}
            {!b.profileComplete ? (
              <StatusPill variant="warning">Profile Incomplete</StatusPill>
            ) : null}
          </div>

          {b.organizationName && b.organizationName !== displayName ? (
            <div className="flex items-center gap-1.5 text-sm font-medium text-[#64748b]">
              <Building2 size={14} className="shrink-0" />
              <span className="break-words">{b.organizationName}</span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm font-medium text-[#475569]">
            {b.contactPhone ? (
              <a
                href={`tel:${b.contactPhone.replace(/\s+/g, "")}`}
                className="inline-flex items-center gap-1.5 hover:text-[#1e293b]"
                style={{ textDecoration: "none" }}
              >
                <Phone size={14} className="shrink-0 text-[#64748b]" />
                <span className="tabular-mono">{b.contactPhone}</span>
              </a>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[#94a3b8]">
                <Phone size={14} className="shrink-0" />
                Phone not provided
              </span>
            )}
            {b.email ? (
              <a
                href={`mailto:${b.email}`}
                className="inline-flex items-center gap-1.5 hover:text-[#1e293b] break-all"
                style={{ textDecoration: "none" }}
              >
                <Mail size={14} className="shrink-0 text-[#64748b]" />
                <span>{b.email}</span>
              </a>
            ) : null}
          </div>
        </div>

        {/* Platform Rating Badge & Collapse */}
        <div className="flex flex-wrap items-center gap-3 shrink-0 self-start">
          <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 py-3 flex items-center gap-3">
            <div className="text-center">
              <div className="text-2xl font-extrabold leading-none tabular-mono text-[#1e293b]">
                {ratingSummary.averageRating != null ? ratingSummary.averageRating.toFixed(1) : "—"}
              </div>
              <div className="mt-1">
                <StarRow score={ratingSummary.averageRating || 0} size={13} />
              </div>
            </div>
            <div className="border-l border-[#1e293b]/10 pl-3 text-xs font-medium leading-snug text-[#475569]">
              <div className="font-bold text-[#1e293b]">
                {ratingSummary.ratingCount > 0
                  ? `${ratingSummary.ratingCount} Rating${ratingSummary.ratingCount === 1 ? "" : "s"}`
                  : "No ratings yet"}
              </div>
              <div className="mt-0.5 text-[#64748b]">
                {b.platformAwardedProjectsCount || 0} Awarded on Platform
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggle}
            className="posh-btn-ghost"
            aria-expanded={true}
          >
            <span>Collapse</span>
            <ChevronUp size={14} />
          </button>
        </div>
      </div>

      {/* Capabilities & Stats */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-7 space-y-3">
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
              Specialties
            </div>
            {specialties.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {specialties.map((s) => (
                  <span
                    key={s}
                    className="inline-flex items-center rounded-full border border-[#A8AE8A]/40 bg-[#f8fafc] px-3 py-1 text-xs font-semibold text-[#1e293b]"
                  >
                    {s}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-sm font-medium text-[#94a3b8]">No specialties listed yet.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
              Service Locations
            </div>
            {locations.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {locations.map((loc) => (
                  <span
                    key={loc}
                    className="inline-flex items-center gap-1 rounded-full border border-[#1e293b]/10 bg-white px-3 py-1 text-xs font-semibold text-[#334155]"
                  >
                    <MapPin size={12} className="text-[#788054] shrink-0" />
                    {loc}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-sm font-medium text-[#94a3b8]">No service locations listed yet.</p>
            )}
          </div>
        </div>

        <div className="xl:col-span-5 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-2.5">
          <MetricBox
            icon={<Users size={14} />}
            label="Team Size"
            value={b.teamSize != null ? String(b.teamSize) : "—"}
          />
          <MetricBox
            icon={<Wallet size={14} />}
            label="Min Budget"
            value={
              b.minProjectBudget != null
                ? formatINR(b.minProjectBudget, { minimumFractionDigits: 0, maximumFractionDigits: 0 })
                : "—"
            }
          />
          <MetricBox
            icon={<Building2 size={14} />}
            label="Org Bids / Invites"
            value={`${b.submittedEstimatesCount || 0} / ${b.invitedProjectsCount || 0}`}
          />
          <MetricBox
            icon={<Award size={14} />}
            label="Awarded (Org / All)"
            value={`${b.orgAwardedProjectsCount || 0} / ${b.platformAwardedProjectsCount || 0}`}
          />
        </div>
      </div>

      {/* Portfolio & Experience */}
      <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-[#1e293b]">
            Portfolio &amp; Past Experience
          </h3>
          <span className="text-xs font-semibold text-[#64748b]">
            {photos.length} photo{photos.length === 1 ? "" : "s"} · {portfolioLinks.length} link{portfolioLinks.length === 1 ? "" : "s"}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
            Past Projects
          </div>
          {b.pastProjects ? (
            <p className="whitespace-pre-line text-sm font-medium leading-relaxed text-[#334155]">
              {b.pastProjects}
            </p>
          ) : (
            <p className="text-sm font-medium text-[#94a3b8]">
              No past project description added yet.
            </p>
          )}
        </div>

        {portfolioLinks.length > 0 ? (
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
              Portfolio Links
            </div>
            <div className="flex flex-wrap gap-2">
              {portfolioLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1e293b]/10 bg-white px-3 py-1.5 text-xs font-semibold text-[#1e293b] hover:border-[#A8AE8A] hover:text-[#788054] break-all"
                  style={{ textDecoration: "none" }}
                >
                  <ExternalLink size={12} className="shrink-0" />
                  <span>{link.raw}</span>
                </a>
              ))}
            </div>
          </div>
        ) : null}

        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
            Portfolio Photos
          </div>
          {photos.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
              {photos.map((photoPath, idx) =>
                brokenPhotos[photoPath] ? (
                  <div
                    key={photoPath}
                    className="flex h-28 items-center justify-center rounded-xl border border-dashed border-[#1e293b]/15 bg-white px-2 text-center text-xs font-medium text-[#94a3b8]"
                  >
                    Image unavailable
                  </div>
                ) : (
                  <button
                    key={photoPath}
                    type="button"
                    onClick={() => setLightboxIndex(idx)}
                    className="group overflow-hidden rounded-xl border border-[#1e293b]/10 bg-white p-0 text-left focus:outline-none focus:ring-2 focus:ring-[#A8AE8A]"
                  >
                    <img
                      src={apiUrl(`/uploads/${photoPath}`)}
                      alt={`${displayName} portfolio ${idx + 1}`}
                      onError={() =>
                        setBrokenPhotos((prev) => ({ ...prev, [photoPath]: true }))
                      }
                      className="h-28 w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  </button>
                )
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-[#1e293b]/15 bg-white px-4 py-4 text-sm font-medium text-[#94a3b8]">
              No portfolio photos uploaded yet.
            </div>
          )}
        </div>
      </div>

      {/* Awarded Projects & Platform Ratings */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Org Awarded Projects (ratable) */}
        <div className="lg:col-span-6 rounded-2xl border border-[#1e293b]/10 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-[#1e293b]">
              Awarded Projects (Your Firm)
            </h3>
            <StatusPill variant={awardedProjects.length > 0 ? "success" : "neutral"}>
              {awardedProjects.length}
            </StatusPill>
          </div>

          {awardedProjects.length === 0 ? (
            <p className="text-sm font-medium text-[#94a3b8]">
              No projects from your organization have been awarded to this builder yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {awardedProjects.map((aw) => (
                <div
                  key={aw.awardId}
                  className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-sm font-bold text-[#1e293b] break-words">
                      {projectLabel(aw.projectName, aw.blockName)}
                    </div>
                    <div className="text-xs font-medium text-[#64748b] tabular-mono">
                      {aw.awardedAt ? `Awarded ${formatDate(aw.awardedAt)}` : "Awarded"}
                      {aw.grandTotal != null
                        ? ` · ${formatINR(aw.grandTotal, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
                        : ""}
                      {aw.revisionNumber != null ? ` · Rev ${aw.revisionNumber}` : ""}
                    </div>
                    {aw.rating?.rating != null ? (
                      <div className="inline-flex items-center gap-1.5 pt-0.5">
                        <StarRow score={aw.rating.rating} size={12} />
                        <span className="text-xs font-bold text-[#1e293b] tabular-mono">
                          {aw.rating.rating}/5
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={
                      aw.rating
                        ? "posh-btn-ghost !min-h-[36px] !px-3.5 text-xs shrink-0"
                        : "posh-btn-olive !min-h-[36px] !px-3.5 text-xs shrink-0"
                    }
                    onClick={() => onRateProject(aw)}
                  >
                    <Star size={13} />
                    {aw.rating ? "Edit Rating" : "Rate Builder"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Platform Ratings Breakdown & Reviews */}
        <div className="lg:col-span-6 rounded-2xl border border-[#1e293b]/10 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold uppercase tracking-[0.12em] text-[#1e293b]">
              Platform Ratings &amp; Reviews
            </h3>
            <span className="text-xs font-semibold text-[#64748b]">
              Based on awarded projects
            </span>
          </div>

          {ratingSummary.ratingCount === 0 ? (
            <p className="text-sm font-medium text-[#94a3b8]">
              No awarded-project ratings submitted on the platform yet.
            </p>
          ) : (
            <div className="space-y-3">
              {/* Category Averages */}
              <div className="grid grid-cols-2 gap-2">
                {([
                  ["Quality", ratingSummary.avgQuality],
                  ["Timeliness", ratingSummary.avgTimeliness],
                  ["Budget", ratingSummary.avgBudget],
                  ["Communication", ratingSummary.avgCommunication],
                ] as Array<[string, number | null]>).map(([label, val]) => (
                  <div
                    key={label}
                    className="rounded-lg border border-[#1e293b]/10 bg-[#f8fafc] px-3 py-2 flex items-center justify-between text-xs"
                  >
                    <span className="font-semibold text-[#475569]">{label}</span>
                    <span className="font-bold tabular-mono text-[#1e293b]">
                      {val != null ? `${val.toFixed(1)} / 5` : "—"}
                    </span>
                  </div>
                ))}
              </div>

              {/* Recent Reviews */}
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-3 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5">
                        <StarRow score={rev.rating || 0} size={12} />
                        <span className="text-xs font-bold tabular-mono text-[#1e293b]">
                          {rev.rating}/5
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold text-[#64748b]">
                        {rev.isOwnOrg
                          ? projectLabel(rev.projectName, rev.projectBlockName)
                          : "Platform Awarded Project"}
                        {rev.updatedAt ? ` · ${formatDate(rev.updatedAt)}` : ""}
                      </span>
                    </div>
                    {rev.reviewComment ? (
                      <p className="text-xs font-medium leading-relaxed text-[#334155]">
                        {rev.reviewComment}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {lightboxIndex !== null && photos.length > 0 ? (
        <Lightbox
          photos={photos.map((p) => apiUrl(`/uploads/${p}`))}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
          companyName={displayName}
        />
      ) : null}
    </article>
  );
}

function MetricBox({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">
        <span className="text-[#788054]">{icon}</span>
        <span>{label}</span>
      </div>
      <div className="mt-1 text-base font-extrabold tabular-mono text-[#1e293b] break-words">
        {value}
      </div>
    </div>
  );
}

interface LightboxProps {
  photos: string[];
  index: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
  companyName: string;
}

function Lightbox({ photos, index, onClose, onNavigate, companyName }: LightboxProps) {
  const hasPrev = index > 0;
  const hasNext = index < photos.length - 1;

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && hasPrev) onNavigate(index - 1);
      if (e.key === "ArrowRight" && hasNext) onNavigate(index + 1);
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [index, hasPrev, hasNext, onClose, onNavigate]);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4"
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onNavigate(index - 1);
        }}
        disabled={!hasPrev}
        aria-label="Previous photo"
        className="fixed left-4 top-1/2 -translate-y-1/2 rounded-xl bg-white/15 px-4 py-1 text-4xl leading-none text-white disabled:opacity-30"
      >
        &#8249;
      </button>

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[85vh] max-w-[90vw] flex-col items-center gap-3"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute -top-9 right-0 text-3xl leading-none text-white"
        >
          &times;
        </button>
        <img
          src={photos[index]}
          alt={`${companyName} portfolio ${index + 1}`}
          className="max-h-[75vh] max-w-[80vw] rounded-xl object-contain shadow-2xl"
        />
        <span className="text-sm font-medium text-slate-200 tabular-mono">
          {index + 1} / {photos.length}
        </span>
      </div>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onNavigate(index + 1);
        }}
        disabled={!hasNext}
        aria-label="Next photo"
        className="fixed right-4 top-1/2 -translate-y-1/2 rounded-xl bg-white/15 px-4 py-1 text-4xl leading-none text-white disabled:opacity-30"
      >
        &#8250;
      </button>
    </div>
  );
}
