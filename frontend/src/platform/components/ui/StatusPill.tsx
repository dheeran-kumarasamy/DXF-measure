import React from "react";

export type StatusPillVariant = "neutral" | "success" | "warning" | "danger" | "accent";

const VARIANT_CLASSES: Record<StatusPillVariant, string> = {
  neutral: "bg-slate-100 text-slate-700",
  success: "bg-emerald-50 text-emerald-700",
  warning: "bg-amber-50 text-amber-800",
  danger: "bg-red-50 text-red-700",
  accent: "bg-[#f97316] text-white",
};

export function StatusPill({
  children,
  variant = "neutral",
  className = "",
}: {
  children: React.ReactNode;
  variant?: StatusPillVariant;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.08em] leading-none whitespace-nowrap ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {children}
    </span>
  );
}
