// Identity and role helpers. Every public function that touches private data
// starts by calling one of these, so authorization never depends on the UI.

import { ConvexError } from "convex/values";
import type { UserIdentity } from "convex/server";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT";

/** Errors with a stable code and a message that is safe to show in the UI. */
export function appError(code: AppErrorCode, message: string): ConvexError<{
  code: AppErrorCode;
  message: string;
}> {
  return new ConvexError({ code, message });
}

function parseList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Admins are configured on the Convex deployment, never by the client:
 *  - ADMIN_USER_IDS: comma separated Clerk user ids (the JWT `sub`), preferred.
 *  - ADMIN_EMAILS:   comma separated emails, honoured only when the token says
 *                    the email is verified.
 */
export function isAdminIdentity(identity: UserIdentity): boolean {
  if (parseList(process.env.ADMIN_USER_IDS).includes(identity.subject)) {
    return true;
  }
  const email = identity.email?.toLowerCase();
  if (!email || identity.emailVerified !== true) return false;
  return parseList(process.env.ADMIN_EMAILS)
    .map((e) => e.toLowerCase())
    .includes(email);
}

export async function requireIdentity(
  ctx: QueryCtx | MutationCtx,
): Promise<UserIdentity> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw appError("UNAUTHENTICATED", "Please sign in first.");
  return identity;
}

export function displayNameFor(identity: UserIdentity): string {
  const fromParts = [identity.givenName, identity.familyName]
    .filter(Boolean)
    .join(" ");
  const name = (identity.name ?? fromParts).trim().slice(0, 80);
  return name || identity.nickname || "Neighbor";
}

async function findUser(
  ctx: QueryCtx | MutationCtx,
  identity: UserIdentity,
): Promise<Doc<"users"> | null> {
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export type Viewer = {
  identity: UserIdentity;
  user: Doc<"users">;
  isAdmin: boolean;
};

/** For queries: returns null when signed out or before the user row exists. */
export async function getViewer(
  ctx: QueryCtx | MutationCtx,
): Promise<Viewer | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  const user = await findUser(ctx, identity);
  if (!user) return null;
  return { identity, user, isAdmin: isAdminIdentity(identity) };
}

/** For mutations: creates the user row on first use so callers never race it. */
export async function requireViewer(ctx: MutationCtx): Promise<Viewer> {
  const identity = await requireIdentity(ctx);
  let user = await findUser(ctx, identity);
  if (!user) {
    const userId = await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      clerkUserId: identity.subject,
      name: displayNameFor(identity),
      email: identity.email,
      isTrustedLender: false,
    });
    user = (await ctx.db.get("users", userId))!;
  }
  return { identity, user, isAdmin: isAdminIdentity(identity) };
}

export async function requireAdmin(ctx: MutationCtx): Promise<Viewer> {
  const viewer = await requireViewer(ctx);
  if (!viewer.isAdmin) {
    throw appError("FORBIDDEN", "Only admins can do that.");
  }
  return viewer;
}

/** Read-only variant for admin queries (no user row needed). */
export async function requireAdminQuery(ctx: QueryCtx): Promise<UserIdentity> {
  const identity = await requireIdentity(ctx);
  if (!isAdminIdentity(identity)) {
    throw appError("FORBIDDEN", "Only admins can do that.");
  }
  return identity;
}
