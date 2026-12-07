"use client";

import { useMutation } from "convex/react";
import { useState, type FormEvent } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { LIMITS } from "@convex/lib/constants";
import { localIsoDate } from "@/lib/format";
import { useSubmit } from "@/lib/use-submit";
import { Button, ErrorText, Field, Input } from "./ui";

export function RequestForm({
  toolId,
  onDone,
}: {
  toolId: Id<"tools">;
  onDone: () => void;
}) {
  const [startDate, setStartDate] = useState(() => localIsoDate(1));
  const [endDate, setEndDate] = useState(() => localIsoDate(3));
  const requestLoan = useMutation(api.loans.request);
  const { run, pending, error } = useSubmit(requestLoan);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (await run({ toolId, startDate, endDate })) onDone();
  }

  return (
    <form onSubmit={onSubmit} className="mt-3 space-y-3 rounded-lg bg-stone-50 p-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="From" htmlFor={`start-${toolId}`}>
          <Input
            id={`start-${toolId}`}
            type="date"
            required
            min={localIsoDate(0)}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </Field>
        <Field label="Until" htmlFor={`end-${toolId}`}>
          <Input
            id={`end-${toolId}`}
            type="date"
            required
            min={startDate}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </Field>
      </div>
      <p className="text-xs text-stone-500">Up to {LIMITS.maxLoanDays} days. The owner will be notified.</p>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Sending..." : "Send request"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
