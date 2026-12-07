// Shared fixtures for convex-test suites. Files with more than one dot are
// skipped by the Convex bundler, so none of this is ever deployed.

import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";
import { addDays, todayIso } from "./lib/dates";

export const ADMIN = { subject: "user_admin", name: "Ada Admin" };
export const ALICE = {
  subject: "user_alice",
  name: "Alice Lender",
  email: "alice@example.com",
  emailVerified: true,
};
export const BOB = {
  subject: "user_bob",
  name: "Bob Borrower",
  email: "bob@example.com",
  emailVerified: true,
};
export const CAROL = { subject: "user_carol", name: "Carol Neighbor" };

export const TEST_SECRET = "test-secret-0123456789abcdef0123456789abcdef";

export function setup() {
  const t = convexTest(schema, modules);
  return {
    t,
    admin: t.withIdentity(ADMIN),
    alice: t.withIdentity(ALICE),
    bob: t.withIdentity(BOB),
    carol: t.withIdentity(CAROL),
  };
}

export function inDays(days: number) {
  return addDays(todayIso(), days);
}

export async function createTool(
  as: ReturnType<typeof setup>["alice"],
  name = "Cordless drill",
) {
  return await as.mutation(api.tools.create, {
    name,
    category: "power_tools",
    condition: "good",
    description: "18V with two batteries.",
  });
}
