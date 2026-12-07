import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

export type RequestEvent =
  | "request.created"
  | "request.approved"
  | "request.declined"
  | "request.cancelled"
  | "request.returned";

/**
 * Transactional outbox: the event row and the scheduled delivery are committed
 * atomically with the state change that caused them. If the mutation rolls
 * back, nothing is sent; if it commits, delivery is guaranteed to be attempted.
 * Only ids are stored; recipient details are read at send time.
 */
export async function enqueueRequestEvent(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  event: RequestEvent,
  recipientId: Id<"users">,
): Promise<Id<"automationEvents">> {
  const eventId = await ctx.db.insert("automationEvents", {
    loanId: loan._id,
    kind: "request_notification",
    status: "pending",
    // One notification per loan per event type, even if a mutation is retried.
    idempotencyKey: `${loan._id}:${event}`,
    event,
    recipientId,
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliverRequestEvent, {
    eventId,
  });
  return eventId;
}
