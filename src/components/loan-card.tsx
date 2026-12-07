"use client";

import { useMutation } from "convex/react";
import { api } from "@convex/_generated/api";
import type { LoanStatus } from "@convex/lib/constants";
import { describeActivity, type LoanView, type Tone } from "@/lib/activity";
import { formatRange, timeAgo } from "@/lib/format";
import { useSubmit } from "@/lib/use-submit";
import { Badge, Button, Card, ErrorText, TrustedBadge, type BadgeTone } from "./ui";

const STATUS: Record<LoanStatus, { label: string; tone: BadgeTone }> = {
  pending: { label: "Pending", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  declined: { label: "Declined", tone: "gray" },
  cancelled: { label: "Cancelled", tone: "gray" },
  returned: { label: "Returned", tone: "blue" },
};

const TONE_DOT: Record<Tone, string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  error: "bg-red-500",
  muted: "bg-stone-300",
};

export type LoanPerspective = "borrower" | "lender" | "admin";

function ActivityList({ loan, showErrors }: { loan: LoanView; showErrors: boolean }) {
  if (loan.activity.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1 border-t border-stone-100 pt-3" aria-label="Automation activity">
      {loan.activity.slice(0, 3).map((item, i) => {
        const { text, tone } = describeActivity(item);
        return (
          <li key={i} className="flex items-center gap-2 text-xs text-stone-600">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${TONE_DOT[tone]}`} aria-hidden />
            <span>{text}</span>
            {showErrors && item.error && <span className="truncate text-red-700">({item.error})</span>}
          </li>
        );
      })}
    </ul>
  );
}

function LenderActions({ loan }: { loan: LoanView }) {
  const approve = useSubmit(useMutation(api.loans.approve));
  const decline = useSubmit(useMutation(api.loans.decline));
  const markReturned = useSubmit(useMutation(api.loans.markReturned));
  const busy = approve.pending || decline.pending || markReturned.pending;
  const error = approve.error ?? decline.error ?? markReturned.error;

  if (loan.status === "pending") {
    return (
      <>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => approve.run({ loanId: loan.id })}>
            Approve
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => decline.run({ loanId: loan.id })}>
            Decline
          </Button>
        </div>
        <ErrorText>{error}</ErrorText>
      </>
    );
  }
  if (loan.status === "approved") {
    return (
      <>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => markReturned.run({ loanId: loan.id })}>
          Mark as returned
        </Button>
        <ErrorText>{error}</ErrorText>
      </>
    );
  }
  return null;
}

function BorrowerActions({ loan }: { loan: LoanView }) {
  const cancel = useSubmit(useMutation(api.loans.cancel));
  if (loan.status !== "pending") return null;
  return (
    <>
      <Button size="sm" variant="ghost" disabled={cancel.pending} onClick={() => cancel.run({ loanId: loan.id })}>
        Cancel request
      </Button>
      <ErrorText>{cancel.error}</ErrorText>
    </>
  );
}

export function LoanCard({ loan, perspective }: { loan: LoanView; perspective: LoanPerspective }) {
  const status = STATUS[loan.status];
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold">
            {loan.toolName}
            {loan.toolRemoved && <span className="ml-2 text-xs font-normal text-stone-500">(listing removed)</span>}
          </h3>
          <p className="text-sm text-stone-600">{formatRange(loan.startDate, loan.endDate)}</p>
        </div>
        <div className="flex gap-1.5">
          {loan.isOverdue && <Badge tone="red">Overdue</Badge>}
          <Badge tone={status.tone}>{status.label}</Badge>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-stone-600">
        {perspective !== "lender" && (
          <>
            <span>From {loan.lender.name}</span>
            {loan.lender.isTrustedLender && <TrustedBadge />}
          </>
        )}
        {perspective === "admin" && <span aria-hidden>·</span>}
        {perspective !== "borrower" && <span>Borrower: {loan.borrower.name}</span>}
        <span className="text-xs text-stone-400">Requested {timeAgo(loan.createdAt)}</span>
      </div>

      {perspective !== "admin" && (
        <div className="mt-3 space-y-2">
          {perspective === "lender" ? <LenderActions loan={loan} /> : <BorrowerActions loan={loan} />}
        </div>
      )}
      <ActivityList loan={loan} showErrors={perspective === "admin"} />
    </Card>
  );
}

export function LoanList({ loans, perspective }: { loans: LoanView[]; perspective: LoanPerspective }) {
  return (
    <div className="space-y-3">
      {loans.map((loan) => (
        <LoanCard key={loan.id} loan={loan} perspective={perspective} />
      ))}
    </div>
  );
}
