import React from "react";
import { useLocation } from "react-router-dom";

const LOADING_EVENT_NAME = "app-global-loading-change";
const ROUTE_BLOCK_MS = 320;
const VARIANT_ROTATE_MS = 5000;
const OVERLAY_SHOW_DELAY_MS = 1000;

function getRandomVariantIndex(total: number, excludeIndex?: number) {
  if (total <= 1) return 0;
  let next = Math.floor(Math.random() * total);
  if (typeof excludeIndex === "number") {
    while (next === excludeIndex) {
      next = Math.floor(Math.random() * total);
    }
  }
  return next;
}

declare global {
  interface Window {
    __globalFetchPatched?: boolean;
    __globalFetchOriginal?: typeof fetch;
    __globalFetchActiveCount?: number;
  }
}

function getActiveFetchCount() {
  return Number(window.__globalFetchActiveCount || 0);
}

function dispatchLoadingChange() {
  window.dispatchEvent(new CustomEvent(LOADING_EVENT_NAME, { detail: getActiveFetchCount() }));
}

function installGlobalFetchTracker() {
  if (window.__globalFetchPatched) {
    return;
  }

  window.__globalFetchPatched = true;
  window.__globalFetchOriginal = window.fetch.bind(window);
  window.__globalFetchActiveCount = 0;

  window.fetch = async (...args: Parameters<typeof fetch>) => {
    window.__globalFetchActiveCount = getActiveFetchCount() + 1;
    dispatchLoadingChange();

    try {
      return await window.__globalFetchOriginal!(...args);
    } finally {
      window.__globalFetchActiveCount = Math.max(0, getActiveFetchCount() - 1);
      dispatchLoadingChange();
    }
  };
}

type LoaderVariant = {
  id: string;
  title: string;
  subtitle: string;
  quote: string;
  overlayBackground: string;
  cardBackground: string;
  borderColor: string;
  titleColor: string;
  bodyColor: string;
  chipBackground: string;
  chipColor: string;
  barColors: [string, string, string];
  visual: "crane" | "blueprint" | "blocks" | "steel" | "timeline";
};

const LOADER_VARIANTS: LoaderVariant[] = [
  {
    id: "crane-grid",
    title: "Tower Crane Sync",
    subtitle: "Raising columns of project data",
    quote: "Strong estimates are built twice: once in thought, once on site.",
    overlayBackground:
      "radial-gradient(circle at 14% 12%, rgba(14, 165, 233, 0.28), transparent 42%), radial-gradient(circle at 86% 18%, rgba(56, 189, 248, 0.22), transparent 38%), linear-gradient(130deg, rgba(2, 6, 23, 0.93), rgba(15, 23, 42, 0.89))",
    cardBackground: "linear-gradient(150deg, rgba(15, 23, 42, 0.96), rgba(30, 41, 59, 0.93))",
    borderColor: "rgba(125, 211, 252, 0.42)",
    titleColor: "#f8fafc",
    bodyColor: "#bfdbfe",
    chipBackground: "rgba(14, 165, 233, 0.2)",
    chipColor: "#bae6fd",
    barColors: ["#0ea5e9", "#38bdf8", "#60a5fa"],
    visual: "crane",
  },
  {
    id: "blueprint-wave",
    title: "Blueprint Resolution",
    subtitle: "Aligning specs, sections, and quantities",
    quote: "Precision in planning saves ten times the effort in execution.",
    overlayBackground:
      "radial-gradient(circle at 78% 10%, rgba(16, 185, 129, 0.24), transparent 40%), radial-gradient(circle at 22% 84%, rgba(45, 212, 191, 0.2), transparent 42%), linear-gradient(145deg, rgba(3, 24, 40, 0.94), rgba(14, 40, 52, 0.9))",
    cardBackground: "linear-gradient(160deg, rgba(8, 47, 73, 0.95), rgba(15, 118, 110, 0.9))",
    borderColor: "rgba(45, 212, 191, 0.45)",
    titleColor: "#ecfeff",
    bodyColor: "#ccfbf1",
    chipBackground: "rgba(20, 184, 166, 0.24)",
    chipColor: "#99f6e4",
    barColors: ["#14b8a6", "#2dd4bf", "#5eead4"],
    visual: "blueprint",
  },
  {
    id: "foundation-blocks",
    title: "Foundation Lock",
    subtitle: "Stacking rates before the next pour",
    quote: "A stable foundation is not speed; it is disciplined sequence.",
    overlayBackground:
      "radial-gradient(circle at 88% 16%, rgba(251, 146, 60, 0.26), transparent 40%), radial-gradient(circle at 12% 78%, rgba(245, 158, 11, 0.2), transparent 38%), linear-gradient(140deg, rgba(17, 24, 39, 0.94), rgba(51, 65, 85, 0.9))",
    cardBackground: "linear-gradient(160deg, rgba(30, 41, 59, 0.95), rgba(71, 85, 105, 0.9))",
    borderColor: "rgba(253, 186, 116, 0.44)",
    titleColor: "#fff7ed",
    bodyColor: "#fed7aa",
    chipBackground: "rgba(249, 115, 22, 0.24)",
    chipColor: "#fdba74",
    barColors: ["#f97316", "#fb923c", "#fdba74"],
    visual: "blocks",
  },
  {
    id: "steel-frame",
    title: "Steel Frame Pass",
    subtitle: "Cross-checking every beam of your estimate",
    quote: "When each member is true, the whole structure stands straight.",
    overlayBackground:
      "radial-gradient(circle at 18% 18%, rgba(148, 163, 184, 0.25), transparent 40%), radial-gradient(circle at 82% 82%, rgba(96, 165, 250, 0.2), transparent 40%), linear-gradient(132deg, rgba(15, 23, 42, 0.94), rgba(30, 58, 138, 0.88))",
    cardBackground: "linear-gradient(160deg, rgba(30, 41, 59, 0.95), rgba(30, 58, 138, 0.9))",
    borderColor: "rgba(191, 219, 254, 0.42)",
    titleColor: "#eff6ff",
    bodyColor: "#dbeafe",
    chipBackground: "rgba(59, 130, 246, 0.22)",
    chipColor: "#bfdbfe",
    barColors: ["#3b82f6", "#60a5fa", "#93c5fd"],
    visual: "steel",
  },
  {
    id: "night-shift",
    title: "Night Shift Batch",
    subtitle: "Pouring final numbers under site lights",
    quote: "Good builders do not guess totals, they verify them line by line.",
    overlayBackground:
      "radial-gradient(circle at 16% 10%, rgba(168, 85, 247, 0.24), transparent 40%), radial-gradient(circle at 84% 78%, rgba(244, 114, 182, 0.2), transparent 40%), linear-gradient(140deg, rgba(30, 27, 75, 0.95), rgba(76, 29, 149, 0.88))",
    cardBackground: "linear-gradient(160deg, rgba(49, 46, 129, 0.95), rgba(91, 33, 182, 0.9))",
    borderColor: "rgba(196, 181, 253, 0.45)",
    titleColor: "#f5f3ff",
    bodyColor: "#ddd6fe",
    chipBackground: "rgba(139, 92, 246, 0.24)",
    chipColor: "#c4b5fd",
    barColors: ["#8b5cf6", "#a78bfa", "#c4b5fd"],
    visual: "timeline",
  },
  {
    id: "sunrise-cast",
    title: "Sunrise Cast",
    subtitle: "Preparing pours before the day crew arrives",
    quote: "Early alignment prevents expensive rework later.",
    overlayBackground:
      "radial-gradient(circle at 12% 14%, rgba(251, 191, 36, 0.28), transparent 40%), radial-gradient(circle at 84% 80%, rgba(245, 158, 11, 0.2), transparent 42%), linear-gradient(140deg, rgba(67, 20, 7, 0.93), rgba(146, 64, 14, 0.88))",
    cardBackground: "linear-gradient(160deg, rgba(120, 53, 15, 0.95), rgba(180, 83, 9, 0.9))",
    borderColor: "rgba(253, 230, 138, 0.45)",
    titleColor: "#fffbeb",
    bodyColor: "#fde68a",
    chipBackground: "rgba(251, 191, 36, 0.24)",
    chipColor: "#fde68a",
    barColors: ["#f59e0b", "#fbbf24", "#fcd34d"],
    visual: "crane",
  },
  {
    id: "coastal-blueprint",
    title: "Coastal Blueprint",
    subtitle: "Balancing quantities with location factors",
    quote: "Context is the hidden dimension of accurate costing.",
    overlayBackground:
      "radial-gradient(circle at 86% 12%, rgba(34, 211, 238, 0.26), transparent 38%), radial-gradient(circle at 14% 82%, rgba(6, 182, 212, 0.2), transparent 40%), linear-gradient(142deg, rgba(8, 47, 73, 0.94), rgba(12, 74, 110, 0.88))",
    cardBackground: "linear-gradient(160deg, rgba(14, 116, 144, 0.95), rgba(8, 145, 178, 0.9))",
    borderColor: "rgba(165, 243, 252, 0.45)",
    titleColor: "#ecfeff",
    bodyColor: "#a5f3fc",
    chipBackground: "rgba(34, 211, 238, 0.24)",
    chipColor: "#cffafe",
    barColors: ["#06b6d4", "#22d3ee", "#67e8f9"],
    visual: "blueprint",
  },
  {
    id: "earth-core",
    title: "Earth Core Check",
    subtitle: "Layering excavation and fill logic",
    quote: "Solid groundwork is invisible, but always measurable.",
    overlayBackground:
      "radial-gradient(circle at 15% 15%, rgba(163, 230, 53, 0.2), transparent 38%), radial-gradient(circle at 80% 84%, rgba(132, 204, 22, 0.2), transparent 42%), linear-gradient(140deg, rgba(20, 83, 45, 0.94), rgba(63, 98, 18, 0.88))",
    cardBackground: "linear-gradient(160deg, rgba(39, 103, 73, 0.95), rgba(77, 124, 15, 0.9))",
    borderColor: "rgba(190, 242, 100, 0.42)",
    titleColor: "#f7fee7",
    bodyColor: "#d9f99d",
    chipBackground: "rgba(132, 204, 22, 0.24)",
    chipColor: "#ecfccb",
    barColors: ["#65a30d", "#84cc16", "#a3e635"],
    visual: "blocks",
  },
  {
    id: "metro-grid",
    title: "Metro Grid Sync",
    subtitle: "Coordinating dense floor stacks",
    quote: "Complex projects reward clear sequencing.",
    overlayBackground:
      "radial-gradient(circle at 20% 10%, rgba(148, 163, 184, 0.24), transparent 40%), radial-gradient(circle at 78% 86%, rgba(99, 102, 241, 0.2), transparent 38%), linear-gradient(138deg, rgba(17, 24, 39, 0.95), rgba(55, 48, 163, 0.88))",
    cardBackground: "linear-gradient(160deg, rgba(30, 41, 59, 0.95), rgba(67, 56, 202, 0.9))",
    borderColor: "rgba(199, 210, 254, 0.42)",
    titleColor: "#eef2ff",
    bodyColor: "#c7d2fe",
    chipBackground: "rgba(99, 102, 241, 0.24)",
    chipColor: "#c7d2fe",
    barColors: ["#6366f1", "#818cf8", "#a5b4fc"],
    visual: "steel",
  },
  {
    id: "survey-timeline",
    title: "Survey Timeline",
    subtitle: "Sequencing revisions and approvals",
    quote: "Progress is a chain of verified steps.",
    overlayBackground:
      "radial-gradient(circle at 18% 84%, rgba(236, 72, 153, 0.24), transparent 40%), radial-gradient(circle at 82% 14%, rgba(244, 114, 182, 0.2), transparent 42%), linear-gradient(138deg, rgba(80, 7, 36, 0.94), rgba(131, 24, 67, 0.88))",
    cardBackground: "linear-gradient(160deg, rgba(131, 24, 67, 0.95), rgba(157, 23, 77, 0.9))",
    borderColor: "rgba(251, 207, 232, 0.42)",
    titleColor: "#fdf2f8",
    bodyColor: "#fbcfe8",
    chipBackground: "rgba(236, 72, 153, 0.24)",
    chipColor: "#fbcfe8",
    barColors: ["#db2777", "#ec4899", "#f472b6"],
    visual: "timeline",
  },
];

function ConstructionDigitalGlyph({ variant, bars }: { variant: LoaderVariant["visual"]; bars: [string, string, string] }) {
  return (
    <svg width="200" height="150" viewBox="0 0 200 150" role="img" aria-label="Loading construction data">
      <defs>
        <linearGradient id="steelLoader" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#dbeafe" />
          <stop offset="100%" stopColor="#bfdbfe" />
        </linearGradient>
        <linearGradient id="beamLoader" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#0ea5e9" />
          <stop offset="100%" stopColor="#2563eb" />
        </linearGradient>
      </defs>

      {variant === "crane" ? (
        <>
          <rect x="16" y="110" width="168" height="8" rx="4" fill="#1f2937" opacity="0.25" />
          <rect x="30" y="36" width="10" height="78" rx="2" fill="url(#steelLoader)" stroke="#1e40af" strokeWidth="1" />
          <rect x="30" y="36" width="96" height="8" rx="2" fill="url(#steelLoader)" stroke="#1e40af" strokeWidth="1" />
          <line x1="116" y1="44" x2="116" y2="88" stroke="#1e3a8a" strokeWidth="2" />
          <rect x="104" y="88" width="24" height="10" rx="2" fill="#f59e0b" stroke="#b45309" strokeWidth="1" />
        </>
      ) : null}

      {variant === "blueprint" ? (
        <>
          <rect x="24" y="30" width="152" height="82" rx="8" fill="none" stroke="#67e8f9" strokeWidth="1.5" strokeDasharray="4 3" />
          <line x1="34" y1="44" x2="166" y2="44" stroke="#a5f3fc" strokeWidth="1" />
          <line x1="34" y1="62" x2="166" y2="62" stroke="#a5f3fc" strokeWidth="1" />
          <line x1="34" y1="80" x2="166" y2="80" stroke="#a5f3fc" strokeWidth="1" />
          <rect x="44" y="50" width="26" height="22" rx="2" fill="rgba(15,118,110,0.35)" stroke="#5eead4" strokeWidth="1" />
          <rect x="82" y="50" width="36" height="38" rx="2" fill="rgba(14,116,144,0.35)" stroke="#67e8f9" strokeWidth="1" />
          <rect x="128" y="50" width="20" height="28" rx="2" fill="rgba(12,74,110,0.35)" stroke="#7dd3fc" strokeWidth="1" />
        </>
      ) : null}

      {variant === "blocks" ? (
        <>
          <rect x="26" y="104" width="148" height="10" rx="4" fill="#334155" opacity="0.32" />
          <rect x="36" y="84" width="30" height="20" rx="3" fill="#f59e0b" />
          <rect x="70" y="84" width="30" height="20" rx="3" fill="#fb923c" />
          <rect x="104" y="84" width="30" height="20" rx="3" fill="#f97316" />
          <rect x="53" y="62" width="30" height="20" rx="3" fill="#fbbf24" />
          <rect x="87" y="62" width="30" height="20" rx="3" fill="#fb923c" />
          <rect x="70" y="40" width="30" height="20" rx="3" fill="#fde68a" />
        </>
      ) : null}

      {variant === "steel" ? (
        <>
          <rect x="30" y="34" width="140" height="78" rx="6" fill="none" stroke="#93c5fd" strokeWidth="1.5" />
          <line x1="30" y1="60" x2="170" y2="60" stroke="#bfdbfe" strokeWidth="1.2" />
          <line x1="30" y1="86" x2="170" y2="86" stroke="#bfdbfe" strokeWidth="1.2" />
          <line x1="64" y1="34" x2="64" y2="112" stroke="#bfdbfe" strokeWidth="1.2" />
          <line x1="100" y1="34" x2="100" y2="112" stroke="#bfdbfe" strokeWidth="1.2" />
          <line x1="136" y1="34" x2="136" y2="112" stroke="#bfdbfe" strokeWidth="1.2" />
          <rect x="30" y="34" width="140" height="10" fill="rgba(59,130,246,0.25)" className="loader-scan" />
        </>
      ) : null}

      {variant === "timeline" ? (
        <>
          <line x1="30" y1="74" x2="170" y2="74" stroke="#c4b5fd" strokeWidth="2" strokeDasharray="6 4" />
          <circle cx="48" cy="74" r="8" fill="#a78bfa" />
          <circle cx="84" cy="74" r="8" fill="#c4b5fd" />
          <circle cx="120" cy="74" r="8" fill="#ddd6fe" />
          <circle cx="156" cy="74" r="8" fill="#ede9fe" />
          <rect x="44" y="44" width="8" height="20" rx="2" fill="#e9d5ff" />
          <rect x="80" y="38" width="8" height="26" rx="2" fill="#ddd6fe" />
          <rect x="116" y="32" width="8" height="32" rx="2" fill="#c4b5fd" />
          <rect x="152" y="26" width="8" height="38" rx="2" fill="#a78bfa" />
        </>
      ) : null}

      <rect x="24" y="124" width="34" height="5" rx="2" fill={bars[0]} className="loader-bar loader-bar-a" />
      <rect x="66" y="124" width="34" height="5" rx="2" fill={bars[1]} className="loader-bar loader-bar-b" />
      <rect x="108" y="124" width="34" height="5" rx="2" fill={bars[2]} className="loader-bar loader-bar-c" />
      <circle cx="150" cy="42" r="4" fill={bars[1]} />
      <circle cx="166" cy="56" r="4" fill={bars[2]} />
      <circle cx="150" cy="70" r="4" fill={bars[0]} />
      <path d="M150 42 L166 56 L150 70" fill="none" stroke="url(#beamLoader)" strokeWidth="2" />
    </svg>
  );
}

export default function GlobalLoadingOverlay() {
  const location = useLocation();
  const [activeRequests, setActiveRequests] = React.useState(0);
  const [routeBlocking, setRouteBlocking] = React.useState(false);
  const [showOverlay, setShowOverlay] = React.useState(false);
  const [variantIndex, setVariantIndex] = React.useState(0);

  React.useEffect(() => {
    installGlobalFetchTracker();

    const sync = () => setActiveRequests(getActiveFetchCount());
    sync();

    window.addEventListener(LOADING_EVENT_NAME, sync as EventListener);
    return () => {
      window.removeEventListener(LOADING_EVENT_NAME, sync as EventListener);
    };
  }, []);

  React.useEffect(() => {
    setRouteBlocking(true);
    const timer = window.setTimeout(() => setRouteBlocking(false), ROUTE_BLOCK_MS);
    return () => window.clearTimeout(timer);
  }, [location.pathname, location.search]);

  const isBlocking = routeBlocking || activeRequests > 0;
  const isOverlayVisible = isBlocking && showOverlay;

  React.useEffect(() => {
    if (!isBlocking) {
      setShowOverlay(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setShowOverlay(true);
    }, OVERLAY_SHOW_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [isBlocking]);

  React.useEffect(() => {
    if (!isOverlayVisible) return;

    setVariantIndex((prev) => getRandomVariantIndex(LOADER_VARIANTS.length, prev));
  }, [isOverlayVisible]);

  React.useEffect(() => {
    if (!isOverlayVisible) return;

    const timer = window.setInterval(() => {
      setVariantIndex((prev) => getRandomVariantIndex(LOADER_VARIANTS.length, prev));
    }, VARIANT_ROTATE_MS);

    return () => window.clearInterval(timer);
  }, [isOverlayVisible]);

  const variant = LOADER_VARIANTS[variantIndex % LOADER_VARIANTS.length];

  React.useEffect(() => {
    if (!isOverlayVisible) {
      return;
    }

    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement) {
      activeEl.blur();
    }

    const preventTyping = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener("keydown", preventTyping, true);
    return () => {
      window.removeEventListener("keydown", preventTyping, true);
    };
  }, [isOverlayVisible]);

  if (!isOverlayVisible) {
    return null;
  }

  return (
    <>
      <style>
        {`@keyframes loaderPulse { 0% { opacity: 0.35; transform: scaleX(0.88); } 50% { opacity: 1; transform: scaleX(1); } 100% { opacity: 0.35; transform: scaleX(0.88); } }
          @keyframes loaderScan { 0% { transform: translateY(0); opacity: 0.18; } 50% { opacity: 0.44; } 100% { transform: translateY(68px); opacity: 0.18; } }
          @keyframes cardFloat { 0% { transform: translateY(0); } 50% { transform: translateY(-2px); } 100% { transform: translateY(0); } }
          .loader-bar { transform-origin: center; }
          .loader-bar-a { animation: loaderPulse 1.1s ease-in-out infinite; }
          .loader-bar-b { animation: loaderPulse 1.1s ease-in-out 0.16s infinite; }
          .loader-bar-c { animation: loaderPulse 1.1s ease-in-out 0.32s infinite; }
          .loader-scan { animation: loaderScan 1.8s ease-in-out infinite; }
          .loader-card-float { animation: cardFloat 2.4s ease-in-out infinite; }`}
      </style>
      <div
        role="alert"
        aria-live="assertive"
        aria-busy="true"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 5000,
          background: variant.overlayBackground,
          backdropFilter: "blur(2px)",
          display: "grid",
          placeItems: "center",
          pointerEvents: "auto",
        }}
      >
        <div
          className="loader-card-float"
          style={{
            width: "min(460px, calc(100vw - 32px))",
            borderRadius: 18,
            border: `1px solid ${variant.borderColor}`,
            background: variant.cardBackground,
            boxShadow: "0 22px 48px rgba(2, 6, 23, 0.45)",
            padding: "20px 18px",
            color: variant.bodyColor,
            textAlign: "center",
          }}
        >
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              borderRadius: 999,
              padding: "4px 10px",
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: "0.07em",
              textTransform: "uppercase",
              background: variant.chipBackground,
              color: variant.chipColor,
              marginBottom: 8,
            }}
          >
            {variant.title}
          </div>
          <div style={{ display: "grid", placeItems: "center", marginBottom: 10 }}>
            <ConstructionDigitalGlyph variant={variant.visual} bars={variant.barColors} />
          </div>
          <div style={{ fontSize: 18, fontWeight: 700, color: variant.titleColor, letterSpacing: "0.2px" }}>
            {variant.subtitle}
          </div>
          <div style={{ marginTop: 7, fontSize: 13, color: variant.bodyColor, lineHeight: 1.5 }}>
            Syncing project data and locking edits until loading completes.
          </div>
          <div
            style={{
              marginTop: 12,
              padding: "10px 12px",
              borderRadius: 12,
              border: `1px solid ${variant.borderColor}`,
              background: "rgba(255,255,255,0.04)",
              fontSize: 13,
              lineHeight: 1.5,
              color: variant.bodyColor,
            }}
          >
            “{variant.quote}”
          </div>
        </div>
      </div>
    </>
  );
}
