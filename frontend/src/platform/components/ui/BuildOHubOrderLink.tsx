import React from "react";
import { ExternalLink, ShoppingCart } from "lucide-react";

interface BuildOHubOrderLinkProps {
  compactOnMobile?: boolean;
  fullLabel?: boolean;
  className?: string;
}

export const BUILDOHUB_URL = "https://buildohub.in";

export function BuildOHubOrderLink({
  compactOnMobile = true,
  fullLabel = false,
  className = "",
}: BuildOHubOrderLinkProps) {
  return (
    <a
      href={BUILDOHUB_URL}
      target="_blank"
      rel="noopener noreferrer"
      title="Order building products via BuildOHub.in"
      aria-label="Order products via BuildOHub.in"
      className={`posh-btn-charcoal !min-h-[38px] !px-3.5 !py-1.5 text-xs ${className}`}
      style={{ textDecoration: "none" }}
    >
      <ShoppingCart size={14} className="shrink-0 text-[#f97316]" />
      {fullLabel ? (
        <span>Order Products on BuildOHub.in</span>
      ) : compactOnMobile ? (
        <>
          <span className="sm:hidden">Buy</span>
          <span className="hidden sm:inline">Order on BuildOHub.in</span>
        </>
      ) : (
        <span>Order on BuildOHub.in</span>
      )}
      <ExternalLink size={12} className="shrink-0 opacity-75" />
    </a>
  );
}
