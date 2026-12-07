"use client";

import { useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Category } from "@convex/lib/constants";
import { CategoryFilter } from "@/components/category-filter";
import { ToolCard } from "@/components/tool-card";
import { EmptyState, LoadingRows, PageHeader } from "@/components/ui";

export default function BrowsePage() {
  const [category, setCategory] = useState<Category | undefined>();
  const tools = useQuery(api.tools.list, category ? { category } : {});
  const me = useQuery(api.users.me);

  return (
    <>
      <PageHeader title="Browse tools" description="Everything your neighbors are willing to lend." />
      <CategoryFilter value={category} onChange={setCategory} />
      {tools === undefined ? (
        <LoadingRows />
      ) : tools.length === 0 ? (
        <EmptyState title="No tools here yet">
          {category ? "Try another category." : "List the first one from My listings."}
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {tools.map((tool) => (
            <ToolCard key={tool.id} tool={tool} isAdmin={me?.isAdmin ?? false} />
          ))}
        </div>
      )}
    </>
  );
}
