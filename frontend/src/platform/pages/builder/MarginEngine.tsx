import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Calculator,
  ClipboardCheck,
  Package,
  Percent,
  RotateCcw,
  TrendingUp,
  Wallet,
} from "lucide-react";
import TableWrapper from "../../components/TableWrapper";
import { formatINR } from "../../services/currency";
import { KpiCard } from "../../components/ui/KpiCard";
import { StatusPill } from "../../components/ui/StatusPill";

interface PricedRow {
  item?: string;
  category?: string;
  total?: number;
}

interface Totals {
  material: number;
  laborRaw: number;
  labor: number;
  machineryRaw: number;
  machinery: number;
  other: number;
  baseSubtotal: number;
  upliftSubtotal: number;
  marginAmount: number;
  grandTotal: number;
}

const DEFAULT_MARGIN = 10;
const DEFAULT_LABOR_UPLIFT = 5;
const DEFAULT_MACHINERY_UPLIFT = 5;

const PRESETS = [
  { label: "Conservative", overall: 8, labor: 4, machinery: 4 },
  { label: "Standard", overall: 10, labor: 5, machinery: 5 },
  { label: "Premium", overall: 15, labor: 8, machinery: 8 },
] as const;

function getBuilderStorageScope() {
  try {
    const raw = localStorage.getItem("auth_user");
    const parsed = raw ? JSON.parse(raw) : null;
    const email = String(parsed?.email || "").trim().toLowerCase();
    return email || "anonymous";
  } catch {
    return "anonymous";
  }
}

function builderSessionKey(key: "overallMargin" | "laborUplift" | "machineryUplift") {
  return `builder-session:${getBuilderStorageScope()}:${key}`;
}

function readStoredMargin(key: "overallMargin" | "laborUplift" | "machineryUplift", fallback: number): number {
  const scoped = sessionStorage.getItem(builderSessionKey(key));
  const bare = sessionStorage.getItem(key);
  const raw = scoped ?? bare;
  if (raw == null || raw === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function writeStoredMargin(key: "overallMargin" | "laborUplift" | "machineryUplift", value: number) {
  const safe = Number.isFinite(value) && value >= 0 ? value : 0;
  sessionStorage.setItem(key, String(safe));
  sessionStorage.setItem(builderSessionKey(key), String(safe));
}

export default function MarginEngine() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<PricedRow[]>([]);

  const [overallMargin, setOverallMargin] = useState(DEFAULT_MARGIN);
  const [laborUplift, setLaborUplift] = useState(DEFAULT_LABOR_UPLIFT);
  const [machineryUplift, setMachineryUplift] = useState(DEFAULT_MACHINERY_UPLIFT);

  const [totals, setTotals] = useState<Totals>({
    material: 0,
    laborRaw: 0,
    labor: 0,
    machineryRaw: 0,
    machinery: 0,
    other: 0,
    baseSubtotal: 0,
    upliftSubtotal: 0,
    marginAmount: 0,
    grandTotal: 0,
  });

  useEffect(() => {
    const stored = sessionStorage.getItem("pricedRows");

    const margin = readStoredMargin("overallMargin", DEFAULT_MARGIN);
    const laborUp = readStoredMargin("laborUplift", DEFAULT_LABOR_UPLIFT);
    const machUp = readStoredMargin("machineryUplift", DEFAULT_MACHINERY_UPLIFT);

    writeStoredMargin("overallMargin", margin);
    writeStoredMargin("laborUplift", laborUp);
    writeStoredMargin("machineryUplift", machUp);

    setOverallMargin(margin);
    setLaborUplift(laborUp);
    setMachineryUplift(machUp);

    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        const safeRows = Array.isArray(parsed) ? parsed : [];
        setRows(safeRows);
        calculate(safeRows, margin, laborUp, machUp);
      } catch {
        setRows([]);
        calculate([], margin, laborUp, machUp);
      }
    } else {
      calculate([], margin, laborUp, machUp);
    }
  }, []);

  function calculate(
    data: PricedRow[],
    margin: number,
    laborUp: number,
    machUp: number
  ) {
    let material = 0;
    let laborRaw = 0;
    let machineryRaw = 0;
    let other = 0;

    data.forEach((r) => {
      const value = Number(r.total || 0);
      const cat = String(r.category || "Material").toLowerCase();

      if (cat.includes("labor") || cat.includes("labour")) laborRaw += value;
      else if (cat.includes("mach")) machineryRaw += value;
      else if (cat.includes("other")) other += value;
      else material += value;
    });

    const labor = laborRaw * (1 + laborUp / 100);
    const machinery = machineryRaw * (1 + machUp / 100);

    const baseSubtotal = material + laborRaw + machineryRaw + other;
    const upliftSubtotal = material + labor + machinery + other;
    const grandTotal = upliftSubtotal * (1 + margin / 100);
    const marginAmount = grandTotal - upliftSubtotal;

    const calculatedTotals: Totals = {
      material,
      laborRaw,
      labor,
      machineryRaw,
      machinery,
      other,
      baseSubtotal,
      upliftSubtotal,
      marginAmount,
      grandTotal,
    };
    setTotals(calculatedTotals);

    sessionStorage.setItem(
      "calculatedTotals",
      JSON.stringify({ material, labor, machinery, other, grandTotal })
    );
  }

  function applyMargins(nextOverall: number, nextLabor: number, nextMachinery: number) {
    const safeOverall = Number.isFinite(nextOverall) ? Math.max(0, nextOverall) : 0;
    const safeLabor = Number.isFinite(nextLabor) ? Math.max(0, nextLabor) : 0;
    const safeMachinery = Number.isFinite(nextMachinery) ? Math.max(0, nextMachinery) : 0;

    setOverallMargin(safeOverall);
    setLaborUplift(safeLabor);
    setMachineryUplift(safeMachinery);

    writeStoredMargin("overallMargin", safeOverall);
    writeStoredMargin("laborUplift", safeLabor);
    writeStoredMargin("machineryUplift", safeMachinery);

    calculate(rows, safeOverall, safeLabor, safeMachinery);
  }

  const upliftAmount = totals.upliftSubtotal - totals.baseSubtotal;

  return (
    <div className="builder-theme space-y-4">
      {/* Workspace Hero Panel */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Builder Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Margin &amp; Uplift Engine
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Configure default labour uplifts, machinery uplifts, and overall project margins. Changes sync automatically with Apply Base Rates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-charcoal !min-h-[40px] !px-4 text-sm"
            onClick={() => navigate("/builder/base-pricing")}
          >
            <Package size={15} />
            Base Pricing
          </button>
          <button
            type="button"
            className="posh-btn-olive !min-h-[40px] !px-4 text-sm"
            onClick={() => navigate("/builder/apply-pricing")}
          >
            <ClipboardCheck size={15} />
            Apply Base Rates
          </button>
        </div>
      </div>

      {/* KPI Summary Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Base Subtotal"
          value={formatINR(totals.baseSubtotal, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
          hint={rows.length > 0 ? `From ${rows.length} priced BOQ rows` : "No active priced rows loaded"}
          icon={<Calculator size={16} />}
        />
        <KpiCard
          label="Labour & Machinery Uplift"
          value={formatINR(upliftAmount, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
          hint={`Labour +${laborUplift}% · Machinery +${machineryUplift}%`}
          accent="warning"
          icon={<TrendingUp size={16} />}
        />
        <KpiCard
          label="Overall Margin Amount"
          value={formatINR(totals.marginAmount, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
          hint={`${overallMargin}% applied on adjusted subtotal`}
          accent="olive"
          icon={<Percent size={16} />}
        />
        <KpiCard
          label="Projected Grand Total"
          value={formatINR(totals.grandTotal, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
          hint="Includes uplifts & overall margin"
          accent="success"
          icon={<Wallet size={16} />}
        />
      </div>

      {/* Margin Controls */}
      <div className="panel p-5 sm:p-6 space-y-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-[#1e293b]/10 pb-4">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Markup &amp; Uplift Configuration
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Set percentages manually or pick a benchmark profile below.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {PRESETS.map((preset) => {
              const isSelected =
                overallMargin === preset.overall &&
                laborUplift === preset.labor &&
                machineryUplift === preset.machinery;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyMargins(preset.overall, preset.labor, preset.machinery)}
                  className={isSelected ? "posh-tab-selected" : "posh-tab-unselected"}
                >
                  {preset.label} ({preset.overall}%)
                </button>
              );
            })}
            <button
              type="button"
              onClick={() =>
                applyMargins(DEFAULT_MARGIN, DEFAULT_LABOR_UPLIFT, DEFAULT_MACHINERY_UPLIFT)
              }
              className="posh-btn-ghost !min-h-[38px] !px-3.5 text-sm"
            >
              <RotateCcw size={14} />
              Reset
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Overall Margin */}
          <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <label htmlFor="me-overall-margin" className="text-sm font-bold text-[#1e293b]">
                Overall Margin %
              </label>
              <StatusPill variant="accent">{overallMargin}%</StatusPill>
            </div>
            <p className="text-[13px] font-medium leading-relaxed text-[#64748b]">
              Overhead and profit margin applied across the adjusted tender subtotal.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Decrease overall margin"
                onClick={() => applyMargins(overallMargin - 1, laborUplift, machineryUplift)}
                className="posh-btn-charcoal !min-h-[42px] !w-11 !px-0 text-base shrink-0"
              >
                −
              </button>
              <input
                id="me-overall-margin"
                type="number"
                min={0}
                step="0.5"
                value={overallMargin}
                onChange={(e) => applyMargins(Number(e.target.value), laborUplift, machineryUplift)}
                className="posh-input text-right font-bold tabular-mono"
              />
              <button
                type="button"
                aria-label="Increase overall margin"
                onClick={() => applyMargins(overallMargin + 1, laborUplift, machineryUplift)}
                className="posh-btn-olive !min-h-[42px] !w-11 !px-0 text-base shrink-0"
              >
                +
              </button>
            </div>
          </div>

          {/* Labor Uplift */}
          <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <label htmlFor="me-labor-uplift" className="text-sm font-bold text-[#1e293b]">
                Labour Uplift %
              </label>
              <StatusPill variant="warning">{laborUplift}%</StatusPill>
            </div>
            <p className="text-[13px] font-medium leading-relaxed text-[#64748b]">
              Buffer for labour supervision, site escalation, and statutory compliance.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Decrease labour uplift"
                onClick={() => applyMargins(overallMargin, laborUplift - 1, machineryUplift)}
                className="posh-btn-charcoal !min-h-[42px] !w-11 !px-0 text-base shrink-0"
              >
                −
              </button>
              <input
                id="me-labor-uplift"
                type="number"
                min={0}
                step="0.5"
                value={laborUplift}
                onChange={(e) => applyMargins(overallMargin, Number(e.target.value), machineryUplift)}
                className="posh-input text-right font-bold tabular-mono"
              />
              <button
                type="button"
                aria-label="Increase labour uplift"
                onClick={() => applyMargins(overallMargin, laborUplift + 1, machineryUplift)}
                className="posh-btn-olive !min-h-[42px] !w-11 !px-0 text-base shrink-0"
              >
                +
              </button>
            </div>
          </div>

          {/* Machinery Uplift */}
          <div className="rounded-2xl border border-[#1e293b]/10 bg-[#f8fafc] p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <label htmlFor="me-machinery-uplift" className="text-sm font-bold text-[#1e293b]">
                Machinery Uplift %
              </label>
              <StatusPill variant="neutral">{machineryUplift}%</StatusPill>
            </div>
            <p className="text-[13px] font-medium leading-relaxed text-[#64748b]">
              Buffer for equipment mobilization, fuel variance, and operator downtime.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Decrease machinery uplift"
                onClick={() => applyMargins(overallMargin, laborUplift, machineryUplift - 1)}
                className="posh-btn-charcoal !min-h-[42px] !w-11 !px-0 text-base shrink-0"
              >
                −
              </button>
              <input
                id="me-machinery-uplift"
                type="number"
                min={0}
                step="0.5"
                value={machineryUplift}
                onChange={(e) => applyMargins(overallMargin, laborUplift, Number(e.target.value))}
                className="posh-input text-right font-bold tabular-mono"
              />
              <button
                type="button"
                aria-label="Increase machinery uplift"
                onClick={() => applyMargins(overallMargin, laborUplift, machineryUplift + 1)}
                className="posh-btn-olive !min-h-[42px] !w-11 !px-0 text-base shrink-0"
              >
                +
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Category Breakdown Table */}
      <div className="panel p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Cost Breakdown Preview
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Category-wise calculation using your current uplifts and overall margin.
            </p>
          </div>
          {rows.length === 0 ? (
            <StatusPill variant="warning">Waiting for priced BOQ</StatusPill>
          ) : (
            <StatusPill variant="success">{rows.length} rows calculated</StatusPill>
          )}
        </div>

        {rows.length === 0 && (
          <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 py-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-medium text-[#64748b]">
              Your saved margin percentages are active and ready. Open a project in Apply Base Rates to preview live BOQ totals.
            </p>
            <button
              type="button"
              className="posh-btn-olive !min-h-[38px] !px-4 text-sm shrink-0"
              onClick={() => navigate("/builder/apply-pricing")}
            >
              Open Apply Base Rates
            </button>
          </div>
        )}

        <TableWrapper freezeHeader freezeFirstColumn={false} stickyHeaderTop={0} style={{ marginBottom: 0 }}>
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr>
                <th className="px-4 py-3">Cost Category</th>
                <th className="amount-header px-4 py-3">Base Amount</th>
                <th className="num-header px-4 py-3">Uplift Applied</th>
                <th className="amount-header px-4 py-3">Adjusted Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr className="bg-white">
                <td className="px-4 py-3 font-medium text-[#1e293b]">Material</td>
                <td className="amount-cell px-4 py-3 text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.material, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td className="num-cell px-4 py-3 text-[#64748b] whitespace-nowrap">0%</td>
                <td className="amount-cell px-4 py-3 font-semibold text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.material, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-[#f8fafc]">
                <td className="px-4 py-3 font-medium text-[#1e293b]">Labour</td>
                <td className="amount-cell px-4 py-3 text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.laborRaw, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td className="num-cell px-4 py-3 text-[#64748b] whitespace-nowrap">+{laborUplift}%</td>
                <td className="amount-cell px-4 py-3 font-semibold text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.labor, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-white">
                <td className="px-4 py-3 font-medium text-[#1e293b]">Machinery</td>
                <td className="amount-cell px-4 py-3 text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.machineryRaw, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td className="num-cell px-4 py-3 text-[#64748b] whitespace-nowrap">+{machineryUplift}%</td>
                <td className="amount-cell px-4 py-3 font-semibold text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.machinery, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-[#f8fafc]">
                <td className="px-4 py-3 font-medium text-[#1e293b]">Other</td>
                <td className="amount-cell px-4 py-3 text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.other, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td className="num-cell px-4 py-3 text-[#64748b] whitespace-nowrap">0%</td>
                <td className="amount-cell px-4 py-3 font-semibold text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.other, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-[#f1f5f9] font-semibold">
                <td className="px-4 py-3 text-[#1e293b]">Subtotal (with uplifts)</td>
                <td className="amount-cell px-4 py-3 text-[#64748b] whitespace-nowrap">
                  {formatINR(totals.baseSubtotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td className="num-cell px-4 py-3 text-[#64748b] whitespace-nowrap">—</td>
                <td className="amount-cell px-4 py-3 font-bold text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.upliftSubtotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-white">
                <td className="px-4 py-3 font-medium text-[#1e293b]">Overall Project Margin</td>
                <td className="amount-cell px-4 py-3 text-[#64748b] whitespace-nowrap">—</td>
                <td className="num-cell px-4 py-3 text-[#64748b] whitespace-nowrap">+{overallMargin}%</td>
                <td className="amount-cell px-4 py-3 font-semibold text-[#1e293b] whitespace-nowrap">
                  {formatINR(totals.marginAmount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-[#1e293b] text-white">
                <td className="px-4 py-3.5 text-sm font-bold text-white" colSpan={3}>
                  Grand Total (with margin)
                </td>
                <td className="amount-cell px-4 py-3.5 text-base font-extrabold text-white whitespace-nowrap">
                  {formatINR(totals.grandTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
            </tbody>
          </table>
        </TableWrapper>
      </div>
    </div>
  );
}
