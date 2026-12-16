import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import FingerInAirEstimator from "./FingerInAirEstimator";

type HoverAction = {
  key: string;
  label: string;
  title: string;
  color: string;
  onClick: () => void;
  icon: ReactNode;
};

export function BackButton() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [isHovered, setIsHovered] = useState(false);
  const [quickEstimateOpen, setQuickEstimateOpen] = useState(false);

  const onArchitectScreen = location.pathname.startsWith("/architect");
  const onBuilderScreen = location.pathname.startsWith("/builder");
  const onSharedEstimationScreen = location.pathname.startsWith("/estimation");

  const dashboardPath = onArchitectScreen
    ? "/architect"
    : onBuilderScreen
    ? "/builder"
    : onSharedEstimationScreen && user?.role === "architect"
    ? "/architect"
    : onSharedEstimationScreen && user?.role === "builder"
    ? "/builder"
    : null;

  const showBackToDashboard = !!dashboardPath && location.pathname !== dashboardPath;
  const canOpenQuickEstimate = user?.role === "architect" || user?.role === "builder" || user?.role === "client";
  const showMaterialPrices = location.pathname !== "/prices";
  const canEditDealerProfile = user?.role === "dealer" && location.pathname !== "/dealer/profile";

  useEffect(() => {
    if (!quickEstimateOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setQuickEstimateOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [quickEstimateOpen]);

  const handleGoBack = () => {
    // Try to go back in browser history, fallback to navigate home
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/");
    }
  };

  const actions: HoverAction[] = useMemo(
    () => [
      showBackToDashboard
        ? {
            key: "dashboard",
            label: "Dashboard",
            title: "Back to Dashboard",
            color: "#0f766e",
            onClick: () => dashboardPath && navigate(dashboardPath),
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 11l9-8 9 8" />
                <path d="M5 10v10h5v-6h4v6h5V10" />
              </svg>
            ),
          }
        : null,
      canOpenQuickEstimate
        ? {
            key: "quick-estimate",
            label: "Quick Estimate",
            title: "Quick Estimate",
            color: "#1d4ed8",
            onClick: () => setQuickEstimateOpen(true),
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="4" y="4" width="16" height="16" rx="3" />
                <path d="M8 8h8M8 12h8M8 16h5" />
              </svg>
            ),
          }
        : null,
      showMaterialPrices
        ? {
            key: "material-prices",
            label: "Material Prices",
            title: "Material Prices",
            color: "#7c3aed",
            onClick: () => navigate("/prices"),
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 3h12l3 6-9 12L3 9z" />
                <path d="M10 9h4" />
              </svg>
            ),
          }
        : null,
      canEditDealerProfile
        ? {
            key: "edit-profile",
            label: "Edit Profile",
            title: "Edit Profile",
            color: "#0f766e",
            onClick: () => navigate("/dealer/profile"),
            icon: (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="8" r="4" />
                <path d="M4 21c0-4 3.6-7 8-7 1.2 0 2.3.2 3.3.6" />
                <path d="M15 14l5 5" />
                <path d="M20 14l-5 5" />
              </svg>
            ),
          }
        : null,
    ].filter(Boolean) as HoverAction[],
    [canEditDealerProfile, canOpenQuickEstimate, dashboardPath, navigate, showBackToDashboard, showMaterialPrices]
  );

  if (!user || location.pathname === "/login" || location.pathname === "/accept-invite") {
    return null;
  }

  const actionsPanelVisible = isHovered && actions.length > 0;

  return (
    <div
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{
        position: "fixed",
        right: 16,
        top: 16,
        zIndex: 1100,
        pointerEvents: "auto",
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-end",
        gap: 10,
      }}
    >
      <button
        type="button"
        aria-label="Go back"
        title="Go back"
        onClick={handleGoBack}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: "40px",
          height: "40px",
          borderRadius: "8px",
          border: "1px solid rgba(148, 163, 184, 0.3)",
          background: "rgba(15, 23, 42, 0.8)",
          backdropFilter: "blur(10px)",
          color: "#f1f5f9",
          fontSize: "22px",
          fontWeight: 600,
          cursor: "pointer",
          transition: "all 0.2s ease-in-out",
          boxShadow: "0 2px 8px rgba(2, 6, 23, 0.2)",
          padding: 0,
        }}
        onMouseEnter={(e) => {
          (e.currentTarget as HTMLButtonElement).style.background =
            "rgba(15, 23, 42, 0.95)";
          (e.currentTarget as HTMLButtonElement).style.borderColor =
            "rgba(148, 163, 184, 0.5)";
        }}
        onMouseLeave={(e) => {
          (e.currentTarget as HTMLButtonElement).style.background =
            "rgba(15, 23, 42, 0.8)";
          (e.currentTarget as HTMLButtonElement).style.borderColor =
            "rgba(148, 163, 184, 0.3)";
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 18l-6-6 6-6" />
        </svg>
      </button>

      {actions.length > 0 ? (
        <div
          style={{
            position: "relative",
            display: "grid",
            gap: 8,
            padding: "10px 8px 8px",
            borderRadius: 12,
            background: "rgba(2, 6, 23, 0.78)",
            border: "1px solid rgba(148, 163, 184, 0.52)",
            boxShadow: "0 8px 22px rgba(2, 6, 23, 0.35)",
            transformOrigin: "top right",
            opacity: actionsPanelVisible ? 1 : 0,
            transform: actionsPanelVisible
              ? "translateY(0) scale(1)"
              : "translateY(-6px) scale(0.96)",
            pointerEvents: actionsPanelVisible ? "auto" : "none",
            transition: "opacity 260ms cubic-bezier(0.22, 1, 0.36, 1), transform 300ms cubic-bezier(0.16, 1, 0.3, 1)",
          }}
        >
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              top: -6,
              right: 14,
              width: 12,
              height: 12,
              background: "rgba(2, 6, 23, 0.78)",
              borderTop: "1px solid rgba(148, 163, 184, 0.52)",
              borderLeft: "1px solid rgba(148, 163, 184, 0.52)",
              transform: "rotate(45deg)",
            }}
          />

          {actions.map((action, index) => (
            <button
              key={action.key}
              type="button"
              aria-label={action.label}
              title={action.title}
              onClick={action.onClick}
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                border: `1px solid ${action.color}44`,
                background: action.color,
                color: "#ffffff",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                padding: 0,
                boxShadow: `0 8px 18px ${action.color}33`,
                opacity: actionsPanelVisible ? 1 : 0,
                transform: actionsPanelVisible
                  ? "translateY(0) scale(1)"
                  : "translateY(-4px) scale(0.94)",
                transition: "opacity 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 240ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 220ms ease",
                transitionDelay: actionsPanelVisible ? `${index * 36}ms` : "0ms",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = "translateY(-1px) scale(1.04)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = "translateY(0) scale(1)";
              }}
            >
              {action.icon}
            </button>
          ))}
        </div>
      ) : null}

      {quickEstimateOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(2, 6, 23, 0.6)",
            zIndex: 1300,
            display: "grid",
            placeItems: "center",
            padding: "16px",
          }}
          onClick={() => setQuickEstimateOpen(false)}
        >
          <div
            style={{
              width: "min(980px, 100%)",
              maxHeight: "92vh",
              overflow: "auto",
              background: "#ffffff",
              borderRadius: "14px",
              border: "1px solid #cbd5e1",
              padding: "14px",
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ margin: 0, color: "#0f172a" }}>Quick Estimate</h3>
              <button
                type="button"
                aria-label="Close quick estimate"
                style={{
                  ...({} as any),
                  minWidth: 36,
                  width: 36,
                  height: 36,
                  padding: 0,
                  borderRadius: 999,
                  fontSize: 18,
                  lineHeight: 1,
                }}
                onClick={() => setQuickEstimateOpen(false)}
              >
                ×
              </button>
            </div>
            <FingerInAirEstimator />
          </div>
        </div>
      ) : null}
    </div>
  );
}
