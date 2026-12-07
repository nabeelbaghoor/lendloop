"use client";

import { useState, type FormEvent } from "react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CONDITIONS,
  CONDITION_LABELS,
  LIMITS,
  type Category,
  type Condition,
} from "@convex/lib/constants";
import { useSubmit } from "@/lib/use-submit";
import { Button, ErrorText, Field, Input, Select, Textarea } from "./ui";

export type ToolInput = {
  name: string;
  category: Category;
  condition: Condition;
  description: string;
};

const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

export function ToolForm({
  idPrefix,
  initial = EMPTY,
  submitLabel,
  onSubmit,
  onCancel,
  resetOnSuccess = false,
}: {
  idPrefix: string;
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (values: ToolInput) => Promise<unknown>;
  onCancel?: () => void;
  resetOnSuccess?: boolean;
}) {
  const [values, setValues] = useState<ToolInput>(initial);
  const { run, pending, error } = useSubmit(onSubmit);
  const set = <K extends keyof ToolInput>(key: K, value: ToolInput[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if ((await run(values)) && resetOnSuccess) setValues(EMPTY);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-3">
          <Field label="Name" htmlFor={`${idPrefix}-name`}>
            <Input
              id={`${idPrefix}-name`}
              required
              minLength={LIMITS.toolNameMin}
              maxLength={LIMITS.toolNameMax}
              placeholder="Cordless drill"
              value={values.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </Field>
        </div>
        <Field label="Category" htmlFor={`${idPrefix}-category`}>
          <Select
            id={`${idPrefix}-category`}
            value={values.category}
            onChange={(e) => set("category", e.target.value as Category)}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Condition" htmlFor={`${idPrefix}-condition`}>
          <Select
            id={`${idPrefix}-condition`}
            value={values.condition}
            onChange={(e) => set("condition", e.target.value as Condition)}
          >
            {CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field
        label="Short description"
        htmlFor={`${idPrefix}-description`}
        hint={`${values.description.length}/${LIMITS.descriptionMax}`}
      >
        <Textarea
          id={`${idPrefix}-description`}
          rows={3}
          maxLength={LIMITS.descriptionMax}
          placeholder="What it is, what's included, anything a borrower should know."
          value={values.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </Field>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
