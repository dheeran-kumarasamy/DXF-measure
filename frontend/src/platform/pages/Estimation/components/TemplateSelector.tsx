import { useState, useEffect } from "react";
import { Search, X } from "lucide-react";
import * as api from "../estimation.api";
import type { RateTemplate } from "../types";

interface Props {
  onSelect: (template: RateTemplate) => void;
  onClose: () => void;
}

const CATEGORIES = [
  "All", "Earthwork", "Concrete Work", "Masonry", "Plastering",
  "Flooring", "Painting", "Steel Work", "Formwork",
  "Waterproofing", "Plumbing", "Roofing", "Demolition",
];

export default function TemplateSelector({ onSelect, onClose }: Props) {
  const [templates, setTemplates] = useState<RateTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");

  useEffect(() => {
    (async () => {
      try {
        setLoading(true);
        const data = await api.fetchTemplates(category !== "All" ? { category } : undefined);
        setTemplates(data);
      } catch (err) {
        console.error("Failed to load templates:", err);
      } finally {
        setLoading(false);
      }
    })();
  }, [category]);

  const filtered = templates.filter((t) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return t.name.toLowerCase().includes(q) || t.code.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-[#1e293b]/10 pb-2.5">
        <h3 className="text-base font-extrabold text-[#1e293b]">Select Rate Template</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close selector"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
        >
          <X size={15} />
        </button>
      </div>

      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" />
        <input
          className="posh-input !min-h-[38px] !pl-8 text-sm"
          placeholder="Search templates..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoFocus
        />
      </div>

      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors ${
              category === cat
                ? "border-[#1e293b] bg-[#1e293b] text-white"
                : "border-[#1e293b]/15 bg-white text-[#475569] hover:border-[#A8AE8A] hover:text-[#1e293b]"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="py-4 text-sm font-medium text-[#64748b]">Loading...</p>
      ) : filtered.length === 0 ? (
        <p className="py-4 text-sm font-medium text-[#64748b]">No templates found</p>
      ) : (
        <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
          {filtered.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelect(t)}
              className="block w-full rounded-xl border border-[#1e293b]/10 bg-white px-3.5 py-2.5 text-left transition-colors hover:border-[#A8AE8A] hover:bg-[#f8fafc]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold tabular-mono text-[#788054]">{t.code}</span>
                <span className="rounded-md bg-[#f1f5f9] px-2 py-0.5 text-[11px] font-semibold text-[#475569]">
                  {t.unit}
                </span>
              </div>
              <p className="mt-1 text-xs font-semibold leading-snug text-[#1e293b] break-words">
                {t.name}
              </p>
              <div className="mt-1 text-[11px] font-medium text-[#64748b]">
                {t.category}
                {t.sub_category ? ` / ${t.sub_category}` : ""} — OH {t.overhead_percent}% / P {t.profit_percent}% / GST {t.gst_percent}%
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
