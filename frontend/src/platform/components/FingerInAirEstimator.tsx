import React from "react";
import { Calculator, CheckCircle2, RotateCcw } from "lucide-react";
import { apiUrl } from "../services/api";
import { formatINR } from "../services/currency";

type EstimateResult = {
  status: string;
  message: string;
  per_sqft_rate: number | null;
  per_sqm_rate: number | null;
  total_project_cost: number | null;
  total_area_sqft: number | null;
  total_area_sqm: number | null;
  breakup?: {
    base_cost: number;
    services_amount: number;
    external_works_amount: number;
    contingency_amount: number;
    escalation_amount: number;
  };
};

interface FingerInAirEstimatorProps {
  showHeader?: boolean;
}

const BUILDING_CLASS_DESCRIPTIONS: Record<string, string> = {
  "I-A": "Multi-storey apartment or office building with a flat concrete (RCC) roof — the strongest and most common modern construction.",
  "I-B": "House or bungalow with a concrete (RCC) frame and sloped clay tile roof — typical south Indian home.",
  "II-A": "Solid brick-wall house with a flat concrete (RCC) roof. Walls carry the load; no separate concrete columns.",
  "II-B": "Brick-wall building with a sloped fibre cement (AC) sheet roof — commonly used in older homes and simple sheds.",
  "II-C": "Traditional brick-wall house with a sloped clay tile roof — the classic rural or semi-urban home.",
  "III-A": "Basic semi-permanent house with a sloped tile roof. Simple construction, not built for very long-term use.",
  "III-B": "Basic semi-permanent shed or shelter with a galvanised iron (GI) sheet roof.",
  "IV-A": "Temporary hut or seasonal shelter with a thatched roof (grass, palm leaves, or similar).",
  "IV-B": "Temporary structure with a tin or plain metal sheet roof — very basic and low-cost.",
};

function formatCurrency(value: number | null | undefined, decimals = 2): string {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return formatINR(Number(value), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function FieldLabel({ htmlFor, children }: { htmlFor?: string; children: React.ReactNode }) {
  return (
    <label
      htmlFor={htmlFor}
      className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
    >
      {children}
    </label>
  );
}

export default function FingerInAirEstimator({ showHeader = false }: FingerInAirEstimatorProps) {
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState<EstimateResult | null>(null);

  const [buildingClass, setBuildingClass] = React.useState("I-A");
  const [roofType, setRoofType] = React.useState("RCC Slab");
  const [plinthAreaSqft, setPlinthAreaSqft] = React.useState("");
  const [numFloors, setNumFloors] = React.useState("2");
  const [locationZone, setLocationZone] = React.useState("");
  const [qualityGrade, setQualityGrade] = React.useState("");
  const [includeServices, setIncludeServices] = React.useState(true);
  const [includeExternalWorks, setIncludeExternalWorks] = React.useState(true);
  const [contingencyPercent, setContingencyPercent] = React.useState("");
  const [escalationPercent, setEscalationPercent] = React.useState("");

  function handleReset() {
    setBuildingClass("I-A");
    setRoofType("RCC Slab");
    setPlinthAreaSqft("");
    setNumFloors("2");
    setLocationZone("");
    setQualityGrade("");
    setIncludeServices(true);
    setIncludeExternalWorks(true);
    setContingencyPercent("");
    setEscalationPercent("");
    setError("");
    setResult(null);
  }

  async function runEstimate(e?: React.FormEvent) {
    e?.preventDefault();
    try {
      setLoading(true);
      setError("");

      const token = localStorage.getItem("token");
      const payload: Record<string, unknown> = {
        include_services: includeServices,
        include_external_works: includeExternalWorks,
      };

      if (buildingClass.trim()) payload.building_class = buildingClass.trim();
      if (roofType.trim()) payload.roof_type = roofType.trim();
      if (plinthAreaSqft.trim()) payload.plinth_area_sqft = Number(plinthAreaSqft);
      if (numFloors.trim()) payload.num_floors = Number(numFloors);
      if (locationZone.trim()) payload.location_zone = locationZone;
      if (qualityGrade.trim()) payload.quality_grade = qualityGrade;
      if (contingencyPercent.trim()) payload.contingency_percent = Number(contingencyPercent);
      if (escalationPercent.trim()) payload.escalation_percent = Number(escalationPercent);

      const res = await fetch(apiUrl("/api/estimation/quick/finger-in-air"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to compute quick estimate");
      }

      setResult(data);
    } catch (err: any) {
      setError(err.message || "Failed to compute quick estimate");
    } finally {
      setLoading(false);
    }
  }

  const breakupRows = result?.breakup
    ? ([
        ["Base Construction Cost", result.breakup.base_cost],
        ["Internal Services", result.breakup.services_amount],
        ["External Works", result.breakup.external_works_amount],
        ["Contingency", result.breakup.contingency_amount],
        ["Escalation", result.breakup.escalation_amount],
      ] as Array<[string, number]>).filter(([, amount]) => Number.isFinite(Number(amount)) && Number(amount) > 0)
    : [];

  return (
    <form className="space-y-5" onSubmit={runEstimate}>
      {showHeader ? (
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
            Instant Plinth Cost Tool
          </div>
          <h3 className="mt-1 text-2xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
            Quick Estimate
          </h3>
          <p className="mt-1 text-sm font-medium leading-relaxed text-[#64748b]">
            Quick PWD-based per sq.ft and total project cost estimate from high-level building inputs.
          </p>
        </div>
      ) : (
        <p className="text-sm font-medium leading-relaxed text-[#64748b]">
          Quick PWD-based per sq.ft and total project cost estimate from high-level building inputs.
        </p>
      )}

      {/* Inputs Surface */}
      <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-4 sm:p-5 space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5">
            <FieldLabel htmlFor="qe-building-class">Building Class</FieldLabel>
            <select
              id="qe-building-class"
              className="posh-input"
              value={buildingClass}
              onChange={(e) => setBuildingClass(e.target.value)}
            >
              <option value="I-A">I-A — Apartment / Office (RCC flat roof)</option>
              <option value="I-B">I-B — Bungalow / House (RCC + tile roof)</option>
              <option value="II-A">II-A — Brick house, flat concrete roof</option>
              <option value="II-B">II-B — Brick house / shed (AC sheet roof)</option>
              <option value="II-C">II-C — Traditional brick house (tile roof)</option>
              <option value="III-A">III-A — Basic house (semi-permanent, tiled)</option>
              <option value="III-B">III-B — Basic shed (semi-permanent, GI sheet)</option>
              <option value="IV-A">IV-A — Temporary hut (thatched roof)</option>
              <option value="IV-B">IV-B — Temporary structure (tin sheet roof)</option>
            </select>
            {BUILDING_CLASS_DESCRIPTIONS[buildingClass] ? (
              <p className="text-xs font-medium leading-relaxed text-[#64748b]">
                {BUILDING_CLASS_DESCRIPTIONS[buildingClass]}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="qe-roof-type">Roof Type</FieldLabel>
            <select
              id="qe-roof-type"
              className="posh-input"
              value={roofType}
              onChange={(e) => setRoofType(e.target.value)}
            >
              <option value="RCC Slab">RCC Slab</option>
              <option value="Mangalore Tile">Mangalore Tile</option>
              <option value="AC Sheet">AC Sheet</option>
              <option value="Country Tile">Country Tile</option>
              <option value="GI Sheet">GI Sheet</option>
              <option value="Thatch">Thatch</option>
              <option value="Tin Sheet">Tin Sheet</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="qe-plinth-area">Plinth Area (sq.ft)</FieldLabel>
            <input
              id="qe-plinth-area"
              className="posh-input tabular-mono"
              type="number"
              min="0"
              step="any"
              placeholder="e.g. 1200"
              value={plinthAreaSqft}
              onChange={(e) => setPlinthAreaSqft(e.target.value)}
            />
            {Number(plinthAreaSqft) > 0 ? (
              <p className="text-[11px] font-medium text-[#64748b] tabular-mono">
                ≈ {(Number(plinthAreaSqft) / 10.7639104167).toLocaleString("en-IN", { maximumFractionDigits: 2 })} sqm (for reference)
              </p>
            ) : (
              <p className="text-[11px] font-medium text-[#64748b]">
                Default: 1,200 sq.ft (≈ 111.48 sqm) per floor
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="qe-floors">Floors</FieldLabel>
            <select
              id="qe-floors"
              className="posh-input"
              value={numFloors}
              onChange={(e) => setNumFloors(e.target.value)}
            >
              <option value="1">1</option>
              <option value="2">2</option>
              <option value="3">3</option>
              <option value="4">4</option>
              <option value="5">5</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="qe-location-zone">Location Zone</FieldLabel>
            <select
              id="qe-location-zone"
              className="posh-input"
              value={locationZone}
              onChange={(e) => setLocationZone(e.target.value)}
            >
              <option value="">Normal</option>
              <option value="normal">Normal</option>
              <option value="urban">Urban</option>
              <option value="metro">Metro</option>
              <option value="rural">Rural</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="qe-quality-grade">Quality Grade</FieldLabel>
            <select
              id="qe-quality-grade"
              className="posh-input"
              value={qualityGrade}
              onChange={(e) => setQualityGrade(e.target.value)}
            >
              <option value="">Standard</option>
              <option value="economy">Economy</option>
              <option value="standard">Standard</option>
              <option value="premium">Premium</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="qe-contingency">Contingency (%)</FieldLabel>
            <input
              id="qe-contingency"
              className="posh-input tabular-mono"
              type="number"
              min="0"
              step="any"
              placeholder="e.g. 5"
              value={contingencyPercent}
              onChange={(e) => setContingencyPercent(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <FieldLabel htmlFor="qe-escalation">Escalation (%)</FieldLabel>
            <input
              id="qe-escalation"
              className="posh-input tabular-mono"
              type="number"
              min="0"
              step="any"
              placeholder="e.g. 0"
              value={escalationPercent}
              onChange={(e) => setEscalationPercent(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <FieldLabel>Scope Inclusions</FieldLabel>
            <div className="flex min-h-[42px] flex-col justify-center gap-2 rounded-xl border border-[#1e293b]/10 bg-white px-3.5 py-2.5">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-[#1e293b]">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={includeServices}
                  onChange={(e) => setIncludeServices(e.target.checked)}
                />
                <span>Include services</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-[#1e293b]">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={includeExternalWorks}
                  onChange={(e) => setIncludeExternalWorks(e.target.checked)}
                />
                <span>Include external works</span>
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="submit"
          className="posh-btn-olive"
          disabled={loading}
        >
          <Calculator size={16} />
          {loading ? "Calculating..." : "Get Quick Estimate"}
        </button>
        <button
          type="button"
          className="posh-btn-ghost"
          onClick={handleReset}
          disabled={loading}
        >
          <RotateCcw size={15} />
          Reset
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
        >
          {error}
        </div>
      ) : null}

      {/* Result Summary */}
      {result ? (
        <div className="rounded-2xl border border-[#A8AE8A]/45 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start gap-2.5 border-b border-[#1e293b]/10 pb-3">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <CheckCircle2 size={15} />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#788054]">
                Estimated Summary
              </div>
              <div className="mt-0.5 text-sm font-bold leading-snug text-[#1e293b] break-words">
                {result.message}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                Per sq.ft Rate
              </div>
              <div className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-mono text-[#1e293b]">
                {formatCurrency(result.per_sqft_rate, 2)}
              </div>
              {result.per_sqm_rate != null ? (
                <div className="mt-1 text-[11px] font-medium text-[#64748b] tabular-mono">
                  {formatCurrency(result.per_sqm_rate, 2)} / sqm (ref)
                </div>
              ) : null}
            </div>

            <div className="rounded-xl border border-[#f97316]/25 bg-[#f8fafc] p-4">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                Total Project Cost
              </div>
              <div className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-mono text-[#f97316]">
                {formatCurrency(result.total_project_cost, 2)}
              </div>
              <div className="mt-1 text-xs font-medium text-[#64748b]">
                Total Area (sq.ft) × Per sq.ft Rate
              </div>
            </div>

            <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4">
              <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                Total Area
              </div>
              <div className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-mono text-[#1e293b]">
                {(result.total_area_sqft || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })} sq.ft
              </div>
              {result.total_area_sqm != null ? (
                <div className="mt-1 text-[11px] font-medium text-[#64748b] tabular-mono">
                  {Number(result.total_area_sqm).toLocaleString("en-IN", { maximumFractionDigits: 2 })} sqm (ref)
                </div>
              ) : null}
            </div>
          </div>

          {breakupRows.length > 0 ? (
            <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-3.5 sm:p-4 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                Cost Breakdown
              </div>
              <div className="divide-y divide-[#1e293b]/10">
                {breakupRows.map(([label, amount]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between gap-3 py-2 text-sm"
                  >
                    <span className="font-medium text-[#475569]">{label}</span>
                    <span className="font-bold tabular-mono text-[#1e293b]">
                      {formatCurrency(amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
