import { v } from "convex/values";
import { CATEGORIES, CONDITIONS, LOAN_STATUSES } from "./constants";

// Literal unions built from the shared constants, so the schema, the
// function arguments and the UI never drift apart.
export const categoryValidator = v.union(
  ...CATEGORIES.map((c) => v.literal(c)),
);
export const conditionValidator = v.union(
  ...CONDITIONS.map((c) => v.literal(c)),
);
export const loanStatusValidator = v.union(
  ...LOAN_STATUSES.map((s) => v.literal(s)),
);

export const automationKindValidator = v.union(
  v.literal("request_notification"),
  v.literal("overdue_reminder"),
);

export const automationStatusValidator = v.union(
  v.literal("pending"),
  v.literal("sent"),
  v.literal("failed"),
);

/** Events that trigger the request notification workflow in n8n. */
export const requestEventValidator = v.union(
  v.literal("request.created"),
  v.literal("request.approved"),
  v.literal("request.declined"),
  v.literal("request.cancelled"),
  v.literal("request.returned"),
);
