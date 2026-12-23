import { X } from "lucide-react";
import type { RateComputationResult } from "../types";

interface Props {
  result: RateComputationResult;
  onClose: () => void;
}

const TYPE_LABELS: Record<string, string> = {
  material: "Material",
  labour: "Labour",
  equipment: "Equipment",
  work_rate: "Work Rate",
  head_load: "Head Load",
  conveyance: "Conveyance",
  sub_template: "Sub-Template",
};

const TYPE_BADGE_CLASSES: Record<string, string> = {
  material: "bg-blue-50 text-blue-700",
  labour: "bg-amber-50 text-amber-800",
  equipment: "bg-violet-50 text-violet-700",
  work_rate: "bg-emerald-50 text-emerald-700",
  head_load: "bg-red-50 text-red-700",
  conveyance: "bg-teal-50 text-teal-700",
  sub_template: "bg-slate-100 text-slate-700",
};

export default function RateAnalysisPanel({ result, onClose }: Props) {
  const fmt = (n: number) =>
    `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2 border-b border-[#1e293b]/10 pb-3">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
            Rate Analysis
          </div>
          <h3 className="mt-0.5 text-base font-extrabold text-[#1e293b] break-words tabular-mono">
            {result.template_code} — per {result.unit}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close rate analysis"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
        >
          <X size={15} />
        </button>
      </div>

      <p className="text-xs font-medium leading-relaxed text-[#475569] break-words">
        {result.template_name}
      </p>

      <div className="overflow-x-auto rounded-xl border border-[#1e293b]/10 bg-white">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
              <th className="px-2.5 py-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#475569]">Resource</th>
              <th className="px-2 py-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#475569] text-center">Coeff</th>
              <th className="px-2.5 py-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#475569] text-right">Rate</th>
              <th className="px-2.5 py-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#475569] text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1e293b]/10">
            {result.breakdown.map((line, i) => (
              <tr key={line.line_item_id} className={i % 2 === 0 ? "bg-white" : "bg-[#f8fafc]/60"}>
                <td className="px-2.5 py-2">
                  <span
                    className={`mr-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] ${
                      TYPE_BADGE_CLASSES[line.resource_type] || "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {TYPE_LABELS[line.resource_type] || line.resource_type}
                  </span>
                  <span className="text-xs font-medium text-[#1e293b] break-words">{line.resource_name}</span>
                  {line.wastage_percent > 0 && (
                    <span className="ml-1 text-[10px] font-semibold text-amber-700">
                      +{line.wastage_percent}% waste
                    </span>
                  )}
                </td>
                <td className="px-2 py-2 text-center text-xs font-medium tabular-mono text-[#334155]">
                  {line.coefficient}
                </td>
                <td className="px-2.5 py-2 text-right text-xs font-medium tabular-mono text-[#334155]">
                  {fmt(line.effective_rate)}
                </td>
                <td className="px-2.5 py-2 text-right text-xs font-semibold tabular-mono text-[#1e293b]">
                  {fmt(line.amount)}
                  {line.conveyance_amount > 0 && (
                    <div className="text-[10px] font-medium text-[#64748b]">
                      +{fmt(line.conveyance_amount)} conv.
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="space-y-1.5 text-xs">
        <SummaryRow label="Material Total" value={fmt(result.material_total)} valueClass="text-blue-700" />
        <SummaryRow label="Labour Total" value={fmt(result.labour_total)} valueClass="text-amber-800" />
        {result.equipment_total > 0 && (
          <SummaryRow label="Equipment Total" value={fmt(result.equipment_total)} valueClass="text-violet-700" />
        )}
        {result.conveyance_total > 0 && (
          <SummaryRow label="Conveyance Total" value={fmt(result.conveyance_total)} valueClass="text-emerald-700" />
        )}
        {result.works_rate_total > 0 && (
          <SummaryRow label="Works Rate Total" value={fmt(result.works_rate_total)} valueClass="text-emerald-700" />
        )}

        {result.location_extras && (
          <div className="border-t border-dashed border-[#1e293b]/15 pt-1.5 space-y-1">
            <div className="text-[11px] font-semibold text-[#64748b]">
              Location Extras ({result.location_extras.zone_name})
            </div>
            <SummaryRow label="Location Extra" value={`+${fmt(result.location_extras.total_extra)}`} />
          </div>
        )}

        {result.lift_charges > 0 && (
          <SummaryRow label="Lift Charges" value={`+${fmt(result.lift_charges)}`} valueClass="text-red-700" />
        )}

        <div className="border-t border-[#1e293b]/15 pt-1.5">
          <SummaryRow label="Direct Cost" value={fmt(result.direct_cost)} bold />
        </div>

        <SummaryRow label={`Overhead (${result.overhead_percent}%)`} value={`+${fmt(result.overhead_amount)}`} />
        <SummaryRow label={`Profit (${result.profit_percent}%)`} value={`+${fmt(result.profit_amount)}`} />

        <div className="border-t border-[#1e293b]/10 pt-1.5">
          <SummaryRow label="Subtotal" value={fmt(result.subtotal_before_gst)} />
        </div>

        <SummaryRow label={`GST (${result.gst_percent}%)`} value={`+${fmt(result.gst_amount)}`} />

        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-[#1e293b] px-3.5 py-2.5 text-sm font-extrabold text-white">
          <span>Final Rate per {result.unit}</span>
          <span className="tabular-mono">{fmt(result.final_rate)}</span>
        </div>
      </div>
    </div>
  );
}

function SummaryRow({
  label,
  value,
  valueClass = "text-[#1e293b]",
  bold = false,
}: {
  label: string;
  value: string;
  valueClass?: string;
  bold?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className={bold ? "font-bold text-[#1e293b]" : "font-medium text-[#475569]"}>{label}</span>
      <span className={`tabular-mono ${bold ? "font-bold" : "font-semibold"} ${valueClass}`}>{value}</span>
    </div>
  );
}
