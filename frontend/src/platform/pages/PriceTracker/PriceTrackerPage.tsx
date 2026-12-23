import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import StatesDistrictDirectory from "./StatesDistrictDirectory";
import { resolveDistrictsWithFallback } from "./tnDistrictCatalog";

function matchesSearchTerm(value: unknown, query: string): boolean {
  return typeof value === "string" && value.toLowerCase().includes(query);
}

function filterDistrictsByQuery<
  T extends {
    name: string;
    state?: string;
    region: string;
    regionLabel?: string;
    headquarters?: string;
    pinPrefix?: string;
    zoneType?: string;
    summary?: string;
  },
>(districtList: T[], rawQuery: string): T[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return districtList;
  return districtList.filter((d) =>
    [d.name, d.state, d.region, d.regionLabel, d.headquarters, d.pinPrefix, d.zoneType, d.summary].some((field) =>
      matchesSearchTerm(field, q),
    ),
  );
}

function filterPricesByQuery<T extends { materialName: string; brandName: string | null; source: string }>(
  priceList: T[],
  rawQuery: string,
): T[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return priceList;
  const matched = priceList.filter((p) =>
    [p.materialName, p.brandName, p.source].some((field) => matchesSearchTerm(field, q)),
  );
  return matched.length > 0 ? matched : priceList;
}
import AlertDialog from "./AlertDialog";
import AddToHomeScreenBanner from "./AddToHomeScreenBanner";
import CategoryTabs from "./CategoryTabs";
import CompareTable from "./CompareTable";
import DistrictPricePanel from "./DistrictPricePanel";
import PriceAlertsList from "./PriceAlertsList";
import TamilNaduMap from "./TamilNaduMap";
import TableWrapper from "../../components/TableWrapper";
import {
  addBookmark,
  createAlert,
  deleteAlert,
  fetchAlerts,
  fetchBookmarks,
  fetchCategories,
  fetchCompare,
  fetchDealerOwnPrices,
  fetchDistrictPrices,
  fetchDistricts,
  fetchHistory,
  removeBookmark,
  setDealerMaterialPrice,
  submitProductInquiry,
} from "./priceTracker.api";
import type {
  Bookmark,
  CompareResponse,
  DealerOwnPrice,
  District,
  MaterialCategory,
  PriceAlert,
  PriceHistoryPoint,
  PriceRecord,
} from "./types";
import "./priceTracker.css";
import { useAuth } from "../../auth/AuthContext";
import { formatINR } from "../../services/currency";

export default function PriceTrackerPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const isDealer = user?.role === "dealer";
  const isPublicMarketPricesPage = location.pathname === "/market-prices";

  const [districts, setDistricts] = useState<District[]>([]);
  const [usingCatalogFallback, setUsingCatalogFallback] = useState(false);
  const [categories, setCategories] = useState<MaterialCategory[]>([]);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [selectedDistrictId, setSelectedDistrictId] = useState<string | null>(null);
  const [selectedState, setSelectedState] = useState<string>("all");
  const [compareMode, setCompareMode] = useState(false);
  const [compareDistrictIds, setCompareDistrictIds] = useState<string[]>([]);

  const [prices, setPrices] = useState<PriceRecord[]>([]);
  const [compareData, setCompareData] = useState<CompareResponse | null>(null);
  const [historyMaterialId, setHistoryMaterialId] = useState<string | null>(null);
  const [historyData, setHistoryData] = useState<PriceHistoryPoint[]>([]);

  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [alertDialogOpen, setAlertDialogOpen] = useState(false);

  const [dealerMaterialId, setDealerMaterialId] = useState("");
  const [dealerPrice, setDealerPrice] = useState("");
  const [dealerUom, setDealerUom] = useState("");
  const [dealerMinimumQty, setDealerMinimumQty] = useState("1");
  const [dealerSpecs, setDealerSpecs] = useState("");
  const [dealerSaving, setDealerSaving] = useState(false);
  const [dealerError, setDealerError] = useState("");
  const [dealerSuccess, setDealerSuccess] = useState("");
  const [dealerOwnPrices, setDealerOwnPrices] = useState<DealerOwnPrice[]>([]);
  const [requestingMaterialId, setRequestingMaterialId] = useState("");
  const [inquiryError, setInquiryError] = useState("");
  const [inquirySuccess, setInquirySuccess] = useState("");

  const selectedDistrict = useMemo(
    () => districts.find((district) => district.id === selectedDistrictId) || null,
    [districts, selectedDistrictId]
  );

  const availableStates = useMemo(() => {
    const values = Array.from(
      new Set(
        districts.map((district) => {
          const raw = String(district.state || "").trim();
          return raw || "Tamil Nadu";
        })
      )
    );
    return values.sort((a, b) => a.localeCompare(b));
  }, [districts]);

  const filteredDistricts = useMemo(() => {
    if (selectedState === "all") return districts;
    return districts.filter((district) => {
      const districtState = String(district.state || "Tamil Nadu").trim();
      return districtState === selectedState;
    });
  }, [districts, selectedState]);

  const activeCategory = useMemo(
    () => categories.find((category) => category.id === activeCategoryId) || null,
    [categories, activeCategoryId]
  );

  const bookmarkedDistrictIds = useMemo(() => new Set(bookmarks.map((item) => item.districtId)), [bookmarks]);
  const selectedDealerMaterial = useMemo(
    () => prices.find((p) => p.materialId === dealerMaterialId) || null,
    [prices, dealerMaterialId]
  );
  const dealerMaterialOptions = useMemo(() => {
    const unique = new Map<string, PriceRecord>();
    for (const price of prices) {
      if (!unique.has(price.materialId)) {
        unique.set(price.materialId, price);
      }
    }
    return Array.from(unique.values());
  }, [prices]);

  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("q") || "");

  useEffect(() => {
    const paramQ = searchParams.get("q") || "";
    setSearchQuery((prev) => (prev === paramQ ? prev : paramQ));
  }, [searchParams]);

  const handleSearchQueryChange = (nextValue: string) => {
    setSearchQuery(nextValue);
    const nextParams = new URLSearchParams(searchParams);
    if (nextValue.trim()) {
      nextParams.set("q", nextValue);
    } else {
      nextParams.delete("q");
    }
    setSearchParams(nextParams, { replace: true });
  };

  const loadCatalogMetadata = useCallback(async (): Promise<boolean> => {
    try {
      const [districtData, categoryData, bookmarkData, alertData] = await Promise.all([
        fetchDistricts().catch(() => []),
        fetchCategories().catch(() => []),
        fetchBookmarks().catch(() => []),
        fetchAlerts().catch(() => []),
      ]);

      const { districts: resolvedDistricts, usingFallback } = resolveDistrictsWithFallback(districtData);
      setDistricts(resolvedDistricts);
      setUsingCatalogFallback(usingFallback);
      setCategories(Array.isArray(categoryData) ? categoryData : []);
      setBookmarks(Array.isArray(bookmarkData) ? bookmarkData : []);
      setAlerts(Array.isArray(alertData) ? alertData : []);

      if (Array.isArray(categoryData) && categoryData[0]?.id) {
        setActiveCategoryId((prev) =>
          prev && categoryData.some((c) => c.id === prev) ? prev : categoryData[0].id,
        );
      }

      if (resolvedDistricts.length > 0) {
        const initialQ = new URLSearchParams(window.location.search).get("q")?.trim().toLowerCase() || "";
        const matchedDistrict = initialQ ? filterDistrictsByQuery(resolvedDistricts, initialQ)[0] : null;
        const chennaiOrFirst =
          matchedDistrict ||
          resolvedDistricts.find((d) => d.name.toLowerCase() === "chennai") ||
          resolvedDistricts[0];
        setSelectedDistrictId((prev) => {
          if (prev) {
            const byId = resolvedDistricts.find((d) => d.id === prev);
            if (byId) return byId.id;
            const byName = resolvedDistricts.find((d) => d.name.toLowerCase() === prev.toLowerCase());
            if (byName) return byName.id;
          }
          return chennaiOrFirst ? chennaiOrFirst.id : null;
        });
      }
      return !usingFallback;
    } catch (error) {
      console.error(error);
      const { districts: fallbackDistricts } = resolveDistrictsWithFallback([]);
      setDistricts(fallbackDistricts);
      setUsingCatalogFallback(true);
      return false;
    }
  }, []);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    (async () => {
      const ok = await loadCatalogMetadata();
      if (!ok && active) {
        retryTimer = setTimeout(() => {
          if (active) void loadCatalogMetadata();
        }, 3000);
      }
    })();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [loadCatalogMetadata]);

  useEffect(() => {
    (async () => {
      if (usingCatalogFallback || !selectedDistrictId || !activeCategory?.name || compareMode) return;
      const districtPrices = await fetchDistrictPrices(selectedDistrictId, activeCategory.name);
      setPrices(districtPrices);
      setHistoryMaterialId(null);
      setHistoryData([]);
    })().catch(console.error);
  }, [usingCatalogFallback, selectedDistrictId, activeCategory?.name, compareMode]);

  useEffect(() => {
    (async () => {
      if (usingCatalogFallback || !compareMode || compareDistrictIds.length < 2 || !activeCategory?.name) {
        setCompareData(null);
        return;
      }

      const data = await fetchCompare(compareDistrictIds, activeCategory.name);
      setCompareData(data);
    })().catch(console.error);
  }, [usingCatalogFallback, compareMode, compareDistrictIds, activeCategory?.name]);

  useEffect(() => {
    if (!districts.length) return;
    if (selectedState === "all") return;

    const isSelectedDistrictInState = districts.some((district) => {
      const districtState = String(district.state || "Tamil Nadu").trim();
      return district.id === selectedDistrictId && districtState === selectedState;
    });

    if (!isSelectedDistrictInState) {
      setSelectedDistrictId(null);
      setPrices([]);
      setHistoryMaterialId(null);
      setHistoryData([]);
    }

    setCompareDistrictIds((prev) =>
      prev.filter((districtId) =>
        districts.some((district) => {
          const districtState = String(district.state || "Tamil Nadu").trim();
          return district.id === districtId && districtState === selectedState;
        })
      )
    );
  }, [districts, selectedState, selectedDistrictId]);

  useEffect(() => {
    if (!isDealer) return;

    fetchDealerOwnPrices()
      .then(setDealerOwnPrices)
      .catch((error) => setDealerError(error.message || "Failed to load your prices"));
  }, [isDealer]);

  useEffect(() => {
    if (!isDealer || !selectedDistrict || compareMode || !prices.length) return;

    const exists = prices.some((p) => p.materialId === dealerMaterialId);
    if (!dealerMaterialId || !exists) {
      setDealerMaterialId(prices[0].materialId);
      setDealerUom(prices[0].unit || "");
    }
  }, [isDealer, selectedDistrict, compareMode, prices, dealerMaterialId]);

  const onDistrictClick = (districtId: string) => {
    setSelectedDistrictId(districtId);

    if (!compareMode) return;

    setCompareDistrictIds((prev) => {
      if (prev.includes(districtId)) {
        return prev.filter((id) => id !== districtId);
      }

      if (prev.length >= 4) return prev;
      return [...prev, districtId];
    });
  };

  const onDistrictDropdownChange = (value: string) => {
    if (value === "map") {
      setSelectedDistrictId(null);
      setHistoryMaterialId(null);
      setHistoryData([]);
      if (!compareMode) {
        setPrices([]);
      }
      return;
    }

    setSelectedDistrictId(value);
    if (compareMode) {
      setCompareDistrictIds((prev) => (prev.includes(value) ? prev : [...prev, value].slice(-4)));
    }
  };

  const toggleBookmark = async () => {
    if (!selectedDistrict) return;

    const existing = bookmarks.find((bookmark) => bookmark.districtId === selectedDistrict.id);
    if (existing) {
      await removeBookmark(existing.id);
      setBookmarks((prev) => prev.filter((item) => item.id !== existing.id));
      return;
    }

    await addBookmark(selectedDistrict.id);
    const updated = await fetchBookmarks();
    setBookmarks(updated);
  };

  const openHistory = async (materialId: string) => {
    if (!selectedDistrictId) return;
    setHistoryMaterialId(materialId);
    const data = await fetchHistory(materialId, selectedDistrictId, "90d");
    setHistoryData(data);
  };

  const saveAlert = async (payload: {
    materialId: string;
    districtId: string;
    condition: "above" | "below";
    threshold: number;
  }) => {
    await createAlert(payload);
    const updated = await fetchAlerts();
    setAlerts(updated);
  };

  const onDeleteAlert = async (id: string) => {
    await deleteAlert(id);
    setAlerts((prev) => prev.filter((item) => item.id !== id));
  };

  const requestDealerPrice = async (item: PriceRecord) => {
    setInquiryError("");
    setInquirySuccess("");

    if (!selectedDistrict) {
      setInquiryError("Please select a district first.");
      return;
    }

    if (!user) {
      setInquiryError("Please login to submit a dealer price inquiry.");
      return;
    }

    let requestedQuantity: number | null = null;
    while (requestedQuantity === null) {
      const quantityInput = window.prompt(`Enter required quantity for ${item.materialName} (${item.unit}):`, "1");
      if (quantityInput === null) return;

      const parsedQuantity = Number(quantityInput);
      if (!Number.isFinite(parsedQuantity) || parsedQuantity <= 0) {
        const message = "0 should not be given in quantity or specification. Quantity must be greater than 0.";
        setInquiryError(message);
        window.alert(message);
        continue;
      }

      requestedQuantity = parsedQuantity;
    }

    let trimmedSpecification = "";
    while (!trimmedSpecification) {
      const specification = window.prompt(
        `Enter specification for ${item.materialName}:`,
        item.brandName ? `${item.brandName}` : ""
      );
      if (specification === null) return;

      trimmedSpecification = specification.trim();
      if (!trimmedSpecification) {
        const message = "Specification is required.";
        setInquiryError(message);
        window.alert(message);
        continue;
      }

      if (/^0+(\.0+)?$/.test(trimmedSpecification)) {
        const message = "0 should not be given in quantity or specification.";
        setInquiryError(message);
        window.alert(message);
        trimmedSpecification = "";
      }
    }

    const requestedLocation = window.prompt(
      "Enter exact delivery/location detail:",
      selectedDistrict.name
    );
    if (requestedLocation === null || !requestedLocation.trim()) {
      setInquiryError("Location detail is required.");
      return;
    }

    const requestedPhoneNumber = window.prompt("Enter your phone number:", "");
    if (requestedPhoneNumber === null || !requestedPhoneNumber.trim()) {
      setInquiryError("Phone number is required.");
      return;
    }

    try {
      setRequestingMaterialId(item.materialId);
      await submitProductInquiry({
        materialId: item.materialId,
        districtId: selectedDistrict.id,
        requestedQuantity,
        specification: trimmedSpecification,
        requestedLocation: requestedLocation.trim(),
        requestedPhoneNumber: requestedPhoneNumber.trim(),
        quotedPrice: item.price ?? null,
      });
      setInquirySuccess(`Inquiry submitted for ${item.materialName}. Admin will review and resolve it.`);
    } catch (error: any) {
      setInquiryError(error.message || "Failed to submit inquiry");
    } finally {
      setRequestingMaterialId("");
    }
  };

  const saveDealerPrice = async (e: React.FormEvent) => {
    e.preventDefault();

    setDealerError("");
    setDealerSuccess("");

    if (!selectedDistrictId) {
      setDealerError("Please select a district first.");
      return;
    }

    if (compareMode) {
      setDealerError("Turn off compare mode and select one district to enter dealer prices.");
      return;
    }

    if (!dealerMaterialId) {
      setDealerError("Please choose a product/material.");
      return;
    }

    if (!dealerPrice || Number(dealerPrice) <= 0) {
      setDealerError("Please enter a valid price.");
      return;
    }

    if (!dealerUom.trim()) {
      setDealerError("UOM is required.");
      return;
    }

    setDealerSaving(true);
    try {
      await setDealerMaterialPrice({
        materialId: dealerMaterialId,
        price: Number(dealerPrice),
        minimumQuantity: Number(dealerMinimumQty) || 1,
        unitOfSale: dealerUom.trim(),
        notes: dealerSpecs.trim() || undefined,
      });

      setDealerSuccess("Price saved successfully.");
      setDealerPrice("");
      setDealerSpecs("");
      const updated = await fetchDealerOwnPrices();
      setDealerOwnPrices(updated);
    } catch (error: any) {
      setDealerError(error.message || "Failed to save price.");
    } finally {
      setDealerSaving(false);
    }
  };

  return (
    <div className="pt-page space-y-4">
      <AddToHomeScreenBanner />
      <div className="panel p-5 sm:p-6">
        <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
          PlanOHub.in · Tamil Nadu Market Index
        </div>
        <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
          TN Construction Material Price Tracker
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
          Compare district-level construction material rates, 90-day price trends, and regional supplier hubs across Tamil Nadu.
        </p>
      </div>

      {!isDealer && inquiryError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {inquiryError}
        </div>
      ) : null}
      {!isDealer && inquirySuccess ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">
          {inquirySuccess}
        </div>
      ) : null}

      {isDealer ? (
        <section className="panel p-5 sm:p-6 space-y-4">
          <div className="border-b border-[#1e293b]/10 pb-3.5">
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Dealer Product Pricing
            </h2>
            <p className="mt-1 text-sm font-medium text-[#64748b]">
              Select a district on the map, then enter your own price for products shown in that district. UOM defaults from the district rate and can be changed.
            </p>
          </div>

          <div className="text-sm font-medium text-[#64748b]">
            {compareMode
              ? "Compare mode is ON. Turn it OFF to enter dealer prices for a single district."
              : selectedDistrict
              ? `Selected district: ${selectedDistrict.name}`
              : "Select a district to start entering prices."}
          </div>

          <form className="grid grid-cols-1 gap-4 md:grid-cols-2" onSubmit={saveDealerPrice}>
            <div className="space-y-1.5">
              <label className="block text-[13px] font-semibold text-[#1e293b]">
                Product / Material (from selected district rates)
              </label>
              <select
                className="posh-input"
                value={dealerMaterialId}
                onChange={(e) => {
                  const materialId = e.target.value;
                  setDealerMaterialId(materialId);
                  const picked = prices.find((p) => p.materialId === materialId);
                  if (picked) {
                    setDealerUom(picked.unit || "");
                  }
                }}
                required
                disabled={!selectedDistrict || compareMode || prices.length === 0}
              >
                {dealerMaterialOptions.map((material) => (
                  <option key={material.materialId} value={material.materialId}>
                    {material.materialName} ({material.unit})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[13px] font-semibold text-[#1e293b]">Price</label>
              <input
                className="posh-input tabular-mono"
                type="number"
                min="0.01"
                step="0.01"
                value={dealerPrice}
                onChange={(e) => setDealerPrice(e.target.value)}
                placeholder="e.g. 420.50"
                disabled={!selectedDistrict || compareMode}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[13px] font-semibold text-[#1e293b]">
                UOM (required)
              </label>
              <input
                className="posh-input"
                type="text"
                value={dealerUom}
                onChange={(e) => setDealerUom(e.target.value)}
                placeholder="e.g. bag, ton, kg, piece"
                disabled={!selectedDistrict || compareMode}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[13px] font-semibold text-[#1e293b]">
                Minimum Quantity
              </label>
              <input
                className="posh-input tabular-mono"
                type="number"
                min="1"
                step="1"
                value={dealerMinimumQty}
                onChange={(e) => setDealerMinimumQty(e.target.value)}
                disabled={!selectedDistrict || compareMode}
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-[13px] font-semibold text-[#1e293b]">
                Product Specification (free text)
              </label>
              <textarea
                className="posh-input min-h-[84px] py-2.5 resize-y"
                value={dealerSpecs}
                onChange={(e) => setDealerSpecs(e.target.value)}
                rows={3}
                placeholder="Example: Ultratech OPC 53 Grade, fresh stock, moisture-resistant packing"
                disabled={!selectedDistrict || compareMode}
              />
            </div>

            {selectedDealerMaterial ? (
              <div className="md:col-span-2 text-xs font-medium text-[#64748b]">
                District reference rate for {selectedDealerMaterial.materialName}: ₹
                {selectedDealerMaterial.price
                  ? formatINR(selectedDealerMaterial.price, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                      withSymbol: false,
                    })
                  : "-"}{" "}
                per {selectedDealerMaterial.unit}
              </div>
            ) : null}

            {dealerError ? (
              <div className="md:col-span-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700">
                {dealerError}
              </div>
            ) : null}
            {dealerSuccess ? (
              <div className="md:col-span-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700">
                {dealerSuccess}
              </div>
            ) : null}

            <div className="md:col-span-2">
              <button
                type="submit"
                className="posh-btn-olive w-full text-sm disabled:opacity-50"
                disabled={dealerSaving || !selectedDistrict || compareMode || prices.length === 0}
              >
                {dealerSaving ? "Saving..." : "Save Product Price"}
              </button>
            </div>
          </form>

          <div className="space-y-3 pt-2 border-t border-[#1e293b]/10">
            <h3 className="text-base font-bold text-[#1e293b]">Your Saved Prices</h3>
            {dealerOwnPrices.length === 0 ? (
              <p className="text-sm font-medium text-[#64748b]">No product prices saved yet.</p>
            ) : (
              <TableWrapper freezeHeader freezeFirstColumn={false}>
                <table>
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="amount-header">Price</th>
                      <th>UOM</th>
                      <th>Specification</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dealerOwnPrices.map((row) => (
                      <tr key={row.id}>
                        <td className="font-medium">{row.materialName || row.materialId}</td>
                        <td className="amount-cell font-semibold">
                          {formatINR(row.price, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                            withSymbol: false,
                          })}
                        </td>
                        <td>{row.unitOfSale || "-"}</td>
                        <td>{row.notes || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrapper>
            )}
          </div>
        </section>
      ) : null}

      {(() => {
        const normalizedQ = searchQuery.trim().toLowerCase();
        const queryMatchedDistricts = filterDistrictsByQuery(filteredDistricts, searchQuery);
        const materialMatched =
          Boolean(normalizedQ) &&
          ((activeCategory?.materials || []).some((m) => matchesSearchTerm(m.name, normalizedQ)) ||
            prices.some((p) => matchesSearchTerm(p.materialName, normalizedQ) || matchesSearchTerm(p.brandName, normalizedQ)));
        const displayedDistricts =
          !normalizedQ || queryMatchedDistricts.length > 0 || !materialMatched
            ? queryMatchedDistricts
            : filteredDistricts;
        const mapDistricts = displayedDistricts.length > 0 ? displayedDistricts : filteredDistricts;
        const displayedPrices = filterPricesByQuery(prices, searchQuery);

        return (
          <>
            {usingCatalogFallback ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
                <span>
                  Loaded Tamil Nadu 31-district regional catalog. Live daily material quotes will appear once the API database finishes syncing.
                </span>
                <button
                  type="button"
                  onClick={() => void loadCatalogMetadata()}
                  className="posh-btn-charcoal !min-h-[36px] !px-3.5 text-xs shrink-0"
                >
                  Sync Live Rates
                </button>
              </div>
            ) : null}

            <div className="panel p-5 sm:p-6 space-y-4">
              {categories.length > 0 ? (
                <div className="border-b border-[#1e293b]/10 pb-4">
                  <div className="mb-2.5 text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                    Material Category
                  </div>
                  <CategoryTabs
                    categories={categories}
                    activeCategoryId={activeCategoryId}
                    onSelect={(id) => {
                      setActiveCategoryId(id);
                      setCompareData(null);
                      setPrices([]);
                    }}
                  />
                </div>
              ) : null}

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[minmax(160px,200px)_minmax(180px,220px)_minmax(220px,1fr)_auto] lg:items-end">
                <div className="space-y-1.5">
                  <label htmlFor="pt-state-select" className="block text-[13px] font-semibold text-[#1e293b]">
                    State
                  </label>
                  <select
                    id="pt-state-select"
                    className="posh-input"
                    value={selectedState}
                    onChange={(e) => setSelectedState(e.target.value)}
                  >
                    <option value="all">All States</option>
                    {availableStates.map((state) => (
                      <option key={state} value={state}>
                        {state}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="pt-district-select" className="block text-[13px] font-semibold text-[#1e293b]">
                    District
                  </label>
                  <select
                    id="pt-district-select"
                    className="posh-input disabled:bg-[#f8fafc] disabled:text-[#64748b]"
                    value={selectedDistrictId || "map"}
                    onChange={(e) => onDistrictDropdownChange(e.target.value)}
                    disabled={compareMode}
                  >
                    <option value="map">Select on map</option>
                    {mapDistricts.map((district) => (
                      <option key={district.id} value={district.id}>
                        {district.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="pt-search-input" className="block text-[13px] font-semibold text-[#1e293b]">
                    Search State / District / Material
                  </label>
                  <input
                    id="pt-search-input"
                    type="search"
                    value={searchQuery}
                    onChange={(e) => handleSearchQueryChange(e.target.value)}
                    placeholder="e.g. Chennai, PIN 600, Cement..."
                    className="posh-input"
                  />
                </div>

                <label className="flex min-h-[42px] cursor-pointer items-center gap-2.5 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 text-sm font-semibold text-[#1e293b] whitespace-nowrap">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[#1e293b]"
                    checked={compareMode}
                    onChange={(e) => {
                      setCompareMode(e.target.checked);
                      setCompareDistrictIds([]);
                    }}
                  />
                  Compare Mode
                </label>
              </div>
            </div>

            <div className="pt-main-grid">
              <TamilNaduMap
                districts={mapDistricts}
                selectedDistrictId={selectedDistrictId}
                compareMode={compareMode}
                compareDistrictIds={compareDistrictIds}
                bookmarkedDistrictIds={bookmarkedDistrictIds}
                onDistrictClick={onDistrictClick}
              />

              <DistrictPricePanel
                district={selectedDistrict}
                prices={displayedPrices}
                isBookmarked={!!(selectedDistrict && bookmarkedDistrictIds.has(selectedDistrict.id))}
                onBookmarkToggle={toggleBookmark}
                onHistoryClick={openHistory}
                historyMaterialId={historyMaterialId}
                historyData={historyData}
                materialsForAlerts={activeCategory?.materials || []}
                onOpenAlertDialog={() => setAlertDialogOpen(true)}
                canRequestDealerPrice={!isDealer && !!user}
                requestingMaterialId={requestingMaterialId}
                onRequestDealerPrice={requestDealerPrice}
              />
            </div>

            {compareMode ? <CompareTable data={compareData} /> : null}

            <StatesDistrictDirectory
              districts={displayedDistricts}
              availableStates={availableStates}
              selectedState={selectedState}
              onSelectState={setSelectedState}
              onClearSearch={() => {
                setSelectedState("all");
                handleSearchQueryChange("");
              }}
              selectedDistrictId={selectedDistrictId}
              compareMode={compareMode}
              compareDistrictIds={compareDistrictIds}
              bookmarkedDistrictIds={bookmarkedDistrictIds}
              searchQuery={searchQuery}
              totalDistrictCount={filteredDistricts.length}
              onDistrictClick={onDistrictClick}
            />
          </>
        );
      })()}

      <PriceAlertsList alerts={alerts} onDelete={onDeleteAlert} />

      <AlertDialog
        open={alertDialogOpen}
        district={selectedDistrict}
        materials={activeCategory?.materials || []}
        onClose={() => setAlertDialogOpen(false)}
        onSave={saveAlert}
      />
    </div>
  );
}
