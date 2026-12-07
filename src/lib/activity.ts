import type { FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import { timeAgo } from "./format";

export type LoanView = FunctionReturnType<typeof api.loans.myRequests>[number];
export type Activity = LoanView["activity"][number];
export type Tone = "ok" | "warn" | "error" | "muted";

/** Turns an automation record into a short line such as "Reminder sent 2 days ago". */
export function describeActivity(item: Activity): { text: string; tone: Tone } {
  const when = timeAgo(item.at);
  if (item.kind === "overdue_reminder") {
    return item.status === "sent"
      ? { text: `Overdue reminder sent ${when}`, tone: "ok" }
      : { text: `Overdue reminder failed ${when}`, tone: "error" };
  }
  const who = item.recipientRole === "lender" ? "Lender" : "Borrower";
  if (item.status === "sent") return { text: `${who} notified ${when}`, tone: "ok" };
  if (item.status === "failed") {
    return { text: `${who} notification failed ${when}`, tone: "error" };
  }
  return item.attempts > 0
    ? { text: `Notification retrying (attempt ${item.attempts + 1})`, tone: "warn" }
    : { text: "Notification queued", tone: "muted" };
}
