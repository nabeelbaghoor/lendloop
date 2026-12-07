"use client";

import { useCallback, useState } from "react";
import { errorMessage } from "./errors";

/** Wraps an async action (usually a Convex mutation) with pending and error state. */
export function useSubmit<Args extends unknown[]>(
  action: (...args: Args) => Promise<unknown>,
) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (...args: Args): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        await action(...args);
        return true;
      } catch (err) {
        setError(errorMessage(err));
        return false;
      } finally {
        setPending(false);
      }
    },
    [action],
  );

  return { run, pending, error, clearError: () => setError(null) };
}
