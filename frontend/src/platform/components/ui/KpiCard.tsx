import React from "react";

interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  accent?: "default" | "orange" | "olive" | "success" | "warning";
  className?: string;
}

const ACCENT_VALUE_CLASS: Record<NonNullable<KpiCardProps["accent"]>, string> = {
  default: "text-[#1e293b]",
  orange: "text-[#f97316]",
  olive: "text-[#788054]",
  success: "text-[#16a34a]",
  warning: "text-[#d97706]",
};

export function KpiCard({
  label,
  value,
  hint,
  icon,
  accent = "default",
  className = "",
}: KpiCardProps) {
  return (
    <div className={`panel p-5 flex flex-col justify-between gap-2.5 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11px] font-bold uppercase tracking-[0.16em] leading-snug text-[#64748b]">
          {label}
        </span>
        {icon ? (
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
            {icon}
          </span>
        ) : null}
      </div>
      <div
        className={`text-2xl sm:text-3xl font-extrabold tracking-tight tabular-mono break-words ${ACCENT_VALUE_CLASS[accent]}`}
      >
        {value}
      </div>
      {hint ? <div className="text-xs font-medium leading-snug text-[#64748b]">{hint}</div> : null}
    </div>
  );
}
