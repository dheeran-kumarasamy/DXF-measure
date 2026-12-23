import { MapPin, Star } from "lucide-react";
import type { District } from "./types";

interface Props {
  districts: District[];
  availableStates: string[];
  selectedState: string;
  onSelectState: (state: string) => void;
  onClearSearch?: () => void;
  selectedDistrictId: string | null;
  compareMode: boolean;
  compareDistrictIds: string[];
  bookmarkedDistrictIds: Set<string>;
  searchQuery: string;
  totalDistrictCount: number;
  onDistrictClick: (districtId: string) => void;
}

export default function StatesDistrictDirectory({
  districts,
  availableStates,
  selectedState,
  onSelectState,
  onClearSearch,
  selectedDistrictId,
  compareMode,
  compareDistrictIds,
  bookmarkedDistrictIds,
  searchQuery,
  totalDistrictCount,
  onDistrictClick,
}: Props) {
  const effectiveStates = availableStates.length > 0 ? availableStates : ["Tamil Nadu"];

  return (
    <section className="panel p-5 sm:p-6 space-y-4" aria-label="States and District Directory">
      <div className="flex flex-col gap-4 border-b border-[#1e293b]/10 pb-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            Regional Market Coverage
          </div>
          <h2 className="mt-1 text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
            States &amp; District Details
          </h2>
          <p className="mt-1 text-sm font-medium leading-relaxed text-[#64748b]">
            Select any state or district below to focus the map and inspect live material rates, headquarters, PIN zones, and coordinates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="inline-flex items-center rounded-full bg-[#f1f5f9] px-3 py-1 text-xs font-bold text-[#1e293b] whitespace-nowrap">
            {effectiveStates.length} {effectiveStates.length === 1 ? "State" : "States"}
          </span>
          <span className="inline-flex items-center rounded-full bg-[rgba(168,174,138,0.2)] px-3 py-1 text-xs font-bold text-[#1e293b] whitespace-nowrap">
            {districts.length} {districts.length === 1 ? "District" : "Districts"} Shown
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onSelectState("all")}
          className={
            selectedState === "all"
              ? "posh-tab-selected !rounded-full"
              : "posh-tab-unselected !rounded-full"
          }
        >
          All States ({totalDistrictCount})
        </button>
        {effectiveStates.map((stateName) => {
          const isActive = selectedState === stateName;
          return (
            <button
              key={stateName}
              type="button"
              onClick={() => onSelectState(stateName)}
              className={
                isActive
                  ? "posh-tab-selected !rounded-full"
                  : "posh-tab-unselected !rounded-full"
              }
            >
              {stateName}
            </button>
          );
        })}
      </div>

      {districts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#1e293b]/20 bg-[#f8fafc] p-8 text-center">
          {totalDistrictCount === 0 ? (
            <p className="text-sm font-medium text-[#64748b]">
              State and district market data is currently initializing from the API. Please refresh in a moment.
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm font-medium text-[#64748b]">
                No districts matched {searchQuery ? `"${searchQuery}"` : "the selected filters"}.
              </p>
              {onClearSearch ? (
                <button
                  type="button"
                  onClick={onClearSearch}
                  className="posh-btn-charcoal !min-h-[38px] !px-4 text-sm"
                >
                  Reset Filters
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {districts.map((district) => {
            const isSelected = compareMode
              ? compareDistrictIds.includes(district.id)
              : selectedDistrictId === district.id;
            const isBookmarked = bookmarkedDistrictIds.has(district.id);
            const stateName = district.state || "Tamil Nadu";
            const regionText =
              district.regionLabel ||
              `${district.region.charAt(0).toUpperCase()}${district.region.slice(1)} Zone`;

            return (
              <button
                key={district.id}
                type="button"
                onClick={() => onDistrictClick(district.id)}
                className={`group flex flex-col justify-between rounded-2xl border p-4 text-left transition ${
                  isSelected
                    ? "border-[#A8AE8A] bg-[rgba(168,174,138,0.1)] shadow-sm ring-1 ring-[#A8AE8A]/40"
                    : "border-[#1e293b]/10 bg-white hover:border-[#A8AE8A] hover:bg-[#f8fafc]"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-[#1e293b] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.08em] text-white">
                          {stateName}
                        </span>
                        {district.zoneType ? (
                          <span className="rounded-full bg-[#f1f5f9] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#475569]">
                            {district.zoneType}
                          </span>
                        ) : null}
                      </div>
                      <h3 className="mt-2 text-base font-bold text-[#1e293b] group-hover:text-[#788054]">
                        {district.name}
                      </h3>
                    </div>

                    {isBookmarked ? (
                      <Star
                        className="h-4 w-4 shrink-0 fill-[#f97316] text-[#f97316]"
                        aria-label="Bookmarked"
                      />
                    ) : null}
                  </div>

                  {district.summary ? (
                    <p className="mt-2 text-[13px] font-medium leading-relaxed text-[#64748b]">
                      {district.summary}
                    </p>
                  ) : null}
                </div>

                <div className="mt-3 border-t border-[#1e293b]/10 pt-3 text-xs">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">
                        Region
                      </div>
                      <div className="mt-0.5 font-semibold leading-snug text-[#1e293b] break-words">
                        {regionText}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">
                        HQ
                      </div>
                      <div className="mt-0.5 font-semibold leading-snug text-[#1e293b] break-words">
                        {district.headquarters || district.name}
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#64748b]">
                        PIN
                      </div>
                      <div className="mt-0.5 font-mono font-semibold text-[#1e293b]">
                        {district.pinPrefix || "600xxx"}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                    <span className="inline-flex items-center gap-1 font-mono text-[#64748b]">
                      <MapPin className="h-3.5 w-3.5 text-[#f97316]" />
                      {district.lat.toFixed(2)}°N, {district.lng.toFixed(2)}°E
                    </span>
                    <span
                      className={
                        isSelected
                          ? "text-[#1e293b] font-bold"
                          : "text-[#1e293b] group-hover:text-[#788054]"
                      }
                    >
                      {isSelected ? (compareMode ? "Comparing" : "Selected") : "View Prices →"}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
