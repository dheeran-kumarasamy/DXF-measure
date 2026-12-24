import React from "react";

interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ReactNode;
  accent?: "default" | "orange" | "olive" | "success" | "warning";
  compact?: boolean;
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
  compact = false,
  className = "",
}: KpiCardProps) {
  return (
    <div
      className={`panel flex flex-col justify-between ${
        compact ? "p-3 gap-1" : "p-5 gap-2.5"
      } ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-[0.14em] leading-snug text-[#64748b]">
          {label}
        </span>
        {icon ? (
          <span
            className={`inline-flex shrink-0 items-center justify-center rounded-lg bg-[#f1f5f9] text-[#1e293b] ${
              compact ? "h-6 w-6" : "h-8 w-8 rounded-xl"
            }`}
          >
            {icon}
          </span>
        ) : null}
      </div>
      <div
        className={`font-extrabold tracking-tight tabular-mono break-words ${
          compact ? "text-lg sm:text-xl leading-tight" : "text-2xl sm:text-3xl"
        } ${ACCENT_VALUE_CLASS[accent]}`}
      >
        {value}
      </div>
      {hint ? (
        <div
          className={`font-medium leading-snug text-[#64748b] ${
            compact ? "text-[11px]" : "text-xs"
          }`}
        >
          {hint}
        </div>
      ) : null}
    </div>
  );
}
