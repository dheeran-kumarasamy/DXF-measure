import React, { useState } from "react";
import { Search } from "lucide-react";

interface HeaderSearchFormProps {
  placeholder?: string;
  initialValue?: string;
  value?: string;
  onChange?: (next: string) => void;
  onSubmit?: (query: string) => void;
  className?: string;
}

export function HeaderSearchForm({
  placeholder = "Search projects, BOQs, or TN prices...",
  initialValue = "",
  value,
  onChange,
  onSubmit,
  className = "",
}: HeaderSearchFormProps) {
  const [internalQuery, setInternalQuery] = useState(initialValue);
  const query = value !== undefined ? value : internalQuery;

  function handleChange(next: string) {
    if (onChange) {
      onChange(next);
    } else {
      setInternalQuery(next);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    onSubmit?.(query.trim());
  }

  return (
    <form
      onSubmit={handleFormSubmit}
      className={`flex w-full min-w-0 items-center gap-2 ${className}`}
    >
      <input
        type="search"
        value={query}
        onChange={(e) => handleChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="posh-search-input"
      />
      <button type="submit" className="posh-search-btn" aria-label="Search">
        <Search size={16} />
        <span className="hidden sm:inline">Search</span>
      </button>
    </form>
  );
}
