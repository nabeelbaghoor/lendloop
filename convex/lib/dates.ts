// Calendar-day helpers. Loans are stored as ISO dates ("YYYY-MM-DD") so they
// compare correctly as plain strings and are independent of time zones.

import { LIMITS } from "./constants";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  // Rejects impossible dates such as 2026-02-30, which Date silently rolls over.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export function todayIso(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  const base = new Date(`${isoDate}T00:00:00Z`).getTime();
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00Z`).getTime();
  const b = new Date(`${to}T00:00:00Z`).getTime();
  return Math.round((b - a) / DAY_MS);
}

/** Inclusive ranges overlap when each one starts before the other ends. */
export function rangesOverlap(
  a: { startDate: string; endDate: string },
  b: { startDate: string; endDate: string },
): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

/**
 * Returns a human readable problem with the requested range, or null if it is
 * acceptable. "Today" is evaluated in UTC with one day of slack so that
 * neighbors west of UTC can still request a loan starting on their local today.
 */
export function validateLoanRange(
  startDate: string,
  endDate: string,
  now: number = Date.now(),
): string | null {
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
    return "Dates must be valid calendar dates (YYYY-MM-DD).";
  }
  if (endDate < startDate) {
    return "The return date must be on or after the start date.";
  }
  const today = todayIso(now);
  if (startDate < addDays(today, -1)) {
    return "The start date cannot be in the past.";
  }
  if (startDate > addDays(today, LIMITS.maxDaysAhead)) {
    return `Loans can start at most ${LIMITS.maxDaysAhead} days ahead.`;
  }
  if (daysBetween(startDate, endDate) + 1 > LIMITS.maxLoanDays) {
    return `Loans can last at most ${LIMITS.maxLoanDays} days.`;
  }
  return null;
}
