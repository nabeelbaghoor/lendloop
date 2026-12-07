"use client";

import { CATEGORIES, CATEGORY_LABELS, type Category } from "@convex/lib/constants";

export function CategoryFilter({
  value,
  onChange,
}: {
  value: Category | undefined;
  onChange: (value: Category | undefined) => void;
}) {
  const options: (Category | undefined)[] = [undefined, ...CATEGORIES];
  return (
    <div role="group" aria-label="Filter by category" className="mb-6 flex flex-wrap gap-2">
      {options.map((option) => {
        const active = option === value;
        return (
          <button
            key={option ?? "all"}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option)}
            className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset transition-colors ${
              active
                ? "bg-emerald-700 text-white ring-emerald-700"
                : "bg-white text-stone-700 ring-stone-300 hover:bg-stone-50"
            }`}
          >
            {option ? CATEGORY_LABELS[option] : "All"}
          </button>
        );
      })}
    </div>
  );
}
