export type BoqSourceKind = "architect_additional" | "builder_additional";

const ARCHITECT_ADDITIONAL = {
  rowBg: "#fff7ed",
  badgeBg: "#ffedd5",
  badgeText: "#9a3412",
  label: "Architect Additional BOQ Item",
};

const BUILDER_ADDITIONAL = {
  rowBg: "#e0f2fe",
  badgeBg: "#dbeafe",
  badgeText: "#0c4a6e",
  label: "Builder Added BOQ Item",
};

export function getBoqSourceTone(source: string | null | undefined) {
  const normalized = String(source || "").trim().toLowerCase();

  if (normalized === "architect_additional") {
    return ARCHITECT_ADDITIONAL;
  }

  if (normalized === "builder_additional" || normalized === "builder_added") {
    return BUILDER_ADDITIONAL;
  }

  return null;
}

export const boqSourceLegend = {
  architectAdditional: ARCHITECT_ADDITIONAL,
  builderAdditional: BUILDER_ADDITIONAL,
};
