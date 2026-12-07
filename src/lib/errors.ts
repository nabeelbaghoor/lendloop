import { ConvexError } from "convex/values";

/** A message that is safe to show: ours from ConvexError, generic otherwise. */
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: unknown } | string;
    if (typeof data === "string") return data;
    if (typeof data?.message === "string") return data.message;
  }
  return "Something went wrong. Please try again.";
}
