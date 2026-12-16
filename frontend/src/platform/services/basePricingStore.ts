// Simple in-browser Base Pricing database using localStorage
// This is MVP storage before real backend/database is added.

export interface BasePriceItem {
    item: string;
    rate: number;
    uom: string;
    category: "Material" | "Labor" | "Machinery" | "Other";
  boqType?: string;
  }

  function getCurrentBuilderStorageKey() {
    try {
      const raw = localStorage.getItem("auth_user");
      const parsed = raw ? JSON.parse(raw) : null;
      const email = String(parsed?.email || "").trim().toLowerCase();
      return email ? `builder_base_pricing:${email}` : "builder_base_pricing:anonymous";
    } catch {
      return "builder_base_pricing:anonymous";
    }
  }
  
  export function getBasePricing(): BasePriceItem[] {
    const raw = localStorage.getItem(getCurrentBuilderStorageKey());
    return raw ? JSON.parse(raw) : [];
  }
  
  export function saveBasePricing(items: BasePriceItem[]) {
    localStorage.setItem(getCurrentBuilderStorageKey(), JSON.stringify(items));
  }
  
  export function addBasePrice(item: BasePriceItem) {
    const existing = getBasePricing();
    existing.push(item);
    saveBasePricing(existing);
  }
  
  export function clearBasePricing() {
    localStorage.removeItem(getCurrentBuilderStorageKey());
  }
  