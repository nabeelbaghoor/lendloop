import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { MAX_DELIVERY_ATTEMPTS, retryDelayMs } from "./automation";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from "./lib/hmac";
import { TEST_SECRET, createTool, inDays, setup } from "./test.helpers";

const WEBHOOK_URL = "https://n8n.example.test/webhook/lendloop-request-events";

type T = ReturnType<typeof setup>["t"];

async function requestEvents(t: T) {
  return await t.run(async (ctx) =>
    (await ctx.db.query("automationEvents").collect()).filter(
      (e) => e.kind === "request_notification",
    ),
  );
}

async function createRequest() {
  const ctx = setup();
  const toolId = await createTool(ctx.alice);
  const loanId = await ctx.bob.mutation(api.loans.request, {
    toolId,
    startDate: inDays(1),
    endDate: inDays(2),
  });
  return { ...ctx, loanId };
}

/** Fakes n8n: answers with the given statuses in order (the last one repeats). */
function mockFetch(...statuses: number[]) {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const status = statuses.length > 1 ? statuses.shift()! : statuses[0];
    const { eventId } = JSON.parse(init.body as string);
    const ack = status === 200 ? JSON.stringify({ ok: true, eventId }) : null;
    return new Response(ack, { status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("LENDLOOP_WEBHOOK_SECRET", TEST_SECRET);
  vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", WEBHOOK_URL);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("request notifications (Convex to n8n)", () => {
  it("sends a signed, minimal payload to the lender", async () => {
    const fetchMock = mockFetch(200);
    const { t, loanId } = await createRequest();
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(WEBHOOK_URL);
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;
    await expect(
      verifySignature({
        secret: TEST_SECRET,
        body,
        timestamp: headers[TIMESTAMP_HEADER],
        signature: headers[SIGNATURE_HEADER],
      }),
    ).resolves.toEqual({ ok: true });

    const payload = JSON.parse(body);
    expect(Object.keys(payload).sort()).toEqual(
      ["event", "eventId", "occurredAt", "recipient", "request", "type"].sort(),
    );
    expect(payload).toMatchObject({
      type: "request.notification",
      event: "request.created",
      request: { id: loanId, status: "pending", toolName: "Cordless drill" },
      recipient: { role: "lender", name: "Alice Lender", email: "alice@example.com" },
    });

    const [event] = await requestEvents(t);
    expect(event).toMatchObject({ status: "sent", attempts: 1 });
  });

  it("retries transient failures with backoff, then succeeds", async () => {
    const fetchMock = mockFetch(503, 503, 200);
    const { t } = await createRequest();
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [event] = await requestEvents(t);
    expect(event).toMatchObject({ status: "sent", attempts: 3 });
  });

  it("records a failed delivery after the last attempt", async () => {
    const fetchMock = mockFetch(500);
    const { t, admin } = await createRequest();
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(MAX_DELIVERY_ATTEMPTS);
    const [event] = await requestEvents(t);
    expect(event).toMatchObject({
      status: "failed",
      attempts: MAX_DELIVERY_ATTEMPTS,
      lastError: "n8n responded 500",
    });

    vi.stubEnv("ADMIN_USER_IDS", "user_admin");
    const failures = await admin.query(api.automation.recentFailures, {});
    expect(failures.deliveries).toHaveLength(1);
  });

  it("treats a 200 without an acknowledgement as not delivered", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { t } = await createRequest();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).toHaveBeenCalledTimes(MAX_DELIVERY_ATTEMPTS);
    const [event] = await requestEvents(t);
    expect(event).toMatchObject({
      status: "failed",
      lastError: "n8n did not acknowledge the event",
    });
  });

  it("does not retry a rejected signature", async () => {
    const fetchMock = mockFetch(401);
    const { t } = await createRequest();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [event] = await requestEvents(t);
    expect(event.status).toBe("failed");
  });

  it("records a visible failure when n8n is not configured", async () => {
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "");
    const fetchMock = mockFetch(200);
    const { t } = await createRequest();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).not.toHaveBeenCalled();
    const [event] = await requestEvents(t);
    expect(event.status).toBe("failed");
    expect(event.lastError).toMatch(/not configured/);
  });

  it("notifies the borrower when the lender decides", async () => {
    const fetchMock = mockFetch(200);
    const { t, alice, loanId } = await createRequest();
    await alice.mutation(api.loans.approve, { loanId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const payloads = fetchMock.mock.calls.map((call) =>
      JSON.parse((call as unknown as [string, RequestInit])[1].body as string),
    );
    expect(payloads.map((p) => [p.event, p.recipient.role])).toEqual(
      expect.arrayContaining([
        ["request.created", "lender"],
        ["request.approved", "borrower"],
      ]),
    );
  });
});

describe("retryDelayMs", () => {
  it("grows exponentially with bounded jitter", () => {
    expect(retryDelayMs(1, 0)).toBe(10_000);
    expect(retryDelayMs(2, 0)).toBe(30_000);
    expect(retryDelayMs(3, 0)).toBe(90_000);
    expect(retryDelayMs(1, 1)).toBe(12_000);
  });
});
