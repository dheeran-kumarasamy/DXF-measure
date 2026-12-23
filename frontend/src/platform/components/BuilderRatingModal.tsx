import { useEffect, useState } from "react";
import { Star, X } from "lucide-react";
import { apiUrl } from "../services/api";

export interface BuilderRatingRecord {
  id: string;
  awardId?: string | null;
  projectId: string;
  projectName?: string | null;
  projectBlockName?: string | null;
  builderOrgId?: string | null;
  isOwnOrg?: boolean;
  rating: number | null;
  qualityRating: number | null;
  timelinessRating: number | null;
  budgetRating: number | null;
  communicationRating: number | null;
  reviewComment: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface BuilderRatingModalProps {
  open: boolean;
  projectId: string;
  projectLabel: string;
  builderName: string;
  existingRating?: BuilderRatingRecord | null;
  onClose: () => void;
  onSaved: () => void;
}

function StarPicker({
  label,
  value,
  onChange,
  optional = false,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
  optional?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-sm font-semibold text-[#1e293b]">
        {label}
        {optional ? <span className="ml-1 font-normal text-[#64748b]">(optional)</span> : null}
      </span>
      <div className="flex items-center gap-1" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((star) => {
          const active = star <= value;
          return (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={value === star}
              aria-label={`${star} star${star === 1 ? "" : "s"}`}
              onClick={() => onChange(optional && value === star ? 0 : star)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#1e293b]/10 bg-white transition-colors hover:border-[#f97316]"
            >
              <Star
                size={16}
                className={active ? "fill-[#f97316] text-[#f97316]" : "text-slate-300"}
              />
            </button>
          );
        })}
        <span className="ml-1.5 w-8 text-xs font-bold tabular-mono text-[#475569]">
          {value > 0 ? `${value}/5` : "—"}
        </span>
      </div>
    </div>
  );
}

export function BuilderRatingModal({
  open,
  projectId,
  projectLabel,
  builderName,
  existingRating,
  onClose,
  onSaved,
}: BuilderRatingModalProps) {
  const [rating, setRating] = useState(0);
  const [qualityRating, setQualityRating] = useState(0);
  const [timelinessRating, setTimelinessRating] = useState(0);
  const [budgetRating, setBudgetRating] = useState(0);
  const [communicationRating, setCommunicationRating] = useState(0);
  const [reviewComment, setReviewComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setRating(existingRating?.rating || 0);
    setQualityRating(existingRating?.qualityRating || 0);
    setTimelinessRating(existingRating?.timelinessRating || 0);
    setBudgetRating(existingRating?.budgetRating || 0);
    setCommunicationRating(existingRating?.communicationRating || 0);
    setReviewComment(existingRating?.reviewComment || "");
    setError("");
  }, [open, existingRating]);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (rating < 1 || rating > 5) {
      setError("Please select an overall rating from 1 to 5 stars.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(apiUrl(`/api/builder/projects/${encodeURIComponent(projectId)}/rating`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          rating,
          qualityRating: qualityRating || null,
          timelinessRating: timelinessRating || null,
          budgetRating: budgetRating || null,
          communicationRating: communicationRating || null,
          reviewComment: reviewComment.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Failed to save rating (HTTP ${res.status})`);
      }
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || "Failed to save rating");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
      onClick={onClose}
    >
      <form
        className="panel w-full max-w-lg space-y-4 p-5 sm:p-6 shadow-elevated max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#1e293b]/10 pb-3.5">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
              Awarded Project Rating
            </div>
            <h2 className="mt-1 text-xl font-extrabold tracking-[-0.02em] text-[#1e293b] break-words">
              {existingRating ? "Update Builder Rating" : "Rate Builder"}
            </h2>
            <p className="mt-1 text-sm font-medium text-[#64748b] break-words">
              {builderName} · {projectLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rating modal"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-4">
          <StarPicker label="Overall Rating" value={rating} onChange={setRating} />
          <div className="border-t border-[#1e293b]/10 pt-3 space-y-2.5">
            <StarPicker label="Work Quality" value={qualityRating} onChange={setQualityRating} optional />
            <StarPicker label="Timeliness" value={timelinessRating} onChange={setTimelinessRating} optional />
            <StarPicker label="Budget Adherence" value={budgetRating} onChange={setBudgetRating} optional />
            <StarPicker label="Communication" value={communicationRating} onChange={setCommunicationRating} optional />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="builder-rating-comment"
            className="block text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]"
          >
            Review Comment <span className="font-normal normal-case tracking-normal">(optional)</span>
          </label>
          <textarea
            id="builder-rating-comment"
            className="posh-input min-h-[96px] py-2.5 resize-y"
            placeholder="Share feedback on delivery quality, adherence to BOQ specs, timelines, or communication..."
            maxLength={2000}
            value={reviewComment}
            onChange={(e) => setReviewComment(e.target.value)}
          />
        </div>

        {error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-700">
            {error}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="posh-btn-olive !min-h-[40px] !px-5 text-sm"
            disabled={saving}
          >
            {saving ? "Saving..." : existingRating ? "Update Rating" : "Submit Rating"}
          </button>
        </div>
      </form>
    </div>
  );
}
