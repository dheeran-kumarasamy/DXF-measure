

import { useState, useEffect, useMemo, useRef } from "react";
import { useParams, useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft, Calculator, Copy, Pencil, Plus, Save, Trash2 } from "lucide-react";
import TableWrapper from "../../components/TableWrapper";
import { StatusPill } from "../../components/ui/StatusPill";
import * as api from "./estimation.api";
import type { BOQProject, RateTemplate } from "./types";
import { useAuth } from "../../auth/AuthContext";
import { formatINR } from "../../services/currency";
import { formatDate } from "../../services/dateTime";
import { boqSourceLegend, getBoqSourceTone } from "../../styles/boqSourceColors";

const RESIDENTIAL_TEMPLATE_URL = new URL("../../data/boq-residential.json", import.meta.url).href;
const COMMERCIAL_TEMPLATE_URL = new URL("../../data/boq-commercial-updated.json", import.meta.url).href;
const INDUSTRIAL_TEMPLATE_URL = new URL("../../data/boq-Industrial.json", import.meta.url).href;
const BOQ_DRAFT_STORAGE_PREFIX = "boq_workspace_draft:";

type BoqTemplateKind = "residential" | "commercial" | "industrial";

type BOQDraft = {
  rows: BOQRow[];
  savedAt: number;
};

type MaterialGuidanceRow = {
  material: string;
  brand: string;
  uom: string;
  comments: string;
};

function normalizeGuidanceText(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeGuidanceRow(row: Partial<MaterialGuidanceRow>): MaterialGuidanceRow {
  return {
    material: normalizeGuidanceText(row.material),
    brand: normalizeGuidanceText(row.brand),
    uom: normalizeGuidanceText(row.uom),
    comments: normalizeGuidanceText(row.comments),
  };
}

function marketRatesToGuidanceRows(rows: api.MarketPriceRow[]): MaterialGuidanceRow[] {
  return rows.map((row) =>
    normalizeGuidanceRow({
      material: row.materialName,
      brand: row.brandName || "",
      uom: row.unit,
      comments: "",
    })
  );
}

function parseMaterialGuidanceRows(raw: string | null | undefined): MaterialGuidanceRow[] {
  const text = String(raw || "").trim();
  if (!text) return [];

  try {
    const parsed = JSON.parse(text) as any;
    const candidateRows = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.rows)
        ? parsed.rows
        : [];

    const normalizedRows = candidateRows
      .map((row: any) =>
        normalizeGuidanceRow({
          material: row?.material ?? row?.item ?? row?.name ?? "",
          brand: row?.brand ?? row?.brandName ?? "",
          uom: row?.uom ?? row?.unit ?? "",
          comments: row?.comments ?? row?.comment ?? "",
        })
      )
      .filter((row: MaterialGuidanceRow) => Boolean(row.material || row.brand || row.uom || row.comments));

    if (normalizedRows.length) {
      return normalizedRows;
    }
  } catch {
    // Fall through to treat legacy text as a single material row.
  }

  return [
    normalizeGuidanceRow({
      material: text,
      brand: "",
      uom: "",
      comments: "",
    }),
  ];
}

function serializeMaterialGuidanceRows(rows: MaterialGuidanceRow[]) {
  const cleanRows = rows
    .map(normalizeGuidanceRow)
    .filter((row) => Boolean(row.material || row.brand || row.uom || row.comments));

  if (cleanRows.length === 0) {
    return "";
  }

  return JSON.stringify({ version: 1, rows: cleanRows });
}

function summarizeGuidanceBrands(rows: MaterialGuidanceRow[]) {
  const uniqueBrands = Array.from(
    new Set(
      rows
        .map((row) => normalizeGuidanceText(row.brand))
        .filter(Boolean)
    )
  );
  return uniqueBrands.join(", ");
}

function getDraftStorageKey(projectId: string) {
  return `${BOQ_DRAFT_STORAGE_PREFIX}${projectId}`;
}

function hasMeaningfulDraftRows(rows: BOQRow[]) {
  return rows.some((row) => {
    const quantity = String(row.quantity || "").trim();
    if ("customId" in row) {
      const name = String(row.customName || "").trim();
      return Boolean(name || quantity);
    }

    return Boolean(quantity);
  });
}

function readDraft(projectId: string): BOQDraft | null {
  try {
    const raw = localStorage.getItem(getDraftStorageKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BOQDraft>;
    if (!Array.isArray(parsed.rows) || typeof parsed.savedAt !== "number") return null;
    return { rows: parsed.rows as BOQRow[], savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

function writeDraft(projectId: string, rows: BOQRow[]) {
  const payload: BOQDraft = {
    rows,
    savedAt: Date.now(),
  };
  localStorage.setItem(getDraftStorageKey(projectId), JSON.stringify(payload));
}

function clearDraft(projectId: string) {
  localStorage.removeItem(getDraftStorageKey(projectId));
}

function clearAllBoqDrafts() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(BOQ_DRAFT_STORAGE_PREFIX)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // No-op: draft cleanup should never block save flow.
  }
}


type BOQRow =
  | {
      template: RateTemplate;
      quantity: string;
      uom: string;
      rate?: number;
      amount?: number;
      hidden?: boolean;
    }
  | {
      customId: string;
      customName: string;
      stageName?: string;
      heading1?: string;
      heading2?: string;
      source?: "architect_standard" | "architect_additional" | "builder_additional";
      quantity: string;
      uom: string;
      rate?: number;
      amount?: number;
      hidden?: boolean;
    };

function ExcelIconButton({
  label,
  tone,
  onClick,
  title,
  disabled = false,
}: {
  label: string;
  tone: "insert" | "duplicate" | "delete" | "hide" | "moveUp" | "moveDown";
  onClick: () => void;
  title?: string;
  disabled?: boolean;
}) {
  const palette =
    tone === "insert"
      ? { fill: "#2563eb", accent: "#1d4ed8" }
      : tone === "duplicate"
      ? { fill: "#16a34a", accent: "#15803d" }
      : tone === "delete"
      ? { fill: "#dc2626", accent: "#991b1b" }
      : tone === "moveUp" || tone === "moveDown"
      ? { fill: "#7c3aed", accent: "#5b21b6" }
      : { fill: "#475569", accent: "#334155" };

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      disabled={disabled}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        height: 30,
        padding: "0 10px",
        background: "#ffffff",
        border: "1px solid #cbd5e1",
        borderRadius: 6,
        fontSize: 12,
        fontWeight: 700,
        color: "#0f172a",
        cursor: disabled ? "not-allowed" : "pointer",
        boxShadow: disabled ? "none" : "0 1px 2px rgba(15, 23, 42, 0.08)",
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {/* Excel-style 2x2 grid */}
        <rect x="2" y="2" width="9" height="9" rx="1" fill={palette.fill} opacity="0.18" stroke={palette.fill} strokeWidth="1.2" />
        <rect x="13" y="2" width="9" height="9" rx="1" fill={palette.fill} opacity="0.18" stroke={palette.fill} strokeWidth="1.2" />
        <rect x="2" y="13" width="9" height="9" rx="1" fill={palette.fill} opacity="0.18" stroke={palette.fill} strokeWidth="1.2" />
        <rect x="13" y="13" width="9" height="9" rx="1" fill={palette.fill} opacity="0.18" stroke={palette.fill} strokeWidth="1.2" />
        {tone === "insert" ? (
          // Down arrow into a cell (Insert blank row below)
          <g stroke={palette.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <line x1="17.5" y1="15.5" x2="17.5" y2="20.5" />
            <polyline points="15,18 17.5,20.5 20,18" />
          </g>
        ) : tone === "duplicate" ? (
          // Two overlapping pages — copy / duplicate semantics
          <g stroke={palette.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <rect x="14.5" y="14.5" width="6.5" height="6.5" rx="1" />
            <polyline points="13,17 13,13 17,13" />
          </g>
        ) : tone === "delete" ? (
          // Red X overlay
          <g stroke={palette.accent} strokeWidth="2.2" strokeLinecap="round" fill="none">
            <line x1="14.5" y1="14.5" x2="20.5" y2="20.5" />
            <line x1="20.5" y1="14.5" x2="14.5" y2="20.5" />
          </g>
        ) : tone === "moveUp" ? (
          // Up arrow above grid (move selection up by one row)
          <g stroke={palette.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <line x1="17.5" y1="20.5" x2="17.5" y2="15.5" />
            <polyline points="15,18 17.5,15.5 20,18" />
          </g>
        ) : tone === "moveDown" ? (
          // Down arrow below grid (move selection down by one row)
          <g stroke={palette.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <line x1="17.5" y1="15.5" x2="17.5" y2="20.5" />
            <polyline points="15,18 17.5,20.5 20,18" />
          </g>
        ) : (
          // Eye-off icon for hide
          <g stroke={palette.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <path d="M14 14 Q17.5 11.5 21 14" />
            <line x1="14" y1="20" x2="21" y2="13" />
          </g>
        )}
      </svg>
      <span>{label}</span>
    </button>
  );
}

function duplicateBoqRow(row: BOQRow): BOQRow {
  if ("customId" in row) {
    return {
      ...row,
      customId: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      hidden: false,
    };
  }
  return { ...row, hidden: false };
}

function getBoqRowLabel(row: BOQRow) {
  return "customId" in row ? String(row.customName || "") : String(row.template.name || "");
}

function renderHighlightedText(text: string, query: string) {
  const value = String(text || "");
  const needle = String(query || "").trim();
  if (!needle) return value;

  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(${escaped})`, "ig");
  const parts = value.split(pattern);

  return parts.map((part, index) =>
    part && part.toLowerCase() === needle.toLowerCase() ? (
      <mark
        key={`${part}-${index}`}
        style={{
          background: "#fde68a",
          color: "inherit",
          padding: "0 2px",
          borderRadius: 3,
        }}
      >
        {part}
      </mark>
    ) : (
      <span key={`${part}-${index}`}>{part}</span>
    )
  );
}

/**
 * Input that shows `renderHighlightedText` overlaid behind the real caret when
 * `query` is active. When there is no query it falls back to a plain input so
 * there is zero overhead on the normal editing path.
 *
 * The overlay technique: the real <input> sits on top with transparent text and
 * a visible caretColor so the user still sees the cursor and selection. Behind
 * it, an absolutely-positioned div mirrors the same padding/font and renders the
 * highlighted JSX. Both share the same container which provides the border +
 * background chrome.
 */
function HighlightedInput({
  value,
  onChange,
  placeholder,
  style,
  query,
}: {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
  query: string;
}) {
  if (!query.trim()) {
    return (
      <input
        type="text"
        placeholder={placeholder}
        style={style}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  // Extract border/radius/bg from the forwarded style so the container holds
  // the visual chrome while the inner input is stripped bare.
  const {
    border,
    borderRadius,
    background,
    backgroundColor,
    width,
    height,
    boxSizing,
    ...innerStyle
  } = style || {};

  return (
    <div
      style={{
        position: "relative",
        display: "block",
        width: width ?? "100%",
        height: height ?? 42,
        border: border ?? "1px solid var(--border)",
        borderRadius: borderRadius ?? 10,
        background: background ?? backgroundColor ?? "#ffffff",
        boxSizing: (boxSizing as React.CSSProperties["boxSizing"]) ?? "border-box",
        overflow: "hidden",
      }}
    >
      {/* Highlight overlay — purely visual, no pointer events */}
      <div
        aria-hidden="true"
        style={{
          ...innerStyle,
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          pointerEvents: "none",
          overflow: "hidden",
          whiteSpace: "pre",
          color: "#0f172a",
          userSelect: "none",
        }}
      >
        {renderHighlightedText(value, query)}
      </div>
      {/* Real input — transparent text so the overlay shows through */}
      <input
        type="text"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={{
          ...innerStyle,
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          border: "none",
          outline: "none",
          background: "transparent",
          color: "transparent",
          caretColor: "#0f172a",
          boxSizing: "border-box",
        }}
      />
    </div>
  );
}

function resolveBoqApiProjectId(
  routeProjectId: string | undefined,
  project: BOQProject | null
) {
  if (!routeProjectId) return "";

  const projectAny = project as BOQProject & {
    source_project_id?: string | null;
    resolved_source_project_id?: string | null;
  };
  const resolvedSourceProjectId = String(projectAny?.resolved_source_project_id || "").trim();
  if (resolvedSourceProjectId) return resolvedSourceProjectId;

  const sourceProjectId = String(projectAny?.source_project_id || "").trim();
  if (sourceProjectId) return sourceProjectId;

  const notes = String(project?.notes || "");
  const marker = notes.match(/source_project_id:([0-9a-fA-F-]{36})/);
  if (marker?.[1]) return marker[1];

  // Final fallback: use the route project id. Backend ownership middleware can
  // resolve both canonical projects.id and mapped boq_projects.id values.
  return routeProjectId;
}

// Residential project stage sequence
const RESIDENTIAL_STAGE_SEQUENCE = [
  "Basement",
  "Ground Floor",
  "First Floor",
  "Second Floor",
  "Third Floor",
  "Terrace",
  "OHT",
  "Compound",
  "Finishing & Misc",
] as const;

// Commercial project stage sequence
const COMMERCIAL_STAGE_SEQUENCE = [
  "Basement",
  "Ground Floor",
  "First Floor",
  "Second Floor",
  "Third Floor",
  "UG Sump",
  "Septic Tank",
  "Overhead Tank",
  "Elevator",
] as const;

// Define floor stage info per project type
interface FloorStageConfig {
  named: readonly string[]; // Named floor stages in order (e.g., ["Ground Floor", "First Floor", ...])
  basement?: string; // Optional basement stage
  templateStage: string; // Stage to clone for floors > length(named)
  nonFloorStages: readonly string[]; // Stages that come after all floors
}

const FLOOR_STAGE_CONFIG: Record<BoqTemplateKind, FloorStageConfig> = {
  residential: {
    named: ["Ground Floor", "First Floor", "Second Floor", "Third Floor"],
    basement: "Basement",
    templateStage: "Third Floor",
    nonFloorStages: ["Terrace", "OHT", "Compound", "Finishing & Misc"],
  },
  commercial: {
    named: ["Ground Floor", "First Floor", "Second Floor", "Third Floor"],
    basement: "Basement",
    templateStage: "Third Floor",
    nonFloorStages: ["UG Sump", "Septic Tank", "Overhead Tank", "Elevator"],
  },
  industrial: {
    named: ["Ground Floor Civil Works - Note: Rates are without GST"],
    templateStage: "", // No cloning for industrial (single floor)
    nonFloorStages: [],
  },
};

function toPositiveInteger(value: unknown): number | null {
  const parsed = Number(String(value ?? "").trim());
  if (!Number.isFinite(parsed)) return null;
  const rounded = Math.round(parsed);
  return rounded >= 0 ? rounded : null;
}

/**
 * Generate ordinal suffix for floor numbers >= 5
 * e.g., 5 → "4th", 6 → "5th", 21 → "21st", 22 → "22nd", 23 → "23rd", 24 → "24th"
 */
function getOrdinalSuffix(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  if (n % 10 === 1) return "st";
  if (n % 10 === 2) return "nd";
  if (n % 10 === 3) return "rd";
  return "th";
}

/**
 * Substitute the template floor name in a description string with the new floor name.
 * For floors > 4, replaces "Third floor" prefix with e.g., "4th Floor"
 */
function substituteFloorName(description: string, templateStageName: string, newFloorName: string): string {
  // Replace known floor prefixes: "Third floor", "Third Floor", "3rd floor", etc.
  const pattern = new RegExp(`^${templateStageName.replace(/\s+/g, "\\s+")}\\s+`, "i");
  if (pattern.test(description)) {
    return description.replace(pattern, `${newFloorName} `);
  }
  return description;
}

function filterTemplateRowsByProjectFloors(
  rows: BOQRow[],
  project: BOQProject | null,
  templateKind: BoqTemplateKind
): BOQRow[] {
  const aboveGround = toPositiveInteger(project?.floors_above_ground);
  const belowGround = toPositiveInteger(project?.floors_below_ground);

  // No floor metadata - return rows untouched
  if (aboveGround == null && belowGround == null) return rows;

  const config = FLOOR_STAGE_CONFIG[templateKind];
  const allFloorStages = new Set<string>();
  
  if (config.basement && (belowGround ?? 0) > 0) {
    allFloorStages.add(config.basement);
  }

  config.named.forEach((stage) => allFloorStages.add(stage));

  // 1. Filter rows to keep only the allowed floor stages (gate based on project floor count)
  const base = rows.filter((row) => {
    if (!("customId" in row)) return true;
    const stageName = String(row.stageName || "").trim();
    if (!allFloorStages.has(stageName)) return true;

    // For above-ground floors, only include up to the project's floor count
    if (config.basement && stageName === config.basement) {
      return (belowGround ?? 0) > 0;
    }

    // Check which named-floor index this is (0-based)
    const floorIdx = config.named.indexOf(stageName);
    if (floorIdx === -1) return true;
    // Keep this floor stage if floor number (floorIdx + 1) <= total above-ground floors
    return (floorIdx + 1) <= Math.max(1, aboveGround ?? 1);
  });

  // 2. Generate extra floors (> length of named floors above ground)
  const namedFloorCount = config.named.length;
  const totalAboveGround = Math.max(1, aboveGround ?? 1);

  if (totalAboveGround <= namedFloorCount || !config.templateStage) {
    // No extra floors needed, or can't clone for this project type
    return base;
  }

  // Find rows for the template stage to use for cloning
  const templateRows = base.filter(
    (row) =>
      "customId" in row &&
      String((row as any).stageName || "").trim() === config.templateStage
  );

  if (templateRows.length === 0) return base;

  const extra: BOQRow[] = [];

  // For floors beyond the named set: floors (namedFloorCount+1) through totalAboveGround
  for (let floorNum = namedFloorCount + 1; floorNum <= totalAboveGround; floorNum += 1) {
    // Generate stage name like "4th Floor", "5th Floor", etc.
    const ordinalNum = floorNum - 1; // e.g., floor 5 above ground = "4th Floor"
    const suffix = getOrdinalSuffix(ordinalNum);
    const stageName = `${ordinalNum}${suffix} Floor`;

    templateRows.forEach((sourceRow, idx) => {
      const src = sourceRow as {
        customId: string;
        customName: string;
        stageName?: string;
        source?: string;
        quantity: string;
        uom: string;
      };
      extra.push({
        customId: `extra-floor-${floorNum}-${idx}`,
        customName: substituteFloorName(src.customName, config.templateStage, stageName),
        stageName,
        source: "architect_standard",
        quantity: "",
        uom: src.uom,
        rate: undefined,
        amount: undefined,
      });
    });
  }

  // 3. Insert extra floors after the last named floor, before non-floor stages
  const nonFloorPivot = base.findIndex(
    (row) =>
      "customId" in row &&
      config.nonFloorStages.includes(String((row as any).stageName || ""))
  );

  if (nonFloorPivot === -1) {
    // No non-floor stages found, append extra floors at end
    return [...base, ...extra];
  }

  // Insert extra floors before the first non-floor stage
  return [
    ...base.slice(0, nonFloorPivot),
    ...extra,
    ...base.slice(nonFloorPivot),
  ];
}

function classifyResidentialStage(description: string) {
  const text = String(description || "").toLowerCase();

  if (/oht|overhead\s*tank|over\s*head\s*tank/.test(text)) {
    return "OHT";
  }

  if (/third\s*floor|3rd\s*floor/.test(text)) {
    return "Third Floor";
  }

  if (/second\s*floor|2nd\s*floor/.test(text)) {
    return "Second Floor";
  }

  if (/first\s*floor|1st\s*floor/.test(text)) {
    return "First Floor";
  }

  if (/terrace|roof|oht|waterproof/.test(text)) {
    return "Terrace";
  }

  if (/compound|gate|fenc|boundary|pavement|driveway/.test(text)) {
    return "Compound";
  }

  if (/basement|excavat|earth filling|footing|plinth|retaining/.test(text)) {
    return "Basement";
  }

  if (/electrical|plumbing|drain|sanitary|conduit|wiring|switch|fixture/.test(text)) {
    return "Electrical & Plumbing";
  }

  if (/plaster|paint|floor|tile|finishing|joinery|wood|door|window/.test(text)) {
    return "Finishing & Misc";
  }

  return "Ground Floor";
}

function normalizeBoqLabel(value: string) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenizeBoqLabel(value: string) {
  const stopWords = new Set([
    "the", "and", "for", "with", "from", "into", "over", "under", "per", "all", "work", "works", "item",
    "floor", "inch", "in", "of", "to", "at", "on", "or", "by", "a", "an",
  ]);

  return normalizeBoqLabel(value)
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => token.length > 2 && !stopWords.has(token));
}

function computeTemplateMatchScore(sourceName: string, templateName: string) {
  const source = normalizeBoqLabel(sourceName);
  const target = normalizeBoqLabel(templateName);
  if (!source || !target) return 0;
  if (source === target) return 1;
  if (source.includes(target) || target.includes(source)) return 0.9;

  const sourceTokens = tokenizeBoqLabel(sourceName);
  const targetTokens = tokenizeBoqLabel(templateName);
  if (!sourceTokens.length || !targetTokens.length) return 0;

  const targetSet = new Set(targetTokens);
  const sourceSet = new Set(sourceTokens);

  let overlap = 0;
  sourceSet.forEach((token) => {
    if (targetSet.has(token)) overlap += 1;
  });

  if (!overlap) return 0;
  const precision = overlap / sourceSet.size;
  const recall = overlap / targetSet.size;
  return Number((0.6 * precision + 0.4 * recall).toFixed(4));
}

function findBestTemplateForItemName(itemName: string, templates: RateTemplate[]) {
  let best: RateTemplate | null = null;
  let bestScore = 0;

  for (const template of templates) {
    const score = computeTemplateMatchScore(itemName, template.name);
    if (score > bestScore) {
      bestScore = score;
      best = template;
    }
  }

  return bestScore >= 0.45 ? best : null;
}

function mapSubmittedItemsToRows(items: api.SubmittedBOQItem[], templates: RateTemplate[]): BOQRow[] {
  const templatesByName = new Map(templates.map((template) => [normalizeBoqLabel(template.name), template]));

  return items.map((item, index) => {
    const stageName = item.stageName ? String(item.stageName).trim() || undefined : undefined;
    const heading1 = item.heading1 ? String(item.heading1).trim() || undefined : undefined;
    const heading2 = item.heading2 ? String(item.heading2).trim() || undefined : undefined;
    const matchedTemplate = templatesByName.get(normalizeBoqLabel(item.item));
    const hasGroupingContext = Boolean(stageName || heading1 || heading2);
    if (matchedTemplate && !hasGroupingContext) {
      // Plain template rows can stay linked to templates.
      // Rows carrying stage/heading metadata must remain custom so grouping survives edits.
      return {
        template: matchedTemplate,
        quantity: String(item.qty ?? ""),
        uom: item.uom || matchedTemplate.unit || "Nos",
        rate: undefined,
        amount: undefined,
      };
    }

    return {
      customId: `existing-${index}`,
      customName: matchedTemplate?.name ?? item.item,
      stageName,
      heading1,
      heading2,
      source:
        item.source === "architect_standard"
          ? "architect_standard"
          : item.source === "builder_additional"
          ? "builder_additional"
          : "architect_additional",
      quantity: String(item.qty ?? ""),
      uom: item.uom || matchedTemplate?.unit || "Nos",
      rate: undefined,
      amount: undefined,
    };
  });
}

function toSubmittedItem(row: BOQRow): api.SubmittedBOQItem | null {
  const quantity = String(row.quantity || "").trim();
  if (!quantity || Number.isNaN(Number(quantity))) {
    return null;
  }

  if ("customId" in row) {
    const item = String(row.customName || "").trim();
    return item
      ? {
          item,
          qty: quantity,
          uom: row.uom,
          source:
            row.source === "architect_standard"
              ? "architect_standard"
              : row.source === "builder_additional"
              ? "builder_additional"
              : "architect_additional",
          stageName: row.stageName || null,
          heading1: row.heading1 || null,
          heading2: row.heading2 || null,
        }
      : null;
  }

  return {
    item: row.template.name,
    qty: quantity,
    uom: row.uom,
    source: "architect_standard",
  };
}

function isAuthMissingError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err || "");
  return /missing or invalid authorization header|unauthorized|invalid token/i.test(message);
}

function resolveTemplateKind(
  searchTemplate: string | null,
  project: BOQProject | null
): BoqTemplateKind | null {
  const normalizedTemplate = String(searchTemplate || "").trim().toLowerCase();
  if (
    normalizedTemplate === "residential" ||
    normalizedTemplate === "commercial" ||
    normalizedTemplate === "industrial"
  ) {
    return normalizedTemplate as BoqTemplateKind;
  }

  const buildingType = String(project?.building_type || "")
    .trim()
    .toLowerCase();

  if (buildingType === "commercial") return "commercial";
  if (buildingType === "industrial") return "industrial";
  if (buildingType === "residential") return "residential";
  return null;
}

function formatProjectType(value: string | null | undefined) {
  const normalized = String(value || "").trim();
  if (!normalized) return "-";
  return normalized
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase())
    .join(" ");
}

function getTemplateUrl(kind: BoqTemplateKind) {
  if (kind === "commercial") return COMMERCIAL_TEMPLATE_URL;
  if (kind === "industrial") return INDUSTRIAL_TEMPLATE_URL;
  return RESIDENTIAL_TEMPLATE_URL;
}

function getTemplateLabel(kind: BoqTemplateKind) {
  if (kind === "commercial") return "commercial";
  if (kind === "industrial") return "industrial";
  return "residential";
}

async function loadBoqRowsFromTemplate(kind: BoqTemplateKind, project: BOQProject | null): Promise<BOQRow[]> {
  const response = await fetch(getTemplateUrl(kind));
  if (!response.ok) {
    throw new Error(`Failed to load ${getTemplateLabel(kind)} BOQ template`);
  }

  const raw = await response.text();
  if (!raw.trim()) {
    throw new Error(`${getTemplateLabel(kind)} BOQ template file is empty`);
  }

  let payload: any;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error(`${getTemplateLabel(kind)} BOQ template JSON is invalid`);
  }
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];

  const lineItems = rows
    .filter((row: any) => String(row?.type || "") === "line_item")
    .map((row: any, index: number) => ({
      id: index + 1,
      description: String(row?.description || "").trim(),
      unit: String(row?.unit || "Nos").trim() || "Nos",
      stage: String(row?.stage || "").trim(),
      heading1: String(row?.heading1 || "").trim(),
      heading2: String(row?.heading2 || "").trim(),
    }))
    .filter((row: { description: string }) => row.description.length > 0);

  const output: BOQRow[] = [];
  
  if (kind === "residential") {
    // For residential, group by stage and order using RESIDENTIAL_STAGE_SEQUENCE
    const grouped = new Map<string, Array<{ id: number; description: string; unit: string; heading1?: string; heading2?: string }>>();
    for (const stageName of RESIDENTIAL_STAGE_SEQUENCE) {
      grouped.set(stageName, []);
    }

    for (const item of lineItems) {
      const stage = item.stage || classifyResidentialStage(item.description);
      if (!grouped.has(stage)) grouped.set(stage, []);
      grouped.get(stage)!.push(item);
    }

    for (const stageName of RESIDENTIAL_STAGE_SEQUENCE) {
      const stageItems = grouped.get(stageName) || [];
      if (!stageItems.length) continue;

      for (const item of stageItems) {
        output.push({
          customId: `${kind}-${item.id}`,
          customName: item.description,
          stageName,
          heading1: item.heading1 || undefined,
          heading2: item.heading2 || undefined,
          source: "architect_standard",
          quantity: "",
          uom: item.unit,
          rate: undefined,
          amount: undefined,
        });
      }
    }
  } else if (kind === "commercial") {
    // For commercial, group by stage and order using COMMERCIAL_STAGE_SEQUENCE
    const grouped = new Map<string, Array<{ id: number; description: string; unit: string; heading1?: string; heading2?: string }>>();
    for (const stageName of COMMERCIAL_STAGE_SEQUENCE) {
      grouped.set(stageName, []);
    }

    for (const item of lineItems) {
      const stage = item.stage || "General";
      if (!grouped.has(stage)) grouped.set(stage, []);
      grouped.get(stage)!.push(item);
    }

    // Order: first use COMMERCIAL_STAGE_SEQUENCE, then any remaining stages
    for (const stageName of COMMERCIAL_STAGE_SEQUENCE) {
      const stageItems = grouped.get(stageName) || [];
      if (!stageItems.length) continue;

      for (const item of stageItems) {
        output.push({
          customId: `${kind}-${item.id}`,
          customName: item.description,
          stageName,
          heading1: item.heading1 || undefined,
          heading2: item.heading2 || undefined,
          source: "architect_standard",
          quantity: "",
          uom: item.unit,
          rate: undefined,
          amount: undefined,
        });
      }
    }

    // Add any other stages not in COMMERCIAL_STAGE_SEQUENCE
    for (const [stageName, items] of grouped) {
      if (!COMMERCIAL_STAGE_SEQUENCE.includes(stageName as any)) {
        for (const item of items) {
          output.push({
            customId: `${kind}-${item.id}`,
            customName: item.description,
            stageName,
            heading1: item.heading1 || undefined,
            heading2: item.heading2 || undefined,
            source: "architect_standard",
            quantity: "",
            uom: item.unit,
            rate: undefined,
            amount: undefined,
          });
        }
      }
    }
  } else {
    // For industrial and any others, preserve stages as-is
    for (const item of lineItems) {
      output.push({
        customId: `${kind}-${item.id}`,
        customName: item.description,
        stageName: item.stage || "General",
        heading1: item.heading1 || undefined,
        heading2: item.heading2 || undefined,
        source: "architect_standard",
        quantity: "",
        uom: item.unit,
        rate: undefined,
        amount: undefined,
      });
    }
  }

  return filterTemplateRowsByProjectFloors(output, project, kind);
}




export default function BOQWorkspacePage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const isViewMode = searchParams.get("mode") === "view";
  const searchTemplate = searchParams.get("template");
  const viewVersionParam = searchParams.get("version");
  const viewVersionNumber = (() => {
    if (!viewVersionParam) return undefined;
    const n = Number.parseInt(viewVersionParam, 10);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  })();
  const { user } = useAuth();
  const isArchitectFlow = user?.role === "architect";
  const isBuilderFlow = user?.role === "builder";
  const isGenericEstimationRoute = location.pathname.startsWith("/estimation/");
  const [project, setProject] = useState<BOQProject | null>(null);
  const [templates, setTemplates] = useState<RateTemplate[]>([]);
  const [boqRows, setBoqRows] = useState<BOQRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [checkingEstimate, setCheckingEstimate] = useState<boolean>(false);
  const [estimate, setEstimate] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [boqError, setBoqError] = useState<string>("");
  const [hasExistingBoq, setHasExistingBoq] = useState<boolean>(false);
  const [isEditingBoq, setIsEditingBoq] = useState<boolean>(!isViewMode);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<number | null>(null);
  const [restoredFromAutoSave, setRestoredFromAutoSave] = useState<boolean>(false);
  const [marketDistricts, setMarketDistricts] = useState<api.MarketDistrict[]>([]);
  const [marketCategories, setMarketCategories] = useState<api.MarketCategory[]>([]);
  const [selectedDistrictId, setSelectedDistrictId] = useState<string>("");
  const [selectedCategoryName, setSelectedCategoryName] = useState<string>("");
  const [marketRates, setMarketRates] = useState<api.MarketPriceRow[]>([]);
  const [allMarketRates, setAllMarketRates] = useState<api.MarketPriceRow[]>([]);
  const [loadingRates, setLoadingRates] = useState<boolean>(false);
  const [searchText, setSearchText] = useState<string>("");
  const [filterText, setFilterText] = useState<string>("");
  const [specDocumentUrl, setSpecDocumentUrl] = useState<string>("");
  const [materialGuidanceRows, setMaterialGuidanceRows] = useState<MaterialGuidanceRow[]>([]);
  const [materialSpecification, setMaterialSpecification] = useState<string>("");
  const [brandGuidance, setBrandGuidance] = useState<string>("");
  // Bulk-operation selection. Keys are originalIndex into boqRows. Cleared after
  // any structural mutation (insert/delete/hide).
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const boqApiProjectId = resolveBoqApiProjectId(projectId, project);
  const quantityInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const guidanceRowsSeededRef = useRef<boolean>(false);
  const allowDraftPersistenceRef = useRef<boolean>(true);
  // Includes both the construction shorthand units used by BOQ JSON templates
  // (cft, sft, rft, mt) and the SI-style codes used elsewhere in the app, so
  // switching between them never causes the originally-selected unit to vanish.
  const UOM_OPTIONS = [
    "cft",
    "sft",
    "rft",
    "Cu.m",
    "Sq.m",
    "Rmt",
    "Nos",
    "Tonne",
    "mt",
    "Kg",
    "KL",
    "Bag",
    "Day",
    "LS",
  ];
  const canonicalArchitectProjectId =
    String((project as BOQProject & { resolved_source_project_id?: string | null; source_project_id?: string | null })?.resolved_source_project_id ||
      (project as BOQProject & { source_project_id?: string | null })?.source_project_id ||
      projectId ||
      "").trim();
  const projectViewPath = canonicalArchitectProjectId
    ? `/architect/project/${canonicalArchitectProjectId}`
    : "/architect/projects";
  const showRateColumns = isEditingBoq;
  const isReadOnlyView = isViewMode && !isEditingBoq;
  const activeSearchText = searchText.trim();
  const activeFilterText = filterText.trim();
  const stickyTableHeaderTop = 0;
  const stickyStageTop = stickyTableHeaderTop + 38;
  const stickyTableHeaderStyle: React.CSSProperties = {
    position: "sticky",
    top: stickyTableHeaderTop,
    zIndex: 12,
    padding: "11px 12px",
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.12em",
    color: "#475569",
    background: "#f8fafc",
    borderBottom: "1px solid rgba(30, 41, 59, 0.12)",
    textAlign: "left",
    whiteSpace: "nowrap",
  };
  const boqCellStyle: React.CSSProperties = {
    padding: "10px 12px",
    borderBottom: "1px solid rgba(30, 41, 59, 0.08)",
    verticalAlign: "middle",
    color: "#1e293b",
    fontSize: 13.5,
    overflowWrap: "anywhere",
  };
  const boqControlStyle: React.CSSProperties = {
    width: "100%",
    minHeight: 38,
    padding: "7px 10px",
    borderRadius: 10,
    border: "1px solid rgba(30, 41, 59, 0.14)",
    background: "#ffffff",
    color: "#1e293b",
    fontSize: 13.5,
    outline: "none",
    boxSizing: "border-box",
  };
  const boqGuidancePayload: api.BoqMaterialGuidanceInput = {
    materialSpecification,
    brandGuidance,
    specDocumentUrl,
  };

  useEffect(() => {
    setMaterialSpecification(serializeMaterialGuidanceRows(materialGuidanceRows));
    setBrandGuidance(summarizeGuidanceBrands(materialGuidanceRows));
  }, [materialGuidanceRows]);

  const focusNextQuantityInput = (currentOriginalIndex: number) => {
    const currentVisibleIndex = visibleBoqEntries.findIndex(
      (entry) => entry.originalIndex === currentOriginalIndex
    );

    if (currentVisibleIndex < 0) return;

    const nextEntry = visibleBoqEntries[currentVisibleIndex + 1];
    if (!nextEntry) return;

    const nextInput = quantityInputRefs.current[nextEntry.originalIndex];
    nextInput?.focus();
    nextInput?.select();
  };

  const updateGuidanceRow = (index: number, field: keyof MaterialGuidanceRow, value: string) => {
    guidanceRowsSeededRef.current = true;
    setMaterialGuidanceRows((prev) =>
      prev.map((row, rowIndex) => (rowIndex === index ? { ...row, [field]: value } : row))
    );
  };

  const addGuidanceRow = () => {
    guidanceRowsSeededRef.current = true;
    setMaterialGuidanceRows((prev) => [
      ...prev,
      {
        material: "",
        brand: "",
        uom: "",
        comments: "",
      },
    ]);
  };

  const removeGuidanceRow = (index: number) => {
    guidanceRowsSeededRef.current = true;
    setMaterialGuidanceRows((prev) => prev.filter((_, rowIndex) => rowIndex !== index));
  };

  const visibleBoqRows = useMemo(
    () =>
      activeFilterText
        ? boqRows.filter((row) => normalizeBoqLabel(getBoqRowLabel(row)).includes(normalizeBoqLabel(activeFilterText)))
        : boqRows,
    [activeFilterText, boqRows]
  );

  const visibleBoqEntries = useMemo(
    () =>
      visibleBoqRows.map((row, originalIndex) => ({
        row,
        originalIndex,
      })),
    [visibleBoqRows]
  );

  let lastInsertedStageName = "";
  let lastInsertedHeading1 = "";
  let lastInsertedHeading2 = "";
  let currentStageName = "General";
  let currentHeading1 = "";
  const tableRows = visibleBoqEntries.reduce<Array<
    | { type: "stage"; stageName: string }
    | { type: "heading1"; stageName: string; heading: string }
    | { type: "heading2"; stageName: string; heading1: string; heading: string }
    | { type: "item"; row: BOQRow; originalIndex: number; serial: number }
  >>((acc, entry) => {
    const { row, originalIndex } = entry;
    const currentItemCount = acc.filter((entry) => entry.type === "item").length;
    const nextSerial = currentItemCount + 1;

    if ("customId" in row) {
      const stageName = String(row.stageName || "General").trim() || "General";
      if (lastInsertedStageName !== stageName) {
        acc.push({ type: "stage", stageName });
        lastInsertedStageName = stageName;
        lastInsertedHeading1 = "";
        lastInsertedHeading2 = "";
        currentStageName = stageName;
        currentHeading1 = "";
      }

      const heading1 = String(row.heading1 || "").trim();
      if (heading1 && lastInsertedHeading1 !== heading1) {
        acc.push({ type: "heading1", stageName: currentStageName, heading: heading1 });
        lastInsertedHeading1 = heading1;
        lastInsertedHeading2 = "";
        currentHeading1 = heading1;
      }

      const heading2 = String(row.heading2 || "").trim();
      if (heading2 && lastInsertedHeading2 !== heading2) {
        acc.push({ type: "heading2", stageName: currentStageName, heading1: currentHeading1, heading: heading2 });
        lastInsertedHeading2 = heading2;
      }
    }

    acc.push({ type: "item", row, originalIndex, serial: nextSerial });
    return acc;
  }, []);

  const backPath = isGenericEstimationRoute
    ? "/architect"
    : isArchitectFlow
    ? projectViewPath
    : user?.role === "builder"
    ? "/builder"
    : "/estimation";
  const projectTypeValue =
    project?.building_type ||
    String((project as BOQProject & { buildingType?: string | null })?.buildingType || "");

  const projectDetails = [
    { label: "Project", value: project?.name || "-" },
    { label: "Block Name", value: project?.block_name || "-" },
    { label: "Client", value: project?.client_name || "-" },
    { label: "Project Type", value: formatProjectType(projectTypeValue) },
    { label: "Location", value: project?.project_location || "-" },
    { label: "Terrain", value: project?.terrain ? project.terrain.charAt(0).toUpperCase() + project.terrain.slice(1) : "-" },
    { label: "Status", value: project?.status ? project.status.replace(/_/g, " ") : "-" },
    { label: "Created", value: project?.created_at ? formatDate(project.created_at) : "-" },
    { label: "Updated", value: project?.updated_at ? formatDate(project.updated_at) : "-" },
  ];

  const indicesForRows = (predicate: (row: Extract<BOQRow, { customId: string }>) => boolean): number[] =>
    visibleBoqEntries
      .filter(({ row }) => "customId" in row && predicate(row))
      .map(({ originalIndex }) => originalIndex);

  // Indices of all item rows under a given stage/heading block. Used to drive
  // the stage and heading checkboxes.
  const indicesUnderStage = (stageName: string): number[] =>
    indicesForRows((row) => row.stageName === stageName);

  const indicesUnderHeading1 = (stageName: string, heading1: string): number[] =>
    indicesForRows((row) => row.stageName === stageName && String(row.heading1 || "").trim() === heading1);

  const indicesUnderHeading2 = (stageName: string, heading1: string, heading2: string): number[] =>
    indicesForRows(
      (row) =>
        row.stageName === stageName &&
        String(row.heading1 || "").trim() === heading1 &&
        String(row.heading2 || "").trim() === heading2
    );

  const selectionStateFromIndices = (indices: number[]): "all" | "none" | "some" => {
    if (!indices.length) return "none";
    const selectedCount = indices.filter((i) => selectedIndices.has(i)).length;
    if (selectedCount === 0) return "none";
    if (selectedCount === indices.length) return "all";
    return "some";
  };

  const stageSelectionState = (stageName: string): "all" | "none" | "some" =>
    selectionStateFromIndices(indicesUnderStage(stageName));

  const heading1SelectionState = (stageName: string, heading1: string): "all" | "none" | "some" =>
    selectionStateFromIndices(indicesUnderHeading1(stageName, heading1));

  const heading2SelectionState = (stageName: string, heading1: string, heading2: string): "all" | "none" | "some" =>
    selectionStateFromIndices(indicesUnderHeading2(stageName, heading1, heading2));

  const toggleItemSelected = (index: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const toggleStageSelected = (stageName: string) => {
    const indices = indicesUnderStage(stageName);
    const state = stageSelectionState(stageName);
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (state === "all") {
        indices.forEach((i) => next.delete(i));
      } else {
        indices.forEach((i) => next.add(i));
      }
      return next;
    });
  };

  const toggleHeading1Selected = (stageName: string, heading1: string) => {
    const indices = indicesUnderHeading1(stageName, heading1);
    const state = heading1SelectionState(stageName, heading1);
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (state === "all") {
        indices.forEach((i) => next.delete(i));
      } else {
        indices.forEach((i) => next.add(i));
      }
      return next;
    });
  };

  const toggleHeading2Selected = (stageName: string, heading1: string, heading2: string) => {
    const indices = indicesUnderHeading2(stageName, heading1, heading2);
    const state = heading2SelectionState(stageName, heading1, heading2);
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (state === "all") {
        indices.forEach((i) => next.delete(i));
      } else {
        indices.forEach((i) => next.add(i));
      }
      return next;
    });
  };

  const isBuilderOwnedRow = (row: BOQRow | undefined): boolean =>
    Boolean(row && "customId" in row && row.source === "builder_additional");

  const selectedHasArchitectOwnedRows =
    isBuilderFlow &&
    Array.from(selectedIndices).some((idx) => {
      const row = boqRows[idx];
      return Boolean(row) && !isBuilderOwnedRow(row);
    });

  // Bulk operations driven by selectedIndices.
  const handleBulkInsertBlank = () => {
    if (selectedIndices.size === 0) return;
    const indicesDesc = Array.from(selectedIndices).sort((a, b) => b - a);
    setBoqRows((prev) => {
      const next = [...prev];
      for (const idx of indicesDesc) {
        const row = next[idx];
        if (!row) continue;
        // A blank custom row that inherits the same stage so it sits in the
        // right section. Quantity / name left empty for the user to fill in.
        const stageName = "customId" in row ? row.stageName : undefined;
        const blankRow: BOQRow = {
          customId: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          customName: "",
          stageName,
          source: isBuilderFlow ? "builder_additional" : "architect_additional",
          quantity: "",
          uom: "Nos",
          rate: undefined,
          amount: undefined,
        };
        next.splice(idx + 1, 0, blankRow);
      }
      return next;
    });
    setSelectedIndices(new Set());
  };

  const handleBulkDuplicate = () => {
    if (selectedIndices.size === 0) return;

    // Group the selection into maximal contiguous runs. Each run's duplicates
    // are inserted as a single block after the run's last index, so duplicating
    // an entire heading copies the whole section together (A B C → A B C A' B' C')
    // instead of interleaving each row with its own copy (A A' B B' C C').
    const indicesAsc = Array.from(selectedIndices).sort((a, b) => a - b);
    const runs: number[][] = [];
    let currentRun: number[] = [];
    for (const idx of indicesAsc) {
      if (currentRun.length === 0 || idx === currentRun[currentRun.length - 1] + 1) {
        currentRun.push(idx);
      } else {
        runs.push(currentRun);
        currentRun = [idx];
      }
    }
    if (currentRun.length) runs.push(currentRun);

    setBoqRows((prev) => {
      const next = [...prev];
      // Process runs back-to-front so earlier inserts don't shift later runs.
      for (let i = runs.length - 1; i >= 0; i--) {
        const run = runs[i];
        const insertAt = run[run.length - 1] + 1;
        const duplicates = run
          .map((idx) => next[idx])
          .filter((r): r is BOQRow => Boolean(r))
          .map((r) => {
            const duplicate = duplicateBoqRow(r);
            if (isBuilderFlow && "customId" in duplicate) {
              return { ...duplicate, source: "builder_additional" as const };
            }
            return duplicate;
          });
        next.splice(insertAt, 0, ...duplicates);
      }
      return next;
    });
    setSelectedIndices(new Set());
  };

  const handleBulkDelete = () => {
    if (selectedIndices.size === 0) return;
    if (selectedHasArchitectOwnedRows) {
      alert("Builders can delete only BOQ items created by them.");
      return;
    }
    if (!window.confirm(`Delete ${selectedIndices.size} row${selectedIndices.size === 1 ? "" : "s"}?`)) return;
    setBoqRows((prev) => prev.filter((_, idx) => !selectedIndices.has(idx)));
    setSelectedIndices(new Set());
  };

  const handleBulkToggleHide = () => {
    if (selectedIndices.size === 0) return;
    // If every selected row is already hidden, unhide. Otherwise hide them all.
    const allHidden = Array.from(selectedIndices).every((idx) => boqRows[idx]?.hidden === true);
    setBoqRows((prev) =>
      prev.map((row, idx) =>
        selectedIndices.has(idx) ? ({ ...row, hidden: !allHidden } as BOQRow) : row
      )
    );
    setSelectedIndices(new Set());
  };

  // Group selectedIndices into maximal contiguous runs. Shared by the move
  // handlers — a heading checkbox cascades to all items under that stage, so
  // a heading selection naturally yields a single contiguous run that moves
  // as one block.
  const selectedContiguousRuns = (): number[][] => {
    if (selectedIndices.size === 0) return [];
    const asc = Array.from(selectedIndices).sort((a, b) => a - b);
    const runs: number[][] = [];
    let cur: number[] = [];
    for (const idx of asc) {
      if (cur.length === 0 || idx === cur[cur.length - 1] + 1) cur.push(idx);
      else {
        runs.push(cur);
        cur = [idx];
      }
    }
    if (cur.length) runs.push(cur);
    return runs;
  };

  // Move Up / Down operate on exactly ONE block at a time. When the selection
  // is split across two or more non-contiguous runs, both buttons are disabled
  // so the user has to commit to which block they want to nudge.
  const canMoveSelectionUp = (): boolean => {
    if (selectedHasArchitectOwnedRows) return false;
    const runs = selectedContiguousRuns();
    if (runs.length !== 1) return false;
    return runs[0][0] > 0;
  };

  const canMoveSelectionDown = (): boolean => {
    if (selectedHasArchitectOwnedRows) return false;
    const runs = selectedContiguousRuns();
    if (runs.length !== 1) return false;
    const lastIdx = boqRows.length - 1;
    const run = runs[0];
    return run[run.length - 1] < lastIdx;
  };

  // Move the selected contiguous run up by swapping it with the single row
  // above it. Selection is updated to follow the moved rows so the user can
  // keep clicking ↑ to keep nudging. No-op when the selection is split across
  // multiple non-contiguous runs.
  const handleBulkMoveUp = () => {
    if (selectedHasArchitectOwnedRows) {
      alert("Builders can move only BOQ items created by them.");
      return;
    }
    const runs = selectedContiguousRuns();
    if (runs.length !== 1) return;

    setBoqRows((prev) => {
      const next = [...prev];
      // Process runs top-to-bottom so an upward shift can't collide with a
      // run above it that hasn't moved yet.
      for (const run of runs) {
        const start = run[0];
        const end = run[run.length - 1];
        if (start === 0) continue; // pinned to top — skip
        // Swap the row at (start - 1) with the entire run [start..end].
        const above = next.splice(start - 1, 1)[0];
        next.splice(end, 0, above);
      }
      return next;
    });

    setSelectedIndices((prev) => {
      const sorted = Array.from(prev).sort((a, b) => a - b);
      const next = new Set<number>();
      // Re-derive runs against the *pre-move* selection so we know which
      // runs were able to move and which were pinned.
      const runs2: number[][] = [];
      let cur: number[] = [];
      for (const idx of sorted) {
        if (cur.length === 0 || idx === cur[cur.length - 1] + 1) cur.push(idx);
        else {
          runs2.push(cur);
          cur = [idx];
        }
      }
      if (cur.length) runs2.push(cur);
      for (const run of runs2) {
        const shifted = run[0] === 0;
        for (const idx of run) next.add(shifted ? idx : idx - 1);
      }
      return next;
    });
  };

  // Move the selected contiguous run down by swapping it with the single row
  // below it. Mirror of handleBulkMoveUp; same single-block restriction.
  const handleBulkMoveDown = () => {
    if (selectedHasArchitectOwnedRows) {
      alert("Builders can move only BOQ items created by them.");
      return;
    }
    const runs = selectedContiguousRuns();
    if (runs.length !== 1) return;

    setBoqRows((prev) => {
      const next = [...prev];
      const lastIdx = next.length - 1;
      // Process runs bottom-to-top so a downward shift can't collide.
      for (let i = runs.length - 1; i >= 0; i--) {
        const run = runs[i];
        const start = run[0];
        const end = run[run.length - 1];
        if (end >= lastIdx) continue; // pinned to bottom — skip
        // Swap the row at (end + 1) with the entire run [start..end].
        const below = next.splice(end + 1, 1)[0];
        next.splice(start, 0, below);
      }
      return next;
    });

    setSelectedIndices((prev) => {
      const sorted = Array.from(prev).sort((a, b) => a - b);
      const next = new Set<number>();
      const runs2: number[][] = [];
      let cur: number[] = [];
      for (const idx of sorted) {
        if (cur.length === 0 || idx === cur[cur.length - 1] + 1) cur.push(idx);
        else {
          runs2.push(cur);
          cur = [idx];
        }
      }
      if (cur.length) runs2.push(cur);
      const lastIdx = boqRows.length - 1;
      for (const run of runs2) {
        const shifted = run[run.length - 1] < lastIdx;
        for (const idx of run) next.add(shifted ? idx + 1 : idx);
      }
      return next;
    });
  };

  useEffect(() => {
    setIsEditingBoq(!isViewMode);
    setEstimate(null);
    setRestoredFromAutoSave(false);
    setLastAutoSavedAt(null);
    allowDraftPersistenceRef.current = true;
  }, [isViewMode, projectId]);

  useEffect(() => {
    async function load() {
      if (!projectId) return;
      setLoading(true);
      setBoqError("");
      try {
        const [proj, tmpls] = await Promise.all([api.fetchProject(projectId), api.fetchTemplates()]);
        setProject(proj);
        setTemplates(tmpls);

        if (isViewMode) {
          const resolvedApiProjectId = resolveBoqApiProjectId(projectId, proj);
          if (!resolvedApiProjectId) {
            setBoqError("This estimation workspace is not linked to a source project BOQ.");
            setHasExistingBoq(false);
            setBoqRows([]);
            return;
          }

          const submitted = await api.fetchSubmittedBOQ(resolvedApiProjectId, viewVersionNumber);
          const submittedItems = Array.isArray(submitted.items) ? submitted.items : [];
          setHasExistingBoq(submittedItems.length > 0);
          setBoqRows(mapSubmittedItemsToRows(submittedItems, tmpls));
          setSpecDocumentUrl(String(submitted.spec_document_url || ""));
          setMaterialGuidanceRows(parseMaterialGuidanceRows(submitted.material_specification));
          guidanceRowsSeededRef.current = true;
          if (!submittedItems.length) {
            setBoqError(
              viewVersionNumber
                ? `BOQ version v${viewVersionNumber} is empty or unavailable.`
                : "No submitted BOQ is available for this project."
            );
          }
        } else {
          setHasExistingBoq(false);
          setSpecDocumentUrl("");
          setMaterialGuidanceRows([]);
          guidanceRowsSeededRef.current = false;
          const defaultRows: BOQRow[] = tmpls.map((t) => ({
            template: t,
            quantity: "",
            uom: t.unit || UOM_OPTIONS[0],
            rate: undefined,
            amount: undefined,
          }));

          const draft = projectId ? readDraft(projectId) : null;
          if (draft?.rows?.length) {
            setBoqRows(draft.rows);
            setRestoredFromAutoSave(true);
            setLastAutoSavedAt(draft.savedAt);
          } else {
            const templateKind = resolveTemplateKind(searchTemplate, proj);
            if (templateKind) {
              try {
                const templateRows = await loadBoqRowsFromTemplate(templateKind, proj);
                if (templateRows.length > 0) {
                  setBoqRows(templateRows);
                } else {
                  setBoqRows(defaultRows);
                }
              } catch (templateErr) {
                console.error(`Failed to load ${templateKind} template rows:`, templateErr);
                setBoqRows(defaultRows);
              }
            } else {
              setBoqRows(defaultRows);
            }
          }
        }
      } catch (err) {
        if (!isAuthMissingError(err)) {
          console.error("Failed to load project/templates:", err);
        }
        if (isViewMode) {
          setBoqError("Unable to load the submitted BOQ for this project.");
          setBoqRows([]);
          setHasExistingBoq(false);
        }
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [projectId, isViewMode, searchTemplate, viewVersionNumber]);

  useEffect(() => {
    if (!isArchitectFlow || isViewMode) return;
    if (guidanceRowsSeededRef.current) return;
    if (materialGuidanceRows.length > 0) return;
    if (allMarketRates.length === 0) return;

    guidanceRowsSeededRef.current = true;
    setMaterialGuidanceRows(marketRatesToGuidanceRows(allMarketRates));
  }, [isArchitectFlow, isViewMode, allMarketRates, materialGuidanceRows.length]);

  useEffect(() => {
    if (!isArchitectFlow) {
      setMarketDistricts([]);
      setMarketCategories([]);
      setMarketRates([]);
      setAllMarketRates([]);
      return;
    }

    async function loadRateFilters() {
      try {
        const [districts, categories] = await Promise.all([
          api.fetchMarketDistricts(),
          api.fetchMarketCategories(),
        ]);

        setMarketDistricts(districts);
        setMarketCategories(categories);

        const byLocation = (project?.project_location || "").toLowerCase();
        const matchedDistrict =
          districts.find((d) => byLocation.includes(String(d.name || "").toLowerCase())) || districts[0];

        if (matchedDistrict?.id) {
          setSelectedDistrictId(matchedDistrict.id);

          // Fetch all categories' prices in parallel to seed the Brand Guidance table
          api.fetchAllMarketDistrictPrices(matchedDistrict.id)
            .then((rows) => setAllMarketRates(rows))
            .catch((err) => {
              if (!isAuthMissingError(err)) {
                console.error("Failed to load all market rates for guidance:", err);
              }
            });
        }

        if (categories[0]?.name) {
          setSelectedCategoryName(categories[0].name);
        }
      } catch (err) {
        if (!isAuthMissingError(err)) {
          console.error("Failed to load market rate filters:", err);
        }
      }
    }

    loadRateFilters();
  }, [isArchitectFlow, project?.project_location]);

  useEffect(() => {
    if (!isArchitectFlow || !selectedDistrictId || !selectedCategoryName) {
      setMarketRates([]);
      return;
    }

    async function loadMarketRates() {
      setLoadingRates(true);
      try {
        const rows = await api.fetchMarketDistrictCategoryPrices(selectedDistrictId, selectedCategoryName);
        setMarketRates(rows);
      } catch (err) {
        if (!isAuthMissingError(err)) {
          console.error("Failed to load market rates:", err);
        }
        setMarketRates([]);
      } finally {
        setLoadingRates(false);
      }
    }

    // Re-fetch all-categories prices for the Brand Guidance table when the district changes
    api.fetchAllMarketDistrictPrices(selectedDistrictId)
      .then((rows) => setAllMarketRates(rows))
      .catch((err) => {
        if (!isAuthMissingError(err)) {
          console.error("Failed to reload all market rates for guidance:", err);
        }
      });

    loadMarketRates();
  }, [isArchitectFlow, selectedDistrictId, selectedCategoryName]);

  useEffect(() => {
    if (!projectId || isViewMode || !isEditingBoq) return;

    const persistDraft = () => {
      if (!allowDraftPersistenceRef.current) return;
      if (!hasMeaningfulDraftRows(boqRows)) return;
      writeDraft(projectId, boqRows);
      setLastAutoSavedAt(Date.now());
    };

    const intervalId = window.setInterval(persistDraft, 30_000);
    const onBeforeUnload = () => persistDraft();

    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [projectId, isViewMode, isEditingBoq, boqRows]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="panel p-10 text-center text-sm font-medium text-[#64748b]">
          Loading project...
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="space-y-4">
        <div className="panel p-10 text-center space-y-4">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · PWD SOR Estimation
          </div>
          <p className="text-base font-semibold text-red-700">Project not found</p>
          <div className="flex justify-center">
            <button type="button" className="posh-btn-olive" onClick={() => navigate(backPath)}>
              <ArrowLeft className="h-4 w-4" />
              Back to Projects
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 space-y-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                PlanOHub.in · PWD SOR Estimation
              </span>
              {viewVersionNumber ? (
                <StatusPill variant="neutral">v{viewVersionNumber}</StatusPill>
              ) : null}
              {isReadOnlyView ? <StatusPill variant="warning">Read Only</StatusPill> : null}
            </div>
            <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b] break-words">
              Bill of Quantity (BOQ)
            </h1>
            {project?.client_name ? (
              <p className="mt-1.5 text-sm text-[#64748b] break-words">
                {project.client_name} — {project.project_location || "No location"}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isArchitectFlow && isViewMode && hasExistingBoq ? (
              <>
                <button
                  type="button"
                  className="posh-btn-ghost"
                  onClick={async () => {
                    if (!projectId || !boqApiProjectId) {
                      alert("Unable to resolve project for cloning.");
                      return;
                    }
                    const items = boqRows
                      .map(toSubmittedItem)
                      .filter((row): row is api.SubmittedBOQItem => Boolean(row));
                    if (!items.length) {
                      alert("There are no items to clone.");
                      return;
                    }
                    setSubmitting(true);
                    try {
                      await api.submitNewBOQ(boqApiProjectId, items, boqGuidancePayload);
                      allowDraftPersistenceRef.current = false;
                      clearDraft(projectId);
                      clearAllBoqDrafts();
                      setRestoredFromAutoSave(false);
                      setLastAutoSavedAt(null);
                      alert("BOQ cloned as a new version.");
                      navigate(projectViewPath);
                    } catch (err: any) {
                      alert(err?.message || "Failed to clone BOQ");
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  disabled={submitting || loading}
                  title="Save the items currently shown as a brand new BOQ version"
                >
                  <Copy className="h-4 w-4" />
                  <span>Clone</span>
                </button>
                {isReadOnlyView ? (
                  <button
                    type="button"
                    className="posh-btn-olive"
                    onClick={() => setIsEditingBoq(true)}
                    title="Edit the items in this BOQ version in place"
                  >
                    <Pencil className="h-4 w-4" />
                    <span>Amend</span>
                  </button>
                ) : null}
              </>
            ) : null}
            <button
              type="button"
              className="posh-btn-ghost"
              onClick={() => navigate(isArchitectFlow ? projectViewPath : backPath)}
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back</span>
            </button>
          </div>
        </div>

        {/* Project Details Band */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-4">
          {projectDetails.map((detail) => (
            <div key={detail.label} className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                {detail.label}
              </div>
              <div className="mt-1 text-sm font-semibold text-[#1e293b] break-words">
                {detail.value}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Main BOQ Workspace Panel */}
      <div className="panel p-5 sm:p-6 space-y-4">
        {boqError ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700 break-words">
            {boqError}
          </div>
        ) : null}

        {!isViewMode && isEditingBoq && lastAutoSavedAt ? (
          <div
            className={`rounded-xl border px-4 py-2.5 text-xs sm:text-[13px] ${
              restoredFromAutoSave
                ? "border-emerald-200 bg-emerald-50 font-semibold text-emerald-800"
                : "border-[#1e293b]/10 bg-[#f8fafc] font-medium text-[#64748b]"
            }`}
          >
            {restoredFromAutoSave
              ? `Restored auto-saved BOQ draft from ${formatDate(new Date(lastAutoSavedAt))} | `
              : ""}
            Auto-saved every 30 seconds. Last saved at {formatDate(new Date(lastAutoSavedAt))}
          </div>
        ) : null}

        {/* Sticky Search / Filter & Bulk Actions */}
        <div className="sticky top-0 z-[18] space-y-3 bg-white pt-1 pb-1">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-4">
            <label className="grid gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Search
              </span>
              <input
                type="text"
                value={searchText}
                onChange={(e) => {
                  const value = e.target.value;
                  setSearchText(value);
                  if (value.trim()) setFilterText("");
                }}
                disabled={Boolean(activeFilterText)}
                placeholder="Highlight matching item text"
                className="posh-input w-full"
                style={{ opacity: activeFilterText ? 0.55 : 1 }}
              />
            </label>
            <label className="grid gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Filter
              </span>
              <input
                type="text"
                value={filterText}
                onChange={(e) => {
                  const value = e.target.value;
                  setFilterText(value);
                  if (value.trim()) setSearchText("");
                }}
                disabled={Boolean(activeSearchText)}
                placeholder="Hide non-matching items"
                className="posh-input w-full"
                style={{ opacity: activeSearchText ? 0.55 : 1 }}
              />
            </label>
            <div className="text-[13px] leading-relaxed text-[#64748b] md:pb-1">
              Search highlights matching line items. Filter hides every row that does not match.
            </div>
          </div>

          {isEditingBoq && selectedIndices.size > 0 ? (
            <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 py-2.5 shadow-sm">
              <span className="text-[13px] font-bold text-[#1e293b] tabular-mono">
                {selectedIndices.size} selected
              </span>
              <ExcelIconButton
                label="Insert"
                tone="insert"
                onClick={handleBulkInsertBlank}
                title="Insert a blank row directly below each selected row"
              />
              <ExcelIconButton
                label="Duplicate"
                tone="duplicate"
                onClick={handleBulkDuplicate}
                title="Insert a copy of each selected row (with the same text) directly below it"
              />
              <ExcelIconButton
                label="Move Up"
                tone="moveUp"
                onClick={handleBulkMoveUp}
                disabled={!canMoveSelectionUp()}
                title={
                  selectedHasArchitectOwnedRows
                    ? "Builders can move only BOQ items they created"
                    : "Move each selected run of rows up by one position. A heading checkbox moves the whole block."
                }
              />
              <ExcelIconButton
                label="Move Down"
                tone="moveDown"
                onClick={handleBulkMoveDown}
                disabled={!canMoveSelectionDown()}
                title={
                  selectedHasArchitectOwnedRows
                    ? "Builders can move only BOQ items they created"
                    : "Move each selected run of rows down by one position. A heading checkbox moves the whole block."
                }
              />
              <ExcelIconButton
                label="Delete"
                tone="delete"
                onClick={handleBulkDelete}
                disabled={selectedHasArchitectOwnedRows}
                title={
                  selectedHasArchitectOwnedRows
                    ? "Builders can delete only BOQ items they created"
                    : "Delete the selected rows"
                }
              />
              <ExcelIconButton
                label="Hide"
                tone="hide"
                onClick={handleBulkToggleHide}
                title="Toggle the hidden flag on the selected rows"
              />
              <button
                type="button"
                className="ml-auto bg-transparent border-0 text-xs font-semibold text-[#64748b] hover:text-[#1e293b] underline cursor-pointer px-2 py-1"
                onClick={() => setSelectedIndices(new Set())}
              >
                Clear selection
              </button>
            </div>
          ) : null}
        </div>

        {/* Source Legend */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
            BOQ Source:
          </span>
          <span
            className="inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold"
            style={{
              background: boqSourceLegend.architectAdditional.badgeBg,
              color: boqSourceLegend.architectAdditional.badgeText,
            }}
          >
            {boqSourceLegend.architectAdditional.label}
          </span>
          <span
            className="inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold"
            style={{
              background: boqSourceLegend.builderAdditional.badgeBg,
              color: boqSourceLegend.builderAdditional.badgeText,
            }}
          >
            {boqSourceLegend.builderAdditional.label}
          </span>
        </div>

        {/* Main BOQ Table */}
        <div>
          <TableWrapper
            stickyHeaderTop={stickyTableHeaderTop}
            style={{
              maxHeight: "calc(100vh - 300px)",
              overflowY: "auto",
              overscrollBehavior: "contain",
              borderRadius: "16px",
              border: "1px solid rgba(30, 41, 59, 0.10)",
              background: "#ffffff",
              marginBottom: 0,
            }}
          >
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
              <thead>
                <tr>
                  {isEditingBoq ? (
                    <th style={{ ...stickyTableHeaderStyle, width: 42, textAlign: "center" }} aria-label="Select" />
                  ) : null}
                  <th style={{ ...stickyTableHeaderStyle, width: 58, textAlign: "center" }}>#</th>
                  <th style={stickyTableHeaderStyle}>Item Name</th>
                  <th style={{ ...stickyTableHeaderStyle, width: 100 }}>Qty</th>
                  <th style={{ ...stickyTableHeaderStyle, width: 104 }}>UOM</th>
                  {showRateColumns ? (
                    <th style={{ ...stickyTableHeaderStyle, width: 120, textAlign: "right" }}>Rate</th>
                  ) : null}
                  {showRateColumns ? (
                    <th style={{ ...stickyTableHeaderStyle, width: 130, textAlign: "right" }}>Amount</th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {visibleBoqRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={(showRateColumns ? 6 : 4) + (isEditingBoq ? 1 : 0)}
                      className="px-6 py-10 text-center text-sm text-[#64748b]"
                    >
                      {activeFilterText
                        ? "No BOQ items match the current filter."
                        : isViewMode
                        ? "No submitted BOQ rows to display."
                        : "No BOQ rows available."}
                    </td>
                  </tr>
                ) : null}
                {tableRows.map((entry, entryIndex) => {
                  if (entry.type === "stage") {
                    const stageState = stageSelectionState(entry.stageName);
                    return (
                      <tr key={`stage-${entry.stageName}`}>
                        {isEditingBoq ? (
                          <td
                            style={{
                              ...boqCellStyle,
                              width: 42,
                              textAlign: "center",
                              background: "#f1f5f9",
                              position: "sticky",
                              top: stickyStageTop,
                              zIndex: 11,
                              borderBottom: "1px solid rgba(30, 41, 59, 0.12)",
                            }}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Select all rows under ${entry.stageName}`}
                              checked={stageState === "all"}
                              ref={(el) => {
                                if (el) el.indeterminate = stageState === "some";
                              }}
                              onChange={() => toggleStageSelected(entry.stageName)}
                            />
                          </td>
                        ) : null}
                        <td
                          colSpan={showRateColumns ? 6 : 4}
                          style={{
                            ...boqCellStyle,
                            background: "#f1f5f9",
                            fontWeight: 700,
                            color: "#1e293b",
                            borderLeft: "3px solid #A8AE8A",
                            position: "sticky",
                            top: stickyStageTop,
                            zIndex: 10,
                            borderBottom: "1px solid rgba(30, 41, 59, 0.12)",
                            fontSize: 12.5,
                            textTransform: "uppercase",
                            letterSpacing: "0.06em",
                          }}
                        >
                          {entry.stageName}
                        </td>
                      </tr>
                    );
                  }

                  if (entry.type === "heading1" || entry.type === "heading2") {
                    const isSubHeading = entry.type === "heading2";
                    const selectionState =
                      entry.type === "heading1"
                        ? heading1SelectionState(entry.stageName, entry.heading)
                        : heading2SelectionState(entry.stageName, entry.heading1, entry.heading);

                    return (
                      <tr key={`${entry.type}-${entry.heading}-${entryIndex}`}>
                        {isEditingBoq ? (
                          <td
                            style={{
                              ...boqCellStyle,
                              width: 42,
                              textAlign: "center",
                              background: "#f8fafc",
                            }}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Select all rows under ${entry.heading}`}
                              checked={selectionState === "all"}
                              ref={(el) => {
                                if (el) el.indeterminate = selectionState === "some";
                              }}
                              onChange={() => {
                                if (entry.type === "heading1") {
                                  toggleHeading1Selected(entry.stageName, entry.heading);
                                } else {
                                  toggleHeading2Selected(entry.stageName, entry.heading1, entry.heading);
                                }
                              }}
                            />
                          </td>
                        ) : null}
                        <td
                          colSpan={showRateColumns ? 6 : 4}
                          style={{
                            ...boqCellStyle,
                            background: "#f8fafc",
                            fontWeight: isSubHeading ? 600 : 700,
                            color: isSubHeading ? "#475569" : "#1e293b",
                            borderLeft: isSubHeading ? "3px solid #cbd5e1" : "3px solid #788054",
                            paddingLeft: isSubHeading ? 24 : 16,
                            fontSize: isSubHeading ? 13 : 13.5,
                          }}
                        >
                          {entry.heading}
                        </td>
                      </tr>
                    );
                  }

                  const { row, originalIndex, serial } = entry;
                  const sourceTone = getBoqSourceTone((row as { source?: string }).source);
                  const hiddenRowStyle: React.CSSProperties = row.hidden
                    ? { opacity: 0.45, fontStyle: "italic", background: "#f8fafc" }
                    : {};
                  const rowStyle: React.CSSProperties = {
                    ...(sourceTone ? { background: sourceTone.rowBg } : {}),
                    ...hiddenRowStyle,
                  };
                  if ("customId" in row) {
                    return (
                      <tr key={row.customId} style={rowStyle}>
                        {isEditingBoq ? (
                          <td style={{ ...boqCellStyle, width: 42, textAlign: "center" }}>
                            <input
                              type="checkbox"
                              aria-label={`Select row ${serial}`}
                              checked={selectedIndices.has(originalIndex)}
                              onChange={() => toggleItemSelected(originalIndex)}
                            />
                          </td>
                        ) : null}
                        <td style={{ ...boqCellStyle, textAlign: "center", fontSize: 12.5, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                          {serial}
                          {row.hidden ? <span style={{ display: "block", fontSize: 10, color: "#94a3b8" }}>hidden</span> : null}
                        </td>
                        <td style={boqCellStyle}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              {isEditingBoq ? (
                                <HighlightedInput
                                  placeholder="Custom BOQ item"
                                  style={boqControlStyle}
                                  value={row.customName}
                                  query={activeSearchText}
                                  onChange={(val) => {
                                    setBoqRows((prev) =>
                                      prev.map((r, i) => (i === originalIndex ? { ...r, customName: val } : r))
                                    );
                                  }}
                                />
                              ) : (
                                <span className="break-words">{renderHighlightedText(row.customName, activeSearchText)}</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td style={boqCellStyle}>
                          {isEditingBoq ? (
                            <input
                              type="number"
                              min="0"
                              style={{ ...boqControlStyle, width: 84, fontVariantNumeric: "tabular-nums" }}
                              value={row.quantity}
                              ref={(el) => {
                                quantityInputRefs.current[originalIndex] = el;
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter") return;
                                event.preventDefault();
                                focusNextQuantityInput(originalIndex);
                              }}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBoqRows((prev) =>
                                  prev.map((r, i) => (i === originalIndex ? { ...r, quantity: val } : r))
                                );
                              }}
                            />
                          ) : (
                            <span className="tabular-mono">{row.quantity || "-"}</span>
                          )}
                        </td>
                        <td style={boqCellStyle}>
                          {isEditingBoq ? (
                            <select
                              style={{ ...boqControlStyle, width: 88 }}
                              value={row.uom}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBoqRows((prev) =>
                                  prev.map((r, i) => (i === originalIndex ? { ...r, uom: val } : r))
                                );
                              }}
                            >
                              {[row.uom, ...UOM_OPTIONS.filter((u) => u !== row.uom)].map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span>{row.uom || "-"}</span>
                          )}
                        </td>
                        {showRateColumns ? (
                          <td style={{ ...boqCellStyle, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                            {row.rate != null ? formatINR(row.rate, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
                          </td>
                        ) : null}
                        {showRateColumns ? (
                          <td style={{ ...boqCellStyle, textAlign: "right", fontVariantNumeric: "tabular-nums", fontWeight: 700, whiteSpace: "nowrap" }}>
                            {row.amount != null ? formatINR(row.amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
                          </td>
                        ) : null}
                      </tr>
                    );
                  } else {
                    return (
                      <tr key={row.template.id} style={rowStyle}>
                        {isEditingBoq ? (
                          <td style={{ ...boqCellStyle, width: 42, textAlign: "center" }}>
                            <input
                              type="checkbox"
                              aria-label={`Select row ${serial}`}
                              checked={selectedIndices.has(originalIndex)}
                              onChange={() => toggleItemSelected(originalIndex)}
                            />
                          </td>
                        ) : null}
                        <td style={{ ...boqCellStyle, textAlign: "center", fontSize: 12.5, color: "#64748b", fontVariantNumeric: "tabular-nums" }}>
                          {serial}
                          {row.hidden ? <span style={{ display: "block", fontSize: 10, color: "#94a3b8" }}>hidden</span> : null}
                        </td>
                        <td style={boqCellStyle}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <div style={{ flex: 1, minWidth: 0 }} className="break-words">
                              {renderHighlightedText(row.template.name, activeSearchText)}
                            </div>
                          </div>
                        </td>
                        <td style={boqCellStyle}>
                          {isEditingBoq ? (
                            <input
                              type="number"
                              min="0"
                              style={{ ...boqControlStyle, width: 84, fontVariantNumeric: "tabular-nums" }}
                              value={row.quantity}
                              ref={(el) => {
                                quantityInputRefs.current[originalIndex] = el;
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter") return;
                                event.preventDefault();
                                focusNextQuantityInput(originalIndex);
                              }}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBoqRows((prev) =>
                                  prev.map((r, i) => (i === originalIndex ? { ...r, quantity: val } : r))
                                );
                              }}
                            />
                          ) : (
                            <span className="tabular-mono">{row.quantity || "-"}</span>
                          )}
                        </td>
                        <td style={boqCellStyle}>
                          {isEditingBoq ? (
                            <select
                              style={{ ...boqControlStyle, width: 88 }}
                              value={row.uom}
                              onChange={(e) => {
                                const val = e.target.value;
                                setBoqRows((prev) =>
                                  prev.map((r, i) => (i === originalIndex ? { ...r, uom: val } : r))
                                );
                              }}
                            >
                              {[row.uom, ...UOM_OPTIONS.filter((u) => u !== row.uom)].map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span>{row.uom || "-"}</span>
                          )}
                        </td>
                        {showRateColumns ? (
                          <td style={{ ...boqCellStyle, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                            {row.rate != null ? formatINR(row.rate, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
                          </td>
                        ) : null}
                        {showRateColumns ? (
                          <td style={{ ...boqCellStyle, textAlign: "right", fontVariantNumeric: "tabular-nums", fontWeight: 700, whiteSpace: "nowrap" }}>
                            {row.amount != null ? formatINR(row.amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
                          </td>
                        ) : null}
                      </tr>
                    );
                  }
                })}
              </tbody>
            </table>
          </TableWrapper>
        </div>

        {/* Footer Actions & Total */}
        {isEditingBoq ? (
          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="posh-btn-olive"
                onClick={async () => {
                  setCheckingEstimate(true);
                  try {
                    const templatesByName = new Map(
                      templates.map((template) => [normalizeBoqLabel(template.name), template])
                    );

                    const updatedRows = await Promise.all(
                      boqRows.map(async (row) => {
                        const qty = parseFloat(row.quantity);
                        if (!qty || isNaN(qty)) return { ...row, rate: undefined, amount: undefined };

                        if ("customId" in row) {
                          const matchedTemplate =
                            templatesByName.get(normalizeBoqLabel(row.customName)) ||
                            findBestTemplateForItemName(row.customName, templates);
                          if (!matchedTemplate) {
                            return { ...row, rate: undefined, amount: undefined };
                          }

                          try {
                            const computed = await api.computeRate({
                              template_id: matchedTemplate.id,
                              location_zone_id: project.location_zone_id,
                              conveyance_distance_km: project.default_conveyance_distance_km,
                              terrain: project.terrain,
                            });
                            const rate = Number(computed.final_rate);
                            return {
                              ...row,
                              rate: Number.isFinite(rate) ? rate : undefined,
                              amount: Number.isFinite(rate) ? rate * qty : undefined,
                            };
                          } catch (err) {
                            console.error("Failed to compute PWD rate for custom item:", row.customName, err);
                            return { ...row, rate: undefined, amount: undefined };
                          }
                        }

                        // Fetch computed PWD/SOR rate from backend rate engine.
                        try {
                          const computed = await api.computeRate({
                            template_id: row.template.id,
                            location_zone_id: project.location_zone_id,
                            conveyance_distance_km: project.default_conveyance_distance_km,
                            terrain: project.terrain,
                          });
                          const rate = Number(computed.final_rate);
                          return {
                            ...row,
                            rate: Number.isFinite(rate) ? rate : undefined,
                            amount: Number.isFinite(rate) ? rate * qty : undefined,
                          };
                        } catch (err) {
                          console.error("Failed to compute PWD rate for template:", row.template.id, err);
                          return { ...row, rate: undefined, amount: undefined };
                        }
                      })
                    );
                    setBoqRows(updatedRows);
                    setEstimate(updatedRows.reduce((sum, r) => sum + (r.amount || 0), 0));
                  } finally {
                    setCheckingEstimate(false);
                  }
                }}
                disabled={loading || checkingEstimate}
              >
                <Calculator className="h-4 w-4" />
                <span>{checkingEstimate ? "Checking..." : "Check Estimate"}</span>
              </button>
              <button
                type="button"
                className="posh-btn-charcoal"
                onClick={async () => {
                  setSubmitting(true);
                  try {
                    if (isViewMode && projectId) {
                      const items = boqRows
                        .map(toSubmittedItem)
                        .filter((row): row is api.SubmittedBOQItem => Boolean(row));
                      // In view mode the architect is editing a specific BOQ version.
                      // Pass that version so the backend updates it in place rather
                      // than creating a new version.
                      await api.updateSubmittedBOQ(
                        boqApiProjectId,
                        items,
                        viewVersionNumber,
                        boqGuidancePayload
                      );
                      allowDraftPersistenceRef.current = false;
                      clearDraft(projectId);
                      clearAllBoqDrafts();
                      setRestoredFromAutoSave(false);
                      setLastAutoSavedAt(null);
                      alert("BOQ updated successfully!");
                      setHasExistingBoq(items.length > 0);
                      setBoqRows(mapSubmittedItemsToRows(items, templates));
                      setIsEditingBoq(false);
                      setEstimate(null);
                      return;
                    }

                    if (!projectId) {
                      alert("No project selected.");
                      return;
                    }

                    if (!boqApiProjectId) {
                      alert("Unable to resolve project for BOQ submission.");
                      return;
                    }

                    const items = boqRows
                      .map(toSubmittedItem)
                      .filter((row): row is api.SubmittedBOQItem => Boolean(row));

                    if (!items.length) {
                      alert("Please fill in at least one item quantity before saving.");
                      return;
                    }

                    await api.submitNewBOQ(boqApiProjectId, items, boqGuidancePayload);
                    allowDraftPersistenceRef.current = false;
                    clearDraft(projectId);
                    clearAllBoqDrafts();
                    setRestoredFromAutoSave(false);
                    setLastAutoSavedAt(null);
                    alert("BOQ saved successfully!");
                    navigate(projectViewPath);
                  } catch (err: any) {
                    const message = String(err?.message || "Failed to save BOQ.");
                    alert(message);
                    console.error("Save BOQ failed:", err);
                  } finally {
                    setSubmitting(false);
                  }
                }}
                disabled={submitting || loading}
              >
                <Save className="h-4 w-4" />
                <span>{isViewMode ? "Save Updated BOQ" : "Save BOQ"}</span>
              </button>
            </div>

            {showRateColumns && estimate != null ? (
              <div className="rounded-xl bg-[#1e293b] px-4 py-2.5 text-white flex items-center gap-3">
                <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/70">
                  Total Estimate
                </span>
                <span className="text-lg font-extrabold tabular-mono">
                  {formatINR(estimate, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Material Sheet / Brand Guidance Panel */}
      {isArchitectFlow && isEditingBoq ? (
        <div className="panel p-5 sm:p-6 space-y-4">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
              Builder Specification
            </div>
            <h2 className="mt-1 text-lg font-bold text-[#1e293b]">
              Material Sheet / Brand Guidance for Builders
            </h2>
            <p className="mt-1 text-[13.5px] text-[#64748b]">
              This table is prefilled from the basic material cost list. Add or edit line items before saving the BOQ.
            </p>
          </div>

          <div className="overflow-x-auto max-h-[420px] overflow-y-auto rounded-2xl border border-[#1e293b]/10 bg-white">
            <table className="w-full border-collapse text-[13.5px]">
              <thead className="sticky top-0 z-10 bg-[#f8fafc] border-b border-[#1e293b]/10">
                <tr>
                  <th className="px-3.5 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Material</th>
                  <th className="px-3.5 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Brand</th>
                  <th className="px-3.5 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">UOM</th>
                  <th className="px-3.5 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Comments</th>
                  <th className="px-3.5 py-3 text-center text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] w-24">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/5">
                {materialGuidanceRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-8 text-center text-sm text-[#64748b]">
                      No guidance rows yet. Add a line item or wait for the market-rate list to load.
                    </td>
                  </tr>
                ) : (
                  materialGuidanceRows.map((row, index) => (
                    <tr key={`${row.material || "guidance"}-${index}`} className={index % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={row.material}
                          onChange={(e) => updateGuidanceRow(index, "material", e.target.value)}
                          placeholder="Material"
                          className="posh-input w-full"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={row.brand}
                          onChange={(e) => updateGuidanceRow(index, "brand", e.target.value)}
                          placeholder="Brand"
                          className="posh-input w-full"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={row.uom}
                          onChange={(e) => updateGuidanceRow(index, "uom", e.target.value)}
                          placeholder="UOM"
                          className="posh-input w-full"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={row.comments}
                          onChange={(e) => updateGuidanceRow(index, "comments", e.target.value)}
                          placeholder="Optional comments"
                          className="posh-input w-full"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => removeGuidanceRow(index)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={addGuidanceRow}
              className="posh-btn-olive shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>Add Line Item</span>
            </button>
            <input
              type="url"
              value={specDocumentUrl}
              onChange={(e) => setSpecDocumentUrl(e.target.value)}
              placeholder="Specification sheet URL (optional)"
              className="posh-input flex-1 min-w-0"
            />
          </div>
          <p className="text-[13px] text-[#64748b]">
            Builders must review this guidance and confirm before estimate submission.
          </p>
        </div>
      ) : null}

      {/* Architect Market Rates Reference */}
      {isArchitectFlow ? (
        <div className="panel overflow-hidden">
          <div className="p-5 sm:p-6 border-b border-[#1e293b]/10 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                Architect Reference
              </div>
              <h2 className="mt-1 text-lg font-bold text-[#1e293b]">
                Basic Material Cost List (Market Rates)
              </h2>
              <p className="mt-1 text-[13.5px] text-[#64748b]">
                Rates sourced from scraped Prices module data; visible only to architects.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 shrink-0">
              <select
                value={selectedDistrictId}
                onChange={(e) => setSelectedDistrictId(e.target.value)}
                className="posh-input min-w-[160px]"
              >
                {marketDistricts.length === 0 ? (
                  <option value="">No Districts</option>
                ) : (
                  marketDistricts.map((district) => (
                    <option key={district.id} value={district.id}>
                      {district.name}
                    </option>
                  ))
                )}
              </select>

              <select
                value={selectedCategoryName}
                onChange={(e) => setSelectedCategoryName(e.target.value)}
                className="posh-input min-w-[160px]"
              >
                {marketCategories.length === 0 ? (
                  <option value="">No Categories</option>
                ) : (
                  marketCategories.map((category) => (
                    <option key={category.id} value={category.name}>
                      {category.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13.5px]">
              <thead className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                <tr>
                  <th className="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Material</th>
                  <th className="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Brand</th>
                  <th className="px-4 py-3 text-right text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Market Rate</th>
                  <th className="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">UOM</th>
                  <th className="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Source</th>
                  <th className="px-4 py-3 text-left text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/5">
                {loadingRates ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-sm text-[#64748b]">
                      Loading market rates...
                    </td>
                  </tr>
                ) : marketRates.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-sm text-[#64748b]">
                      No scraped market rates available for this selection.
                    </td>
                  </tr>
                ) : (
                  marketRates.slice(0, 60).map((row, idx) => (
                    <tr
                      key={row.materialPriceId || `${row.materialId}:${row.brandName || "generic"}`}
                      className={idx % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}
                    >
                      <td className="px-4 py-3 font-medium text-[#1e293b] break-words">{row.materialName}</td>
                      <td className="px-4 py-3 text-[#475569] break-words">{row.brandName || "-"}</td>
                      <td className="px-4 py-3 text-right tabular-mono font-semibold text-[#1e293b] whitespace-nowrap">
                        {formatINR(Number(row.price || 0), { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-[#475569] whitespace-nowrap">{row.unit || "-"}</td>
                      <td className="px-4 py-3 text-[#475569] whitespace-nowrap">{row.source || "scraped"}</td>
                      <td className="px-4 py-3 text-[#64748b] tabular-mono whitespace-nowrap">
                        {row.lastUpdated ? formatDate(row.lastUpdated) : "-"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
