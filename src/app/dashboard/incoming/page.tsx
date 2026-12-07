"use client";

import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { LoanList } from "@/components/loan-card";
import { EmptyState, LoadingRows, PageHeader } from "@/components/ui";

export default function IncomingRequestsPage() {
  const loans = useQuery(api.loans.incoming);
  const pending = loans?.filter((loan) => loan.status === "pending") ?? [];
  const others = loans?.filter((loan) => loan.status !== "pending") ?? [];

  return (
    <>
      <PageHeader
        title="Incoming requests"
        description="Requests for your tools. Approve, decline, and confirm returns."
      />
      {loans === undefined ? (
        <LoadingRows />
      ) : loans.length === 0 ? (
        <EmptyState title="No requests for your tools yet" />
      ) : (
        <div className="space-y-8">
          {pending.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">
                Waiting for you ({pending.length})
              </h2>
              <LoanList loans={pending} perspective="lender" />
            </section>
          )}
          {others.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">
                Loans and history
              </h2>
              <LoanList loans={others} perspective="lender" />
            </section>
          )}
        </div>
      )}
    </>
  );
}
