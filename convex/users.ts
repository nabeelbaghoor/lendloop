import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  appError,
  displayNameFor,
  getViewer,
  requireAdmin,
  requireAdminQuery,
  requireViewer,
} from "./lib/auth";

/** Called by the client after sign-in: creates or refreshes the user row. */
export const store = mutation({
  args: {},
  returns: v.id("users"),
  handler: async (ctx) => {
    const { identity, user } = await requireViewer(ctx);
    const name = displayNameFor(identity);
    if (user.name !== name || user.email !== identity.email) {
      await ctx.db.patch("users", user._id, { name, email: identity.email });
    }
    return user._id;
  },
});

/** The signed-in user's own profile, including the server-derived role. */
export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      id: v.id("users"),
      name: v.string(),
      isAdmin: v.boolean(),
      isTrustedLender: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    const viewer = await getViewer(ctx);
    if (!viewer) return null;
    return {
      id: viewer.user._id,
      name: viewer.user.name,
      isAdmin: viewer.isAdmin,
      isTrustedLender: viewer.user.isTrustedLender,
    };
  },
});

/** Admin: everyone who has listed at least one tool. No contact details. */
export const listLenders = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("users"),
      name: v.string(),
      isTrustedLender: v.boolean(),
      listingCount: v.number(),
    }),
  ),
  handler: async (ctx) => {
    await requireAdminQuery(ctx);
    const users = await ctx.db.query("users").take(500);
    const lenders = await Promise.all(
      users.map(async (user) => {
        const listings = await ctx.db
          .query("tools")
          .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
          .take(100);
        return {
          id: user._id,
          name: user.name,
          isTrustedLender: user.isTrustedLender,
          listingCount: listings.length,
        };
      }),
    );
    return lenders
      .filter((lender) => lender.listingCount > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

/** Admin: grant or revoke the "Trusted Lender" badge. */
export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get("users", userId);
    if (!user) throw appError("NOT_FOUND", "That user no longer exists.");
    await ctx.db.patch("users", userId, { isTrustedLender: trusted });
    return null;
  },
});
