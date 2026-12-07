// HTTP endpoints called by n8n. Every route requires a valid HMAC signature
// over the raw body plus a fresh timestamp (see lib/hmac.ts). Anything else is
// rejected before the body is parsed. These routes are not CORS enabled
// because browsers never call them.

import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { todayIso } from "./lib/dates";
import {
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  isUsableSecret,
  verifySignature,
} from "./lib/hmac";

const MAX_BODY_BYTES = 16 * 1024;

type Payload = Record<string, unknown>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function stringField(payload: Payload, key: string, maxLength: number) {
  const value = payload[key];
  return typeof value === "string" && value.length > 0 && value.length <= maxLength
    ? value
    : null;
}

/**
 * Wraps a handler with: secret configured, body size limit, signature and
 * timestamp check, JSON parsing, and an expected `type` field so a signed body
 * meant for one endpoint cannot be replayed against another.
 */
function signedRoute(
  expectedType: string,
  handle: (ctx: ActionCtx, payload: Payload) => Promise<Response>,
) {
  return httpAction(async (ctx, request) => {
    const secret = process.env.LENDLOOP_WEBHOOK_SECRET;
    if (!isUsableSecret(secret)) {
      console.error("LENDLOOP_WEBHOOK_SECRET is missing or too short.");
      return json(503, { error: "not_configured" });
    }

    const declaredLength = Number(request.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_BODY_BYTES) return json(413, { error: "too_large" });
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) return json(413, { error: "too_large" });

    const verdict = await verifySignature({
      secret,
      body,
      timestamp: request.headers.get(TIMESTAMP_HEADER),
      signature: request.headers.get(SIGNATURE_HEADER),
    });
    if (!verdict.ok) {
      // The reason is logged for operators but not revealed to the caller.
      console.warn(`Rejected n8n request to ${expectedType}: ${verdict.reason}`);
      return json(401, { error: "invalid_signature" });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return json(400, { error: "invalid_json" });
    }
    if (
      typeof payload !== "object" ||
      payload === null ||
      (payload as Payload).type !== expectedType
    ) {
      return json(400, { error: "unexpected_type" });
    }
    return await handle(ctx, payload as Payload);
  });
}

const http = httpRouter();

// Daily reminder workflow, step 1: which loans are overdue right now?
http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: signedRoute("overdue.fetch", async (ctx) => {
    const asOf = todayIso();
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { asOf });
    return json(200, { asOf, count: loans.length, loans });
  }),
});

// Daily reminder workflow, step 2: record that a reminder was (or was not) sent.
http.route({
  path: "/n8n/reminder-result",
  method: "POST",
  handler: signedRoute("reminder.result", async (ctx, payload) => {
    const loanId = stringField(payload, "loanId", 64);
    const idempotencyKey = stringField(payload, "idempotencyKey", 100);
    const status = payload.status;
    const error = stringField(payload, "error", 500) ?? undefined;
    if (!loanId || !idempotencyKey || (status !== "sent" && status !== "failed")) {
      return json(400, { error: "invalid_payload" });
    }
    const outcome = await ctx.runMutation(
      internal.automation.recordReminderResult,
      { loanId, idempotencyKey, status, error },
    );
    if (outcome.result === "not_found") return json(404, outcome);
    if (outcome.result === "invalid_key") return json(400, outcome);
    return json(200, outcome);
  }),
});

// Error workflow: make failed n8n executions visible inside the app.
http.route({
  path: "/n8n/workflow-error",
  method: "POST",
  handler: signedRoute("workflow.error", async (ctx, payload) => {
    const executionId = stringField(payload, "executionId", 64);
    const workflowName = stringField(payload, "workflowName", 120);
    const message = stringField(payload, "message", 2000);
    const nodeName = stringField(payload, "nodeName", 120) ?? undefined;
    if (!executionId || !workflowName || !message) {
      return json(400, { error: "invalid_payload" });
    }
    const result = await ctx.runMutation(
      internal.automation.recordWorkflowFailure,
      { executionId, workflowName, nodeName, message },
    );
    return json(200, { result });
  }),
});

export default http;
