import { Bell, Trash2 } from "lucide-react";
import type { PriceAlert } from "./types";
import { formatINR } from "../../services/currency";
import { formatDateTime } from "../../services/dateTime";
import { StatusPill } from "../../components/ui/StatusPill";

interface Props {
  alerts: PriceAlert[];
  onDelete: (id: string) => Promise<void>;
}

export default function PriceAlertsList({ alerts, onDelete }: Props) {
  return (
    <section className="panel p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e293b]/10 pb-3.5">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
            <Bell size={16} />
          </span>
          <div>
            <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
              Price Alerts
            </h2>
            <p className="text-xs font-medium text-[#64748b]">
              Get notified when material rates cross your threshold.
            </p>
          </div>
        </div>
        <StatusPill variant="neutral">{alerts.length} Active</StatusPill>
      </div>

      {alerts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] px-4 py-6 text-center text-sm font-medium text-[#64748b]">
          No alerts created yet. Select a district and click{" "}
          <strong className="text-[#1e293b]">Create Alert</strong> above to add one.
        </div>
      ) : (
        <div className="space-y-2.5">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="text-sm font-bold text-[#1e293b]">
                  {alert.materialName}{" "}
                  <span className="font-medium text-[#64748b]">· {alert.districtName}</span>
                </div>
                <div className="text-sm font-semibold text-[#1e293b] tabular-mono">
                  Notify when {alert.condition}{" "}
                  {formatINR(alert.threshold, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
                <div className="text-xs font-medium text-[#64748b]">
                  {alert.lastTriggeredAt
                    ? `Last triggered: ${formatDateTime(alert.lastTriggeredAt)}`
                    : "Not triggered yet"}
                </div>
              </div>
              <button
                type="button"
                className="posh-btn-ghost !min-h-[36px] !px-3 text-xs shrink-0"
                onClick={() => onDelete(alert.id)}
              >
                <Trash2 size={13} />
                Delete
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
