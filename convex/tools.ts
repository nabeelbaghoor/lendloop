import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { appError, getViewer, requireViewer } from "./lib/auth";
import { LIMITS } from "./lib/constants";
import {
  approvedLoansForTool,
  availabilityFrom,
  bookedRangesFrom,
} from "./lib/loans";
import { enqueueRequestEvent } from "./lib/outbox";
import { categoryValidator, conditionValidator } from "./lib/validators";

const MAX_LISTINGS_PER_USER = 50;
const PAGE_SIZE = 200;

const availabilityValidator = v.union(
  v.object({ status: v.literal("available") }),
  v.object({ status: v.literal("on_loan"), until: v.string() }),
);

const toolCardValidator = v.object({
  id: v.id("tools"),
  name: v.string(),
  category: categoryValidator,
  condition: conditionValidator,
  description: v.string(),
  owner: v.object({ name: v.string(), isTrustedLender: v.boolean() }),
  isMine: v.boolean(),
  availability: availabilityValidator,
  bookedRanges: v.array(v.object({ startDate: v.string(), endDate: v.string() })),
  pendingRequestCount: v.number(),
  viewerHasPendingRequest: v.boolean(),
});

function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function validateToolInput(input: { name: string; description: string }) {
  const name = cleanText(input.name);
  const description = input.description.trim();
  if (name.length < LIMITS.toolNameMin || name.length > LIMITS.toolNameMax) {
    throw appError(
      "INVALID_INPUT",
      `Name must be ${LIMITS.toolNameMin} to ${LIMITS.toolNameMax} characters.`,
    );
  }
  if (description.length > LIMITS.descriptionMax) {
    throw appError(
      "INVALID_INPUT",
      `Description must be at most ${LIMITS.descriptionMax} characters.`,
    );
  }
  return { name, description };
}

/**
 * Public landing page list. Deliberately returns ONLY name and category:
 * no owner, no ids, no description, nothing that identifies a neighbor.
 */
export const listPublic = query({
  args: {},
  returns: v.array(v.object({ name: v.string(), category: categoryValidator })),
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").order("desc").take(PAGE_SIZE);
    const available: { name: string; category: Doc<"tools">["category"] }[] = [];
    for (const tool of tools) {
      const approved = await approvedLoansForTool(ctx, tool._id);
      if (availabilityFrom(approved).status === "available") {
        available.push({ name: tool.name, category: tool.category });
      }
    }
    return available;
  },
});

async function toToolCard(
  ctx: QueryCtx,
  tool: Doc<"tools">,
  viewerId: Doc<"users">["_id"],
) {
  const [owner, approved, pending] = await Promise.all([
    ctx.db.get("users", tool.ownerId),
    approvedLoansForTool(ctx, tool._id),
    ctx.db
      .query("loans")
      .withIndex("by_tool_status_start", (q) =>
        q.eq("toolId", tool._id).eq("status", "pending"),
      )
      .take(50),
  ]);
  const isMine = tool.ownerId === viewerId;
  return {
    id: tool._id,
    name: tool.name,
    category: tool.category,
    condition: tool.condition,
    description: tool.description,
    owner: {
      name: owner?.name ?? "Former neighbor",
      isTrustedLender: owner?.isTrustedLender ?? false,
    },
    isMine,
    availability: availabilityFrom(approved),
    bookedRanges: bookedRangesFrom(approved),
    // Only the owner learns how many requests are waiting.
    pendingRequestCount: isMine ? pending.length : 0,
    viewerHasPendingRequest: pending.some((l) => l.borrowerId === viewerId),
  };
}

/** Signed-in board: every tool with availability, optionally by category. */
export const list = query({
  args: { category: v.optional(categoryValidator) },
  returns: v.array(toolCardValidator),
  handler: async (ctx, { category }) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const tools = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", category))
          .order("desc")
          .take(PAGE_SIZE)
      : await ctx.db.query("tools").order("desc").take(PAGE_SIZE);
    return await Promise.all(
      tools.map((tool) => toToolCard(ctx, tool, viewer.user._id)),
    );
  },
});

/** "My listings". */
export const mine = query({
  args: {},
  returns: v.array(toolCardValidator),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return [];
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer.user._id))
      .order("desc")
      .take(MAX_LISTINGS_PER_USER);
    return await Promise.all(
      tools.map((tool) => toToolCard(ctx, tool, viewer.user._id)),
    );
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  returns: v.id("tools"),
  handler: async (ctx, args) => {
    const { user } = await requireViewer(ctx);
    const { name, description } = validateToolInput(args);
    const existing = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .take(MAX_LISTINGS_PER_USER);
    if (existing.length >= MAX_LISTINGS_PER_USER) {
      throw appError(
        "CONFLICT",
        `You can have at most ${MAX_LISTINGS_PER_USER} listings.`,
      );
    }
    return await ctx.db.insert("tools", {
      ownerId: user._id,
      name,
      category: args.category,
      condition: args.condition,
      description,
      updatedAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { toolId, ...fields }) => {
    const { user } = await requireViewer(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw appError("NOT_FOUND", "That listing no longer exists.");
    // Owners only. Admin moderation is removal, not editing other people's text.
    if (tool.ownerId !== user._id) {
      throw appError("FORBIDDEN", "You can only edit your own listings.");
    }
    const { name, description } = validateToolInput(fields);
    await ctx.db.patch("tools", toolId, {
      name,
      description,
      category: fields.category,
      condition: fields.condition,
      updatedAt: Date.now(),
    });
    return null;
  },
});

/**
 * Owners can delete their own listing once nothing is out on loan.
 * Admins can remove any listing (moderation). Pending requests are cancelled
 * and the borrowers notified; approved loans keep their snapshot so they can
 * still be returned and reminded.
 */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, { toolId }) => {
    const { user, isAdmin } = await requireViewer(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw appError("NOT_FOUND", "That listing no longer exists.");
    const isOwner = tool.ownerId === user._id;
    if (!isOwner && !isAdmin) {
      throw appError("FORBIDDEN", "You can only delete your own listings.");
    }

    const approved = await approvedLoansForTool(ctx, toolId);
    if (isOwner && !isAdmin && approved.length > 0) {
      throw appError(
        "CONFLICT",
        "This tool has an approved loan. Mark it returned before deleting.",
      );
    }

    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status_start", (q) =>
        q.eq("toolId", toolId).eq("status", "pending"),
      )
      .take(100);
    for (const loan of pending) {
      await ctx.db.patch("loans", loan._id, {
        status: "cancelled",
        decidedAt: Date.now(),
      });
      await enqueueRequestEvent(ctx, loan, "request.cancelled", loan.borrowerId);
    }

    await ctx.db.delete("tools", toolId);
    return null;
  },
});
