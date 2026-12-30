import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Calculator,
  CheckCircle2,
  FileCheck2,
  Layers,
  Ruler,
  Search,
  ShieldCheck,
  TrendingUp,
  X,
} from "lucide-react";
import { PublicLayout } from "../components/ui/PublicLayout";
import { StatusPill } from "../components/ui/StatusPill";
import { BUILDOHUB_URL } from "../components/ui/BuildOHubOrderLink";
import FingerInAirEstimator from "../components/FingerInAirEstimator";
import {
  fetchCategories,
  fetchDistrictPrices,
  fetchDistricts,
} from "./PriceTracker/priceTracker.api";
import { resolveDistrictsWithFallback } from "./PriceTracker/tnDistrictCatalog";
import type { District, MaterialCategory, PriceRecord } from "./PriceTracker/types";

const QUICK_ACTIONS = [
  { label: "DXF Wall Takeoff", to: "/architect/takeoff", icon: <Ruler size={15} /> },
  { label: "Validate & Tender BOQ", to: "/login", icon: <FileCheck2 size={15} /> },
  { label: "Builder Quote Engine", to: "/login", icon: <Layers size={15} /> },
  { label: "TN Material Prices", to: "/market-prices", icon: <TrendingUp size={15} /> },
  { label: "PWD SOR Estimation", to: "/estimation", icon: <Calculator size={15} /> },
];

const ARCHITECT_FEATURES = [
  {
    title: "Deterministic DXF Extraction",
    body: "Measures walls, columns, doors, windows, and net masonry volumes straight from CAD geometry.",
  },
  {
    title: "One-Click BOQ Generation",
    body: "Maps wall and opening schedules into imperial or metric SOR BOQ line items per project.",
  },
  {
    title: "Validation Gate Control",
    body: "Lock verified quantities as validated before inviting builders so bids align on one truth.",
  },
  {
    title: "Quote Comparison & Award",
    body: "Review itemized builder submissions side-by-side against PWD SOR benchmarks before awarding.",
  },
];

const BUILDER_FEATURES = [
  {
    title: "Validated Scope Packets",
    body: "Receive architect-approved BOQ versions with clear stage groupings and unambiguous quantities.",
  },
  {
    title: "Reusable Base Pricing",
    body: "Maintain company material and labor rate cards and apply them across project line items.",
  },
  {
    title: "Margin & Tax Modeling",
    body: "Simulate profit margins, overheads, and taxes with tabular monospace precision prior to submission.",
  },
  {
    title: "Live TN District Index",
    body: "Cross-check cement, steel, sand, and aggregate prices across Tamil Nadu supplier hubs.",
  },
];

function formatInr(amount: number | string | null | undefined): string {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(num);
}

export default function Landing() {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState("");
  const [audience, setAudience] = useState<"architect" | "builder">("architect");
  const [quickEstimateOpen, setQuickEstimateOpen] = useState(false);

  const [districts, setDistricts] = useState<District[]>([]);
  const [categories, setCategories] = useState<MaterialCategory[]>([]);
  const [selectedDistrictId, setSelectedDistrictId] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [prices, setPrices] = useState<PriceRecord[]>([]);
  const [pricesLoading, setPricesLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function loadPriceMetadata() {
      try {
        const [dList, cList] = await Promise.all([
          fetchDistricts().catch(() => []),
          fetchCategories().catch(() => []),
        ]);
        if (cancelled) return;
        const { districts: safeDistricts } = resolveDistrictsWithFallback(dList);
        const safeCategories = Array.isArray(cList) ? cList : [];
        setDistricts(safeDistricts);
        setCategories(safeCategories);
        if (safeDistricts.length > 0) {
          const chennai = safeDistricts.find((d) => d.name.toLowerCase() === "chennai") || safeDistricts[0];
          setSelectedDistrictId(chennai.id);
        }
        if (safeCategories.length > 0) setSelectedCategory(safeCategories[0].id);
      } catch {
        // Public landing stays functional when API DB is offline or unseeded
        const { districts: fallbackDistricts } = resolveDistrictsWithFallback([]);
        setDistricts(fallbackDistricts);
        setSelectedDistrictId("Chennai");
      } finally {
        if (!cancelled) setPricesLoading(false);
      }
    }
    void loadPriceMetadata();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedDistrictId || !selectedCategory) return;
    let cancelled = false;
    async function loadDistrictPrices() {
      setPricesLoading(true);
      try {
        const rows = await fetchDistrictPrices(selectedDistrictId, selectedCategory);
        if (!cancelled) setPrices(Array.isArray(rows) ? rows.slice(0, 6) : []);
      } catch {
        if (!cancelled) setPrices([]);
      } finally {
        if (!cancelled) setPricesLoading(false);
      }
    }
    void loadDistrictPrices();
    return () => {
      cancelled = true;
    };
  }, [selectedDistrictId, selectedCategory]);

  function handleHeroSearch(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    navigate(trimmed ? `/market-prices?q=${encodeURIComponent(trimmed)}` : "/market-prices");
  }

  const featureCards = audience === "architect" ? ARCHITECT_FEATURES : BUILDER_FEATURES;

  return (
    <PublicLayout onOpenQuickEstimate={() => setQuickEstimateOpen(true)}>
      {/* 1. Centered Hero Section with Subtle Grid + Radial Readability Halo */}
      <section className="relative overflow-hidden blueprint-grid py-16 sm:py-24">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(closest-side at 50% 45%, rgba(248, 250, 252, 0.96) 55%, rgba(248, 250, 252, 0.45) 100%)",
          }}
        />
        <div className="relative mx-auto flex max-w-4xl flex-col items-center px-4 text-center sm:px-6">
          <span className="text-[10px] font-bold uppercase tracking-[0.35em] text-[#788054]">
            Architects · Builders · Tamil Nadu Rates
          </span>

          <h1 className="mt-4 text-3xl sm:text-5xl font-extrabold tracking-[-0.02em] leading-[1.08] text-[#1e293b]">
            Precision DXF takeoffs &amp;{" "}
            <span className="italic font-bold lowercase text-[#A8AE8A]">
              validated tenders
            </span>
          </h1>

          <p className="mt-4 max-w-xl text-sm sm:text-base font-medium text-[#64748b]">
            Upload architectural CAD drawings for geometry-verified BOQs, validate quantities,
            invite builders to quote, and benchmark against live Tamil Nadu material rates.
          </p>

          <form
            onSubmit={handleHeroSearch}
            className="mt-8 flex w-full max-w-2xl items-center gap-2 rounded-2xl border border-[#1e293b]/10 bg-white p-2 shadow-elevated"
          >
            <Search size={18} className="ml-2 shrink-0 text-[#64748b]" />
            <input
              id="hero-material-search"
              name="q"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search TN material prices, steel, cement, or districts..."
              aria-label="Search Tamil Nadu material prices"
              className="min-h-[48px] min-w-0 flex-1 bg-transparent px-2 text-sm font-medium text-[#1e293b] placeholder:text-[#64748b] focus:outline-none"
            />
            <button type="submit" className="posh-btn-olive shrink-0 px-4 sm:px-6">
              Search
            </button>
          </form>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link to="/login" className="posh-btn-olive px-6">
              Start DXF &amp; BOQ Workflow
              <ArrowRight size={16} />
            </Link>
            <button
              type="button"
              onClick={() => setQuickEstimateOpen(true)}
              className="posh-btn-charcoal px-5"
            >
              <Calculator size={16} />
              Quick Cost Estimate
            </button>
            <Link to="/market-prices" className="posh-btn-ghost">
              Browse Material Prices
            </Link>
          </div>
        </div>
      </section>

      {/* 2. Full-bleed Trust Banner (#f1f5f9 band) */}
      <section className="bg-[#f1f5f9] py-10">
        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-6 px-4 sm:grid-cols-3 sm:px-6">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#16a34a] shadow-soft">
              <CheckCircle2 size={20} />
            </span>
            <div>
              <div className="text-sm font-bold text-[#1e293b]">
                Geometry-Verified Takeoffs
              </div>
              <p className="mt-1 text-xs font-medium text-[#64748b]">
                Authoritative wall runs, opening deductions, and column volumes traced from DXF entities.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#f97316] shadow-soft">
              <TrendingUp size={20} />
            </span>
            <div>
              <div className="text-sm font-bold text-[#1e293b]">
                Live TN Material &amp; PWD SOR Rates
              </div>
              <p className="mt-1 text-xs font-medium text-[#64748b]">
                District-level market prices and PWD Schedule of Rates directly inside your tender review.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#1e293b] shadow-soft">
              <ShieldCheck size={20} />
            </span>
            <div>
              <div className="text-sm font-bold text-[#1e293b]">
                Architect Validation &amp; Audit Gate
              </div>
              <p className="mt-1 text-xs font-medium text-[#64748b]">
                No unvalidated BOQ goes to builders — every version, invite, and estimate stays audited.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Category / Quick-Action Pill Grid */}
      <section className="py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#64748b]">
                Jump Right In
              </div>
              <h2 className="mt-1 text-xl font-bold tracking-[-0.01em] text-[#1e293b]">
                Platform Workflows &amp; Public Tools
              </h2>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-3">
            {QUICK_ACTIONS.map((item) => (
              <Link
                key={item.label}
                to={item.to}
                className="posh-category-tile"
                style={{ textDecoration: "none" }}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            ))}
            <button
              type="button"
              onClick={() => setQuickEstimateOpen(true)}
              className="posh-category-tile"
            >
              <Calculator size={15} />
              <span>Plinth Quick Estimator</span>
            </button>
            <a
              href={BUILDOHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="posh-category-tile"
              style={{ textDecoration: "none" }}
            >
              <span>Order Products · BuildOHub.in →</span>
            </a>
          </div>
        </div>
      </section>

      {/* 4. Live Material Prices Preview Section */}
      <section className="bg-[#f1f5f9] py-14">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.35em] text-[#788054]">
                Tamil Nadu Market Pulse
              </div>
              <h2 className="mt-1.5 text-2xl font-bold tracking-[-0.01em] text-[#1e293b]">
                Live Construction Material Prices
              </h2>
              <p className="mt-1 text-sm font-medium text-[#64748b]">
                Inspect latest supplier, market, and PWD reference pricing by district and material category.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {districts.length > 0 && (
                <select
                  id="landing-district"
                  name="district"
                  aria-label="Select district"
                  value={selectedDistrictId}
                  onChange={(e) => setSelectedDistrictId(e.target.value)}
                  className="posh-input !w-auto min-w-[160px]"
                >
                  {districts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}
              {categories.length > 0 && (
                <select
                  id="landing-category"
                  name="category"
                  aria-label="Select material category"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  className="posh-input !w-auto min-w-[170px]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <Link to="/market-prices" className="posh-btn-olive text-xs">
                Full Material Board
                <ArrowRight size={14} />
              </Link>
            </div>
          </div>

          <div className="mt-6">
            {pricesLoading ? (
              <div className="panel p-6 text-sm font-medium text-[#64748b]">
                Loading Tamil Nadu material prices...
              </div>
            ) : prices.length > 0 ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {prices.map((row) => {
                  const categoryLabel =
                    categories.find((c) => c.id === selectedCategory)?.name || selectedCategory;
                  const trendVariant =
                    row.trend === "up"
                      ? "warning"
                      : row.trend === "down"
                        ? "success"
                        : "neutral";
                  return (
                    <div
                      key={row.materialPriceId || row.materialId}
                      className="panel p-5 flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-[#1e293b]">
                            {row.materialName}
                          </div>
                          <div className="mt-0.5 text-xs font-medium text-[#64748b]">
                            {row.brandName ? `${row.brandName} · ` : `${categoryLabel} · `}per {row.unit}
                          </div>
                        </div>
                        <StatusPill variant={trendVariant}>
                          {row.source || row.trend || "Market"}
                        </StatusPill>
                      </div>

                      <div className="flex items-baseline justify-between border-t border-[#1e293b]/10 pt-3">
                        <span className="text-2xl font-extrabold tracking-tight text-[#1e293b] tabular-mono">
                          {formatInr(row.price)}
                        </span>
                        <span className="text-xs font-medium text-[#64748b] tabular-mono">
                          {Number.isFinite(row.percentChange)
                            ? `${row.percentChange > 0 ? "+" : ""}${row.percentChange}%`
                            : "Latest"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="panel p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold text-[#1e293b]">
                    Explore District-Wise Material Prices &amp; Historical Trends
                  </div>
                  <p className="mt-1 text-xs font-medium text-[#64748b]">
                    Open the TN Material Price Tracker to compare cement, steel, sand, bricks, and supplier quotes across districts.
                  </p>
                </div>
                <Link to="/market-prices" className="posh-btn-charcoal shrink-0 text-xs">
                  Open Price Tracker
                </Link>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 5. "Why PlanOHub" Split + Audience Segmented Toggle */}
      <section className="py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.35em] text-[#788054]">
                Why PlanOHub
              </div>
              <h2 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
                Built for both sides of every project tender
              </h2>
            </div>

            <div className="inline-flex gap-2 rounded-xl bg-[#f1f5f9] p-1.5 w-fit">
              <button
                type="button"
                onClick={() => setAudience("architect")}
                className={audience === "architect" ? "posh-tab-selected" : "posh-tab-unselected"}
              >
                For Architects
              </button>
              <button
                type="button"
                onClick={() => setAudience("builder")}
                className={audience === "builder" ? "posh-tab-selected" : "posh-tab-unselected"}
              >
                For Builders
              </button>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {featureCards.map((card, index) => (
              <div key={card.title} className="panel p-5 flex flex-col gap-3">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#f97316]/12 text-xs font-extrabold text-[#f97316] tabular-mono">
                  0{index + 1}
                </span>
                <h3 className="text-base font-bold text-[#1e293b]">{card.title}</h3>
                <p className="text-sm font-medium text-[#64748b] leading-relaxed">{card.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Editorial Split Section */}
      <section className="bg-[#f1f5f9] py-16">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 md:grid-cols-2 md:gap-20 sm:px-6">
          <div className="rounded-3xl border border-[#1e293b]/10 bg-white p-6 shadow-elevated blueprint-grid">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <StatusPill variant="accent">Live Pipeline</StatusPill>
                <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                  Schema v2026
                </span>
              </div>
              <div className="panel p-4 space-y-2.5">
                {[
                  ["1. Architect Sign-In & Project", "Ready"],
                  ["2. DXF Geometry Takeoff → BOQ", "Verified"],
                  ["3. Architect Validation Gate", "Enforced"],
                  ["4. Builder Quote & Architect Review", "Audited"],
                ].map(([step, badge]) => (
                  <div
                    key={step}
                    className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2 last:border-0 last:pb-0"
                  >
                    <span className="text-xs font-semibold text-[#1e293b]">{step}</span>
                    <StatusPill variant="success">{badge}</StatusPill>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.35em] text-[#788054]">
              Deterministic Measurement to Award
            </div>
            <h2 className="mt-2 text-3xl font-extrabold tracking-[-0.02em] leading-[1.1] text-[#1e293b]">
              Eliminate guesswork between drawings and quotes
            </h2>
            <p className="mt-4 text-sm font-medium text-[#64748b] leading-relaxed">
              Every wall run, column footprint, and opening deduction comes from deterministic CAD
              parsing, converts straight into versioned BOQ tables, and waits for your sign-off
              before builders ever price a single item.
            </p>

            <div className="mt-8 grid grid-cols-3 gap-4 border-t border-[#1e293b]/10 pt-6">
              <div>
                <div className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#1e293b] tabular-mono">
                  100%
                </div>
                <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
                  CAD Geometry Truth
                </div>
              </div>
              <div>
                <div className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#f97316] tabular-mono">
                  1-Click
                </div>
                <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
                  DXF to BOQ
                </div>
              </div>
              <div>
                <div className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#1e293b] tabular-mono">
                  38
                </div>
                <div className="mt-1 text-[10px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
                  TN Districts Tracked
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {quickEstimateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-xs"
          onClick={() => setQuickEstimateOpen(false)}
        >
          <div
            className="panel max-h-[90vh] w-full max-w-4xl overflow-auto p-5 sm:p-6 shadow-elevated"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
                  Instant Plinth Cost Tool
                </div>
                <h3 className="text-lg font-bold text-[#1e293b]">Quick Estimate</h3>
              </div>
              <button
                type="button"
                aria-label="Close quick estimate"
                onClick={() => setQuickEstimateOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
              >
                <X size={18} />
              </button>
            </div>
            <FingerInAirEstimator />
          </div>
        </div>
      )}
    </PublicLayout>
  );
}
