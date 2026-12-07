import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { todayIso } from "./dates";

export type Availability =
  | { status: "available" }
  | { status: "on_loan"; until: string };

/** Approved (not yet returned) loans for a tool, oldest start first. */
export async function approvedLoansForTool(
  ctx: QueryCtx,
  toolId: Id<"tools">,
): Promise<Doc<"loans">[]> {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool_status_start", (q) =>
      q.eq("toolId", toolId).eq("status", "approved"),
    )
    .take(50);
}

/** A tool is on loan from the start of an approved loan until it is returned. */
export function availabilityFrom(
  approved: Doc<"loans">[],
  now: number = Date.now(),
): Availability {
  const today = todayIso(now);
  const current = approved.find((loan) => loan.startDate <= today);
  return current
    ? { status: "on_loan", until: current.endDate }
    : { status: "available" };
}

/** Date ranges that are already promised, without saying to whom. */
export function bookedRangesFrom(approved: Doc<"loans">[]) {
  return approved.map(({ startDate, endDate }) => ({ startDate, endDate }));
}

export function isOverdue(loan: Doc<"loans">, now: number = Date.now()) {
  return loan.status === "approved" && loan.endDate < todayIso(now);
}
