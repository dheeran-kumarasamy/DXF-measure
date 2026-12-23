import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Building2, FolderPlus, MapPin, Search } from "lucide-react";
import { CircleMarker, MapContainer, TileLayer, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { apiUrl } from "../../services/api";

const BUILDING_TYPES = ["Residential", "Commercial", "Industrial"] as const;
const INDIA_CENTER: [number, number] = [22.9734, 78.6569];
const DEFAULT_MAP_ZOOM = 5;
const INDIA_BOUNDS: [[number, number], [number, number]] = [
  [6.0, 68.0],
  [37.8, 97.5],
];

type ReverseGeocodeResponse = {
  display_name?: string;
};

type SearchLocationResult = {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
};

function LocationSelectionHandler({
  latitude,
  longitude,
  onSelect,
}: {
  latitude: number | null;
  longitude: number | null;
  onSelect: (lat: number, lng: number) => void;
}) {
  const map = useMapEvents({
    click(event) {
      onSelect(event.latlng.lat, event.latlng.lng);
    },
  });

  useEffect(() => {
    if (latitude == null || longitude == null) return;
    map.flyTo([latitude, longitude], Math.max(map.getZoom(), 15), { duration: 0.75 });
  }, [latitude, longitude, map]);

  return latitude != null && longitude != null ? (
    <CircleMarker
      center={[latitude, longitude]}
      radius={10}
      pathOptions={{
        fillColor: "#f97316",
        color: "#1e293b",
        weight: 2,
        fillOpacity: 0.9,
      }}
    />
  ) : null;
}

export default function CreateProject() {
  const navigate = useNavigate();

  const [projectName, setProjectName] = useState("");
  const [blockName, setBlockName] = useState("");
  const [description, setDescription] = useState("");
  const [siteAddress, setSiteAddress] = useState("");
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [startDate, setStartDate] = useState("");
  const [durationMonths, setDurationMonths] = useState(1);
  const [buildingType, setBuildingType] = useState<(typeof BUILDING_TYPES)[number] | "">("");
  const [floorsAboveGround, setFloorsAboveGround] = useState(1);
  const [floorsBelowGround, setFloorsBelowGround] = useState(0);

  const [currency, setCurrency] = useState("INR");
  const [confirmDollar, setConfirmDollar] = useState(false);

  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resolvingAddress, setResolvingAddress] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchLocationResult[]>([]);
  const [searchingLocations, setSearchingLocations] = useState(false);
  const latestLookupIdRef = useRef(0);
  const addressEditVersionRef = useRef(0);

  async function searchLocations(query: string) {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      setSearchResults([]);
      return;
    }

    setSearchingLocations(true);
    setError("");

    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=in&addressdetails=1&q=${encodeURIComponent(trimmedQuery)}`,
        {
          headers: {
            Accept: "application/json",
            "Accept-Language": "en-IN",
          },
        }
      );

      if (!response.ok) throw new Error("Unable to search locations on the map");
      const data = (await response.json()) as SearchLocationResult[];
      setSearchResults(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setSearchResults([]);
      setError(err.message || "Unable to search locations on the map");
    } finally {
      setSearchingLocations(false);
    }
  }

  async function reverseGeocode(lat: number, lng: number) {
    const lookupId = Date.now();
    const addressEditVersionAtRequest = addressEditVersionRef.current;
    latestLookupIdRef.current = lookupId;
    setResolvingAddress(true);

    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}`,
        { headers: { Accept: "application/json" } }
      );

      if (!response.ok) throw new Error("Unable to fetch address for the selected map location");
      const data = (await response.json()) as ReverseGeocodeResponse;
      if (latestLookupIdRef.current !== lookupId) return;
      if (data.display_name && addressEditVersionRef.current === addressEditVersionAtRequest) {
        setSiteAddress(data.display_name);
      }
    } catch (err: any) {
      if (latestLookupIdRef.current !== lookupId) return;
      setError(err.message || "Unable to fetch address for the selected map location");
    } finally {
      if (latestLookupIdRef.current === lookupId) setResolvingAddress(false);
    }
  }

  function handleMapSelection(lat: number, lng: number) {
    setLatitude(lat);
    setLongitude(lng);
    setError("");
    void reverseGeocode(lat, lng);
  }

  function handleSearchResultSelect(result: SearchLocationResult) {
    const lat = Number(result.lat);
    const lng = Number(result.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setError("Unable to use the selected search result");
      return;
    }

    setLatitude(lat);
    setLongitude(lng);
    setSiteAddress(result.display_name);
    setSearchQuery(result.display_name);
    setSearchResults([]);
    setError("");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!projectName.trim()) return setError("Project name is required");
    if (!blockName.trim()) return setError("Block name is required");
    if (!siteAddress.trim()) return setError("Site address is required");
    if (latitude == null || longitude == null) return setError("Site map location is required");
    if (!startDate) return setError("Start date is required");
    if (!durationMonths || durationMonths < 1) return setError("Duration must be at least 1 month");
    if (!buildingType) return setError("Project type is required");

    if (buildingType !== "Industrial") {
      if (!Number.isInteger(floorsAboveGround) || floorsAboveGround < 1) {
        return setError("Floors above natural ground level must be at least 1");
      }
      if (!Number.isInteger(floorsBelowGround) || floorsBelowGround < 0) {
        return setError("Floors below natural ground level must be 0 or more");
      }
    }

    if (currency === "USD" && !confirmDollar) {
      return setError("Please confirm the dollar currency selection");
    }

    try {
      setLoading(true);
      const token = localStorage.getItem("token");
      if (!token || token === "undefined" || token === "null") {
        localStorage.removeItem("token");
        localStorage.removeItem("role");
        localStorage.removeItem("auth_user");
        localStorage.removeItem("builder_profile_complete");
        navigate("/login", { replace: true });
        return;
      }

      const finalFloorsAbove = buildingType === "Industrial" ? 1 : floorsAboveGround;
      const finalFloorsBelow = buildingType === "Industrial" ? 0 : floorsBelowGround;

      const res = await fetch(apiUrl("/projects"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: projectName,
          blockName,
          description: description.trim() || undefined,
          siteAddress,
          latitude,
          longitude,
          startDate,
          durationMonths,
          buildingType,
          floorsAboveGround: finalFloorsAbove,
          floorsBelowGround: finalFloorsBelow,
          currencyCode: currency,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create project");

      if (data?.projectId) {
        navigate(`/architect/project/${data.projectId}/takeoff`);
      } else {
        navigate("/architect/projects");
      }
    } catch (err: any) {
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="architect-theme space-y-4">
      {/* Header Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Architect Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Create Project
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Set up project identity, site coordinates, building type, and schedule to start DXF takeoff and BOQ generation.
          </p>
        </div>
        <button
          type="button"
          className="posh-btn-ghost !min-h-[40px] !px-4 text-sm shrink-0"
          onClick={() => navigate("/architect")}
        >
          <ArrowLeft size={15} />
          All Projects
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Section 1: Identity */}
        <section className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
              <FolderPlus size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                1. Project Identity
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Basic details shown across BOQs, invitations, and builder estimates.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="cp-project-name" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Project Name <span className="text-red-600">*</span>
              </label>
              <input
                id="cp-project-name"
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                className="posh-input"
                placeholder="Enter project name"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cp-block-name" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Block Name <span className="text-red-600">*</span>
              </label>
              <input
                id="cp-block-name"
                type="text"
                value={blockName}
                onChange={(e) => setBlockName(e.target.value)}
                className="posh-input"
                placeholder="Enter block name"
                required
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label htmlFor="cp-description" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Description <span className="font-normal normal-case tracking-normal text-[#64748b]">(optional)</span>
              </label>
              <input
                id="cp-description"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="posh-input"
                placeholder="Short description of the scope or structure"
              />
            </div>
          </div>
        </section>

        {/* Section 2: Map & Address */}
        <section className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
              <MapPin size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                2. Site Location &amp; Map
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Search or click on the map to pin the project site. The site address auto-fills and can be edited.
              </p>
            </div>
          </div>

          <div className="relative overflow-hidden rounded-2xl border border-[#1e293b]/15 bg-[#f8fafc]">
            <div className="pointer-events-auto absolute left-14 right-3 top-3 z-[1000] flex flex-col gap-2">
              <div className="flex w-full max-w-xl items-center gap-2 rounded-xl border border-[#1e293b]/10 bg-white/95 p-2 shadow-elevated">
                <Search size={15} className="ml-1 shrink-0 text-[#64748b]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void searchLocations(searchQuery);
                    }
                  }}
                  className="posh-input !min-h-[38px] !py-1.5"
                  placeholder="Search inside the map"
                />
                <button
                  type="button"
                  className="posh-btn-olive !min-h-[38px] !px-4 text-xs shrink-0"
                  onClick={() => void searchLocations(searchQuery)}
                  disabled={searchingLocations}
                >
                  {searchingLocations ? "Searching..." : "Search"}
                </button>
              </div>

              {searchResults.length > 0 ? (
                <div className="max-h-56 max-w-xl overflow-y-auto rounded-xl border border-[#1e293b]/10 bg-white/98 shadow-elevated divide-y divide-[#1e293b]/10">
                  {searchResults.map((result) => (
                    <button
                      key={result.place_id}
                      type="button"
                      onClick={() => handleSearchResultSelect(result)}
                      className="block w-full px-3.5 py-2.5 text-left text-xs font-medium leading-relaxed text-[#1e293b] hover:bg-[#f8fafc]"
                    >
                      {result.display_name}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <MapContainer
              center={INDIA_CENTER}
              zoom={DEFAULT_MAP_ZOOM}
              scrollWheelZoom
              maxBounds={INDIA_BOUNDS}
              maxBoundsViscosity={0.85}
              style={{ height: 340, width: "100%" }}
            >
              <TileLayer
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                maxZoom={19}
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              />
              <LocationSelectionHandler
                latitude={latitude}
                longitude={longitude}
                onSelect={handleMapSelection}
              />
            </MapContainer>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="cp-lat" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Latitude
              </label>
              <input
                id="cp-lat"
                type="text"
                value={latitude == null ? "" : latitude.toFixed(6)}
                readOnly
                className="posh-input bg-[#f8fafc] tabular-mono text-[#475569]"
                placeholder="Select a point on the map"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cp-lng" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Longitude
              </label>
              <input
                id="cp-lng"
                type="text"
                value={longitude == null ? "" : longitude.toFixed(6)}
                readOnly
                className="posh-input bg-[#f8fafc] tabular-mono text-[#475569]"
                placeholder="Select a point on the map"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2">
              <label htmlFor="cp-address" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Site Address <span className="text-red-600">*</span>
              </label>
              <input
                id="cp-address"
                type="text"
                value={siteAddress}
                onChange={(e) => {
                  addressEditVersionRef.current += 1;
                  setSiteAddress(e.target.value);
                }}
                className="posh-input"
                placeholder={resolvingAddress ? "Fetching address from selected location..." : "Enter site address"}
                required
              />
              <p className="text-xs font-medium text-[#64748b]">
                {resolvingAddress
                  ? "Resolving address from the selected map location..."
                  : "You can edit the auto-filled address if needed."}
              </p>
            </div>
          </div>
        </section>

        {/* Section 3: Scope & Schedule */}
        <section className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
              <Building2 size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                3. Building Scope &amp; Schedule
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Configure structure type, timeline, floors, and project currency.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="cp-type" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Project Type <span className="text-red-600">*</span>
              </label>
              <select
                id="cp-type"
                value={buildingType}
                onChange={(e) => setBuildingType(e.target.value as (typeof BUILDING_TYPES)[number] | "")}
                className="posh-input"
                required
              >
                <option value="">Select project type</option>
                {BUILDING_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cp-start" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Start Date <span className="text-red-600">*</span>
              </label>
              <input
                id="cp-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="posh-input tabular-mono"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cp-duration" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Duration (Months) <span className="text-red-600">*</span>
              </label>
              <input
                id="cp-duration"
                type="number"
                min={1}
                value={durationMonths}
                onChange={(e) => setDurationMonths(Number(e.target.value))}
                className="posh-input tabular-mono"
                required
              />
            </div>

            {buildingType !== "Industrial" && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="cp-floors-above" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    Floors Above Ground <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="cp-floors-above"
                    type="number"
                    min={1}
                    step={1}
                    value={floorsAboveGround}
                    onChange={(e) => setFloorsAboveGround(Number(e.target.value))}
                    className="posh-input tabular-mono"
                    required
                  />
                  <p className="text-xs font-medium text-[#64748b]">
                    Excluding stilt and underground floors.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="cp-floors-below" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                    Floors Below Ground <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="cp-floors-below"
                    type="number"
                    min={0}
                    step={1}
                    value={floorsBelowGround}
                    onChange={(e) => setFloorsBelowGround(Number(e.target.value))}
                    className="posh-input tabular-mono"
                    required
                  />
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <label htmlFor="cp-currency" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
                Currency
              </label>
              <select
                id="cp-currency"
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
                  setConfirmDollar(false);
                }}
                className="posh-input"
              >
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
              </select>
            </div>
          </div>

          {currency === "USD" && (
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 py-3 text-sm font-medium text-[#1e293b]">
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0"
                checked={confirmDollar}
                onChange={(e) => setConfirmDollar(e.target.checked)}
              />
              <span>Confirm project currency is US Dollar</span>
            </label>
          )}
        </section>

        {error ? (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
            {error}
          </div>
        ) : null}

        {/* Actions */}
        <div className="panel p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-medium text-[#64748b]">
            After saving, you will proceed directly to DXF Takeoff &amp; BOQ generation.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="posh-btn-charcoal !min-h-[42px] !px-5 text-sm"
              disabled={loading}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="posh-btn-olive !min-h-[42px] !px-6 text-sm"
              disabled={loading}
            >
              {loading ? "Creating..." : "Create Project"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
