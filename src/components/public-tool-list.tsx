"use client";

import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { CATEGORY_LABELS } from "@convex/lib/constants";
import { EmptyState } from "./ui";

/** Read-only list for visitors: tool name and category, nothing about owners. */
export function PublicToolList() {
  const tools = useQuery(api.tools.listPublic);

  if (tools === undefined) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-16 animate-pulse rounded-xl bg-stone-200/60" />
        ))}
      </div>
    );
  }
  if (tools.length === 0) {
    return (
      <EmptyState title="Nothing available right now">
        Be the first to lend something to your neighbors.
      </EmptyState>
    );
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool, index) => (
        <li
          key={`${tool.name}-${index}`}
          className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm"
        >
          <span className="truncate font-medium">{tool.name}</span>
          <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-700">
            {CATEGORY_LABELS[tool.category]}
          </span>
        </li>
      ))}
    </ul>
  );
}
