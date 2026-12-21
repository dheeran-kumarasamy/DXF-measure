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
    <section className="panel mt-4 p-5 sm:p-6" aria-label="States and District Directory">
      <div className="flex flex-col gap-4 border-b border-[#1e293b]/10 pb-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#64748b]">
            Regional Market Coverage
          </div>
          <h2 className="mt-1 text-xl font-bold tracking-[-0.01em] text-[#1e293b]">
            States &amp; District Details
          </h2>
          <p className="mt-1 text-sm font-medium text-[#64748b]">
            Select any state or district below to focus the map and inspect live material rates, headquarters, PIN zones, and coordinates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#f1f5f9] px-3 py-1 text-xs font-bold text-[#1e293b]">
            {effectiveStates.length} {effectiveStates.length === 1 ? "State" : "States"}
          </span>
          <span className="rounded-full bg-[rgba(249,115,22,0.12)] px-3 py-1 text-xs font-bold text-[#ea580c]">
            {districts.length} {districts.length === 1 ? "District" : "Districts"} Shown
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onSelectState("all")}
          className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
            selectedState === "all"
              ? "bg-[#1e293b] text-white"
              : "bg-[#f1f5f9] text-[#1e293b] hover:bg-[#e2e8f0]"
          }`}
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
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                isActive
                  ? "bg-[#f97316] text-white"
                  : "bg-[#f1f5f9] text-[#1e293b] hover:bg-[#e2e8f0]"
              }`}
            >
              {stateName}
            </button>
          );
        })}
      </div>

      {districts.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-[#1e293b]/20 bg-[#f8fafc] p-6 text-center">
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
                  className="rounded-xl bg-[#1e293b] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#A8AE8A]"
                >
                  Reset Filters
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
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
                    ? "border-[#f97316] bg-[#fff7ed]/60 shadow-sm ring-1 ring-[#f97316]/30"
                    : "border-[#1e293b]/10 bg-white hover:border-[#A8AE8A] hover:bg-[#f8fafc]"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-[#1e293b] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-white">
                          {stateName}
                        </span>
                        {district.zoneType ? (
                          <span className="rounded-full bg-[#f1f5f9] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#475569]">
                            {district.zoneType}
                          </span>
                        ) : null}
                      </div>
                      <h3 className="mt-2 text-base font-bold text-[#0f172a] group-hover:text-[#ea580c]">
                        {district.name}
                      </h3>
                    </div>

                    {isBookmarked ? (
                      <Star className="h-4 w-4 shrink-0 fill-[#f97316] text-[#f97316]" aria-label="Bookmarked" />
                    ) : null}
                  </div>

                  {district.summary ? (
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#64748b]">
                      {district.summary}
                    </p>
                  ) : null}
                </div>

                <div className="mt-3 border-t border-[#1e293b]/10 pt-3 text-[11px]">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                        Region
                      </div>
                      <div className="truncate font-semibold text-[#1e293b]" title={regionText}>
                        {regionText}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                        HQ
                      </div>
                      <div className="truncate font-semibold text-[#1e293b]">
                        {district.headquarters || district.name}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                        PIN
                      </div>
                      <div className="font-mono font-semibold text-[#1e293b]">
                        {district.pinPrefix || "600xxx"}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between text-[11px] font-semibold">
                    <span className="inline-flex items-center gap-1 font-mono text-[#64748b]">
                      <MapPin className="h-3 w-3 text-[#f97316]" />
                      {district.lat.toFixed(2)}°N, {district.lng.toFixed(2)}°E
                    </span>
                    <span className={isSelected ? "text-[#ea580c]" : "text-[#1e293b] group-hover:text-[#ea580c]"}>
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
