import { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { Material, District } from "./types";

interface Props {
  open: boolean;
  materials: Material[];
  district: District | null;
  onClose: () => void;
  onSave: (payload: {
    materialId: string;
    districtId: string;
    condition: "above" | "below";
    threshold: number;
  }) => Promise<void>;
}

export default function AlertDialog({ open, materials, district, onClose, onSave }: Props) {
  const [materialId, setMaterialId] = useState<string>("");
  const [condition, setCondition] = useState<"above" | "below">("above");
  const [threshold, setThreshold] = useState<string>("");

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !district) return null;

  const submit = async () => {
    if (!materialId || !threshold) return;

    await onSave({
      materialId,
      districtId: district.id,
      condition,
      threshold: Number(threshold),
    });

    setMaterialId("");
    setThreshold("");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="panel w-full max-w-md p-5 sm:p-6 shadow-elevated space-y-4"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#1e293b]/10 pb-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
              {district.name}
            </div>
            <h3 className="mt-0.5 text-lg font-bold text-[#1e293b]">Create Price Alert</h3>
          </div>
          <button
            type="button"
            aria-label="Close alert dialog"
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="pt-alert-material" className="block text-[13px] font-semibold text-[#1e293b]">
              Material
            </label>
            <select
              id="pt-alert-material"
              className="posh-input"
              value={materialId}
              onChange={(e) => setMaterialId(e.target.value)}
            >
              <option value="">Select material</option>
              {materials.map((material) => (
                <option key={material.id} value={material.id}>
                  {material.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="pt-alert-condition" className="block text-[13px] font-semibold text-[#1e293b]">
              Condition
            </label>
            <select
              id="pt-alert-condition"
              className="posh-input"
              value={condition}
              onChange={(e) => setCondition(e.target.value as "above" | "below")}
            >
              <option value="above">Above</option>
              <option value="below">Below</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="pt-alert-threshold" className="block text-[13px] font-semibold text-[#1e293b]">
              Threshold (₹)
            </label>
            <input
              id="pt-alert-threshold"
              className="posh-input tabular-mono"
              type="number"
              min="0"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              placeholder="e.g. 400"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="posh-btn-olive !min-h-[40px] !px-5 text-sm"
            onClick={submit}
          >
            Save Alert
          </button>
        </div>
      </div>
    </div>
  );
}
