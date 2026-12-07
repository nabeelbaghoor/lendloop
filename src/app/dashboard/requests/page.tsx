"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { LoanList } from "@/components/loan-card";
import { EmptyState, LoadingRows, PageHeader } from "@/components/ui";

export default function MyRequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  return (
    <>
      <PageHeader title="My requests" description="Tools you asked to borrow and where each request stands." />
      {loans === undefined ? (
        <LoadingRows />
      ) : loans.length === 0 ? (
        <EmptyState title="No requests yet">
          <Link href="/dashboard" className="font-medium text-emerald-800 hover:underline">
            Browse tools
          </Link>{" "}
          to find something to borrow.
        </EmptyState>
      ) : (
        <LoanList loans={loans} perspective="borrower" />
      )}
    </>
  );
}
