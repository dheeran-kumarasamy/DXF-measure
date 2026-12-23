import { useEffect, useState } from "react";
import { Calculator } from "lucide-react";
import ExportButtons from "../../components/ExportButtons";
import { formatINR } from "../../services/currency";

interface BOQRow {
  [key: string]: any;
}

interface Totals {
  material: number;
  labor: number;
  machinery: number;
  other: number;
  grandTotal: number;
}

export default function PricingEngine() {
  const [rows, setRows] = useState<BOQRow[]>([]);
  const [totals, setTotals] = useState<Totals>({
    material: 0,
    labor: 0,
    machinery: 0,
    other: 0,
    grandTotal: 0,
  });

  const [margin, setMargin] = useState<number>(10);

  useEffect(() => {
    const storedRows = sessionStorage.getItem("boqRows");

    if (storedRows) {
      const parsed: BOQRow[] = JSON.parse(storedRows);
      setRows(parsed);
      calculateTotals(parsed, margin);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function calculateTotals(data: BOQRow[], marginPercent: number) {
    let material = 0;
    let labor = 0;
    let machinery = 0;
    let other = 0;

    data.forEach((row) => {
      const qty = Number(row.Quantity || row.Qty || 0);
      const rate = Number(row.Rate || row["Unit Price"] || 0);
      const category = String(row.Category || "Material").toLowerCase();

      const value = qty * rate;

      if (category.includes("labor")) labor += value;
      else if (category.includes("mach")) machinery += value;
      else if (category.includes("other")) other += value;
      else material += value;
    });

    const subtotal = material + labor + machinery + other;
    const grandTotal = subtotal * (1 + marginPercent / 100);

    setTotals({ material, labor, machinery, other, grandTotal });
  }

  function handleMarginChange(e: React.ChangeEvent<HTMLInputElement>) {
    const value = Number(e.target.value);
    setMargin(value);
    calculateTotals(rows, value);
  }

  return (
    <div className="architect-theme space-y-4">
      <div className="panel p-5 sm:p-6">
        <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
          PlanOHub.in · Architect Workspace
        </div>
        <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
          Pricing Summary
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
          Adjust the overall margin to preview categorized BOQ cost totals and export your summary.
        </p>
      </div>

      <section className="panel p-5 sm:p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#1e293b]/10 pb-4">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
              <Calculator size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                Margin &amp; Cost Breakdown
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Based on <strong className="tabular-mono text-[#1e293b]">{rows.length}</strong> BOQ row{rows.length === 1 ? "" : "s"} in the current session.
              </p>
            </div>
          </div>

          <div className="w-full sm:w-44 space-y-1.5">
            <label
              htmlFor="pe-overall-margin"
              className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
            >
              Overall Margin (%)
            </label>
            <input
              id="pe-overall-margin"
              type="number"
              value={margin}
              onChange={handleMarginChange}
              className="posh-input tabular-mono"
            />
          </div>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Cost Category</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e293b]/10">
              <tr className="bg-white">
                <td className="px-4 py-3 text-sm font-medium text-[#334155]">Material</td>
                <td className="px-4 py-3 text-sm font-semibold tabular-mono text-[#1e293b] text-right">
                  {formatINR(totals.material, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-[#f8fafc]/60">
                <td className="px-4 py-3 text-sm font-medium text-[#334155]">Labor</td>
                <td className="px-4 py-3 text-sm font-semibold tabular-mono text-[#1e293b] text-right">
                  {formatINR(totals.labor, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-white">
                <td className="px-4 py-3 text-sm font-medium text-[#334155]">Machinery</td>
                <td className="px-4 py-3 text-sm font-semibold tabular-mono text-[#1e293b] text-right">
                  {formatINR(totals.machinery, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-[#f8fafc]/60">
                <td className="px-4 py-3 text-sm font-medium text-[#334155]">Other</td>
                <td className="px-4 py-3 text-sm font-semibold tabular-mono text-[#1e293b] text-right">
                  {formatINR(totals.other, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-[#1e293b] text-white">
                <td className="px-4 py-3.5 text-sm font-extrabold uppercase tracking-[0.08em]">Grand Total</td>
                <td className="px-4 py-3.5 text-base font-extrabold tabular-mono text-right">
                  {formatINR(totals.grandTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="pt-1">
          <ExportButtons totals={totals} />
        </div>
      </section>
    </div>
  );
}
