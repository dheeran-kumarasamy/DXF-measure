import type { District, Material, PriceHistoryPoint, PriceRecord } from "./types";
import BookmarkButton from "./BookmarkButton";
import PriceHistoryChart from "./PriceHistoryChart";
import { formatINR } from "../../services/currency";
import { formatDate } from "../../services/dateTime";

interface Props {
  district: District | null;
  prices: PriceRecord[];
  isBookmarked: boolean;
  onBookmarkToggle: () => void;
  onHistoryClick: (materialId: string) => Promise<void>;
  historyMaterialId: string | null;
  historyData: PriceHistoryPoint[];
  materialsForAlerts: Material[];
  onOpenAlertDialog: () => void;
  canRequestDealerPrice: boolean;
  requestingMaterialId: string;
  onRequestDealerPrice: (item: PriceRecord) => void;
}

export default function DistrictPricePanel({
  district,
  prices,
  isBookmarked,
  onBookmarkToggle,
  onHistoryClick,
  historyMaterialId,
  historyData,
  onOpenAlertDialog,
  canRequestDealerPrice,
  requestingMaterialId,
  onRequestDealerPrice,
}: Props) {
  if (!district) {
    return (
      <div className="pt-card panel p-5">
        <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-[#64748b]">
          District Overview
        </div>
        <h3 className="text-xl font-bold tracking-[-0.01em] text-[#1e293b]">District Prices</h3>
        <p className="mt-2 text-sm font-medium text-[#64748b]">
          Select a district on the map or from the States &amp; District Directory below to inspect regional details and live material rates.
        </p>
      </div>
    );
  }

  const stateName = district.state || "Tamil Nadu";
  const regionDisplay = district.regionLabel || `${district.region.charAt(0).toUpperCase()}${district.region.slice(1)} Zone`;

  return (
    <div className="pt-card panel p-5">
      <div className="pt-panel-header items-start gap-3">
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-[#1e293b] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-white">
              {stateName}
            </span>
            <span className="rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#1e293b]">
              {regionDisplay}
            </span>
            {district.zoneType ? (
              <span className="rounded-full bg-[rgba(168,174,138,0.18)] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#1e293b]">
                {district.zoneType}
              </span>
            ) : null}
          </div>
          <h3 className="text-xl font-bold tracking-[-0.01em] text-[#1e293b]">
            {district.name} Market Prices
          </h3>
        </div>
        <BookmarkButton isBookmarked={isBookmarked} onToggle={onBookmarkToggle} />
      </div>

      <div className="mb-4 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-3.5 text-xs text-[#1e293b]">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#64748b]">Headquarters</div>
            <div className="mt-0.5 font-semibold text-[#0f172a]">{district.headquarters || district.name}</div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#64748b]">PIN Prefix</div>
            <div className="mt-0.5 font-mono font-semibold text-[#0f172a]">{district.pinPrefix || "600xxx–643xxx"}</div>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#64748b]">Coordinates</div>
            <div className="mt-0.5 font-mono font-semibold text-[#0f172a]">
              {district.lat.toFixed(2)}°N, {district.lng.toFixed(2)}°E
            </div>
          </div>
        </div>
        {district.summary ? (
          <p className="mt-2.5 border-t border-[#1e293b]/10 pt-2.5 text-xs leading-relaxed text-[#475569]">
            {district.summary}
          </p>
        ) : null}
      </div>

      <button type="button" className="pt-alert-open-btn" onClick={onOpenAlertDialog}>Create Alert</button>

      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th>Brand</th>
              <th>Unit</th>
              <th>Price</th>
              <th>Trend</th>
              <th>Last Updated</th>
              <th>History</th>
              <th>Inquiry</th>
            </tr>
          </thead>
          <tbody>
            {prices.map((item) => (
              <tr key={item.materialPriceId || `${item.materialId}:${item.brandName || "generic"}`}>
                <td>{item.materialName}</td>
                <td>{item.brandName || "-"}</td>
                <td>{item.unit}</td>
                <td>{item.price ? formatINR(item.price, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "-"}</td>
                <td>
                  {item.trend === "up" ? "🔺" : item.trend === "down" ? "🔻" : "⏺"} {item.percentChange}%
                </td>
                <td>{item.lastUpdated ? formatDate(item.lastUpdated) : "-"}</td>
                <td>
                  <button type="button" onClick={() => onHistoryClick(item.materialId)}>
                    📈 History
                  </button>
                </td>
                <td>
                  {canRequestDealerPrice ? (
                    <button
                      type="button"
                      onClick={() => onRequestDealerPrice(item)}
                      disabled={requestingMaterialId === item.materialId}
                    >
                      {requestingMaterialId === item.materialId ? "Sending..." : "Request Dealer Price"}
                    </button>
                  ) : (
                    "-"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {historyMaterialId ? (
        <div className="pt-history-block">
          <PriceHistoryChart data={historyData} />
        </div>
      ) : null}
    </div>
  );
}
