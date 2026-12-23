import { useCallback, useEffect, useState } from "react";
import { Award, Star } from "lucide-react";
import { apiUrl } from "../../services/api";
import { formatINR } from "../../services/currency";
import { StatusPill } from "../../components/ui/StatusPill";
import {
  BuilderRatingModal,
  type BuilderRatingRecord,
} from "../../components/BuilderRatingModal";

interface ComparisonRow {
  builder_org_id: string;
  builder_name?: string | null;
  boq_version_number?: number | null;
  revision_id: string;
  revision_number: number;
  margin_percent: number;
  grand_total: number;
  rank: number;
  awarded_revision_id?: string | null;
}

export default function ComparisonScreen({
  projectId,
  embedded = false,
}: {
  projectId: string;
  embedded?: boolean;
}) {
  const [data, setData] = useState<ComparisonRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [awarding, setAwarding] = useState<string | null>(null);
  const [existingRating, setExistingRating] = useState<BuilderRatingRecord | null>(null);
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  const token = localStorage.getItem("token") || "";

  const fetchComparison = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(apiUrl(`/projects/${projectId}/comparison`), {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || "Failed to load bid comparison");
      }
      setData(Array.isArray(json) ? json : []);
    } catch (err: any) {
      setError(err?.message || "Failed to load bid comparison");
      setData([]);
    } finally {
      setLoading(false);
    }
  }, [projectId, token]);

  const fetchProjectRating = useCallback(async () => {
    try {
      const res = await fetch(
        apiUrl(`/api/builder/projects/${encodeURIComponent(projectId)}/rating`),
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!res.ok) return;
      const json = await res.json();
      setExistingRating(json?.rating || null);
    } catch {
      // Non-fatal
    }
  }, [projectId, token]);

  useEffect(() => {
    void fetchComparison();
    void fetchProjectRating();
  }, [fetchComparison, fetchProjectRating]);

  async function handleAward(revisionId: string) {
    const awardedRevisionId = data.find((row) => row.awarded_revision_id)?.awarded_revision_id || null;
    const isChangingAward = Boolean(awardedRevisionId && awardedRevisionId !== revisionId);
    const confirmationMessage = isChangingAward
      ? "This project is already awarded to another builder. Are you sure you want to change the award to this builder?"
      : "Are you sure you want to award this builder?";

    if (!confirm(confirmationMessage)) return;

    try {
      setAwarding(revisionId);

      const res = await fetch(apiUrl(`/projects/${projectId}/award`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ estimateRevisionId: revisionId }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Award failed");

      await fetchComparison();
      await fetchProjectRating();
    } catch (err: any) {
      alert(err.message || "Award failed");
    } finally {
      setAwarding(null);
    }
  }

  const awardedRevisionId = data.find((row) => row.awarded_revision_id)?.awarded_revision_id || null;
  const awardedRow = awardedRevisionId
    ? data.find((row) => row.revision_id === awardedRevisionId) || null
    : null;

  const content = (
    <div className="panel p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {!embedded ? (
            <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b] mb-1">
              PlanOHub.in · Architect Workspace
            </div>
          ) : null}
          <h2 className="text-lg sm:text-xl font-bold tracking-[-0.01em] text-[#1e293b]">
            Builder Bid Ranking
          </h2>
          <p className="mt-0.5 text-sm font-medium text-[#64748b]">
            Submitted estimates ranked lowest to highest by grand total.
          </p>
        </div>
        <StatusPill variant={data.length > 0 ? "accent" : "neutral"}>
          {data.length} Bid{data.length === 1 ? "" : "s"}
        </StatusPill>
      </div>

      {awardedRow ? (
        <div className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-emerald-900">
            <Award size={16} className="shrink-0 text-emerald-700" />
            <span>
              Currently awarded builder:{" "}
              <strong>{awardedRow.builder_name || awardedRow.builder_org_id}</strong>
            </span>
            {existingRating?.rating != null ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-bold text-[#1e293b] tabular-mono">
                <Star size={12} className="fill-[#f97316] text-[#f97316]" />
                {existingRating.rating}/5
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="posh-btn-olive !min-h-[36px] !px-4 text-xs shrink-0"
            onClick={() => setRatingModalOpen(true)}
          >
            <Star size={13} />
            {existingRating ? "Edit Builder Rating" : "Rate Awarded Builder"}
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="py-8 text-center text-sm font-medium text-[#64748b]">
          Loading bid comparison...
        </div>
      ) : error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {error}
        </div>
      ) : data.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] px-4 py-8 text-center text-sm font-medium text-[#64748b]">
          No submitted estimates for this project yet. Once builders submit BOQ pricing, bids will appear here ranked by total cost.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#1e293b]/10 bg-white">
          <table className="w-full min-w-[680px] border-collapse text-left">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-[#1e293b]/10">
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Rank</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Builder</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">BOQ</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Revision</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Margin %</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569] text-right">Grand Total</th>
                <th className="px-4 py-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e293b]/10">
              {data.map((row, idx) => {
                const isLowest = row.rank === 1;
                const isAwarded = row.revision_id === awardedRevisionId;

                return (
                  <tr
                    key={row.revision_id}
                    className={
                      isAwarded
                        ? "bg-emerald-50/60"
                        : isLowest
                          ? "bg-[#f8fafc]"
                          : idx % 2 === 0
                            ? "bg-white"
                            : "bg-[#f8fafc]/40"
                    }
                  >
                    <td className="px-4 py-3 text-sm font-extrabold tabular-mono text-[#1e293b]">
                      #{row.rank}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#1e293b] break-words">
                          {row.builder_name || row.builder_org_id}
                        </span>
                        {isLowest ? <StatusPill variant="success">Lowest Bid</StatusPill> : null}
                        {isAwarded ? <StatusPill variant="accent">Awarded</StatusPill> : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium tabular-mono text-[#475569]">
                      {row.boq_version_number ? `v${row.boq_version_number}` : "Latest"}
                    </td>
                    <td className="px-4 py-3 text-sm font-medium tabular-mono text-[#475569]">
                      Rev {row.revision_number}
                    </td>
                    <td className="px-4 py-3 text-sm font-medium tabular-mono text-[#475569] text-right">
                      {row.margin_percent}%
                    </td>
                    <td className="px-4 py-3 text-sm font-extrabold tabular-mono text-[#1e293b] text-right">
                      {formatINR(row.grand_total, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={awarding !== null || isAwarded}
                        onClick={() => handleAward(row.revision_id)}
                        className={
                          isLowest && !isAwarded
                            ? "posh-btn-olive !min-h-[34px] !px-3.5 text-xs whitespace-nowrap disabled:opacity-50"
                            : "posh-btn-ghost !min-h-[34px] !px-3.5 text-xs whitespace-nowrap disabled:opacity-50"
                        }
                      >
                        {isAwarded
                          ? "Awarded"
                          : awarding === row.revision_id
                            ? "Awarding..."
                            : awardedRevisionId
                              ? "Switch Award"
                              : "Award"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {awardedRow ? (
        <BuilderRatingModal
          open={ratingModalOpen}
          projectId={projectId}
          projectLabel="Awarded Project"
          builderName={awardedRow.builder_name || awardedRow.builder_org_id}
          existingRating={existingRating}
          onClose={() => setRatingModalOpen(false)}
          onSaved={() => {
            void fetchProjectRating();
          }}
        />
      ) : null}
    </div>
  );

  if (embedded) return content;
  return <div className="architect-theme space-y-4">{content}</div>;
}
