import { Star } from "lucide-react";

interface Props {
  isBookmarked: boolean;
  onToggle: () => void;
}

export default function BookmarkButton({ isBookmarked, onToggle }: Props) {
  return (
    <button
      type="button"
      className={
        isBookmarked
          ? "posh-btn-charcoal !min-h-[38px] !px-3.5 text-sm"
          : "posh-btn-ghost !min-h-[38px] !px-3.5 text-sm"
      }
      onClick={onToggle}
    >
      <Star
        size={14}
        className={isBookmarked ? "fill-[#f97316] text-[#f97316]" : ""}
      />
      {isBookmarked ? "Bookmarked" : "Bookmark"}
    </button>
  );
}
