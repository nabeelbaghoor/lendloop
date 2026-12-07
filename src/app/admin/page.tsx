"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { LoanList } from "@/components/loan-card";
import { Badge, Button, Card, EmptyState, ErrorText, LoadingRows, PageHeader } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import { useSubmit } from "@/lib/use-submit";

export default function AdminPage() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <LoadingRows />;
  if (!me?.isAdmin) {
    return <EmptyState title="Admins only">You do not have access to this page.</EmptyState>;
  }
  return (
    <div className="space-y-10">
      <PageHeader
        title="Admin"
        description="Trusted Lenders, every loan, and automation failures. Listings can be removed from Browse."
      />
      <AutomationFailures />
      <Lenders />
      <AllLoans />
    </div>
  );
}

function AutomationFailures() {
  const failures = useQuery(api.automation.recentFailures);
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">Automation failures</h2>
      {failures === undefined ? (
        <LoadingRows rows={1} />
      ) : failures.deliveries.length === 0 && failures.workflows.length === 0 ? (
        <EmptyState title="No failures recorded">Notifications and reminders are flowing.</EmptyState>
      ) : (
        <Card className="divide-y divide-stone-100 p-0">
          {failures.deliveries.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
              <Badge tone="red">{f.kind === "overdue_reminder" ? "Reminder" : "Notification"}</Badge>
              <span className="font-medium">{f.toolName}</span>
              {f.event && <span className="text-stone-500">{f.event}</span>}
              <span className="text-stone-600">
                {f.error ?? "Unknown error"} after {f.attempts} attempt{f.attempts === 1 ? "" : "s"}
              </span>
              <span className="ml-auto text-xs text-stone-400">{timeAgo(f.at)}</span>
            </div>
          ))}
          {failures.workflows.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
              <Badge tone="amber">n8n run</Badge>
              <span className="font-medium">{f.workflowName}</span>
              {f.nodeName && <span className="text-stone-500">at {f.nodeName}</span>}
              <span className="text-stone-600">{f.message}</span>
              <span className="ml-auto text-xs text-stone-400">
                execution {f.executionId}, {timeAgo(f.at)}
              </span>
            </div>
          ))}
        </Card>
      )}
    </section>
  );
}

function Lenders() {
  const lenders = useQuery(api.users.listLenders);
  const setTrusted = useSubmit(useMutation(api.users.setTrustedLender));

  const toggle = (userId: Id<"users">, trusted: boolean) => setTrusted.run({ userId, trusted });

  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">Lenders</h2>
      {lenders === undefined ? (
        <LoadingRows rows={1} />
      ) : lenders.length === 0 ? (
        <EmptyState title="No lenders yet" />
      ) : (
        <Card className="divide-y divide-stone-100 p-0">
          {lenders.map((lender) => (
            <div key={lender.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="font-medium">{lender.name}</p>
                <p className="text-xs text-stone-500">
                  {lender.listingCount} listing{lender.listingCount === 1 ? "" : "s"}
                </p>
              </div>
              <Button
                size="sm"
                variant={lender.isTrustedLender ? "secondary" : "primary"}
                disabled={setTrusted.pending}
                onClick={() => toggle(lender.id, !lender.isTrustedLender)}
              >
                {lender.isTrustedLender ? "Remove Trusted Lender" : "Mark as Trusted Lender"}
              </Button>
            </div>
          ))}
        </Card>
      )}
      <ErrorText>{setTrusted.error}</ErrorText>
    </section>
  );
}

function AllLoans() {
  const loans = useQuery(api.loans.listAll);
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">All loans</h2>
      {loans === undefined ? (
        <LoadingRows />
      ) : loans.length === 0 ? (
        <EmptyState title="No loans yet" />
      ) : (
        <LoanList loans={loans} perspective="admin" />
      )}
    </section>
  );
}
