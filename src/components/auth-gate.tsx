"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import { useConvexAuth } from "convex/react";
import type { ReactNode } from "react";
import { Button, Card, LoadingRows } from "./ui";

/**
 * Renders children only once Convex has verified the Clerk session. This is a
 * UX guard; every Convex function enforces access on its own.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { isSignedIn } = useAuth();

  if (isLoading) return <LoadingRows />;
  if (isAuthenticated) return <>{children}</>;

  return (
    <Card className="mx-auto max-w-md text-center">
      {isSignedIn ? (
        <>
          <p className="font-medium">Your session could not be verified by the backend.</p>
          <p className="mt-1 text-sm text-stone-600">
            Check that the Clerk Convex integration is enabled and that
            CLERK_JWT_ISSUER_DOMAIN is set on the Convex deployment.
          </p>
        </>
      ) : (
        <>
          <p className="font-medium">Sign in to lend or borrow.</p>
          <div className="mt-4">
            <SignInButton mode="modal">
              <Button>Sign in</Button>
            </SignInButton>
          </div>
        </>
      )}
    </Card>
  );
}
