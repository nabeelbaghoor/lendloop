"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@convex/lib/constants";
import { formatDay, formatRange } from "@/lib/format";
import { useSubmit } from "@/lib/use-submit";
import { RequestForm } from "./request-form";
import { Badge, Button, Card, ErrorText, TrustedBadge } from "./ui";

export type ToolCardData = FunctionReturnType<typeof api.tools.list>[number];

export function AvailabilityBadge({ tool }: { tool: ToolCardData }) {
  return tool.availability.status === "available" ? (
    <Badge tone="green">Available</Badge>
  ) : (
    <Badge tone="amber">On loan until {formatDay(tool.availability.until)}</Badge>
  );
}

export function ToolDetails({ tool, children }: { tool: ToolCardData; children?: ReactNode }) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-semibold">{tool.name}</h3>
          <p className="text-sm text-stone-600">
            {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
          </p>
        </div>
        <AvailabilityBadge tool={tool} />
      </div>
      {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
      {tool.bookedRanges.length > 0 && (
        <p className="mt-2 text-xs text-stone-500">
          Booked: {tool.bookedRanges.map((r) => formatRange(r.startDate, r.endDate)).join(", ")}
        </p>
      )}
      {children}
    </>
  );
}

export function ToolCard({ tool, isAdmin }: { tool: ToolCardData; isAdmin: boolean }) {
  const [requesting, setRequesting] = useState(false);
  const removeTool = useMutation(api.tools.remove);
  const removal = useSubmit(removeTool);

  async function onRemove() {
    if (window.confirm(`Remove "${tool.name}" from LendLoop? This cannot be undone.`)) {
      await removal.run({ toolId: tool.id });
    }
  }

  return (
    <Card className="flex flex-col">
      <ToolDetails tool={tool} />
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-stone-600">
        <span>Lent by {tool.isMine ? "you" : tool.owner.name}</span>
        {tool.owner.isTrustedLender && <TrustedBadge />}
      </div>

      <div className="mt-auto pt-4">
        {tool.isMine ? (
          <Link href="/dashboard/listings" className="text-sm font-medium text-emerald-800 hover:underline">
            Manage your listing
          </Link>
        ) : tool.viewerHasPendingRequest ? (
          <Badge tone="blue">Your request is pending</Badge>
        ) : requesting ? (
          <RequestForm toolId={tool.id} onDone={() => setRequesting(false)} />
        ) : (
          <Button size="sm" onClick={() => setRequesting(true)}>
            Request to borrow
          </Button>
        )}
        {isAdmin && !tool.isMine && (
          <div className="mt-3 border-t border-stone-100 pt-3">
            <Button size="sm" variant="danger" onClick={onRemove} disabled={removal.pending}>
              Remove listing (admin)
            </Button>
            <ErrorText>{removal.error}</ErrorText>
          </div>
        )}
      </div>
    </Card>
  );
}
