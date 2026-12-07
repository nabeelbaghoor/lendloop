import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  appError,
  getViewer,
  requireAdminQuery,
  requireViewer,
} from "./lib/auth";
import { rangesOverlap, todayIso, validateLoanRange } from "./lib/dates";
import { approvedLoansForTool, isOverdue } from "./lib/loans";
import { enqueueRequestEvent } from "./lib/outbox";
import {
  automationKindValidator,
  automationStatusValidator,
  loanStatusValidator,
  requestEventValidator,
} from "./lib/validators";

const MAX_PENDING_PER_BORROWER = 10;
const LIST_LIMIT = 100;

// ---------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------

const activityValidator = v.object({
  kind: automationKindValidator,
  event: v.optional(requestEventValidator),
  recipientRole: v.optional(v.union(v.literal("lender"), v.literal("borrower"))),
  status: automationStatusValidator,
  attempts: v.number(),
  at: v.number(),
  // Raw error text is only shown to admins.
  error: v.optional(v.string()),
});

const loanViewValidator = v.object({
  id: v.id("loans"),
  toolName: v.string(),
  toolRemoved: v.boolean(),
  startDate: v.string(),
  endDate: v.string(),
  status: loanStatusValidator,
  isOverdue: v.boolean(),
  createdAt: v.number(),
  lender: v.object({ name: v.string(), isTrustedLender: v.boolean() }),
  borrower: v.object({ name: v.string() }),
  activity: v.array(activityValidator),
});

async function toLoanView(
  ctx: QueryCtx,
  loan: Doc<"loans">,
  options: { includeErrors: boolean },
) {
  const [tool, lender, borrower, events] = await Promise.all([
    ctx.db.get("tools", loan.toolId),
    ctx.db.get("users", loan.ownerId),
    ctx.db.get("users", loan.borrowerId),
    ctx.db
      .query("automationEvents")
      .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
      .order("desc")
      .take(5),
  ]);
  return {
    id: loan._id,
    toolName: tool?.name ?? loan.toolName,
    toolRemoved: tool === null,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    isOverdue: isOverdue(loan),
    createdAt: loan._creationTime,
    lender: {
      name: lender?.name ?? "Former neighbor",
      isTrustedLender: lender?.isTrustedLender ?? false,
    },
    borrower: { name: borrower?.name ?? "Former neighbor" },
    activity: events.map((e) => ({
      kind: e.kind,
      event: e.event,
      recipientRole:
        e.recipientId === undefined
          ? undefined
          : e.recipientId === loan.ownerId
            ? ("lender" as const)
            : ("borrower" as const),
      status: e.status,
      attempts: e.attempts,
      at: e.completedAt ?? e._creationTime,
      error: options.includeErrors ? e.lastError : undefined,
    })),
  };
}

/** "My requests": everything the signed-in user asked to borrow. */
export const myRequests = query({
  args: {},
  returns: v.array(loanViewValidator),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", viewer.user._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(
      loans.map((l) => toLoanView(ctx, l, { includeErrors: false })),
    );
  },
});

/** "Incoming requests": requests and loans on the signed-in user's tools. */
export const incoming = query({
  args: {},
  returns: v.array(loanViewValidator),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer.user._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(
      loans.map((l) => toLoanView(ctx, l, { includeErrors: false })),
    );
  },
});

/** Admin: every loan, newest first. */
export const listAll = query({
  args: {},
  returns: v.array(loanViewValidator),
  handler: async (ctx) => {
    await requireAdminQuery(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(200);
    return await Promise.all(
      loans.map((l) => toLoanView(ctx, l, { includeErrors: true })),
    );
  },
});

// ---------------------------------------------------------------------------
// State transitions
// ---------------------------------------------------------------------------

async function loadLoan(ctx: MutationCtx, loanId: Id<"loans">) {
  const loan = await ctx.db.get("loans", loanId);
  if (!loan) throw appError("NOT_FOUND", "That request no longer exists.");
  return loan;
}

function assertStatus(loan: Doc<"loans">, expected: Doc<"loans">["status"]) {
  if (loan.status !== expected) {
    throw appError("CONFLICT", `This request is already ${loan.status}.`);
  }
}

export const request = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
  },
  returns: v.id("loans"),
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const { user } = await requireViewer(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw appError("NOT_FOUND", "That tool is no longer listed.");
    if (tool.ownerId === user._id) {
      throw appError("INVALID_INPUT", "You cannot borrow your own tool.");
    }

    const rangeProblem = validateLoanRange(startDate, endDate);
    if (rangeProblem) throw appError("INVALID_INPUT", rangeProblem);

    const approved = await approvedLoansForTool(ctx, toolId);
    if (approved.some((loan) => rangesOverlap(loan, { startDate, endDate }))) {
      throw appError(
        "CONFLICT",
        "Those dates overlap an approved loan. Please pick other dates.",
      );
    }

    const myPending = await ctx.db
      .query("loans")
      .withIndex("by_borrower_status", (q) =>
        q.eq("borrowerId", user._id).eq("status", "pending"),
      )
      .take(MAX_PENDING_PER_BORROWER + 1);
    if (myPending.some((loan) => loan.toolId === toolId)) {
      throw appError(
        "CONFLICT",
        "You already have a pending request for this tool.",
      );
    }
    if (myPending.length >= MAX_PENDING_PER_BORROWER) {
      throw appError(
        "CONFLICT",
        `You can have at most ${MAX_PENDING_PER_BORROWER} pending requests.`,
      );
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      toolName: tool.name,
      ownerId: tool.ownerId,
      borrowerId: user._id,
      startDate,
      endDate,
      status: "pending",
    });
    const loan = (await ctx.db.get("loans", loanId))!;
    await enqueueRequestEvent(ctx, loan, "request.created", tool.ownerId);
    return loanId;
  },
});

export const approve = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { user } = await requireViewer(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.ownerId !== user._id) {
      throw appError("FORBIDDEN", "Only the owner can approve this request.");
    }
    assertStatus(loan, "pending");
    if (loan.endDate < todayIso()) {
      throw appError("CONFLICT", "The requested dates have already passed.");
    }
    if (!(await ctx.db.get("tools", loan.toolId))) {
      throw appError("NOT_FOUND", "That tool is no longer listed.");
    }

    // Re-check inside the transaction: another request may have been approved
    // since this one was made. Convex serializes conflicting mutations, so two
    // overlapping approvals cannot both commit.
    const approved = await approvedLoansForTool(ctx, loan.toolId);
    if (approved.some((other) => rangesOverlap(other, loan))) {
      throw appError("CONFLICT", "These dates overlap an approved loan.");
    }

    const now = Date.now();
    await ctx.db.patch("loans", loanId, { status: "approved", decidedAt: now });
    await enqueueRequestEvent(ctx, loan, "request.approved", loan.borrowerId);

    // Other pending requests for the same dates can no longer be honoured.
    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status_start", (q) =>
        q.eq("toolId", loan.toolId).eq("status", "pending"),
      )
      .take(100);
    for (const other of pending) {
      if (other._id !== loanId && rangesOverlap(other, loan)) {
        await ctx.db.patch("loans", other._id, {
          status: "declined",
          decidedAt: now,
        });
        await enqueueRequestEvent(ctx, other, "request.declined", other.borrowerId);
      }
    }
    return null;
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { user } = await requireViewer(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.ownerId !== user._id) {
      throw appError("FORBIDDEN", "Only the owner can decline this request.");
    }
    assertStatus(loan, "pending");
    await ctx.db.patch("loans", loanId, {
      status: "declined",
      decidedAt: Date.now(),
    });
    await enqueueRequestEvent(ctx, loan, "request.declined", loan.borrowerId);
    return null;
  },
});

/** Borrowers can withdraw their own pending request. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { user } = await requireViewer(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.borrowerId !== user._id) {
      throw appError("FORBIDDEN", "You can only cancel your own requests.");
    }
    assertStatus(loan, "pending");
    await ctx.db.patch("loans", loanId, {
      status: "cancelled",
      decidedAt: Date.now(),
    });
    await enqueueRequestEvent(ctx, loan, "request.cancelled", loan.ownerId);
    return null;
  },
});

/** The lender confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { user } = await requireViewer(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.ownerId !== user._id) {
      throw appError("FORBIDDEN", "Only the owner can mark a loan returned.");
    }
    assertStatus(loan, "approved");
    await ctx.db.patch("loans", loanId, {
      status: "returned",
      returnedAt: Date.now(),
    });
    await enqueueRequestEvent(ctx, loan, "request.returned", loan.borrowerId);
    return null;
  },
});
