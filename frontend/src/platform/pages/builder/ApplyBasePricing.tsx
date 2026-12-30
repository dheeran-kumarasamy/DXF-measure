import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  FileSpreadsheet,
  Package,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import TableWrapper from "../../components/TableWrapper";
import { getBasePricing } from "../../services/basePricingStore";
import { apiUrl } from "../../services/api";
import { formatINR } from "../../services/currency";
import { useLocation, useNavigate } from "react-router-dom";
import { boqSourceLegend, getBoqSourceTone } from "../../styles/boqSourceColors";
import { StatusPill } from "../../components/ui/StatusPill";
import { KpiCard } from "../../components/ui/KpiCard";
import { deriveBomFromBoqItems } from "../../bridge/boqStudioEngine.js";

interface Project {
  id: string;
  name: string;
  block_name?: string | null;
  description: string;
  site_address: string;
  estimate_status: string | null;
}

function projectLabel(project: Pick<Project, "name" | "block_name">): string {
  const name = String(project.name || "").trim();
  const blockName = String(project.block_name || "").trim();
  return blockName ? `${name} - ${blockName}` : name;
}

function normalizeBoqGuidanceRow(row: Partial<BoqGuidanceRow>): BoqGuidanceRow {
  return {
    material: String(row.material || "").trim(),
    brand: String(row.brand || "").trim(),
    uom: String(row.uom || "").trim(),
    comments: String(row.comments || "").trim(),
  };
}

function parseBoqGuidanceRows(raw: string): BoqGuidanceRow[] {
  const text = String(raw || "").trim();
  if (!text) return [];

  try {
    const parsed = JSON.parse(text) as any;
    const candidateRows = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.rows)
        ? parsed.rows
        : [];

    const rows = candidateRows
      .map((row: any) =>
        normalizeBoqGuidanceRow({
          material: row?.material ?? row?.item ?? row?.name ?? "",
          brand: row?.brand ?? row?.brandName ?? "",
          uom: row?.uom ?? row?.unit ?? "",
          comments: row?.comments ?? row?.comment ?? "",
        })
      )
      .filter((row: BoqGuidanceRow) => Boolean(row.material || row.brand || row.uom || row.comments));

    if (rows.length > 0) {
      return rows;
    }
  } catch {
    // Legacy freeform guidance falls back to a single row.
  }

  return [normalizeBoqGuidanceRow({ material: text })];
}

interface BOQItem {
  id: number;
  item: string;
  qty: number;
  uom: string;
  rate: number;
  total: number;
  category?: string;
  rateSource?: string;
  lineItemOrigin?: "architect_standard" | "architect_additional" | "builder_added";
  stageName?: string | null;
  heading1?: string | null;
  heading2?: string | null;
}

interface BoqSpecificationContext {
  boqId: string;
  boqVersionNumber: number;
  materialSpecification: string;
  brandGuidance: string;
  specDocumentUrl: string;
  uploadedAt: string | null;
  confirmation: {
    confirmationMessage: string;
    comments: string;
    hasSubstitutes: boolean;
    substituteDetails: string;
    confirmedAt: string | null;
  } | null;
}

interface BoqGuidanceRow {
  material: string;
  brand: string;
  uom: string;
  comments: string;
}

interface BasePriceItem {
  item: string;
  rate: number;
  uom: string;
  category: string;
  sourceType?: "builder_override" | "pwd_template";
}

interface MarketRateItem {
  materialName: string;
  brandName?: string | null;
  unit: string;
  price: number;
  source: string;
}

interface MarginConfig {
  overallMargin: number;
  laborUplift: number;
  machineryUplift: number;
}

interface OptimizerSuggestion {
  suggestionId: string;
  boqItemId: number;
  itemDescription: string;
  priority: "zero_rate_fill" | "location_pricing" | "target_alignment";
  type: "brand_swap" | "finish_change" | "spec_variant" | "vendor_switch";
  reason: string;
  oldRate: number;
  newRate: number;
  rateDelta: number;
  totalDelta: number;
  confidence: number;
  blocked: boolean;
  blockReason?: string;
  qualityValidation?: string;
  alternatives?: string[];
  source?: "llm" | "heuristic";
  decision?: "accepted" | "declined";
}

interface ExpenseRecommendation {
  head: "labor" | "machinery";
  suggestedAmount: number;
  reason: string;
  confidence: number;
  source: "llm" | "heuristic";
  decision?: "increase" | "decrease" | "base" | "ignored";
}

type PwdStageId =
  | "land_preparation"
  | "foundation"
  | "superstructure"
  | "masonry_plaster"
  | "joinery_flooring"
  | "painting_finishing";

interface StageMaterialRow {
  material: string;
  uom: string;
  quantity: number;
}

interface StageBreakdown {
  id: PwdStageId;
  label: string;
  materials: StageMaterialRow[];
}

interface SubmittedMaterialScreen {
  projectName: string;
  revisionNumber: number;
  grandTotal: number;
  stages: StageBreakdown[];
}

interface PwdStageRule {
  stageId: PwdStageId;
  label?: string;
  match: string[];
  materials: Array<{ material: string; uom: string; factor: number }>;
}

interface BuilderAutosaveSnapshot {
  projectId: string;
  pricedItems: BOQItem[];
  notes: string;
  basicMaterialCost: string;
  marginConfig: MarginConfig;
  targetTotal: string;
  selectedGuardrails: string[];
  marketRates: MarketRateItem[];
  savedAt: string;
}

const PWD_STAGE_ORDER: Array<{ id: PwdStageId; label: string }> = [
  { id: "land_preparation", label: "Land Preparation" },
  { id: "foundation", label: "Foundation" },
  { id: "superstructure", label: "Superstructure (RCC Frame)" },
  { id: "masonry_plaster", label: "Masonry & Plaster" },
  { id: "joinery_flooring", label: "Doors, Windows & Flooring" },
  { id: "painting_finishing", label: "Painting & Final Finishing" },
];

const PWD_STAGE_RULES: PwdStageRule[] = [
  {
    stageId: "land_preparation",
    match: ["excavation", "earthwork", "filling", "land levelling", "site clearing"],
    materials: [
      { material: "Earthwork / Filling", uom: "cum", factor: 1 },
      { material: "Gravel / Soling", uom: "cum", factor: 0.2 },
    ],
  },
  {
    stageId: "foundation",
    match: ["foundation", "footing", "pcc", "rcc footing", "pedestal"],
    materials: [
      { material: "Cement", uom: "bags", factor: 6 },
      { material: "Sand", uom: "cum", factor: 0.45 },
      { material: "Aggregate", uom: "cum", factor: 0.9 },
      { material: "Steel", uom: "kg", factor: 12 },
    ],
  },
  {
    stageId: "superstructure",
    match: ["column", "beam", "slab", "rcc", "lintel", "stair"],
    materials: [
      { material: "Cement", uom: "bags", factor: 7 },
      { material: "Sand", uom: "cum", factor: 0.5 },
      { material: "Aggregate", uom: "cum", factor: 1 },
      { material: "Steel", uom: "kg", factor: 16 },
    ],
  },
  {
    stageId: "masonry_plaster",
    match: ["brick", "block", "masonry", "plaster", "pointing"],
    materials: [
      { material: "Bricks / Blocks", uom: "nos", factor: 55 },
      { material: "Cement", uom: "bags", factor: 1.8 },
      { material: "Sand", uom: "cum", factor: 0.24 },
    ],
  },
  {
    stageId: "joinery_flooring",
    match: ["door", "window", "joinery", "tile", "flooring", "granite", "marble", "dado"],
    materials: [
      { material: "Doors / Windows Units", uom: "nos", factor: 1 },
      { material: "Tiles / Stone", uom: "sqm", factor: 1 },
      { material: "Tile Adhesive", uom: "bags", factor: 0.18 },
    ],
  },
  {
    stageId: "painting_finishing",
    match: ["paint", "primer", "putty", "distemper", "polish", "texture", "finishing"],
    materials: [
      { material: "Wall Putty", uom: "kg", factor: 0.2 },
      { material: "Primer", uom: "ltr", factor: 0.1 },
      { material: "Paint", uom: "ltr", factor: 0.12 },
    ],
  },
];

const STANDARD_GUARDRAILS = [
  {
    id: "no_quality_compromise",
    label: "Do not compromise quality or safety",
  },
  {
    id: "respect_architect_specs",
    label: "Do not violate architect-mandated specifications",
  },
  {
    id: "prefer_equivalent_brands",
    label: "Prefer equivalent compliant brand/vendor alternatives",
  },
  {
    id: "city_realistic_pricing",
    label: "Use realistic city/location based pricing",
  },
  {
    id: "avoid_unavailable_materials",
    label: "Avoid unavailable/non-standard materials",
  },
] as const;

function autosaveKey(projectId: string) {
  return `builder-pricing-autosave:${getBuilderStorageScope()}:${projectId}`;
}

function getBuilderStorageScope() {
  try {
    const raw = localStorage.getItem("auth_user");
    const parsed = raw ? JSON.parse(raw) : null;
    const email = String(parsed?.email || "").trim().toLowerCase();
    return email || "anonymous";
  } catch {
    return "anonymous";
  }
}

function builderSessionKey(key: "overallMargin" | "laborUplift" | "machineryUplift") {
  return `builder-session:${getBuilderStorageScope()}:${key}`;
}

export default function ApplyBasePricing({
  initialProjectId,
  embedded = false,
  onSubmitted,
}: {
  initialProjectId?: string;
  embedded?: boolean;
  onSubmitted?: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [basePricing, setBasePricing] = useState<BasePriceItem[]>([]);
  const [pwdTemplateRates, setPwdTemplateRates] = useState<BasePriceItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [boqItems, setBoqItems] = useState<BOQItem[]>([]);
  const [showBuilderBom, setShowBuilderBom] = useState(false);
  const [pricedItems, setPricedItems] = useState<BOQItem[]>([]);
  const [marketRates, setMarketRates] = useState<MarketRateItem[]>([]);
  const [marginConfig, setMarginConfig] = useState<MarginConfig>({
    overallMargin: 10,
    laborUplift: 5,
    machineryUplift: 5,
  });
  const [notes, setNotes] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [targetTotal, setTargetTotal] = useState<string>("");
  const [optimizerLoading, setOptimizerLoading] = useState(false);
  const [optimizerError, setOptimizerError] = useState("");
  const [optimizerSuggestions, setOptimizerSuggestions] = useState<OptimizerSuggestion[]>([]);
  const [expenseRecommendations, setExpenseRecommendations] = useState<ExpenseRecommendation[]>([]);
  const [optimizerEngineInfo, setOptimizerEngineInfo] = useState<string>("");
  const [optimizerBaseRatesByItem, setOptimizerBaseRatesByItem] = useState<Record<number, number>>({});
  const [basicMaterialCost, setBasicMaterialCost] = useState<string>("");
  const [boqSpecContext, setBoqSpecContext] = useState<BoqSpecificationContext | null>(null);
  const [boqSpecLoading, setBoqSpecLoading] = useState(false);
  const [confirmationMessage, setConfirmationMessage] = useState(
    "I confirm my quoted rates align with architect material specifications and brand guidance."
  );
  const [builderSpecComments, setBuilderSpecComments] = useState("");
  const [hasSubstitutes, setHasSubstitutes] = useState(false);
  const [substituteDetails, setSubstituteDetails] = useState("");
  const [savingBoqSpecConfirmation, setSavingBoqSpecConfirmation] = useState(false);
  const boqGuidanceRows = useMemo(
    () => parseBoqGuidanceRows(boqSpecContext?.materialSpecification || ""),
    [boqSpecContext?.materialSpecification]
  );
  const [activeRecommendationId, setActiveRecommendationId] = useState<string | null>(null);
  const [submittedMaterialScreen, setSubmittedMaterialScreen] = useState<SubmittedMaterialScreen | null>(null);
  const [pwdStageRules, setPwdStageRules] = useState<PwdStageRule[]>(PWD_STAGE_RULES);
  const [isFloatingBreakdownCollapsed, setIsFloatingBreakdownCollapsed] = useState(true);
  const [hoveredInsertKey, setHoveredInsertKey] = useState<string | null>(null);
  const [recentlyInsertedIdx, setRecentlyInsertedIdx] = useState<number | null>(null);
  const suggestionsContainerRef = useRef<HTMLDivElement | null>(null);
  const rateInputRefs = useRef<Record<number, HTMLInputElement | null>>({});

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  );
  const pageHeading = selectedProject?.name
    ? `${projectLabel(selectedProject)} - BOQ Estimate`
    : "Project Name - BOQ Estimate";
  const queryProjectId = useMemo(
    () => new URLSearchParams(location.search).get("projectId") || "",
    [location.search]
  );
  const queryBoqVersion = useMemo(() => {
    const raw = new URLSearchParams(location.search).get("version");
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [location.search]);
  const preferredProjectId = initialProjectId || queryProjectId;

  function getPriorityRank(priority: OptimizerSuggestion["priority"]) {
    if (priority === "zero_rate_fill") return 0;
    if (priority === "location_pricing") return 1;
    return 2;
  }

  useEffect(() => {
    if (!optimizerSuggestions.length) {
      return;
    }

    const hasZeroRatePriority = optimizerSuggestions.some(
      (suggestion) => suggestion.priority === "zero_rate_fill"
    );

    if (hasZeroRatePriority && suggestionsContainerRef.current) {
      suggestionsContainerRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [optimizerSuggestions]);
  const [selectedGuardrails, setSelectedGuardrails] = useState<string[]>(
    STANDARD_GUARDRAILS.map((item) => item.id)
  );
  const isUiLocked = optimizerLoading;

  useEffect(() => {
    fetchProjects();
    fetchBasePricing();
    fetchPwdTemplateRates();
    fetchPwdStageFactors();
    loadMarginConfig();
  }, []);

  useEffect(() => {
    if (!selectedProjectId) {
      return;
    }

    const timer = window.setInterval(() => {
      saveAutosnapshot(selectedProjectId);
    }, 30000);

    return () => {
      window.clearInterval(timer);
    };
  }, [
    selectedProjectId,
    pricedItems,
    notes,
    basicMaterialCost,
    marginConfig,
    targetTotal,
    selectedGuardrails,
    marketRates,
  ]);

  function loadMarginConfig() {
    const readMargin = (key: "overallMargin" | "laborUplift" | "machineryUplift", fallback: number) => {
      const raw = sessionStorage.getItem(builderSessionKey(key)) ?? sessionStorage.getItem(key);
      if (raw == null || raw === "") return fallback;
      const parsed = Number(raw);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
    };

    setMarginConfig({
      overallMargin: readMargin("overallMargin", 10),
      laborUplift: readMargin("laborUplift", 5),
      machineryUplift: readMargin("machineryUplift", 5),
    });
  }

  function handleMarginConfigChange(
    key: keyof MarginConfig,
    storageKey: "overallMargin" | "laborUplift" | "machineryUplift",
    nextValue: number
  ) {
    const normalizedValue = Number.isFinite(nextValue) ? Math.max(nextValue, 0) : 0;

    setMarginConfig((prev) => ({
      ...prev,
      [key]: normalizedValue,
    }));

    sessionStorage.setItem(builderSessionKey(storageKey), String(normalizedValue));
    sessionStorage.setItem(storageKey, String(normalizedValue));
  }

  function renderInlineAdjuster(
    key: keyof MarginConfig,
    storageKey: "overallMargin" | "laborUplift" | "machineryUplift",
    value: number,
    step = 1
  ) {
    return (
      <span className="inline-flex items-center gap-1 ml-1.5">
        <button
          type="button"
          aria-label={`Decrease ${key}`}
          disabled={isUiLocked}
          onClick={() => handleMarginConfigChange(key, storageKey, value - step)}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[#1e293b]/15 bg-white text-xs font-bold text-[#1e293b] transition-colors hover:border-[#A8AE8A] hover:bg-[#1e293b] hover:text-white disabled:opacity-50"
        >
          −
        </button>
        <button
          type="button"
          aria-label={`Increase ${key}`}
          disabled={isUiLocked}
          onClick={() => handleMarginConfigChange(key, storageKey, value + step)}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-transparent bg-[#A8AE8A] text-xs font-bold text-white transition-colors hover:bg-[#1e293b] disabled:opacity-50"
        >
          +
        </button>
      </span>
    );
  }

  useEffect(() => {
    if (selectedProjectId && boqItems.length > 0) {
      autoMatchPricing(boqItems, [...basePricing, ...pwdTemplateRates]);
    }
  }, [basePricing, pwdTemplateRates, boqItems, selectedProjectId, marketRates]);

  useEffect(() => {
    if (!preferredProjectId || !projects.length || selectedProjectId === preferredProjectId) {
      return;
    }

    const exists = projects.some((project) => project.id === preferredProjectId);
    if (exists) {
      handleProjectChange(preferredProjectId);
    }
  }, [preferredProjectId, projects]);

  async function fetchProjects() {
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(apiUrl("/api/builder/available-projects"), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) throw new Error("Failed to fetch projects");

      const data = await response.json();
      setProjects(data);
    } catch (err) {
      console.error("Fetch projects error:", err);
      alert(err instanceof Error ? err.message : "Failed to fetch projects");
    }
  }

  async function fetchBasePricing() {
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(apiUrl("/api/builder/base-pricing"), {
        headers: { Authorization: `Bearer ${token}` },
      });

      const localItems = getBasePricing();
      let apiItems: BasePriceItem[] = [];

      if (response.ok) {
        apiItems = await response.json();
      }

      // Merge backend + local items, preferring latest local entry for same item+uom
      const mergedMap = new Map<string, BasePriceItem>();
      [...apiItems, ...localItems].forEach((item) => {
        const key = `${normalizeText(item.item)}|${normalizeText(item.uom)}`;
        mergedMap.set(key, {
          ...item,
          sourceType: "builder_override",
        });
      });

      setBasePricing(Array.from(mergedMap.values()));
    } catch (err) {
      console.error("Fetch base pricing error:", err);
      // Fallback to local base pricing so auto-fill still works
      setBasePricing(
        getBasePricing().map((item) => ({
          ...item,
          sourceType: "builder_override",
        }))
      );
    }
  }

  async function fetchPwdTemplateRates() {
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(apiUrl("/api/base-pricing/template"), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        throw new Error("Failed to fetch PWD template rates");
      }

      const payload = await response.json();
      const rows = Array.isArray(payload?.rows) ? payload.rows : [];

      const normalizedRows: BasePriceItem[] = rows
        .map((row: any) => ({
          item: String(row?.item || "").trim(),
          rate: Number(row?.rate || 0),
          uom: String(row?.uom || "").trim(),
          category: String(row?.category || "Material").trim() || "Material",
          sourceType: "pwd_template" as const,
        }))
        .filter((row: BasePriceItem) => row.item && Number.isFinite(row.rate) && row.rate > 0);

      setPwdTemplateRates(normalizedRows);
    } catch (err) {
      console.error("Fetch PWD template rates error:", err);
      setPwdTemplateRates([]);
    }
  }

  async function fetchPwdStageFactors() {
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(apiUrl("/api/base-pricing/stage-factors"), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        throw new Error("Failed to fetch PWD stage factors");
      }

      const payload = await response.json();
      const rows = Array.isArray(payload?.stages) ? payload.stages : [];

      const allowedStageIds = new Set(PWD_STAGE_ORDER.map((stage) => stage.id));
      const normalized = rows
        .map((row: any) => ({
          stageId: String(row?.stageId || "") as PwdStageId,
          label: String(row?.label || "").trim() || undefined,
          match: Array.isArray(row?.match)
            ? row.match.map((x: any) => String(x || "").trim().toLowerCase()).filter(Boolean)
            : [],
          materials: Array.isArray(row?.materials)
            ? row.materials
                .map((m: any) => ({
                  material: String(m?.material || "").trim(),
                  uom: String(m?.uom || "").trim(),
                  factor: Number(m?.factor || 0),
                }))
                .filter((m: any) => m.material && m.uom && Number.isFinite(m.factor) && m.factor > 0)
            : [],
        }))
        .filter((row: PwdStageRule) =>
          allowedStageIds.has(row.stageId) && row.match.length > 0 && row.materials.length > 0
        );

      if (normalized.length > 0) {
        setPwdStageRules(normalized);
      }
    } catch (err) {
      console.error("Fetch PWD stage factors error:", err);
      setPwdStageRules(PWD_STAGE_RULES);
    }
  }

  function loadAutosavedSnapshot(projectId: string): BuilderAutosaveSnapshot | null {
    if (!projectId) return null;

    try {
      const raw = localStorage.getItem(autosaveKey(projectId));
      if (!raw) return null;

      const parsed = JSON.parse(raw) as Partial<BuilderAutosaveSnapshot>;
      if (!parsed || parsed.projectId !== projectId || !Array.isArray(parsed.pricedItems)) {
        return null;
      }

      return {
        projectId,
        pricedItems: parsed.pricedItems as BOQItem[],
        notes: String(parsed.notes || ""),
        basicMaterialCost: String(parsed.basicMaterialCost || ""),
        marginConfig: {
          overallMargin: Number(parsed.marginConfig?.overallMargin ?? 10),
          laborUplift: Number(parsed.marginConfig?.laborUplift ?? 5),
          machineryUplift: Number(parsed.marginConfig?.machineryUplift ?? 5),
        },
        targetTotal: String(parsed.targetTotal || ""),
        selectedGuardrails: Array.isArray(parsed.selectedGuardrails) && parsed.selectedGuardrails.length
          ? parsed.selectedGuardrails.map((item) => String(item))
          : STANDARD_GUARDRAILS.map((item) => item.id),
        marketRates: Array.isArray(parsed.marketRates) ? (parsed.marketRates as MarketRateItem[]) : [],
        savedAt: String(parsed.savedAt || ""),
      };
    } catch {
      return null;
    }
  }

  function saveAutosnapshot(projectId: string) {
    if (!projectId || pricedItems.length === 0) {
      return;
    }

    const payload: BuilderAutosaveSnapshot = {
      projectId,
      pricedItems,
      notes,
      basicMaterialCost,
      marginConfig,
      targetTotal,
      selectedGuardrails,
      marketRates,
      savedAt: new Date().toISOString(),
    };

    localStorage.setItem(autosaveKey(projectId), JSON.stringify(payload));
  }

  async function markProjectAsInProgress(projectId: string) {
    try {
      const token = localStorage.getItem("token");
      await fetch(apiUrl(`/api/builder/projects/${projectId}/in-progress`), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err) {
      console.warn("Failed to mark project in progress:", err);
    }
  }

  async function loadBoqSpecificationContext(projectId: string) {
    const token = localStorage.getItem("token");
    const versionQuery = queryBoqVersion ? `?version=${queryBoqVersion}` : "";
    const response = await fetch(
      apiUrl(`/api/builder/projects/${projectId}/boq-specification${versionQuery}`),
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    if (!response.ok) {
      throw new Error("Failed to load BOQ specification guidance");
    }

    const payload = (await response.json()) as BoqSpecificationContext | null;
    setBoqSpecContext(payload);
    if (payload?.confirmation) {
      setConfirmationMessage(
        payload.confirmation.confirmationMessage ||
          "I confirm my quoted rates align with architect material specifications and brand guidance."
      );
      setBuilderSpecComments(payload.confirmation.comments || "");
      setHasSubstitutes(Boolean(payload.confirmation.hasSubstitutes));
      setSubstituteDetails(payload.confirmation.substituteDetails || "");
    } else {
      setConfirmationMessage(
        "I confirm my quoted rates align with architect material specifications and brand guidance."
      );
      setBuilderSpecComments("");
      setHasSubstitutes(false);
      setSubstituteDetails("");
    }
  }

  async function confirmBoqSpecificationReview() {
    if (!selectedProjectId) return;
    const message = confirmationMessage.trim();
    if (!message) {
      alert("Please add a confirmation message before saving.");
      return;
    }
    if (hasSubstitutes && !substituteDetails.trim() && !builderSpecComments.trim()) {
      alert("Please provide substitute details or comments when substitutes are selected.");
      return;
    }

    setSavingBoqSpecConfirmation(true);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(
        apiUrl(`/api/builder/projects/${selectedProjectId}/boq-specification/confirm`),
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            confirmationMessage: message,
            comments: builderSpecComments,
            hasSubstitutes,
            substituteDetails,
            boqVersionNumber: queryBoqVersion,
          }),
        }
      );

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || "Failed to save BOQ specification confirmation");
      }

      setBoqSpecContext(payload.context || null);
      alert("Specification review confirmation saved.");
    } catch (err) {
      console.error("BOQ specification confirmation error:", err);
      alert(err instanceof Error ? err.message : "Failed to save BOQ specification confirmation");
    } finally {
      setSavingBoqSpecConfirmation(false);
    }
  }

  async function handleProjectChange(projectId: string) {
    setSelectedProjectId(projectId);
    setTargetTotal("");
    setOptimizerError("");
    setOptimizerSuggestions([]);
    setExpenseRecommendations([]);
    setOptimizerEngineInfo("");
    setOptimizerBaseRatesByItem({});
    setActiveRecommendationId(null);
    setSelectedGuardrails(STANDARD_GUARDRAILS.map((item) => item.id));
    setBoqSpecContext(null);
    setBuilderSpecComments("");
    setHasSubstitutes(false);
    setSubstituteDetails("");
    
    if (!projectId) {
      setBoqItems([]);
      setPricedItems([]);
      setMarketRates([]);
      setBasicMaterialCost("");
      return;
    }

    setLoading(true);
    setBoqSpecLoading(true);
    try {
      await markProjectAsInProgress(projectId);
      await loadBoqSpecificationContext(projectId);

      const token = localStorage.getItem("token");
      const versionQuery = queryBoqVersion ? `?version=${queryBoqVersion}` : "";
      const response = await fetch(
        apiUrl(`/api/builder/projects/${projectId}/boq-items${versionQuery}`),
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (!response.ok) throw new Error("Failed to fetch BOQ items");

      const rawItems = await response.json();
      const items: BOQItem[] = Array.isArray(rawItems)
        ? rawItems.map((row: any, index: number) => ({
            id: Number(row?.id || index + 1),
            item: String(row?.item || "").trim(),
            qty: Number(row?.qty || 0),
            uom: String(row?.uom || "").trim(),
            rate: Number(row?.rate || 0),
            total: Number(row?.total || 0),
            category: String(row?.category || "Material").trim() || "Material",
            rateSource: String(row?.rateSource || row?.rate_source || "PWD"),
            lineItemOrigin:
              String(row?.line_item_origin || row?.lineItemOrigin || "architect_standard") === "architect_additional"
                ? "architect_additional"
                : String(row?.line_item_origin || row?.lineItemOrigin || "architect_standard") === "builder_added"
                ? "builder_added"
                : "architect_standard",
            stageName: row?.stageName ? String(row.stageName).trim() : null,
            heading1: row?.heading1 ? String(row.heading1).trim() : null,
            heading2: row?.heading2 ? String(row.heading2).trim() : null,
          }))
        : [];
      const loadedMarketRates = await loadMarketRatesForProject(projectId);
      setMarketRates(loadedMarketRates);
      setBoqItems(items);

      // Auto-match pricing
      autoMatchPricing(items, [...basePricing, ...pwdTemplateRates], loadedMarketRates);

      const autosaved = loadAutosavedSnapshot(projectId);
      if (autosaved) {
        setPricedItems(autosaved.pricedItems);
        setNotes(autosaved.notes);
        setBasicMaterialCost(autosaved.basicMaterialCost);
        setMarginConfig(autosaved.marginConfig);
        setTargetTotal(autosaved.targetTotal);
        setSelectedGuardrails(autosaved.selectedGuardrails);
        if (Array.isArray(autosaved.marketRates) && autosaved.marketRates.length > 0) {
          setMarketRates(autosaved.marketRates);
        }
      }
    } catch (err) {
      console.error("Fetch BOQ error:", err);
      alert(err instanceof Error ? err.message : "Failed to fetch BOQ");
    } finally {
      setLoading(false);
      setBoqSpecLoading(false);
    }
  }

  function normalizeText(value: string) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const UOM_ALIASES: Record<string, string> = {
    sqft: "sqft", sft: "sqft", "sq ft": "sqft", ft2: "sqft",
    sqm: "sqm", "sq m": "sqm", m2: "sqm",
    cft: "cft", "cu ft": "cft",
    cum: "cum", m3: "cum",
    nos: "nos", no: "nos", number: "nos", pcs: "nos", each: "nos",
    rmt: "rmt", rm: "rmt", "running meter": "rmt", lm: "rmt",
    kg: "kg", bags: "bags",
  };

  const WORD_ALIASES: Record<string, string> = {
    rcc: "reinforced concrete",
    "reinforced cement concrete": "reinforced concrete",
    "reinforced concrete cement": "reinforced concrete",
    pcc: "plain concrete",
    "plain cement concrete": "plain concrete",
    brickwork: "brick work",
    vitrified: "vitrified tiles",
    granite: "granite flooring",
    "ms steel": "steel",
    "mild steel": "steel",
    tmt: "steel",
    "tmt bar": "steel",
    opc: "cement",
    ppc: "cement",
    "m sand": "manufactured sand",
    "river sand": "sand",
    plaster: "plastering",
    paint: "painting",
    dado: "wall tiles",
  };

  function normalizeUom(uom: string): string {
    const u = normalizeText(uom);
    return UOM_ALIASES[u] ?? u;
  }

  function expandAliases(text: string): string {
    let result = text;
    for (const [alias, canonical] of Object.entries(WORD_ALIASES)) {
      result = result.replace(new RegExp(`\\b${alias}\\b`, "g"), canonical);
    }
    return result;
  }

  function tokenScore(a: string, b: string): number {
    const tokensA = new Set(expandAliases(a).split(" ").filter(Boolean));
    const tokensB = new Set(expandAliases(b).split(" ").filter(Boolean));
    if (tokensA.size === 0 || tokensB.size === 0) return 0;
    let intersect = 0;
    tokensA.forEach((t) => { if (tokensB.has(t)) intersect++; });
    return intersect / Math.min(tokensA.size, tokensB.size);
  }

  function resolveRateLabel(source: string) {
    const s = normalizeText(source);
    if (!s) return "Scraped";
    if (s === "admin") return "Admin Price";
    if (s === "dealer_avg" || s.includes("dealer")) return "Dealer Avg";
    if (s.includes("pwd")) return "PWD";
    return "Scraped";
  }

  function derivePwdStageBreakdown(sourceItems: BOQItem[]): StageBreakdown[] {
    const stageMap = new Map<string, number>();

    sourceItems.forEach((row) => {
      const qty = Number(row.qty || 0);
      if (!Number.isFinite(qty) || qty <= 0) return;

      const name = normalizeText(row.item || "");
      if (!name) return;

      const matchedRules = pwdStageRules.filter((rule) =>
        rule.match.some((token) => name.includes(token))
      );

      if (!matchedRules.length) return;

      matchedRules.forEach((rule) => {
        rule.materials.forEach((material) => {
          const derivedQty = qty * material.factor;
          if (!Number.isFinite(derivedQty) || derivedQty <= 0) return;
          const key = `${rule.stageId}|${material.material}|${material.uom}`;
          stageMap.set(key, (stageMap.get(key) || 0) + derivedQty);
        });
      });
    });

    return PWD_STAGE_ORDER.map((stage) => {
      const materials: StageMaterialRow[] = [];
      stageMap.forEach((quantity, key) => {
        const [stageId, material, uom] = key.split("|");
        if (stageId === stage.id) {
          materials.push({
            material,
            uom,
            quantity: Number(quantity.toFixed(2)),
          });
        }
      });

      materials.sort((a, b) => b.quantity - a.quantity || a.material.localeCompare(b.material));
      return {
        id: stage.id,
        label: stage.label,
        materials,
      };
    });
  }

  function findBestMatch<T extends { item?: string; materialName?: string; uom?: string; unit?: string }>(
    itemName: string,
    itemUom: string,
    source: T[]
  ) {
    const normName = normalizeText(itemName);
    const normUom = normalizeUom(itemUom);

    // 1. Exact name + UOM
    let match = source.find((entry) => {
      const n = normalizeText((entry as any).item || (entry as any).materialName || "");
      const u = normalizeUom((entry as any).uom || (entry as any).unit || "");
      return n === normName && (!normUom || u === normUom || !u);
    });

    // 2. Exact name only
    if (!match) {
      match = source.find((entry) => {
        const n = normalizeText((entry as any).item || (entry as any).materialName || "");
        return n === normName;
      });
    }

    // 3. Substring
    if (!match) {
      match = source.find((entry) => {
        const n = normalizeText((entry as any).item || (entry as any).materialName || "");
        return normName.includes(n) || n.includes(normName);
      });
    }

    // 4. Token overlap score >= 0.5
    if (!match) {
      let bestScore = 0.5;
      let bestEntry: T | null = null;
      source.forEach((entry) => {
        const n = normalizeText((entry as any).item || (entry as any).materialName || "");
        const score = tokenScore(normName, n);
        if (score > bestScore) {
          bestScore = score;
          bestEntry = entry;
        }
      });
      if (bestEntry) match = bestEntry;
    }

    return match || null;
  }

  async function loadMarketRatesForProject(projectId: string): Promise<MarketRateItem[]> {
    const project = projects.find((entry) => entry.id === projectId);
    const siteAddress = String(project?.site_address || "").trim();

    if (!siteAddress) {
      return [];
    }

    try {
      const [districtsRes, categoriesRes] = await Promise.all([
        fetch(apiUrl("/api/prices/districts")),
        fetch(apiUrl("/api/prices/categories")),
      ]);

      if (!districtsRes.ok || !categoriesRes.ok) {
        return [];
      }

      const districts = await districtsRes.json();
      const categories = await categoriesRes.json();

      const normalizedSite = normalizeText(siteAddress);
      const district = (districts || []).find((entry: any) =>
        normalizedSite.includes(normalizeText(String(entry?.name || "")))
      );

      if (!district?.id) {
        return [];
      }

      const categoryNames = (categories || []).map((entry: any) => String(entry?.name || "")).filter(Boolean);
      const rows: MarketRateItem[] = [];

      await Promise.all(
        categoryNames.map(async (categoryName: string) => {
          const response = await fetch(
            apiUrl(`/api/prices/district/${district.id}?category=${encodeURIComponent(categoryName)}&hierarchy=true`)
          );
          if (!response.ok) return;
          const data = await response.json();
          const prices = Array.isArray(data?.prices) ? data.prices : [];

          prices.forEach((entry: any) => {
            const price = Number(entry?.price || 0);
            if (!Number.isFinite(price) || price <= 0) return;
            rows.push({
              materialName: String(entry?.materialName || "").trim(),
              brandName: entry?.brandName ? String(entry.brandName).trim() : null,
              unit: String(entry?.unit || "").trim(),
              price,
              source: String(entry?.source || "scraped").trim(),
            });
          });
        })
      );

      return rows;
    } catch {
      return [];
    }
  }

  function autoMatchPricing(
    items: BOQItem[],
    pricingSource: BasePriceItem[] = [...basePricing, ...pwdTemplateRates],
    marketSource: MarketRateItem[] = marketRates
  ) {
    const matched = items.map((item) => {
      const pwdRate = Number(item.rate || 0);
      const manualMatch = findBestMatch(item.item, item.uom, pricingSource);
      const marketMatch = pwdRate > 0 ? null : manualMatch ? null : findBestMatch(item.item, item.uom, marketSource);

      let rate = 0;
      let category = "Material";
      let rateSource = "PWD";

      if (pwdRate > 0) {
        rate = pwdRate;
        category = item.category || "Material";
        rateSource = "PWD";
      } else if (manualMatch) {
        rate = Number((manualMatch as BasePriceItem).rate || 0);
        category = (manualMatch as BasePriceItem).category || "Material";
        rateSource =
          (manualMatch as BasePriceItem).sourceType === "pwd_template"
            ? "PWD Template"
            : "Base Pricing Override";
      } else if (marketMatch) {
        rate = Number((marketMatch as MarketRateItem).price || 0);
        rateSource = resolveRateLabel((marketMatch as MarketRateItem).source || "scraped");
      }

      const total = item.qty * rate;

      return {
        ...item,
        rate,
        total,
        category,
        rateSource,
      };
    });

    setPricedItems(matched);
  }

  function handleRateChange(index: number, newRate: number) {
    const updated = [...pricedItems];
    updated[index].rate = newRate;
    updated[index].total = updated[index].qty * newRate;
    updated[index].rateSource = "Manual Override";
    setPricedItems(updated);
  }

  function focusNextRateInput(currentItemId: number) {
    const currentIndex = pricedItems.findIndex((item) => item.id === currentItemId);
    if (currentIndex === -1) {
      return;
    }

    const nextItem = pricedItems[currentIndex + 1];
    if (!nextItem) {
      return;
    }

    const nextInput = rateInputRefs.current[nextItem.id];
    if (nextInput) {
      nextInput.focus();
      nextInput.select();
    }
  }

  function handleRateInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>, currentItemId: number) {
    if (event.key !== "Enter") {
      return;
    }

    event.preventDefault();
    focusNextRateInput(currentItemId);
  }

  function addBuilderLineItem() {
    setPricedItems((prev) => [...prev, createBuilderAddedRow()]);
  }

  function createBuilderAddedRow(meta?: {
    stageName?: string | null;
    heading1?: string | null;
    heading2?: string | null;
  }): BOQItem {
    return {
      id: Date.now() + Math.floor(Math.random() * 1000),
      item: "",
      qty: 1,
      uom: "Nos",
      rate: 0,
      total: 0,
      category: "Material",
      rateSource: "Builder Added Item",
      lineItemOrigin: "builder_added",
      stageName: meta?.stageName ?? null,
      heading1: meta?.heading1 ?? null,
      heading2: meta?.heading2 ?? null,
    };
  }

  function insertBuilderLineItemAt(
    insertIdx: number,
    meta?: { stageName?: string | null; heading1?: string | null; heading2?: string | null }
  ) {
    const newRow = createBuilderAddedRow(meta);
    const clampedIdx = Math.max(0, insertIdx);
    setPricedItems((prev) => {
      const next = [...prev];
      next.splice(Math.min(clampedIdx, next.length), 0, newRow);
      return next;
    });
    setHoveredInsertKey(null);
    setRecentlyInsertedIdx(clampedIdx);
    window.setTimeout(() => {
      setRecentlyInsertedIdx((curr) => (curr === clampedIdx ? null : curr));
    }, 1500);
  }

  function removeBuilderLineItem(index: number) {
    setPricedItems((prev) => prev.filter((_, idx) => idx !== index));
  }

  function updateBuilderLineItemField(
    index: number,
    field: "item" | "qty" | "uom" | "rate" | "category",
    value: string | number
  ) {
    setPricedItems((prev) => {
      const next = [...prev];
      const current = next[index];
      if (!current || current.lineItemOrigin !== "builder_added") {
        return prev;
      }

      if (field === "item" || field === "uom" || field === "category") {
        (next[index] as any)[field] = String(value);
      } else {
        const parsed = Number(value);
        (next[index] as any)[field] = Number.isFinite(parsed) ? Math.max(parsed, 0) : 0;
      }

      next[index] = {
        ...next[index],
        total: Number((Number(next[index].qty || 0) * Number(next[index].rate || 0)).toFixed(2)),
      };

      return next;
    });
  }

  function handleMarketRateChange(index: number, newRate: number) {
    const safeRate = Number.isFinite(newRate) && newRate >= 0 ? newRate : 0;
    const updatedMarketRates = [...marketRates];
    const current = updatedMarketRates[index];

    if (!current) {
      return;
    }

    updatedMarketRates[index] = {
      ...current,
      price: safeRate,
      source: "manual",
    };

    setMarketRates(updatedMarketRates);

    // Keep BOQ rows synced only when they were previously using scraped market rates.
    setPricedItems((prev) =>
      prev.map((item) => {
        const currentSource = normalizeText(item.rateSource || "");
        if (!currentSource.includes("scraped")) {
          return item;
        }

        const match = findBestMatch(item.item, item.uom, updatedMarketRates);
        if (!match) {
          return item;
        }

        const nextRate = Number((match as MarketRateItem).price || 0);
        return {
          ...item,
          rate: nextRate,
          total: Number((item.qty * nextRate).toFixed(2)),
          rateSource: resolveRateLabel((match as MarketRateItem).source || "manual"),
        };
      })
    );
  }

  function handleMarketBrandChange(index: number, nextBrand: string) {
    setMarketRates((prev) =>
      prev.map((entry, idx) =>
        idx === index
          ? {
              ...entry,
              brandName: nextBrand,
              source: entry.source === "manual" ? "manual" : entry.source || "manual",
            }
          : entry
      )
    );
  }

  async function handleGenerateSuggestions() {
    if (!selectedProjectId) {
      setOptimizerError("Select a project first");
      return;
    }

    const parsedTarget = Number(targetTotal);
    const hasZeroRateItems = pricedItems.some((item) => Number(item.rate || 0) <= 0);
    const effectiveTarget =
      Number.isFinite(parsedTarget) && parsedTarget > 0
        ? parsedTarget
        : hasZeroRateItems
          ? Math.max(Number(totals.grandTotal || 0), 1)
          : NaN;

    if (!Number.isFinite(effectiveTarget) || effectiveTarget <= 0) {
      setOptimizerError("Enter a valid target total");
      return;
    }

    if ((!Number.isFinite(parsedTarget) || parsedTarget <= 0) && hasZeroRateItems) {
      setTargetTotal(effectiveTarget.toFixed(2));
    }

    if (selectedGuardrails.length === 0) {
      setOptimizerError("Please select at least one guardrail before requesting AI suggestions");
      return;
    }

    setOptimizerLoading(true);
    setOptimizerError("");
    setOptimizerEngineInfo("");
    setActiveRecommendationId(null);
    try {
      const token = localStorage.getItem("token");
      const selectedProject = projects.find((project) => project.id === selectedProjectId);
      const response = await fetch(
        apiUrl(`/api/builder/projects/${selectedProjectId}/optimize-target`),
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            targetTotal: effectiveTarget,
            pricedItems,
            marginConfig,
            hardFail: false,
            selectedGuardrails,
            projectContext: {
              siteAddress: selectedProject?.site_address || "",
            },
          }),
        }
      );

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || "Failed to generate suggestions");
      }

      const suggestions = Array.isArray(data.suggestions)
        ? (data.suggestions as OptimizerSuggestion[])
        : [];
      const expenses = Array.isArray(data.expenseRecommendations)
        ? (data.expenseRecommendations as ExpenseRecommendation[])
        : [];

      const baseRates = pricedItems.reduce<Record<number, number>>((acc, item) => {
        acc[item.id] = Number(item.rate || 0);
        return acc;
      }, {});

      setOptimizerBaseRatesByItem(baseRates);
      setOptimizerSuggestions(suggestions);
      setExpenseRecommendations(
        expenses.map((item) => ({
          ...item,
          head: item.head === "machinery" ? "machinery" : "labor",
          decision: undefined,
        }))
      );

      const engine = String(data?.suggestionEngine || "heuristic").toUpperCase();
      const llmConfigured = Boolean(data?.llmConfigured);
      const llmAttempted = Boolean(data?.llmAttempted);
      const llmUsed = Boolean(data?.llmUsed);
      const failureReason = String(data?.llmFailureReason || "");
      const model = llmConfigured && llmAttempted && data?.llmModel ? ` (${String(data.llmModel)})` : "";
      const usedLabel = llmUsed ? "LLM used" : "Fallback rules used";

      if (!llmConfigured && failureReason === "missing_api_key") {
        setOptimizerEngineInfo(
          "Engine: HEURISTIC • Fallback rules used • LLM disabled (missing API key). Set GEMINI_API_KEY in backend .env to enable LLM recommendations."
        );
      } else {
        const diagnostics = [
          `attempted=${llmAttempted}`,
          `configured=${llmConfigured}`,
          `candidates=${Number(data?.llmCandidateCount || 0)}`,
          `returned=${Number(data?.llmSuggestionCount || 0)}`,
        ];
        if (failureReason) {
          diagnostics.push(`reason=${failureReason}`);
        }

        setOptimizerEngineInfo(
          `Engine: ${engine}${model} • ${usedLabel} • ${diagnostics.join(" • ")}`
        );
      }
    } catch (err) {
      setOptimizerError(err instanceof Error ? err.message : "Failed to generate suggestions");
    } finally {
      setOptimizerLoading(false);
    }
  }

  function handleSuggestionDecision(
    suggestionId: string,
    decision: "accepted" | "declined"
  ) {
    const suggestion = optimizerSuggestions.find((s) => s.suggestionId === suggestionId);
    if (!suggestion || suggestion.blocked) {
      return;
    }

    if (decision === "accepted") {
      setPricedItems((prev) =>
        prev.map((item) => {
          if (item.id !== suggestion.boqItemId) {
            return item;
          }
          const newRate = Number(suggestion.newRate || 0);
          return {
            ...item,
            rate: newRate,
            total: Number((item.qty * newRate).toFixed(2)),
          };
        })
      );

      setOptimizerSuggestions((prev) =>
        prev.map((s) => {
          if (s.boqItemId !== suggestion.boqItemId) {
            return s;
          }

          if (s.suggestionId === suggestionId) {
            return { ...s, decision: "accepted" };
          }

          return { ...s, decision: undefined };
        })
      );
      return;
    }

    if (suggestion.decision === "accepted") {
      const baseRate = Number(optimizerBaseRatesByItem[suggestion.boqItemId]);
      if (Number.isFinite(baseRate) && baseRate >= 0) {
        setPricedItems((prev) =>
          prev.map((item) => {
            if (item.id !== suggestion.boqItemId) {
              return item;
            }

            return {
              ...item,
              rate: baseRate,
              total: Number((item.qty * baseRate).toFixed(2)),
            };
          })
        );
      }
    }

    setOptimizerSuggestions((prev) =>
      prev.map((s) =>
        s.suggestionId === suggestionId
          ? { ...s, decision: "declined" }
          : s
      )
    );
  }

  function handleAcceptAllLlmSuggestions() {
    const actionableLlmSuggestions = optimizerSuggestions.filter(
      (suggestion) => suggestion.source === "llm" && !suggestion.blocked
    );

    if (actionableLlmSuggestions.length === 0) {
      return;
    }

    const bestSuggestionByItem = new Map<number, OptimizerSuggestion>();
    actionableLlmSuggestions.forEach((suggestion) => {
      const existing = bestSuggestionByItem.get(suggestion.boqItemId);
      if (!existing) {
        bestSuggestionByItem.set(suggestion.boqItemId, suggestion);
        return;
      }

      const existingPriorityRank = getPriorityRank(existing.priority);
      const nextPriorityRank = getPriorityRank(suggestion.priority);

      if (
        nextPriorityRank < existingPriorityRank ||
        (nextPriorityRank === existingPriorityRank && suggestion.confidence > existing.confidence)
      ) {
        bestSuggestionByItem.set(suggestion.boqItemId, suggestion);
      }
    });

    const acceptedIds = new Set(
      Array.from(bestSuggestionByItem.values()).map((suggestion) => suggestion.suggestionId)
    );
    const acceptedItemIds = new Set(Array.from(bestSuggestionByItem.keys()));

    setPricedItems((prev) =>
      prev.map((item) => {
        const selected = bestSuggestionByItem.get(item.id);
        if (!selected) {
          return item;
        }

        const newRate = Number(selected.newRate || 0);
        return {
          ...item,
          rate: newRate,
          total: Number((item.qty * newRate).toFixed(2)),
        };
      })
    );

    setOptimizerSuggestions((prev) =>
      prev.map((suggestion) => {
        if (!acceptedItemIds.has(suggestion.boqItemId)) {
          return suggestion;
        }

        if (acceptedIds.has(suggestion.suggestionId)) {
          return { ...suggestion, decision: "accepted" };
        }

        if (suggestion.source === "llm" && !suggestion.blocked) {
          return { ...suggestion, decision: undefined };
        }

        return suggestion;
      })
    );
  }

  function handleGuardrailToggle(guardrailId: string) {
    setSelectedGuardrails((prev) =>
      prev.includes(guardrailId)
        ? prev.filter((id) => id !== guardrailId)
        : [...prev, guardrailId]
    );
  }

  function applyExpenseRecommendation(head: "labor" | "machinery", mode: "increase" | "decrease" | "base") {
    const recommendation = expenseRecommendations.find((item) => item.head === head);
    if (!recommendation) return;

    const multiplier = mode === "increase" ? 1.1 : mode === "decrease" ? 0.9 : 1;
    const adjustedAmount = Number((Number(recommendation.suggestedAmount || 0) * multiplier).toFixed(2));
    if (!Number.isFinite(adjustedAmount) || adjustedAmount <= 0) return;

    const syntheticId = head === "labor" ? 900000001 : 900000002;
    const lineItem: BOQItem = {
      id: syntheticId,
      item: head === "labor" ? "Recommended Labour Expense" : "Recommended Machinery Expense",
      qty: 1,
      uom: "LS",
      rate: adjustedAmount,
      total: adjustedAmount,
      category: head === "labor" ? "Labour" : "Machinery",
    };

    setPricedItems((prev) => {
      const idx = prev.findIndex((item) => item.id === syntheticId);
      if (idx >= 0) {
        const clone = [...prev];
        clone[idx] = lineItem;
        return clone;
      }
      return [...prev, lineItem];
    });

    setExpenseRecommendations((prev) =>
      prev.map((item) => (item.head === head ? { ...item, decision: mode } : item))
    );
  }

  function ignoreExpenseRecommendation(head: "labor" | "machinery") {
    const syntheticId = head === "labor" ? 900000001 : 900000002;
    const zeroLineItem: BOQItem = {
      id: syntheticId,
      item: head === "labor" ? "Recommended Labour Expense" : "Recommended Machinery Expense",
      qty: 1,
      uom: "LS",
      rate: 0,
      total: 0,
      category: head === "labor" ? "Labour" : "Machinery",
    };

    setPricedItems((prev) => {
      const idx = prev.findIndex((item) => item.id === syntheticId);
      if (idx >= 0) {
        const clone = [...prev];
        clone[idx] = zeroLineItem;
        return clone;
      }
      return [...prev, zeroLineItem];
    });

    setExpenseRecommendations((prev) =>
      prev.map((item) => (item.head === head ? { ...item, decision: "ignored" } : item))
    );
  }

  const hasArchitectGuidance = Boolean(
    boqSpecContext &&
      (boqSpecContext.materialSpecification.trim() ||
        boqSpecContext.brandGuidance.trim() ||
        boqSpecContext.specDocumentUrl.trim())
  );
  const needsSpecConfirmation = hasArchitectGuidance && !boqSpecContext?.confirmation;

  async function handleSubmit() {
    if (!selectedProjectId) {
      alert("Please select a project");
      return;
    }

    if (needsSpecConfirmation) {
      alert(
        "Please complete the Architect Material Specification Review and save your confirmation before submitting the estimate."
      );
      return;
    }

    const submissionTotals = calculateTotals();
    const missingExpenseHeads: string[] = [];
    if (Number(submissionTotals.laborTotal || 0) <= 0) {
      missingExpenseHeads.push("Labour");
    }
    if (Number(submissionTotals.machineryTotal || 0) <= 0) {
      missingExpenseHeads.push("Machinery");
    }

    if (missingExpenseHeads.length > 0) {
      alert(
        `Please add ${missingExpenseHeads.join(" and ")} expenses before submitting the estimate.\n\n` +
          "Update BOQ/base-pricing mappings so relevant items are categorized under Labour/Machinery with valid rates."
      );
      return;
    }

    if (pricedItems.some((item) => item.rate === 0)) {
      const confirm = window.confirm(
        "Some items have zero rate. Do you want to continue?"
      );
      if (!confirm) return;
    }

    const normalizedBasicMaterialCost = basicMaterialCost.trim() === ""
      ? null
      : Number(basicMaterialCost);

    if (
      normalizedBasicMaterialCost !== null &&
      (!Number.isFinite(normalizedBasicMaterialCost) || normalizedBasicMaterialCost < 0)
    ) {
      alert("Basic material cost must be a non-negative number");
      return;
    }

    setLoading(true);
    try {
      const token = localStorage.getItem("token");
      const response = await fetch(
        apiUrl(`/api/builder/projects/${selectedProjectId}/estimate`),
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            pricedItems,
            marginConfig,
            notes,
            basicMaterialCost: normalizedBasicMaterialCost,
            boqVersionNumber: queryBoqVersion,
          }),
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to submit estimate");
      }

      const result = await response.json();
      const informationalAlerts = Array.isArray(result?.informationalAlerts)
        ? result.informationalAlerts
        : [];
      const previousProjectIncreaseAlert = informationalAlerts.find(
        (item: any) => item?.type === "previous_project_unit_price_increase"
      );

      const informationalSuffix = previousProjectIncreaseAlert
        ? `\n\nInfo Alert (can be ignored): ${previousProjectIncreaseAlert.itemCount || 0} material rate(s) are > ${Number(previousProjectIncreaseAlert.thresholdPercent || 10).toFixed(2)}% higher than previous project (${previousProjectIncreaseAlert.previousProjectName || "previous project"}).`
        : "";

      const materialScreenPayload: SubmittedMaterialScreen = {
        projectName: selectedProject?.name || "Selected Project",
        revisionNumber: Number(result.revisionNumber || 1),
        grandTotal: Number(result.grandTotal || 0),
        stages: derivePwdStageBreakdown(pricedItems),
      };

      alert(
        `Estimate submitted successfully!\nRevision: ${result.revisionNumber}\nGrand Total: ${formatINR(result.grandTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${informationalSuffix}`
      );

      // Refresh projects to update status
      fetchProjects();
      onSubmitted?.();
      setSubmittedMaterialScreen(materialScreenPayload);
      
      // Clear form
      setSelectedProjectId("");
      setBoqItems([]);
      setPricedItems([]);
      setNotes("");
      setTargetTotal("");
      setOptimizerError("");
      setOptimizerSuggestions([]);
      setExpenseRecommendations([]);
      setOptimizerEngineInfo("");
      setOptimizerBaseRatesByItem({});
      setBasicMaterialCost("");
      setActiveRecommendationId(null);
      loadMarginConfig();

      localStorage.removeItem(autosaveKey(selectedProjectId));
    } catch (err) {
      console.error("Submit estimate error:", err);
      alert(err instanceof Error ? err.message : "Failed to submit estimate");
    } finally {
      setLoading(false);
    }
  }

  // Calculate category-wise totals with uplifts
  function calculateTotals() {
    let materialTotal = 0;
    let laborTotal = 0;
    let machineryTotal = 0;
    let otherTotal = 0;

    pricedItems.forEach((item) => {
      const cat = String(item.category || "Material").toLowerCase();
      const total = item.total || 0;

      if (cat.includes("labor") || cat.includes("labour")) {
        laborTotal += total;
      } else if (cat.includes("mach")) {
        machineryTotal += total;
      } else if (cat.includes("other")) {
        otherTotal += total;
      } else {
        materialTotal += total;
      }
    });

    // Apply uplifts to labor and machinery
    const laborWithUplift = laborTotal * (1 + marginConfig.laborUplift / 100);
    const machineryWithUplift = machineryTotal * (1 + marginConfig.machineryUplift / 100);

    const subtotalWithUplifts = materialTotal + laborWithUplift + machineryWithUplift + otherTotal;
    const grandTotal = subtotalWithUplifts * (1 + marginConfig.overallMargin / 100);

    return {
      materialTotal,
      laborTotal,
      laborWithUplift,
      machineryTotal,
      machineryWithUplift,
      otherTotal,
      subtotalWithUplifts,
      marginAmount: grandTotal - subtotalWithUplifts,
      grandTotal,
    };
  }

  const totals = calculateTotals();
  const parsedTargetTotal = Number(targetTotal || 0);
  const targetGap = Number.isFinite(parsedTargetTotal) && parsedTargetTotal > 0
    ? totals.grandTotal - parsedTargetTotal
    : null;
  const acceptedSuggestions = optimizerSuggestions.filter((s) => s.decision === "accepted" && !s.blocked);
  const acceptedImpact = acceptedSuggestions.reduce((sum, s) => sum + Number(s.totalDelta || 0), 0);
  const acceptedCount = acceptedSuggestions.length;
  const actionableLlmSuggestionCount = optimizerSuggestions.filter(
    (suggestion) => suggestion.source === "llm" && !suggestion.blocked
  ).length;
  const sortedSuggestions = [...optimizerSuggestions].sort((a, b) => {
    const priorityDiff = getPriorityRank(a.priority) - getPriorityRank(b.priority);
    if (priorityDiff !== 0) return priorityDiff;
    return Math.abs(Number(b.totalDelta || 0)) - Math.abs(Number(a.totalDelta || 0));
  });
  const zeroRateBoqItemIds = Object.keys(optimizerBaseRatesByItem)
    .map((key) => Number(key))
    .filter((id) => Number(optimizerBaseRatesByItem[id]) <= 0);
  const zeroRateTotal = zeroRateBoqItemIds.length;
  const zeroRateResolvedCount = zeroRateBoqItemIds.filter((id) => {
    const item = pricedItems.find((row) => row.id === id);
    return Number(item?.rate || 0) > 0;
  }).length;
  const llmSuggestionByBoqItem = optimizerSuggestions.reduce<Map<number, OptimizerSuggestion>>((acc, suggestion) => {
    if (suggestion.source !== "llm") {
      return acc;
    }

    const boqItem = pricedItems.find((item) => item.id === suggestion.boqItemId);
    const category = String(boqItem?.category || "").toLowerCase();
    if (category.includes("labor") || category.includes("labour") || category.includes("mach")) {
      return acc;
    }

    const existing = acc.get(suggestion.boqItemId);
    if (!existing) {
      acc.set(suggestion.boqItemId, suggestion);
      return acc;
    }

    const existingPriority = getPriorityRank(existing.priority);
    const nextPriority = getPriorityRank(suggestion.priority);
    if (nextPriority < existingPriority || (nextPriority === existingPriority && suggestion.confidence > existing.confidence)) {
      acc.set(suggestion.boqItemId, suggestion);
    }

    return acc;
  }, new Map<number, OptimizerSuggestion>());

  const activeRecommendation = activeRecommendationId
    ? optimizerSuggestions.find((suggestion) => suggestion.suggestionId === activeRecommendationId) || null
    : null;

  useEffect(() => {
    if (!activeRecommendationId) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveRecommendationId(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeRecommendationId]);

  const laborMarginAmount = totals.laborWithUplift - totals.laborTotal;
  const machineryMarginAmount = totals.machineryWithUplift - totals.machineryTotal;
  const builderBomRows = useMemo(
    () => deriveBomFromBoqItems(boqItems.length > 0 ? boqItems : pricedItems),
    [boqItems, pricedItems]
  );

  const renderCostBreakdownPanel = () => {
    if (isFloatingBreakdownCollapsed) {
      return (
        <div className="panel overflow-hidden shadow-[0_10px_28px_rgba(15,23,42,0.18)]">
          <div className="flex flex-wrap items-center justify-between gap-4 bg-[#1e293b] px-5 py-3.5 text-white border-b-2 border-[#f97316]">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#cbd5e1]">
                  Live Calculation
                </div>
                <h3 className="text-sm font-bold text-white">Cost Summary</h3>
              </div>
              <div className="hidden sm:block h-8 w-px bg-white/15" />
              <div className="flex items-baseline gap-2.5">
                <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#cbd5e1]">
                  Grand Total
                </span>
                <span className="text-xl font-extrabold tabular-mono text-white">
                  {formatINR(totals.grandTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {builderBomRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowBuilderBom(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
                >
                  <Package size={13} /> Read-Only BOM ({builderBomRows.length})
                </button>
              )}
              <button
                type="button"
                onClick={handleSubmit}
                disabled={loading || isUiLocked}
                aria-disabled={needsSpecConfirmation}
                title={needsSpecConfirmation ? "Complete Architect Material Specification Review first" : undefined}
                className={`posh-btn-olive !min-h-[36px] text-xs disabled:opacity-50 disabled:cursor-not-allowed ${
                  needsSpecConfirmation ? "!opacity-50 !cursor-not-allowed" : ""
                }`}
              >
                {loading ? "Submitting..." : isUiLocked ? "AI Processing..." : "Submit Estimation"}
              </button>
              <button
                type="button"
                onClick={() => setIsFloatingBreakdownCollapsed(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#555d37] hover:border-transparent"
              >
                Expand <ChevronDown size={14} />
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="panel overflow-hidden">
        <div className="flex items-center justify-between gap-2 bg-[#1e293b] px-4 py-3 text-white border-b-2 border-[#f97316]">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#cbd5e1]">
              Live Calculation
            </div>
            <h3 className="text-sm font-bold text-white">Cost Summary</h3>
          </div>
          <button
            type="button"
            onClick={() => setIsFloatingBreakdownCollapsed(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#A8AE8A] hover:border-transparent"
          >
            Collapse <ChevronUp size={14} />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="space-y-2.5 text-[13.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748b] font-medium">Material</span>
              <span className="tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                {formatINR(totals.materialTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748b] font-medium">Labour Rate</span>
              <span className="tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                {formatINR(totals.laborTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="flex flex-wrap items-center text-[#1e293b] font-medium">
                Labour Margin ({marginConfig.laborUplift}%)
                {renderInlineAdjuster("laborUplift", "laborUplift", marginConfig.laborUplift)}
              </span>
              <span className="tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                {formatINR(laborMarginAmount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748b] font-medium">Machinery Rate</span>
              <span className="tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                {formatINR(totals.machineryTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="flex flex-wrap items-center text-[#1e293b] font-medium">
                Machinery Margin ({marginConfig.machineryUplift}%)
                {renderInlineAdjuster("machineryUplift", "machineryUplift", marginConfig.machineryUplift)}
              </span>
              <span className="tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                {formatINR(machineryMarginAmount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748b] font-medium">Other</span>
              <span className="tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                {formatINR(totals.otherTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="border-t border-[#1e293b]/10 pt-2.5 flex items-center justify-between gap-2">
              <span className="font-semibold text-[#1e293b]">Subtotal (adjusted)</span>
              <span className="tabular-mono font-bold text-[#1e293b] whitespace-nowrap">
                {formatINR(totals.subtotalWithUplifts, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="flex flex-wrap items-center text-[#1e293b] font-medium">
                Overall Margin ({marginConfig.overallMargin}%)
                {renderInlineAdjuster("overallMargin", "overallMargin", marginConfig.overallMargin)}
              </span>
              <span className="tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                {formatINR(totals.marginAmount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="rounded-xl bg-[#f1f5f9] border border-[#1e293b]/10 px-3 py-2.5 mt-1">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                Grand Total
              </div>
              <div className="mt-0.5 text-2xl font-extrabold tabular-mono text-[#1e293b] break-words">
                {formatINR(totals.grandTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={loading || isUiLocked}
            aria-disabled={needsSpecConfirmation}
            title={needsSpecConfirmation ? "Complete Architect Material Specification Review first" : undefined}
            className={`posh-btn-olive w-full disabled:opacity-50 disabled:cursor-not-allowed ${
              needsSpecConfirmation ? "!opacity-50 !cursor-not-allowed" : ""
            }`}
          >
            {loading ? "Submitting..." : isUiLocked ? "AI Processing..." : "Submit Estimation"}
          </button>
        </div>
      </div>
    );
  };

  const zeroRateItemCount = pricedItems.filter((item) => Number(item.rate || 0) <= 0).length;

  if (submittedMaterialScreen) {
    return (
      <div className="builder-theme space-y-4">
        <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
              PlanOHub.in · Estimate Submitted
            </div>
            <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
              PWD Basic Material Requirement
            </h1>
            <p className="mt-1.5 text-sm font-medium text-[#64748b]">
              {submittedMaterialScreen.projectName} · Revision {submittedMaterialScreen.revisionNumber} ·{" "}
              <span className="font-bold text-[#1e293b] tabular-mono">
                {formatINR(submittedMaterialScreen.grandTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              className="posh-btn-ghost"
              onClick={() => navigate("/builder/submit")}
            >
              <FileSpreadsheet size={15} />
              View Submissions
            </button>
            <button
              type="button"
              className="posh-btn-charcoal"
              onClick={() => setSubmittedMaterialScreen(null)}
            >
              Create Another Estimate
            </button>
            <button
              type="button"
              className="posh-btn-olive"
              onClick={() => navigate("/builder")}
            >
              <ArrowLeft size={15} />
              Back to Dashboard
            </button>
          </div>
        </div>

        <div className="panel p-4 sm:p-5">
          <p className="text-sm font-medium text-[#64748b]">
            Stage-wise material quantities below are derived using PWD-style item-to-material factors from your submitted BOQ lines.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4">
          {submittedMaterialScreen.stages.map((stage) => (
            <div key={stage.id} className="panel overflow-hidden">
              <div className="border-b border-[#1e293b]/10 border-l-4 border-l-[#A8AE8A] bg-[#f8fafc] px-5 py-3 text-sm font-bold text-[#1e293b]">
                {stage.label}
              </div>
              <div className="p-4">
                <TableWrapper freezeHeader freezeFirstColumn={false} stickyHeaderTop={0} style={{ marginBottom: 0 }}>
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        <th className="px-4 py-3">Material</th>
                        <th className="px-4 py-3">UOM</th>
                        <th className="num-header px-4 py-3">Quantity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stage.materials.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="px-4 py-6 text-center text-sm text-[#64748b]">
                            No derived material quantities for this stage from current BOQ items.
                          </td>
                        </tr>
                      ) : (
                        stage.materials.map((row, idx) => (
                          <tr
                            key={`${stage.id}-${row.material}-${idx}`}
                            className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}
                          >
                            <td className="px-4 py-3 font-medium text-[#1e293b]">{row.material}</td>
                            <td className="px-4 py-3 text-[#64748b]">{row.uom}</td>
                            <td className="num-cell px-4 py-3 font-semibold text-[#1e293b] whitespace-nowrap">
                              {row.quantity.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </TableWrapper>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="builder-theme space-y-4">
      {/* Workspace Hero Panel */}
      {!embedded ? (
        <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
              PlanOHub.in · Builder Workspace
            </div>
            <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b] break-words">
              {pageHeading}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
              Review architect specifications, price validated BOQ items, adjust margins, and submit your tender.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              className="posh-btn-charcoal"
              onClick={() => navigate("/builder/base-pricing")}
            >
              <Package size={15} />
              Base Pricing
            </button>
            <button
              type="button"
              className="posh-btn-ghost"
              onClick={() => navigate("/builder/submit")}
            >
              <FileSpreadsheet size={15} />
              View Submissions
            </button>
          </div>
        </div>
      ) : (
        <div className="panel p-5">
          <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b] break-words">
            {pageHeading}
          </h2>
          {selectedProject ? (
            <p className="mt-1 text-sm font-medium text-[#64748b]">
              Selected project: {projectLabel(selectedProject)} ({selectedProject.site_address || "No location"})
            </p>
          ) : (
            <p className="mt-1 text-sm font-medium text-[#64748b]">
              Select a project from the dashboard status board below.
            </p>
          )}
        </div>
      )}

      {/* Project Selection Panel */}
      <div className="panel p-5 sm:p-6 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex-1 min-w-0 space-y-1.5">
            <label htmlFor="abp-project-select" className="block text-[13px] font-semibold text-[#1e293b]">
              Select Project
            </label>
            <select
              id="abp-project-select"
              value={selectedProjectId}
              onChange={(e) => handleProjectChange(e.target.value)}
              disabled={isUiLocked}
              className="posh-input"
            >
              <option value="">-- Select a Project --</option>
              {projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {projectLabel(proj)} - {proj.site_address}
                  {proj.estimate_status ? ` (${proj.estimate_status})` : ""}
                </option>
              ))}
            </select>
          </div>

          {selectedProject ? (
            <div className="flex flex-wrap items-center gap-2">
              {selectedProject.estimate_status ? (
                <StatusPill variant="accent">{selectedProject.estimate_status}</StatusPill>
              ) : (
                <StatusPill variant="neutral">Invited</StatusPill>
              )}
              <StatusPill variant="neutral">{pricedItems.length} line items</StatusPill>
              {zeroRateItemCount > 0 ? (
                <StatusPill variant="warning">{zeroRateItemCount} zero-rate</StatusPill>
              ) : pricedItems.length > 0 ? (
                <StatusPill variant="success">All priced</StatusPill>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {loading && (
        <div className="panel p-8 text-center text-sm font-medium text-[#64748b]">
          Loading project BOQ and rates...
        </div>
      )}

      {!loading && pricedItems.length > 0 && (
        <>
          {/* Architect Material Specification Review */}
          {(boqSpecLoading || boqSpecContext) && (
            <div className="panel border-l-4 border-l-[#f97316] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e293b]/10 pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
                    <ShieldCheck size={16} />
                  </span>
                  <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                    Architect Material Specification Review
                  </h2>
                </div>
                {boqSpecContext ? (
                  <StatusPill variant="neutral">BOQ v{boqSpecContext.boqVersionNumber}</StatusPill>
                ) : null}
              </div>

              {boqSpecLoading ? (
                <p className="text-sm font-medium text-[#64748b]">Loading architect guidance...</p>
              ) : boqSpecContext ? (
                <div className="space-y-4 text-sm text-[#1e293b]">
                  {boqGuidanceRows.length > 0 ? (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                        Material Sheet Specification
                      </div>
                      <TableWrapper freezeHeader freezeFirstColumn={false} stickyHeaderTop={0} style={{ marginBottom: 0 }}>
                        <table className="w-full min-w-[600px] text-sm">
                          <thead>
                            <tr>
                              <th className="px-4 py-3">Material</th>
                              <th className="px-4 py-3">Brand</th>
                              <th className="px-4 py-3">UOM</th>
                              <th className="px-4 py-3">Comments</th>
                            </tr>
                          </thead>
                          <tbody>
                            {boqGuidanceRows.map((row, index) => (
                              <tr
                                key={`${row.material || "guidance"}-${index}`}
                                className={index % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}
                              >
                                <td className="px-4 py-3 font-medium text-[#1e293b]">{row.material || "-"}</td>
                                <td className="px-4 py-3 text-[#1e293b]">{row.brand || "-"}</td>
                                <td className="px-4 py-3 text-[#64748b]">{row.uom || "-"}</td>
                                <td className="px-4 py-3 text-[#1e293b] leading-relaxed">{row.comments || "-"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </TableWrapper>
                    </div>
                  ) : boqSpecContext.materialSpecification ? (
                    <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 whitespace-pre-wrap">
                      <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b] mb-1">
                        Material Sheet Specification
                      </div>
                      <div className="text-sm leading-relaxed text-[#1e293b]">
                        {boqSpecContext.materialSpecification}
                      </div>
                    </div>
                  ) : null}

                  {boqSpecContext.brandGuidance || boqGuidanceRows.some((row) => row.brand) ? (
                    <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 whitespace-pre-wrap">
                      <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b] mb-1">
                        Brand Guidance
                      </div>
                      <div className="text-sm leading-relaxed text-[#1e293b]">
                        {boqSpecContext.brandGuidance ||
                          boqGuidanceRows.map((row) => row.brand).filter(Boolean).join(", ")}
                      </div>
                    </div>
                  ) : null}

                  {boqSpecContext.specDocumentUrl ? (
                    <div className="text-sm">
                      <span className="font-semibold text-[#1e293b]">Specification Sheet: </span>
                      <a
                        href={boqSpecContext.specDocumentUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-[#1e293b] underline decoration-[#A8AE8A] underline-offset-2 hover:text-[#788054] break-all"
                      >
                        {boqSpecContext.specDocumentUrl}
                      </a>
                    </div>
                  ) : null}

                  {boqSpecContext.materialSpecification ||
                  boqSpecContext.brandGuidance ||
                  boqSpecContext.specDocumentUrl ? (
                    <div className="space-y-3 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4">
                      <div className="space-y-1.5">
                        <label htmlFor="abp-confirm-msg" className="block text-[13px] font-semibold text-[#1e293b]">
                          Confirmation Message<span className="ml-0.5 text-red-600">*</span>
                        </label>
                        <textarea
                          id="abp-confirm-msg"
                          value={confirmationMessage}
                          onChange={(e) => setConfirmationMessage(e.target.value)}
                          placeholder="Confirmation message"
                          disabled={isUiLocked || savingBoqSpecConfirmation}
                          className="posh-input min-h-[72px] py-2.5 resize-y"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="abp-spec-comments" className="block text-[13px] font-semibold text-[#1e293b]">
                          Comments to Architect
                        </label>
                        <textarea
                          id="abp-spec-comments"
                          value={builderSpecComments}
                          onChange={(e) => setBuilderSpecComments(e.target.value)}
                          placeholder="Substitutes or alternate options considered"
                          disabled={isUiLocked || savingBoqSpecConfirmation}
                          className="posh-input min-h-[76px] py-2.5 resize-y"
                        />
                      </div>

                      <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-[#1e293b]">
                        <input
                          type="checkbox"
                          className="h-4 w-4 shrink-0"
                          checked={hasSubstitutes}
                          onChange={(e) => setHasSubstitutes(e.target.checked)}
                          disabled={isUiLocked || savingBoqSpecConfirmation}
                        />
                        <span>I considered substitutes / alternate options</span>
                      </label>

                      {hasSubstitutes ? (
                        <div className="space-y-1.5">
                          <label htmlFor="abp-sub-details" className="block text-[13px] font-semibold text-[#1e293b]">
                            Substitute Details
                          </label>
                          <textarea
                            id="abp-sub-details"
                            value={substituteDetails}
                            onChange={(e) => setSubstituteDetails(e.target.value)}
                            placeholder="Describe alternate brand, grade, or specification"
                            disabled={isUiLocked || savingBoqSpecConfirmation}
                            className="posh-input min-h-[68px] py-2.5 resize-y"
                          />
                        </div>
                      ) : null}

                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={confirmBoqSpecificationReview}
                          disabled={isUiLocked || savingBoqSpecConfirmation}
                          className="posh-btn-charcoal disabled:opacity-50"
                        >
                          <ClipboardCheck size={15} />
                          {savingBoqSpecConfirmation ? (
                            "Saving..."
                          ) : (
                            <span>
                              Confirm Specification Review<span className="ml-0.5 text-red-400" aria-hidden="true">*</span>
                            </span>
                          )}
                        </button>
                        {boqSpecContext.confirmation ? (
                          <StatusPill variant="success">
                            <CheckCircle2 size={12} className="mr-1" />
                            Confirmed {new Date(boqSpecContext.confirmation.confirmedAt || "").toLocaleString()}
                          </StatusPill>
                        ) : (
                          <StatusPill variant="warning">Confirmation pending</StatusPill>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm font-medium text-[#64748b]">
                      No architect specification guidance has been attached for this BOQ.
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Main Pricing Workspace Grid + Sticky Cost Summary */}
          <div
            className={
              isFloatingBreakdownCollapsed
                ? "grid grid-cols-1 gap-4"
                : "grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px] items-start"
            }
          >
            {/* Left Main Column */}
            <div className="min-w-0 space-y-4">
              {/* Target Price Optimizer */}
              <div className="panel p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#1e293b]/10 pb-3.5">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                      Rate Intelligence
                    </div>
                    <h2 className="mt-1 text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                      Target Price Optimizer (MVP)
                    </h2>
                  </div>
                  <StatusPill variant="neutral">
                    {selectedGuardrails.length}/{STANDARD_GUARDRAILS.length} guardrails active
                  </StatusPill>
                </div>

                <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 space-y-3">
                  <div className="text-[13px] font-bold text-[#1e293b]">
                    Guardrails to apply before AI suggestions
                  </div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {STANDARD_GUARDRAILS.map((guardrail) => (
                      <label
                        key={guardrail.id}
                        className="flex cursor-pointer items-start gap-2.5 text-[13.5px] leading-snug text-[#1e293b]"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 shrink-0"
                          checked={selectedGuardrails.includes(guardrail.id)}
                          disabled={isUiLocked}
                          onChange={() => handleGuardrailToggle(guardrail.id)}
                        />
                        <span>{guardrail.label}</span>
                      </label>
                    ))}
                  </div>
                  <p className="text-[13px] leading-relaxed text-[#64748b]">
                    Priority applied: 1) Fill zero-priced BOQ items · 2) Adjust by city/location pricing · 3) Recommend target-alignment revisions · 4) Enforce selected guardrails.
                  </p>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-[220px] max-w-xs space-y-1.5">
                    <label htmlFor="abp-target-total" className="block text-[13px] font-semibold text-[#1e293b]">
                      Target Grand Total (₹)
                    </label>
                    <input
                      id="abp-target-total"
                      type="number"
                      min="0"
                      placeholder="Enter target grand total"
                      value={targetTotal}
                      disabled={isUiLocked}
                      onChange={(e) => setTargetTotal(e.target.value)}
                      className="posh-input tabular-mono"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateSuggestions}
                    disabled={isUiLocked}
                    className="posh-btn-charcoal disabled:opacity-50"
                  >
                    <Sparkles size={15} />
                    {optimizerLoading ? "Generating..." : "AI Assist Rates"}
                  </button>
                </div>

                {targetGap !== null && (
                  <div
                    className={`rounded-xl border px-4 py-3 text-sm space-y-1 ${
                      targetGap <= 0
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-[#1e293b]/10 bg-[#f8fafc] text-[#1e293b]"
                    }`}
                  >
                    <div className="font-semibold">
                      Current vs Target Gap:{" "}
                      <span className="tabular-mono">
                        {formatINR(targetGap, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="text-[13.5px]">
                      {targetGap <= 0
                        ? `Target achieved. Current estimate is ${formatINR(Math.abs(targetGap), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} below target.`
                        : `Need ${formatINR(targetGap, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} more reduction to reach target.`}
                    </div>
                  </div>
                )}

                {acceptedCount > 0 && (
                  <div className="text-[13.5px] font-medium text-[#1e293b]">
                    Accepted suggestions: <strong>{acceptedCount}</strong> · Net grand-total impact:{" "}
                    <strong className="tabular-mono">
                      {formatINR(acceptedImpact, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </strong>
                  </div>
                )}

                {optimizerError && (
                  <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                    <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                    <span>{optimizerError}</span>
                  </div>
                )}

                {optimizerEngineInfo && (
                  <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 py-2.5 text-[13px] leading-relaxed text-[#64748b] break-words">
                    {optimizerEngineInfo}
                  </div>
                )}

                {(optimizerSuggestions.length > 0 || expenseRecommendations.length > 0) && (
                  <div ref={suggestionsContainerRef} className="space-y-4 pt-2">
                    <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-base font-bold text-[#1e293b]">Optimization Report</h3>
                        {actionableLlmSuggestionCount > 0 && (
                          <button
                            type="button"
                            onClick={handleAcceptAllLlmSuggestions}
                            disabled={isUiLocked}
                            className="posh-btn-olive disabled:opacity-50"
                          >
                            Accept All LLM Recommendations ({actionableLlmSuggestionCount})
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <KpiCard label="Total Suggestions" value={sortedSuggestions.length} className="!p-4" />
                        <KpiCard label="Accepted Actions" value={acceptedCount} accent="olive" className="!p-4" />
                        <KpiCard
                          label="Net Impact"
                          value={formatINR(acceptedImpact, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                          className="!p-4"
                        />
                        <KpiCard
                          label="Remaining Gap"
                          value={
                            targetGap === null
                              ? "—"
                              : formatINR(targetGap, { minimumFractionDigits: 0, maximumFractionDigits: 2 })
                          }
                          accent={targetGap !== null && targetGap <= 0 ? "success" : "default"}
                          className="!p-4"
                        />
                      </div>

                      {zeroRateTotal > 0 && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-800">
                          Zero-rate items resolved: {zeroRateResolvedCount}/{zeroRateTotal}
                        </div>
                      )}
                    </div>

                    {expenseRecommendations.length > 0 && (
                      <div className="rounded-2xl border border-[#1e293b]/10 border-l-4 border-l-[#1e293b] bg-[#f8fafc] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-base font-bold text-[#1e293b]">
                            Labour &amp; Machinery Recommendations
                          </h3>
                          <span className="text-[13px] font-medium text-[#64748b]">
                            Accepted choices create/update BOQ line items
                          </span>
                        </div>

                        {expenseRecommendations.map((recommendation) => {
                          const headLabel = recommendation.head === "labor" ? "Labour" : "Machinery";
                          const increaseAmount = Number(
                            (Number(recommendation.suggestedAmount || 0) * 1.1).toFixed(2)
                          );
                          const decreaseAmount = Number(
                            (Number(recommendation.suggestedAmount || 0) * 0.9).toFixed(2)
                          );

                          return (
                            <div
                              key={recommendation.head}
                              className="panel p-4 space-y-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <strong className="text-sm font-bold text-[#1e293b]">{headLabel}</strong>
                                <span className="text-sm font-bold tabular-mono text-[#1e293b]">
                                  Suggested:{" "}
                                  {formatINR(Number(recommendation.suggestedAmount || 0), {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                                </span>
                              </div>

                              <p className="text-[13.5px] leading-relaxed text-[#1e293b]">
                                {recommendation.reason}
                              </p>
                              <p className="text-xs font-medium text-[#64748b]">
                                Confidence: {(Number(recommendation.confidence || 0) * 100).toFixed(0)}% · Source:{" "}
                                {(recommendation.source || "heuristic").toUpperCase()}
                              </p>

                              <div className="flex flex-wrap gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => applyExpenseRecommendation(recommendation.head, "increase")}
                                  disabled={isUiLocked}
                                  className="posh-btn-olive !min-h-[36px] text-xs disabled:opacity-50"
                                >
                                  Increase (
                                  {formatINR(increaseAmount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  )
                                </button>
                                <button
                                  type="button"
                                  onClick={() => applyExpenseRecommendation(recommendation.head, "decrease")}
                                  disabled={isUiLocked}
                                  className="posh-btn-charcoal !min-h-[36px] text-xs disabled:opacity-50"
                                >
                                  Decrease (
                                  {formatINR(decreaseAmount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  )
                                </button>
                                <button
                                  type="button"
                                  onClick={() => applyExpenseRecommendation(recommendation.head, "base")}
                                  disabled={isUiLocked}
                                  className="posh-btn-ghost !min-h-[36px] text-xs disabled:opacity-50"
                                >
                                  0% Base (
                                  {formatINR(Number(recommendation.suggestedAmount || 0), {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                                  )
                                </button>
                                <button
                                  type="button"
                                  onClick={() => ignoreExpenseRecommendation(recommendation.head)}
                                  disabled={isUiLocked}
                                  className="posh-btn-ghost !min-h-[36px] text-xs disabled:opacity-50"
                                >
                                  Ignore
                                </button>
                              </div>

                              {recommendation.decision && (
                                <div className="pt-1">
                                  <StatusPill variant={recommendation.decision === "ignored" ? "neutral" : "success"}>
                                    Decision:{" "}
                                    {recommendation.decision === "ignored"
                                      ? "Ignored"
                                      : recommendation.decision === "increase"
                                      ? "Accepted · +10%"
                                      : recommendation.decision === "decrease"
                                      ? "Accepted · -10%"
                                      : "Accepted · 0% Base"}
                                  </StatusPill>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* BOQ Items & Pricing Table */}
              <div className="panel p-5 sm:p-6 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                      BOQ Items &amp; Pricing ({pricedItems.length})
                    </h2>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span
                        className="rounded-full px-2.5 py-1 text-xs font-semibold"
                        style={{
                          background: boqSourceLegend.architectAdditional.badgeBg,
                          color: boqSourceLegend.architectAdditional.badgeText,
                        }}
                      >
                        {boqSourceLegend.architectAdditional.label}
                      </span>
                      <span
                        className="rounded-full px-2.5 py-1 text-xs font-semibold"
                        style={{
                          background: boqSourceLegend.builderAdditional.badgeBg,
                          color: boqSourceLegend.builderAdditional.badgeText,
                        }}
                      >
                        {boqSourceLegend.builderAdditional.label}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="posh-btn-charcoal shrink-0"
                    onClick={addBuilderLineItem}
                    disabled={isUiLocked}
                  >
                    <Plus size={15} />
                    Add BOQ Item
                  </button>
                </div>

                <TableWrapper
                  freezeHeader
                  freezeFirstColumn={false}
                  stickyHeaderTop={0}
                  style={{
                    maxHeight: "calc(100vh - 240px)",
                    overflowY: "auto",
                    overscrollBehavior: "contain",
                    paddingBottom: 14,
                    marginBottom: 0,
                  }}
                >
                  <table className="w-full min-w-[900px] text-sm">
                    <thead>
                      <tr>
                        <th className="num-header px-3.5 py-3 w-[76px]">Sl.No</th>
                        <th className="px-3.5 py-3 min-w-[290px]">Item Description</th>
                        <th className="num-header px-3.5 py-3 min-w-[96px]">Qty</th>
                        <th className="px-3.5 py-3 min-w-[84px]">UOM</th>
                        <th className="amount-header px-3.5 py-3 min-w-[136px]">Rate (₹)</th>
                        <th className="px-3.5 py-3 min-w-[140px]">Rate Source</th>
                        <th className="amount-header px-3.5 py-3 min-w-[130px]">Total (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        type TableEntry =
                          | { type: "stage"; stageName: string }
                          | { type: "heading1"; heading: string }
                          | { type: "heading2"; heading: string }
                          | { type: "item"; item: BOQItem; index: number; serial: number };

                        let lastStage = "";
                        let lastHeading1 = "";
                        let lastHeading2 = "";
                        let serialCounter = 0;

                        const tableEntries: TableEntry[] = [];
                        pricedItems.forEach((item, index) => {
                          const stage = String(item.stageName || "").trim();
                          const h1 = String(item.heading1 || "").trim();
                          const h2 = String(item.heading2 || "").trim();

                          if (stage && stage !== lastStage) {
                            tableEntries.push({ type: "stage", stageName: stage });
                            lastStage = stage;
                            lastHeading1 = "";
                            lastHeading2 = "";
                          }

                          if (h1 && h1 !== lastHeading1) {
                            tableEntries.push({ type: "heading1", heading: h1 });
                            lastHeading1 = h1;
                            lastHeading2 = "";
                          }

                          if (h2 && h2 !== lastHeading2) {
                            tableEntries.push({ type: "heading2", heading: h2 });
                            lastHeading2 = h2;
                          }

                          serialCounter += 1;
                          tableEntries.push({ type: "item", item, index, serial: serialCounter });
                        });

                        return tableEntries.map((entry, entryIdx) => {
                          if (entry.type === "stage") {
                            return (
                              <tr key={`stage-${entry.stageName}-${entryIdx}`}>
                                <td
                                  colSpan={7}
                                  className="bg-[#1e293b] border-l-4 border-l-[#f97316] px-4 py-2.5 text-xs font-bold uppercase tracking-[0.12em] text-white"
                                >
                                  {entry.stageName}
                                </td>
                              </tr>
                            );
                          }

                          if (entry.type === "heading1") {
                            return (
                              <tr key={`heading1-${entry.heading}-${entryIdx}`}>
                                <td
                                  colSpan={7}
                                  className="bg-[#f1f5f9] border-l-4 border-l-[#A8AE8A] px-4 py-2 text-[13px] font-bold text-[#1e293b]"
                                >
                                  {entry.heading}
                                </td>
                              </tr>
                            );
                          }

                          if (entry.type === "heading2") {
                            return (
                              <tr key={`heading2-${entry.heading}-${entryIdx}`}>
                                <td
                                  colSpan={7}
                                  className="bg-[#f8fafc] border-l-4 border-l-slate-300 pl-6 pr-4 py-2 text-[13px] font-semibold italic text-[#334155]"
                                >
                                  {entry.heading}
                                </td>
                              </tr>
                            );
                          }

                          const { item, index, serial } = entry;
                          const llmSuggestion = llmSuggestionByBoqItem.get(item.id);
                          const sourceTone = getBoqSourceTone(item.lineItemOrigin || null);
                          const isFirstInSection = entryIdx === 0 || tableEntries[entryIdx - 1]?.type !== "item";
                          const topInsertKey = `before-${index}`;
                          const bottomInsertKey = `after-${index}`;
                          const showTopLine = hoveredInsertKey === topInsertKey;
                          const showBottomLine = hoveredInsertKey === bottomInsertKey;
                          const isJustInserted = recentlyInsertedIdx === index;
                          const rowBg = isJustInserted
                            ? "rgba(168, 174, 138, 0.16)"
                            : sourceTone
                              ? sourceTone.rowBg
                              : index % 2 === 0
                                ? "#ffffff"
                                : "#f8fafc";
                          const lineHighlightShadow =
                            [
                              showTopLine ? "inset 0 2px 0 #A8AE8A" : "",
                              showBottomLine ? "inset 0 -2px 0 #A8AE8A" : "",
                            ]
                              .filter(Boolean)
                              .join(", ") || undefined;
                          const seamBtnStyle = (active: boolean, edge: "top" | "bottom"): React.CSSProperties => ({
                            position: "absolute",
                            [edge]: -9,
                            left: 8,
                            zIndex: active ? 5 : 4,
                            width: 17,
                            height: 17,
                            borderRadius: 999,
                            border: `1.5px solid ${active ? "#1e293b" : "#A8AE8A"}`,
                            background: active ? "#A8AE8A" : "#ffffff",
                            color: active ? "#ffffff" : "#5f6640",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            padding: 0,
                            cursor: isUiLocked ? "not-allowed" : "pointer",
                            boxShadow: active
                              ? "0 0 0 2px rgba(168, 174, 138, 0.28)"
                              : "0 1px 2px rgba(15, 23, 42, 0.12)",
                            transform: active ? "scale(1.12)" : "scale(1)",
                            transition: "all 120ms ease",
                            opacity: isUiLocked ? 0.45 : 1,
                          });
                          const sectionMeta = {
                            stageName: item.stageName ?? null,
                            heading1: item.heading1 ?? null,
                            heading2: item.heading2 ?? null,
                          };

                          return (
                            <Fragment key={item.id}>
                              <tr style={{ backgroundColor: rowBg, boxShadow: lineHighlightShadow, transition: "background-color 180ms ease" }}>
                                <td
                                  className="num-cell px-3.5 py-3 text-[13.5px] text-[#64748b] whitespace-nowrap"
                                  style={{ position: "relative", overflow: "visible" }}
                                >
                                  {isFirstInSection ? (
                                    <button
                                      type="button"
                                      title={`Insert row above ${serial}`}
                                      aria-label={`Insert row above ${serial}`}
                                      disabled={isUiLocked}
                                      onMouseEnter={() => setHoveredInsertKey(topInsertKey)}
                                      onMouseLeave={() => setHoveredInsertKey((k) => (k === topInsertKey ? null : k))}
                                      onFocus={() => setHoveredInsertKey(topInsertKey)}
                                      onBlur={() => setHoveredInsertKey((k) => (k === topInsertKey ? null : k))}
                                      onClick={() => insertBuilderLineItemAt(index, sectionMeta)}
                                      style={seamBtnStyle(showTopLine, "top")}
                                    >
                                      <Plus size={10} strokeWidth={2.75} />
                                    </button>
                                  ) : null}

                                  <div className="flex items-center justify-between gap-1.5 min-h-[26px]">
                                    <span className="font-semibold tabular-mono text-[#475569]">{serial}</span>
                                    {item.lineItemOrigin === "builder_added" ? (
                                      <button
                                        type="button"
                                        title={`Remove row ${serial}`}
                                        aria-label={`Remove row ${serial}`}
                                        onClick={() => removeBuilderLineItem(index)}
                                        disabled={isUiLocked}
                                        className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[5px] border border-red-300/60 bg-white text-red-600 transition-colors hover:border-red-600 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                                      >
                                        <Trash2 size={11} strokeWidth={2.2} />
                                      </button>
                                    ) : null}
                                  </div>

                                  <button
                                    type="button"
                                    title={`Insert row below ${serial}`}
                                    aria-label={`Insert row below ${serial}`}
                                    disabled={isUiLocked}
                                    onMouseEnter={() => setHoveredInsertKey(bottomInsertKey)}
                                    onMouseLeave={() => setHoveredInsertKey((k) => (k === bottomInsertKey ? null : k))}
                                    onFocus={() => setHoveredInsertKey(bottomInsertKey)}
                                    onBlur={() => setHoveredInsertKey((k) => (k === bottomInsertKey ? null : k))}
                                    onClick={() => insertBuilderLineItemAt(index + 1, sectionMeta)}
                                    style={seamBtnStyle(showBottomLine, "bottom")}
                                  >
                                    <Plus size={10} strokeWidth={2.75} />
                                  </button>
                                </td>
                                <td className="px-3.5 py-3 text-[13.5px] leading-relaxed text-[#1e293b]">
                                  {item.lineItemOrigin === "builder_added" ? (
                                    <input
                                      type="text"
                                      value={item.item}
                                      onChange={(e) => updateBuilderLineItemField(index, "item", e.target.value)}
                                      disabled={isUiLocked}
                                      placeholder="Enter BOQ item description"
                                      className="posh-input !min-h-[38px]"
                                    />
                                  ) : (
                                    <span>{item.item}</span>
                                  )}
                                </td>
                                <td className="num-cell px-3.5 py-3 text-[13.5px] text-[#1e293b] whitespace-nowrap">
                                  {item.lineItemOrigin === "builder_added" ? (
                                    <input
                                      type="number"
                                      min={0}
                                      value={Number.isFinite(item.qty) ? item.qty : 0}
                                      onChange={(e) => updateBuilderLineItemField(index, "qty", e.target.value)}
                                      disabled={isUiLocked}
                                      className="posh-input !min-h-[38px] w-[88px] ml-auto text-right tabular-mono"
                                    />
                                  ) : (
                                    item.qty
                                  )}
                                </td>
                                <td className="px-3.5 py-3 text-[13.5px] text-[#64748b]">
                                  {item.lineItemOrigin === "builder_added" ? (
                                    <input
                                      type="text"
                                      value={item.uom}
                                      onChange={(e) => updateBuilderLineItemField(index, "uom", e.target.value)}
                                      disabled={isUiLocked}
                                      className="posh-input !min-h-[38px] w-[82px]"
                                    />
                                  ) : (
                                    item.uom
                                  )}
                                </td>
                                <td className="amount-cell px-3.5 py-3">
                                  <input
                                    ref={(element) => {
                                      rateInputRefs.current[item.id] = element;
                                    }}
                                    type="number"
                                    value={Number.isFinite(item.rate) ? item.rate : 0}
                                    disabled={isUiLocked}
                                    onKeyDown={(event) => handleRateInputKeyDown(event, item.id)}
                                    onChange={(e) =>
                                      item.lineItemOrigin === "builder_added"
                                        ? updateBuilderLineItemField(index, "rate", e.target.value)
                                        : handleRateChange(index, Number(e.target.value))
                                    }
                                    className="posh-input !min-h-[38px] !px-2.5 w-[124px] ml-auto text-right tabular-mono"
                                  />
                                </td>
                                <td className="px-3.5 py-3">
                                  <span className="text-[13px] font-medium text-[#334155]">
                                    {item.rateSource || "PWD"}
                                  </span>
                                </td>
                                <td className="amount-cell px-3.5 py-3 text-[13.5px] font-semibold text-[#1e293b] whitespace-nowrap">
                                  {formatINR(item.total, {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                    withSymbol: false,
                                  })}
                                </td>
                              </tr>

                              {llmSuggestion && (
                                <tr className={index % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}>
                                  <td colSpan={7} className="px-3.5 py-3">
                                    <div className="rounded-xl border border-[#1e293b]/10 border-l-4 border-l-[#A8AE8A] bg-[#f8fafc] p-3.5 space-y-2 text-[13.5px]">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <strong className="text-[#1e293b]">LLM Recommendation</strong>
                                        <span className="font-semibold tabular-mono text-[#1e293b]">
                                          {formatINR(llmSuggestion.oldRate, {
                                            minimumFractionDigits: 2,
                                            maximumFractionDigits: 2,
                                          })}{" "}
                                          →{" "}
                                          {formatINR(llmSuggestion.newRate, {
                                            minimumFractionDigits: 2,
                                            maximumFractionDigits: 2,
                                          })}
                                        </span>
                                      </div>

                                      <p className="leading-relaxed text-[#334155]">{llmSuggestion.reason}</p>

                                      {llmSuggestion.qualityValidation && (
                                        <p className="text-[13px] font-medium text-[#64748b]">
                                          Quality validation: {llmSuggestion.qualityValidation}
                                        </p>
                                      )}

                                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                        <span className="text-xs font-medium text-[#64748b]">
                                          Total impact:{" "}
                                          <span className="tabular-mono font-semibold text-[#1e293b]">
                                            {formatINR(llmSuggestion.totalDelta, {
                                              minimumFractionDigits: 2,
                                              maximumFractionDigits: 2,
                                            })}
                                          </span>{" "}
                                          · Confidence: {(llmSuggestion.confidence * 100).toFixed(0)}%
                                        </span>

                                        {llmSuggestion.blocked ? (
                                          <StatusPill variant="danger">
                                            Guardrail: {llmSuggestion.blockReason || "Blocked"}
                                          </StatusPill>
                                        ) : (
                                          <div className="flex items-center gap-2">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleSuggestionDecision(llmSuggestion.suggestionId, "accepted")
                                              }
                                              disabled={isUiLocked || llmSuggestion.decision === "accepted"}
                                              className="posh-btn-olive !min-h-[34px] text-xs disabled:opacity-50"
                                            >
                                              {llmSuggestion.decision === "accepted" ? "Accepted" : "Accept"}
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleSuggestionDecision(llmSuggestion.suggestionId, "declined")
                                              }
                                              disabled={isUiLocked || llmSuggestion.decision === "declined"}
                                              className="posh-btn-ghost !min-h-[34px] text-xs disabled:opacity-50"
                                            >
                                              {llmSuggestion.decision === "declined" ? "Declined" : "Decline"}
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        });
                      })()}
                    </tbody>
                  </table>
                </TableWrapper>
              </div>

              {/* Basic Material List (Editable) */}
              <div className="panel p-5 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                    Basic Material List (Editable)
                  </h2>
                  <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                    Update basic district market material rates before submitting your estimate.
                  </p>
                </div>

                <TableWrapper freezeHeader freezeFirstColumn={false} stickyHeaderTop={0} style={{ marginBottom: 0 }}>
                  <table className="w-full min-w-[680px] text-sm">
                    <thead>
                      <tr>
                        <th className="px-4 py-3 min-w-[220px]">Material</th>
                        <th className="px-4 py-3 min-w-[140px]">Brand</th>
                        <th className="amount-header px-4 py-3 min-w-[150px]">Rate (₹)</th>
                        <th className="px-4 py-3 min-w-[90px]">UOM</th>
                        <th className="px-4 py-3 min-w-[120px]">Source</th>
                      </tr>
                    </thead>
                    <tbody>
                      {marketRates.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-sm text-[#64748b]">
                            No market rates found for this project location.
                          </td>
                        </tr>
                      ) : (
                        marketRates.slice(0, 120).map((rate, idx) => (
                          <tr
                            key={`${normalizeText(rate.materialName)}|${normalizeText(rate.unit)}|${idx}`}
                            className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]"}
                          >
                            <td className="px-4 py-3 text-[13.5px] font-medium text-[#1e293b]">
                              {rate.materialName || "-"}
                            </td>
                            <td className="px-4 py-3">
                              <input
                                type="text"
                                value={rate.brandName || ""}
                                disabled={isUiLocked}
                                placeholder="Add brand name"
                                aria-label={`Brand name for ${rate.materialName || "material"}`}
                                onChange={(e) => handleMarketBrandChange(idx, e.target.value)}
                                className="posh-input !min-h-[38px] !px-2.5 w-full min-w-[140px]"
                              />
                            </td>
                            <td className="amount-cell px-4 py-3">
                              <input
                                type="number"
                                min="0"
                                value={Number.isFinite(rate.price) ? rate.price : 0}
                                disabled={isUiLocked}
                                onChange={(e) => handleMarketRateChange(idx, Number(e.target.value))}
                                className="posh-input !min-h-[38px] !px-2.5 w-[130px] ml-auto text-right tabular-mono"
                              />
                            </td>
                            <td className="px-4 py-3 text-[13.5px] text-[#64748b]">{rate.unit || "-"}</td>
                            <td className="px-4 py-3">
                              <StatusPill variant="neutral">
                                {resolveRateLabel(rate.source || "manual")}
                              </StatusPill>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </TableWrapper>
              </div>

              {/* Notes & Submit */}
              <div className="panel p-5 sm:p-6 space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="abp-notes" className="block text-sm font-bold text-[#1e293b]">
                    Notes for Architect <span className="font-normal text-[#64748b]">(optional)</span>
                  </label>
                  <textarea
                    id="abp-notes"
                    value={notes ?? ""}
                    disabled={isUiLocked}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Add pricing assumptions, exclusions, validity period, or delivery notes..."
                    rows={3}
                    className="posh-input min-h-[96px] py-2.5 resize-y"
                  />
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-t border-[#1e293b]/10 pt-4">
                  <div className="text-sm font-medium text-[#64748b]">
                    Total tender value:{" "}
                    <strong className="text-lg font-extrabold tabular-mono text-[#1e293b]">
                      {formatINR(totals.grandTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={loading || isUiLocked}
                    aria-disabled={needsSpecConfirmation}
                    title={needsSpecConfirmation ? "Complete Architect Material Specification Review first" : undefined}
                    className={`posh-btn-olive disabled:opacity-50 disabled:cursor-not-allowed ${
                      needsSpecConfirmation ? "!opacity-50 !cursor-not-allowed" : ""
                    }`}
                  >
                    {loading ? "Submitting..." : isUiLocked ? "AI Processing..." : "Submit Estimation"}
                  </button>
                </div>
              </div>
            </div>

            {/* Cost Summary Column (floating top bar when collapsed, sticky right column when expanded) */}
            <div
              className={
                isFloatingBreakdownCollapsed
                  ? "order-first sticky top-24 z-30"
                  : "order-first xl:order-last xl:sticky xl:top-24"
              }
            >
              {renderCostBreakdownPanel()}
            </div>
          </div>

          {/* Active Recommendation Modal */}
          {activeRecommendation && (
            <div
              role="dialog"
              aria-modal="true"
              onClick={() => setActiveRecommendationId(null)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="panel w-full max-w-xl p-5 sm:p-6 shadow-elevated space-y-3"
              >
                <div className="flex items-start justify-between gap-3 border-b border-[#1e293b]/10 pb-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                      AI Rate Suggestion
                    </div>
                    <h3 className="mt-0.5 text-lg font-bold text-[#1e293b]">LLM Recommendation</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveRecommendationId(null)}
                    aria-label="Close recommendation"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
                  >
                    <X size={16} />
                  </button>
                </div>

                <p className="text-sm font-semibold text-[#1e293b]">
                  {activeRecommendation.itemDescription || "(No item description)"}
                </p>

                <p className="text-sm leading-relaxed text-[#334155]">
                  {activeRecommendation.reason}
                </p>

                <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-3.5 text-sm space-y-1">
                  <div className="font-bold tabular-mono text-[#1e293b]">
                    Rate:{" "}
                    {formatINR(activeRecommendation.oldRate, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}{" "}
                    →{" "}
                    {formatINR(activeRecommendation.newRate, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                  <div className="text-xs font-medium text-[#64748b]">
                    Total impact:{" "}
                    <span className="tabular-mono font-semibold text-[#1e293b]">
                      {formatINR(activeRecommendation.totalDelta, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>{" "}
                    · Confidence: {(activeRecommendation.confidence * 100).toFixed(0)}%
                  </div>
                </div>

                {activeRecommendation.qualityValidation && (
                  <p className="text-[13px] font-medium text-[#64748b]">
                    Quality validation: {activeRecommendation.qualityValidation}
                  </p>
                )}

                {activeRecommendation.blocked ? (
                  <StatusPill variant="danger">
                    Guardrail blocked: {activeRecommendation.blockReason || "Blocked"}
                  </StatusPill>
                ) : (
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        handleSuggestionDecision(activeRecommendation.suggestionId, "accepted");
                        setActiveRecommendationId(null);
                      }}
                      disabled={isUiLocked || activeRecommendation.decision === "accepted"}
                      className="posh-btn-olive disabled:opacity-50"
                    >
                      {activeRecommendation.decision === "accepted" ? "Accepted" : "Accept"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleSuggestionDecision(activeRecommendation.suggestionId, "declined");
                        setActiveRecommendationId(null);
                      }}
                      disabled={isUiLocked || activeRecommendation.decision === "declined"}
                      className="posh-btn-ghost disabled:opacity-50"
                    >
                      {activeRecommendation.decision === "declined" ? "Declined" : "Decline"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {!loading && selectedProjectId && pricedItems.length === 0 && (
        <div className="panel p-8 text-center text-sm font-medium text-[#64748b]">
          No BOQ items found for this project.
        </div>
      )}

      {!selectedProjectId && !loading && (
        <div className="panel p-8 text-center text-sm font-medium text-[#64748b]">
          Select a project above to load its validated BOQ and begin pricing.
        </div>
      )}

      {showBuilderBom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Read-Only Bill of Materials"
        >
          <div className="panel flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden bg-white shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#f97316]">
                  Builder Procurement Reference
                </div>
                <h2 className="text-base font-extrabold text-[#1e293b]">
                  Read-Only Bill of Materials ({builderBomRows.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowBuilderBom(false)}
                className="rounded-lg border border-border p-1.5 text-[#64748b] hover:text-[#1e293b]"
                aria-label="Close BOM modal"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <p className="mb-3 text-xs text-[#64748b]">
                Estimated material quantities derived directly from this project&apos;s BOQ items (read-only). Verify exact cutting lengths with BBS drawings before ordering.
              </p>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#1e293b] text-[10px] font-bold uppercase tracking-wider text-white">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Material</th>
                    <th className="px-3 py-2 text-right">Estimated Qty</th>
                    <th className="px-3 py-2">Unit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {builderBomRows.map((m, idx) => (
                    <tr key={`${m.category}-${m.material}`} className="hover:bg-[#f8fafc]">
                      <td className="num px-3 py-2 text-[#64748b]">{idx + 1}</td>
                      <td className="px-3 py-2 font-semibold text-[#475569]">{m.category}</td>
                      <td className="px-3 py-2 font-medium text-[#1e293b]">{m.material}</td>
                      <td className="num px-3 py-2 text-right font-bold text-[#1e293b]">
                        {Number(m.qty || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                      </td>
                      <td className="num px-3 py-2 text-[#475569]">{m.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {isUiLocked && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]">
          <div className="panel min-w-[280px] px-6 py-4 text-center text-sm font-semibold text-[#1e293b] shadow-elevated">
            AI is processing recommendations. Please wait...
          </div>
        </div>
      )}
    </div>
  );
}
