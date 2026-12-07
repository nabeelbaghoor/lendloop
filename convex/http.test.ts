import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { signPayload } from "./lib/hmac";
import { TEST_SECRET, createTool, inDays, setup } from "./test.helpers";

type T = ReturnType<typeof setup>["t"];

async function signedPost(t: T, path: string, payload: unknown, nowMs?: number) {
  const body = JSON.stringify(payload);
  return await t.fetch(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(await signPayload(TEST_SECRET, body, nowMs)),
    },
    body,
  });
}

/** Creates an approved loan that ended two days ago. */
async function createOverdueLoan() {
  const ctx = setup();
  const toolId = await createTool(ctx.alice);
  await ctx.bob.mutation(api.users.store, {});
  const bob = await ctx.bob.query(api.users.me, {});
  const loanId = await ctx.t.run(async (inner) => {
    const tool = (await inner.db.get("tools", toolId))!;
    return await inner.db.insert("loans", {
      toolId,
      toolName: tool.name,
      ownerId: tool.ownerId,
      borrowerId: bob!.id,
      startDate: inDays(-6),
      endDate: inDays(-2),
      status: "approved",
    });
  });
  return { ...ctx, loanId };
}

async function reminderEvents(t: T, loanId: Id<"loans">) {
  return await t.run(async (ctx) =>
    (
      await ctx.db
        .query("automationEvents")
        .withIndex("by_loan", (q) => q.eq("loanId", loanId))
        .collect()
    ).filter((e) => e.kind === "overdue_reminder"),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("LENDLOOP_WEBHOOK_SECRET", TEST_SECRET);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("signature enforcement on n8n endpoints", () => {
  it("rejects unsigned, stale and wrongly signed requests", async () => {
    const { t } = setup();
    const unsigned = await t.fetch("/n8n/overdue-loans", {
      method: "POST",
      body: JSON.stringify({ type: "overdue.fetch" }),
    });
    expect(unsigned.status).toBe(401);

    const stale = await signedPost(
      t,
      "/n8n/overdue-loans",
      { type: "overdue.fetch" },
      Date.now() - 10 * 60 * 1000,
    );
    expect(stale.status).toBe(401);

    const body = JSON.stringify({ type: "overdue.fetch" });
    const forged = await t.fetch("/n8n/overdue-loans", {
      method: "POST",
      headers: await signPayload(`${TEST_SECRET}-wrong`, body),
      body,
    });
    expect(forged.status).toBe(401);
  });

  it("rejects a signed body meant for another endpoint", async () => {
    const { t } = setup();
    const res = await signedPost(t, "/n8n/reminder-result", {
      type: "overdue.fetch",
    });
    expect(res.status).toBe(400);
  });

  it("fails closed when the secret is not configured", async () => {
    vi.stubEnv("LENDLOOP_WEBHOOK_SECRET", "");
    const { t } = setup();
    const res = await signedPost(t, "/n8n/overdue-loans", { type: "overdue.fetch" });
    expect(res.status).toBe(503);
  });
});

describe("overdue loans endpoint", () => {
  it("returns only the fields the reminder needs", async () => {
    const { t, loanId } = await createOverdueLoan();
    const res = await signedPost(t, "/n8n/overdue-loans", { type: "overdue.fetch" });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.count).toBe(1);
    expect(data.loans[0]).toEqual({
      loanId,
      reminderKey: `${loanId}:${data.asOf}`,
      toolName: "Cordless drill",
      dueDate: inDays(-2),
      daysOverdue: 2,
      borrower: { name: "Bob Borrower", email: "bob@example.com" },
    });
  });
});

describe("reminder write-back", () => {
  it("is idempotent per loan per day", async () => {
    const { t, loanId } = await createOverdueLoan();
    const key = `${loanId}:${inDays(0)}`;
    const payload = {
      type: "reminder.result",
      loanId,
      idempotencyKey: key,
      status: "sent",
    };

    const first = await signedPost(t, "/n8n/reminder-result", payload);
    expect(await first.json()).toMatchObject({ result: "created" });
    const retry = await signedPost(t, "/n8n/reminder-result", payload);
    expect(await retry.json()).toMatchObject({ result: "duplicate" });

    const events = await reminderEvents(t, loanId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ status: "sent", idempotencyKey: key });

    // Once reminded today, the loan is no longer handed out to n8n.
    const res = await signedPost(t, "/n8n/overdue-loans", { type: "overdue.fetch" });
    expect((await res.json()).count).toBe(0);
  });

  it("upgrades a failed attempt to sent without a duplicate record", async () => {
    const { t, loanId } = await createOverdueLoan();
    const base = {
      type: "reminder.result",
      loanId,
      idempotencyKey: `${loanId}:${inDays(0)}`,
    };
    await signedPost(t, "/n8n/reminder-result", {
      ...base,
      status: "failed",
      error: "SMTP timeout",
    });
    const res = await signedPost(t, "/n8n/reminder-result", {
      ...base,
      status: "sent",
    });
    expect(await res.json()).toMatchObject({ result: "updated" });

    const events = await reminderEvents(t, loanId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ status: "sent", attempts: 2 });
  });

  it("rejects keys that belong to another loan and unknown loans", async () => {
    const { t, loanId } = await createOverdueLoan();
    const wrongKey = await signedPost(t, "/n8n/reminder-result", {
      type: "reminder.result",
      loanId,
      idempotencyKey: `someOtherLoan:${inDays(0)}`,
      status: "sent",
    });
    expect(wrongKey.status).toBe(400);

    const unknown = await signedPost(t, "/n8n/reminder-result", {
      type: "reminder.result",
      loanId: "not-a-real-id",
      idempotencyKey: `not-a-real-id:${inDays(0)}`,
      status: "sent",
    });
    expect(unknown.status).toBe(404);
  });

  it("shows the reminder as loan activity for the borrower", async () => {
    const { t, bob, loanId } = await createOverdueLoan();
    await signedPost(t, "/n8n/reminder-result", {
      type: "reminder.result",
      loanId,
      idempotencyKey: `${loanId}:${inDays(0)}`,
      status: "sent",
    });
    const [loan] = await bob.query(api.loans.myRequests, {});
    expect(loan.isOverdue).toBe(true);
    expect(loan.activity[0]).toMatchObject({
      kind: "overdue_reminder",
      status: "sent",
    });
    // Error details are admin-only.
    expect(loan.activity[0].error).toBeUndefined();
  });
});

describe("workflow error endpoint", () => {
  it("records each failed execution once", async () => {
    const { t } = setup();
    const payload = {
      type: "workflow.error",
      executionId: "1234",
      workflowName: "LendLoop: Overdue reminders",
      nodeName: "Fetch overdue loans",
      message: "connect ECONNREFUSED",
    };
    const first = await signedPost(t, "/n8n/workflow-error", payload);
    expect(await first.json()).toEqual({ result: "created" });
    const again = await signedPost(t, "/n8n/workflow-error", payload);
    expect(await again.json()).toEqual({ result: "duplicate" });
  });
});
