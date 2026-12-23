import { useState } from "react";
import { CheckCircle2, Columns3 } from "lucide-react";

const REQUIRED_FIELDS = ["Item", "Quantity", "Unit", "Rate"] as const;

type Field = (typeof REQUIRED_FIELDS)[number];

export default function BOQMapping() {
  const [detectedColumns] = useState<string[]>([
    "Description",
    "Qty",
    "UOM",
    "Unit Price",
  ]);

  const [mapping, setMapping] = useState<Record<Field, string | "">>({
    Item: "",
    Quantity: "",
    Unit: "",
    Rate: "",
  });

  const [error, setError] = useState<string>("");

  function handleChange(field: Field, value: string) {
    setMapping((prev) => ({ ...prev, [field]: value }));
  }

  function handleApprove() {
    const incomplete = REQUIRED_FIELDS.some((f) => !mapping[f]);

    if (incomplete) {
      setError("Please map all required fields before approving.");
      return;
    }

    setError("");
    console.log("Approved mapping:", mapping);
    window.location.href = "/architect/pricing";
  }

  return (
    <div className="architect-theme space-y-4">
      <div className="panel p-5 sm:p-6">
        <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
          PlanOHub.in · Architect Workspace
        </div>
        <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
          BOQ Column Mapping
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
          Match your spreadsheet columns to the required BOQ fields before continuing to pricing.
        </p>
      </div>

      <section className="panel p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3.5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
            <Columns3 size={18} />
          </span>
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Required Field Mapping
            </h2>
            <p className="mt-0.5 text-sm font-medium text-[#64748b]">
              Select the detected source column corresponding to each standard BOQ field.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {REQUIRED_FIELDS.map((field) => (
            <div key={field} className="space-y-1.5">
              <label
                htmlFor={`map-${field}`}
                className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
              >
                {field} <span className="text-red-600">*</span>
              </label>
              <select
                id={`map-${field}`}
                value={mapping[field]}
                onChange={(e) => handleChange(field, e.target.value)}
                className="posh-input"
              >
                <option value="">Select column</option>
                {detectedColumns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>

        {error ? (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
            {error}
          </div>
        ) : null}

        <div className="flex justify-end border-t border-[#1e293b]/10 pt-4">
          <button
            type="button"
            className="posh-btn-olive !min-h-[42px] !px-6 text-sm"
            onClick={handleApprove}
          >
            <CheckCircle2 size={16} />
            Approve Mapping
          </button>
        </div>
      </section>
    </div>
  );
}
