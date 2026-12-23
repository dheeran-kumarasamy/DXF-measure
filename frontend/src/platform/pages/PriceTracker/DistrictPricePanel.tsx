import { Bell, LineChart, Minus, TrendingDown, TrendingUp } from "lucide-react";
import type { District, Material, PriceHistoryPoint, PriceRecord } from "./types";
import BookmarkButton from "./BookmarkButton";
import PriceHistoryChart from "./PriceHistoryChart";
import { formatINR } from "../../services/currency";
import { formatDate } from "../../services/dateTime";
import { StatusPill } from "../../components/ui/StatusPill";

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
      <div className="panel p-5 sm:p-6 space-y-2">
        <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
          District Overview
        </div>
        <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">District Prices</h2>
        <p className="text-sm font-medium leading-relaxed text-[#64748b]">
          Select a district on the map or from the States &amp; District Directory below to inspect regional details and live material rates.
        </p>
      </div>
    );
  }

  const stateName = district.state || "Tamil Nadu";
  const regionDisplay =
    district.regionLabel ||
    `${district.region.charAt(0).toUpperCase()}${district.region.slice(1)} Zone`;

  return (
    <div className="panel p-5 sm:p-6 space-y-4 min-w-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center rounded-full bg-[#1e293b] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.08em] leading-none text-white whitespace-nowrap">
              {stateName}
            </span>
            <StatusPill variant="neutral">{regionDisplay}</StatusPill>
            {district.zoneType ? (
              <span className="inline-flex items-center rounded-full bg-[rgba(168,174,138,0.2)] px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.08em] leading-none text-[#1e293b] whitespace-nowrap">
                {district.zoneType}
              </span>
            ) : null}
          </div>
          <h2 className="text-xl font-bold tracking-[-0.01em] text-[#1e293b]">
            {district.name} Market Prices
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <BookmarkButton isBookmarked={isBookmarked} onToggle={onBookmarkToggle} />
          <button
            type="button"
            className="posh-btn-olive !min-h-[38px] !px-3.5 text-sm"
            onClick={onOpenAlertDialog}
          >
            <Bell size={14} />
            Create Alert
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 text-sm text-[#1e293b]">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
              Headquarters
            </div>
            <div className="mt-0.5 font-semibold text-[#1e293b]">
              {district.headquarters || district.name}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
              PIN Prefix
            </div>
            <div className="mt-0.5 font-mono font-semibold text-[#1e293b]">
              {district.pinPrefix || "600xxx–643xxx"}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
              Coordinates
            </div>
            <div className="mt-0.5 font-mono font-semibold text-[#1e293b]">
              {district.lat.toFixed(2)}°N, {district.lng.toFixed(2)}°E
            </div>
          </div>
        </div>
        {district.summary ? (
          <p className="mt-3 border-t border-[#1e293b]/10 pt-3 text-[13.5px] leading-relaxed text-[#64748b]">
            {district.summary}
          </p>
        ) : null}
      </div>

      <div className="table-wrapper">
        <table className="min-w-[700px]">
          <thead>
            <tr>
              <th>Item</th>
              <th>Brand</th>
              <th>Unit</th>
              <th className="amount-header">Price</th>
              <th>Trend</th>
              <th>Last Updated</th>
              <th>History</th>
              {canRequestDealerPrice ? <th>Inquiry</th> : null}
            </tr>
          </thead>
          <tbody>
            {prices.length === 0 ? (
              <tr>
                <td
                  colSpan={canRequestDealerPrice ? 8 : 7}
                  className="py-8 text-center text-sm font-medium text-[#64748b]"
                >
                  No live prices available for this district and category yet.
                </td>
              </tr>
            ) : (
              prices.map((item) => {
                const isUp = item.trend === "up";
                const isDown = item.trend === "down";
                return (
                  <tr
                    key={item.materialPriceId || `${item.materialId}:${item.brandName || "generic"}`}
                  >
                    <td className="font-medium text-[#1e293b]">{item.materialName}</td>
                    <td className="text-[#64748b]">{item.brandName || "—"}</td>
                    <td className="text-[#64748b] whitespace-nowrap">{item.unit}</td>
                    <td className="amount-cell font-semibold text-[#1e293b]">
                      {item.price
                        ? formatINR(item.price, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                        : "—"}
                    </td>
                    <td className="whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold tabular-mono ${
                          isUp
                            ? "text-[#d97706]"
                            : isDown
                            ? "text-[#16a34a]"
                            : "text-[#64748b]"
                        }`}
                      >
                        {isUp ? (
                          <TrendingUp size={14} />
                        ) : isDown ? (
                          <TrendingDown size={14} />
                        ) : (
                          <Minus size={14} />
                        )}
                        {item.percentChange}%
                      </span>
                    </td>
                    <td className="text-[#64748b] whitespace-nowrap">
                      {item.lastUpdated ? formatDate(item.lastUpdated) : "—"}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="posh-btn-ghost !min-h-[34px] !px-3 text-xs whitespace-nowrap"
                        onClick={() => onHistoryClick(item.materialId)}
                      >
                        <LineChart size={13} />
                        History
                      </button>
                    </td>
                    {canRequestDealerPrice ? (
                      <td>
                        <button
                          type="button"
                          className="posh-btn-charcoal !min-h-[34px] !px-3 text-xs whitespace-nowrap disabled:opacity-50"
                          onClick={() => onRequestDealerPrice(item)}
                          disabled={requestingMaterialId === item.materialId}
                        >
                          {requestingMaterialId === item.materialId
                            ? "Sending..."
                            : "Request Price"}
                        </button>
                      </td>
                    ) : null}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {historyMaterialId ? (
        <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
            90-Day Price Trend
          </div>
          <PriceHistoryChart data={historyData} />
        </div>
      ) : null}
    </div>
  );
}
