

import { useState, useEffect, useMemo, useRef } from "react";
import { useParams, useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { pageStyles } from "../../layouts/pageStyles";
import TableWrapper from "../../components/TableWrapper";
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
    ...pageStyles.th,
    top: stickyTableHeaderTop,
    zIndex: 12,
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
      <div style={{ ...pageStyles.page, alignItems: "flex-start", paddingTop: 32 }}>
        <div style={{ ...pageStyles.card, width: "min(1200px, 100%)" }}>
          <p style={{ textAlign: "center", color: "var(--muted)", padding: 40 }}>Loading project...</p>
        </div>
      </div>
    );
  }

  if (!project) {
    return (
      <div style={{ ...pageStyles.page, alignItems: "flex-start", paddingTop: 32 }}>
        <div style={{ ...pageStyles.card, width: "min(1200px, 100%)" }}>
          <p style={{ textAlign: "center", color: "#dc2626", padding: 40 }}>Project not found</p>
          <button style={pageStyles.primaryBtn} onClick={() => navigate(backPath)}>Back to Projects</button>
        </div>
      </div>
    );
  }

  // Architect lavender palette (shared with ArchitectDashboard & ProjectDetailsPage).
  const archPalette = isArchitectFlow
    ? {
        heroBg: "linear-gradient(120deg, rgba(243, 232, 255, 0.95), rgba(248, 252, 255, 0.9))",
        bandBg: "#faf5ff",
        border: "#e5d7f7",
        ink: "#1a1626",
        inkStrong: "#3f2d5c",
        muted: "#6b5b7f",
      }
    : null;

  const shellExtra: React.CSSProperties = archPalette
    ? { border: `1px solid ${archPalette.border}`, padding: 0 }
    : {};

  const headerExtra: React.CSSProperties = archPalette
    ? {
        background: archPalette.heroBg,
        borderBottom: `1px solid ${archPalette.border}`,
        padding: "1.1rem 1.35rem",
        margin: 0,
      }
    : {};

  const detailBandStyle: React.CSSProperties = archPalette
    ? {
        marginTop: 0,
        padding: "16px 1.35rem 18px",
        border: "none",
        borderBottom: `1px solid ${archPalette.border}`,
        borderRadius: 0,
        background: archPalette.bandBg,
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
        gap: 14,
      }
    : {
        marginTop: 16,
        padding: 16,
        border: "1px solid var(--border)",
        borderRadius: 12,
        background: "#f8fafc",
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
        gap: 12,
      };

  const bodyPadStyle: React.CSSProperties = archPalette
    ? { padding: "1rem 1.35rem 1.35rem" }
    : {};

  return (
    <div style={{ ...pageStyles.page, alignItems: "flex-start", paddingTop: 24 }}>
      <div
        className={archPalette ? "architect-theme architect-surface" : undefined}
        style={{ ...pageStyles.card, width: "min(1200px, 100%)", ...shellExtra }}
      >
        <div style={{ ...pageStyles.header, display: "block", ...headerExtra }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 8 }}>
            {isArchitectFlow && isViewMode && hasExistingBoq ? (
              <div style={{ display: "flex", flexDirection: "row", gap: 8, alignItems: "center" }}>
                <button
                  type="button"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    height: 38,
                    padding: "0 14px",
                    background: "#ffffff",
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    fontSize: 13,
                    fontWeight: 700,
                    color: "#0f172a",
                    cursor: "pointer",
                    boxShadow: "0 1px 3px rgba(15, 23, 42, 0.10)",
                  }}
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
                  <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    {/* 2x2 grid (green tint) + overlapping copy mark */}
                    <rect x="2" y="2" width="9" height="9" rx="1" fill="#16a34a" opacity="0.18" stroke="#16a34a" strokeWidth="1.2" />
                    <rect x="13" y="2" width="9" height="9" rx="1" fill="#16a34a" opacity="0.18" stroke="#16a34a" strokeWidth="1.2" />
                    <rect x="2" y="13" width="9" height="9" rx="1" fill="#16a34a" opacity="0.18" stroke="#16a34a" strokeWidth="1.2" />
                    <rect x="13" y="13" width="9" height="9" rx="1" fill="#16a34a" opacity="0.18" stroke="#16a34a" strokeWidth="1.2" />
                    <g stroke="#15803d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
                      <rect x="14.5" y="14.5" width="6.5" height="6.5" rx="1" />
                      <polyline points="13,17 13,13 17,13" />
                    </g>
                  </svg>
                  <span>Clone</span>
                </button>
                {isReadOnlyView ? (
                  <button
                    type="button"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 8,
                      height: 38,
                      padding: "0 14px",
                      background: "#ffffff",
                      border: "1px solid #cbd5e1",
                      borderRadius: 6,
                      fontSize: 13,
                      fontWeight: 700,
                      color: "#0f172a",
                      cursor: "pointer",
                      boxShadow: "0 1px 3px rgba(15, 23, 42, 0.10)",
                    }}
                    onClick={() => setIsEditingBoq(true)}
                    title="Edit the items in this BOQ version in place"
                  >
                    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      {/* 2x2 grid (blue tint) + pencil overlay */}
                      <rect x="2" y="2" width="9" height="9" rx="1" fill="#2563eb" opacity="0.18" stroke="#2563eb" strokeWidth="1.2" />
                      <rect x="13" y="2" width="9" height="9" rx="1" fill="#2563eb" opacity="0.18" stroke="#2563eb" strokeWidth="1.2" />
                      <rect x="2" y="13" width="9" height="9" rx="1" fill="#2563eb" opacity="0.18" stroke="#2563eb" strokeWidth="1.2" />
                      <rect x="13" y="13" width="9" height="9" rx="1" fill="#2563eb" opacity="0.18" stroke="#2563eb" strokeWidth="1.2" />
                      <g stroke="#1d4ed8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none">
                        {/* Pencil body */}
                        <line x1="14" y1="20" x2="20.5" y2="13.5" />
                        {/* Pencil tip */}
                        <polyline points="14,20 13.2,21.8 15,21" />
                      </g>
                    </svg>
                    <span>Amend</span>
                  </button>
                ) : null}
              </div>
            ) : null}
            <div style={{ flex: 1 }} />
          </div>
          <h1
            style={{
              ...pageStyles.title,
              fontSize: 22,
              textAlign: "center",
              margin: 0,
              color: archPalette?.inkStrong,
              letterSpacing: "-0.3px",
            }}
          >
            Bill of Quantity (BOQ)
            {viewVersionNumber ? (
              <span style={{ marginLeft: 8, fontSize: 14, color: archPalette?.muted, fontWeight: 600 }}>
                — v{viewVersionNumber}
              </span>
            ) : null}
          </h1>
          {project?.client_name && (
            <p
              style={{
                ...pageStyles.subtitle,
                margin: "6px 0 0",
                textAlign: "center",
                color: archPalette?.muted,
              }}
            >
              {project.client_name} — {project.project_location || "No location"}
            </p>
          )}
        </div>
        <div style={detailBandStyle}>
          {projectDetails.map((detail) => (
            <div key={detail.label} style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: archPalette ? archPalette.muted : "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: 0.4,
                }}
              >
                {detail.label}
              </div>
              <div
                style={{
                  marginTop: 4,
                  color: archPalette ? archPalette.ink : "#0f172a",
                  fontSize: 14,
                  fontWeight: 600,
                  overflowWrap: "anywhere",
                }}
              >
                {detail.value}
              </div>
            </div>
          ))}
        </div>
        <div style={bodyPadStyle}>
        {boqError && <div style={{ ...pageStyles.error, marginTop: 12 }}>{boqError}</div>}
        {!isViewMode && isEditingBoq && lastAutoSavedAt ? (
          <div style={{ marginTop: 10, color: restoredFromAutoSave ? "#0f766e" : "#64748b", fontSize: 12, fontWeight: restoredFromAutoSave ? 600 : 500 }}>
            {restoredFromAutoSave
              ? `Restored auto-saved BOQ draft from ${formatDate(new Date(lastAutoSavedAt))} | `
              : ""}
            Auto-saved every 30 seconds. Last saved at {formatDate(new Date(lastAutoSavedAt))}
          </div>
        ) : null}
        <div
          style={{
            position: "sticky",
            top: 0,
            zIndex: 18,
            background: archPalette ? "#ffffff" : "var(--card, #ffffff)",
            paddingTop: 8,
          }}
        >
          <div
            style={{
              marginTop: 16,
              padding: "10px 12px",
              background: archPalette ? archPalette.bandBg : "#f8fafc",
              border: `1px solid ${archPalette ? archPalette.border : "var(--border)"}`,
              borderRadius: 10,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              alignItems: "end",
              gap: 10,
              boxShadow: "0 3px 10px rgba(15, 23, 42, 0.05)",
            }}
          >
            <label style={{ display: "grid", gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: archPalette ? archPalette.inkStrong : "#0f172a" }}>Search</span>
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
                style={{
                  ...pageStyles.input,
                  width: "100%",
                  fontSize: 13,
                  opacity: activeFilterText ? 0.55 : 1,
                }}
              />
            </label>
            <label style={{ display: "grid", gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: archPalette ? archPalette.inkStrong : "#0f172a" }}>Filter</span>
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
                style={{
                  ...pageStyles.input,
                  width: "100%",
                  fontSize: 13,
                  opacity: activeSearchText ? 0.55 : 1,
                }}
              />
            </label>
            <div style={{ fontSize: 12, color: archPalette ? archPalette.muted : "#64748b", lineHeight: 1.5 }}>
              Search highlights matching line items. Filter hides every row that does not match.
            </div>
          </div>

          {isEditingBoq && selectedIndices.size > 0 ? (
            <div
              style={{
                marginTop: 10,
                padding: "7px 10px",
                background: archPalette ? archPalette.bandBg : "#f8fafc",
                border: `1px solid ${archPalette ? archPalette.border : "var(--border)"}`,
                borderRadius: 10,
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                boxShadow: "0 3px 10px rgba(15, 23, 42, 0.05)",
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 700, color: archPalette ? archPalette.inkStrong : "#0f172a" }}>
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
                style={{
                  marginLeft: "auto",
                  background: "transparent",
                  border: "none",
                  color: archPalette ? archPalette.muted : "#64748b",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                  textDecoration: "underline",
                  padding: "4px 8px",
                }}
                onClick={() => setSelectedIndices(new Set())}
              >
                Clear selection
              </button>
            </div>
          ) : null}
        </div>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", marginBottom: "0.5rem" }}>
          <span style={{ fontSize: 12, color: archPalette ? archPalette.muted : "#64748b", fontWeight: 600 }}>BOQ source:</span>
          <span
            style={{
              fontSize: 12,
              padding: "2px 8px",
              borderRadius: 999,
              background: boqSourceLegend.architectAdditional.badgeBg,
              color: boqSourceLegend.architectAdditional.badgeText,
              fontWeight: 600,
            }}
          >
            {boqSourceLegend.architectAdditional.label}
          </span>
          <span
            style={{
              fontSize: 12,
              padding: "2px 8px",
              borderRadius: 999,
              background: boqSourceLegend.builderAdditional.badgeBg,
              color: boqSourceLegend.builderAdditional.badgeText,
              fontWeight: 600,
            }}
          >
            {boqSourceLegend.builderAdditional.label}
          </span>
        </div>
        <div style={{ margin: "24px 0" }}>
          <TableWrapper
            stickyHeaderTop={stickyTableHeaderTop}
            style={{
              maxHeight: "calc(100vh - 320px)",
              overflowY: "auto",
              overscrollBehavior: "contain",
            }}
          >
            <table style={{ ...pageStyles.table, fontSize: 13 }}>
            <thead>
              <tr>
                {isEditingBoq ? <th style={{ ...stickyTableHeaderStyle, width: 36, textAlign: "center" }} aria-label="Select" /> : null}
                <th style={{ ...stickyTableHeaderStyle, width: 50 }}>#</th>
                <th style={stickyTableHeaderStyle}>Item Name</th>
                <th style={{ ...stickyTableHeaderStyle, width: 80 }}>Qty</th>
                <th style={{ ...stickyTableHeaderStyle, width: 80 }}>UOM</th>
                {showRateColumns && <th style={{ ...stickyTableHeaderStyle, width: 100 }}>Rate</th>}
                {showRateColumns && <th style={{ ...stickyTableHeaderStyle, width: 110 }}>Amount</th>}
              </tr>
            </thead>
            <tbody>
              {visibleBoqRows.length === 0 && (
                <tr>
                  <td colSpan={(showRateColumns ? 6 : 4) + (isEditingBoq ? 1 : 0)} style={pageStyles.empty}>
                    {activeFilterText
                      ? "No BOQ items match the current filter."
                      : isViewMode
                      ? "No submitted BOQ rows to display."
                      : "No BOQ rows available."}
                  </td>
                </tr>
              )}
              {tableRows.map((entry, entryIndex) => {
                if (entry.type === "stage") {
                  const stageState = stageSelectionState(entry.stageName);
                  return (
                    <tr key={`stage-${entry.stageName}`}>
                      {isEditingBoq ? (
                        <td
                          style={{
                            ...pageStyles.td,
                            width: 36,
                            textAlign: "center",
                            background: archPalette ? archPalette.bandBg : "#f8fafc",
                            position: "sticky",
                            top: stickyStageTop,
                            zIndex: 11,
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
                          ...pageStyles.td,
                          background: archPalette ? archPalette.bandBg : "#f8fafc",
                          fontWeight: 700,
                          color: archPalette ? archPalette.inkStrong : "#0f172a",
                          borderLeft: archPalette ? `3px solid ${archPalette.border}` : undefined,
                          position: "sticky",
                          top: stickyStageTop,
                          zIndex: 10,
                          boxShadow: "inset 0 -1px 0 var(--border)",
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
                            ...pageStyles.td,
                            width: 36,
                            textAlign: "center",
                            background: archPalette ? archPalette.bandBg : "#f8fafc",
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
                          ...pageStyles.td,
                          background: archPalette ? archPalette.bandBg : "#f8fafc",
                          fontWeight: isSubHeading ? 600 : 700,
                          color: archPalette ? archPalette.inkStrong : "#0f172a",
                          borderLeft: archPalette ? `3px solid ${archPalette.border}` : undefined,
                          paddingLeft: isSubHeading ? 24 : 16,
                          boxShadow: "inset 0 -1px 0 var(--border)",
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
                          <td style={{ ...pageStyles.td, width: 36, textAlign: "center" }}>
                            <input
                              type="checkbox"
                              aria-label={`Select row ${serial}`}
                              checked={selectedIndices.has(originalIndex)}
                              onChange={() => toggleItemSelected(originalIndex)}
                            />
                          </td>
                        ) : null}
                        <td style={{ ...pageStyles.td, textAlign: "center", fontSize: 12 }}>
                          {serial}
                          {row.hidden ? <span style={{ display: "block", fontSize: 10, color: "#94a3b8" }}>hidden</span> : null}
                        </td>
                        <td style={{ ...pageStyles.td }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <div style={{ flex: 1 }}>
                              {isEditingBoq ? (
                                <HighlightedInput
                                  placeholder="Custom BOQ item"
                                  style={{ ...pageStyles.input, width: "100%", fontSize: 13 }}
                                  value={row.customName}
                                  query={activeSearchText}
                                  onChange={(val) => {
                                    setBoqRows(prev => prev.map((r, i) => i === originalIndex ? { ...r, customName: val } : r));
                                  }}
                                />
                              ) : (
                                <span>{renderHighlightedText(row.customName, activeSearchText)}</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td style={{ ...pageStyles.td }}>
                          {isEditingBoq ? (
                            <input
                              type="number"
                              min="0"
                              style={{ ...pageStyles.input, width: 80, fontSize: 13 }}
                              value={row.quantity}
                              ref={(el) => {
                                quantityInputRefs.current[originalIndex] = el;
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter") return;
                                event.preventDefault();
                                focusNextQuantityInput(originalIndex);
                              }}
                              onChange={e => {
                                const val = e.target.value;
                                setBoqRows(prev => prev.map((r, i) => i === originalIndex ? { ...r, quantity: val } : r));
                              }}
                            />
                          ) : (
                            <span>{row.quantity || "-"}</span>
                          )}
                        </td>
                        <td style={{ ...pageStyles.td }}>
                          {isEditingBoq ? (
                            <select
                              style={{ ...pageStyles.select, width: 80, fontSize: 13 }}
                              value={row.uom}
                              onChange={e => {
                                const val = e.target.value;
                                setBoqRows(prev => prev.map((r, i) => i === originalIndex ? { ...r, uom: val } : r));
                              }}
                            >
                              {[row.uom, ...UOM_OPTIONS.filter(u => u !== row.uom)].map(u => (
                                <option key={u} value={u}>{u}</option>
                              ))}
                            </select>
                          ) : (
                            <span>{row.uom || "-"}</span>
                          )}
                        </td>
                        {showRateColumns && <td style={{ ...pageStyles.td, textAlign: "right", fontFamily: "monospace" }}>{row.rate != null ? formatINR(row.rate, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</td>}
                        {showRateColumns && <td style={{ ...pageStyles.td, textAlign: "right", fontFamily: "monospace", fontWeight: 600 }}>{row.amount != null ? formatINR(row.amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</td>}
                      </tr>
                  );
                } else {
                  return (
                    <tr key={row.template.id} style={rowStyle}>
                        {isEditingBoq ? (
                          <td style={{ ...pageStyles.td, width: 36, textAlign: "center" }}>
                            <input
                              type="checkbox"
                              aria-label={`Select row ${serial}`}
                              checked={selectedIndices.has(originalIndex)}
                              onChange={() => toggleItemSelected(originalIndex)}
                            />
                          </td>
                        ) : null}
                        <td style={{ ...pageStyles.td, textAlign: "center", fontSize: 12 }}>
                          {serial}
                          {row.hidden ? <span style={{ display: "block", fontSize: 10, color: "#94a3b8" }}>hidden</span> : null}
                        </td>
                        <td style={{ ...pageStyles.td }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <div style={{ flex: 1 }}>{renderHighlightedText(row.template.name, activeSearchText)}</div>
                          </div>
                        </td>
                        <td style={{ ...pageStyles.td }}>
                          {isEditingBoq ? (
                            <input
                              type="number"
                              min="0"
                              style={{ ...pageStyles.input, width: 80, fontSize: 13 }}
                              value={row.quantity}
                              ref={(el) => {
                                quantityInputRefs.current[originalIndex] = el;
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== "Enter") return;
                                event.preventDefault();
                                focusNextQuantityInput(originalIndex);
                              }}
                              onChange={e => {
                                const val = e.target.value;
                                setBoqRows(prev => prev.map((r, i) => i === originalIndex ? { ...r, quantity: val } : r));
                              }}
                            />
                          ) : (
                            <span>{row.quantity || "-"}</span>
                          )}
                        </td>
                        <td style={{ ...pageStyles.td }}>
                          {isEditingBoq ? (
                            <select
                              style={{ ...pageStyles.select, width: 80, fontSize: 13 }}
                              value={row.uom}
                              onChange={e => {
                                const val = e.target.value;
                                setBoqRows(prev => prev.map((r, i) => i === originalIndex ? { ...r, uom: val } : r));
                              }}
                            >
                              {[row.uom, ...UOM_OPTIONS.filter(u => u !== row.uom)].map(u => (
                                <option key={u} value={u}>{u}</option>
                              ))}
                            </select>
                          ) : (
                            <span>{row.uom || "-"}</span>
                          )}
                        </td>
                        {showRateColumns && <td style={{ ...pageStyles.td, textAlign: "right", fontFamily: "monospace" }}>{row.rate != null ? formatINR(row.rate, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</td>}
                        {showRateColumns && <td style={{ ...pageStyles.td, textAlign: "right", fontFamily: "monospace", fontWeight: 600 }}>{row.amount != null ? formatINR(row.amount, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</td>}
                      </tr>
                  );
                }
              })}
            </tbody>
          </table>
          </TableWrapper>
        </div>

        {isArchitectFlow && isEditingBoq ? (
          <div
            style={{
              marginTop: 12,
              padding: "12px 14px",
              borderRadius: 10,
              border: `1px solid ${archPalette ? archPalette.border : "var(--border)"}`,
              background: archPalette ? "#f8f5ff" : "#f8fafc",
              display: "grid",
              gap: 10,
            }}
          >
            <div style={{ fontWeight: 700, color: archPalette ? archPalette.inkStrong : "#0f172a" }}>
              Material Sheet / Brand Guidance for Builders
            </div>
            <div style={{ fontSize: 12, color: archPalette ? archPalette.muted : "#64748b" }}>
              This table is prefilled from the basic material cost list. Add or edit line items before saving the BOQ.
            </div>
            <TableWrapper style={{ maxHeight: 420, overflowY: "auto" }}>
              <table style={{ ...pageStyles.table, margin: 0, border: "none" }}>
                <thead>
                  <tr>
                    <th style={{ ...pageStyles.th, background: archPalette ? "#f0e6ff" : "#f8fafc" }}>Material</th>
                    <th style={{ ...pageStyles.th, background: archPalette ? "#f0e6ff" : "#f8fafc" }}>Brand</th>
                    <th style={{ ...pageStyles.th, background: archPalette ? "#f0e6ff" : "#f8fafc" }}>UOM</th>
                    <th style={{ ...pageStyles.th, background: archPalette ? "#f0e6ff" : "#f8fafc" }}>Comments</th>
                    <th style={{ ...pageStyles.th, width: 92, background: archPalette ? "#f0e6ff" : "#f8fafc" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {materialGuidanceRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={pageStyles.empty}>
                        No guidance rows yet. Add a line item or wait for the market-rate list to load.
                      </td>
                    </tr>
                  ) : (
                    materialGuidanceRows.map((row, index) => (
                      <tr key={`${row.material || "guidance"}-${index}`}>
                        <td style={pageStyles.td}>
                          <input
                            type="text"
                            value={row.material}
                            onChange={(e) => updateGuidanceRow(index, "material", e.target.value)}
                            placeholder="Material"
                            style={{ ...pageStyles.input, width: "100%", fontSize: 13 }}
                          />
                        </td>
                        <td style={pageStyles.td}>
                          <input
                            type="text"
                            value={row.brand}
                            onChange={(e) => updateGuidanceRow(index, "brand", e.target.value)}
                            placeholder="Brand"
                            style={{ ...pageStyles.input, width: "100%", fontSize: 13 }}
                          />
                        </td>
                        <td style={pageStyles.td}>
                          <input
                            type="text"
                            value={row.uom}
                            onChange={(e) => updateGuidanceRow(index, "uom", e.target.value)}
                            placeholder="UOM"
                            style={{ ...pageStyles.input, width: "100%", fontSize: 13 }}
                          />
                        </td>
                        <td style={pageStyles.td}>
                          <input
                            type="text"
                            value={row.comments}
                            onChange={(e) => updateGuidanceRow(index, "comments", e.target.value)}
                            placeholder="Optional comments"
                            style={{ ...pageStyles.input, width: "100%", fontSize: 13 }}
                          />
                        </td>
                        <td style={{ ...pageStyles.td, textAlign: "center" }}>
                          <button
                            type="button"
                            onClick={() => removeGuidanceRow(index)}
                            style={{
                              border: "1px solid #fecaca",
                              background: "#fff1f2",
                              color: "#b91c1c",
                              borderRadius: 8,
                              padding: "6px 10px",
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: "pointer",
                            }}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableWrapper>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={addGuidanceRow}
                style={{ ...pageStyles.primaryBtn, fontSize: 13 }}
              >
                + Add line item
              </button>
              <input
                type="url"
                value={specDocumentUrl}
                onChange={(e) => setSpecDocumentUrl(e.target.value)}
                placeholder="Specification sheet URL (optional)"
                style={{ ...pageStyles.input, flex: 1, minWidth: 240 }}
              />
            </div>
            <div style={{ fontSize: 12, color: archPalette ? archPalette.muted : "#64748b" }}>
              Builders must review this guidance and confirm before estimate submission.
            </div>
          </div>
        ) : null}

        {isEditingBoq && (
        <div style={{ display: "flex", gap: 16, marginTop: 24 }}>
          <button
            style={{ ...pageStyles.primaryBtn, fontSize: 15 }}
            onClick={async () => {
              setCheckingEstimate(true);
              try {
                const templatesByName = new Map(
                  templates.map((template) => [normalizeBoqLabel(template.name), template])
                );

                const updatedRows = await Promise.all(boqRows.map(async (row) => {
                  const qty = parseFloat(row.quantity);
                  if (!qty || isNaN(qty)) return { ...row, rate: undefined, amount: undefined };

                  if ('customId' in row) {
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
                }));
                setBoqRows(updatedRows);
                setEstimate(updatedRows.reduce((sum, r) => sum + (r.amount || 0), 0));
              } finally {
                setCheckingEstimate(false);
              }
            }}
            disabled={loading || checkingEstimate}
          >
            {checkingEstimate ? "Checking..." : "Check Estimate"}
          </button>
          <button
            style={{ ...pageStyles.secondaryBtn, fontSize: 15 }}
            onClick={async () => {
              setSubmitting(true);
              try {
                if (isViewMode && projectId) {
                  const items = boqRows.map(toSubmittedItem).filter((row): row is api.SubmittedBOQItem => Boolean(row));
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
            {isViewMode ? "Save Updated BOQ" : "Save BOQ"}
          </button>
        </div>
        )}
        {showRateColumns && estimate != null && (
          <div style={{ marginTop: 24, fontWeight: 700, fontSize: 18, color: archPalette ? archPalette.inkStrong : "#0f766e" }}>
            Total Estimate: {formatINR(estimate, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
          </div>
        )}
        {isArchitectFlow && (
          <div
            style={{
              marginTop: 24,
              border: `1px solid ${archPalette ? archPalette.border : "var(--border)"}`,
              borderRadius: 12,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "10px 12px",
                background: archPalette ? archPalette.bandBg : "#f8fafc",
                borderBottom: `1px solid ${archPalette ? archPalette.border : "var(--border)"}`,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <strong style={{ color: archPalette ? archPalette.inkStrong : "#0f172a" }}>
                Basic Material Cost List (Market Rates)
              </strong>
              <span style={{ color: archPalette ? archPalette.muted : "#475569", fontSize: 13 }}>
                Rates sourced from scraped Prices module data; visible only to architects.
              </span>
            </div>

            <div style={{ ...pageStyles.formRow, padding: 12, borderBottom: "1px solid var(--border)" }}>
              <select
                value={selectedDistrictId}
                onChange={(e) => setSelectedDistrictId(e.target.value)}
                style={pageStyles.select}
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
                style={pageStyles.select}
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

            <TableWrapper>
              <table style={{ ...pageStyles.table, margin: 0, border: "none" }}>
                <thead>
                  <tr>
                    <th style={pageStyles.th}>Material</th>
                    <th style={pageStyles.th}>Brand</th>
                    <th style={pageStyles.th}>Market Rate</th>
                    <th style={pageStyles.th}>UOM</th>
                    <th style={pageStyles.th}>Source</th>
                    <th style={pageStyles.th}>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingRates ? (
                    <tr>
                      <td colSpan={6} style={pageStyles.empty}>Loading market rates...</td>
                    </tr>
                  ) : marketRates.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={pageStyles.empty}>No scraped market rates available for this selection.</td>
                    </tr>
                  ) : (
                    marketRates.slice(0, 60).map((row, idx) => (
                      <tr key={row.materialPriceId || `${row.materialId}:${row.brandName || "generic"}`} style={idx % 2 === 0 ? pageStyles.rowEven : pageStyles.rowOdd}>
                        <td style={pageStyles.td}>{row.materialName}</td>
                        <td style={pageStyles.td}>{row.brandName || "-"}</td>
                        <td style={{ ...pageStyles.td, textAlign: "right", fontFamily: "monospace" }}>
                          {formatINR(Number(row.price || 0), { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                        </td>
                        <td style={pageStyles.td}>{row.unit || "-"}</td>
                        <td style={pageStyles.td}>{row.source || "scraped"}</td>
                        <td style={pageStyles.td}>
                          {row.lastUpdated ? formatDate(row.lastUpdated) : "-"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableWrapper>
          </div>
        )}
        </div>{/* end body pad */}
      </div>
    </div>
  );
}
