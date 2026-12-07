// Everything that crosses the boundary to n8n lives here:
//  1. Outbound request notifications (outbox delivery with retry and backoff).
//  2. The read model n8n polls for overdue loans, and the idempotent
//     write-back of reminder results.
//  3. Failures reported by the n8n error workflow.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalAction,
  internalMutation,
  internalQuery,
  query,
} from "./_generated/server";
import { requireAdminQuery } from "./lib/auth";
import { daysBetween } from "./lib/dates";
import { isUsableSecret, signPayload } from "./lib/hmac";
import { requestEventValidator } from "./lib/validators";

export const MAX_DELIVERY_ATTEMPTS = 5;
const BASE_RETRY_DELAY_MS = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ERROR_LENGTH = 300;

const truncate = (text: string) =>
  text.length > MAX_ERROR_LENGTH ? `${text.slice(0, MAX_ERROR_LENGTH)}...` : text;

/** 10s, 30s, 90s, 270s ... with up to 20% jitter so retries do not bunch up. */
export function retryDelayMs(attempt: number, random: number = Math.random()) {
  const base = BASE_RETRY_DELAY_MS * 3 ** (attempt - 1);
  return Math.round(base * (1 + 0.2 * random));
}

// ---------------------------------------------------------------------------
// 1. Request notifications: Convex -> n8n
// ---------------------------------------------------------------------------

// The status the event announces, independent of later changes to the loan
// (a retried "created" event must not claim the request was approved).
const STATUS_FOR_EVENT = {
  "request.created": "pending",
  "request.approved": "approved",
  "request.declined": "declined",
  "request.cancelled": "cancelled",
  "request.returned": "returned",
} as const;

/**
 * The exact payload n8n receives. Data minimization: the recipient's display
 * name and email (needed to address the message) plus what the message says.
 * No user ids, no counterpart contact details, no tool description.
 */
export const requestEventPayload = internalQuery({
  args: { eventId: v.id("automationEvents") },
  returns: v.union(
    v.null(),
    v.object({
      type: v.literal("request.notification"),
      eventId: v.string(),
      event: requestEventValidator,
      occurredAt: v.string(),
      request: v.object({
        id: v.string(),
        status: v.string(),
        toolName: v.string(),
        startDate: v.string(),
        endDate: v.string(),
      }),
      recipient: v.object({
        role: v.union(v.literal("lender"), v.literal("borrower")),
        name: v.string(),
        email: v.union(v.string(), v.null()),
      }),
    }),
  ),
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    // Already delivered or given up: nothing to do (makes retries idempotent).
    if (!event || event.status !== "pending") return null;
    if (!event.event || !event.recipientId) return null;
    // Loans and users are never hard deleted, so both lookups always resolve.
    const [loan, recipient] = await Promise.all([
      ctx.db.get("loans", event.loanId),
      ctx.db.get("users", event.recipientId),
    ]);
    if (!loan || !recipient) return null;
    return {
      type: "request.notification" as const,
      eventId: event._id,
      event: event.event,
      occurredAt: new Date(event._creationTime).toISOString(),
      request: {
        id: loan._id,
        status: STATUS_FOR_EVENT[event.event],
        toolName: loan.toolName,
        startDate: loan.startDate,
        endDate: loan.endDate,
      },
      recipient: {
        role:
          recipient._id === loan.ownerId
            ? ("lender" as const)
            : ("borrower" as const),
        name: recipient.name,
        email: recipient.email ?? null,
      },
    };
  },
});

type AttemptOutcome =
  | { outcome: "sent" }
  | { outcome: "retry" | "failed"; error: string };

async function postSigned(
  url: string,
  secret: string,
  body: string,
  eventId: string,
): Promise<AttemptOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-lendloop-event-id": eventId,
        ...(await signPayload(secret, body)),
      },
      body,
      signal: controller.signal,
    });
    if (response.ok) {
      // Require an explicit acknowledgement. n8n can answer 200 with an empty
      // body when a workflow fails before its "Respond" node, and that must
      // not count as delivered.
      const ack = (await response.json().catch(() => null)) as {
        ok?: unknown;
        eventId?: unknown;
      } | null;
      return ack?.ok === true && ack.eventId === eventId
        ? { outcome: "sent" }
        : { outcome: "retry", error: "n8n did not acknowledge the event" };
    }
    const error = `n8n responded ${response.status}`;
    // 404 is retryable because n8n returns it while a workflow is inactive.
    const retryable =
      response.status >= 500 || [404, 408, 425, 429].includes(response.status);
    return { outcome: retryable ? "retry" : "failed", error };
  } catch (err) {
    const error =
      err instanceof Error && err.name === "AbortError"
        ? `Timed out after ${REQUEST_TIMEOUT_MS / 1000}s`
        : `Network error: ${err instanceof Error ? err.message : String(err)}`;
    return { outcome: "retry", error: truncate(error) };
  } finally {
    clearTimeout(timer);
  }
}

export const deliverRequestEvent = internalAction({
  args: { eventId: v.id("automationEvents") },
  returns: v.null(),
  handler: async (ctx, { eventId }) => {
    const payload = await ctx.runQuery(internal.automation.requestEventPayload, {
      eventId,
    });
    if (!payload) return null;

    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_WEBHOOK_SECRET;
    const result: AttemptOutcome =
      !url || !isUsableSecret(secret)
        ? {
            outcome: "failed",
            error:
              "Notifications are not configured (N8N_REQUEST_WEBHOOK_URL or LENDLOOP_WEBHOOK_SECRET).",
          }
        : await postSigned(url, secret, JSON.stringify(payload), eventId);

    await ctx.runMutation(internal.automation.recordDeliveryAttempt, {
      eventId,
      ...result,
    });
    return null;
  },
});

export const recordDeliveryAttempt = internalMutation({
  args: {
    eventId: v.id("automationEvents"),
    outcome: v.union(v.literal("sent"), v.literal("retry"), v.literal("failed")),
    error: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { eventId, outcome, error }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (!event || event.status !== "pending") return null;
    const attempts = event.attempts + 1;
    const now = Date.now();

    if (outcome === "sent") {
      await ctx.db.patch("automationEvents", eventId, {
        status: "sent",
        attempts,
        completedAt: now,
        lastError: undefined,
        nextAttemptAt: undefined,
      });
      return null;
    }

    if (outcome === "retry" && attempts < MAX_DELIVERY_ATTEMPTS) {
      const delay = retryDelayMs(attempts);
      await ctx.db.patch("automationEvents", eventId, {
        attempts,
        lastError: error,
        nextAttemptAt: now + delay,
      });
      await ctx.scheduler.runAfter(delay, internal.automation.deliverRequestEvent, {
        eventId,
      });
      return null;
    }

    // Out of attempts or not retryable: record it so it is visible, never silent.
    await ctx.db.patch("automationEvents", eventId, {
      status: "failed",
      attempts,
      lastError: error ?? "Unknown error",
      completedAt: now,
      nextAttemptAt: undefined,
    });
    console.error(
      `Request notification ${eventId} failed after ${attempts} attempt(s): ${error}`,
    );
    return null;
  },
});

// ---------------------------------------------------------------------------
// 2. Overdue reminders: n8n -> Convex
// ---------------------------------------------------------------------------

export function reminderKey(loanId: string, asOf: string) {
  return `${loanId}:${asOf}`;
}

/**
 * Overdue loans that have not had a successful reminder today. Only what the
 * reminder needs: borrower name and email, tool name and due date.
 */
export const overdueLoans = internalQuery({
  args: { asOf: v.string() },
  returns: v.array(
    v.object({
      loanId: v.string(),
      reminderKey: v.string(),
      toolName: v.string(),
      dueDate: v.string(),
      daysOverdue: v.number(),
      borrower: v.object({
        name: v.string(),
        email: v.union(v.string(), v.null()),
      }),
    }),
  ),
  handler: async (ctx, { asOf }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) =>
        q.eq("status", "approved").lt("endDate", asOf),
      )
      .take(200);

    const results = [];
    for (const loan of loans) {
      const key = reminderKey(loan._id, asOf);
      const existing = await ctx.db
        .query("automationEvents")
        .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", key))
        .unique();
      if (existing?.status === "sent") continue;
      const borrower = await ctx.db.get("users", loan.borrowerId);
      if (!borrower) continue;
      results.push({
        loanId: loan._id,
        reminderKey: key,
        toolName: loan.toolName,
        dueDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, asOf),
        borrower: { name: borrower.name, email: borrower.email ?? null },
      });
    }
    return results;
  },
});

/**
 * Idempotent write-back. The key is unique per loan per day, so a retried
 * HTTP call or a re-run of the workflow updates the existing record instead
 * of creating a second one.
 */
export const recordReminderResult = internalMutation({
  args: {
    loanId: v.string(),
    idempotencyKey: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    error: v.optional(v.string()),
  },
  returns: v.union(
    v.object({ result: v.literal("not_found") }),
    v.object({ result: v.literal("invalid_key") }),
    v.object({
      result: v.union(
        v.literal("created"),
        v.literal("updated"),
        v.literal("duplicate"),
      ),
      eventId: v.id("automationEvents"),
    }),
  ),
  handler: async (ctx, { loanId, idempotencyKey, status, error }) => {
    const id = ctx.db.normalizeId("loans", loanId);
    const loan = id ? await ctx.db.get("loans", id) : null;
    if (!loan) return { result: "not_found" as const };
    const match = /^(.+):(\d{4}-\d{2}-\d{2})$/.exec(idempotencyKey);
    if (!match || match[1] !== loan._id) return { result: "invalid_key" as const };

    const now = Date.now();
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();

    if (existing) {
      // A success is final; later reports for the same key change nothing.
      if (existing.status === "sent" || existing.status === status) {
        return { result: "duplicate" as const, eventId: existing._id };
      }
      await ctx.db.patch("automationEvents", existing._id, {
        status,
        attempts: existing.attempts + 1,
        lastError: status === "failed" ? error : undefined,
        completedAt: now,
      });
      return { result: "updated" as const, eventId: existing._id };
    }

    const eventId = await ctx.db.insert("automationEvents", {
      loanId: loan._id,
      kind: "overdue_reminder",
      status,
      idempotencyKey,
      attempts: 1,
      lastError: status === "failed" ? error : undefined,
      completedAt: now,
    });
    return { result: "created" as const, eventId };
  },
});

// ---------------------------------------------------------------------------
// 3. Failures reported by the n8n error workflow
// ---------------------------------------------------------------------------

export const recordWorkflowFailure = internalMutation({
  args: {
    executionId: v.string(),
    workflowName: v.string(),
    nodeName: v.optional(v.string()),
    message: v.string(),
  },
  returns: v.union(v.literal("created"), v.literal("duplicate")),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("workflowFailures")
      .withIndex("by_execution", (q) => q.eq("executionId", args.executionId))
      .unique();
    if (existing) return "duplicate" as const;
    await ctx.db.insert("workflowFailures", {
      ...args,
      message: truncate(args.message),
      occurredAt: Date.now(),
    });
    console.error(
      `n8n workflow "${args.workflowName}" failed (execution ${args.executionId})`,
    );
    return "created" as const;
  },
});

/** Admin: recent failed deliveries and failed n8n runs. */
export const recentFailures = query({
  args: {},
  returns: v.object({
    deliveries: v.array(
      v.object({
        id: v.id("automationEvents"),
        kind: v.string(),
        event: v.optional(v.string()),
        toolName: v.string(),
        attempts: v.number(),
        error: v.optional(v.string()),
        at: v.number(),
      }),
    ),
    workflows: v.array(
      v.object({
        id: v.id("workflowFailures"),
        workflowName: v.string(),
        nodeName: v.optional(v.string()),
        executionId: v.string(),
        message: v.string(),
        at: v.number(),
      }),
    ),
  }),
  handler: async (ctx) => {
    await requireAdminQuery(ctx);
    const failed = await ctx.db
      .query("automationEvents")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(20);
    const deliveries = await Promise.all(
      failed.map(async (e) => {
        const loan = await ctx.db.get("loans", e.loanId);
        return {
          id: e._id,
          kind: e.kind,
          event: e.event,
          toolName: loan?.toolName ?? "Unknown tool",
          attempts: e.attempts,
          error: e.lastError,
          at: e.completedAt ?? e._creationTime,
        };
      }),
    );
    const workflows = (
      await ctx.db.query("workflowFailures").order("desc").take(20)
    ).map((f) => ({
      id: f._id,
      workflowName: f.workflowName,
      nodeName: f.nodeName,
      executionId: f.executionId,
      message: f.message,
      at: f.occurredAt,
    }));
    return { deliveries, workflows };
  },
});
