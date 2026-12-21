import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Calculator, ExternalLink, Menu, ShoppingCart, TrendingUp, X } from "lucide-react";
import BrandLogo from "../../../components/BrandLogo.jsx";
import { useAuth } from "../../auth/AuthContext";
import { getRoleHomePath } from "../../rolePaths.js";
import FingerInAirEstimator from "../FingerInAirEstimator";
import { BUILDOHUB_URL, BuildOHubOrderLink } from "./BuildOHubOrderLink";

interface PublicLayoutProps {
  children: React.ReactNode;
  onOpenQuickEstimate?: () => void;
  showFooter?: boolean;
  tickerText?: string;
}

export function PublicLayout({
  children,
  onOpenQuickEstimate,
  showFooter = true,
  tickerText = "Live DXF Takeoff → Validated BOQ → TN Rates",
}: PublicLayoutProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [internalQuickEstimateOpen, setInternalQuickEstimateOpen] = useState(false);
  const openQuickEstimate = onOpenQuickEstimate || (() => setInternalQuickEstimateOpen(true));

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const dashboardPath = user ? getRoleHomePath(user.role) : "/login";

  return (
    <div className="portal-public min-h-screen flex flex-col text-[#1e293b]">
      <header className="posh-nav fixed top-0 inset-x-0 z-50">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLogo to="/" sizeClass="text-xl sm:text-2xl" />
            <Link
              to="/market-prices"
              className="hidden xl:inline-flex items-center gap-1.5 rounded-full border border-[#1e293b]/10 bg-white/90 px-3 py-1 text-[11px] font-semibold text-[#1e293b] shadow-sm transition-colors hover:border-[#f97316]/40 hover:text-[#f97316]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#16a34a]" />
              <span className="truncate max-w-[230px]">{tickerText}</span>
            </Link>
          </div>

          <nav className="hidden md:flex items-center gap-2.5" aria-label="Public navigation">
            <BuildOHubOrderLink compactOnMobile={false} />
            <button
              type="button"
              onClick={openQuickEstimate}
              className="posh-btn-ghost !min-h-[38px] !px-3.5 !py-1.5 text-xs"
            >
              <Calculator size={14} className="text-[#f97316]" />
              Quick Estimate
            </button>
            <Link
              to="/market-prices"
              className="posh-btn-ghost !min-h-[38px] !px-3.5 !py-1.5 text-xs"
            >
              <TrendingUp size={14} className="text-[#788054]" />
              Material Prices
            </Link>
            <button
              type="button"
              onClick={() => navigate(dashboardPath)}
              className="posh-btn-olive !min-h-[38px] !px-4 !py-1.5 text-xs"
            >
              {user ? "Open Dashboard" : "Sign In"}
            </button>
          </nav>

          <div className="flex md:hidden items-center gap-2">
            <BuildOHubOrderLink compactOnMobile />
            <button
              type="button"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] shadow-sm"
              aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileOpen}
              aria-controls="public-mobile-sheet"
              onClick={() => setMobileOpen((prev) => !prev)}
            >
              {mobileOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div
            id="public-mobile-sheet"
            className="md:hidden border-t border-[#1e293b]/10 bg-white/95 px-4 py-4 shadow-lg backdrop-blur-md"
          >
            <div className="mx-auto flex max-w-7xl flex-col gap-2">
              <a
                href={BUILDOHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[44px] items-center justify-between gap-2.5 rounded-xl bg-[#1e293b] px-3 text-sm font-semibold text-white hover:bg-[#A8AE8A]"
                style={{ textDecoration: "none" }}
              >
                <span className="inline-flex items-center gap-2.5">
                  <ShoppingCart size={16} className="text-[#f97316]" />
                  Order Products via BuildOHub.in
                </span>
                <ExternalLink size={14} className="opacity-75" />
              </a>
              <Link
                to="/market-prices"
                className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-sm font-semibold text-[#1e293b] hover:bg-[#f1f5f9]"
              >
                <TrendingUp size={16} className="text-[#788054]" />
                TN Material Prices
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  openQuickEstimate();
                }}
                className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-left text-sm font-semibold text-[#1e293b] hover:bg-[#f1f5f9]"
              >
                <Calculator size={16} className="text-[#f97316]" />
                Quick Cost Estimate
              </button>
              <button
                type="button"
                onClick={() => navigate(dashboardPath)}
                className="posh-btn-olive mt-1 w-full"
              >
                {user ? "Open Dashboard" : "Sign In / Register"}
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 pt-16">{children}</main>

      {!onOpenQuickEstimate && internalQuickEstimateOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4"
          onClick={() => setInternalQuickEstimateOpen(false)}
        >
          <div
            className="panel max-h-[90vh] w-full max-w-4xl overflow-auto p-5 sm:p-6 shadow-elevated"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#64748b]">
                  Instant Plinth Cost Tool
                </div>
                <h3 className="text-lg font-bold text-[#1e293b]">Quick Estimate</h3>
              </div>
              <button
                type="button"
                aria-label="Close quick estimate"
                onClick={() => setInternalQuickEstimateOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
              >
                <X size={18} />
              </button>
            </div>
            <FingerInAirEstimator />
          </div>
        </div>
      ) : null}

      {showFooter && (
        <footer className="bg-[#f8fafc] py-10">
          <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6">
            <div className="flex items-center gap-3">
              <BrandLogo to="/" sizeClass="text-lg" />
              <span className="text-xs font-medium text-[#64748b]">
                DXF Geometry · Validated BOQs · Tamil Nadu Market Rates
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-[#64748b]">
              <a
                href={BUILDOHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#1e293b]"
              >
                Order on BuildOHub.in
              </a>
              <Link to="/market-prices" className="hover:text-[#1e293b]">
                Material Prices
              </Link>
              <Link to="/login" className="hover:text-[#1e293b]">
                Sign In
              </Link>
              <span>© {new Date().getFullYear()} PlanOHub.in · Tamil Nadu</span>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
