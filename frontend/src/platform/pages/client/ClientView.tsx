import { Link } from "react-router-dom";

export default function ClientView() {
  return (
    <div className="space-y-4">
      <div className="panel p-6">
        <div className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#64748b]">
          PlanOHub.in · Client Portal
        </div>
        <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
          Client Estimate &amp; Project Overview
        </h1>
        <p className="mt-2 max-w-2xl text-sm font-medium text-[#64748b]">
          View architect-approved estimates, BOQ summaries, and benchmark Tamil Nadu material prices.
          This workspace is read-only for clients.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link to="/market-prices" className="posh-btn-olive text-xs" style={{ textDecoration: "none" }}>
            Browse TN Material Prices
          </Link>
        </div>
      </div>
    </div>
  );
}
