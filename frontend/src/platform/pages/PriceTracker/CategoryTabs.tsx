import type { MaterialCategory } from "./types";

interface Props {
  categories: MaterialCategory[];
  activeCategoryId: string | null;
  onSelect: (categoryId: string) => void;
}

export default function CategoryTabs({ categories, activeCategoryId, onSelect }: Props) {
  if (!categories.length) return null;

  return (
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Price Categories">
      {categories.map((category) => {
        const active = category.id === activeCategoryId;
        return (
          <button
            key={category.id}
            className={active ? "posh-tab-selected gap-1.5" : "posh-tab-unselected gap-1.5"}
            onClick={() => onSelect(category.id)}
            type="button"
            role="tab"
            aria-selected={active}
          >
            {category.icon ? <span>{category.icon}</span> : null}
            <span>{category.name}</span>
          </button>
        );
      })}
    </div>
  );
}
