import type { CompareResponse } from "./types";
import { formatINR } from "../../services/currency";

interface Props {
  data: CompareResponse | null;
}

export default function CompareTable({ data }: Props) {
  if (!data) return null;

  const districtKeys = Object.keys(data.districts);
  if (districtKeys.length < 2) return null;

  return (
    <div className="panel p-5 sm:p-6 space-y-4">
      <div>
        <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
          Side-by-Side Comparison
        </div>
        <h2 className="mt-1 text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
          District Rate Comparison
        </h2>
        <p className="mt-0.5 text-sm font-medium text-[#64748b]">
          Lowest district rate is highlighted in green; highest in red.
        </p>
      </div>

      <div className="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>Material</th>
              <th>Unit</th>
              {districtKeys.map((district) => (
                <th key={district} className="amount-header">
                  {district}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.materials.map((material) => {
              const values = districtKeys
                .map((district) => data.districts[district][material.materialId])
                .filter((value): value is number => value != null);

              const min = values.length ? Math.min(...values) : null;
              const max = values.length ? Math.max(...values) : null;

              return (
                <tr key={material.materialId}>
                  <td className="font-medium text-[#1e293b]">{material.materialName}</td>
                  <td className="text-[#64748b]">{material.unit}</td>
                  {districtKeys.map((district) => {
                    const value = data.districts[district][material.materialId];
                    const isMin = value != null && min != null && max != null && min !== max && value === min;
                    const isMax = value != null && min != null && max != null && min !== max && value === max;

                    return (
                      <td
                        key={`${material.materialId}-${district}`}
                        className={`amount-cell font-semibold ${
                          isMin
                            ? "bg-emerald-50 text-emerald-800"
                            : isMax
                            ? "bg-red-50 text-red-800"
                            : "text-[#1e293b]"
                        }`}
                      >
                        {value != null
                          ? formatINR(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                          : "—"}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
