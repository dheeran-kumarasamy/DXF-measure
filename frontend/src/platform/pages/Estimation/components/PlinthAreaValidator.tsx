import { useState, useEffect } from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import * as api from "../estimation.api";
import type { PlinthAreaRate } from "../types";
import type { PlinthValidationResult } from "../estimation.api";

const BUILDING_CLASSES = [
  { code: "I-A", label: "Class I-A — RCC Framed, Multi-storey" },
  { code: "I-B", label: "Class I-B — RCC Framed, Single-storey" },
  { code: "II-A", label: "Class II-A — Load Bearing, Multi-storey" },
  { code: "II-B", label: "Class II-B — Load Bearing, Single-storey" },
  { code: "III-A", label: "Class III-A — Semi-pucca, Tiled roof" },
  { code: "III-B", label: "Class III-B — Semi-pucca, Sheet roof" },
  { code: "IV-A", label: "Class IV-A — Kutcha, Tiled" },
  { code: "IV-B", label: "Class IV-B — Kutcha, Thatched" },
];

interface Props {
  projectId: string;
}

export default function PlinthAreaValidator({ projectId }: Props) {
  const [plinthRates, setPlinthRates] = useState<PlinthAreaRate[]>([]);
  const [form, setForm] = useState({
    plinth_area_sqm: 100,
    building_class: "I-A",
    num_floors: 1,
  });
  const [result, setResult] = useState<PlinthValidationResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.fetchPlinthAreaRates().then(setPlinthRates).catch(console.error);
  }, []);

  async function handleValidate() {
    try {
      setLoading(true);
      const res = await api.validatePlinthArea(projectId, form);
      setResult(res);
    } catch (err: any) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  }

  const fmt = (n: number) =>
    new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(n);

  const statusToneClass: Record<string, string> = {
    pass: "border-emerald-300 bg-emerald-50 text-emerald-900",
    warning: "border-amber-300 bg-amber-50 text-amber-900",
    fail: "border-red-300 bg-red-50 text-red-900",
    no_benchmark: "border-[#1e293b]/15 bg-[#f8fafc] text-[#334155]",
  };

  return (
    <div className="panel p-5 sm:p-6 space-y-4">
      <div>
        <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
          Benchmark Check
        </div>
        <h3 className="mt-1 text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
          Plinth Area Validation
        </h3>
        <p className="mt-0.5 text-sm font-medium text-[#64748b]">
          Compare your project estimate against TN PWD plinth area benchmark rates.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
        <div className="space-y-1.5 sm:col-span-5">
          <label htmlFor="pav-class" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
            Building Class
          </label>
          <select
            id="pav-class"
            className="posh-input text-sm"
            value={form.building_class}
            onChange={(e) => setForm({ ...form, building_class: e.target.value })}
          >
            {BUILDING_CLASSES.map((c) => (
              <option key={c.code} value={c.code}>{c.label}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5 sm:col-span-3">
          <label htmlFor="pav-area" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
            Plinth Area (m²)
          </label>
          <input
            id="pav-area"
            type="number"
            className="posh-input tabular-mono text-sm"
            value={form.plinth_area_sqm}
            onChange={(e) => setForm({ ...form, plinth_area_sqm: Number(e.target.value) })}
            min={1}
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <label htmlFor="pav-floors" className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">
            Floors
          </label>
          <input
            id="pav-floors"
            type="number"
            className="posh-input tabular-mono text-sm"
            value={form.num_floors}
            onChange={(e) => setForm({ ...form, num_floors: Number(e.target.value) })}
            min={1}
            max={20}
          />
        </div>
        <div className="sm:col-span-2">
          <button
            type="button"
            className="posh-btn-olive w-full !min-h-[42px] !px-4 text-sm disabled:opacity-50"
            onClick={handleValidate}
            disabled={loading}
          >
            {loading ? "Validating..." : "Validate"}
          </button>
        </div>
      </div>

      {result && (
        <div className={`rounded-2xl border p-4 space-y-3 ${statusToneClass[result.status] || statusToneClass.no_benchmark}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-sm font-extrabold uppercase tracking-[0.08em]">
              {result.status === "pass" ? (
                <CheckCircle2 size={16} />
              ) : result.status === "warning" ? (
                <AlertTriangle size={16} />
              ) : result.status === "fail" ? (
                <XCircle size={16} />
              ) : (
                <Info size={16} />
              )}
              {result.status === "pass"
                ? "Pass"
                : result.status === "warning"
                  ? "Warning"
                  : result.status === "fail"
                    ? "Fail"
                    : "No Benchmark"}
            </div>
            <div className="text-sm font-semibold">{result.message}</div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="rounded-xl bg-white/75 px-3 py-2.5">
              <div className="text-[11px] font-bold uppercase tracking-[0.12em] opacity-70">Project Total</div>
              <div className="mt-0.5 text-sm font-bold tabular-mono">{fmt(result.project_total)}</div>
            </div>
            {result.benchmark_total != null && (
              <div className="rounded-xl bg-white/75 px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] opacity-70">Benchmark Total</div>
                <div className="mt-0.5 text-sm font-bold tabular-mono">{fmt(result.benchmark_total)}</div>
              </div>
            )}
            {result.deviation_percent != null && (
              <div className="rounded-xl bg-white/75 px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] opacity-70">Deviation</div>
                <div className="mt-0.5 text-sm font-bold tabular-mono">
                  {result.deviation_percent > 0 ? "+" : ""}
                  {result.deviation_percent}%
                </div>
              </div>
            )}
            {result.cost_per_sqft != null && (
              <div className="rounded-xl bg-white/75 px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] opacity-70">Cost per sq.ft</div>
                <div className="mt-0.5 text-sm font-bold tabular-mono">{fmt(Number(result.cost_per_sqft))}</div>
              </div>
            )}
            {result.benchmark_rate_per_sqm != null && (
              <div className="rounded-xl bg-white/75 px-3 py-2.5">
                <div className="text-[11px] font-bold uppercase tracking-[0.12em] opacity-70">Benchmark Rate / m²</div>
                <div className="mt-0.5 text-sm font-bold tabular-mono">{fmt(Number(result.benchmark_rate_per_sqm))}</div>
              </div>
            )}
            <div className="rounded-xl bg-white/75 px-3 py-2.5">
              <div className="text-[11px] font-bold uppercase tracking-[0.12em] opacity-70">Total Built-up Area</div>
              <div className="mt-0.5 text-sm font-bold tabular-mono">
                {result.total_area} m² ({(result.total_area * 10.764).toFixed(0)} sq.ft)
              </div>
            </div>
          </div>

          {result.flags.length > 0 && (
            <div className="rounded-xl bg-black/5 px-3.5 py-2.5 space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-[0.12em]">Flags</div>
              {result.flags.map((f, i) => (
                <div key={i} className="text-xs font-medium">• {f}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {plinthRates.length > 0 && (
        <details className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-3">
          <summary className="cursor-pointer text-sm font-bold text-[#1e293b] hover:text-[#788054]">
            Reference: PWD Plinth Area Rates
          </summary>
          <div className="mt-3 overflow-x-auto rounded-xl border border-[#1e293b]/10 bg-white">
            <table className="w-full min-w-[540px] border-collapse text-left">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                  <th className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Class</th>
                  <th className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Description</th>
                  <th className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Floor</th>
                  <th className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Rate / m²</th>
                  <th className="px-3 py-2.5 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Rate / sq.ft</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1e293b]/10">
                {plinthRates.map((r, i) => (
                  <tr key={r.id} className={i % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                    <td className="px-3 py-2 text-xs font-bold tabular-mono text-[#1e293b]">{r.class_code}</td>
                    <td className="px-3 py-2 text-xs font-medium text-[#334155] break-words">{r.description}</td>
                    <td className="px-3 py-2 text-xs font-medium text-[#475569]">{r.floor}</td>
                    <td className="px-3 py-2 text-xs font-semibold tabular-mono text-[#1e293b] text-right">{fmt(Number(r.rate))}</td>
                    <td className="px-3 py-2 text-xs font-semibold tabular-mono text-[#1e293b] text-right">
                      {fmt(Math.round(Number(r.rate) / 10.764))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
